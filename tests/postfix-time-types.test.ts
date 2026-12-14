import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { analyzeEconomics, buildObservedLedger } from '../shared/economics.ts';

const root = resolve(import.meta.dirname, '..');
const fresh = process.env.STANDBY_FRESH_FLOW_EVIDENCE;
const retained = process.env.STANDBY_TIME_TYPE_EVIDENCE_DIR;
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

const fields = ['before', 'afterRefusal', 'afterControl'] as const;
function withMetadata(flow: any) {
  for (const snapshot of [flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot]) for (const field of fields) {
    snapshot.feeProof[field].network = { ...flow.challenged.network,
      height: String(BigInt(flow.challenged.network.height) - 1n),
      blockTime: new Date(Date.parse(flow.challenged.network.blockTime) - 1000).toISOString().slice(0, 19) + '.123456789Z' };
  }
}
interface Control { flow: any; terminal?: any }
interface Result { seam: string; accepted: boolean; diagnostic: string; exitCode?: number | null; argv?: string[] }
function check(name: string, edit: (control: Control) => void, rejection?: RegExp, sampleClis = false) {
  for (const input of inputs) test('time-types/' + name + ' [' + input.name + ']', t => {
    const control: Control = { flow: structuredClone(input.flow) };
    withMetadata(control.flow);
    edit(control);
    const before = JSON.stringify(control);
    const id = input.name + '-' + name.replaceAll('/', '-');
    const scratch = resolve(root, '.scratch/time-types/tmp');
    mkdirSync(scratch, { recursive: true });
    const dir = retained ? join(resolve(retained), id) : mkdtempSync(join(scratch, 'case-'));
    mkdirSync(dir, { recursive: true });
    const flowPath = join(dir, 'NOT-CHAIN-PROOF-flow.json'), terminalPath = join(dir, 'NOT-CHAIN-PROOF-terminal.json');
    const results: Result[] = [];
    try {
      writeFileSync(flowPath, JSON.stringify(control.flow));
      if (control.terminal) writeFileSync(terminalPath, JSON.stringify(control.terminal));
      // Both APIs cover every original; expanded CLI coverage samples the local original.
      const commands: [string, string[]][] = sampleClis && input.name !== 'local' ? [] : [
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
        assert(child.status === 0 || child.status === 1, seam + ': normal exit required');
        const diagnostic = readFileSync(stderrPath, 'utf8');
        assert.doesNotMatch(diagnostic, /ENOENT|ENXIO|ERR_MODULE_NOT_FOUND|SyntaxError/, 'infrastructure failure is not rejection');
        results.push({ seam, argv: [process.execPath, ...argv], accepted: child.status === 0, exitCode: child.status, diagnostic });
      }
      for (const api of [buildObservedLedger, analyzeEconomics]) {
        try { api(control.flow, control.terminal); results.push({ seam: api.name, accepted: true, diagnostic: '' }); }
        catch (error) { results.push({ seam: api.name, accepted: false, diagnostic: error instanceof Error ? error.message : String(error) }); }
        assert.equal(JSON.stringify(control), before, api.name + ': input unchanged');
      }
      const outcome = { name, input: input.path, inputSha256: input.sha256, synthetic: true, label: 'NOT CHAIN PROOF',
        flowSha256: hash(readFileSync(flowPath)), terminalSha256: control.terminal ? hash(readFileSync(terminalPath)) : null,
        terminalMode: control.terminal ? 'API argument and economics --terminal; verifier not applicable' : 'repeated proof in flow',
        expectedAccepted: !rejection, expectedDiagnostic: rejection?.source ?? null, results };
      writeFileSync(join(dir, 'outcome.json'), JSON.stringify(outcome, null, 2));
      t.diagnostic(JSON.stringify(outcome));
      assert.equal(hash(readFileSync(input.path)), input.sha256, 'original archive bytes unchanged');
      assert.equal(hash(readFileSync(flowPath)), hash(JSON.stringify(control.flow)), 'CLI flow bytes unchanged');
      if (control.terminal) assert.equal(hash(readFileSync(terminalPath)), hash(JSON.stringify(control.terminal)), 'CLI terminal bytes unchanged');
      for (const result of results) {
        assert.equal(result.accepted, !rejection, result.seam + ': ' + name + ': ' + result.diagnostic);
        if (rejection) assert.match(result.diagnostic, rejection, result.seam + ': intended invariant');
      }
    } finally { if (!retained) rmSync(dir, { recursive: true, force: true }); }
  });
}

check('control/matching-string', () => {});
check('repeated/before-singleton-array', ({ flow }) => {
  const network = flow.paid.feeProof.before.network;
  network.blockTime = [network.blockTime];
}, /Recorded block time must be valid\./);

const invalid = /Recorded block time must be valid\./;
const nonstrings: [string, (time: string) => unknown][] = [
  ['singleton-array', time => [time]], ['nested-array', time => [[time]]],
  ['empty-array', () => []], ['multiple-array', time => [time, time]],
  ['object', time => ({ blockTime: time })], ['null', () => null],
  ['number', () => 1], ['true', () => true], ['false', () => false],
];
const contexts = ['repeated', 'terminal'] as const;
function proofCase(context: typeof contexts[number], name: string,
  edit: (target: any, control: Control) => void, rejection?: RegExp) {
  check(context + '/' + name, control => {
    if (context === 'terminal') control.terminal = structuredClone(control.flow.replay.snapshot);
    edit((control.terminal ?? control.flow.paid).feeProof, control);
  }, rejection, true);
}

check('control/matching-string-terminal', control => {
  control.terminal = structuredClone(control.flow.replay.snapshot);
});
check('control/absent-optional-network', ({ flow }) => {
  for (const s of [flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot]) for (const field of fields) delete s.feeProof[field].network;
});
function offset(time: string, minutes: number): string {
  const wholeSecond = new Date(Date.parse(time.slice(0, 19) + 'Z') + minutes * 60_000).toISOString().slice(0, 19);
  const n = Math.abs(minutes);
  return wholeSecond + time.slice(19, -1) + (minutes < 0 ? '-' : '+') +
    String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}
for (const context of contexts) for (const field of fields) {
  for (const [name, value] of nonstrings) {
    if (context === 'repeated' && field === 'before' && name === 'singleton-array') continue;
    proofCase(context, field + '-' + name, target => {
      target[field].network.blockTime = value(target[field].network.blockTime);
    }, invalid);
  }
  for (const minutes of [60, -330]) proofCase(context, field + '-offset-' + minutes, target => {
    target[field].network.blockTime = offset(target[field].network.blockTime, minutes);
  });
  proofCase(context, field + '-padded-fraction', (target, { flow, terminal }) => {
    for (const s of [flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot, ...(terminal ? [terminal] : [])]) {
      for (const key of fields) s.feeProof[key].network.blockTime = s.feeProof[key].network.blockTime.replace('.123456789Z', '.125Z');
    }
    target[field].network.blockTime = target[field].network.blockTime.replace('.125Z', '.125000000Z');
  });
  proofCase(context, field + '-nanosecond-disagreement', target => {
    target[field].network.blockTime = target[field].network.blockTime.replace('.123456789Z', '.123456788Z');
  }, /Same block height [0-9]+ has conflicting recorded block times\./);
}
for (const context of contexts) for (const [name, value] of nonstrings) {
  check(context + '/recorded-network-' + name, control => {
    if (context === 'terminal') control.terminal = structuredClone(control.flow.replay.snapshot);
    const network = (control.terminal ?? control.flow.paid).network;
    network.blockTime = value(network.blockTime);
  }, invalid, true);
}
