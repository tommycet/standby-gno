import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

type Lifetime = { pid: number; token: string; file: string; capture?: string; controlled?: boolean };

function observe(pid: number) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { state: fields[0], token: fields[19], args: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0') };
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code!)) return null;
    throw error;
  }
}

async function supervise(kind: string, t: { diagnostic: (message: string) => void }, fault?: 'harness-error' | 'assertion-error') {
  const work = await mkdtemp(join(tmpdir(), 'standby-cleanup-'));
  const project = join(work, 'project');
  const temporary = join(work, 'tmp');
  const evidence = process.env.LAUNCH_CLEANUP_EVIDENCE_DIR
    ? join(process.env.LAUNCH_CLEANUP_EVIDENCE_DIR, basename(work)) : join(work, 'evidence');
  await mkdir(evidence, { recursive: true });
  const source = await readFile(process.env.LAUNCH_CLEANUP_TEST_SOURCE || resolve(import.meta.dirname, 'chain-launcher.test.ts'), 'utf8');
  const registry = join(work, 'supervisor-children.jsonl');
  const processes = join(work, 'supervisor-processes.jsonl');
  const signals = join(work, 'inner-signals.jsonl');
  const inner = join(project, 'tests/chain-launcher.test.ts');
  const audit = join(work, 'audit.mjs');
  const report: any = {
    kind, fault, work, sourceSha256: createHash('sha256').update(source).digest('hex'),
    mutation: 'Copied fixture registration only; actual token/path retained independently for final supervisor cleanup.',
    supervisor: [],
  };
  async function rows(file: string): Promise<any[]> {
    let text;
    try { text = await readFile(file, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    return text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  try {
    for (const dir of ['scripts', 'tests']) await mkdir(join(project, dir), { recursive: true });
    for (const file of ['chain.mjs', 'native.mjs']) await copyFile(resolve(import.meta.dirname, '../scripts', file), join(project, 'scripts', file));
    const registration = source.split('\n').filter(line => line.includes("appendFileSync(capture + '.children', JSON.stringify({ pid: this.pid, file: this.spawnfile, token })"));
    assert.equal(registration.length, 1, 'control must match exactly one fixture registration seam');
    const controlled = "this.spawnfile === keyFile && nativeArgs[0] === 'maketx' && mode === 'native-denied'";
    const mutation = kind === 'lost-token' ? 'token: controlled ? null : token' :
      kind === 'wrong-token' ? "token: controlled ? token + '-mismatch' : token" :
      kind === 'wrong-path' ? "file: controlled ? this.spawnfile + '-mismatch' : this.spawnfile, token" :
      kind === 'missing-path' ? 'file: controlled ? null : this.spawnfile, token' :
      // These quick key commands have actually exited before the original test reaches teardown.
      'token: !controlled ? null : token';
    const fields = mutation.includes('file:') ? mutation : 'file: this.spawnfile, ' + mutation;
    const injection = `      const controlled = ${controlled};
      appendFileSync(process.env.LAUNCH_SUPERVISOR_REGISTRY, JSON.stringify({ pid: this.pid, file: this.spawnfile, token, capture, controlled }) + '\\\\n');
      appendFileSync(capture + '.children', JSON.stringify({ pid: this.pid, ${fields} }) + '\\\\n');`;
    await writeFile(inner, source.replace(registration[0], injection));
    await writeFile(audit, `
import { appendFileSync, readFileSync } from 'node:fs';
const stat = readFileSync('/proc/self/stat', 'utf8');
const token = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
appendFileSync(process.env.LAUNCH_SUPERVISOR_PROCESSES, JSON.stringify({ pid: process.pid, token, file: process.argv[1] }) + '\\n');
const kill = process.kill;
process.kill = function(pid, signal) {
  appendFileSync(process.env.LAUNCH_SUPERVISOR_SIGNALS, JSON.stringify({ sender: process.pid, pid, signal: signal ?? 'SIGTERM' }) + '\\n');
  return kill.call(this, pid, signal);
};
`);
    const command = [process.execPath, '--test', '--test-reporter=tap', '--test-name-pattern=^unconfirmed native termination', inner];
    report.command = command;
    const start = Date.now();
    const environment = { ...process.env };
    // A separate node --test must not inherit the outer worker's recursive-run sentinel.
    delete environment.NODE_TEST_CONTEXT;
    const run = spawnSync(command[0], command.slice(1), {
      cwd: project, timeout: 20000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8',
      env: { ...environment, TMPDIR: temporary, NODE_OPTIONS: `--import=${audit}`,
        LAUNCH_SUPERVISOR_REGISTRY: registry, LAUNCH_SUPERVISOR_PROCESSES: processes, LAUNCH_SUPERVISOR_SIGNALS: signals,
        LAUNCH_TEST_EVIDENCE_DIR: join(evidence, 'inner-snapshots') },
    });
    report.runner = { status: run.status, signal: run.signal, error: run.error?.message ?? null, milliseconds: Date.now() - start };
    await writeFile(join(evidence, 'inner.tap'), run.stdout || '');
    await writeFile(join(evidence, 'inner.stderr'), run.stderr || '');
    if (fault === 'harness-error') throw Error('controlled supervisor harness error after inner execution');
    const children = await rows(registry);
    const selected = children.filter(row => row.controlled);
    assert.equal(selected.length, 1, 'exactly the stalled native fixture must be selected');
    const child = selected[0] as Lifetime;
    const root = resolve(child.capture!, '..');
    assert.ok(root.startsWith(temporary + '/standby-launcher-'));
    assert.equal(child.file, join(root, '.toolchains/bin/gnokey'));
    const live = observe(child.pid);
    report.fixture = { root, pid: child.pid, rootPreserved: existsSync(root),
      liveAfterInner: Boolean(live && !['Z', 'X'].includes(live.state)),
      identityMatched: Boolean(live && live.token === child.token && live.args[0] === process.execPath && live.args[1] === child.file),
      innerSignals: (await rows(signals)).filter(row => row.pid === child.pid && row.signal !== 0) };
    if (fault === 'assertion-error') assert.fail('controlled supervisor assertion error after inner execution');
    assert.equal(run.error, undefined, 'inner control must settle without its outer timeout');
    assert.equal(run.signal, null);
    if (kind === 'exited-token-loss') {
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /# tests 1\n[\s\S]*# pass 1\n[\s\S]*# fail 0\n/);
      assert.equal(report.fixture.rootPreserved, false, 'confirmed exit permits ordinary teardown');
      assert.equal(report.fixture.liveAfterInner, false);
      const saved = join(evidence, 'inner-snapshots', basename(root));
      report.cleanup = JSON.parse(await readFile(join(saved, 'cleanup-results.json'), 'utf8'));
      const exitedChildren = report.cleanup.filter((row: any) => children.some(c => c.pid === row.pid && !c.controlled));
      assert.ok(exitedChildren.length >= 5, 'quick keys and the closed node must have actually exited');
      assert.ok(exitedChildren.every((row: any) => row.outcome === 'already-exited'));
    } else {
      // Against the baseline these are real assertion REDs; finally still reaps the independently owned fixture.
      assert.notEqual(run.status, 0, 'identity-unconfirmed inner teardown must fail instead of reporting green');
      assert.match(run.stdout, /# tests 1\n[\s\S]*# pass 0\n[\s\S]*# fail 1\n/);
      assert.match(run.stdout, /fixture teardown.*preserv/i);
      assert.equal(report.fixture.rootPreserved, true, 'unresolved fixture root must survive inner failure');
      assert.equal(report.fixture.liveAfterInner, true, 'inner teardown must not signal an unconfirmed lifetime');
      assert.equal(report.fixture.identityMatched, true, 'supervisor independently retained the exact live lifetime/path');
      assert.deepEqual(report.fixture.innerSignals, [], 'no identity-unconfirmed PID may receive an inner signal');
      report.cleanup = JSON.parse(await readFile(join(root, 'cleanup-results.json'), 'utf8'));
      assert.ok(report.cleanup.some((row: any) => row.pid === child.pid && row.outcome === 'identity-unconfirmed-no-signal'));
      assert.equal(JSON.parse(await readFile(join(root, '.local/standby/config.json'), 'utf8')).deployed, false);
      assert.match(await readFile(join(root, '.local/standby/deploy-standby_source.log'), 'utf8'), /native deployment pending/);
      await readFile(join(root, 'launcher-results.json'), 'utf8');
    }
  } catch (error) {
    report.failure = String((error as Error).stack || error);
    throw error;
  } finally {
    // Stop any timed-out harness first, then reread the independent child registry.
    // No cleanup depends on a successful assertion or on the inner fixture's damaged registry.
    const cleanupErrors: string[] = [];
    for (const file of [processes, registry]) {
      try {
        for (const row of await rows(file)) {
          if (report.supervisor.some((item: any) => item.pid === row.pid && item.token === row.token)) continue;
          const observed = observe(row.pid);
          const check: any = { pid: row.pid, token: row.token, file: row.file, outcome: 'already-exited', signal: null };
          report.supervisor.push(check);
          if (!observed || ['Z', 'X'].includes(observed.state)) continue;
          const allowed = row.file === inner ||
            (typeof row.file === 'string' && row.file.startsWith(temporary + '/standby-launcher-') &&
              ['/scripts/chain.mjs', '/.toolchains/bin/gnokey', '/.toolchains/bin/gnoland'].some(suffix => row.file.endsWith(suffix)));
          check.identityMatched = Boolean(allowed && row.token && observed.token === row.token &&
            observed.args[0] === process.execPath && observed.args.includes(row.file));
          if (!check.identityMatched) {
            check.outcome = 'identity-unconfirmed-no-signal';
            cleanupErrors.push('supervisor identity unconfirmed: ' + row.pid);
            continue;
          }
          // observe() and signal have no asynchronous gap; only this exact registered fixture is eligible.
          try { process.kill(row.pid, 'SIGKILL'); check.signal = 'SIGKILL'; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
          check.outcome = 'still-running';
          for (let i = 0; i < 200; i++) {
            const next = observe(row.pid);
            if (!next || ['Z', 'X'].includes(next.state) || next.token !== row.token) { check.outcome = 'exit-confirmed'; break; }
            await sleep(10);
          }
          if (check.outcome !== 'exit-confirmed') cleanupErrors.push('supervisor could not confirm exit: ' + row.pid);
        }
      } catch (error) { cleanupErrors.push(String(error)); }
    }
    report.cleanupErrors = cleanupErrors;
    await writeFile(join(evidence, 'result.json'), JSON.stringify(report, null, 2) + '\n');
    t.diagnostic('supervised fixture proof: ' + join(evidence, 'result.json'));
    assert.deepEqual(cleanupErrors, [], 'supervisor must confirm cleanup on both assertion and harness errors');
  }
}

for (const kind of ['lost-token', 'wrong-token', 'wrong-path', 'missing-path', 'exited-token-loss']) {
  test(`fixture teardown: ${kind} is supervised without unsafe signaling`, async t => {
    await supervise(kind, t);
  });
}

for (const fault of ['harness-error', 'assertion-error'] as const) {
  test(`fixture teardown: supervisor finally cleans up after ${fault}`, async t => {
    await assert.rejects(supervise('lost-token', t, fault), new RegExp('controlled supervisor ' + fault.split('-')[0] + ' error'));
  });
}
