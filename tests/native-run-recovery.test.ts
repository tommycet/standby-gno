import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

// Synthetic EventEmitter child and virtual clock only. The original native.run
// and key implementation are loaded unchanged; chain.call is the real producer.
const local = await mkdtemp(join(tmpdir(), 'standby-run-recovery-'));
function field(n: number, text: string | Buffer) {
  const bytes = Buffer.from(text);
  assert(bytes.length < 128);
  return Buffer.concat([Buffer.from([n * 8 + 2, bytes.length]), bytes]);
}
const tx = Buffer.concat([field(1, 'synthetic message'), field(2, Buffer.concat([Buffer.from([8, 2]), field(2, '100000ugnot')])), field(3, 'synthetic signature'), field(5, 'future')]);
const hash = createHash('sha256').update(tx).digest('base64');
const identity = 'HEIGHT: 123\nTX HASH: ' + hash + '\nTOTAL TX COST: 100000ugnot\n';
let native: any;
const state = { calls: [] as string[][], reads: [] as string[], signal: undefined as AbortSignal | undefined, spawn: undefined as any };
Object.assign(globalThis, { __batch5Run: state });
const nativeURL = new URL('../scripts/native.mjs', import.meta.url).href;
const hook = registerHooks({ load(url, context, next) {
  if (url === 'node:child_process') return { format: 'module', shortCircuit: true, source: 'export const spawn = (...args) => globalThis.__batch5Run.spawn(...args);' };
  if (url !== nativeURL) return next(url, context);
  return { format: 'module', shortCircuit: true, source:
    'const s = globalThis.__batch5Run; export const LOCAL = ' + JSON.stringify(local) + ';' +
    "export const RPC = 'http://synthetic.invalid'; export const CHAIN_ID = 'synthetic';" +
    'export const key = (...args) => s.key(...args); export const rpc = (...args) => s.rpc(...args); export async function status() { return {}; }' };
} });
const { call, reconcileReceipts } = await import('../server/chain.ts');
native = await import(nativeURL + '?batch5-original-run');
Object.assign(state, {
  key: (args: string[], input: string) => { state.calls.push(args); return native.key(args, input, { signal: state.signal }); },
  rpc: async (path: string) => {
    state.reads.push(path);
    if (path === '/block?height=123') return { block: { header: { height: '123', time: '2026-12-12T12:00:00Z' }, data: { txs: [tx.toString('base64')] } } };
    if (path === '/block_results?height=123') return { height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: [] } }] } };
    throw new Error('Unexpected synthetic RPC');
  },
});
after(async () => { hook.deregister(); await rm(local, { recursive: true, force: true }); });
beforeEach(async () => {
  state.calls = []; state.reads = []; state.signal = undefined;
  await rm(join(local, 'transactions'), { recursive: true, force: true });
  await writeFile(join(local, 'config.json'), JSON.stringify({ accounts: { alice: 'synthetic-alice' } }));
});
function clock() {
  const timers = new Map<any, { fn: (...args: any[]) => void; args: any[]; ms: number }>();
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const signals: string[] = [], destroyed: string[] = [];
  let child: any, spawnedResolve: () => void;
  const spawned = new Promise<void>(resolve => { spawnedResolve = resolve; });
  globalThis.setTimeout = ((fn: any, ms: number, ...args: any[]) => {
    if (ms !== 90000 && ms !== 2000) return realSet(fn, ms, ...args);
    const id = {}; timers.set(id, { fn, ms, args }); return id;
  }) as any;
  globalThis.clearTimeout = ((id: any) => { if (!timers.delete(id)) realClear(id); }) as any;
  state.spawn = (file: string, args: string[]) => {
    assert(file.endsWith('/.toolchains/bin/gnokey'));
    assert.equal(args[0], 'maketx');
    child = new EventEmitter(); child.pid = 424242; // metadata, never an OS PID
    for (const name of ['stdin', 'stdout', 'stderr']) {
      child[name] = new EventEmitter(); child[name].destroy = () => destroyed.push(name);
    }
    child.stdin.end = () => spawnedResolve();
    child.kill = (signal: string) => { signals.push(signal); return true; };
    child.unref = () => {};
    return child;
  };
  return { spawned, signals, destroyed,
    emit: (stream: string, text: string) => child[stream].emit('data', Buffer.from(text)),
    close: () => child.emit('close', 0),
    fire(ms: number) { const entry = [...timers].find(([, value]) => value.ms === ms); assert(entry, 'real native timer installed'); timers.delete(entry[0]); entry[1].fn(...entry[1].args); },
    count: () => timers.size,
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; },
  };
}
async function submitted() {
  const directory = join(local, 'transactions/submissions');
  const files = (await readdir(directory)).filter(file => file.endsWith('.json'));
  assert.equal(files.length, 1);
  return JSON.parse(await readFile(join(directory, files[0]), 'utf8'));
}
for (const mode of ['timeout', 'cancel']) for (const stream of ['stdout', 'stderr']) {
  test('batch5 late ' + stream + ' after ' + mode + ' retains identity through real run -> call -> pending -> recovery', async () => {
    const c = clock(), controller = new AbortController(); state.signal = controller.signal;
    try {
      const result = call('alice', 'synthetic/realm', 'ClaimReward', ['deposit']).then(receipt => ({ receipt, error: null as any }), error => ({ receipt: null, error }));
      await c.spawned;
      c.emit('stdout', 'awaiting committed result\n');
      if (mode === 'cancel') controller.abort(new Error('synthetic cancellation')); else c.fire(90000);
      c.emit(stream, identity); c.close();
      const { error, receipt } = await result;
      assert.equal(receipt, null, 'a rejected native run remains pending');
      assert.equal(error.transactionHash, hash); assert.equal(error.transactionHeight, '123');
      assert.equal(error.nativeOutput, 'awaiting committed result\n' + identity);
      assert.match(error.message, /pending.*do not resubmit/i);
      assert.match(error.cause.message, mode === 'cancel' ? /cancelled/ : /time\/output limit/);
      if (mode === 'cancel') assert.equal(error.cause.cause, controller.signal.reason);
      assert.equal(error.nativeTerminationUnconfirmed, undefined);
      assert.equal(state.reads.length, 0);
      const saved = await submitted();
      assert.equal(saved.hash, hash); assert.equal(saved.height, '123'); assert.equal(saved.fee, '100000'); assert.equal(saved.cliOk, false);
      assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).includes(identity));
      const recovered = await reconcileReceipts();
      assert.equal(recovered.length, 1); assert.equal(recovered[0].hash, hash); assert.equal(recovered[0].fee, '100000');
      assert.deepEqual(await reconcileReceipts(), []);
      assert.equal(state.calls.length, 1); assert.deepEqual(c.signals, ['SIGTERM']); assert.equal(c.count(), 0);
    } finally { c.restore(); }
  });
}
for (const timedOut of [false, true]) test('batch5 normal/before-timeout output control ' + timedOut, async () => {
  const c = clock();
  try {
    const result = call('alice', 'synthetic/realm', 'ClaimReward', []).then(receipt => ({ receipt, error: null as any }), error => ({ receipt: null, error }));
    await c.spawned; c.emit('stdout', identity);
    if (timedOut) c.fire(90000);
    c.close(); const value = await result;
    if (timedOut) { assert.equal(value.receipt, null); assert.equal(value.error.transactionHash, hash); assert.equal((await reconcileReceipts()).length, 1); }
    else { assert.equal(value.error, null); assert.equal(value.receipt!.fee, '100000'); }
    assert.deepEqual(await reconcileReceipts(), []); assert.equal(state.calls.length, 1); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
for (const ambiguous of [false, true]) test('batch5 unknown/ambiguous late identity stays pending ' + ambiguous, async () => {
  const c = clock();
  try {
    const result = call('alice', 'synthetic/realm', 'ClaimReward', []).catch(error => error);
    await c.spawned; c.fire(90000); c.emit('stderr', ambiguous ? identity + identity : 'partial metrics\n'); c.close();
    const error = await result; assert.match(error.message, /identity unknown or ambiguous.*pending.*do not resubmit/i);
    assert.equal(error.transactionHash, undefined); assert.equal(state.reads.length, 0); assert.equal(state.calls.length, 1);
    await assert.rejects(readdir(join(local, 'transactions/submissions')), { code: 'ENOENT' });
  } finally { c.restore(); }
});
test('batch5 bounded TERM/KILL/settlement retains late output and ignores post-settlement data', async () => {
  const c = clock();
  try {
    const result = native.key(['maketx'], '', {}).catch((error: any) => error);
    await c.spawned; c.fire(90000); c.emit('stdout', 'late stdout\n'); c.fire(2000); c.emit('stderr', 'late stderr\n'); c.fire(2000);
    const error = await result;
    assert.equal(error.nativeOutput, 'late stdout\nlate stderr\n'); assert.equal(error.nativeTerminationUnconfirmed, true); assert.equal(error.nativeChildPid, 424242);
    assert.match(error.message, /time\/output limit.*termination could not be confirmed/);
    c.emit('stdout', identity); c.close(); assert.equal(error.nativeOutput, 'late stdout\nlate stderr\n');
    assert.deepEqual(c.signals, ['SIGTERM', 'SIGKILL']); assert.equal(c.count(), 0); assert.equal(c.destroyed.length, 3);
  } finally { c.restore(); }
});
for (const unicode of [false, true]) test('batch5 shared 2MB stdout/stderr output budget ' + unicode, async () => {
  const c = clock();
  try {
    const result = native.key(['maketx'], '', {}).catch((error: any) => error);
    await c.spawned; c.emit('stdout', 'a'.repeat(1999990)); c.fire(90000);
    c.emit('stderr', unicode ? '€'.repeat(50) : 'b'.repeat(200)); c.emit('stdout', identity); c.close();
    const error = await result;
    assert(Buffer.byteLength(error.nativeOutput) <= 2000000, 'combined output bound survives late data');
    assert(error.nativeOutput.length > 1999990, 'bounded late bytes actually retained');
    assert.match(error.message, /time\/output limit/); assert.deepEqual(c.signals, ['SIGTERM']); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
test('batch5 output overflow initiates bounded failure without timeout', async () => {
  const c = clock();
  try {
    const result = native.key(['maketx'], '', {}).catch((error: any) => error);
    await c.spawned; c.emit('stdout', 'a'.repeat(2000050)); c.close();
    const error = await result;
    assert.match(error.message, /outcome unknown/); assert(Buffer.byteLength(error.nativeOutput) <= 2000000);
    assert.deepEqual(c.signals, ['SIGTERM']); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
