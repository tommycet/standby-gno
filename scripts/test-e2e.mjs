import { spawn } from 'node:child_process';

const scopes = {
  site: ['site.spec.ts'],
  production: ['judge.spec.ts', 'judge-states.spec.ts', 'judge-bytes.spec.ts', 'judge-layout.spec.ts', 'judge-economics.spec.ts', 'judge-lifecycle.spec.ts'],
  'local:revoke': ['local-revoke.spec.ts'],
  'local:flow': ['attribution.spec.ts', 'live-health.spec.ts', 'live-keyboard.spec.ts', 'revoke.spec.ts', 'winning-flow.spec.ts'],
  'ui:outcome': ['transaction-outcome.spec.ts'],
  'public:recovery': ['public-recovery.spec.ts'],
};
const [scope, ...options] = process.argv.slice(2);
if (!Object.hasOwn(scopes, scope)) {
  console.error('Choose a browser scope: site, production, ui:outcome, local:revoke, local:flow, or public:recovery. See README.md for two independent fresh local deployments.');
  process.exit(2);
}
// Keep file selection and single-execution policy fixed; allow evidence destinations and collection only.
for (let i = 0; i < options.length; i++) {
  const option = options[i];
  if (option === '--list') continue;
  if (option === '--reporter' || option === '--output') {
    if (!options[++i] || options[i].startsWith('-')) throw new Error('Missing value for ' + option);
    continue;
  }
  if (/^--(?:reporter|output)=.+/.test(option)) continue;
  throw new Error('Unsupported browser option: ' + option);
}
const env = { ...process.env };
const listing = options.includes('--list');
if (scope === 'ui:outcome' && !listing) env.STANDBY_UI_OUTCOME = '1';
if (scope.startsWith('local:')) {
  if (!listing) {
    if (env.STANDBY_NETWORK && env.STANDBY_NETWORK !== 'local') throw new Error('Local scope requires STANDBY_NETWORK=local.');
    if (env.STANDBY_RESUME_CHECKPOINTS || env.STANDBY_RECOVERY_CHECKPOINTS) throw new Error('Local scope requires a fresh deployment with checkpoint overrides unset.');
    if (scope === 'local:revoke' && env.STANDBY_EARLY_SECONDS !== '240') throw new Error('Set STANDBY_EARLY_SECONDS=240 in BOTH the DEV/API and revoke test terminals.');
  }
  env.STANDBY_NETWORK = 'local';
  env.JUDGE_BASE_URL = 'http://127.0.0.1:5173';
} else if (scope === 'production' || scope === 'site') {
  env.JUDGE_BASE_URL ??= 'http://127.0.0.1:4173';
}
const files = scopes[scope].map(file => 'tests/browser/' + file.replaceAll('.', '\.') + '$');
const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...files,
  '--workers=1', '--retries=0', '--repeat-each=1', '--forbid-only',
  '--output=test-results/' + scope.replaceAll(':', '-'), ...options], { stdio: 'inherit', env });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
