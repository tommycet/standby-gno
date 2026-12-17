import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const groups: Record<string, string[]> = {
  site: ['site.spec.ts'],
  production: ['judge-bytes.spec.ts', 'judge-economics.spec.ts', 'judge-layout.spec.ts', 'judge-lifecycle.spec.ts', 'judge-states.spec.ts', 'judge.spec.ts'],
  'ui:outcome': ['transaction-outcome.spec.ts'],
  'local:revoke': ['local-revoke.spec.ts'],
  'local:flow': ['attribution.spec.ts', 'live-health.spec.ts', 'live-keyboard.spec.ts', 'revoke.spec.ts', 'winning-flow.spec.ts'],
  'public:recovery': ['public-recovery.spec.ts'],
};

function collect(command: string) {
  const result = spawnSync('npm', ['run', command, '--', '--list', '--reporter=json'], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const text = result.stdout.slice(result.stdout.indexOf('{'));
  const report = JSON.parse(text);
  assert.equal(report.errors.length, 0);
  return report;
}

test('unscoped browser command refuses incompatible signed scenarios before collection', () => {
  const result = spawnSync('npm', ['run', 'test:e2e', '--', '--list'], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 2, 'choose production, local:revoke or local:flow; collecting revoke and winning-flow together reuses funded state');
  assert.match(result.stdout + result.stderr, /production.*revoke.*flow/s);
});

for (const [scope, files] of Object.entries(groups)) {
  test(scope + ' command collects its exact suite, without signing or requiring running services', () => {
    assert.ok(pkg.scripts['test:e2e:' + scope], 'missing exported scoped command');
    const report = collect('test:e2e:' + scope);
    assert.deepEqual(report.suites.map((suite: { file: string }) => suite.file.split('/').at(-1)), [...files].sort());
    const specs = report.suites.flatMap((suite: { specs: { title: string }[] }) => suite.specs);
    const counts: Record<string, number> = { site: 2, production: 35, 'ui:outcome': 3, 'local:revoke': 1, 'local:flow': 13, 'public:recovery': 1 };
    assert.equal(specs.length, counts[scope]);
    assert.equal(report.config.workers, 1);
    assert.equal(report.config.projects[0].retries, 0);
    assert.equal(report.config.projects[0].repeatEach, 1);
    if (scope === 'local:flow') {
      assert.deepEqual(report.suites.at(-1).specs.map((spec: { title: string }) => spec.title), [
        'the browser verifies principal and Alice’s retained reward, with fee proof when its batch is live',
        'source outages expose a retry and never fabricate a payment',
        'a stale snapshot blocks claim only after its fresh control enables signing',
        'a stale snapshot blocks reward only after its fresh control enables signing',
      ]);
    }
  });
}

test('scoped commands partition every browser file including explicit public recovery', () => {
  const selected = Object.values(groups).flat();
  assert.equal(new Set(selected).size, selected.length);
  assert.deepEqual([...selected].sort(), readdirSync('tests/browser').filter(file => file.endsWith('.spec.ts')).sort());
});

test('the required command helper is included in the curated source export', async () => {
  const { RELEASE_ALLOWLIST } = await import('../scripts/export-release.mjs');
  assert.ok(RELEASE_ALLOWLIST.some(rule => rule.path === 'scripts/test-e2e.mjs'));
});

test('local execution refuses public targets, checkpoints and a missing revoke interval before browser launch', () => {
  for (const [scope, overrides, message] of [
    ['local:revoke', { STANDBY_EARLY_SECONDS: '' }, /BOTH the DEV\/API/],
    ['local:flow', { STANDBY_NETWORK: 'onyx' }, /STANDBY_NETWORK=local/],
    ['local:flow', { STANDBY_RESUME_CHECKPOINTS: 'synthetic-checkpoint' }, /fresh deployment/],
  ] as const) {
    const env = { ...process.env, STANDBY_NETWORK: 'local', STANDBY_RESUME_CHECKPOINTS: '', STANDBY_RECOVERY_CHECKPOINTS: '', ...overrides };
    const result = spawnSync(process.execPath, ['scripts/test-e2e.mjs', scope], { env, encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stdout, /Running \d+ tests?/);
  }
});

test('scoped commands refuse selectors and execution overrides that could omit required coverage or replay writes', () => {
  for (const option of ['--grep=only-one', '--workers=2', '--retries=1', '--repeat-each=2', 'winning-flow.spec.ts']) {
    const result = spawnSync(process.execPath, ['scripts/test-e2e.mjs', 'local:flow', option], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unsupported browser option/);
    assert.doesNotMatch(result.stdout, /Running \d+ tests?/);
  }
});
