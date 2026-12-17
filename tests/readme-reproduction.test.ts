import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

// Run the development guide linked by the README. All external recipe commands are explicit logging
// fixtures; filesystem effects are confined to disposable synthetic directories.
// npm/node never install, launch a service, contact a network or sign anything.
// Keep every fixture, including failed cases, for inspection.
const root = resolve(import.meta.dirname, '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const development = readFileSync(join(root, 'docs/build/DEVELOPMENT.md'), 'utf8');
const blocks = [...development.matchAll(/^([~\x60]{3,})sh\n([\s\S]*?)^\1\s*$/gm)].map(match => match[2]);
function blockContaining(marker: string) {
  const found = blocks.filter(block => block.includes(marker));
  assert.equal(found.length, 1, 'one exact fenced shell block must contain ' + marker);
  return found[0]!;
}
const recipes = {
  copies: blockContaining('STANDBY_BROWSER_COPIES='),
  live: blockContaining('npm run chain:start'),
};
const artifactParent = resolve(process.env.README_REPRODUCTION_ARTIFACTS || tmpdir());
mkdirSync(artifactParent, { recursive: true });
const artifacts = mkdtempSync(join(artifactParent, 'readme-offline-'));
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
writeFileSync(join(artifacts, 'README.md'), readme);
writeFileSync(join(artifacts, 'DEVELOPMENT.md'), development);
console.log('OFFLINE README FIXTURES (retained): ' + artifacts);

type Entry = { tool: string; cwd: string; args: string[] };
function exercise(recipe: keyof typeof recipes, mode: string) {
  const home = join(artifacts, recipe + '-' + mode);
  const source = join(home, 'synthetic source with spaces');
  const copies = join(home, 'allocated copies with spaces');
  const bin = join(home, 'logging tools');
  mkdirSync(source, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, 'package.json'), '{"type":"commonjs"}\n');
  for (const name of ['apps', 'chain', 'docs', 'research', 'scripts', 'server', 'shared', 'tests', '.toolchains']) {
    mkdirSync(join(source, name));
    writeFileSync(join(source, name, 'fixture-marker'), 'SYNTHETIC OFFLINE INPUT; NO EXECUTABLE OR TOOLCHAIN\n');
  }
  for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'playwright.config.ts']) {
    writeFileSync(join(source, name), 'SYNTHETIC OFFLINE METADATA\n');
  }
  const sentinel = join(source, '.local', 'standby', 'caller-sentinel');
  mkdirSync(dirname(sentinel), { recursive: true });
  writeFileSync(sentinel, 'SYNTHETIC EXISTING CALLER STATE; PRESERVE BYTES\n');
  const sentinelBefore = sha(readFileSync(sentinel));
  const snippet = join(home, 'exact-readme-block.sh');
  writeFileSync(snippet, recipes[recipe]);
  const callsPath = join(home, 'calls.jsonl');
  const driver = join(home, 'logging-tool.cjs');
  writeFileSync(driver, [
    "const fs = require('node:fs'); const path = require('node:path');",
    "const tool = path.basename(process.argv[1]); const args = process.argv.slice(2);",
    "const mode = process.env.FIXTURE_MODE; const copies = process.env.FIXTURE_COPIES;",
    "const log = process.env.FIXTURE_CALLS;",
    "fs.appendFileSync(log, JSON.stringify({tool, cwd:process.cwd(), args}) + '\\n');",
    "const count = name => fs.readFileSync(log, 'utf8').trim().split('\\n').filter(line => JSON.parse(line).tool === name).length;",
    "const owned = p => { const r=path.resolve(p); if (r !== copies && !r.startsWith(copies + path.sep)) throw Error('fixture refused outside allocation: '+p); return r; };",
    "if (tool === 'uname') { console.log(mode === 'unsupported-host' ? 'Darwin' : 'Linux'); }",
    "else if (tool === 'mktemp') {",
    "  if (args.join(' ') !== '-d') throw Error('unexpected allocation arguments');",
    "  if (mode === 'mktemp-failure') process.exit(17);",
    "  if (mode === 'empty-allocation') process.exit(0);",
    "  if (mode === 'root-allocation') { console.log('/'); process.exit(0); }",
    "  if (mode === 'missing-allocation') { console.log(copies); process.exit(0); }",
    "  if (mode === 'relative-allocation') { console.log('relative copies'); process.exit(0); }",
    "  fs.mkdirSync(copies);",
    "  if (mode === 'symlink-allocation') { const link=copies+' link'; fs.symlinkSync(copies,link); console.log(link); }",
    "  else console.log(copies);",
    "}",
    "else if (tool === 'mkdir') {",
    "  if (mode === 'mkdir-failure') process.exit(17);",
    "  if (['mktemp-failure','empty-allocation','root-allocation','relative-allocation','symlink-allocation','unowned-allocation'].includes(mode)) process.exit(0);",
    "  for (const target of args) fs.mkdirSync(owned(target));",
    "}",
    "else if (tool === 'cp') {",
    "  if (['mktemp-failure','empty-allocation','root-allocation','relative-allocation','symlink-allocation','unowned-allocation'].includes(mode)) process.exit(0);",
    "  const destination=owned(args.at(-1));",
    "  if (mode === 'cp-failure-' + count('cp')) { fs.writeFileSync(path.join(destination,'partial-copy-marker'),'SYNTHETIC PARTIAL COPY; PRESERVE\\n'); process.exit(17); }",
    "  for (const name of args.filter(arg => arg !== '-R').slice(0,-1)) fs.cpSync(path.resolve(name),path.join(destination,path.basename(name)),{recursive:true});",
    "}",
    "else if (tool === 'npm') {",
    "  if (process.env.FIXTURE_RECIPE === 'copies') { if (args.join(' ') !== 'ci') throw Error('unexpected copy npm command'); }",
    "  if (mode === 'install-failure-' + count('npm')) process.exit(17);",
    "}",
    "else if (tool !== 'node') throw Error('unexpected tool');",
  ].join('\n') + '\n');
  for (const name of ['uname', 'mktemp', 'mkdir', 'cp', 'npm', 'node']) {
    writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + readFileSync(driver, 'utf8'), { mode: 0o755 });
  }
  // The test builtin is wrapped only to model unavailable /proc or ownership.
  // The extracted guide text is never rewritten or replaced by a proposal.
  const wrapper = [
    'test() {',
    '  if [ "$1" = -r ]; then',
    '    printf \'{"tool":"proc-readability","cwd":"fixture","args":["%s"]}\\n\' "$2" >> "$FIXTURE_CALLS"',
    '    case "$FIXTURE_MODE:$2" in no-proc-stat:/proc/self/stat|no-proc-cmdline:/proc/self/cmdline) return 1 ;; esac',
    '  fi',
    '  if [ "$1" = -O ] && [ "$FIXTURE_MODE" = unowned-allocation ]; then return 1; fi',
    '  command test "$@"',
    '}',
    'standby_fixture_options=$-',
    '. "$FIXTURE_SNIPPET"',
    'standby_fixture_exit=$?',
    'printf "%s\\n%s\\n" "$standby_fixture_options" "$-" > "$FIXTURE_OPTIONS"',
    'exit "$standby_fixture_exit"',
  ].join('\n') + '\n';
  writeFileSync(join(home, 'caller-shell.sh'), wrapper);
  const env = {
    PATH: bin, FIXTURE_MODE: mode, FIXTURE_RECIPE: recipe,
    FIXTURE_COPIES: copies, FIXTURE_CALLS: callsPath,
    FIXTURE_SNIPPET: snippet, FIXTURE_OPTIONS: join(home, 'caller-options.txt'),
  };
  const result = spawnSync('/bin/sh', [join(home, 'caller-shell.sh')], { cwd: source, env, encoding: 'utf8', timeout: 10_000 });
  writeFileSync(join(home, 'stdout.log'), result.stdout || '');
  writeFileSync(join(home, 'stderr.log'), result.stderr || '');
  const calls: Entry[] = existsSync(callsPath) ? readFileSync(callsPath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  const record = {
    fixture: 'logging-only offline tools; no real npm/node/native/network/signing', recipe, mode,
    snippetSha256: sha(recipes[recipe]), readmeSha256: sha(readme), developmentSha256: sha(development),
    exitCode: result.status, error: result.error?.message, signal: result.signal,
    stdoutSha256: sha(result.stdout || ''), stderrSha256: sha(result.stderr || ''), calls,
    callerSentinelBefore: sentinelBefore, callerSentinelAfter: sha(readFileSync(sentinel)),
  };
  writeFileSync(join(home, 'result.json'), JSON.stringify(record, null, 2) + '\n');
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(record.callerSentinelAfter, sentinelBefore, 'caller .local bytes must be identical');
  assert.ok(existsSync(join(home, 'caller-options.txt')), 'recipe must return control to the caller shell');
  const [before, after] = readFileSync(join(home, 'caller-options.txt'), 'utf8').split('\n');
  assert.equal(after, before, 'recipe must not change caller shell options');
  assert.equal(existsSync(join(copies, 'revoke', '.local')), false);
  assert.equal(existsSync(join(copies, 'flow', '.local')), false);
  return { ...result, calls, home, source, copies };
}

test('exact browser-copy block accepts paths with spaces and preserves caller state and shell options', () => {
  const r = exercise('copies', 'success');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls.filter(e => e.tool === 'npm').map(e => [e.cwd, e.args]), [
    [join(r.copies, 'revoke'), ['ci']], [join(r.copies, 'flow'), ['ci']],
  ]);
  for (const scenario of ['revoke', 'flow']) {
    assert.equal(readFileSync(join(r.copies, scenario, '.toolchains', 'fixture-marker'), 'utf8'), 'SYNTHETIC OFFLINE INPUT; NO EXECUTABLE OR TOOLCHAIN\n');
    assert.ok(existsSync(join(r.copies, scenario, 'apps', 'fixture-marker')));
  }
  assert.equal(r.stdout, 'Revoke copy: ' + r.copies + '/revoke\nFlow copy: ' + r.copies + '/flow\n');
});

for (const mode of ['mktemp-failure', 'empty-allocation', 'root-allocation', 'missing-allocation', 'relative-allocation', 'symlink-allocation', 'unowned-allocation']) {
  test('exact browser-copy block rejects ' + mode + ' before mkdir/cp/npm', () => {
    const r = exercise('copies', mode);
    assert.notEqual(r.status, 0, 'unsafe allocation must return nonzero');
    assert.deepEqual(r.calls.filter(e => ['mkdir', 'cp', 'npm', 'node'].includes(e.tool)), [], 'no copy/install/launch may follow an invalid allocation');
    assert.doesNotMatch(r.stdout, /(?:Revoke|Flow) copy:/);
  });
}

for (const mode of ['mkdir-failure', 'cp-failure-1', 'cp-failure-2', 'cp-failure-3', 'install-failure-1', 'install-failure-2']) {
  test('exact browser-copy block stops at ' + mode + ' and retains partial preparation', () => {
    const r = exercise('copies', mode);
    assert.equal(r.status, 17, 'first preparation failure must propagate');
    assert.doesNotMatch(r.stdout, /(?:Revoke|Flow) copy:/, 'failure must not print success paths');
    const npm = r.calls.filter(e => e.tool === 'npm');
    const cp = r.calls.filter(e => e.tool === 'cp');
    assert.equal(npm.length, mode.startsWith('install-failure-') ? Number(mode.at(-1)) : 0);
    if (mode.startsWith('cp-failure-')) {
      assert.equal(cp.length, Number(mode.at(-1)), 'no further copy attempt');
      assert.ok(existsSync(join(r.copies, 'revoke', 'partial-copy-marker')), 'failed copy evidence retained');
    }
    if (mode === 'mkdir-failure') assert.equal(cp.length, 0);
    if (mode !== 'install-failure-2') assert.equal(cp.some(e => e.args.at(-1) === join(r.copies, 'flow') + '/'), false, 'do not advance to flow');
    assert.ok(existsSync(r.copies), 'allocation retained for diagnosis');
  });
}

for (const recipe of ['live', 'copies'] as const) {
  for (const mode of ['unsupported-host', 'no-proc-stat', 'no-proc-cmdline']) {
    test('exact ' + recipe + ' block rejects ' + mode + ' before any local state/key operation', () => {
      const r = exercise(recipe, mode);
      assert.notEqual(r.status, 0, 'unsupported native platform must be rejected');
      assert.deepEqual(r.calls.filter(e => !['uname', 'proc-readability'].includes(e.tool)), []);
      assert.match(r.stderr, /Linux.*\/proc/);
      assert.equal(existsSync(r.copies), false, 'platform rejection precedes allocation');
      assert.deepEqual(readdirSync(join(r.source, '.local', 'standby')), ['caller-sentinel']);
    });
  }
}

test('exact live-local block permits readable Linux and preserves install/test/start/dev order using logging fixtures', () => {
  const r = exercise('live', 'success');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls.filter(e => e.tool === 'npm').map(e => e.args), [
    ['ci'], ['run', 'toolchain:install'], ['run', 'test:chain'], ['run', 'chain:start'], ['run', 'dev'],
  ]);
  assert.equal(r.calls[0]?.tool, 'uname', 'platform check must precede npm and launches');
});

test('production scope has an explicit two-terminal strict-port preview prerequisite', () => {
  const verify = development.split('## Verify it\n')[1]!;
  const first = [...verify.matchAll(/^([~\x60]{3,})sh\n([\s\S]*?)^\1\s*$/gm)][0]![2]!;
  assert.doesNotMatch(first, /^\s*npm run test:e2e:production\s*(?:#.*)?$/m, 'initial checklist must not invoke tests before a preview exists');
  const production = blockContaining('# Terminal A');
  const [terminalA, terminalB] = production.split('# Terminal B');
  assert.match(terminalA!, /npm run build[\s\S]*vite preview[^\n]*--port 4173[^\n]*--strictPort/);
  assert.match(terminalB!, /npm run test:e2e:production/);
  assert.match(development, /two-terminal production instructions/);
});

test('README links the tested guide, which separates receipt evidence, held-writer resolution and the historical signed public replay', () => {
  assert.match(readme, /\[[^\]]+\]\(docs\/build\/DEVELOPMENT\.md\)/);
  assert.match(development, /\[[^\]]+\]\(\.\.\/release\/APPLICATION-RECOVERY\.md\)/);
  assert.match(development, /does not clear[^.\n]*writer hold/);
  assert.match(development, /independent[^.\n]*exit/i);
  assert.match(development, /exact[^.\n]*outcome/i);
  assert.match(development, /restart[^.\n]*in-memory hold/i);
  assert.match(development, /historical fixture-specific/i);
  assert.match(development, /new signed refused reward replay/i);
  assert.match(development, /explicit public authorization/i);
  assert.match(development, /resolved writer hold/i);
});

test('owner step six names the persistent post-reward accounting disclosure and preserves core-flow-first boundaries', () => {
  const recording = readFileSync(join(root, 'docs/release/OWNER-RECORDING.md'), 'utf8');
  const step6 = recording.split('\n6. ')[1]!.split('\n7. ')[0]!;
  assert.match(step6, /scroll to[^.\n]*\*\*Recorded cash costs and remaining rights\*\*/i);
  assert.match(recording, /two authored Gno realms.*native custody.*exact three-party settlement/);
  assert.ok(recording.indexOf('5. Original reward') < recording.indexOf('6. Detailed recorded accounting'));
  for (const disclosure of ['common control', 'principal holder', '-354100 ugnot', 'all-cost profit remains unknown', 'publisher identity']) assert.ok(recording.includes(disclosure), disclosure);
});
