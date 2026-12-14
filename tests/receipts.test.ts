import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { observeCommitted, recordedReceiptHashes, type Submission } from '../server/receipts.ts';
import { committedTransactionCostResult } from '../server/native-cost.ts';
// Synthetic Tx/Fee framing with opaque message/signature, never signed chain evidence.
function fixtureField(field: number, input: string | Buffer) {
  const value = Buffer.from(input);
  assert(field > 0 && field < 16 && value.length < 128);
  return Buffer.concat([Buffer.from([field * 8 + 2, value.length]), value]);
}
const bytes = Buffer.concat([
  fixtureField(1, 'synthetic receipt message'),
  fixtureField(2, Buffer.concat([Buffer.from([8, 2]), fixtureField(2, '100000ugnot')])),
  fixtureField(3, 'synthetic receipt signature'),
  fixtureField(5, 'synthetic future field'),
]).toString('base64');
const hash = createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('base64');
const submission: Submission = { hash, height: '123', actor: 'alice', operation: 'reward', fee: '259801', request: { realm: 'test/realm', method: 'ClaimReward', args: ['deposit-2'], send: '0' }, cliOk: true };
const block = { block: { header: { height: '123', time: '2026-12-07T19:32:00Z' }, data: { txs: [Buffer.from('unrelated').toString('base64'), bytes] } } };
const result = { height: '123', results: { deliver_tx: [{ ResponseBase: { Error: null, Events: [] } }, { ResponseBase: { Error: null, Events: [{ '@type': '/bank.TransferEvent', from: 'realm', to: 'alice', coins: '2000ugnot' }] } }] } };

test('committed receipt lookup survives a transient RPC failure without resubmitting', async () => {
  let reads = 0;
  const observed = await observeCommitted(submission, async path => { reads++; if (reads === 1) throw new Error('Internal error'); return path.startsWith('/block?') ? block : result; }, async () => {}, 3);
  assert.equal(observed.receipt.ok, true);
  assert.equal(observed.receipt.fee, '259801');
  assert.deepEqual(observed.receipt.transfers, [{ from: 'realm', to: 'alice', amount: '2000', denom: 'ugnot' }]);
  assert(reads >= 4);
});

test('unavailable committed evidence retains hash and forbids blind payment retry', async () => {
  await assert.rejects(() => observeCommitted(submission, async () => { throw new Error('Internal error'); }, async () => {}, 2), error => error instanceof Error && error.message.includes(hash) && error.message.includes('do not resubmit'));
});

test('receipt selection matches the signed hash rather than the first transaction in a block', async () => {
  const observed = await observeCommitted(submission, async path => path.startsWith('/block?') ? block : result, async () => {}, 1);
  assert.equal(observed.receipt.transfers[0].amount, '2000');
});

test('a matched committed success remains successful after a CLI response error', async () => {
  const observed = await observeCommitted({ ...submission, cliOk: false, error: 'CLI response transport failed' }, async path => path.startsWith('/block?') ? block : result, async () => {}, 1);
  assert.equal(observed.receipt.ok, true);
  assert.equal(observed.receipt.error, undefined);
  assert.equal(observed.receipt.fee, '259801');
});

test('first submitted transaction can reconcile before any receipt journal exists', async () => {
  const hashes = await recordedReceiptHashes(`/tmp/standby-absent-receipt-${process.pid}-${Date.now()}.jsonl`);
  assert.equal(hashes.size, 0);
});

test('missing or malformed persisted costs cannot become exact committed receipts', async t => {
  for (const [name, fee] of Object.entries({ absent: undefined, null: null, empty: '', number: 100000, suffix: '100000ugnot', fractional: '1.5', negative: '-1', padded: ' 100000', leadingZero: '0100000' })) {
    await t.test(name, async () => {
      await assert.rejects(() => observeCommitted({ ...submission, fee: fee as Submission['fee'] }, async path => path.startsWith('/block?') ? block : result, async () => {}, 1), error => {
        assert(error instanceof Error);
        assert.match(error.message, /committed successfully; total transaction cost unknown/);
        assert(error.message.includes(hash));
        assert.match(error.message, /height 123/);
        assert.match(error.message, /do not resubmit/);
        return true;
      });
    });
  }
});

test('committed chain rejection with unknown cost remains pending with its known outcome', async () => {
  const failed = { height: '123', results: { deliver_tx: [result.results.deliver_tx[0], { ResponseBase: { Error: { message: 'synthetic chain rejection' }, Events: [] } }] } };
  await assert.rejects(() => observeCommitted({ ...submission, fee: null, cliOk: false }, async path => path.startsWith('/block?') ? block : failed, async () => {}, 1), /committed with failure; total transaction cost unknown.*do not resubmit/);
});

test('receipt-cost-02 malformed event and transfer evidence fails closed even with complete CLI cost', async t => {
  const transfer = { '@type': '/bank.TransferEvent', from: 'realm', to: 'alice', coins: '2000ugnot' };
  const cases: Record<string, unknown> = {
    absent: undefined, object: {}, nullEntry: [null], numberEntry: [1], untyped: [{}], arrayEntry: [[]],
    emptyType: [{'@type': ''}], missingFrom: [{...transfer, from: undefined}], missingTo: [{...transfer, to: undefined}],
    nonStringFrom: [{...transfer, from: 42}], emptyTo: [{...transfer, to: ''}], extraTransfer: [{...transfer, amount: '10'}],
    missingCoins: [{...transfer, coins: undefined}], emptyCoins: [{...transfer, coins: ''}],
    paddedCoin: [{...transfer, coins: ' 2000ugnot'}], negativeCoin: [{...transfer, coins: '-1ugnot'}],
    fractionalCoin: [{...transfer, coins: '1.5ugnot'}], leadingZero: [{...transfer, coins: '02000ugnot'}],
    overflowCoin: [{...transfer, coins: '9223372036854775808ugnot'}], partialCoin: [{...transfer, coins: '2000ugnot,bad'}],
    duplicateDenom: [{...transfer, coins: '1ugnot,2ugnot'}],
    missingStorageAmount: [{'@type': '/tm.StorageDepositEvent', bytes_delta: '1', pkg_path: 'synthetic'}],
    storageAlias: [{'@type': '/other.StorageDepositEvent', fee_delta: '1ugnot'}],
    oversized: Array(10001).fill(transfer),
  };
  for (const [name, events] of Object.entries(cases)) await t.test(name, async () => {
    const changed = structuredClone(result);
    (changed.results.deliver_tx[1].ResponseBase as any).Events = events;
    if (events === undefined) delete (changed.results.deliver_tx[1].ResponseBase as any).Events;
    await assert.rejects(() => observeCommitted(submission, async path => path.startsWith('/block?') ? block : changed, async () => {}, 1), /pending.*do not resubmit/i);
  });
});

test('receipt-cost-03 requested and response heights plus complete aligned cardinality are mandatory', async t => {
  const cases: [string, (s: any, b: any, r: any) => void][] = [
    ['wrong block height', (_s,b) => {b.block.header.height='124';}],
    ['wrong results height', (_s,_b,r) => {r.height='124';}],
    ['missing block height', (_s,b) => {delete b.block.header.height;}],
    ['missing results height', (_s,_b,r) => {delete r.height;}],
    ['noncanonical request', (s) => {s.height='0123';}],
    ['negative request', (s) => {s.height='-123';}],
    ['zero request', (s) => {s.height='0';}],
    ['overflow request', (s) => {s.height='9223372036854775808';}],
    ['number block height', (_s,b) => {b.block.header.height=123;}],
    ['truncated trailing result', (_s,b) => {b.block.data.txs.push(Buffer.from('extra').toString('base64'));}],
    ['extraneous result', (_s,_b,r) => {r.results.deliver_tx.push(r.results.deliver_tx[0]);}],
    ['truncated matching result', (_s,_b,r) => {r.results.deliver_tx.pop();}],
    ['duplicate hash identity', (_s,b,r) => {b.block.data.txs.push(bytes);r.results.deliver_tx.push(r.results.deliver_tx[1]);}],
    ['malformed block bytes', (_s,b) => {b.block.data.txs[1]+='!';}],
    ['missing outcome', (_s,_b,r) => {delete r.results.deliver_tx[1].ResponseBase.Error;}],
  ];
  for (const [name, mutate] of cases) await t.test(name, async () => {
    const s=structuredClone(submission), b=structuredClone(block), r=structuredClone(result);
    mutate(s,b,r);
    await assert.rejects(() => observeCommitted(s, async path => path.startsWith('/block?') ? b : r, async () => {}, 1), /pending.*do not resubmit/i);
  });
});

test('receipt-cost-05 persisted impossible totals are rejected exactly and valid large totals preserve precision', async t => {
  for (const fee of ['9223372036854775808', '900719925474099312345']) await t.test(fee, async () => {
    await assert.rejects(() => observeCommitted({...submission, fee}, async path => path.startsWith('/block?') ? block : result, async () => {}, 1), /cost unknown.*do not resubmit/i);
  });
  for (const fee of ['9007199254740993', '9223372036854775807']) await t.test(fee, async () => {
    const observed = await observeCommitted({...submission, fee}, async path => path.startsWith('/block?') ? block : result, async () => {}, 1);
    assert.equal(observed.receipt.fee, fee);
  });
});

test('synthetic receipt fixture uses a framed future extension requiring recorded CLI cost', () => {
  assert.deepEqual(committedTransactionCostResult(Buffer.from(bytes, 'base64'), result.results.deliver_tx[1].ResponseBase.Events), { kind: 'unsupported', reason: 'Unsupported Tx field' });
});
