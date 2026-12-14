import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { analyzeEconomics, buildObservedLedger } from '../shared/economics.ts';

const root = resolve(import.meta.dirname, '..');
const fresh = process.env.STANDBY_FRESH_FLOW_EVIDENCE;
const retained = process.env.STANDBY_CHRONOLOGY_EVIDENCE_DIR;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const inputs = [
  ['local', resolve(root, 'research/final-qa/flow-evidence.json')],
  ['onyx', resolve(root, 'research/final-qa/flow-evidence-onyx.json')],
  ...(fresh === undefined ? [] : [['fresh', fresh]]),
].map(([name, path]) => {
  assert(path && statSync(path).isFile(), name + ': regular archive required');
  const bytes = readFileSync(path);
  return { name, path, sha256: hash(bytes), flow: JSON.parse(bytes.toString('utf8')) };
});
assert.equal(new Set(inputs.map(input => input.sha256)).size, inputs.length, 'distinct actual archives required');

function walk(value: any, edit: (value: any) => void) {
  if (!value || typeof value !== 'object') return;
  edit(value);
  for (const child of Object.values(value)) walk(child, edit);
}
function checkpoints(flow: any): any[] {
  return [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot];
}
function embedded(flow: any, name: string, network: any) {
  for (const s of checkpoints(flow)) if (s.feeProof) s.feeProof[name].network = structuredClone(network);
}
function fractional(time: string, digits: string): string {
  return time.replace(/(?:\.[0-9]+)?Z$/, '.' + digits + 'Z');
}
// Offset only the whole second; retain the independent nanosecond fraction.
function offset(time: string, minutes: number): string {
  const parts = /^(.*?)(\.[0-9]+)?Z$/.exec(time)!;
  const second = new Date(Date.parse(parts[1] + 'Z') + minutes * 60_000).toISOString().slice(0, 19);
  const sign = minutes < 0 ? '-' : '+';
  const n = Math.abs(minutes);
  return second + (parts[2] ?? '') + sign + String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}
function rewardAtPaidHeight(flow: any) {
  flow.rewarded.network.height = flow.paid.network.height;
  walk(flow, r => { if (r.operation === 'reward' && r.ok === true) r.height = flow.paid.network.height; });
}
interface Control { flow: any; terminal?: any }
interface Result { seam: string; accepted: boolean; diagnostic: string; exitCode?: number | null; argv?: string[] }

function check(name: string, edit: (control: Control) => void, rejection?: RegExp) {
  for (const input of inputs) test('chronology/' + name + ' [' + input.name + ']', t => {
    const control: Control = { flow: structuredClone(input.flow) };
    edit(control);
    const before = JSON.stringify(control);
    const id = input.name + '-' + name.replaceAll('/', '-');
    const dir = retained ? join(resolve(retained), id) : mkdtempSync(join(tmpdir(), 'standby-chronology-'));
    mkdirSync(dir, { recursive: true });
    const flowPath = join(dir, 'NOT-CHAIN-PROOF-flow.json');
    const terminalPath = join(dir, 'NOT-CHAIN-PROOF-terminal.json');
    const verifierPath = join(dir, 'NOT-CHAIN-PROOF-verifier-observation.json');
    const results: Result[] = [];
    try {
      writeFileSync(flowPath, JSON.stringify(control.flow));
      if (control.terminal) {
        writeFileSync(terminalPath, JSON.stringify(control.terminal));
        // The verifier has no separate-terminal flag. Its recorded-state traversal
        // checks this supplied observation; the other three seams use real arguments.
        writeFileSync(verifierPath, JSON.stringify({ ...control.flow, terminalObservation: control.terminal }));
      }
      const commands: [string, string[]][] = [
        ['verify-evidence', ['scripts/verify-evidence.mjs', control.terminal ? verifierPath : flowPath]],
        ['analyze-economics', ['scripts/analyze-economics.mjs', flowPath, ...(control.terminal ? ['--terminal', terminalPath] : [])]],
      ];
      for (const [seam, argv] of commands) {
        const stdoutPath = join(dir, seam + '.stdout.log'), stderrPath = join(dir, seam + '.stderr.log');
        const stdout = openSync(stdoutPath, 'w'), stderr = openSync(stderrPath, 'w');
        let child;
        try {
          child = spawnSync(process.execPath, argv, { cwd: root, stdio: ['ignore', stdout, stderr], timeout: 20_000 });
        } finally { closeSync(stdout); closeSync(stderr); }
        const diagnostic = readFileSync(stderrPath, 'utf8');
        assert.ifError(child.error);
        assert(child.status === 0 || child.status === 1, seam + ': process must exit normally');
        assert.doesNotMatch(diagnostic, /ENOENT|ENXIO|ERR_MODULE_NOT_FOUND|SyntaxError/, 'infrastructure failure is not behavioral rejection');
        results.push({ seam, argv: [process.execPath, ...argv], exitCode: child.status, accepted: child.status === 0, diagnostic });
      }
      for (const api of [buildObservedLedger, analyzeEconomics]) {
        try {
          api(control.flow, control.terminal);
          results.push({ seam: api.name, accepted: true, diagnostic: '' });
        } catch (error) {
          results.push({ seam: api.name, accepted: false, diagnostic: String(error) });
        }
      }
      const outcome = { name, input: input.path, inputSha256: input.sha256, synthetic: true,
        terminalMode: control.terminal ? 'separate-argument; verifier uses supplemental terminalObservation' : 'archive',
        expectedAccepted: !rejection, expectedDiagnostic: rejection?.source ?? null, results };
      writeFileSync(join(dir, 'outcome.json'), JSON.stringify(outcome, null, 2));
      t.diagnostic(JSON.stringify(outcome));
      assert.equal(JSON.stringify(control), before, 'validators leave supplied records unchanged');
      assert.equal(hash(readFileSync(input.path)), input.sha256, 'original archive bytes unchanged');
      for (const result of results) {
        assert.equal(result.accepted, !rejection, result.seam + ': ' + name);
        if (rejection) assert.match(result.diagnostic, rejection, result.seam + ': intended invariant');
      }
    } finally {
      if (!retained) rmSync(dir, { recursive: true, force: true });
    }
  });
}

const backwards = /recorded block time moved backwards/i;
const conflict = /same block height.*conflicting recorded block times/i;
check('positive/authentic', () => {});
for (const [name, earlier, later] of [
  ['fractional-backwards', '900000000', '100000000'],
  ['nanosecond-backwards', '123456789', '123456788'],
] as const) check('NOT-CHAIN-PROOF/' + name, ({ flow }) => {
  flow.beforeExchange.network.blockTime = fractional(flow.beforeExchange.network.blockTime, earlier);
  flow.exchanged.network.blockTime = fractional(flow.beforeExchange.network.blockTime, later);
}, backwards);
for (const name of ['before', 'afterRefusal', 'afterControl']) {
  check('NOT-CHAIN-PROOF/embedded-future2099-' + name, ({ flow }) => {
    embedded(flow, name, { ...flow.challenged.network, height: String(BigInt(flow.challenged.network.height) - 1n), blockTime: '2099-01-01T00:00:00.123456789Z' });
  }, backwards);
}
check('NOT-CHAIN-PROOF/embedded-precedes-earlier-checkpoint', ({ flow }) => {
  embedded(flow, 'before', { ...flow.challenged.network, height: String(BigInt(flow.challenged.network.height) - 1n), blockTime: flow.beforeExchange.network.blockTime });
}, backwards);
check('NOT-CHAIN-PROOF/embedded-to-embedded-backwards', ({ flow }) => {
  const height = BigInt(flow.challenged.network.height);
  embedded(flow, 'before', { ...flow.challenged.network, height: String(height - 2n), blockTime: fractional(flow.exchanged.network.blockTime, '123456789') });
  embedded(flow, 'afterRefusal', { ...flow.challenged.network, height: String(height - 1n), blockTime: fractional(flow.exchanged.network.blockTime, '123456788') });
}, backwards);
check('NOT-CHAIN-PROOF/same-height-nanosecond-conflict', ({ flow }) => {
  rewardAtPaidHeight(flow);
  flow.paid.network.blockTime = fractional(flow.paid.network.blockTime, '123456788');
  flow.rewarded.network.blockTime = fractional(flow.paid.network.blockTime, '123456789');
}, conflict);
for (const minutes of [60, -330]) check('positive/equivalent-offset-' + minutes, ({ flow }) => {
  rewardAtPaidHeight(flow);
  flow.paid.network.blockTime = fractional(flow.paid.network.blockTime, '123456789');
  flow.rewarded.network.blockTime = offset(flow.paid.network.blockTime, minutes);
});
check('positive/fractional-zero-padding', ({ flow }) => {
  rewardAtPaidHeight(flow);
  flow.paid.network.blockTime = fractional(flow.paid.network.blockTime, '125');
  flow.rewarded.network.blockTime = fractional(flow.paid.network.blockTime, '125000000');
});
check('positive/absent-versus-zero-fraction', ({ flow }) => {
  rewardAtPaidHeight(flow);
  flow.paid.network.blockTime = flow.paid.network.blockTime.replace(/\.[0-9]+Z$/, 'Z');
  flow.rewarded.network.blockTime = fractional(flow.paid.network.blockTime, '000000000');
});
check('positive/embedded-unordered-records', ({ flow }) => {
  // Object traversal order is deliberately the reverse of height order.
  for (const [index, name] of ['afterControl', 'afterRefusal', 'before'].entries()) {
    embedded(flow, name, { ...flow.challenged.network, height: String(BigInt(flow.challenged.network.height) - BigInt(index)), blockTime: flow.challenged.network.blockTime });
  }
});
check('positive/same-block-authorization-refusal-control', ({ flow }) => {
  const old = new Set(flow.exchanged.receipts.map((r: any) => r.hash));
  const hashes = new Set(flow.challenged.receipts.filter((r: any) => !old.has(r.hash)).map((r: any) => r.hash));
  walk(flow, r => { if (hashes.has(r.hash)) r.height = flow.exchanged.network.height; });
});
check('positive/delayed-proof-read-after-expiry', ({ flow }) => {
  const expiry = String(BigInt(Math.floor(Date.parse(flow.exchanged.network.blockTime) / 1000)) + 1n);
  walk(flow, s => {
    if (s.realm?.batches) s.realm.batches.find((b: any) => b.id === flow.proof.batchId).expiresAt = expiry;
    if (s.operation === 'propose-proof') s.request.args[8] = expiry;
  });
  const old = new Set(flow.exchanged.receipts.map((r: any) => r.hash));
  const hashes = new Set(flow.challenged.receipts.filter((r: any) => !old.has(r.hash)).map((r: any) => r.hash));
  walk(flow, r => { if (hashes.has(r.hash)) r.height = flow.exchanged.network.height; });
});

function terminal(name: string, edit: (control: Control) => void, rejection?: RegExp) {
  check(name, control => {
    control.terminal = structuredClone(control.flow.replay.snapshot);
    edit(control);
  }, rejection);
}
terminal('NOT-CHAIN-PROOF/terminal-same-height-future2099', c => { c.terminal.network.blockTime = '2099-01-01T00:00:00.123456789Z'; }, conflict);
terminal('NOT-CHAIN-PROOF/terminal-same-height-nanosecond', c => {
  c.flow.replay.snapshot.network.blockTime = fractional(c.terminal.network.blockTime, '123456788');
  c.terminal.network.blockTime = fractional(c.terminal.network.blockTime, '123456789');
}, conflict);
terminal('NOT-CHAIN-PROOF/terminal-later-height-backwards', c => {
  c.terminal.network.height = String(BigInt(c.terminal.network.height) + 1n);
  c.terminal.network.blockTime = c.flow.rewarded.network.blockTime;
}, backwards);
terminal('NOT-CHAIN-PROOF/terminal-later-height-nanosecond-backwards', c => {
  c.terminal.network.height = String(BigInt(c.terminal.network.height) + 1n);
  c.flow.replay.snapshot.network.blockTime = fractional(c.terminal.network.blockTime, '123456789');
  c.terminal.network.blockTime = fractional(c.terminal.network.blockTime, '123456788');
}, backwards);
for (const key of ['rpcUrl', 'signerMode']) terminal('NOT-CHAIN-PROOF/terminal-' + key, c => {
  c.terminal.network[key] = key === 'rpcUrl' ? 'https://example.invalid' : 'wallet';
}, /terminal snapshot.*network identity|network identity changed/i);
terminal('positive/terminal-equal-instant-offset', c => { c.terminal.network.blockTime = offset(c.terminal.network.blockTime, -330); });
terminal('positive/terminal-later-height-same-instant', c => { c.terminal.network.height = String(BigInt(c.terminal.network.height) + 1n); });
terminal('positive/terminal-later-height-later-instant', c => {
  c.terminal.network.height = String(BigInt(c.terminal.network.height) + 1n);
  c.terminal.network.blockTime = new Date(Date.parse(c.terminal.network.blockTime) + 60_000).toISOString();
});
terminal('positive/terminal-later-nanosecond', c => {
  c.terminal.network.height = String(BigInt(c.terminal.network.height) + 1n);
  c.flow.replay.snapshot.network.blockTime = fractional(c.terminal.network.blockTime, '123456788');
  c.terminal.network.blockTime = fractional(c.terminal.network.blockTime, '123456789');
});
terminal('positive/consistent-rpc-and-signer-through-terminal', c => {
  walk(c, s => { if (s.network) Object.assign(s.network, { rpcUrl: 'http://127.0.0.1:36657', signerMode: 'wallet' }); });
});
