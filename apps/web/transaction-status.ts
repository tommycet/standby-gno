import { isCanonicalTransactionHash, isCanonicalTransactionHeight } from '../../shared/model.ts';
import type { ActionResult, Batch, RecoveryStatus, Snapshot, WriterHoldStatus } from '../../shared/model.ts';

export type ActionNotice = {
  kind: 'unknown' | 'recovery' | 'refused' | 'failed';
  message: string;
  recovery?: RecoveryStatus;
};
export const UNKNOWN_OUTCOME_KEY = 'standby.transaction-outcome-unknown.v1';
export const UNKNOWN_ACTION_NOTICE: ActionNotice = { kind: 'unknown', message: 'Outcome unknown. Do not resubmit. Review the original transaction.' };

export function initialUnknownNotice(value: string | null): ActionNotice | null {
  if (value === '1' || value === 'unknown') return { ...UNKNOWN_ACTION_NOTICE };
  if (value === 'recovery') return { kind: 'recovery', message: 'Transaction recovery required. Do not resubmit. Review the original transaction.' };
  return null;
}

export function classifyActionResult(result: ActionResult, allowEmptySetup = false): ActionNotice | null {
  if (result.snapshot?.writerHold?.required) return writerHoldNotice(result.snapshot.writerHold);
  if (result.recovery?.required) return { kind: 'recovery', message: 'Transaction recovery required. Do not resubmit. Review the original transaction.', recovery: safeRecovery(result.recovery) };
  const lastReceipt = result.receipts.at(-1);
  if (result.ok) {
    if (lastReceipt?.ok === true && isCanonicalTransactionHash(lastReceipt.hash) && isCanonicalTransactionHeight(lastReceipt.height)) return null;
    if (allowEmptySetup && result.receipts.length === 0 && result.snapshot?.fixtures) return null;
    return { ...UNKNOWN_ACTION_NOTICE, message: 'The adapter reported completion without a committed receipt. Do not resubmit. Refresh and reconcile the original action.' };
  }
  const hasCommittedReceipt = result.receipts.some(receipt => receipt?.ok);
  if (lastReceipt?.ok === false && !hasCommittedReceipt) {
    if (isCanonicalTransactionHash(lastReceipt.hash) && isCanonicalTransactionHeight(lastReceipt.height)) {
      return { kind: 'refused', message: 'The transaction was confirmed refused. Review its receipt and refresh chain state before another action.' };
    }
    return { kind: 'unknown', message: 'The adapter reported a refusal without a canonical transaction identity. Do not resubmit. Refresh and reconcile the original action.' };
  }
  if (hasCommittedReceipt) return { kind: 'unknown', message: 'The action ended after a committed transaction. Do not resubmit. Review the original receipts and reconcile state.' };
  return { kind: 'failed', message: 'The action did not complete. Review the available receipts and refresh chain state before another action.' };
}

export function noticeAfterRefresh(notice: ActionNotice | null, silent: boolean, writerHold?: WriterHoldStatus): ActionNotice | null {
  if (writerHold?.required) {
    const held = writerHoldNotice(writerHold);
    return notice?.kind === 'unknown' ? { ...notice, recovery: held.recovery } : held;
  }
  if (notice?.kind === 'unknown') return notice.recovery ? { kind: 'unknown', message: notice.message } : notice;
  return silent ? notice : null;
}

export function writerHoldNotice(hold: WriterHoldStatus): ActionNotice {
  const recovery: RecoveryStatus = {
    required: true, reason: 'The adapter has an unresolved writer hold.',
    ...(safeHash(hold.transactionHash) ? { transactionHash: safeHash(hold.transactionHash)! } : {}),
    ...(safeHeight(hold.transactionHeight) ? { transactionHeight: safeHeight(hold.transactionHeight)! } : {}),
  };
  return { kind: 'recovery', message: 'Transaction recovery required. Do not resubmit. Review the original transaction.', recovery };
}

function safeHash(value: unknown): string | undefined {
  return isCanonicalTransactionHash(value) ? value : undefined;
}

function safeHeight(value: unknown): string | undefined {
  return isCanonicalTransactionHeight(value) ? value : undefined;
}

function safeRecovery(value: RecoveryStatus): RecoveryStatus {
  return { required: true, reason: 'The adapter has an unresolved writer hold.',
    ...(safeHash(value.transactionHash) ? { transactionHash: safeHash(value.transactionHash)! } : {}),
    ...(safeHeight(value.transactionHeight) ? { transactionHeight: safeHeight(value.transactionHeight)! } : {}) };
}

export type MainClaimStatus = 'not-settled' | 'unpaid' | 'paid' | 'unresolved';
const integer = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error('Invalid unsigned amount or height');
  return BigInt(value);
};

export function mainClaimStatus(snapshot: Snapshot, batch: Batch | undefined): MainClaimStatus {
  try {
    const fixture = snapshot.fixtures?.main;
    if (!fixture || !batch) return 'not-settled';
    if (batch.id !== fixture.batchId || batch.firstId !== fixture.firstId || batch.secondId !== fixture.secondId || batch.laterId !== fixture.laterId ||
        batch.mara !== snapshot.accounts.mara || batch.alice !== snapshot.accounts.alice || batch.bob !== snapshot.accounts.bob ||
        new Set([fixture.firstId, fixture.secondId, fixture.laterId]).size !== 3) return 'unresolved';
    if (!batch.settled) return 'not-settled';
    const ids = [fixture.firstId, fixture.secondId];
    const deposits = ids.map(id => snapshot.realm.deposits.filter(deposit => deposit.id === id));
    const sources = ids.map(id => snapshot.source.deposits.filter(deposit => deposit.id === id));
    if (deposits.some(matches => matches.length !== 1) || sources.some(matches => matches.length !== 1)) return 'unresolved';
    const [first, second] = deposits.map(matches => matches[0]);
    const sourceRecords = sources.map(matches => matches[0]);
    if (snapshot.source.sourcePath !== snapshot.network.sourcePath) return 'unresolved';
    const depositor = sourceRecords[0].depositor;
    if (!depositor || !snapshot.exchangePackageAddress || depositor !== snapshot.exchangePackageAddress || sourceRecords.some(source => source.depositor !== depositor)) return 'unresolved';
    const amounts = [integer(batch.firstAmount), integer(batch.secondAmount)];
    if (amounts.some(amount => amount <= 0n)) return 'unresolved';
    if ([first, second].some((deposit, i) => deposit.sourceId !== ids[i] || integer(deposit.principal) !== integer(sourceRecords[i].principal) || deposit.collected !== sourceRecords[i].collected)) return 'unresolved';
    const successes = snapshot.receipts.filter(receipt => receipt?.ok === true && receipt.operation === 'claim' && receipt.actor === snapshot.accounts.mara &&
      receipt.request?.realm === snapshot.network.realmPath && receipt.request?.method === 'ClaimPrincipal' && receipt.request?.send === '0' &&
      Array.isArray(receipt.request?.args) && receipt.request.args.length === 1 && receipt.request.args[0] === ids[0] + ',' + ids[1]);
    if (!successes.length) {
      if ([first, second].some((deposit, i) => deposit.collected || sources[i][0].collected || integer(deposit.paid) > 0n)) return 'unresolved';
      return [first, second].every((deposit, i) => {
        const owned = deposit.positions.filter(position => position.owner === snapshot.accounts.mara);
        return owned.length === 1 && integer(owned[0].amount) === amounts[i];
      }) ? 'unpaid' : 'unresolved';
    }
    if (successes.length !== 1) return 'unresolved';
    const receipt = successes[0];
    if (!isCanonicalTransactionHash(receipt.hash) || !isCanonicalTransactionHeight(receipt.height) || integer(receipt.height) > integer(snapshot.network.height)) return 'unresolved';
    const transfers = receipt.transfers.filter(transfer => transfer.to === snapshot.accounts.mara);
    if (transfers.length !== 2 || transfers.some((transfer, i) => transfer.denom !== 'ugnot' || transfer.from !== depositor || integer(transfer.amount) !== amounts[i])) return 'unresolved';
    return [first, second].every((deposit, i) => deposit.collected && sourceRecords[i].collected && integer(deposit.paid) === amounts[i] &&
      deposit.positions.every(position => position.owner !== snapshot.accounts.mara || integer(position.amount) === 0n)) ? 'paid' : 'unresolved';
  } catch { return 'unresolved'; }
}

