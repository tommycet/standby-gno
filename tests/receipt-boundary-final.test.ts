import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, writeFile, readdir, rm, cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

// Synthetic transport seams only: real run/key/call/reconcile and filesystem.
// No real child, key, signature, chain state or network is used.
const local = await mkdtemp(join(tmpdir(), 'standby-receipt-boundary-'));
function field(n: number, data: string | Buffer) {
  const bytes = Buffer.from(data);
  assert(bytes.length < 128);
  return Buffer.concat([Buffer.from([n * 8 + 2, bytes.length]), bytes]);
}
function transaction(coin = '100000ugnot', future = true) {
  return Buffer.concat([field(1, 'synthetic message'),
    field(2, Buffer.concat([Buffer.from([8, 2]), field(2, coin)])),
    field(3, 'synthetic signature'), ...(future ? [field(5, 'future')] : [])]);
}
const state = { tx: transaction(), events: [] as any[], calls: [] as string[][], reads: [] as string[],
  spawn: undefined as any, signal: undefined as AbortSignal | undefined, failure: undefined as any,
  returned: undefined as any, result: undefined as any };
Object.assign(globalThis, { __receiptBoundaryFinal: state });
const nativeURL = new URL('../scripts/native.mjs', import.meta.url).href;
const hook = registerHooks({ load(url, context, next) {
  if (url === 'node:child_process') return { format: 'module', shortCircuit: true,
    source: 'export const spawn = (...args) => globalThis.__receiptBoundaryFinal.spawn(...args);' };
  if (url !== nativeURL) return next(url, context);
  return { format: 'module', shortCircuit: true, source:
    'const s = globalThis.__receiptBoundaryFinal; export const LOCAL = ' + JSON.stringify(local) + ';' +
    "export const RPC = 'http://synthetic.invalid'; export const CHAIN_ID = 'synthetic';" +
    'export const key = (...args) => s.key(...args); export const rpc = (...args) => s.rpc(...args); export async function status() { return {}; }' };
} });
const { call, reconcileReceipts } = await import('../server/chain.ts');
const native = await import(nativeURL + '?receipt-boundary-original-run');
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => { throw new Error('Network forbidden in receipt boundary fixture'); }) as any;
Object.assign(state, {
  key: async (args: string[], input: string) => {
    state.calls.push(args);
    if (state.returned) return state.returned;
    try { return state.result = await native.key(args, input, { signal: state.signal }); }
    catch (error) { state.failure = error; throw error; }
  },
  rpc: async (path: string) => {
    state.reads.push(path);
    if (path === '/block?height=123') return { block: { header: { height: '123', time: '2026-12-12T12:00:00Z' }, data: { txs: [state.tx.toString('base64')] } } };
    if (path === '/block_results?height=123') return { height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: state.events } }] } };
    throw new Error('Unexpected synthetic RPC: ' + path);
  },
});
after(async () => { hook.deregister(); globalThis.fetch = realFetch; await rm(local, { recursive: true, force: true }); });
beforeEach(async () => {
  state.tx = transaction(); state.events = []; state.calls = []; state.reads = [];
  state.signal = undefined; state.failure = undefined; state.returned = undefined; state.result = undefined;
  await rm(join(local, 'transactions'), { recursive: true, force: true });
  await writeFile(join(local, 'config.json'), JSON.stringify({ accounts: { alice: 'synthetic-alice' } }));
});
function seam(name: string, action: () => Promise<void>) {
  test('synthetic receipt-boundary ' + name, async () => {
    try { await action(); }
    catch (error) {
      if (process.env.RECEIPT_BOUNDARY_EVIDENCE) {
        const destination = join(process.env.RECEIPT_BOUNDARY_EVIDENCE, 'failed-fixtures', createHash('sha256').update(name).digest('hex').slice(0, 16));
        await mkdir(destination, { recursive: true });
        await cp(local, await mkdtemp(join(destination, 'attempt-')), { recursive: true });
      }
      throw error;
    }
  });
}
function hash() { return createHash('sha256').update(state.tx).digest('base64'); }
function identity() { return 'HEIGHT: 123\nTX HASH: ' + hash() + '\n'; }
function clock() {
  const timers = new Map<any, { fn: (...args: any[]) => void; args: any[]; ms: number }>();
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const signals: string[] = [];
  let child: any, spawnResolve: () => void;
  const spawned = new Promise<void>(resolve => { spawnResolve = resolve; });
  globalThis.setTimeout = ((fn: any, ms: number, ...args: any[]) => {
    if (ms !== 90000 && ms !== 2000) return realSet(fn, ms, ...args);
    const id = {}; timers.set(id, { fn, args, ms }); return id;
  }) as any;
  globalThis.clearTimeout = ((id: any) => { if (!timers.delete(id)) realClear(id); }) as any;
  state.spawn = (file: string, args: string[]) => {
    assert(file.endsWith('/.toolchains/bin/gnokey')); assert.equal(args[0], 'maketx');
    child = new EventEmitter(); child.pid = 424242; // virtual metadata only
    for (const stream of ['stdin', 'stdout', 'stderr']) { child[stream] = new EventEmitter(); child[stream].destroy = () => {}; }
    child.stdin.end = () => spawnResolve(); child.kill = (signal: string) => { signals.push(signal); return true; }; child.unref = () => {};
    return child;
  };
  return { spawned, signals,
    emit(stream: string, text: string) { child[stream].emit('data', Buffer.from(text)); },
    close() { child.emit('close', 0); },
    fire(ms: number) { const timer = [...timers].find(([, value]) => value.ms === ms); assert(timer); timers.delete(timer[0]); timer[1].fn(...timer[1].args); },
    count: () => timers.size,
    restore() { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; },
  };
}
function submit() { return call('alice', 'synthetic/realm', 'ClaimReward', ['deposit']); }
async function saved() {
  const dir = join(local, 'transactions/submissions');
  const files = (await readdir(dir)).filter(file => file.endsWith('.json'));
  assert.equal(files.length, 1);
  return JSON.parse(await readFile(join(dir, files[0]), 'utf8'));
}
async function noReceipt() { await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' }); }
function pending(error: unknown) {
  assert(error instanceof Error); assert.match(error.message, /cost unknown.*do not resubmit/i); assert(error.message.includes(hash())); return true;
}
for (const coin of ['9223372036854775808other', '9223372036854775808a', '18446744073709551615other',
  '9223372036854775808ugnot', '-1other', '+1other', '01other', '1.5other', '1other,2ugnot', '1otherugnot', '1ugnot\n', '1other\n']) {
  seam('numeric-boundary invalid signed fee remains pending ' + coin, async () => {
    state.tx = transaction(coin, false);
    state.returned = { code: 0, text: identity() + 'TOTAL TX COST: 100000ugnot\n' };
    await assert.rejects(submit(), pending);
    assert.equal((await saved()).fee, '100000', 'complete CLI evidence remains preserved even when contradicted');
    await assert.rejects(reconcileReceipts(), pending); await noReceipt(); assert.equal(state.calls.length, 1);
  });
}
for (const kind of ['deposit', 'refund', 'withheld-refund']) {
  for (const coin of ['9223372036854775808other', '9223372036854775808ugnot', '-1other', '01other']) {
    seam('numeric-boundary typed ' + kind + ' stays pending ' + coin, async () => {
      state.tx = transaction('100000ugnot', false);
      state.events = [kind === 'deposit'
        ? { '@type': '/tm.StorageDepositEvent', bytes_delta: '1', fee_delta: coin, pkg_path: 'synthetic/pkg' }
        : { '@type': '/tm.StorageUnlockEvent', bytes_delta: '-1', fee_refund: coin, pkg_path: 'synthetic/pkg', refund_withheld: kind === 'withheld-refund' }];
      state.returned = { code: 0, text: identity() + 'TOTAL TX COST: 100000ugnot\n' };
      await assert.rejects(submit(), pending); await assert.rejects(reconcileReceipts(), pending);
      assert.equal((await saved()).fee, '100000'); await noReceipt(); assert.equal(state.calls.length, 1);
    });
  }
}
for (const amount of ['0', '1', '9007199254740993', '9223372036854775807']) {
  seam('numeric-boundary bounded unsupported signed fee preserves fallback ' + amount, async () => {
    state.tx = transaction(amount + 'other', false);
    state.returned = { code: 0, text: identity() + 'TOTAL TX COST: 100000ugnot\n' };
    const receipt = await submit(); assert.equal(receipt.hash, hash()); assert.equal(receipt.fee, '100000');
    assert.deepEqual(await reconcileReceipts(), []); assert.equal(state.calls.length, 1);
  });
}
for (const stream of ['stdout', 'stderr']) for (const prior of ['none', 'timeout', 'cancel']) {
  seam('cost cut after ugnot ' + stream + '/' + prior, async () => {
    const c = clock(), controller = new AbortController(); state.signal = controller.signal;
    try {
      const result = submit().catch(error => error); await c.spawned;
      c.emit(stream, identity());
      if (prior === 'timeout') c.fire(90000);
      if (prior === 'cancel') controller.abort(new Error('synthetic first cancellation'));
      const cost = 'TOTAL TX COST: 777777ugnot';
      c.emit(stream, 'x'.repeat(2_000_000 - Buffer.byteLength(identity()) - cost.length - 1) + '\n' + cost + 'other-hidden-suffix\n');
      c.close(); const error = await result;
      assert.equal((await saved()).fee, null, 'a clipped valid-looking prefix cannot establish exact fallback');
      assert.equal(error.transactionHash, hash()); assert.equal(error.transactionHeight, '123');
      assert.equal(error.cause, state.failure, 'the original native failure remains the cause');
      assert.equal(error.nativeOutputTruncated, true); assert.equal(state.failure.nativeOutputTruncated, true);
      assert.equal(Buffer.byteLength(error.nativeOutput), 2_000_000); assert(error.nativeOutput.endsWith(cost));
      assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).endsWith(cost));
      if (prior === 'cancel') assert.equal(state.failure.cause, controller.signal.reason);
      assert.equal(state.reads.length, 0); await assert.rejects(reconcileReceipts(), pending);
      assert.deepEqual(c.signals, ['SIGTERM']); assert.equal(c.count(), 0);
      assert.equal(state.calls.length, 1); await noReceipt();
    } finally { c.restore(); }
  });
}
for (const stream of ['stdout', 'stderr']) seam('duplicate cost hidden beyond cap ' + stream, async () => {
  const c = clock();
  try {
    const result = submit().catch(error => error); await c.spawned;
    const prefix = identity() + 'TOTAL TX COST: 100000ugnot\n';
    c.emit(stream, prefix + 'x'.repeat(2_000_000 - prefix.length));
    c.emit(stream, '\nTOTAL TX COST: 999999ugnot\n'); c.close();
    const error = await result; assert.equal((await saved()).fee, null, 'a hidden duplicate defeats exact CLI fallback');
    assert.equal(error.nativeOutputTruncated, true); assert.equal(error.cause, state.failure);
    await assert.rejects(reconcileReceipts(), pending); assert.equal(state.calls.length, 1); await noReceipt();
    assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
for (const line of ['height', 'hash', 'cross-stream']) seam('partial identity never journals ' + line, async () => {
  const c = clock();
  try {
    const result = submit().catch(error => error); await c.spawned;
    const complete = line === 'hash' ? 'HEIGHT: 123\n' : 'TX HASH: ' + hash() + '\n';
    const partial = line === 'hash' ? 'TX HASH: ' + hash() : 'HEIGHT: 123';
    const extra = line === 'cross-stream' ? complete : '';
    if (extra) c.emit('stderr', '\n' + extra);
    const prefix = line === 'cross-stream' ? '' : complete;
    c.emit('stdout', prefix + 'x'.repeat(2_000_000 - extra.length - (extra ? 1 : 0) - prefix.length - partial.length - 1) + '\n' + partial + 'invalid-continuation\n');
    c.close(); const error = await result;
    assert.equal(error.transactionHash, undefined, 'clipped or stream-spliced records are not complete identities');
    await assert.rejects(readdir(join(local, 'transactions/submissions')), { code: 'ENOENT' });
    assert.equal(error.nativeOutputTruncated, true); assert.equal(state.reads.length, 0); assert.equal(state.calls.length, 1);
    await noReceipt(); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
for (const partial of ['HEIGHT: 123', 'TX HASH: ']) seam('clipped duplicate identity remains ambiguous ' + partial, async () => {
  const c = clock();
  try {
    const result = submit().catch(error => error); await c.spawned;
    c.emit('stdout', identity() + 'x'.repeat(2_000_000 - identity().length - partial.length - 1) + '\n' + partial + 'hidden-continuation'); c.close();
    const error = await result;
    assert.equal(error.transactionHash, undefined, 'a visible partial duplicate cannot manufacture uniqueness');
    await assert.rejects(readdir(join(local, 'transactions/submissions')), { code: 'ENOENT' });
    assert.equal(error.nativeOutputTruncated, true); assert.equal(state.reads.length, 0); assert.equal(state.calls.length, 1);
    await noReceipt(); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
seam('committed bytes and storage recover despite clipped conflicting CLI prefix', async () => {
  state.tx = transaction('100000ugnot', false);
  state.events = [{ '@type': '/tm.StorageDepositEvent', bytes_delta: '1', fee_delta: '37ugnot', pkg_path: 'synthetic/pkg' }];
  const c = clock();
  try {
    const result = submit().catch(error => error); await c.spawned;
    const cost = 'TOTAL TX COST: 777777ugnot';
    c.emit('stdout', identity() + 'x'.repeat(2_000_000 - identity().length - cost.length - 1) + '\n' + cost + 'other'); c.close();
    const error = await result; assert.equal((await saved()).fee, null);
    assert.equal(error.transactionHash, hash()); assert.equal(error.cause, state.failure);
    const recovered = await reconcileReceipts(); assert.equal(recovered.length, 1);
    assert.equal(recovered[0].hash, hash()); assert.equal(recovered[0].fee, '100037');
    assert.deepEqual(await reconcileReceipts(), []); assert.equal(state.calls.length, 1); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
seam('successful transport marked truncated cannot supply fallback', async () => {
  state.returned = { code: 0, text: identity() + 'TOTAL TX COST: 777777ugnot', nativeOutputTruncated: true, nativeIdentityOutput: identity() };
  await assert.rejects(submit(), pending); assert.equal((await saved()).fee, null);
  await assert.rejects(reconcileReceipts(), pending); assert.equal(state.calls.length, 1); await noReceipt();
});
seam('successful truncated transport still recovers committed-byte cost', async () => {
  state.tx = transaction('100000ugnot', false);
  state.returned = { code: 0, text: identity() + 'TOTAL TX COST: 777777ugnot', nativeOutputTruncated: true, nativeIdentityOutput: identity() };
  const receipt = await submit(); assert.equal(receipt.fee, '100000'); assert.equal((await saved()).fee, null);
  assert.deepEqual(await reconcileReceipts(), []); assert.equal(state.calls.length, 1);
});
for (const mode of ['timeout', 'cancel']) seam('interrupted identity without line terminator remains incomplete ' + mode, async () => {
  const c = clock(), controller = new AbortController(); state.signal = controller.signal;
  try {
    const result = submit().catch(error => error); await c.spawned;
    if (mode === 'timeout') c.fire(90000); else controller.abort(new Error('synthetic interruption'));
    c.emit('stdout', identity().trimEnd()); c.close(); const error = await result;
    assert.equal(error.transactionHash, undefined); assert.equal(error.cause, state.failure);
    await assert.rejects(readdir(join(local, 'transactions/submissions')), { code: 'ENOENT' });
    assert.equal(error.nativeOutputTruncated, false); assert.equal(state.reads.length, 0); assert.equal(state.calls.length, 1);
    assert.equal(c.count(), 0); await noReceipt();
  } finally { c.restore(); }
});
for (const exactCap of [false, true]) seam('untruncated successful EOF total remains exact cap=' + exactCap, async () => {
  const c = clock();
  try {
    const result = submit(); await c.spawned;
    const cost = 'TOTAL TX COST: 777777ugnot';
    c.emit('stdout', identity() + (exactCap ? 'x'.repeat(2_000_000 - identity().length - cost.length - 1) + '\n' : '') + cost); c.close();
    const receipt = await result; assert.equal(receipt.fee, '777777'); assert.equal((await saved()).fee, '777777');
    assert.equal(state.result.nativeOutputTruncated, false); assert.deepEqual(await reconcileReceipts(), []);
    assert.equal(state.calls.length, 1); assert.deepEqual(c.signals, []); assert.equal(c.count(), 0);
  } finally { c.restore(); }
});
