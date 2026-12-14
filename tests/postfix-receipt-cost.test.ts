import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

// Synthetic process/RPC/filesystem boundaries only. Native capture, submission,
// receipt observation/journal and writer-barrier implementations are unchanged.
const root = resolve(import.meta.dirname, '..');
const local = join(root, '.scratch/postfix/virtual-runtime');
type Entry = { text: string; ino: bigint; directory: boolean };
let entries = new Map<string, Entry>(), inode = 0n;
function owned(path: string) {
  const value = resolve(path);
  assert(value === local || value.startsWith(local + '/'), 'virtual I/O stays in owned scratch');
  return value;
}
function missing(path: string) { return Object.assign(new Error('Synthetic missing file: ' + path), { code: 'ENOENT' }); }
function entry(path: string) { const value = entries.get(owned(path)); if (!value) throw missing(path); return value; }
function info(value: Entry) { return { dev: 1n, ino: value.ino, isFile: () => !value.directory, isDirectory: () => value.directory, isSymbolicLink: () => false }; }
function put(path: string, text: string, directory = false) { entries.set(owned(path), { text, ino: ++inode, directory }); }
const files = {
  async readFile(path: string, encoding?: string) { const value = entry(path); return encoding ? value.text : Buffer.from(value.text); },
  async appendFile(path: string, text: string) { const p = owned(path); const value = entries.get(p); if (value) value.text += text; else put(p, text); },
  async mkdir(path: string, options?: { recursive?: boolean }) {
    const p = owned(path);
    if (entries.has(p)) { assert(entry(p).directory); return; }
    if (options?.recursive && p !== local) await files.mkdir(dirname(p), options);
    put(p, '', true);
  },
  async open(path: string, flags: string | number) {
    const p = owned(path);
    if (flags === 'wx') {
      if (entries.has(p)) throw Object.assign(new Error('Synthetic exclusive-create collision'), { code: 'EEXIST' });
      assert(entry(dirname(p)).directory); put(p, '');
    }
    const value = entry(p);
    return {
      async writeFile(text: string) { value.text = text; },
      async readFile(encoding?: string) { return encoding ? value.text : Buffer.from(value.text); },
      async sync() {}, async close() {}, async stat() { return info(value); },
    };
  },
  async rename(from: string, to: string) { const value = entry(from); entries.set(owned(to), value); entries.delete(owned(from)); },
  async readdir(path: string) {
    const p = owned(path); assert(entry(p).directory);
    return [...entries.keys()].filter(key => dirname(key) === p && key !== p).map(key => key.slice(p.length + 1)).sort();
  },
  async lstat(path: string) { return info(entry(path)); },
  async unlink(path: string) { entry(path); entries.delete(owned(path)); },
};
function field(number: number, data: string | Buffer): Buffer {
  const bytes = Buffer.from(data); assert(bytes.length < 128);
  return Buffer.concat([Buffer.from([number * 8 + 2, bytes.length]), bytes]);
}
function transaction(future = true): Buffer {
  return Buffer.concat([field(1, 'synthetic message'), field(2, Buffer.concat([Buffer.from([8, 2]), field(2, '100000ugnot')])),
    field(3, 'synthetic signature'), ...(future ? [field(5, 'future extension')] : [])]);
}
const state = {
  tx: transaction(), events: [] as unknown[], calls: 0, reads: [] as string[],
  spawn: undefined as any, signal: undefined as AbortSignal | undefined,
  capture: undefined as any, failure: undefined as any, processCalls: 0, files,
};
Object.assign(globalThis, { __postfixCost: state });
const nativeURL = new URL('../scripts/native.mjs', import.meta.url).href;
let native: typeof import('../scripts/native.mjs');
const filesystemConsumers = ['../server/chain.ts', '../server/receipts.ts', '../server/application-recovery.ts']
  .map(path => new URL(path, import.meta.url).href);
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'node:fs/promises' && filesystemConsumers.includes(context.parentURL ?? ''))
    return { url: 'postfix-memory:filesystem', shortCircuit: true };
  if (specifier === 'node:child_process' && context.parentURL?.startsWith(nativeURL))
    return { url: 'postfix-memory:process', shortCircuit: true };
  return next(specifier, context);
}, load(url, context, next) {
  if (url === 'postfix-memory:process') return { format: 'module', shortCircuit: true,
    source: 'export const spawn = (...args) => globalThis.__postfixCost.spawn(...args);' };
  if (url === 'postfix-memory:filesystem') return { format: 'module', shortCircuit: true, source:
    'const f = globalThis.__postfixCost.files; export const {readFile,appendFile,mkdir,open,rename,readdir,lstat,unlink} = f;' };
  if (url !== nativeURL) return next(url, context);
  return { format: 'module', shortCircuit: true, source:
    'const s = globalThis.__postfixCost; export const LOCAL = ' + JSON.stringify(local) + ';' +
    "export const RPC = 'http://synthetic.invalid'; export const CHAIN_ID = 'synthetic';" +
    'export const key = (...args) => s.key(...args); export const rpc = (...args) => s.rpc(...args); export async function status() { return {}; }' };
} });
const { call, reconcileReceipts } = await import('../server/chain.ts');
const { createWriterBarrier } = await import('../server/application-recovery.ts');
const { committedTransactionCostResult } = await import('../server/native-cost.ts');
native = await import(nativeURL + '?postfix-real-capture');
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => { throw new Error('Network forbidden in synthetic receipt-cost regression'); }) as any;
Object.assign(state, {
  key: async (args: string[], input: string) => {
    state.calls++;
    try { return state.capture = await native.key(args, input, { signal: state.signal }); }
    catch (error) { state.failure = error; throw error; }
  },
  rpc: async (path: string) => {
    state.reads.push(path);
    if (path === '/block?height=123') return { block: { header: { height: '123', time: '2026-12-13T00:00:00Z' }, data: { txs: [state.tx.toString('base64')] } } };
    if (path === '/block_results?height=123') return { height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: state.events } }] } };
    throw new Error('Unexpected synthetic RPC: ' + path);
  },
});
after(() => { hook.deregister(); globalThis.fetch = realFetch; delete (globalThis as any).__postfixCost; });
beforeEach(() => {
  entries = new Map(); inode = 0n; put(local, '', true);
  put(join(local, 'config.json'), JSON.stringify({ accounts: { alice: 'synthetic-alice' } }));
  state.tx = transaction(); state.events = []; state.calls = 0; state.reads = []; state.processCalls = 0;
  state.signal = undefined; state.capture = undefined; state.failure = undefined;
});
function hash() { return createHash('sha256').update(state.tx).digest('base64'); }
function identity() { return 'HEIGHT: 123\nTX HASH: ' + hash() + '\n'; }
function serial(error: any): any {
  return error && { name: error.name, message: error.message, transactionHash: error.transactionHash,
    transactionHeight: error.transactionHeight, nativeOutput: error.nativeOutput,
    nativeOutputTruncated: error.nativeOutputTruncated, nativeIdentityOutput: error.nativeIdentityOutput,
    ...(error.errors ? { errors: error.errors.map(serial) } : {}) };
}
function clock() {
  const timers = new Map<any, { fn: (...args: any[]) => void; args: any[]; ms: number }>();
  const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const signals: string[] = [];
  let child: any, spawnResolve!: () => void;
  const spawned = new Promise<void>(resolve => { spawnResolve = resolve; });
  globalThis.setTimeout = ((fn: any, ms: number, ...args: any[]) => {
    if (ms !== 90000 && ms !== 2000) return originalSet(fn, ms, ...args);
    const id = {}; timers.set(id, { fn, ms, args }); return id;
  }) as any;
  globalThis.clearTimeout = ((id: any) => { if (!timers.delete(id)) originalClear(id); }) as any;
  state.spawn = (file: string, args: string[], options: { cwd: string }) => {
    state.processCalls++;
    assert.equal(file, join(root, '.toolchains/bin/gnokey')); assert.equal(args[0], 'maketx'); assert.equal(options.cwd, root);
    child = new EventEmitter(); child.pid = 424242; // virtual metadata only
    for (const stream of ['stdin', 'stdout', 'stderr']) { child[stream] = new EventEmitter(); child[stream].destroy = () => {}; }
    child.stdin.end = () => spawnResolve(); child.kill = (signal: string) => { signals.push(signal); return true; }; child.unref = () => {};
    return child;
  };
  return { spawned, signals,
    emit(stream: 'stdout' | 'stderr', text: string) { child[stream].emit('data', Buffer.from(text)); },
    close() { child.emit('close', 0); },
    timeout() { const timer = [...timers].find(([, value]) => value.ms === 90000); assert(timer); timers.delete(timer[0]); timer[1].fn(...timer[1].args); },
    count: () => timers.size,
    restore() { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; },
  };
}
type Scenario = { name: string; stdout: () => string; stderr?: () => string; interrupt?: 'cancel' | 'timeout'; fee: string | null; receipt: string | null };
async function exercise(scenario: Scenario) {
  const c = clock(), controller = new AbortController(); state.signal = controller.signal;
  const barrier = createWriterBarrier(local), peer = createWriterBarrier(local);
  let receipt: any, failure: any, recovered: any, reconciliationError: any;
  try {
    const request = { actor: 'alice', realm: 'synthetic/realm', method: 'ClaimReward', args: ['deposit'], send: '0' };
    const running = barrier.run(request, () => call('alice', request.realm, request.method, request.args))
      .then(value => { receipt = value; }, error => { failure = error; });
    await c.spawned;
    c.emit('stdout', scenario.stdout()); if (scenario.stderr) c.emit('stderr', scenario.stderr());
    if (scenario.interrupt === 'cancel') controller.abort(new Error('synthetic cancellation'));
    if (scenario.interrupt === 'timeout') c.timeout();
    c.close(); await running;
    const dir = join(local, 'transactions/submissions');
    const submissions = (await files.readdir(dir)).filter(name => name.endsWith('.json'));
    assert.equal(submissions.length, 1);
    const submitted = JSON.parse(await files.readFile(join(dir, submissions[0]), 'utf8') as string);
    try { recovered = await reconcileReceipts(); } catch (error) { reconciliationError = error; }
    const journal = entries.get(join(local, 'transactions/receipts.jsonl'))?.text ?? '';
    const rows = journal.trim() ? journal.trim().split('\n').map(line => JSON.parse(line)) : [];
    // Retain actual RED outcomes, including the manufactured journaled amounts.
    console.log('SYNTHETIC_RECEIPT_COST ' + JSON.stringify({ name: scenario.name, submitted, receipt, error: serial(failure),
      recovered, reconciliationError: serial(reconciliationError), rows, capture: state.capture ?? serial(state.failure),
      nativeCalls: state.calls, virtualProcessCalls: state.processCalls, rpc: state.reads, signals: c.signals,
      files: Object.fromEntries([...entries].filter(([, value]) => !value.directory).map(([path, value]) => [path, value.text])) }));
    assert.deepEqual({ recorded: submitted.fee, observed: rows.map(row => row.fee) },
      { recorded: scenario.fee, observed: scenario.receipt === null ? [] : [scenario.receipt] });
    assert.equal(submitted.hash, hash()); assert.equal(submitted.height, '123'); assert.equal(submitted.cliOk, !scenario.interrupt);
    assert.equal(submitted.actor, 'synthetic-alice'); assert.equal(submitted.operation, 'ClaimReward');
    assert.deepEqual(submitted.request, { realm: request.realm, method: request.method, args: request.args, send: '0' });
    const capture = state.capture ?? state.failure;
    assert.equal(capture.nativeOutputTruncated, false);
    assert.equal(typeof capture.nativeIdentityOutput, 'string');
    assert.equal(state.calls, 1); assert.equal(state.processCalls, 1); assert.equal(c.count(), 0);
    assert.deepEqual(c.signals, scenario.interrupt ? ['SIGTERM'] : []);
    if (scenario.receipt === null) {
      assert.equal(receipt, undefined); assert.equal(recovered, undefined);
      assert.match(failure.message, /pending.*do not resubmit/i);
      assert.match(reconciliationError.message, /cost (unknown|conflict).*do not resubmit/i);
      assert.equal(failure.transactionHash, hash()); assert.equal(failure.transactionHeight, '123');
      assert.equal(failure.nativeIdentityOutput, capture.nativeIdentityOutput);
      await assert.rejects(reconcileReceipts(), /cost (unknown|conflict).*do not resubmit/i);
    } else {
      assert.equal(reconciliationError, undefined); assert.equal(rows.length, 1); assert.equal(rows[0].hash, hash());
      if (scenario.interrupt) { assert.equal(receipt, undefined); assert.equal(recovered.length, 1); }
      else { assert.equal(failure, undefined); assert.equal(receipt.fee, scenario.receipt); assert.deepEqual(recovered, []); }
      assert.deepEqual(await reconcileReceipts(), []);
    }
    if (scenario.interrupt) { assert.equal(failure.cause, state.failure); assert.equal(failure.nativeOutputTruncated, false); }
    if (failure) {
      assert.equal(barrier.status()?.required, true);
      await assert.rejects(barrier.assertAvailable(), /Unresolved writer/);
      await assert.rejects(peer.assertAvailable(), /Unresolved writer/);
      await assert.rejects(createWriterBarrier(local).assertAvailable(), /Unresolved writer/);
      assert(entries.has(join(local, 'application-recovery/writer.json')), 'reconciliation never clears uncertain writer');
    } else { await barrier.assertAvailable(); await peer.assertAvailable(); }
    assert.equal(state.calls, 1, 'reconciliation and holds cannot invoke a second native call');
  } finally { c.restore(); }
}
const core: Scenario[] = [
  { name: 'RCP-01 cross-pipe fragments cannot manufacture fee777777', stdout: () => identity() + 'TOTAL TX COST: 777', stderr: () => '777ugnot\n', fee: null, receipt: null },
  { name: 'RCP-01 interrupted trailing total cannot supply fee777', stdout: () => identity() + 'TOTAL TX COST: 777ugnot', interrupt: 'cancel', fee: null, receipt: null },
];
for (const stream of ['stdout', 'stderr'] as const) {
  core.push({ name: 'positive clean EOF complete total ' + stream,
    stdout: () => identity() + (stream === 'stdout' ? 'TOTAL TX COST: 777ugnot' : ''),
    stderr: () => stream === 'stderr' ? 'TOTAL TX COST: 777ugnot' : '', fee: '777', receipt: '777' });
  core.push({ name: 'positive interrupted newline-complete total ' + stream,
    stdout: () => identity() + (stream === 'stdout' ? 'TOTAL TX COST: 777ugnot\n' : ''),
    stderr: () => stream === 'stderr' ? 'TOTAL TX COST: 777ugnot\n' : '', interrupt: 'cancel', fee: '777', receipt: '777' });
}
for (const scenario of core) test('synthetic postfix ' + scenario.name, async () => {
  assert.equal(committedTransactionCostResult(state.tx, state.events).kind, 'unsupported');
  await exercise(scenario);
});
for (const interrupt of ['cancel', 'timeout'] as const) for (const stream of ['stdout', 'stderr'] as const) {
  test('synthetic postfix interrupted incomplete total ' + interrupt + '/' + stream, async () => {
    await exercise({ name: 'partial ' + interrupt + '/' + stream,
      stdout: () => identity() + (stream === 'stdout' ? 'TOTAL TX COST: 777ugnot' : ''),
      stderr: () => stream === 'stderr' ? 'TOTAL TX COST: 777ugnot' : '', interrupt, fee: null, receipt: null });
  });
}
for (const scenario of [
  { name: 'clean EOF total with other-pipe diagnostics', stdout: () => identity() + 'TOTAL TX COST: 777ugnot', stderr: () => 'diagnostic tail', fee: '777', receipt: '777' },
  { name: 'CRLF complete total interrupted by timeout', stdout: () => identity() + 'TOTAL TX COST: 777ugnot\r\n', interrupt: 'timeout', fee: '777', receipt: '777' },
  { name: 'missing total stays unknown', stdout: identity, fee: null, receipt: null },
  { name: 'negative CLI total stays unknown', stdout: () => identity() + 'TOTAL TX COST: -1ugnot\n', fee: null, receipt: null },
  { name: 'malformed CLI total stays unknown', stdout: () => identity() + 'TOTAL TX COST: 777ugnotother\n', fee: null, receipt: null },
  { name: 'duplicate complete totals across pipes stay unknown', stdout: () => identity() + 'TOTAL TX COST: 777ugnot\n', stderr: () => 'TOTAL TX COST: 777ugnot\n', fee: null, receipt: null },
  { name: 'complete plus interrupted duplicate stays unknown', stdout: () => identity() + 'TOTAL TX COST: 777ugnot\n', stderr: () => 'TOTAL TX COST: 777', interrupt: 'cancel', fee: null, receipt: null },
  { name: 'reverse pipe split stays unknown', stdout: () => identity() + '777ugnot\n', stderr: () => 'TOTAL TX COST: 777', fee: null, receipt: null },
] as Scenario[]) test('synthetic postfix ' + scenario.name, () => exercise(scenario));
for (const scenario of core.slice(0, 2)) test('synthetic postfix supported-byte recovery ' + scenario.name, async () => {
  state.tx = transaction(false);
  state.events = [{ '@type': '/tm.StorageDepositEvent', bytes_delta: '1', fee_delta: '37ugnot', pkg_path: 'synthetic/pkg' }];
  assert.deepEqual(committedTransactionCostResult(state.tx, state.events), { kind: 'available', amount: '100037' });
  await exercise({ ...scenario, name: 'supported-byte recovery ' + scenario.name, receipt: '100037' });
});
for (const kind of ['malformed framing', 'negative recovered total', 'supported contradiction']) {
  test('synthetic postfix complete CLI total cannot rescue ' + kind, async () => {
    state.tx = transaction(false);
    if (kind === 'malformed framing') state.tx = Buffer.concat([state.tx, Buffer.from([0])]);
    if (kind === 'negative recovered total') state.events = [{ '@type': '/tm.StorageUnlockEvent', bytes_delta: '-1', fee_refund: '100001ugnot', pkg_path: 'synthetic/pkg' }];
    assert.equal(committedTransactionCostResult(state.tx, state.events).kind, kind === 'supported contradiction' ? 'available' : 'invalid');
    await exercise({ name: kind, stdout: () => identity() + 'TOTAL TX COST: 777ugnot\n', fee: '777', receipt: null });
  });
}
