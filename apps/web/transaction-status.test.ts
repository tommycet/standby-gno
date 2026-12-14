import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isCanonicalTransactionHash, isCanonicalTransactionHeight } from '../../shared/model.ts';
import type { ActionResult, Batch, Receipt, Snapshot } from '../../shared/model.ts';
import { realmPackageAddress } from '../../shared/realm-address.ts';
import { classifyActionResult, initialUnknownNotice, mainClaimStatus, noticeAfterRefresh, UNKNOWN_OUTCOME_KEY, writerHoldNotice } from './transaction-status.ts';

const archive = JSON.parse(readFileSync(new URL('../../research/final-qa/flow-evidence-onyx.json', import.meta.url), 'utf8'));
const paidSnapshot = (): Snapshot => {
  const snapshot = structuredClone(archive.paid) as Snapshot;
  snapshot.exchangePackageAddress = realmPackageAddress(snapshot.network.realmPath);
  return snapshot;
};
const mainBatch = (snapshot: Snapshot): Batch => {
  const batch = snapshot.realm.batches.find(item => item.id === snapshot.fixtures?.main.batchId);
  assert.ok(batch);
  return batch;
};
const mainClaim = (snapshot: Snapshot): Receipt => {
  const receipt = snapshot.receipts.find(item => item.operation === 'claim' && item.ok);
  assert.ok(receipt);
  return receipt;
};

test('the archived main ClaimPrincipal receipt matches both fixture deposits and the exact payout', () => {
  const snapshot = paidSnapshot();
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'paid');
});

test('an unrelated claim-like transfer cannot establish main principal payment', () => {
  const snapshot = paidSnapshot();
  const original = mainClaim(snapshot);
  snapshot.receipts = snapshot.receipts.filter(receipt => receipt !== original);
  snapshot.receipts.push({ ...original, hash: 'unrelated-claim', operation: 'claim-reward', request: { ...original.request, args: ['deposit-2'] } });
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('main payment needs a canonical 32-byte transaction hash', () => {
  for (const hash of ['x', 'not-a-hash', 'A'.repeat(44), 'A'.repeat(42) + 'B=']) {
    const snapshot = paidSnapshot();
    mainClaim(snapshot).hash = hash;
    assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved', hash);
  }
});

test('main payment requires the exact signer and request identity and rejects duplicate matching receipts', () => {
  const mutations: Array<(receipt: Receipt) => void> = [
    receipt => { receipt.actor = 'unrelated-signer'; },
    receipt => { receipt.request.realm = 'gno.land/r/unrelated'; },
    receipt => { receipt.request.method = 'ClaimReward'; },
    receipt => { receipt.request.send = '1'; },
    receipt => { receipt.request.args = ['deposit-2,deposit-3,deposit-4']; },
  ];
  for (const mutate of mutations) {
    const snapshot = paidSnapshot();
    mutate(mainClaim(snapshot));
    assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
  }
  const snapshot = paidSnapshot();
  snapshot.receipts.push(structuredClone(mainClaim(snapshot)));
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('a matching request with missing, wrong, or duplicated payout transfers is unresolved', () => {
  const mutations: Array<(receipt: Receipt, snapshot: Snapshot) => void> = [
    (receipt: Receipt) => { receipt.transfers = []; },
    (receipt: Receipt, snapshot: Snapshot) => { receipt.transfers.find(transfer => transfer.to === snapshot.accounts.mara)!.amount = '39999'; },
    (receipt: Receipt, snapshot: Snapshot) => { const payout = receipt.transfers.find(transfer => transfer.to === snapshot.accounts.mara)!; receipt.transfers.push({ ...payout }); },
  ];
  for (const mutate of mutations) {
    const snapshot = paidSnapshot();
    mutate(mainClaim(snapshot), snapshot);
    assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
  }
});

test('the exact main payout must come from the source records depositor', () => {
  const snapshot = paidSnapshot();
  for (const transfer of mainClaim(snapshot).transfers.filter(item => item.to === snapshot.accounts.mara)) transfer.from = 'unrelated-sender';
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('matching but unrelated source records and payouts cannot establish payment', () => {
  const snapshot = paidSnapshot();
  for (const source of snapshot.source.deposits.filter(item => [snapshot.fixtures!.main.firstId, snapshot.fixtures!.main.secondId].includes(item.id))) source.depositor = 'unrelated-package';
  for (const transfer of mainClaim(snapshot).transfers.filter(item => item.to === snapshot.accounts.mara)) transfer.from = 'unrelated-package';
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('a source state from another configured source path cannot establish payment', () => {
  const snapshot = paidSnapshot();
  snapshot.source.sourcePath = 'gno.land/r/unrelated_source';
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('malformed request arguments fail closed without crashing status rendering', () => {
  const snapshot = paidSnapshot();
  (mainClaim(snapshot).request as unknown as { args: unknown }).args = null;
  assert.doesNotThrow(() => mainClaimStatus(snapshot, mainBatch(snapshot)));
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('source collection without Mara’s exact successful claim remains unresolved', () => {
  const snapshot = paidSnapshot();
  snapshot.receipts = snapshot.receipts.filter(receipt => receipt.operation !== 'claim');
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unresolved');
});

test('a settled but uncollected main batch with no main claim receipt is unpaid', () => {
  const snapshot = paidSnapshot();
  snapshot.receipts = snapshot.receipts.filter(receipt => receipt.operation !== 'claim');
  for (const id of [snapshot.fixtures!.main.firstId, snapshot.fixtures!.main.secondId]) {
    const deposit = snapshot.realm.deposits.find(item => item.id === id)!;
    deposit.collected = false;
    deposit.paid = '0';
    snapshot.source.deposits.find(item => item.id === id)!.collected = false;
    deposit.positions.push({ owner: snapshot.accounts.mara, amount: id === snapshot.fixtures!.main.firstId ? mainBatch(snapshot).firstAmount : mainBatch(snapshot).secondAmount });
  }
  assert.equal(mainClaimStatus(snapshot, mainBatch(snapshot)), 'unpaid');
});

test('refusal is distinct, while a multi-step failure after a success stays blocked', () => {
  const snapshot = paidSnapshot();
  const refused = snapshot.receipts.find(receipt => receipt.operation === 'fee-refusal');
  assert.ok(refused);
  assert.equal(classifyActionResult({ ok: false, receipts: [refused] } as ActionResult)?.kind, 'refused');
  assert.equal(classifyActionResult({ ok: false, receipts: [mainClaim(snapshot), refused] } as ActionResult)?.kind, 'unknown');
});

test('recovery holds survive polling and take precedence over a returned refusal', () => {
  const snapshot = paidSnapshot();
  const refused = snapshot.receipts.find(receipt => receipt.operation === 'fee-refusal')!;
  const result = { ok: false, receipts: [refused], recovery: { required: true, reason: 'Inspect original call.' } } as ActionResult;
  const hold = classifyActionResult(result);
  assert.equal(hold?.kind, 'recovery');
  assert.equal(noticeAfterRefresh(hold, true), hold);
  assert.equal(noticeAfterRefresh(writerHoldNotice({ required: true, transactionHash: 'hash-1', transactionHeight: '101' }), true)?.kind, 'recovery');
  assert.equal(noticeAfterRefresh(hold, false), null, 'a manual read can clear the banner only after the server reports no persisted hold');
  const unsafe = writerHoldNotice({ required: true, transactionHash: 'bad hash with spaces', transactionHeight: '0' });
  assert.equal(unsafe.recovery?.transactionHash, undefined);
  assert.equal(unsafe.recovery?.transactionHeight, undefined);
  const canonicalHash = 'A'.repeat(43) + '=';
  assert.equal(isCanonicalTransactionHash(canonicalHash), true);
  assert.equal(writerHoldNotice({ required: true, transactionHash: canonicalHash }).recovery?.transactionHash, canonicalHash);
  assert.equal(isCanonicalTransactionHash('A'.repeat(42) + 'B='), false);
  assert.equal(writerHoldNotice({ required: true, transactionHash: 'A'.repeat(42) + 'B=' }).recovery?.transactionHash, undefined);
});

test('unknown outcomes persist through manual and background refresh; confirmed refusal clears after manual refresh', () => {
  const unknown = { kind: 'unknown', message: 'Outcome unknown.' } as const;
  const refused = { kind: 'refused', message: 'Confirmed refusal.' } as const;
  assert.equal(noticeAfterRefresh(unknown, true), unknown);
  assert.equal(noticeAfterRefresh(unknown, false), unknown);
  const duringWriter = noticeAfterRefresh(unknown, false, { required: true });
  assert.equal(duringWriter?.kind, 'unknown');
  assert.equal(duringWriter?.recovery?.required, true);
  const afterWriter = noticeAfterRefresh(duringWriter, false);
  assert.equal(afterWriter?.kind, 'unknown');
  assert.equal(afterWriter?.recovery, undefined, 'a cleared server hold must not remain in the local browser banner');
  assert.equal(noticeAfterRefresh(refused, true), refused);
  assert.equal(noticeAfterRefresh(refused, false), null);
  assert.equal(initialUnknownNotice('1')?.kind, 'unknown');
  assert.equal(initialUnknownNotice('recovery')?.kind, 'recovery');
  assert.equal(initialUnknownNotice(null), null);
  assert.equal(UNKNOWN_OUTCOME_KEY, 'standby.transaction-outcome-unknown.v1');
});

test('a successful response without receipt evidence stays blocked except for an idempotent completed setup', () => {
  const snapshot = paidSnapshot();
  const incomplete = { ok: true, receipts: [], snapshot } as ActionResult;
  assert.equal(classifyActionResult(incomplete)?.kind, 'unknown');
  assert.equal(classifyActionResult(incomplete, true), null);
});

test('successful outcome needs a canonical final receipt even when an earlier receipt succeeded', () => {
  const receipt = structuredClone(mainClaim(paidSnapshot()));
  assert.equal(classifyActionResult({ ok: true, receipts: [receipt] } as ActionResult), null);
  for (const finalReceipt of [
    { ...receipt, hash: 'malformed-final-hash' },
    { ...receipt, height: '9223372036854775808' },
    { ...receipt, ok: false },
  ]) {
    assert.equal(classifyActionResult({ ok: true, receipts: [receipt, finalReceipt] } as ActionResult)?.kind, 'unknown');
  }
});

test('malformed successful receipt identities cannot clear the browser outcome hold', () => {
  const receipt = structuredClone(mainClaim(paidSnapshot()));
  for (const [hash, height] of [['x', '1'], [receipt.hash, '0'], [receipt.hash, '01'], [receipt.hash, '9223372036854775808'], [receipt.hash, '9'.repeat(20)]] as const) {
    assert.equal(classifyActionResult({ ok: true, receipts: [{ ...receipt, hash, height }] } as ActionResult)?.kind, 'unknown');
  }
});

test('a refusal without canonical transaction identity stays unknown after refresh', () => {
  const receipt = { ...structuredClone(mainClaim(paidSnapshot())), ok: false };
  for (const [hash, height] of [['x', receipt.height], [receipt.hash, '0'], [receipt.hash, '01'], [receipt.hash, '9223372036854775808']] as const) {
    const notice = classifyActionResult({ ok: false, receipts: [{ ...receipt, hash, height }] } as ActionResult);
    assert.equal(notice?.kind, 'unknown');
    assert.equal(noticeAfterRefresh(notice, false)?.kind, 'unknown');
  }
});

test('transaction heights use positive signed-64-bit decimal form', () => {
  assert.equal(isCanonicalTransactionHeight('1'), true);
  assert.equal(isCanonicalTransactionHeight('9223372036854775807'), true);
  assert.equal(isCanonicalTransactionHeight('0'), false);
  assert.equal(isCanonicalTransactionHeight('01'), false);
  assert.equal(isCanonicalTransactionHeight('9223372036854775808'), false);
});
