import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Synthetic native CLI / committed RPC fixtures, not signed chain evidence.
// The real call, cost parsing, submission journal and reconciliation all run.
const local = await mkdtemp(join(tmpdir(), 'standby-receipt-cost-'));
const bytes = Buffer.concat([
  testDelimited(1, 'synthetic cost-fixture message'),
  testDelimited(2, Buffer.concat([Buffer.from([8, 2]), testDelimited(2, '100000ugnot')])),
  testDelimited(3, 'synthetic cost-fixture signature'),
  testDelimited(5, 'synthetic future field; fee is intentionally unavailable'),
]).toString('base64');
const hash = createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('base64');
const identity = `HEIGHT:     123\nTX HASH:    ${hash}\n`;
const request = { realm: 'synthetic/realm', method: 'ClaimReward', args: ['deposit-2'], send: '0' };
const state = { text: identity, code: 0, reject: false, unconfirmed: false, broadcasts: [] as string[][], reads: [] as string[], rpcUnavailable: false, archived: null as null | { block: any; results: any; height: string } };
Object.assign(globalThis, { __standbyReceiptCostFixture: state });
const nativeUrl = new URL('../scripts/native.mjs', import.meta.url).href;
const hook = registerHooks({ load(url, context, nextLoad) {
  if (url === 'node:child_process') throw new Error('Real native execution forbidden in receipt-cost tests.');
  if (url !== nativeUrl) return nextLoad(url, context);
  return { format: 'module', shortCircuit: true, source: `
    const state = globalThis.__standbyReceiptCostFixture;
    export const LOCAL = ${JSON.stringify(local)};
    export const RPC = 'http://synthetic.invalid';
    export const CHAIN_ID = 'synthetic-cost-fixture';
    export async function key(args) {
      if (args[0] !== 'maketx') throw new Error('Unexpected synthetic CLI operation');
      state.broadcasts.push(args);
      if (state.reject) {
        const error = new Error('Native command outcome unknown: time/output limit reached.');
        Object.defineProperty(error, 'nativeOutput', {value: state.text});
        if (state.unconfirmed) Object.assign(error, {nativeTerminationUnconfirmed: true, nativeChildPid: 12345});
        throw error;
      }
      return {code: state.code, text: state.text, stdout: state.text, stderr: ''};
    }
    export async function status() { return {node_info: {network: CHAIN_ID}}; }
    export async function rpc(path) {
      state.reads.push(path);
      if (state.rpcUnavailable) throw new Error('Synthetic RPC unavailable');
      if (state.archived && path === '/block?height=' + state.archived.height) return state.archived.block;
      if (state.archived && path === '/block_results?height=' + state.archived.height) return state.archived.results;
      if (path === '/block?height=123') return ${JSON.stringify({ block: { header: { height: '123', time: '2026-12-12T12:00:00Z' }, data: { txs: [bytes] } } })};
      if (path === '/block_results?height=123') return ${JSON.stringify({ height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: [{ '@type': '/bank.TransferEvent', from: 'synthetic/realm', to: 'synthetic-alice', coins: '2000ugnot' }] } }] } })};
      throw new Error('Unexpected synthetic RPC route: ' + path);
    }
  ` };
} });
const { call, reconcileReceipts } = await import('../server/chain.ts');
after(async () => { hook.deregister(); await rm(local, { recursive: true, force: true }); });
beforeEach(async () => {
  state.text = identity; state.code = 0; state.reject = false; state.unconfirmed = false; state.broadcasts = []; state.reads = []; state.rpcUnavailable = false; state.archived = null;
  await rm(join(local, 'transactions'), { recursive: true, force: true });
  await writeFile(join(local, 'config.json'), JSON.stringify({ accounts: { alice: 'synthetic-alice' } }));
});

async function savedSubmission() {
  const directory = join(local, 'transactions/submissions');
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  return { path: join(directory, files[0]), submission: JSON.parse(await readFile(join(directory, files[0]), 'utf8')) };
}

async function injectPersistenceFailure(method: string, predicate: (...args: any[]) => boolean, action: () => Promise<any>) {
  const api = fs.promises as any;
  const original = api[method];
  const originalOpen = api.open;
  let fired = false;
  api[method] = async function (...args: any[]) {
    if (!fired && predicate(...args)) {
      fired = true;
      throw Object.assign(new Error(`Synthetic ${method} persistence failure`), { code: 'EIO' });
    }
    return original.apply(this, args);
  };
  // Atomic submission persistence now creates a private temp descriptor first.
  // Keep this original before-any-bytes EIO and its empty-directory assertions.
  if (method === 'writeFile') api.open = async function (...args: any[]) {
    if (!fired && args[1] === 'wx' && predicate(...args)) {
      fired = true;
      throw Object.assign(new Error('Synthetic writeFile persistence failure'), { code: 'EIO' });
    }
    return originalOpen.apply(this, args);
  };
  syncBuiltinESMExports();
  try {
    const value = await action();
    assert.equal(fired, true, `the ${method} fault injection reached its intended boundary`);
    return value;
  } finally {
    api[method] = original;
    api.open = originalOpen;
    syncBuiltinESMExports();
  }
}

function pendingPersistence(error: any) {
  assert(error instanceof Error);
  assert(error.message.includes(hash));
  assert.match(error.message, /height 123/i);
  assert.match(error.message, /do not resubmit/i);
  const nativeError = error as Error & { nativeOutput?: string; nativeTerminationUnconfirmed?: boolean };
  assert.equal(nativeError.nativeOutput, state.text);
  assert.equal(nativeError.nativeTerminationUnconfirmed, state.unconfirmed || undefined);
  return error;
}

async function expectPersistencePending(action: () => Promise<any>) {
  try {
    await action();
    assert.fail('persistence failure must leave the committed transaction pending');
  } catch (error) {
    return pendingPersistence(error);
  }
}

function knownCostPending(error: unknown) {
  assert(error instanceof Error);
  assert.match(error.message, /committed.*total transaction cost unknown/i);
  assert(error.message.includes(hash));
  assert.match(error.message, /height 123/);
  assert.match(error.message, /do not resubmit/);
  assert.doesNotMatch(error.message, /outcome unknown/);
  return true;
}

test('missing CLI total cost stays pending after known commit and reconciliation never resubmits', async () => {
  await assert.rejects(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'), knownCostPending);
  const saved = (await savedSubmission()).submission;
  assert.equal(saved.hash, hash);
  assert.equal(saved.height, '123');
  assert.equal(saved.fee, null, 'unknown total cost must not default to the gas fee');
  assert.deepEqual(saved.request, request);
  for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(() => reconcileReceipts(), knownCostPending);
  assert.equal(state.broadcasts.length, 1, 'reconciliation must only read the existing transaction');
  assert(state.reads.includes('/block?height=123'));
  assert(state.reads.includes('/block_results?height=123'));
  await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
});

test('malformed or ambiguous CLI cost records cannot produce an exact receipt', async t => {
  const cases = {
    'trailing garbage': 'TOTAL TX COST:  259801ugnot truncated',
    'wrong denomination suffix': 'TOTAL TX COST:  259801ugnotother',
    'multiple denominations': 'TOTAL TX COST:  259801ugnot,2other',
    'split record': 'TOTAL TX COST:\n259801ugnot',
    'leading zero': 'TOTAL TX COST:  0259801ugnot',
    'embedded record': 'Data: TOTAL TX COST:  259801ugnot',
    'duplicate equal costs': 'TOTAL TX COST:  259801ugnot\nTOTAL TX COST:  259801ugnot',
    'conflicting costs': 'TOTAL TX COST:  259801ugnot\nTOTAL TX COST:  100000ugnot',
    'valid then malformed': 'TOTAL TX COST:  259801ugnot\nTOTAL TX COST:  unavailable',
    'valid then truncated': 'TOTAL TX COST:  259801ugnot\nTOTAL TX COST:',
    'noncanonical extra record': 'TOTAL TX COST:  259801ugnot\ntotal tx cost:  100000ugnot',
    'unsupported refund': 'TOTAL TX COST:  -1ugnot',
    'fractional cost': 'TOTAL TX COST:  1.5ugnot',
    'missing amount': 'TOTAL TX COST:  ugnot',
  };
  for (const [name, cost] of Object.entries(cases)) await t.test(name, async () => {
    state.text = `${identity}${cost}\n`;
    await assert.rejects(() => call('alice', request.realm, request.method, request.args), knownCostPending);
    assert.equal((await savedSubmission()).submission.fee, null);
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
  });
});

test('complete CLI totals preserve actual costs including storage and integer precision', async t => {
  // 259801 is a storage-inclusive total in the pinned native integration fixture,
  // gno.land/pkg/integration/testdata/storage_deposit.txtar. RPC data here is synthetic.
  for (const fee of ['259801', '100000', '0', '9007199254740993', '9223372036854775807']) await t.test(fee, async () => {
    state.text = `${identity}TOTAL TX COST:  ${fee}ugnot\r\n`;
    const receipt = await call('alice', request.realm, request.method, request.args, request.send, 'reward');
    assert.equal(receipt.fee, fee);
    assert.equal(receipt.ok, true);
    assert.deepEqual(receipt.request, request);
    assert.deepEqual(receipt.transfers, [{ from: 'synthetic/realm', to: 'synthetic-alice', amount: '2000', denom: 'ugnot' }]);
    assert.equal((await savedSubmission()).submission.fee, fee);
    assert.equal(JSON.parse(await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).fee, fee);
    assert.deepEqual(await reconcileReceipts(), []);
    assert.equal(state.broadcasts.length, 1);
  });
});

test('verified storage-inclusive cost reconciles after RPC outage without rebroadcast', async () => {
  state.text = `${identity}TOTAL TX COST:  259801ugnot\n`;
  state.rpcUnavailable = true;
  await assert.rejects(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'), error => {
    assert(error instanceof Error);
    assert.match(error.message, /Receipt lookup pending/);
    assert.match(error.message, /do not resubmit/);
    assert(error.message.includes(hash));
    return true;
  });
  assert.equal((await savedSubmission()).submission.fee, '259801');
  await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
  state.rpcUnavailable = false;
  const recovered = await reconcileReceipts();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].fee, '259801');
  assert.equal(recovered[0].ok, true);
  assert.equal(recovered[0].hash, hash);
  assert.deepEqual(recovered[0].request, request);
  assert.equal(recovered[0].transfers[0].amount, '2000');
  assert.deepEqual(await reconcileReceipts(), []);
  assert.equal(state.broadcasts.length, 1, 'recovery must never invoke the signing/broadcast boundary');
});

test('CLI response failure preserves a complete verified cost after committed success', async () => {
  state.text = `${identity}TOTAL TX COST:  259801ugnot\nData: synthetic response transport failure\n`;
  state.code = 1;
  const receipt = await call('alice', request.realm, request.method, request.args);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.error, undefined);
  assert.equal(receipt.fee, '259801');
  assert.equal((await savedSubmission()).submission.cliOk, false);
  assert.equal(state.broadcasts.length, 1);
});

test('authentic missing-total submissions reconcile through persisted call path without another broadcast', async t => {
  const archive = new URL('../research/final-qa/', import.meta.url);
  const flow = JSON.parse(await readFile(new URL('flow-evidence-onyx.json', archive), 'utf8'));
  // Only CLI/RPC transport is substituted; archived signed bytes and results are unchanged.
  for (const height of ['1695976', '1696091', '1695975']) await t.test(height, async () => {
    await rm(join(local, 'transactions'), { recursive: true, force: true });
    const s = flow.replay.snapshot.receipts.find((row: any) => row.height === height);
    const block = JSON.parse(await readFile(new URL(`public-deployment/blocks/${height}-block.json`, archive), 'utf8')).result;
    const results = JSON.parse(await readFile(new URL(`public-deployment/blocks/${height}-results.json`, archive), 'utf8')).result;
    state.archived = { block, results, height };
    state.text = `HEIGHT:     ${height}\nTX HASH:    ${s.hash}\n`;
    state.code = s.ok ? 0 : 1;
    const broadcastsBefore = state.broadcasts.length;
    const receipt = await call('alice', s.request.realm, s.request.method, s.request.args, s.request.send, s.operation);
    assert.equal(receipt.fee, s.fee);
    assert.equal(receipt.ok, s.ok);
    assert.equal(receipt.hash, s.hash);
    assert.equal((await savedSubmission()).submission.fee, null, 'raw CLI cost remains honestly unknown in the submission journal');
    assert.equal(JSON.parse(await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).fee, s.fee);
    assert.deepEqual(await reconcileReceipts(), []);
    // Simulate loss of just the derived receipt; the durable submission recovers it read-only.
    await rm(join(local, 'transactions/receipts.jsonl'));
    const recovered = await reconcileReceipts();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].fee, s.fee);
    assert.equal(recovered[0].ok, s.ok);
    assert.deepEqual(await reconcileReceipts(), []);
    assert.equal(state.broadcasts.length, broadcastsBefore + 1);
  });
});

// Batch3: each family exercises the producer/parser/persistent journal boundary.
test('receipt-persist-01 mkdir and append failures save a submission and preserve exact recovery context across native outcomes', async t => {
  const modes = [
    { name: 'code-0', code: 0 },
    { name: 'code-1', code: 1 },
    { name: 'rejected-null', code: 0, reject: true, unconfirmed: true },
  ];
  for (const boundary of [
    { name: 'transactions-mkdir', method: 'mkdir', matches: (path: string) => path.endsWith('/transactions') },
    { name: 'cli-log-append', method: 'appendFile', matches: (path: string) => path.endsWith('/cli.log') },
  ]) await t.test(boundary.name, async t => {
    for (const mode of modes) await t.test(mode.name, async () => {
      state.text = `${identity}TOTAL TX COST: 100000ugnot\n`;
      state.code = mode.code; state.reject = Boolean(mode.reject); state.unconfirmed = Boolean(mode.unconfirmed);
      await injectPersistenceFailure(boundary.method, (...args) => boundary.matches(String(args[0])), async () => {
        await expectPersistencePending(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'));
      });
      const saved = (await savedSubmission()).submission;
      assert.equal(saved.hash, hash); assert.equal(saved.height, '123'); assert.equal(saved.fee, '100000');
      assert.deepEqual(saved.request, request);
      if (boundary.name === 'cli-log-append') await assert.rejects(readFile(join(local, 'transactions/cli.log')), { code: 'ENOENT' });
      await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
      if (mode.reject) assert.equal(state.reads.length, 0, 'an unconfirmed writer is not treated as a committed receipt');
      const recovered = await reconcileReceipts();
      assert.equal(recovered.length, 1); assert.equal(recovered[0].hash, hash); assert.equal(recovered[0].fee, '100000');
      assert.equal(state.broadcasts.length, 1, 'restart recovery never signs or broadcasts again');
    });
  });
});

test('receipt-persist-02 submission-write failure returns exact known identity and inspectable output for all native outcomes', async t => {
  for (const mode of [
    { name: 'code-0', code: 0 },
    { name: 'code-1', code: 1 },
    { name: 'rejected-null', code: 0, reject: true, unconfirmed: true },
  ]) await t.test(mode.name, async () => {
    state.text = `${identity}TOTAL TX COST: 100000ugnot\n`;
    state.code = mode.code; state.reject = Boolean(mode.reject); state.unconfirmed = Boolean(mode.unconfirmed);
    await injectPersistenceFailure('writeFile', path => String(path).includes('/transactions/submissions/'), async () => {
      await expectPersistencePending(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'));
    });
    assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).includes(state.text));
    assert.deepEqual(await readdir(join(local, 'transactions/submissions')), []);
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
    assert.equal(state.broadcasts.length, 1);
  });
});

test('receipt-persist-03 journal replace failure leaves the exact submission recoverable for code-0 and code-1 output', async t => {
  for (const mode of [{ name: 'code-0', code: 0 }, { name: 'code-1', code: 1 }]) await t.test(mode.name, async () => {
    state.text = `${identity}TOTAL TX COST: 100000ugnot\n`; state.code = mode.code;
    await injectPersistenceFailure('rename', (_from, to) => String(to).endsWith('/transactions/receipts.jsonl'), async () => {
      await expectPersistencePending(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'));
    });
    assert.equal((await savedSubmission()).submission.hash, hash);
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl.lock')), { code: 'ENOENT' });
    const recovered = await reconcileReceipts();
    assert.equal(recovered.length, 1); assert.equal(recovered[0].hash, hash);
    assert.equal(state.broadcasts.length, 1, 'read-only restart recovery never resubmits');
  });
});

test('receipt-cost-01 rejecting native output is inspectable and retains a known submission without retry', async () => {
  state.reject = true; state.unconfirmed = true;
  state.text = `${identity}partial output after a known identity\n`;
  await assert.rejects(() => call('alice', request.realm, request.method, request.args), (error: any) => {
    assert.equal(error.nativeTerminationUnconfirmed, true);
    assert.equal(error.nativeChildPid, 12345);
    assert.equal(error.nativeOutput, state.text);
    assert.match(error.message, /do not resubmit/i);
    return true;
  });
  assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).includes(state.text));
  const saved = (await savedSubmission()).submission;
  assert.equal(saved.hash, hash); assert.equal(saved.height, '123'); assert.equal(saved.fee, null);
  assert.deepEqual(saved.request, request);
  assert.equal(state.broadcasts.length, 1);
  assert.equal(state.reads.length, 0, 'unconfirmed writer must remain pending immediately');
  await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
});

test('receipt-cost-01 unknown or ambiguous identity is logged but never arbitrarily journaled', async t => {
  const other = createHash('sha256').update('different').digest('base64');
  for (const text of [
    'no identity\n', `${identity}TX HASH: ${hash}\n`, `${identity}TX HASH: ${other}\n`,
    `${identity}HEIGHT: 124\n`, identity.replace('123', '0123'), identity.replace(hash, 'abc='),
    `${identity}Data: TX HASH: ${other}\n`, `${identity}HEIGHT: not-known\n`,
  ]) await t.test(JSON.stringify(text), async () => {
    await rm(join(local, 'transactions'), { recursive: true, force: true });
    state.text = `${text}TOTAL TX COST: 259801ugnot\n`; state.reject = true;
    await assert.rejects(() => call('alice', request.realm, request.method, request.args), /do not resubmit/i);
    assert((await readFile(join(local, 'transactions/cli.log'), 'utf8')).includes(text));
    const files = await readdir(join(local, 'transactions/submissions')).catch((e: any) => { if (e.code === 'ENOENT') return []; throw e; });
    assert.deepEqual(files, []);
  });
});

test('receipt-cost-01 benign heightened prose does not make a canonical transaction identity ambiguous', async () => {
  state.text = `${identity}Data: heightened checks enabled\nTOTAL TX COST: 100000ugnot\n`;
  const receipt = await call('alice', request.realm, request.method, request.args, request.send, 'reward');
  assert.equal(receipt.hash, hash);
  assert.equal(receipt.height, '123');
  assert.equal(receipt.fee, '100000');
  assert.equal((await savedSubmission()).submission.hash, hash);
  assert.equal(state.broadcasts.length, 1);
});

test('receipt-cost-02 missing principal Events with a recorded CLI cost never appends a receipt', async () => {
  const archive = new URL('../research/final-qa/', import.meta.url);
  const block = JSON.parse(await readFile(new URL('public-deployment/blocks/1695975-block.json', archive), 'utf8')).result;
  const results = JSON.parse(await readFile(new URL('public-deployment/blocks/1695975-results.json', archive), 'utf8')).result;
  const txHash = createHash('sha256').update(Buffer.from(block.block.data.txs[0], 'base64')).digest('base64');
  assert.equal(results.results.deliver_tx[0].ResponseBase.Events.filter((e: any) => e['@type'] === '/bank.TransferEvent').length, 4);
  delete results.results.deliver_tx[0].ResponseBase.Events;
  state.archived = {block, results, height: '1695975'};
  state.text = `HEIGHT: 1695975\nTX HASH: ${txHash}\nTOTAL TX COST: 103500ugnot\n`;
  await assert.rejects(() => call('alice', request.realm, request.method, request.args), /pending.*do not resubmit/i);
  await assert.rejects(() => reconcileReceipts(), /pending.*do not resubmit/i);
  assert.equal(state.broadcasts.length, 1);
  await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
});

test('receipt-cost-03 inconsistent RPC heights never append a receipt or rebroadcast', async () => {
  const block = {block: {header: {height: '123', time: '2026-12-12T12:00:00Z'}, data: {txs: [bytes]}}};
  const results = {height: '124', results: {deliver_tx: [{ResponseBase: {Error: null, Events: []}}]}};
  state.archived = {block, results, height: '123'};
  state.text = `${identity}TOTAL TX COST: 259801ugnot\n`;
  await assert.rejects(() => call('alice', request.realm, request.method, request.args), /pending.*do not resubmit/i);
  await assert.rejects(() => reconcileReceipts(), /pending.*do not resubmit/i);
  assert.equal(state.broadcasts.length, 1);
  await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
});

test('receipt-cost-04 simultaneous calls and reconciliation insert one physical row per hash', async () => {
  state.text = `${identity}TOTAL TX COST: 259801ugnot\n`;
  await Promise.all(Array.from({length: 6}, () => call('alice', request.realm, request.method, request.args)));
  let rows = (await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(rows.length, 1);
  await rm(join(local, 'transactions/receipts.jsonl'));
  const broadcasts = state.broadcasts.length;
  const recovered = await Promise.all(Array.from({length: 6}, () => reconcileReceipts()));
  assert.equal(recovered.flat().length, 1);
  rows = (await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(rows.length, 1); assert.equal(state.broadcasts.length, broadcasts);
  assert.deepEqual(await reconcileReceipts(), []);
});

test('receipt-cost-05 impossible native int64 CLI costs stay null and pending, including original precision invalid', async t => {
  for (const fee of ['9223372036854775808', '900719925474099312345']) await t.test(fee, async () => {
    await rm(join(local, 'transactions'), { recursive: true, force: true });
    state.text = `${identity}TOTAL TX COST: ${fee}ugnot\n`;
    await assert.rejects(() => call('alice', request.realm, request.method, request.args), knownCostPending);
    assert.equal((await savedSubmission()).submission.fee, null);
    await assert.rejects(() => reconcileReceipts(), knownCostPending);
    assert.equal(state.broadcasts.length, 1);
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
    state.broadcasts = [];
  });
});

function testVarint(value: bigint) {
  const bytes = [];
  do { bytes.push(Number(value & 127n) | (value > 127n ? 128 : 0)); value >>= 7n; } while (value);
  return Buffer.from(bytes);
}
function testDelimited(field: number, value: Buffer | string) {
  const bytes = Buffer.from(value);
  return Buffer.concat([testVarint(BigInt(field * 8 + 2)), testVarint(BigInt(bytes.length)), bytes]);
}
function signedCostTransaction(gasFee: string, extra = Buffer.alloc(0)) {
  const fee = Buffer.concat([Buffer.from([8, 2]), testDelimited(2, `${gasFee}ugnot`)]);
  return Buffer.concat([testDelimited(1, 'synthetic message'), testDelimited(2, fee), testDelimited(3, 'synthetic signature'), extra]);
}
async function prepareCommittedCost(transaction: Buffer, events: unknown, recordedFee: string | null) {
  const txHash = createHash('sha256').update(transaction).digest('base64');
  state.archived = {
    height: '123',
    block: { block: { header: { height: '123', time: '2026-12-12T12:00:00Z' }, data: { txs: [transaction.toString('base64')] } } },
    results: { height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: events } }] } },
  };
  state.text = `HEIGHT: 123\nTX HASH: ${txHash}\n${recordedFee === null ? '' : `TOTAL TX COST: ${recordedFee}ugnot\n`}`;
  return txHash;
}
function impossibleTotalPending(txHash: string) {
  return (error: unknown) => {
    assert(error instanceof Error);
    assert(error.message.includes(txHash)); assert.match(error.message, /height 123/i);
    assert.match(error.message, /committed.*cost.*(?:invalid|impossible|unknown)/i);
    assert.match(error.message, /do not resubmit/i);
    return true;
  };
}

// Batch5 canonical outer framing, including parent-audited 2c00/2b00 suffixes,
// runs through call -> observation -> durable submission -> reconciliation.
test('batch5 malformed groups cannot become exact CLI-fallback receipts', async t => {
  for (const hex of ['2c00', '2b00', '2c', '2b', '2b34', '2b2c', '1314', '2a7f', '2880', '00']) {
    for (const layer of ['Tx', 'Fee']) for (const order of ['before', 'after']) await t.test(`${layer} ${hex} extension ${order}`, async () => {
      await rm(join(local, 'transactions'), { recursive: true, force: true });
      state.broadcasts = []; state.reads = [];
      const extension = testDelimited(layer === 'Tx' ? 6 : 3, 'future non-group field');
      const tail = Buffer.from(hex, 'hex');
      const extra = Buffer.concat(order === 'before' ? [extension, tail] : [tail, extension]);
      const fee = Buffer.concat([Buffer.from([8, 2]), testDelimited(2, '100000ugnot')]);
      const tx = layer === 'Tx' ? signedCostTransaction('100000', extra)
        : Buffer.concat([testDelimited(1, 'synthetic message'), testDelimited(2, Buffer.concat([fee, extra])), testDelimited(3, 'synthetic signature')]);
      const txHash = await prepareCommittedCost(tx, [], '100000');
      await assert.rejects(() => call('alice', request.realm, request.method, request.args), impossibleTotalPending(txHash));
      assert.equal((await savedSubmission()).submission.hash, txHash);
      assert.equal((await savedSubmission()).submission.fee, '100000');
      await assert.rejects(() => reconcileReceipts(), impossibleTotalPending(txHash));
      assert.equal(state.broadcasts.length, 1, 'reconciliation never signs or broadcasts');
      await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
    });
  }
});

test('receipt-cost-02 decoded overflow and negative totals stay pending with and without a canonical recorded fee', async t => {
  const cases = [
    ['storage amount above int64', signedCostTransaction('100000'), [{ '@type': '/tm.StorageDepositEvent', bytes_delta: '1', fee_delta: '9223372036854775808ugnot', pkg_path: 'gno.land/r/synthetic' }]],
    ['combined total above int64', signedCostTransaction('9223372036854775807'), [{ '@type': '/tm.StorageDepositEvent', bytes_delta: '1', fee_delta: '1ugnot', pkg_path: 'gno.land/r/synthetic' }]],
    ['refund larger than gas fee', signedCostTransaction('100000'), [{ '@type': '/tm.StorageUnlockEvent', bytes_delta: '-1', fee_refund: '100001ugnot', pkg_path: 'gno.land/r/synthetic' }]],
  ] as const;
  for (const [name, transaction, events] of cases) await t.test(name, async t => {
    for (const recordedFee of [null, '100000']) await t.test(`recorded=${recordedFee ?? 'missing'}`, async () => {
      const txHash = await prepareCommittedCost(transaction, events, recordedFee);
      await assert.rejects(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'), impossibleTotalPending(txHash));
      assert.equal((await savedSubmission()).submission.fee, recordedFee);
      await assert.rejects(() => reconcileReceipts(), impossibleTotalPending(txHash));
      await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
      assert.equal(state.broadcasts.length, 1, 'cost recovery never rebroadcasts a committed transaction');
    });
  });
});

test('receipt-cost-02 supported future fields can use a recorded fee while malformed known framing remains pending', async t => {
  const fee = '100000';
  await t.test('well-formed unsupported future Tx field', async () => {
    const transaction = signedCostTransaction(fee, testDelimited(5, 'synthetic future field'));
    const txHash = await prepareCommittedCost(transaction, [], fee);
    const receipt = await call('alice', request.realm, request.method, request.args, request.send, 'reward');
    assert.equal(receipt.hash, txHash); assert.equal(receipt.fee, fee);
    assert.equal((await savedSubmission()).submission.fee, fee);
    assert.equal(state.broadcasts.length, 1);
  });
  await t.test('malformed known framing is not a fallback case', async () => {
    const transaction = signedCostTransaction(fee, Buffer.from([0]));
    const txHash = await prepareCommittedCost(transaction, [], fee);
    await assert.rejects(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'), impossibleTotalPending(txHash));
    assert.equal((await savedSubmission()).submission.fee, fee);
    await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
  });
});

// Parent composition probe: synthetic Tx/events/RPC, real call and journal paths.
for (const order of ['none', 'first', 'last'] as const) {
  for (const family of ['valid', 'overflow', 'negative', 'malformed-known'] as const) {
    for (const recordedFee of [null, '100000']) {
      test(
        'cost-composition parent ' + family + '/' + order + ' recorded=' + (recordedFee ?? 'missing'),
        async () => {
          const future = testDelimited(5, 'synthetic future field');
          const base = signedCostTransaction(family === 'overflow' ? '9223372036854775807' : '100000');
          const transaction = Buffer.concat([
            ...(order === 'first' ? [future] : []), base,
            ...(order === 'last' ? [future] : []),
            ...(family === 'malformed-known' ? [Buffer.from([0])] : []),
          ]);
          const events = family === 'overflow'
            ? [{ '@type': '/tm.StorageDepositEvent', bytes_delta: '1', pkg_path: 'synthetic/pkg', fee_delta: '1ugnot' }]
            : family === 'negative'
              ? [{ '@type': '/tm.StorageUnlockEvent', bytes_delta: '-1', pkg_path: 'synthetic/pkg', fee_refund: '100001ugnot', refund_withheld: false }]
              : [];
          const txHash = await prepareCommittedCost(transaction, events, recordedFee);
          const accepted = family === 'valid' && (order === 'none' || recordedFee !== null);
          if (accepted) {
            const receipt = await call('alice', request.realm, request.method, request.args, request.send, 'reward');
            assert.equal(receipt.hash, txHash);
            assert.equal(receipt.fee, '100000');
            assert.deepEqual(await reconcileReceipts(), []);
            assert.equal((await readFile(join(local, 'transactions/receipts.jsonl'), 'utf8')).trim().split('\n').length, 1);
          } else {
            await assert.rejects(() => call('alice', request.realm, request.method, request.args, request.send, 'reward'), impossibleTotalPending(txHash));
            for (let retry = 0; retry < 2; retry++) await assert.rejects(() => reconcileReceipts(), impossibleTotalPending(txHash));
            await assert.rejects(readFile(join(local, 'transactions/receipts.jsonl')), { code: 'ENOENT' });
          }
          const saved = (await savedSubmission()).submission;
          assert.equal(saved.hash, txHash);
          assert.equal(saved.height, '123');
          assert.equal(saved.fee, recordedFee);
          assert.deepEqual(saved.request, request);
          assert.equal(state.broadcasts.length, 1, 'reconciliation must never rebroadcast');
        },
      );
    }
  }
}
