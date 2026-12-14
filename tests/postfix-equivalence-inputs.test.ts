import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, cpSync, openSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const scratch = resolve(root, '.scratch/test-followup/tmp');
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const bundled = ['research/final-qa/flow-evidence.json', 'research/final-qa/flow-evidence-onyx.json'];

interface SelectionResult { status: number | null; stdout: string; stderr: string }

function selection(fresh: (dir: string) => string | undefined, check: (result: SelectionResult, outcomes: any[]) => void) {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'selection-'));
  const retained = join(dir, 'outcomes');
  const env = { ...process.env, GOMAXPROCS: '1', TMPDIR: dir, STANDBY_EQUIVALENCE_EVIDENCE_DIR: retained };
  for (const key of ['NODE_OPTIONS', 'NODE_TEST_CONTEXT', 'STANDBY_FRESH_FLOW_EVIDENCE', 'STANDBY_EQUIVALENCE_ARCHIVE_ROOT']) delete (env as NodeJS.ProcessEnv)[key];
  const path = fresh(dir);
  if (path !== undefined) (env as NodeJS.ProcessEnv).STANDBY_FRESH_FLOW_EVIDENCE = path;
  try {
    // Explicit target and name avoid recursive default test discovery.
    const stdoutPath = join(dir, 'stdout.log'), stderrPath = join(dir, 'stderr.log');
    const stdout = openSync(stdoutPath, 'w'), stderr = openSync(stderrPath, 'w');
    let child;
    try { child = spawnSync(process.execPath, [
      '--test', '--test-concurrency=1', '--test-reporter=tap',
      '--test-name-pattern=timestamp-equivalence/positive/identical-embedded-copies',
      'tests/postfix-timestamp-equivalence.test.ts',
    ], { cwd: root, env, stdio: ['ignore', stdout, stderr], timeout: 30_000 }); }
    finally { closeSync(stdout); closeSync(stderr); }
    assert.ifError(child.error);
    const result = { status: child.status, stdout: readFileSync(stdoutPath, 'utf8'), stderr: readFileSync(stderrPath, 'utf8') };
    const outcomes = readdirSync(dir).includes('outcomes')
      ? readdirSync(retained).map(name => JSON.parse(readFileSync(join(retained, name, 'outcome.json'), 'utf8')))
      : [];
    console.log('input-contract/evidence ' + JSON.stringify({ selection: path ?? null, result, outcomes }));
    check(result, outcomes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function rejected(path: (dir: string) => string, diagnostic: RegExp) {
  selection(path, (result, outcomes) => {
    assert.equal(result.status, 1, String(result.stdout) + String(result.stderr));
    assert.match(String(result.stdout) + String(result.stderr), diagnostic);
    assert.equal(outcomes.length, 0, 'invalid selection fails before cases run');
  });
}

function accepted(result: SelectionResult, outcomes: any[], count: number) {
  assert.equal(result.status, 0, String(result.stdout) + String(result.stderr));
  assert.equal(outcomes.length, count, 'the named cases actually ran');
  for (const outcome of outcomes) {
    assert.equal(outcome.name, 'positive/identical-embedded-copies');
    assert.equal(outcome.synthetic, true, 'mutated test cases are not chain proof');
    assert.equal(outcome.results.length, 4);
    assert(outcome.results.every((result: any) => result.accepted));
    assert.equal(outcome.inputSha256, hash(readFileSync(outcome.input)), 'actual input hash retained');
  }
}

test('input-contract/unset selects both bundled archives', () => {
  selection(() => undefined, (result, outcomes) => {
    accepted(result, outcomes, 2);
    assert.deepEqual(outcomes.map(outcome => outcome.input).sort(), bundled.map(path => resolve(root, path)).sort());
  });
});

test('input-contract/empty selection fails visibly', () => {
  rejected(() => '', /fresh: regular archive required/);
});

test('input-contract/missing selection fails visibly', () => {
  rejected(dir => join(dir, 'missing.json'), /ENOENT/);
});

test('input-contract/directory selection fails visibly', () => {
  rejected(dir => dir, /fresh: regular archive required/);
});

test('input-contract/malformed JSON fails visibly', () => {
  rejected(dir => {
    const path = join(dir, 'NOT-CHAIN-PROOF-malformed.json');
    writeFileSync(path, '{not json');
    return path;
  }, /SyntaxError/);
});

test('input-contract/duplicate bytes at another path remain rejected', () => {
  rejected(dir => {
    const path = join(dir, 'NOT-CHAIN-PROOF-duplicate.json');
    writeFileSync(path, readFileSync(resolve(root, bundled[0]!)));
    return path;
  }, /distinct actual archives required/);
});

test('input-contract/synthetic distinct serialization retains its actual hash', () => {
  // This is a synthetic loader control, never another authentic history capture.
  selection(dir => {
    const path = join(dir, 'NOT-CHAIN-PROOF-reserialized.json');
    writeFileSync(path, readFileSync(resolve(root, bundled[0]!), 'utf8') + '\n');
    return path;
  }, (result, outcomes) => accepted(result, outcomes, 3));
});

test('input-contract/synthetic contradictory archive reaches actual validators', () => {
  selection(dir => {
    const flow = JSON.parse(readFileSync(resolve(root, bundled[0]!), 'utf8'));
    flow.paid.source.deposits.find((deposit: any) => deposit.id === flow.main.firstId).collected = false;
    const path = join(dir, 'NOT-CHAIN-PROOF-contradictory.json');
    writeFileSync(path, JSON.stringify(flow));
    return path;
  }, (result, outcomes) => {
    assert.equal(result.status, 1);
    assert.equal(outcomes.length, 3, 'selection accepts JSON before actual validation');
    const selected = outcomes.find(outcome => outcome.input.endsWith('NOT-CHAIN-PROOF-contradictory.json'));
    assert(selected);
    assert(selected.results.every((result: any) => !result.accepted));
    for (const result of selected.results) assert.match(result.diagnostic, /source collection agreement/i);
    assert.equal(selected.inputSha256, hash(readFileSync(selected.input)));
  });
});

test('input-contract/copied default layout accepts regenerated archives', t => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'default-layout-'));
  try {
    for (const path of ['tests', 'scripts', 'research/final-qa']) mkdirSync(join(dir, path), { recursive: true });
    cpSync(join(root, 'shared'), join(dir, 'shared'), { recursive: true });
    cpSync(join(root, 'server'), join(dir, 'server'), { recursive: true });
    for (const path of ['tests/postfix-timestamp-equivalence.test.ts', 'scripts/verify-evidence.mjs', 'scripts/analyze-economics.mjs']) {
      copyFileSync(join(root, path), join(dir, path));
    }
    // A supplied authentic fresh capture models the documented local producer.
    // Without it, swapping the two bundled captures still tests new default-path bytes.
    const replacement = process.env.STANDBY_FRESH_FLOW_EVIDENCE ?? join(root, bundled[1]!);
    copyFileSync(replacement, join(dir, bundled[0]!));
    copyFileSync(join(root, bundled[0]!), join(dir, bundled[1]!));
    const before = bundled.map(path => hash(readFileSync(join(dir, path))));
    const env: NodeJS.ProcessEnv = { ...process.env, GOMAXPROCS: '1', TMPDIR: dir, STANDBY_EQUIVALENCE_EVIDENCE_DIR: join(dir, 'outcomes') };
    for (const key of ['NODE_OPTIONS', 'NODE_TEST_CONTEXT', 'STANDBY_FRESH_FLOW_EVIDENCE', 'STANDBY_EQUIVALENCE_ARCHIVE_ROOT']) delete env[key];
    for (const [name, argv] of [
      ['verify', ['scripts/verify-evidence.mjs', bundled[0]!]],
      ['economics', ['scripts/analyze-economics.mjs', bundled[0]!]],
      ['regression', ['--test', '--test-concurrency=1', '--test-reporter=tap',
        '--test-name-pattern=timestamp-equivalence/positive/identical-embedded-copies', 'tests/postfix-timestamp-equivalence.test.ts']],
    ] as [string, string[]][]) {
      const stdoutPath = join(dir, name + '.stdout.log'), stderrPath = join(dir, name + '.stderr.log');
      const stdout = openSync(stdoutPath, 'w'), stderr = openSync(stderrPath, 'w');
      let child;
      try { child = spawnSync(process.execPath, argv, { cwd: dir, env, stdio: ['ignore', stdout, stderr], timeout: 30_000 }); }
      finally { closeSync(stdout); closeSync(stderr); }
      const result = { argv: [process.execPath, ...argv], cwd: dir, exitCode: child.status,
        stdout: readFileSync(stdoutPath, 'utf8'), stderr: readFileSync(stderrPath, 'utf8') };
      t.diagnostic(JSON.stringify(result));
      assert.ifError(child.error);
      assert.equal(child.status, 0, result.stdout + result.stderr);
    }
    const outcomes = readdirSync(join(dir, 'outcomes')).map(name => JSON.parse(readFileSync(join(dir, 'outcomes', name, 'outcome.json'), 'utf8')));
    t.diagnostic(JSON.stringify({ replacement, inputSha256: hash(readFileSync(replacement)), outcomes }));
    accepted({ status: 0, stdout: '', stderr: '' }, outcomes, 2);
    assert.deepEqual(outcomes.map(outcome => outcome.input).sort(), bundled.map(path => join(dir, path)).sort());
    assert.deepEqual(bundled.map(path => hash(readFileSync(join(dir, path)))), before, 'regenerated inputs unchanged');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
