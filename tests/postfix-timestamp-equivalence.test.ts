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
const retained = process.env.STANDBY_EQUIVALENCE_EVIDENCE_DIR;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const authenticRoot = process.env.STANDBY_EQUIVALENCE_ARCHIVE_ROOT ?? root;
const sources = [
  { name: 'local', path: resolve(authenticRoot, 'research/final-qa/flow-evidence.json') },
  { name: 'onyx', path: resolve(authenticRoot, 'research/final-qa/flow-evidence-onyx.json') },
  ...(fresh === undefined ? [] : [{ name: 'fresh', path: fresh }]),
];
const inputs = sources.map(input => {
  assert(input.path && statSync(input.path).isFile(), input.name + ': regular archive required');
  const bytes = readFileSync(input.path);
  const sha256 = hash(bytes);
  return { ...input, sha256, flow: JSON.parse(bytes.toString('utf8')) };
});
assert.equal(new Set(inputs.map(input => input.sha256)).size, inputs.length, 'distinct actual archives required');

function checkpoints(flow: any): any[] {
  return [flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot];
}
function withMetadata(flow: any) {
  for (const snapshot of checkpoints(flow)) for (const field of ['before', 'afterRefusal', 'afterControl']) {
    // Leave a whole second below the containing checkpoint for fraction variants.
    const blockTime = new Date(Date.parse(flow.challenged.network.blockTime) - 1000).toISOString().slice(0, 19) + 'Z';
    snapshot.feeProof[field].network = { ...flow.challenged.network, height: String(BigInt(flow.challenged.network.height) - 1n), blockTime };
  }
}
function offset(time: string, minutes: number): string {
  const parts = /^(.*?)(\.[0-9]+)?Z$/.exec(time)!;
  const local = new Date(Date.parse(parts[1] + 'Z') + minutes * 60_000).toISOString().slice(0, 19);
  const n = Math.abs(minutes);
  return local + (parts[2] ?? '') + (minutes < 0 ? '-' : '+') + String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}
function fractional(time: string, digits: string): string {
  return time.replace(/(?:\.[0-9]+)?Z$/, (digits ? '.' + digits : '') + 'Z');
}

interface Control { flow: any; terminal?: any }
function withFinancialMetadata({ flow, terminal }: Control, time: string) {
  for (const snapshot of [flow.beforeExchange, flow.exchanged, ...checkpoints(flow), ...(terminal ? [terminal] : [])]) {
    // The same literal metadata must survive refusal, settlement and their anchors.
    for (const state of [snapshot, ...(snapshot.feeProof ? fields.map(field => snapshot.feeProof[field]) : [])]) state.realm.blockTime = time;
  }
}
interface Result { seam: string; accepted: boolean; diagnostic: string; argv?: string[]; exitCode?: number | null }
function check(name: string, edit: (control: Control) => void, rejection?: RegExp) {
  for (const input of inputs) test('timestamp-equivalence/' + name + ' [' + input.name + ']', t => {
    const control: Control = { flow: structuredClone(input.flow) };
    withMetadata(control.flow);
    edit(control);
    const before = JSON.stringify(control);
    const dir = retained ? join(resolve(retained), input.name + '-' + name.replaceAll('/', '-')) : mkdtempSync(join(tmpdir(), 'standby-equivalence-'));
    mkdirSync(dir, { recursive: true });
    const flowPath = join(dir, 'NOT-CHAIN-PROOF-flow.json');
    const terminalPath = join(dir, 'NOT-CHAIN-PROOF-terminal.json');
    const results: Result[] = [];
    try {
      writeFileSync(flowPath, JSON.stringify(control.flow));
      if (control.terminal) writeFileSync(terminalPath, JSON.stringify(control.terminal));
      // The verifier accepts flows only. No separate-terminal analogue is claimed.
      const commands: [string, string[]][] = [
        ...(!control.terminal ? [['verify-evidence', ['scripts/verify-evidence.mjs', flowPath]] as [string, string[]]] : []),
        ['analyze-economics', ['scripts/analyze-economics.mjs', flowPath, ...(control.terminal ? ['--terminal', terminalPath] : [])]],
      ];
      for (const [seam, argv] of commands) {
        const stdoutPath = join(dir, seam + '.stdout.log'), stderrPath = join(dir, seam + '.stderr.log');
        const stdout = openSync(stdoutPath, 'w'), stderr = openSync(stderrPath, 'w');
        let child;
        try { child = spawnSync(process.execPath, argv, { cwd: root, stdio: ['ignore', stdout, stderr], timeout: 20_000 }); }
        finally { closeSync(stdout); closeSync(stderr); }
        assert.ifError(child.error);
        assert(child.status === 0 || child.status === 1, 'normal CLI exit required');
        const diagnostic = readFileSync(stderrPath, 'utf8');
        assert.doesNotMatch(diagnostic, /ENOENT|ENXIO|ERR_MODULE_NOT_FOUND|SyntaxError/, 'infrastructure failure is not rejection');
        results.push({ seam, argv: [process.execPath, ...argv], exitCode: child.status, accepted: child.status === 0, diagnostic });
      }
      for (const api of [buildObservedLedger, analyzeEconomics]) {
        try { api(control.flow, control.terminal); results.push({ seam: api.name, accepted: true, diagnostic: '' }); }
        catch (error) { results.push({ seam: api.name, accepted: false, diagnostic: String(error) }); }
        assert.equal(JSON.stringify(control), before, api.name + ': supplied objects unchanged');
      }
      const outcome = { name, input: input.path, inputSha256: input.sha256, synthetic: true, label: 'NOT CHAIN PROOF',
        flowSha256: hash(readFileSync(flowPath)), terminalSha256: control.terminal ? hash(readFileSync(terminalPath)) : null,
        terminalMode: control.terminal ? 'separate API argument and economics --terminal; verifier not applicable' : 'repeated embedded copies in complete flow',
        expectedAccepted: !rejection, expectedDiagnostic: rejection?.source ?? null, results };
      writeFileSync(join(dir, 'outcome.json'), JSON.stringify(outcome, null, 2));
      t.diagnostic(JSON.stringify(outcome));
      assert.equal(JSON.stringify(control), before, 'supplied objects unchanged');
      assert.equal(hash(readFileSync(input.path)), input.sha256, 'authentic bytes unchanged');
      for (const result of results) {
        assert.equal(result.accepted, !rejection, result.seam + ': ' + name + ': ' + result.diagnostic);
        if (rejection) assert.match(result.diagnostic, rejection, result.seam + ': intended rejection');
      }
    } finally { if (!retained) rmSync(dir, { recursive: true, force: true }); }
  });
}

check('positive/identical-embedded-copies', () => {});
check('positive/repeated-before-equivalent-offset', ({ flow }) => {
  const network = flow.paid.feeProof.before.network;
  network.blockTime = offset(network.blockTime, 60);
});
check('positive/terminal-before-equivalent-offset', control => {
  control.terminal = structuredClone(control.flow.replay.snapshot);
  const network = control.terminal.feeProof.before.network;
  network.blockTime = offset(network.blockTime, 60);
});

// Each context uses the real flow APIs and only the CLI argument supported there.
const contexts = ['repeated', 'terminal'] as const;
const fields = ['before', 'afterRefusal', 'afterControl'] as const;
function metadataCase(context: typeof contexts[number], name: string,
  edit: (target: any, control: Control) => void, rejection?: RegExp) {
  check(name + '/' + context, control => {
    if (context === 'terminal') control.terminal = structuredClone(control.flow.replay.snapshot);
    edit((control.terminal ?? control.flow.paid).feeProof, control);
  }, rejection);
}
for (const context of contexts) for (const field of fields) {
  for (const minutes of [60, -330]) metadataCase(context, 'positive/' + field + '-offset-' + minutes, target => {
    target[field].network.blockTime = offset(target[field].network.blockTime, minutes);
  });
  for (const [name, base, equivalent] of [
    ['absent-zero', '', '000000000'], ['padded-fraction', '125', '125000000'],
    ['submillisecond-padding', '1234567', '123456700'],
  ]) metadataCase(context, 'positive/' + field + '-' + name, (target, { flow, terminal }) => {
    for (const s of [...checkpoints(flow), ...(terminal ? [terminal] : [])]) for (const k of fields) {
      s.feeProof[k].network.blockTime = fractional(s.feeProof[k].network.blockTime, base);
    }
    target[field].network.blockTime = fractional(target[field].network.blockTime, equivalent);
  });
  metadataCase(context, 'negative/' + field + '-one-nanosecond', (target, { flow, terminal }) => {
    for (const s of [...checkpoints(flow), ...(terminal ? [terminal] : [])]) for (const k of fields) {
      s.feeProof[k].network.blockTime = fractional(s.feeProof[k].network.blockTime, '123456788');
    }
    target[field].network.blockTime = fractional(target[field].network.blockTime, '123456789');
  }, /same block height.*conflicting recorded block times|terminal snapshot does not agree/i);
}
for (const context of contexts) {
  for (const [name, value] of [
    ['text', 'not-a-time'], ['missing-zone', '2026-12-13T00:00:00'],
    ['ten-digits', '2026-12-13T00:00:00.1234567890Z'],
    ['offset', '2026-12-13T00:00:00+25:00'], ['null', null], ['number', 0],
  ] as const) metadataCase(context, 'negative/malformed-' + name, target => {
    target.before.network.blockTime = value;
  }, /recorded block time must be valid/i);
  const disagreement = /fee proof repeated copies disagree|terminal snapshot does not agree/i;
  for (const key of ['rpcUrl', 'signerMode', 'chainId', 'environment', 'realmPath', 'sourcePath']) {
    metadataCase(context, 'negative/network-' + key, target => {
      target.before.network[key] += '-NOT-CHAIN-PROOF';
    }, /network identity changed|terminal snapshot.*network identity/i);
  }
  metadataCase(context, 'negative/network-label', target => { target.before.network.label += '-NOT-CHAIN-PROOF'; }, disagreement);
  metadataCase(context, 'negative/network-observedAt-is-literal', target => {
    target.before.network.observedAt = offset(target.before.network.observedAt, 60);
  }, disagreement);
  metadataCase(context, 'negative/network-field-removal', target => { delete target.before.network.label; }, disagreement);
  metadataCase(context, 'negative/proof-metadata', target => { target.fundedTotal = String(BigInt(target.fundedTotal) + 1n); }, disagreement);
  metadataCase(context, 'negative/receipt-reference', target => { target.controlHash += '-NOT-CHAIN-PROOF'; }, disagreement);
  metadataCase(context, 'negative/financial-balance', (target, { flow }) => {
    target.before.bankBalances[flow.challenged.accounts.mara] = String(BigInt(target.before.bankBalances[flow.challenged.accounts.mara]) + 1n);
  }, disagreement);
  metadataCase(context, 'negative/actor', (target, { flow }) => {
    target.before.realm.batches.find((b: any) => b.id === flow.proof.batchId).mara = flow.challenged.accounts.bob;
  }, disagreement);
  metadataCase(context, 'negative/receipt-fee', (target, { flow }) => {
    // Complete receipt metadata, outside the designated network timestamp path.
    for (const s of checkpoints(flow)) s.feeProof.before.receipts = structuredClone(flow.beforeExchange.receipts);
    target.before.receipts ??= structuredClone(flow.beforeExchange.receipts);
    target.before.receipts[0].fee = String(BigInt(target.before.receipts[0].fee) + 1n);
  }, /inconsistent duplicate receipt|terminal snapshot does not agree/i);
  metadataCase(context, 'positive/arbitrary-blockTime-financial-matching', (_target, control) => {
    withFinancialMetadata(control, fractional(control.flow.challenged.network.blockTime, '125'));
  });
  for (const location of ['proof', 'state', 'financial', 'network-extra']) metadataCase(context, 'negative/arbitrary-blockTime-' + location, (target, { flow, terminal }) => {
    const container = (proof: any) => location === 'proof' ? proof : location === 'state' ? proof.before : location === 'financial' ? proof.before.realm : proof.before.network.extra = (proof.before.network.extra ?? {});
    const time = fractional(flow.challenged.network.blockTime, '125');
    if (location === 'financial') withFinancialMetadata({ flow, terminal }, time);
    else for (const s of [...checkpoints(flow), ...(terminal ? [terminal] : [])]) container(s.feeProof).blockTime = time;
    container(target).blockTime = fractional(time, '125000000');
  }, context === 'repeated' ? /fee proof repeated copies disagree/i : /terminal snapshot does not agree/i);
  metadataCase(context, 'positive/set-like-array-order', target => {
    for (const field of fields) {
      target[field].realm.deposits.reverse(); target[field].source.deposits.reverse();
      target[field].realm.batches.reverse();
      for (const d of target[field].realm.deposits) d.positions.reverse();
      for (const b of target[field].realm.batches) b.authorized.reverse();
    }
  });
  metadataCase(context, 'negative/ordered-array', (target, { flow, terminal }) => {
    for (const s of [...checkpoints(flow), ...(terminal ? [terminal] : [])]) s.feeProof.args = ['first', 'second'];
    target.args.reverse();
  }, disagreement);
}
check('positive/authentic-without-added-metadata', ({ flow }) => {
  for (const s of checkpoints(flow)) for (const field of fields) delete s.feeProof[field].network;
});
check('positive/later-terminal-observation', control => {
  control.terminal = structuredClone(control.flow.replay.snapshot);
  control.terminal.network.height = String(BigInt(control.terminal.network.height) + 1n);
  control.terminal.network.blockTime = new Date(Date.parse(control.terminal.network.blockTime) + 60_000).toISOString();
  control.terminal.feeProof.afterControl.network.blockTime = offset(control.terminal.feeProof.afterControl.network.blockTime, -330);
});
