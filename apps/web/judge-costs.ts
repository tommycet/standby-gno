import type { AcceptedEvidence, Receipt } from './judge-evidence.ts';

const parties = ['mara', 'alice', 'bob', 'operator'] as const;
export type CostParty = typeof parties[number];
export interface CashTotals {
  nativeFees: bigint;
  nativeIncoming: bigint;
  nativeOutgoing: bigint;
  cashDelta: bigint;
}
export interface CostRow extends CashTotals {
  party: CostParty;
  address: string;
  outstandingPrincipal: bigint;
  uncollectedReward: bigint;
  fundedRewardCredit: bigint;
}

function wallet(receipts: readonly Receipt[], address: string): CashTotals {
  let nativeFees = 0n, nativeIncoming = 0n, nativeOutgoing = 0n;
  for (const receipt of receipts) {
    // A committed refusal still spends its native fee; send is not another transfer.
    if (receipt.actor === address) nativeFees += BigInt(receipt.fee);
    for (const transfer of receipt.transfers) if (transfer.denom === 'ugnot') {
      if (transfer.to === address) nativeIncoming += BigInt(transfer.amount);
      if (transfer.from === address) nativeOutgoing += BigInt(transfer.amount);
    }
  }
  return { nativeFees, nativeIncoming, nativeOutgoing, cashDelta: nativeIncoming - nativeOutgoing - nativeFees };
}

function receiptIdentity(receipt: Receipt): string {
  return JSON.stringify([receipt.height, receipt.operation, receipt.actor, receipt.ok, receipt.fee,
    receipt.request.realm, receipt.request.method, receipt.request.args, receipt.request.send,
    receipt.transfers.map(t => JSON.stringify([t.from, t.to, t.amount, t.denom])).sort(), receipt.error ?? null]);
}

/** Call only with the result of readJudgeRelease's existing SHA-256 acceptance. */
export function deriveRecordedCosts(evidence: AcceptedEvidence) {
  const flow = evidence.flow, final = flow.rewarded;
  const byHash = new Map<string, Receipt>();
  for (const snapshot of [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, final, flow.replay]) {
    for (const receipt of snapshot.receipts) {
      const previous = byHash.get(receipt.hash);
      if (previous && receiptIdentity(previous) !== receiptIdentity(receipt)) throw new Error('Conflicting recorded receipt hash');
      byHash.set(receipt.hash, receipt);
    }
  }
  const receipts = [...byHash.values()];
  // Keep the main bargain separate from the different proof batch and refusal/replay.
  const selected = [evidence.receipts.execute, evidence.receipts.principal];
  const main = { ...wallet(selected, final.accounts.mara), attachedFunding: BigInt(evidence.receipts.execute.request.send),
    receiptHashes: selected.map(receipt => receipt.hash) };
  const rows: CostRow[] = parties.map(party => {
    const address = final.accounts[party];
    let outstandingPrincipal = 0n, uncollectedReward = 0n, fundedRewardCredit = 0n;
    for (const deposit of final.realm.deposits) {
      for (const position of deposit.positions) if (position.owner === address) outstandingPrincipal += BigInt(position.amount);
      if (deposit.beneficiary !== address) continue;
      fundedRewardCredit += BigInt(deposit.rewardCredit);
      if (!deposit.collected) {
        const source = final.source.deposits.find(source => source.id === deposit.sourceId);
        if (!source) throw new Error('Missing recorded source reward');
        uncollectedReward += BigInt(source.reward);
      }
    }
    return { party, address, ...wallet(receipts, address), outstandingPrincipal, uncollectedReward, fundedRewardCredit };
  });
  return { main, rows, receiptCount: byHash.size, receiptHashes: [...byHash.keys()], allCostProfit: null };
}
