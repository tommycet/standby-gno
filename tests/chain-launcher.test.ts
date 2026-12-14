import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, chmod, access, rm, readdir, cp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';

function processIdentity(pid: number) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    // Zombies cannot write; absent tokens on genuinely exited children do not make cleanup unsafe.
    if (['Z', 'X'].includes(fields[0])) return null;
    return { token: fields[19], args: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0') };
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code!)) return null;
    throw error;
  }
}

function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}
async function exited(pid: number, token?: string) {
  for (let i = 0; i < 100; i++) {
    const current = processIdentity(pid);
    if (!current || (token && current.token !== token)) return true;
    await sleep(10);
  }
  return false;
}

type Schedule = { nativeCloseDelayMs?: number; nodeStartupDelayMs?: number; keyDelayMs?: number };

async function fixture(t: { after: (fn: () => Promise<void>) => void }, schedule: Schedule = {}) {
  const parent = process.env.TMPDIR || tmpdir();
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'standby-launcher-'));
  const runtime = join(root, '.toolchains/gno-onyx');
  const capture = join(root, 'spawn.json');
  const extraPids: number[] = [];
  const extraTokens = new Map<number, string | undefined>();
  extraPids.push = (...pids: number[]) => {
    for (const pid of pids) extraTokens.set(pid, processIdentity(pid)?.token);
    return Array.prototype.push.apply(extraPids, pids);
  };
  const launches: unknown[] = [];
  t.after(async () => {
    const destination = process.env.LAUNCH_TEST_EVIDENCE_DIR && join(process.env.LAUNCH_TEST_EVIDENCE_DIR, basename(root));
    const cleanup: { pid?: number; outcome: string; detail?: string }[] = [];
    try {
      if (destination) {
        await mkdir(destination, { recursive: true });
        await cp(root, destination, { recursive: true });
        await writeFile(join(destination, 'launcher-results.json'), JSON.stringify(launches, null, 2));
      }
    } finally {
      const readCapture = async (path: string) => {
        try { return JSON.parse(await readFile(path, 'utf8')); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cleanup.push({ outcome: 'capture-unreadable', detail: path + ': ' + String(error) });
          return {};
        }
      };
      const child = await readCapture(capture);
      const keyChild = await readCapture(capture+'.key');
      const registered: { pid: number; token?: string; file?: string }[] = [];
      let registry = '';
      try { registry = await readFile(capture+'.children', 'utf8'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cleanup.push({ outcome: 'registry-unreadable', detail: String(error) }); }
      for (const line of registry.split('\n').filter(Boolean)) {
        try {
          const row = JSON.parse(line);
          if (!Number.isSafeInteger(row.pid) || row.pid <= 1) throw Error('invalid registered PID');
          registered.push(row);
        } catch (error) { cleanup.push({ outcome: 'registry-unreadable', detail: String(error) }); }
      }
      for (const pid of new Set([...extraPids, ...registered.map(child => child.pid), child.pid, keyChild.pid].filter(pid => Number.isSafeInteger(pid) && pid > 1))) {
        try {
          const owned = registered.filter(child => child.pid === pid);
          const current = processIdentity(pid);
          if (!current) { cleanup.push({ pid, outcome: 'already-exited' }); continue; }
          const confirmed = owned.length ? owned.every(record => record.token && current.token === record.token &&
            [join(root, '.toolchains/bin/gnokey'), join(root, '.toolchains/bin/gnoland')].includes(record.file!) &&
            current.args[0] === process.execPath && current.args[1] === record.file) :
            extraPids.includes(pid) && extraTokens.get(pid) && current.token === extraTokens.get(pid) &&
            current.args[0] === process.execPath && [join(root, 'scripts/chain.mjs'), join(root, '.local/standby/node-foreign')].some(path => current.args.includes(path));
          if (!confirmed) {
            cleanup.push({ pid, outcome: 'identity-unconfirmed-no-signal' });
            continue;
          }
          // No await separates identity validation from this exact-PID signal.
          try { process.kill(pid, 'SIGKILL'); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
          cleanup.push({ pid, outcome: await exited(pid, current.token) ? 'exit-confirmed' : 'still-running' });
        } catch (error) { cleanup.push({ pid, outcome: 'cleanup-error', detail: String(error) }); }
      }
      await writeFile(join(root, 'launcher-results.json'), JSON.stringify(launches, null, 2));
      await writeFile(join(root, 'cleanup-results.json'), JSON.stringify(cleanup, null, 2));
      if (destination) await writeFile(join(destination, 'cleanup-results.json'), JSON.stringify(cleanup, null, 2));
      assert.ok(cleanup.every(child => child.outcome !== 'still-running'), 'fixture teardown must confirm owned child exit: '+JSON.stringify(cleanup));
      assert.ok(cleanup.every(child => ['already-exited', 'exit-confirmed'].includes(child.outcome)), 'fixture teardown unresolved; fixture preserved at '+root+': '+JSON.stringify(cleanup));
      await rm(root, { recursive: true, force: true });
    }
  });
  for (const rel of ['scripts', '.toolchains/bin', '.toolchains/gno-onyx/gnovm/stdlibs', '.toolchains/gno-onyx/tm2', '.toolchains/gno-onyx/gno.land/genesis']) await mkdir(join(root, rel), { recursive: true });
  for (const file of ['chain.mjs', 'native.mjs']) await copyFile(resolve(import.meta.dirname, '../scripts', file), join(root, 'scripts', file));
  for (const file of ['genesis_params.toml', 'genesis_txs.jsonl']) await writeFile(join(runtime, 'gno.land/genesis', file), '\n');
  const interpreter = `#!${process.execPath}\n`;
  const key = interpreter + `let input='';for await(const chunk of process.stdin)input+=chunk;const args=process.argv.slice(2);if(${schedule.keyDelayMs ?? 0}&&args[0]==='add'&&args[args.indexOf('-index')+1]==='0')await new Promise(r=>setTimeout(r,${schedule.keyDelayMs ?? 0}));if((['native-timeout','cancel-deploy','native-denied'].includes(process.env.LAUNCH_TEST_MODE)&&args[0]==='maketx')||(process.env.LAUNCH_TEST_MODE==='cancel-key'&&args[0]==='add')){const fs=await import('node:fs/promises');process.on('SIGTERM',()=>{fs.writeFile(process.env.LAUNCH_TEST_CAPTURE+'.term','received');});await fs.writeFile(process.env.LAUNCH_TEST_CAPTURE+'.key',JSON.stringify({pid:process.pid}));console.log('native deployment pending');setInterval(()=>{},1000);await new Promise(()=>{});}if(args[0]==='add'){if(process.env.LAUNCH_TEST_MODE==='key-failure')process.exit(7);console.log('addr: g1fixture'+args[args.indexOf('-index')+1]);}else if(process.env.LAUNCH_TEST_MODE==='deploy-failure'){console.log('deployment refused fixture');process.exit(9);}else {if(process.env.LAUNCH_TEST_MODE==='dies-during-deploy'){const fs=await import('node:fs/promises');const info=JSON.parse(await fs.readFile(process.env.LAUNCH_TEST_CAPTURE,'utf8'));try{process.kill(info.pid,'SIGTERM');}catch{}await new Promise(r=>setTimeout(r,40));}console.log('OK!');}`;
  const node = interpreter + `const fs=await import('node:fs/promises');if(process.env.LAUNCH_TEST_MODE==='ignore-term')process.on('SIGTERM',()=>{});if(${schedule.nodeStartupDelayMs ?? 0}){await fs.writeFile(process.env.LAUNCH_TEST_CAPTURE,JSON.stringify({pid:1}));while(!await fs.access(process.env.LAUNCH_TEST_CAPTURE+'.release').then(()=>true,()=>false))await new Promise(r=>setTimeout(r,10));}await fs.writeFile(process.env.LAUNCH_TEST_CAPTURE,JSON.stringify({pid:process.pid,envRoot:process.env.GNOROOT,args:process.argv.slice(2),cwd:process.cwd()}));console.log('fixture node started');if(process.env.LAUNCH_TEST_MODE==='early-exit')process.exit(3);setInterval(()=>{},1000);`;
  for (const [file, content] of [['gnokey', key], ['gnoland', node]]) { await writeFile(join(root, '.toolchains/bin', file), content); await chmod(join(root, '.toolchains/bin', file), 0o700); }
  const preload = join(root, 'offline-rpc.mjs');
  await writeFile(preload, `
import { ChildProcess } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const capture = process.env.LAUNCH_TEST_CAPTURE;
const mode = process.env.LAUNCH_TEST_MODE;
const schedule = ${JSON.stringify(schedule)};
const timer = globalThis.setTimeout;
const keyFile = resolve('.toolchains/bin/gnokey');
const nodeFile = resolve('.toolchains/bin/gnoland');
const event = (type, details = {}) => appendFileSync(capture + '.events', JSON.stringify({ type, ...details }) + '\\n');
let nodePid, nativeArgs = [], startupObserved = false;
const spawn = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function (...args) {
  const result = Reflect.apply(spawn, this, args);
  if (this.spawnfile === keyFile || this.spawnfile === nodeFile) {
    if (this.spawnfile === nodeFile) nodePid = this.pid;
    else nativeArgs = this.spawnargs.slice(1);
    if (this.pid) {
      let token;
      try { const stat = readFileSync('/proc/' + this.pid + '/stat', 'utf8'); token = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]; } catch {}
      appendFileSync(capture + '.children', JSON.stringify({ pid: this.pid, file: this.spawnfile, token }) + '\\n');
    }
    event(this.spawnfile === nodeFile ? 'node-spawn' : 'key-spawn', { pid: this.pid, args: this.spawnargs });
  }
  return result;
};
const emit = ChildProcess.prototype.emit;
ChildProcess.prototype.emit = function (name, ...args) {
  if (name === 'close' && this.spawnfile === keyFile && this.signalCode === 'SIGKILL' && schedule.nativeCloseDelayMs) {
    event('native-close-held', { pid: this.pid, signal: this.signalCode });
    timer(() => {
      event('native-close-delivered', { pid: this.pid });
      Reflect.apply(emit, this, [name, ...args]);
    }, schedule.nativeCloseDelayMs);
    return true;
  }
  return Reflect.apply(emit, this, [name, ...args]);
};
if (mode === 'cleanup-denied') ChildProcess.prototype.kill = function () { throw Object.assign(Error('fixture signal denied'), { code: 'EPERM' }); };
if (mode === 'native-denied') {
  const kill = ChildProcess.prototype.kill;
  ChildProcess.prototype.kill = function (signal) {
    if (this.spawnfile === keyFile) throw Object.assign(Error('fixture native signal denied'), { code: 'EPERM' });
    return kill.call(this, signal);
  };
}
// Only readiness cadence and the deliberately stalled deployment deadline are shortened.
// TERM grace, post-KILL close observation, and node cleanup keep their real windows.
globalThis.setTimeout = (fn, ms, ...args) => timer(fn,
  ms === 200 && startupObserved ? 2 :
  ms === 90000 && ['native-timeout', 'native-denied'].includes(mode) && nativeArgs[0] === 'maketx' ? 1000 : ms,
  ...args);
async function capturedNode() {
  try {
    const info = JSON.parse(readFileSync(capture, 'utf8'));
    return Number.isSafeInteger(info.pid) && info.pid > 1 && info.pid === nodePid ? info : null;
  } catch { return null; }
}
let startupCapture;
async function observeNodeStartup(signal) {
  const until = Date.now() + 3000;
  event('startup-wait', { pid: nodePid });
  do {
    signal?.throwIfAborted();
    const captured = await capturedNode();
    if (captured) {
      startupObserved = true;
      event('startup-observed', { pid: captured.pid });
      return;
    }
    await new Promise(accept => timer(accept, 10));
  } while (Date.now() < until);
  const message = 'Fixture startup capture did not contain owned gnoland PID ' + nodePid + ' within 3000ms';
  event('startup-timeout', { pid: nodePid });
  console.error(message);
  throw Error(message);
}
let calls = 0, releaseScheduled = false;
globalThis.fetch = async (_url, { signal } = {}) => {
  const response = network => ({ ok: true, json: async () => ({ result: { node_info: { network }, sync_info: { latest_block_height: '1' } } }) });
  if (mode === 'wrong-network') return response('foreign-chain');
  if (mode === 'existing' || mode === 'partial-running') return response('standby-local-1');
  if (calls++ === 0) throw Error('offline fixture', { cause: { code: 'ECONNREFUSED' } });
  if (mode === 'wrong-after-start') return response('foreign-chain');
  if (schedule.nodeStartupDelayMs && !releaseScheduled) {
    releaseScheduled = true;
    timer(() => writeFile(capture + '.release', 'release startup notification'), schedule.nodeStartupDelayMs);
  }
  // The first offline call is preflight. Only post-spawn readiness may wait here.
  await (startupCapture ??= observeNodeStartup(signal));
  if (['timeout', 'ignore-term', 'early-exit', 'cleanup-denied'].includes(mode)) {
    event('offline-failure', { capturePid: (await capturedNode())?.pid ?? null });
    throw Error('offline fixture', { cause: { code: 'ECONNREFUSED' } });
  }
  if (mode === 'cancel-ready') {
    await writeFile(capture + '.waiting', 'ready');
    return new Promise((_accept, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }
  return response('standby-local-1');
};
`);
  function launch(mode = 'success', command = 'start') {
    // 3s startup + 1s deliberate deadline + two children x (2s grace + 2s close),
    // with 3s for fixture key setup and scheduling. This is an outer failure bound.
    const done = spawnSync(process.execPath, ['--import', preload, join(root, 'scripts/chain.mjs'), command], { cwd: root, timeout: 15000, encoding: 'utf8', env: { ...process.env, STANDBY_NETWORK: 'local', GNOROOT: join(root, 'obsolete-build-root'), LAUNCH_TEST_CAPTURE: capture, LAUNCH_TEST_MODE: mode } });
    launches.push({ mode, command, status: done.status, signal: done.signal, error: done.error?.message, stdout: done.stdout, stderr: done.stderr });
    return done;
  }
  async function quarantines() {
    return (await readdir(join(root, '.local')).catch(() => [])).filter(name => name.startsWith('standby-failed-')).map(name => join(root, '.local', name));
  }
  function launchAsync(mode: string) {
    const child = spawn(process.execPath, ['--import', preload, join(root, 'scripts/chain.mjs'), 'start'], { cwd: root, env: { ...process.env, STANDBY_NETWORK: 'local', LAUNCH_TEST_CAPTURE: capture, LAUNCH_TEST_MODE: mode } });
    assert.ok(child.pid);
    extraPids.push(child.pid);
    child.once('exit', () => {
      const index = extraPids.indexOf(child.pid!);
      if (index >= 0) extraPids.splice(index, 1);
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const done = new Promise<{status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string}>((accept, reject) => {
      child.once('error', reject);
      child.once('close', (status, signal) => {
        const result = { status, signal, stdout, stderr };
        launches.push({ mode, ...result });
        accept(result);
      });
    });
    async function finish() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Called after the phase handshake: at most 8s cleanup plus 1s scheduling room.
      try { return await Promise.race([done, new Promise<never>((_accept, reject) => { timer = setTimeout(() => {
        const observed = { mode, status: null, stdout, stderr };
        launches.push(observed);
        reject(Error('launcher did not settle within 9000ms fixture deadline: '+JSON.stringify(observed)));
      }, 9000); })]); }
      finally { clearTimeout(timer); }
    }
    return { child, finish };
  }
  async function waitForFile(path: string) {
    for (let attempt = 0; attempt < 300; attempt++) {
      try {
        await access(path);
        if (path === capture || path === capture+'.key') {
          const captured = JSON.parse(await readFile(path, 'utf8'));
          if (!Number.isSafeInteger(captured.pid) || captured.pid <= 1) throw Error('fixture capture incomplete');
        }
        return;
      } catch {}
      await sleep(10);
    }
    assert.fail('fixture phase not reached: '+path);
  }
  async function events() {
    return (await readFile(capture+'.events', 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  async function diagnostics(done: { status: number | null; stdout: string; stderr: string }) {
    const observed = await events();
    return JSON.stringify({ status: done.status, stdout: done.stdout, stderr: done.stderr, activeConfig: await readFile(join(root, '.local/standby/config.json'), 'utf8').catch(() => null), quarantines: await quarantines(), offlineFailures: observed.filter(event => event.type === 'offline-failure').length, offlineBeforeCapture: observed.filter(event => event.type === 'offline-failure' && event.capturePid === null).length, events: observed.filter(event => event.type !== 'offline-failure').map(({ type, pid, signal }) => ({ type, pid, signal })) });
  }
  return { root, runtime, capture, launch, launchAsync, waitForFile, quarantines, extraPids, events, diagnostics };
}

test('relocated launcher supplies its runtime root to the actual gnoland child', async t => {
  const f = await fixture(t);
  const done = f.launch();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(captured.envRoot, f.runtime, 'gnoland must use relocated runtime root, not inherited or embedded build root');
  assert.equal(captured.cwd, f.root);
  assert.equal(captured.args[captured.args.indexOf('-gnoroot-dir') + 1], join(f.root, '.local/standby/root'));
  assert.equal(JSON.parse(await readFile(join(f.root, '.local/standby/config.json'), 'utf8')).deployed, true);
  assert.equal(alive(captured.pid), true, 'successful start keeps its detached node running');
});

for (const missing of ['.toolchains/gno-onyx/gnovm/stdlibs', '.toolchains/gno-onyx/gno.land/genesis/genesis_params.toml', '.toolchains/bin/gnokey']) {
  test(`incomplete runtime ${missing} fails before creating any fixture state`, async t => {
    const f = await fixture(t);
    await rm(join(f.root, missing), { recursive: true, force: true });
    const done = f.launch();
    assert.notEqual(done.status, 0, 'missing required runtime resource must refuse startup');
    assert.match(done.stderr, /Incomplete local Gno runtime/);
    assert.match(done.stderr, /toolchain:install/);
    await assert.rejects(access(join(f.root, '.local')), 'preflight failure must not create keys, a node, or fixture state');
    await assert.rejects(access(f.capture), 'preflight failure must not spawn gnoland');
  });
}

test('readiness timeout terminates only its child and quarantines the failed attempt', async t => {
  const f = await fixture(t);
  const done = f.launch('timeout');
  assert.equal(done.error, undefined, 'launcher must exit within the bounded fixture deadline');
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Local node not ready/);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(await exited(captured.pid), true, 'failed start must terminate the child it launched');
  await assert.rejects(access(join(f.root, '.local/standby')), 'failed active state must be moved aside');
  const failed = await f.quarantines();
  assert.equal(failed.length, 1, 'failed state must be retained under one distinct quarantine');
  assert.match(await readFile(join(failed[0], 'node.log'), 'utf8'), /fixture node started/);
  assert.equal(await readFile(join(failed[0], 'node.pid'), 'utf8'), String(captured.pid));
  await access(join(failed[0], 'keys'));
});

test('spawn errors preserve failed setup without an unhandled child error', async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, '.toolchains/bin/gnoland'), '#!/standby-missing-interpreter\n');
  const done = f.launch();
  assert.equal(done.error, undefined);
  assert.notEqual(done.status, 0);
  await assert.rejects(access(join(f.root, '.local/standby')), 'spawn failure must quarantine its partial active state');
  assert.equal((await f.quarantines()).length, 1);
  assert.match(done.stderr, /ENOENT/);
  assert.doesNotMatch(done.stderr, /Unhandled 'error' event/);
});

for (const [mode, diagnostic] of [['key-failure', 'Could not create local operator fixture key'], ['deploy-failure', 'Deployment failed']]) {
  test(`${mode} preserves diagnostics and leaves no running owned child`, async t => {
    const f = await fixture(t);
    const done = f.launch(mode);
    assert.equal(done.error, undefined);
    assert.notEqual(done.status, 0);
    assert.ok(done.stderr.includes(diagnostic), done.stderr);
    await assert.rejects(access(join(f.root, '.local/standby')));
    const failed = await f.quarantines();
    assert.equal(failed.length, 1);
    await access(join(failed[0], 'keys'));
    if (mode === 'deploy-failure') {
      const captured = JSON.parse(await readFile(f.capture, 'utf8'));
      assert.equal(await exited(captured.pid), true);
      assert.equal(JSON.parse(await readFile(join(failed[0], 'config.json'), 'utf8')).deployed, false);
      assert.match(await readFile(join(failed[0], 'deploy-standby_source.log'), 'utf8'), /deployment refused fixture/);
    } else await assert.rejects(access(f.capture));
  });
}

test('a wrong-network endpoint is refused before creating any fixture state', async t => {
  const f = await fixture(t);
  const done = f.launch('wrong-network');
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Wrong network/);
  await assert.rejects(access(join(f.root, '.local')), 'wrong-network preflight must not create or quarantine fixture state');
  await assert.rejects(access(f.capture), 'wrong-network endpoint must not spawn a competing node');
});

test('a responsive expected-network endpoint without owned completed config is not reported as deployed', async t => {
  const f = await fixture(t);
  const done = f.launch('existing');
  assert.notEqual(done.status, 0, 'unowned expected-network endpoint must be refused, not reported already running');
  await assert.rejects(access(join(f.root, '.local')));
  await assert.rejects(access(f.capture));
});

test('existing partial state is preserved byte-for-byte without starting a node', async t => {
  const f = await fixture(t);
  const local = join(f.root, '.local/standby');
  await mkdir(join(local, 'keys'), { recursive: true });
  await writeFile(join(local, 'keys/sentinel'), 'retained partial run');
  const done = f.launch();
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Existing local run preserved/);
  assert.equal(await readFile(join(local, 'keys/sentinel'), 'utf8'), 'retained partial run');
  assert.deepEqual(await readdir(local), ['keys']);
  assert.equal((await f.quarantines()).length, 0);
  await assert.rejects(access(f.capture));
});

test('stop refuses an unrelated process even when its arguments contain an owned-path prefix', async t => {
  const f = await fixture(t);
  const local = join(f.root, '.local/standby');
  await mkdir(local, { recursive: true });
  const foreign = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', 'gnoland', '-data-dir', join(local, 'node-foreign')], { stdio: 'ignore' });
  assert.ok(foreign.pid);
  f.extraPids.push(foreign.pid);
  await writeFile(join(local, 'node.pid'), String(foreign.pid));
  const done = f.launch('success', 'stop');
  assert.notEqual(done.status, 0, 'foreign process must be refused even when ownership substrings match');
  assert.match(done.stderr, /PID ownership mismatch/);
  assert.equal(alive(foreign.pid), true, 'foreign process must not be signaled');
  assert.equal(await readFile(join(local, 'node.pid'), 'utf8'), String(foreign.pid));
});

test('completed owned startup is idempotent and explicit stop waits while preserving run state', async t => {
  const f = await fixture(t);
  const started = f.launch();
  assert.equal(started.status, 0, started.stderr);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  const config = await readFile(join(f.root, '.local/standby/config.json'), 'utf8');
  const repeated = f.launch('existing');
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /already running/);
  assert.equal(await readFile(join(f.root, '.local/standby/config.json'), 'utf8'), config);
  const stopped = f.launch('success', 'stop');
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.equal(await exited(captured.pid), true, 'stop must wait for the owned node to exit');
  assert.equal(await readFile(join(f.root, '.local/standby/config.json'), 'utf8'), config);
  assert.equal(f.launch('success', 'stop').status, 0, 'stopping an exited owned node is harmless');
});

test('a partial deployed-false run is not reported already running', async t => {
  const f = await fixture(t);
  assert.equal(f.launch().status, 0);
  const path = join(f.root, '.local/standby/config.json');
  const config = JSON.parse(await readFile(path, 'utf8'));
  config.deployed = false;
  const bytes = JSON.stringify(config);
  await writeFile(path, bytes);
  const done = f.launch('partial-running');
  assert.notEqual(done.status, 0);
  assert.equal(await readFile(path, 'utf8'), bytes);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(alive(captured.pid), true);
});

test('a child that exits during deployment cannot be reported successfully deployed', async t => {
  const f = await fixture(t);
  const done = f.launch('dies-during-deploy');
  assert.notEqual(done.status, 0, 'dead node cannot be reported as a successful deployed run');
  assert.equal(done.error, undefined);
  assert.match(done.stderr, /Local node exited/);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(await exited(captured.pid), true);
  const failed = await f.quarantines();
  assert.equal(failed.length, 1);
  assert.equal(JSON.parse(await readFile(join(failed[0], 'config.json'), 'utf8')).deployed, false);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

test('an early child exit preserves its node log and leaves no active state', async t => {
  const f = await fixture(t);
  const done = f.launch('early-exit');
  assert.notEqual(done.status, 0);
  assert.equal(done.error, undefined);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(await exited(captured.pid), true);
  const failed = await f.quarantines();
  assert.equal(failed.length, 1);
  assert.match(await readFile(join(failed[0], 'node.log'), 'utf8'), /fixture node started/);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

test('failed attempts use unique quarantines and require an explicit fresh start', async t => {
  const f = await fixture(t);
  assert.notEqual(f.launch('timeout').status, 0);
  const first = await f.quarantines();
  const retained = await readFile(join(first[0], 'node.log'), 'utf8');
  assert.notEqual(f.launch('timeout').status, 0);
  const all = await f.quarantines();
  assert.equal(all.length, 2);
  assert.equal(await readFile(join(first[0], 'node.log'), 'utf8'), retained);
  assert.equal(f.launch().status, 0, 'explicit new start may create a new independent fixture');
  assert.equal((await f.quarantines()).length, 2);
});

for (const raw of ['0', '-1', '1', 'abc', '99999999999999999999999999']) {
  test(`stop rejects invalid PID ${raw} without process-group signaling`, async t => {
    const f = await fixture(t);
    const local = join(f.root, '.local/standby');
    await mkdir(local, { recursive: true });
    await writeFile(join(local, 'node.pid'), raw);
    const done = f.launch('success', 'stop');
    assert.notEqual(done.status, 0);
    assert.match(done.stderr, /PID ownership mismatch/);
    assert.equal(await readFile(join(local, 'node.pid'), 'utf8'), raw);
  });
}

test('a wrong-network response during readiness is explicit and cleans up only the new attempt', async t => {
  const f = await fixture(t);
  const done = f.launch('wrong-after-start');
  assert.equal(done.error, undefined);
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Wrong network/, 'readiness must retain explicit wrong-network diagnostic');
  const failed = await f.quarantines();
  assert.equal(failed.length, 1);
  const pid = Number(await readFile(join(failed[0], 'node.pid'), 'utf8'));
  assert.equal(await exited(pid), true);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

test('a signaling failure retains active state and reports the original failure plus cleanup failure', async t => {
  const f = await fixture(t);
  const done = f.launch('cleanup-denied');
  assert.notEqual(done.status, 0);
  assert.equal(done.error, undefined, 'signaling failure must not keep the launcher alive');
  assert.match(done.stderr, /Local node not ready/);
  assert.match(done.stderr, /Cleanup failed.*active state preserved/);
  assert.equal((await f.quarantines()).length, 0);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(alive(captured.pid), true, 'failed cleanup must not claim the node is gone');
  assert.equal(await readFile(join(f.root, '.local/standby/node.pid'), 'utf8'), String(captured.pid));
});

test('readiness cleanup escalates a TERM-resistant owned child within a bounded deadline', async t => {
  const f = await fixture(t);
  const done = f.launch('ignore-term');
  assert.equal(done.error, undefined, 'TERM-resistant child cleanup must not hang the launcher');
  assert.notEqual(done.status, 0);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(await exited(captured.pid), true, 'owned TERM-resistant child must be killed before quarantine');
  assert.equal((await f.quarantines()).length, 1);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`${signal} during readiness cleans up the owned node before returning failure`, async t => {
    const f = await fixture(t);
    const run = f.launchAsync('cancel-ready');
    await f.waitForFile(f.capture+'.waiting');
    const node = JSON.parse(await readFile(f.capture, 'utf8'));
    assert.equal(run.child.kill(signal), true);
    const done = await run.finish();
    assert.equal(done.signal, null, 'startup cancellation must enter cleanup instead of default signal exit');
    assert.notEqual(done.status, 0);
    assert.match(done.stderr, new RegExp('cancelled.*'+signal));
    assert.equal(await exited(node.pid), true);
    assert.equal((await f.quarantines()).length, 1);
    await assert.rejects(access(join(f.root, '.local/standby')));
  });
}

for (const mode of ['cancel-key', 'cancel-deploy']) {
  test(`cancellation during ${mode} stops the TERM-resistant native command before state preservation`, async t => {
    const f = await fixture(t);
    const run = f.launchAsync(mode);
    await f.waitForFile(f.capture+'.key');
    const key = JSON.parse(await readFile(f.capture+'.key', 'utf8'));
    run.child.kill('SIGTERM');
    const done = await run.finish();
    assert.equal(done.signal, null, 'startup cancellation must enter cleanup instead of default signal exit');
    assert.notEqual(done.status, 0);
    assert.match(done.stderr, /cancelled.*SIGTERM/);
    assert.equal(await exited(key.pid), true);
    assert.equal(await readFile(f.capture+'.term', 'utf8'), 'received');
    if (mode === 'cancel-deploy') {
      const node = JSON.parse(await readFile(f.capture, 'utf8'));
      assert.equal(await exited(node.pid), true);
    } else await assert.rejects(access(f.capture));
    assert.equal((await f.quarantines()).length, 1);
    await assert.rejects(access(join(f.root, '.local/standby')));
  });
}

test('unconfirmed native termination preserves active state instead of quarantining a live key command', async t => {
  const f = await fixture(t);
  const done = f.launch('native-denied');
  assert.equal(done.error, undefined);
  assert.notEqual(done.status, 0);
  assert.equal((await f.quarantines()).length, 0, 'unconfirmed native child must retain active state until manual inspection');
  assert.match(done.stderr, /Native command outcome unknown/);
  assert.match(done.stderr, /Cleanup failed.*active state preserved/);
  const node = JSON.parse(await readFile(f.capture, 'utf8'));
  const key = JSON.parse(await readFile(f.capture+'.key', 'utf8'));
  assert.equal(await exited(node.pid), true, 'the independently owned node still needs cleanup');
  assert.equal(alive(key.pid), true, 'fixture denies the signal rather than silently stopping');
  const local = join(f.root, '.local/standby');
  assert.equal(JSON.parse(await readFile(join(local, 'config.json'), 'utf8')).deployed, false);
  assert.match(await readFile(join(local, 'deploy-standby_source.log'), 'utf8'), /native deployment pending/);
});

test('a TERM-resistant native deployment deadline settles and cleans up the owned node', async t => {
  const f = await fixture(t);
  const done = f.launch('native-timeout');
  assert.equal(done.error, undefined, 'native deadline must settle after bounded TERM/KILL rather than hang startup');
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /Native command outcome unknown/);
  assert.equal(await readFile(f.capture+'.term', 'utf8'), 'received', 'fixture must actually resist TERM');
  const node = JSON.parse(await readFile(f.capture, 'utf8'));
  const key = JSON.parse(await readFile(f.capture+'.key', 'utf8'));
  assert.equal(await exited(key.pid), true);
  assert.equal(await exited(node.pid), true);
  const failed = await f.quarantines();
  assert.equal(failed.length, 1);
  assert.equal(JSON.parse(await readFile(join(failed[0], 'config.json'), 'utf8')).deployed, false);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

test('scheduling: delayed native close still confirms cancellation before quarantine', async t => {
  const f = await fixture(t, { nativeCloseDelayMs: 250 });
  const run = f.launchAsync('cancel-deploy');
  await f.waitForFile(f.capture+'.key');
  const key = JSON.parse(await readFile(f.capture+'.key', 'utf8'));
  assert.equal(run.child.kill('SIGTERM'), true);
  const done = await run.finish();
  const diagnostic = await f.diagnostics(done);
  assert.equal(done.signal, null, diagnostic);
  assert.notEqual(done.status, 0, diagnostic);
  assert.match(done.stderr, /cancelled.*SIGTERM/, diagnostic);
  assert.equal(await readFile(f.capture+'.term', 'utf8'), 'received', diagnostic);
  assert.equal(await exited(key.pid), true, diagnostic);
  const node = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(await exited(node.pid), true, diagnostic);
  const events = await f.events();
  assert.ok(events.some(event => event.type === 'native-close-held' && event.pid === key.pid && event.signal === 'SIGKILL'), diagnostic);
  const failed = await f.quarantines();
  assert.equal(failed.length, 1, 'delayed close must still confirm termination and quarantine exactly once: '+diagnostic);
  assert.ok(events.some(event => event.type === 'native-close-delivered' && event.pid === key.pid), diagnostic);
  assert.equal(JSON.parse(await readFile(join(failed[0], 'config.json'), 'utf8')).deployed, false);
  assert.match(await readFile(join(failed[0], 'deploy-standby_source.log'), 'utf8'), /native deployment pending/);
  await assert.rejects(access(join(f.root, '.local/standby')));
});

for (const mode of ['early-exit', 'ignore-term']) {
  test(`scheduling: ${mode} offline failures follow valid owned startup notification`, async t => {
    const f = await fixture(t, { nodeStartupDelayMs: 250 });
    const done = f.launch(mode);
    const events = await f.events();
    const diagnostic = await f.diagnostics(done);
    assert.ok(events.some(event => event.type === 'node-spawn'), diagnostic);
    const failures = events.filter(event => event.type === 'offline-failure');
    assert.ok(failures.length > 0, diagnostic);
    assert.equal(failures.filter(event => event.capturePid === null).length, 0, 'offline failure delivered before valid owned startup notification: '+diagnostic);
    assert.equal(done.error, undefined, diagnostic);
    assert.notEqual(done.status, 0, diagnostic);
    const captured = JSON.parse(await readFile(f.capture, 'utf8'));
    assert.ok(Number.isSafeInteger(captured.pid) && captured.pid > 1, diagnostic);
    assert.ok(failures.every(event => event.capturePid === captured.pid), diagnostic);
    assert.equal(await exited(captured.pid), true, diagnostic);
    const failed = await f.quarantines();
    assert.equal(failed.length, 1, diagnostic);
    assert.match(await readFile(join(failed[0], 'node.log'), 'utf8'), /fixture node started/);
    assert.equal(await readFile(join(failed[0], 'node.pid'), 'utf8'), String(captured.pid));
    await assert.rejects(access(join(f.root, '.local/standby')));
  });
}

test('scheduling: ordinary native key setup keeps its real deadline', async t => {
  const f = await fixture(t, { keyDelayMs: 1100 });
  const done = f.launch();
  const diagnostic = await f.diagnostics(done);
  assert.equal(done.error, undefined, diagnostic);
  assert.equal(done.status, 0, 'ordinary key setup must not acquire a synthetic one-second deadline: '+diagnostic);
  const captured = JSON.parse(await readFile(f.capture, 'utf8'));
  assert.equal(alive(captured.pid), true, diagnostic);
  assert.equal(JSON.parse(await readFile(join(f.root, '.local/standby/config.json'), 'utf8')).deployed, true);
  assert.equal((await f.quarantines()).length, 0, diagnostic);
  assert.equal(f.launch('success', 'stop').status, 0);
  assert.equal(await exited(captured.pid), true);
});
