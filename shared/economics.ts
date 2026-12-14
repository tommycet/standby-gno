import type { Deposit, Fixture, Receipt, Snapshot } from './model.ts';
import { sameEvidence, sameFeeProof, validateDescriptors, validateRecordedStates, validateReceiptHistory, validateFeeControl, validatePrincipalClaim, validateMainExecution, validatePrincipalTransition, validateRewardAndReplay, validateSourceIdentity, validateRecordedTiming } from './flow-consistency.ts';

export type Exact = string | bigint;
export const MAX_AMOUNT = 1_000_000_000_000_000n;
const INT64_MAX = 9_223_372_036_854_775_807n;

function integer(value: unknown, label: string, maximum = INT64_MAX, positive = false): bigint {
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value))) {
    throw new Error(`${label} must be a canonical unsigned integer string or bigint.`);
  }
  const n = BigInt(value);
  if (n > INT64_MAX) throw new RangeError(`${label} exceeds signed int64.`);
  if (n < (positive ? 1n : 0n) || n > maximum) throw new Error(`${label} must be ${positive ? 'positive' : 'nonnegative'} and <= ${maximum}.`);
  return n;
}

export interface FlowEvidence {
  environment: string;
  main: Fixture;
  proof: Fixture;
  beforeExchange: Snapshot;
  exchanged: Snapshot;
  challenged: Snapshot;
  paid: Snapshot;
  rewarded: Snapshot;
  replay?: { ok: boolean; snapshot?: Snapshot; receipts: Receipt[] };
}

function transferTotal(receipt: Receipt, address: string, direction: 'from' | 'to'): bigint {
  return receipt.transfers.filter(t => t.denom === 'ugnot' && t[direction] === address)
    .reduce((total, t) => total + integer(t.amount, 'native transfer'), 0n);
}
function walletTotals(receipts: readonly Receipt[], address: string) {
  const fees = receipts.filter(r => r.actor === address).reduce((n, r) => n + integer(r.fee, 'native fee'), 0n);
  const incoming = receipts.reduce((n, r) => n + transferTotal(r, address, 'to'), 0n);
  const outgoing = receipts.reduce((n, r) => n + transferTotal(r, address, 'from'), 0n);
  return { fees, incoming, outgoing, delta: incoming - outgoing - fees };
}
function lifecycle(s: Snapshot) {
  const sum = (values: string[]) => values.reduce((n, v) => n + integer(v, 'obligation'), 0n);
  const deposits = s.realm.deposits.map(d => {
    const source = s.source.deposits.find(a => a.id === d.sourceId)!;
    const rights = sum(d.positions.map(p => p.amount));
    return {
      id: d.id, sourceId: d.sourceId, releaseAt: d.releaseAt, collected: d.collected,
      principalOutstanding: String(rights), principalPaid: d.paid,
      uncollectedPrincipal: d.collected ? '0' : String(rights), collectedPrincipalReserve: d.reserve,
      uncollectedReward: d.collected ? '0' : source.reward, fundedRewardCredit: d.rewardCredit,
      rewardPaid: d.rewardPaid, beneficiary: d.beneficiary, principalOwners: d.positions,
    };
  });
  const uncollectedPrincipal = sum(deposits.map(d => d.uncollectedPrincipal));
  const reserves = sum(deposits.map(d => d.collectedPrincipalReserve));
  const uncollectedReward = sum(deposits.map(d => d.uncollectedReward));
  const rewardCredit = sum(deposits.map(d => d.fundedRewardCredit));
  const actors = new Map(Object.entries(s.accounts).map(([name, address]) => [address, name]));
  for (const d of s.realm.deposits) for (const address of [d.beneficiary, ...d.positions.map(p => p.owner)]) if (!actors.has(address)) actors.set(address, `unmapped:${address}`);
  const perActor = Object.fromEntries([...actors].map(([address, name]) => {
    const rights = deposits.reduce((n, d) => n + sum(d.principalOwners.filter(p => p.owner === address).map(p => p.amount)), 0n);
    const reserve = deposits.filter(d => d.collected).reduce((n, d) => n + sum(d.principalOwners.filter(p => p.owner === address).map(p => p.amount)), 0n);
    const rewards = deposits.filter(d => d.beneficiary === address);
    return [name, { address, principalRights: String(rights), uncollectedPrincipal: String(rights - reserve),
      collectedPrincipalReserve: String(reserve), fundedRewardCredit: String(sum(rewards.map(d => d.fundedRewardCredit))),
      uncollectedReward: String(sum(rewards.map(d => d.uncollectedReward))), rewardPaid: String(sum(rewards.map(d => d.rewardPaid))) }];
  }));
  return {
    deposits, perActor, totalPrincipalOutstanding: String(uncollectedPrincipal + reserves),
    uncollectedPrincipal: String(uncollectedPrincipal), collectedPrincipalReserve: String(reserves),
    uncollectedSourceReward: String(uncollectedReward), fundedRewardCredit: String(rewardCredit),
    unusedSourceRewardPool: s.source.rewardPool,
    meaning: 'Principal rights, deposits and reserves are capital obligations, not earnings. Uncollected rewards require a principal holder to collect the whole source after release; principal is unavailable for early redemption.',
  };
}

export function buildObservedLedger(flow: FlowEvidence, terminalSnapshot?: Snapshot) {
  const snapshots = [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded];
  if (flow.replay?.snapshot) snapshots.push(flow.replay.snapshot);
  const { observed, byHash } = validateReceiptHistory(flow, snapshots);
  const receipts = [...byHash.values()].sort((a, b) => {
    const diff = integer(a.height, 'receipt height') - integer(b.height, 'receipt height');
    return diff === 0n ? a.hash.localeCompare(b.hash) : diff < 0n ? -1 : 1;
  });
  const start = snapshots[0], terminal = snapshots.at(-1)!;
  validateRecordedStates(flow);
  const obligations = snapshots.map(s => lifecycle(s)).at(-1)!;
  validateDescriptors(snapshots, [flow.main, flow.proof]);
  validateFeeControl(flow, snapshots, byHash);
  validatePrincipalClaim(flow);
  validateMainExecution(flow);
  validatePrincipalTransition(flow);
  validateRewardAndReplay(flow);
  validateSourceIdentity(flow);
  validateRecordedTiming(flow);
  const actorAddresses = Object.values(start.accounts);
  if (new Set(actorAddresses).size !== actorAddresses.length || actorAddresses.some(a => !a)) throw new Error('Distinct named actor addresses are required.');
  for (const s of snapshots) {
    for (const address of actorAddresses) integer(s.bankBalances[address], `bank balance ${address}`);
  }
  if (terminalSnapshot) {
    validateRecordedStates(terminalSnapshot);
    if (['chainId', 'environment', 'realmPath', 'sourcePath', 'rpcUrl', 'signerMode'].some(key => terminalSnapshot.network[key as keyof Snapshot['network']] !== terminal.network[key as keyof Snapshot['network']]) ||
        integer(terminalSnapshot.network.height, 'terminal snapshot height') < integer(terminal.network.height, 'archived terminal height') ||
        ['realm', 'source', 'accounts', 'bankBalances', 'receipts'].some(key => !sameEvidence({ [key]: terminalSnapshot[key as keyof Snapshot] }, { [key]: terminal[key as keyof Snapshot] })) ||
        !sameFeeProof(terminalSnapshot.feeProof, terminal.feeProof)) {
      throw new Error('Terminal snapshot does not agree with archive state, balances, receipts or network identity.');
    }
    validateRecordedStates([flow, terminalSnapshot]);
  }
  const at = (s: Snapshot) => [...new Set(s.receipts.map(r => r.hash))].map(hash => byHash.get(hash)!);
  const terminalHashes = new Set(terminal.receipts.map(r => r.hash));
  if (receipts.some(r => !terminalHashes.has(r.hash))) throw new Error('Terminal snapshot is missing a recorded receipt.');
  const names = new Map(Object.entries(start.accounts).map(([name, address]) => [address, name]));
  for (const r of receipts) if (!names.has(r.actor)) names.set(r.actor, `unmapped:${r.actor}`);
  const startHashes = new Set(start.receipts.map(r => r.hash));
  const windowReceipts = at(terminal).filter(r => !startHashes.has(r.hash));
  const actors = Object.fromEntries([...names].map(([address, name]) => {
    const full = walletTotals(receipts, address), window = walletTotals(windowReceipts, address);
    const opening = start.bankBalances[address], closing = terminal.bankBalances[address];
    const delta = opening === undefined || closing === undefined ? null : String(BigInt(closing) - BigInt(opening));
    return [name, {
      address,
      receiptCount: receipts.filter(r => r.actor === address).length,
      successful: receipts.filter(r => r.actor === address && r.ok).length,
      failed: receipts.filter(r => r.actor === address && !r.ok).length,
      nativeFees: String(full.fees), nativeIncoming: String(full.incoming), nativeOutgoing: String(full.outgoing),
      recordedNetWalletDelta: String(full.delta),
      observedWindow: { opening: opening ?? null, closing: closing ?? null, delta,
        expectedFromNewReceipts: String(window.delta), reconciled: delta === null ? null : delta === String(window.delta) },
    }];
  }));
  const checkpoints = snapshots.slice(1).map((s, i) => {
    const previous = snapshots[i];
    const seen = new Set(previous.receipts.map(r => r.hash));
    const added = at(s).filter(r => !seen.has(r.hash));
    const deltas = Object.entries(start.accounts).map(([name, address]) => {
      const observedDelta = BigInt(s.bankBalances[address]) - BigInt(previous.bankBalances[address]);
      const expected = walletTotals(added, address).delta;
      return { name, observedDelta: String(observedDelta), expectedDelta: String(expected), reconciled: observedDelta === expected };
    });
    return { fromHeight: previous.network.height, toHeight: s.network.height,
      addedReceipts: added.length, deltas, reconciled: deltas.every(d => d.reconciled) };
  });
  if (checkpoints.some(c => !c.reconciled) || Object.values(actors).some(a => a.observedWindow.reconciled === false)) throw new Error('Wallet balance reconciliation failed; recorded transfers and fees do not explain snapshots.');
  const rows = receipts.map(r => ({
    hash: r.hash, height: r.height, operation: r.operation, actor: r.actor, actorName: names.get(r.actor)!,
    ok: r.ok, error: r.error ?? null, fee: String(integer(r.fee, 'native fee')),
    request: r.request,
    requestedAttachedPayment: String(integer(r.request.send, 'requested attached payment')),
    nativeTransfers: r.transfers.filter(t => t.denom === 'ugnot'),
    otherTransfers: r.transfers.filter(t => t.denom !== 'ugnot'),
    actorNativeIncoming: String(transferTotal(r, r.actor, 'to')),
    actorNativeOutgoing: String(transferTotal(r, r.actor, 'from')),
    actorNetWalletDelta: String(walletTotals([r], r.actor).delta),
  }));
  return {
    denomination: 'ugnot', displayDenom: terminal.network.displayDenom ?? 'GNOT',
    chainId: terminal.network.chainId,
    startHeight: start.network.height, terminalHeight: terminal.network.height,
    terminalSnapshotCheck: { provided: !!terminalSnapshot, height: terminalSnapshot?.network.height ?? null,
      balancesMatch: terminalSnapshot ? true : null, stateMatch: terminalSnapshot ? true : null },
    duplicateOccurrences: observed.length - receipts.length,
    receipts: rows, actors, checkpoints,
    obligations,
    totalNativeFees: String(receipts.reduce((n, r) => n + integer(r.fee, 'native fee'), 0n)),
    coverage: {
      scope: 'All unique receipts recorded anywhere in this flow. Initial snapshot is after setup; full recorded net deltas are receipt-derived, not observed opening-to-closing balances.',
      attachedPayments: 'request.send is informational only; actual transfers are counted once. Failed calls do not imply attached cash moved.',
      unknownCosts: ['account creation', 'deployment', 'external wallet funding', 'unrecorded sponsor costs'],
      allCostProfit: null,
    },
  };
}
function add(a: bigint, b: bigint): bigint {
  if (a + b > INT64_MAX) throw new RangeError('Combined cash or principal exceeds signed int64.');
  return a + b;
}
export interface QuoteTerms {
  laterId: string; firstId: string; secondId: string;
  mara?: string; alice?: string; bob?: string;
  firstAmount: Exact; secondAmount: Exact;
  firstCompensation: Exact; secondCompensation: Exact; fee: Exact;
  expiresAt: Exact;
}
export interface CostBudget {
  amount: Exact;
  basis: string;
  label: string;
}
export interface QuoteInput {
  now: Exact;
  terms: QuoteTerms;
  deposits: readonly Deposit[];
  minimumCompensation?: { alice?: Exact; bob?: Exact };
  payerLiquidFunds?: Exact;
  chainCostBudget?: CostBudget;
}
export interface QuoteResult {
  status: 'MATCH' | 'NO_MATCH';
  meaning: string;
  reasons: { code: string; message: string }[];
  funding?: { attachedPayment: string; applicationFee: string; chainCostBudget: string;
    costBasis: string; costLabel: string; requiredSeparateCash: string; remainingSeparateCash: string };
  principal?: { accelerated: string; laterRetained: string };
}

export function evaluateQuote(input: QuoteInput): QuoteResult {
  const meaning = 'Constraints for supplied hypothetical terms only; independent consent and a submitted transaction are not established.';
  const noMatch = (code: string, message: string): QuoteResult => ({ status: 'NO_MATCH', meaning, reasons: [{ code, message }] });
  try {
    const { terms: t } = input;
    const owners = [t.mara, t.alice, t.bob];
    const ids = [t.laterId, t.firstId, t.secondId];
    if (owners.some(o => typeof o !== 'string' || !o.trim()) || ids.some(id => !id || !input.deposits.some(d => d.id === id))) {
      return noMatch('MISSING_COUNTERPARTY', 'Supply all three owners and their identified principal deposits. No offers are inferred.');
    }
    if (new Set(owners).size !== 3 || new Set(ids).size !== 3) {
      return noMatch('OVERLAPPING_COUNTERPARTIES', 'Supply three distinct owners and three distinct deposits.');
    }
    if (ids.some(id => input.deposits.filter(d => d.id === id).length !== 1)) return noMatch('MISSING_COUNTERPARTY', 'Supply each identified deposit exactly once; duplicate deposit records are ambiguous.');
    const [l, f, s] = ids.map(id => input.deposits.find(d => d.id === id)!);
    const now = integer(input.now, 'now'), expires = integer(t.expiresAt, 'expiresAt');
    const late = integer(l.releaseAt, 'later release'), early = integer(f.releaseAt, 'first release');
    if (expires <= now) return noMatch('EXPIRED_CONSENT', 'Supply a consent expiry strictly after the evaluation time; obtain fresh consent separately.');
    if (early !== integer(s.releaseAt, 'second release')) return noMatch('MISMATCHED_DATES', 'Supply holders with matching early release dates for this planner.');
    if (!(now < expires && expires < early && early < late)) return noMatch('INVALID_DATES', 'Require evaluation time < consent expiry < matching early release < later release.');
    const first = integer(t.firstAmount, 'firstAmount', MAX_AMOUNT, true), second = integer(t.secondAmount, 'secondAmount', MAX_AMOUNT, true);
    const c1 = integer(t.firstCompensation, 'firstCompensation', MAX_AMOUNT, true), c2 = integer(t.secondCompensation, 'secondCompensation', MAX_AMOUNT, true);
    const fee = integer(t.fee, 'fee', MAX_AMOUNT, true);
    const total = add(first, second), payment = add(add(c1, c2), fee);
    integer(payment, 'attached payment', MAX_AMOUNT, true);
    for (const [d, owner, needed] of [[l, t.mara, total], [f, t.alice, first], [s, t.bob, second]] as const) {
      const principal = integer(d.principal, `${d.id} principal`, MAX_AMOUNT, true);
      const amounts = d.positions.map(p => integer(p.amount, `${d.id} position`, MAX_AMOUNT));
      const positions = d.positions.filter((_, i) => amounts[i] > 0n);
      if (d.collected || integer(d.paid, `${d.id} paid`) !== 0n || amounts.reduce((a, b) => a + b, 0n) !== principal || positions.length !== 1 || positions[0].owner !== owner || integer(positions[0].amount, 'available principal') < needed) {
        return noMatch('INSUFFICIENT_RIGHTS', `Deposit ${d.id} needs one original owner with at least ${needed} uncollected principal; supply different rights.`);
      }
    }
    if (input.minimumCompensation?.alice === undefined || input.minimumCompensation.bob === undefined) {
      return noMatch('MISSING_WILLINGNESS', 'Supply each holder\'s minimum compensation explicitly; recorded team terms do not establish market willingness.');
    }
    if (c1 < integer(input.minimumCompensation.alice, 'Alice willingness') || c2 < integer(input.minimumCompensation.bob, 'Bob willingness')) {
      return noMatch('COMPENSATION_TOO_LOW', 'Increase compensation to each supplied minimum or seek different explicitly supplied holders.');
    }
    if (!input.chainCostBudget || !input.chainCostBudget.label.trim() || !input.chainCostBudget.basis.trim()) {
      return noMatch('MISSING_COST_ASSUMPTION', 'Supply an explicit chain-cost budget with its measured or hypothetical basis and scope label.');
    }
    const budget = integer(input.chainCostBudget.amount, 'chain-cost budget');
    const cash = add(payment, budget);
    if (input.payerLiquidFunds === undefined || integer(input.payerLiquidFunds, 'separate liquid cash') < cash) {
      return noMatch('INSUFFICIENT_SEPARATE_CASH', `Supply at least ${cash} ugnot separate liquid cash for compensation, exact fee and provided chain-cost budget. Locked principal cannot fund this payment.`);
    }
    return {
      status: 'MATCH',
      meaning,
      reasons: [],
      funding: { attachedPayment: String(payment), applicationFee: String(fee), chainCostBudget: String(budget),
        costBasis: input.chainCostBudget.basis, costLabel: input.chainCostBudget.label,
        requiredSeparateCash: String(cash), remainingSeparateCash: String(BigInt(input.payerLiquidFunds) - cash) },
      principal: { accelerated: String(total), laterRetained: String(BigInt(l.principal) - total) },
    };
  } catch (error) {
    return noMatch(error instanceof RangeError ? 'OVERFLOW' : 'INVALID_AMOUNT', error instanceof Error ? error.message : String(error));
  }
}

export function analyzeEconomics(flow: FlowEvidence, terminalSnapshot?: Snapshot) {
  const ledger = buildObservedLedger(flow, terminalSnapshot);
  const before = flow.beforeExchange;
  const batch = before.realm.batches.find(b => b.id === flow.main.batchId);
  if (!batch) throw new Error('Missing main batch terms in archive.');
  const later = before.realm.deposits.find(d => d.id === batch.laterId);
  const early = before.realm.deposits.find(d => d.id === batch.firstId);
  if (!later || !early) throw new Error('Missing main source dates in archive.');
  const gap = integer(later.releaseAt, 'recorded later release') - integer(early.releaseAt, 'recorded early release');
  if (gap <= 0n) throw new Error('Recorded release gap is not positive.');
  const millis = Date.parse(before.network.blockTime);
  if (!Number.isFinite(millis)) throw new Error('Invalid archived block time.');
  const now = String(BigInt(millis) / 1000n);
  const maraCosts = ledger.actors.mara.nativeFees;
  const costAssumption = {
    amount: maraCosts, basis: 'measured-at-recorded-costs-only',
    label: 'Frozen total Mara native fees across the entire two-fixture recorded workload, including setup and refusal. Illustrative budget, not a forecast for a new batch.',
  };
  const recordedTermsQuote = evaluateQuote({ now, terms: batch, deposits: before.realm.deposits,
    payerLiquidFunds: before.bankBalances[batch.mara], chainCostBudget: costAssumption });
  const cases = [];
  for (const multiplier of [1n, 1000n]) {
    for (const [duration, seconds] of [['recorded-gap', gap], ['hypothetical-30-days', 30n * 86400n], ['hypothetical-90-days', 90n * 86400n]] as const) {
      for (const compensationBudget of ['recorded-rates-funded-separately', 'recorded-rates-original-wallet', 'half-required-compensation'] as const) {
        const terms = { ...batch };
        const deposits = structuredClone(before.realm.deposits);
        for (const d of deposits) {
          d.principal = String(integer(d.principal, 'principal') * multiplier);
          for (const p of d.positions) p.amount = String(integer(p.amount, 'principal position') * multiplier);
          if (d.id === batch.laterId) d.releaseAt = String(integer(early.releaseAt, 'early release') + seconds);
        }
        terms.firstAmount = String(integer(batch.firstAmount, 'first amount') * multiplier);
        terms.secondAmount = String(integer(batch.secondAmount, 'second amount') * multiplier);
        const minAlice = integer(batch.firstCompensation, 'first compensation') * multiplier;
        const minBob = integer(batch.secondCompensation, 'second compensation') * multiplier;
        terms.firstCompensation = String(compensationBudget === 'half-required-compensation' ? minAlice / 2n : minAlice);
        terms.secondCompensation = String(compensationBudget === 'half-required-compensation' ? minBob / 2n : minBob);
        terms.fee = String(integer(batch.fee, 'application fee') * multiplier);
        const payment = BigInt(terms.firstCompensation) + BigInt(terms.secondCompensation) + BigInt(terms.fee);
        const required = payment + BigInt(maraCosts);
        const liquid = compensationBudget === 'recorded-rates-original-wallet' ? before.bankBalances[batch.mara] : String(required);
        const quote = evaluateQuote({ now, terms, deposits, payerLiquidFunds: liquid,
          minimumCompensation: { alice: String(minAlice), bob: String(minBob) }, chainCostBudget: costAssumption });
        cases.push({
          principalMultiplier: String(multiplier), duration, gapSeconds: String(seconds),
          earlyReleaseAt: early.releaseAt, laterReleaseAt: String(BigInt(early.releaseAt) + seconds),
          compensationBudget,
          willingnessBasis: 'Hypothetical minima set equal to scaled team-recorded compensation; no independent willingness observed.',
          evaluationTime: now,
          acceleratedPrincipal: String(BigInt(terms.firstAmount) + BigInt(terms.secondAmount)),
          compensation: { alice: terms.firstCompensation, bob: terms.secondCompensation }, applicationFee: terms.fee,
          upfrontSeparateCashRequired: String(required), separateCashAssumption: liquid,
          aliceCompensationLessFrozenFees: String(BigInt(terms.firstCompensation) - BigInt(ledger.actors.alice.nativeFees)),
          bobCompensationLessFrozenFees: String(BigInt(terms.secondCompensation) - BigInt(ledger.actors.bob.nativeFees)),
          operatorApplicationFeeLessFrozenFees: String(BigInt(terms.fee) - BigInt(ledger.actors.operator.nativeFees)),
          quote,
        });
      }
    }
  }
  const recipient = before.realm.feeRecipient;
  const feeRecipientCosts = ledger.receipts.filter(r => r.actor === recipient).reduce((n, r) => n + BigInt(r.fee), 0n);
  const applicationIncome = ledger.receipts.filter(r => r.ok && r.request.method === 'Execute')
    .flatMap(r => r.nativeTransfers).filter(t => t.to === recipient).reduce((n, t) => n + BigInt(t.amount), 0n);
  const fee = integer(batch.fee, 'recorded application fee', MAX_AMOUNT, true);
  return {
    schemaVersion: 1,
    ledger, recordedTermsQuote,
    sensitivity: {
      recordedGapSeconds: String(gap), recordedGapMinutes: { numerator: String(gap), denominator: '60' },
      scope: 'Retrospective arithmetic at archived time; 1000x amounts, compensation rates, funded cash and 30/90-day gaps are explicit hypotheses. No market offers, mainnet prices, annualized returns or scaling cost forecast.',
      costAssumption,
      frozenCostsByActor: Object.fromEntries(Object.entries(ledger.actors).map(([name, actor]) => [name, actor.nativeFees])),
      residualMeaning: 'Compensation/application income minus each actor\'s entire recorded native fee workload, excluding principal, retained source rewards and unknown costs. This is not all-cost profit.',
      breakEven: {
        recordedApplicationFeeIncome: String(applicationIncome), feeRecipientNativeFees: String(feeRecipientCosts),
        nativeFeeOnlyShortfall: String(feeRecipientCosts - applicationIncome),
        batchesToCoverFrozenOperatorFeesAtOriginalFee: String((feeRecipientCosts + fee - 1n) / fee),
        originalApplicationFee: String(fee), allRecordedNativeFeeOverhead: ledger.totalNativeFees,
        meaning: 'Fee-only arithmetic at frozen recorded costs: batch count assumes the original fee, every fee collected and zero further costs. It excludes reward sponsorship, account/deployment costs and future execution fees; it is not a viability or scale claim.',
      },
      cases,
    },
  };
}
