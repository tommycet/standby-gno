import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { observeCommitted, type Submission } from '../server/receipts.ts';
import { committedTransactionCostResult } from '../server/native-cost.ts';

// Batch5 groups are synthetic: pinned proto3 Tx/Fee producers use no groups.
test('batch5 protobuf groups and malformed suffixes are invalid despite future extensions', async t => {
  const malformed = {
    'end group plus zero': '2c00', 'open group plus zero': '2b00',
    'unmatched end': '2c', 'unclosed open': '2b', 'mismatched group': '2b34',
    'closed group forbidden by pinned proto3': '2b2c', 'known group': '1314',
    'truncated length': '2a7f', 'truncated varint': '2880', 'invalid wire': '2e',
    'truncated fixed64': '2900', 'truncated fixed32': '2d00',
    'field zero': '00', 'noncanonical varint': 'a80000',
  };
  for (const [name, hex] of Object.entries(malformed)) {
    for (const layer of ['Tx', 'Fee']) for (const order of ['before', 'after']) await t.test(`${layer} ${name} extension ${order}`, () => {
      const extension = delimited(layer === 'Tx' ? 6 : 3, 'future non-group field');
      const tail = Buffer.from(hex, 'hex');
      const extra = Buffer.concat(order === 'before' ? [extension, tail] : [tail, extension]);
      const fee = syntheticFee('100000ugnot');
      const tx = layer === 'Tx' ? syntheticTx(fee, extra) : syntheticTx(Buffer.concat([fee, extra]));
      assert.equal(committedTransactionCostResult(tx, []).kind, 'invalid');
    });
  }
  for (const amount of ['0', '100000', '9007199254740993', '9223372036854775807']) await t.test(`supported ${amount}`, () => {
    assert.deepEqual(committedTransactionCostResult(syntheticTx(syntheticFee(amount + 'ugnot')), []), { kind: 'available', amount });
  });
  await t.test('non-group extension stays unsupported', () => {
    assert.equal(committedTransactionCostResult(syntheticTx(syntheticFee('100000ugnot'), delimited(5, 'future')), []).kind, 'unsupported');
  });
});

// Positive evidence is read unchanged from the preserved public RPC archive.
const archive = new URL('../research/final-qa/', import.meta.url);
const flow = JSON.parse(await readFile(new URL('flow-evidence-onyx.json', archive), 'utf8'));
const receipts = flow.replay.snapshot.receipts as Submission[];
async function fixture(s: Submission) {
  const block = JSON.parse(await readFile(new URL(`public-deployment/blocks/${s.height}-block.json`, archive), 'utf8')).result;
  const results = JSON.parse(await readFile(new URL(`public-deployment/blocks/${s.height}-results.json`, archive), 'utf8')).result;
  const index = block.block.data.txs.findIndex((bytes: string) => createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('base64') === s.hash);
  assert(index >= 0, 'actual signed bytes must match the archived receipt hash');
  return { block, results, index, bytes: Buffer.from(block.block.data.txs[index], 'base64') };
}
async function observe(s: Submission, f: Awaited<ReturnType<typeof fixture>>) {
  return observeCommitted(s, async path => path.startsWith('/block?') ? f.block : f.results, async () => {}, 1);
}
const reward = receipts.find(s => s.operation === 'reward' && s.height === '1695976')!;
const replay = receipts.find(s => s.operation === 'reward' && s.height === '1696091')!;

test('authentic no-storage reward at index 2 recovers the signed fee without a CLI total', async () => {
  const f = await fixture(reward);
  assert.equal(f.index, 2);
  assert.deepEqual(f.results.results.deliver_tx[f.index].ResponseBase.Events.map((e: any) => e['@type']), ['/bank.TransferEvent']);
  const observed = await observe({ ...reward, fee: null, cliOk: false }, f);
  assert.equal(observed.receipt.fee, '100000');
  assert.equal(observed.receipt.ok, true);
  assert.equal(observed.receipt.hash, reward.hash);
  assert.equal(observed.receipt.transfers[0].amount, '2000');
});

test('authentic failed no-storage replay recovers cost from explicit native null events', async () => {
  const f = await fixture(replay);
  const base = f.results.results.deliver_tx[f.index].ResponseBase;
  assert(Object.hasOwn(base, 'Events'));
  assert.equal(base.Events, null, 'pinned amino encodes a nil event slice as explicit null');
  const observed = await observe({ ...replay, fee: null }, f);
  assert.equal(observed.receipt.fee, '100000');
  assert.equal(observed.receipt.ok, false);
  assert.match(observed.receipt.error!, /no funded reward credit/);
  assert.deepEqual(observed.receipt.transfers, []);
});

test('all archived public application costs independently recover from signed bytes and typed events', async t => {
  for (const s of receipts) await t.test(`${s.operation} ${s.height}`, async () => {
    const observed = await observe({ ...s, fee: null }, await fixture(s));
    assert.equal(observed.receipt.fee, s.fee);
  });
});

test('an independently recovered cost disproves a conflicting complete CLI total', async () => {
  await assert.rejects(() => fixture(reward).then(f => observe({ ...reward, fee: '99999' }, f)), /committed.*cost.*conflict.*do not resubmit/i);
});

// Everything below is a labelled synthetic negative/control input, never chain proof.
function variable(value: bigint): Buffer {
  const bytes = [];
  do { bytes.push(Number(value & 127n) | (value > 127n ? 128 : 0)); value >>= 7n; } while (value);
  return Buffer.from(bytes);
}
function delimited(field: number, data: Buffer | string) {
  const bytes = Buffer.from(data);
  return Buffer.concat([variable(BigInt(field * 8 + 2)), variable(BigInt(bytes.length)), bytes]);
}
function syntheticTx(fee: Buffer, suffix = Buffer.alloc(0)) {
  return Buffer.concat([delimited(1, 'opaque synthetic message'), delimited(2, fee), delimited(3, 'opaque synthetic signature'), suffix]);
}
function syntheticFee(coin: string, prefix = Buffer.from([8, 2])) { return Buffer.concat([prefix, delimited(2, coin)]); }

test('synthetic numeric-boundary validates amounts before denomination policy', async t => {
  const invalid = ['9223372036854775808other', '9223372036854775808a', '18446744073709551615other',
    '9223372036854775808ugnot', '999999999999999999999999999other',
    '-1other', '+1other', '01other', '00other', '1.5other', ' 1other', '1other ',
    '1other,2ugnot', '1', '', '1other_', '1otherugnot', '1ugnot\n', '1other\n', '1ugnot\r', '1other\r\n'];
  for (const coin of invalid) await t.test('signed fee invalid ' + JSON.stringify(coin), () => {
    assert.equal(committedTransactionCostResult(syntheticTx(syntheticFee(coin)), []).kind, 'invalid');
  });
  for (const amount of ['0', '1', '9007199254740993', '9223372036854775807']) {
    await t.test('bounded unsupported fee ' + amount, () => {
      assert.equal(committedTransactionCostResult(syntheticTx(syntheticFee(amount + 'other')), []).kind, 'unsupported');
    });
    await t.test('bounded native fee ' + amount, () => {
      assert.deepEqual(committedTransactionCostResult(syntheticTx(syntheticFee(amount + 'ugnot')), []), { kind: 'available', amount });
    });
  }
  for (const type of ['/tm.StorageDepositEvent', '/tm.StorageUnlockEvent']) {
    for (const coin of [...invalid, '1other', '9223372036854775807other']) await t.test(type + ' invalid ' + JSON.stringify(coin), () => {
      const event = type.endsWith('DepositEvent')
        ? { '@type': type, bytes_delta: '1', fee_delta: coin, pkg_path: 'synthetic/pkg' }
        : { '@type': type, bytes_delta: '-1', fee_refund: coin, pkg_path: 'synthetic/pkg', refund_withheld: true };
      assert.equal(committedTransactionCostResult(syntheticTx(syntheticFee('100000ugnot')), [event]).kind, 'invalid');
    });
  }
});
async function changed(bytes: Buffer, events: unknown, missingEvents = false) {
  const f = await fixture(reward);
  const s = { ...reward, fee: null, hash: createHash('sha256').update(bytes).digest('base64') };
  f.block.block.data.txs[f.index] = bytes.toString('base64');
  const base = f.results.results.deliver_tx[f.index].ResponseBase;
  base.Events = events;
  if (missingEvents) delete base.Events;
  return { f, s };
}
function pending(s: Submission) {
  return (error: unknown) => {
    assert(error instanceof Error);
    assert(error.message.includes(s.hash));
    assert(error.message.includes(s.height));
    assert.match(error.message, /committed.*total transaction cost unknown.*do not resubmit/i);
    return true;
  };
}

test('synthetic fee schema ambiguity, invalid varints/lengths and unsupported coins remain pending', async t => {
  const fee = syntheticFee('100000ugnot');
  const cases: Record<string, Buffer> = {
    'missing fee': delimited(1, '100000ugnot'),
    'duplicate Tx fee': syntheticTx(fee, delimited(2, fee)),
    'duplicate gas fee': syntheticTx(Buffer.concat([fee, delimited(2, '100000ugnot')])),
    'duplicate gas wanted': syntheticTx(Buffer.concat([Buffer.from([8, 2]), fee])),
    'nested Coin instead of string': syntheticTx(delimited(2, delimited(1, '100000ugnot'))),
    'wrong fee wire type': Buffer.from([16, 1]),
    'truncated Tx length': Buffer.from([18, 120, 8]),
    'overlong varint': Buffer.from([0x92, 0, 0]),
    'overflow varint': syntheticTx(syntheticFee('100000ugnot', Buffer.from([8, ...Array(9).fill(255), 2]))),
    'truncated varint': syntheticTx(Buffer.from([8, 128])),
    'unsafe length': Buffer.from([18, ...Array(9).fill(255), 1]),
    'field zero': syntheticTx(Buffer.concat([fee, Buffer.from([0, 0])])),
    'unknown Tx field': syntheticTx(fee, delimited(5, 'unknown')),
    'unknown Fee field': syntheticTx(Buffer.concat([fee, delimited(3, 'unknown')])),
    'bad denomination': syntheticTx(syntheticFee('100000other')),
    'two coins': syntheticTx(syntheticFee('100000ugnot,1other')),
    'leading zero': syntheticTx(syntheticFee('0100000ugnot')),
    'negative fee': syntheticTx(syntheticFee('-1ugnot')),
    'above int64 coin': syntheticTx(syntheticFee('9223372036854775808ugnot')),
    'invalid UTF8 coin': syntheticTx(delimited(2, Buffer.from([255]))),
    'negative zigzag gas wanted': syntheticTx(syntheticFee('100000ugnot', Buffer.from([8, 1]))),
    'oversized bytes': Buffer.alloc(1024 * 1024 + 1),
    'monetary substring in arbitrary bytes': Buffer.from('synthetic fee gasFee=100000ugnot'),
  };
  for (const [name, bytes] of Object.entries(cases)) await t.test(name, async () => {
    const { f, s } = await changed(bytes, []);
    await assert.rejects(() => observe(s, f), pending(s));
  });
});

const deposit = { '@type': '/tm.StorageDepositEvent', bytes_delta: '15', fee_delta: '1500ugnot', pkg_path: 'gno.land/r/synthetic' };
const unlock = { '@type': '/tm.StorageUnlockEvent', bytes_delta: '-10', fee_refund: '1000ugnot', pkg_path: 'gno.land/r/synthetic', refund_withheld: false };
test('native-reference synthetic unlock/deposit controls preserve precision and withheld/default refund semantics', async t => {
  const cases: [string, any[], string][] = [
    ['deposit', [deposit], '101500'],
    ['refund', [unlock], '99000'],
    ['withheld', [{ ...unlock, refund_withheld: true }], '100000'],
    ['omitted false defaults to false', [Object.fromEntries(Object.entries(unlock).filter(([k]) => k !== 'refund_withheld'))], '99000'],
    ['mixed', [deposit, unlock], '100500'],
    ['multiple exact large coins', [{ ...deposit, fee_delta: '9007199254740993ugnot' }, unlock], '9007199254839993'],
    ['zero total', [{ ...unlock, fee_refund: '100000ugnot' }], '0'],
  ];
  for (const [name, events, fee] of cases) await t.test(name, async () => {
    const f = await fixture(reward);
    f.results.results.deliver_tx[f.index].ResponseBase.Events = events;
    assert.equal((await observe({ ...reward, fee: null }, f)).receipt.fee, fee);
  });
});

test('missing, ambiguous and incomplete storage event evidence never establishes zero cost delta', async t => {
  const cases: Record<string, unknown> = {
    'missing Events': undefined,
    'event object instead of list': {},
    'null event': [null],
    'untyped event': [{ fee_delta: '1ugnot' }],
    'unknown storage type': [{ '@type': '/tm.StorageCorrectionEvent' }],
    'wrong storage namespace': [{ ...deposit, '@type': '/other.StorageDepositEvent' }],
    'missing fee': [{ ...deposit, fee_delta: undefined }],
    'bad bytes': [{ ...deposit, bytes_delta: '1.1' }],
    'wrong bytes sign': [{ ...unlock, bytes_delta: '10' }],
    'missing package': [{ ...deposit, pkg_path: undefined }],
    'wrong denomination': [{ ...deposit, fee_delta: '1other' }],
    'conflicting fee fields': [{ ...deposit, fee_refund: '1ugnot' }],
    'wrong refund bool': [{ ...unlock, refund_withheld: 'true' }],
    'null refund bool': [{ ...unlock, refund_withheld: null }],
    'missing withheld refund amount': [{ ...unlock, fee_refund: undefined, refund_withheld: true }],
    'negative net total': [{ ...unlock, fee_refund: '100001ugnot' }],
    'int64 overflow delta': [{ ...deposit, fee_delta: '9223372036854775807ugnot' }],
  };
  for (const [name, events] of Object.entries(cases)) await t.test(name, async () => {
    const f = await fixture(reward);
    const base = f.results.results.deliver_tx[f.index].ResponseBase;
    base.Events = events;
    if (events === undefined) delete base.Events;
    const s = { ...reward, fee: null };
    await assert.rejects(() => observe(s, f), pending(s));
  });
});

test('receipt-cost-05 recovered costs preserve valid large integers and reject exact impossible boundaries', async t => {
  for (const amount of ['9223372036854775808', '900719925474099312345']) await t.test(`invalid ${amount}`, async () => {
    const {f,s}=await changed(syntheticTx(syntheticFee(amount+'ugnot')), []);
    await assert.rejects(() => observe(s,f),pending(s));
  });
  for (const amount of ['9007199254740993', '9223372036854775807']) await t.test(`valid ${amount}`, async () => {
    const {f,s}=await changed(syntheticTx(syntheticFee(amount+'ugnot')), []);
    assert.equal((await observe(s,f)).receipt.fee,amount);
  });
  await t.test('exact total at native maximum', async () => {
    const {f,s}=await changed(syntheticTx(syntheticFee('9223372036854675807ugnot')), [{...deposit,fee_delta:'100000ugnot'}]);
    assert.equal((await observe(s,f)).receipt.fee,'9223372036854775807');
  });
  await t.test('total overflow cannot be rounded into range', async () => {
    const {f,s}=await changed(syntheticTx(syntheticFee('9223372036854775807ugnot')), [{...deposit,fee_delta:'1ugnot'}]);
    await assert.rejects(() => observe(s,f),pending(s));
  });
});

test('cost-composition native invalid evidence dominates bounded Tx and Fee extensions in either order', async t => {
  const extensions = [
    delimited(5, 'synthetic future field'),
    Buffer.concat([variable(5n << 3n), variable(1n)]),
    Buffer.concat([variable((5n << 3n) | 1n), Buffer.alloc(8)]),
    Buffer.concat([variable((5n << 3n) | 5n), Buffer.alloc(4)]),
  ];
  const invalid: [string, Buffer, unknown][] = [
    ['total overflow', syntheticTx(syntheticFee('9223372036854775807ugnot')), [{ ...deposit, fee_delta: '1ugnot' }]],
    ['negative total', syntheticTx(syntheticFee('100000ugnot')), [{ ...unlock, fee_refund: '100001ugnot' }]],
    ['trailing invalid tag', syntheticTx(syntheticFee('100000ugnot'), Buffer.from([0])), []],
    ['duplicate Tx fee', syntheticTx(syntheticFee('100000ugnot'), delimited(2, syntheticFee('100000ugnot'))), []],
    ['malformed known Fee', syntheticTx(syntheticFee('100000ugnot', Buffer.from([8, 1]))), []],
    ['invalid typed event', syntheticTx(syntheticFee('100000ugnot')), [null]],
    ['invalid storage amount', syntheticTx(syntheticFee('100000ugnot')), [{ ...deposit, fee_delta: '9223372036854775808ugnot' }]],
    ['missing Events', syntheticTx(syntheticFee('100000ugnot')), undefined],
  ];
  for (const [name, bytes, events] of invalid) {
    for (const [wire, extension] of extensions.entries()) {
      for (const order of ['first', 'last']) await t.test(name + ' wire=' + wire + ' ' + order, () => {
        const tx = Buffer.concat(order === 'first' ? [extension, bytes] : [bytes, extension]);
        assert.equal(committedTransactionCostResult(tx, events).kind, 'invalid');
      });
    }
  }
  for (const order of ['first', 'last']) {
    for (const [name, fee, events] of [
      ['valid', syntheticFee('100000ugnot'), []],
      ['negative', syntheticFee('100000ugnot'), [{ ...unlock, fee_refund: '100001ugnot' }]],
      ['overflow', syntheticFee('9223372036854775807ugnot'), [{ ...deposit, fee_delta: '1ugnot' }]],
      ['malformed known Fee', syntheticFee('100000ugnot', Buffer.from([8, 1])), []],
      ['truncated trailing Fee', Buffer.concat([syntheticFee('100000ugnot'), Buffer.from([18, 127])]), []],
    ] as [string, Buffer, unknown][]) await t.test('future Fee ' + order + ' ' + name, () => {
      const extension = delimited(3, 'future Fee');
      const bytes = syntheticTx(Buffer.concat(order === 'first' ? [extension, fee] : [fee, extension]));
      assert.equal(committedTransactionCostResult(bytes, events).kind, name === 'valid' ? 'unsupported' : 'invalid');
    });
  }
  for (const [index, extension] of extensions.entries()) await t.test('future Tx wire policy remains bounded ' + index, () => {
    assert.equal(committedTransactionCostResult(syntheticTx(syntheticFee('100000ugnot'), extension), []).kind, index === 0 ? 'unsupported' : 'invalid');
  });
});
