import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

// Synthetic native/RPC only; persistence is real stage-owned filesystem I/O.
function field(n: number, text: string | Buffer) {
  const bytes = Buffer.from(text); assert(bytes.length < 128);
  return Buffer.concat([Buffer.from([n * 8 + 2, bytes.length]), bytes]);
}
function fixture(height: string, future = false) {
  const tx = Buffer.concat([field(1, 'synthetic message ' + height), field(2, field(2, '100000ugnot')), field(3, 'synthetic signature'), ...(future ? [field(5, 'future')] : [])]);
  const hash = createHash('sha256').update(tx).digest('base64');
  return { hash, height,
    submission: { hash, height, actor: 'synthetic-alice', operation: 'reward', fee: future ? null : '100000', cliOk: true, request: { realm: 'synthetic/realm', method: 'ClaimReward', args: ['deposit'], send: '0' } },
    output: 'HEIGHT: ' + height + '\nTX HASH: ' + hash + '\nTOTAL TX COST: 100000ugnot\n',
    block: { block: { header: { height, time: '2026-12-12T12:00:00Z' }, data: { txs: [tx.toString('base64')] } } },
    results: { height, results: { deliver_tx: [{ ResponseBase: { Error: null, Events: [] as unknown } }] } },
  };
}
const good = fixture('123'), sibling = fixture('124'), unknown = fixture('125', true), malformed = fixture('126');
const workerMode = process.argv[2] === '--submission-restart-worker';
const local = workerMode ? process.argv[3] : await mkdtemp(join(tmpdir(), 'standby-submission-'));
const api = fs.promises as any;
const original = { open: api.open.bind(api), writeFile: api.writeFile.bind(api), rename: api.rename.bind(api), readdir: api.readdir.bind(api) };
const state = { calls: 0, reads: [] as string[], fault: '', fired: false, text: good.output, reject: false, code: 0, events: [] as any[], temp: '', final: '', restart: workerMode };
Object.assign(globalThis, { __batch5Submission: state });
const nativeURL = new URL('../scripts/native.mjs', import.meta.url).href;
const hook = registerHooks({ load(url, context, next) {
  if (url === 'node:child_process') throw new Error('Native/subprocess execution forbidden in submission fixture');
  if (url !== nativeURL) return next(url, context);
  return { format: 'module', shortCircuit: true, source:
    'const s = globalThis.__batch5Submission; export const LOCAL = ' + JSON.stringify(local) + ';' +
    "export const RPC = 'http://synthetic.invalid'; export const CHAIN_ID = 'synthetic';" +
    "export async function key(args) { if(s.restart) throw new Error('Restart signing forbidden'); if(args[0] !== 'maketx') throw new Error('Unexpected synthetic invocation'); s.calls++; if(s.reject) throw Object.assign(new Error('synthetic unknown native outcome'), { nativeOutput: s.text, nativeTerminationUnconfirmed: true, nativeChildPid: 424242 }); return {code: s.code, text: s.text}; }" +
    'export const rpc = path => s.rpc(path); export async function status() { return {}; }' };
} });
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => { throw new Error('Network forbidden in submission fixture'); }) as any;
Object.assign(state, { rpc: async (path: string) => {
  state.reads.push(path);
  for (const f of [good, sibling, unknown, malformed]) {
    if (path === '/block?height=' + f.height) return f.block;
    if (path === '/block_results?height=' + f.height) return f.results;
  }
  throw new Error('Unexpected synthetic RPC');
} });
const { call, reconcileReceipts } = await import('../server/chain.ts');
function serial(error: any): any {
  return error && { name: error.name, message: error.message, transactionHash: error.transactionHash, transactionHeight: error.transactionHeight, ...(error.errors ? { errors: error.errors.map(serial) } : {}) };
}
if (workerMode) {
  const outcomes = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try { outcomes.push({ rows: await reconcileReceipts(), error: null }); }
    catch (error) { outcomes.push({ rows: null, error: serial(error) }); }
  }
  console.log(JSON.stringify({ pid: process.pid, outcomes, reads: state.reads, calls: state.calls }));
  hook.deregister(); globalThis.fetch = realFetch;
} else {
  function owned(path: any) { const p = resolve(String(path)); assert(p.startsWith(resolve(local) + '/'), 'write outside owned fixture'); return p; }
  const fail = () => { state.fired = true; return Object.assign(new Error('Synthetic submission ' + state.fault + ' EIO'), { code: 'EIO' }); };
  const isSubmission = (p: string) => p.includes('/transactions/submissions/');
  api.writeFile = async (path: any, data: any, ...args: any[]) => {
    const p = owned(path);
    if (isSubmission(p) && state.fault && !state.fired) {
      if (state.fault === 'before') throw fail();
      if (state.fault === 'partial') { await original.writeFile(p, Buffer.from(data).subarray(0, 41)); throw fail(); }
    }
    return original.writeFile(path, data, ...args);
  };
  api.open = async (path: any, flags: any, mode: any) => {
    const p = owned(path);
    if (isSubmission(p) && flags === 'wx') {
      state.temp = p; state.events.push(['open', p, flags, mode]);
      if (state.fault === 'before') throw fail();
      if (state.fault === 'collision') { await original.writeFile(p, 'OTHER WRITER TEMP', { flag: 'wx' }); state.fired = true; throw Object.assign(new Error('Synthetic collision'), { code: 'EEXIST' }); }
    }
    const handle = await original.open(path, flags, mode);
    const write = handle.writeFile.bind(handle), sync = handle.sync.bind(handle), close = handle.close.bind(handle);
    if (isSubmission(p) && flags === 'wx') {
      handle.writeFile = async (data: any, ...args: any[]) => {
        state.events.push(['write', p]);
        if (state.fault === 'partial') { await write(Buffer.from(data).subarray(0, 41)); throw fail(); }
        return write(data, ...args);
      };
      handle.sync = async () => { state.events.push(['sync', p]); if (state.fault === 'sync') throw fail(); return sync(); };
      handle.close = async () => { state.events.push(['close', p]); await close(); if (state.fault === 'close') throw fail(); };
    } else if (p.endsWith('/transactions/submissions') && flags === 'r') {
      handle.sync = async () => { state.events.push(['directory-sync', p]); if (state.fault === 'directory-sync') throw fail(); return sync(); };
      handle.close = async () => { state.events.push(['directory-close', p]); await close(); if (state.fault === 'directory-close') throw fail(); };
    }
    return handle;
  };
  api.rename = async (from: any, to: any) => {
    const src = owned(from), dest = owned(to);
    if (isSubmission(dest)) {
      state.events.push(['rename', src, dest]); state.final = dest;
      if (state.fault === 'rename') throw fail();
      // At publication readers see either the previous complete JSON or no file.
      try { JSON.parse(await readFile(dest, 'utf8')); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
      JSON.parse(await readFile(src, 'utf8'));
    }
    return original.rename(from, to);
  };
  // Force damaged entries to precede the valid sibling, regardless of filesystem order.
  api.readdir = async (...args: any[]) => { const values = await original.readdir(...args); return values.every((v: any) => typeof v === 'string') ? values.sort() : values; };
  syncBuiltinESMExports();
  after(async () => { for (const key of Object.keys(original)) api[key] = (original as any)[key]; syncBuiltinESMExports(); hook.deregister(); globalThis.fetch = realFetch; await rm(local, { recursive: true, force: true }); });
  beforeEach(async () => {
    state.calls = 0; state.reads = []; state.fault = ''; state.fired = false; state.text = good.output; state.reject = false; state.code = 0; state.events = []; state.temp = ''; state.final = '';
    await rm(join(local, 'transactions'), { recursive: true, force: true });
    await original.writeFile(join(local, 'config.json'), JSON.stringify({ accounts: { alice: 'synthetic-alice' } }));
  });
  const directory = join(local, 'transactions/submissions');
  const target = join(directory, '123-' + createHash('sha256').update(good.hash).digest('hex') + '.json');
  async function rows() {
    try { return (await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); }
    catch (error: any) { if (error.code === 'ENOENT') return []; throw error; }
  }
  async function save(name: string, value: any) { await mkdir(directory, { recursive: true }); await original.writeFile(join(directory, name), typeof value === 'string' ? value : JSON.stringify(value)); }
  for (const fault of ['before', 'partial', 'close', 'sync', 'rename']) for (const previous of [false, true]) {
    test('batch5 atomic submission ' + fault + ' prior record=' + previous, async () => {
      await mkdir(directory, { recursive: true });
      const prior = JSON.stringify({ ...good.submission, operation: 'prior diagnostic record' });
      if (previous) await original.writeFile(target, prior);
      const otherTemp = join(directory, '.other-writer.json.diagnostic.tmp');
      await original.writeFile(otherTemp, 'OTHER WRITER TEMP');
      state.fault = fault;
      await assert.rejects(() => call('alice', good.submission.request.realm, 'ClaimReward', ['deposit']), (error: any) => {
        assert.equal(error.transactionHash, good.hash); assert.equal(error.transactionHeight, '123'); assert.equal(error.nativeOutput, good.output);
        assert.match(error.message, /persistence failed.*pending.*do not resubmit/i); return true;
      });
      assert.equal(state.fired, true, 'fault reaches the actual persistence boundary');
      assert.equal(state.calls, 1); assert.equal(state.reads.length, 0); assert.deepEqual(await rows(), []);
      if (previous) assert.equal(await readFile(target, 'utf8'), prior, 'old final bytes are never truncated');
      else await assert.rejects(readFile(target), { code: 'ENOENT' });
      assert.equal(await readFile(otherTemp, 'utf8'), 'OTHER WRITER TEMP');
      assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).includes(good.output));
      if (state.temp && fault !== 'before') {
        const tempBytes = await readFile(state.temp); assert(tempBytes.length > 0);
        if (fault === 'partial') assert.equal(tempBytes.length, 41, 'partial temporary bytes preserved for diagnosis');
      }
      state.fault = ''; const recovered = await reconcileReceipts(); assert.equal(recovered.length, previous ? 1 : 0);
      assert.equal(state.calls, 1); assert.equal(await readFile(otherTemp, 'utf8'), 'OTHER WRITER TEMP');
    });
  }
  for (const fault of ['directory-sync', 'directory-close']) test('batch5 post-rename durability failure ' + fault + ' remains pending with complete final', async () => {
    state.fault = fault;
    await assert.rejects(() => call('alice', 'synthetic/realm', 'ClaimReward', ['deposit']), (error: any) => {
      assert.equal(error.transactionHash, good.hash); assert.equal(error.nativeOutput, good.output); assert.match(error.message, /pending.*do not resubmit/i); return true;
    });
    assert(state.fired); assert.equal(JSON.parse(await readFile(target, 'utf8')).hash, good.hash); assert.deepEqual(await rows(), []);
    state.fault = ''; assert.equal((await reconcileReceipts()).length, 1); assert.equal(state.calls, 1);
  });
  test('batch5 temp-name collision never deletes another writer evidence', async () => {
    state.fault = 'collision';
    await assert.rejects(() => call('alice', 'synthetic/realm', 'ClaimReward', []), /pending.*do not resubmit/i);
    assert(state.fired); assert.equal(await readFile(state.temp, 'utf8'), 'OTHER WRITER TEMP');
    assert.deepEqual(await rows(), []); assert.equal(state.calls, 1);
  });
  test('batch5 successful submission uses private same-directory write sync close rename directory sync in order', async () => {
    const receipt = await call('alice', 'synthetic/realm', 'ClaimReward', ['deposit']); assert.equal(receipt.fee, '100000');
    assert.deepEqual(state.events.map(row => row[0]), ['open', 'write', 'sync', 'close', 'rename', 'directory-sync', 'directory-close']);
    assert.equal(state.events[0][3], 0o600); assert.equal((await stat(target)).mode & 0o777, 0o600);
    assert.equal(resolve(state.temp, '..'), directory); assert(state.temp.endsWith('.tmp')); assert(!state.temp.endsWith('.json'));
    assert.deepEqual(await reconcileReceipts(), []); assert.equal((await rows()).length, 1); assert.equal(state.calls, 1);
  });
  test('batch5 damaged final JSON does not block an independent valid sibling; contextual aggregate preserves evidence', async () => {
    const damaged = '{"hash":"NO_IDENTITY_MAY_BE_GUESSED';
    await save('000-damaged.json', damaged); await save('999-valid.json', sibling.submission); await save('.orphan.tmp', '{partial');
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(() => reconcileReceipts(), (error: any) => {
        assert(error instanceof AggregateError); assert.match(error.message, /000-damaged\.json/); assert.match(error.message, /pending.*do not resubmit/i);
        assert.equal(error.errors.length, 1); assert.equal(error.errors[0].transactionHash, undefined); assert.equal(error.errors[0].transactionHeight, undefined);
        assert.doesNotMatch(error.message, /NO_IDENTITY_MAY_BE_GUESSED/); return true;
      });
      assert.equal((await rows()).length, 1); assert.equal((await rows())[0].hash, sibling.hash);
      assert.equal(await readFile(join(directory, '000-damaged.json'), 'utf8'), damaged);
    }
    assert(state.reads.includes('/block?height=124')); assert.equal(state.calls, 0);
  });
  test('batch5 all-valid reconcile returns Receipt[] and repeated reconcile deduplicates without signing', async () => {
    await save('123.json', good.submission); await save('124.json', sibling.submission);
    const recovered = await reconcileReceipts(); assert(Array.isArray(recovered)); assert.equal(recovered.length, 2);
    assert.deepEqual(await reconcileReceipts(), []); assert.equal((await rows()).length, 2); assert.equal(state.calls, 0);
  });
  for (const kind of ['unknown-cost', 'malformed-result', 'malformed-submission']) test('batch5 ' + kind + ' aggregates only after valid sibling recovery', async () => {
    if (kind === 'unknown-cost') await save('000-pending.json', unknown.submission);
    else if (kind === 'malformed-result') { malformed.results.results.deliver_tx[0].ResponseBase.Events = {}; await save('000-pending.json', malformed.submission); }
    else await save('000-pending.json', { hash: 'invalid', height: '123' });
    await save('999-valid.json', sibling.submission);
    await assert.rejects(() => reconcileReceipts(), (error: any) => {
      assert(error instanceof AggregateError); assert.match(error.message, /000-pending\.json/); assert.match(error.message, /pending.*do not resubmit/i); return true;
    });
    assert.equal((await rows()).length, 1); assert.equal((await rows())[0].hash, sibling.hash); assert.equal(state.calls, 0);
    assert((await readFile(join(directory, '000-pending.json'), 'utf8')).length > 0);
  });
  test('batch5 FRESH PROCESS restart recovers a valid sibling beside damaged JSON without key invocation', async () => {
    const damaged = '{"hash":"partial'; await save('000-damaged.json', damaged); await save('999-valid.json', sibling.submission);
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--submission-restart-worker', local], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', diagnostic = '';
    child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { diagnostic += chunk; });
    const closed = once(child, 'close');
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 15000);
    try {
      const [code, signal] = await closed; assert.equal(code, 0, diagnostic + output); assert.equal(signal, null, diagnostic);
      const result = JSON.parse(output.trim()); assert.notEqual(result.pid, process.pid); assert.equal(result.calls, 0);
      for (const value of result.outcomes) { assert.equal(value.rows, null); assert.equal(value.error.name, 'AggregateError'); assert.match(value.error.message, /000-damaged\.json/); assert.match(value.error.message, /pending.*do not resubmit/i); }
      assert(result.reads.includes('/block?height=124')); assert.equal((await rows()).length, 1); assert.equal((await rows())[0].hash, sibling.hash);
      assert.equal(await readFile(join(directory, '000-damaged.json'), 'utf8'), damaged); assert.equal(state.calls, 0);
    } finally { clearTimeout(timer); if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await closed; } }
  });
}
