import type { Batch, Deposit, Fixture, ProofState, Receipt, Snapshot } from './model.ts';
import { realmPackageAddress } from './realm-address.ts';

const INT64_MAX = 9_223_372_036_854_775_807n;
const MAX_AMOUNT = 1_000_000_000_000_000n;
function unsigned(value: unknown, label: string, maximum = INT64_MAX, positive = false): bigint {
  requireInvariant(typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value), `${label}: canonical unsigned integer required.`);
  const n = BigInt(value);
  requireInvariant(n >= (positive ? 1n : 0n) && n <= maximum, `${label}: out of bounds (must be nonnegative).`);
  return n;
}

function requireInvariant(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function canonical(value: unknown, key = ''): string {
  if (Array.isArray(value)) {
    const items = value.map(v => canonical(v));
    if (['deposits', 'batches', 'positions', 'authorized', 'transfers', 'receipts'].includes(key)) items.sort();
    return `[${items.join(',')}]`;
  }
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k], k)}`).join(',')}}`;
  return JSON.stringify(value);
}

export const sameEvidence = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

function recordedBlockTime(value: unknown): bigint {
  requireInvariant(typeof value === 'string', 'Recorded block time must be valid.');
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  requireInvariant(parts, 'Recorded block time must be valid.');
  const second = Date.parse(parts[1] + parts[3]);
  requireInvariant(Number.isFinite(second), 'Recorded block time must be valid.');
  // Parse offsets at whole-second precision; keep every accepted fractional digit.
  return BigInt(second) * 1_000_000n + BigInt((parts[2] ?? '').padEnd(9, '0'));
}

export function sameFeeProof(a: unknown, b: unknown): boolean {
  const canonicalProof = (proof: unknown): string => {
    if (!proof || typeof proof !== 'object') return canonical(proof);
    const value = proof as Record<string, unknown>, normalized = { ...value };
    // Only these recorded network times have instant semantics. Keep all other fields.
    for (const key of ['before', 'afterRefusal', 'afterControl']) {
      const state = value[key] as (ProofState & { network?: Snapshot['network'] }) | undefined;
      if (state?.network) normalized[key] = { ...state, network: { ...state.network,
        blockTime: String(recordedBlockTime(state.network.blockTime)) } };
    }
    return canonical(normalized);
  };
  return canonicalProof(a) === canonicalProof(b);
}

function validateState(s: ProofState, authority: Snapshot): void {
  const sum = (values: string[]) => values.reduce((n, v) => n + unsigned(v, 'obligation'), 0n);
  for (const [label, value] of Object.entries({ 'source bank': s.source.bankBalance, 'source liability': s.source.liability,
    'source reward pool': s.source.rewardPool, 'wrapper bank': s.realm.bankBalance })) unsigned(value, label);
  for (const value of Object.values(s.bankBalances)) unsigned(value, 'wallet balance');
  for (const address of Object.values(authority.accounts)) unsigned(s.bankBalances[address], 'bank balance');
  requireInvariant(s.source.sourcePath === authority.network.sourcePath, 'Nested source identity changed.');
  const packageAddress = realmPackageAddress(authority.network.realmPath);
  for (const d of s.source.deposits) {
    requireInvariant(d.depositor === packageAddress, `Source depositor ${d.depositor} for ${d.id} does not match expected wrapper package address ${packageAddress}.`);
    unsigned(d.principal, 'source principal', MAX_AMOUNT, true);
    unsigned(d.reward, 'source reward', MAX_AMOUNT);
    requireInvariant(BigInt(d.reward) === BigInt(d.principal) / 20n, `Source reward must equal principal /20 (immutable source descriptor ${d.id}.reward).`);
    unsigned(d.releaseAt, 'source release', INT64_MAX, true);
    requireInvariant(typeof d.collected === 'boolean', 'Source collected must be boolean.');
  }
  const sourceIds = s.source.deposits.map(d => d.id), bindings = s.realm.deposits.map(d => d.sourceId);
  requireInvariant(new Set(s.realm.batches.map(b => b.id)).size === s.realm.batches.length, 'Unique batch identities required.');
  requireInvariant(new Set(s.realm.deposits.map(d => d.id)).size === s.realm.deposits.length, 'Unique wrapper identities required (duplicate lifecycle deposit).');
  requireInvariant(new Set(sourceIds).size === sourceIds.length, 'Unique source identities required (duplicate lifecycle deposit).');
  requireInvariant(new Set(bindings).size === bindings.length, 'Unique source bindings required (duplicate source binding).');
  requireInvariant(canonical([...bindings].sort()) === canonical([...sourceIds].sort()), 'Source binding coverage is incomplete: complete source bindings required.');
  for (const d of s.realm.deposits) {
    unsigned(d.principal, 'wrapper principal', MAX_AMOUNT, true);
    unsigned(d.releaseAt, 'wrapper release', INT64_MAX, true);
    unsigned(d.revision, 'wrapper revision', INT64_MAX, true);
    for (const k of ['reserve', 'paid', 'rewardCredit', 'rewardPaid'] as const) unsigned(d[k], `wrapper ${k}`, MAX_AMOUNT);
    for (const p of d.positions) unsigned(p.amount, 'position amount', MAX_AMOUNT);
    requireInvariant(new Set(d.positions.map(p => p.owner)).size === d.positions.length, 'Duplicate position owner.');
    requireInvariant(typeof d.collected === 'boolean', 'Wrapper collected must be boolean.');
    requireInvariant(d.sourceId === d.id, 'Authored source identity mismatch.');
    const source = s.source.deposits.find(a => a.id === d.sourceId)!;
    requireInvariant(source.principal === d.principal && source.releaseAt === d.releaseAt, 'Source identity mismatch.');
    requireInvariant(source.collected === d.collected, 'Source collection agreement required.');
    const rights = sum(d.positions.map(p => p.amount));
    requireInvariant(BigInt(d.principal) === rights + BigInt(d.paid), `Principal conservation failed for ${d.id}.`);
    requireInvariant(BigInt(d.reserve) === (d.collected ? rights : 0n), 'Tagged reserve: isolated principal reserve mismatch.');
    requireInvariant(BigInt(d.rewardCredit) + BigInt(d.rewardPaid) === (d.collected ? BigInt(source.reward) : 0n), 'Funded rewards: reward backing mismatch.');
  }
  const uncollected = s.source.deposits.filter(d => !d.collected);
  const liability = sum(uncollected.flatMap(d => [d.principal, d.reward]));
  const wrapperPrincipal = s.realm.deposits.filter(d => !d.collected).flatMap(d => d.positions.map(p => p.amount));
  requireInvariant(sum(wrapperPrincipal) === sum(uncollected.map(d => d.principal)), 'Aggregate wrapper/source obligation mismatch.');
  requireInvariant(BigInt(s.source.liability) === liability, 'Recomputed source liability backing mismatch.');
  requireInvariant(BigInt(s.source.bankBalance) === liability + BigInt(s.source.rewardPool), 'Source liability backing mismatch.');
  requireInvariant(BigInt(s.realm.bankBalance) === sum(s.realm.deposits.flatMap(d => [d.reserve, d.rewardCredit])), 'Wrapper custody backing mismatch (isolated wrapper custody).');
}

// ProofState has no authority of its own; optional metadata must agree with its container.
export function validateRecordedStates(value: unknown, containing?: Snapshot): void {
  let identity = containing;
  const blockTimes = new Map<bigint, bigint>();
  const networks: Snapshot['network'][] = containing ? [containing.network] : [];
  function recordBlockTime(network: Snapshot['network'], height: bigint): void {
    const time = recordedBlockTime(network.blockTime);
    const previous = blockTimes.get(height);
    requireInvariant(previous === undefined || previous === time, `Same block height ${height} has conflicting recorded block times.`);
    blockTimes.set(height, time);
  }
  function visit(value: unknown, authority?: Snapshot, upperBound?: bigint): void {
    if (!value || typeof value !== 'object') return;
    const record = value as Partial<Snapshot> & { snapshot?: Snapshot };
    const network = record.network ?? record.snapshot?.network;
    const accounts = record.accounts ?? record.snapshot?.accounts;
    if (network) {
      const height = unsigned(network.height, 'snapshot height', INT64_MAX, true);
      if (authority) {
        for (const key of ['chainId', 'environment', 'realmPath', 'sourcePath', 'rpcUrl', 'signerMode'] as const) requireInvariant(network[key] === authority.network[key], `Nested network identity changed: ${key}.`);
      } else if (identity) {
        for (const key of ['chainId', 'environment', 'realmPath', 'sourcePath', 'rpcUrl', 'signerMode'] as const) requireInvariant(network[key] === identity.network[key], `Snapshot network identity changed: ${key}.`);
        requireInvariant(sameEvidence(accounts, identity.accounts), 'Snapshot account identity changed.');
      }
      if (upperBound !== undefined) requireInvariant(height <= upperBound, `Nested snapshot height ${height} exceeds containing snapshot height ${upperBound}.`);
      networks.push(network);
      authority ??= { network, accounts } as Snapshot;
      identity ??= authority;
      upperBound = height;
    }
    if (accounts && authority) {
      requireInvariant(canonical(accounts) === canonical(authority.accounts), 'Nested account identity changed.');
      requireInvariant(Object.values(accounts).every(a => typeof a === 'string' && !!a) && new Set(Object.values(accounts)).size === Object.values(accounts).length, 'Distinct named actor addresses are required.');
    }
    if (record.realm || record.source || record.bankBalances) {
      requireInvariant(record.realm && record.source && record.bankBalances && authority, 'Incomplete embedded financial state.');
      validateState(record as ProofState, authority);
    }
    if (record.receipts && upperBound !== undefined) for (const receipt of record.receipts) {
      requireInvariant(unsigned(receipt.height, 'receipt height', INT64_MAX, true) <= upperBound, `Receipt ${receipt.hash} height exceeds containing snapshot height.`);
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'receipts') visit(child, authority, upperBound);
  }
  visit(value, containing, containing ? unsigned(containing.network.height, 'snapshot height') : undefined);
  for (const network of networks) recordBlockTime(network, BigInt(network.height));
  const ordered = [...blockTimes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  for (let i = 1; i < ordered.length; i++) requireInvariant(ordered[i][1] >= ordered[i - 1][1],
    'Recorded block time moved backwards between heights ' + ordered[i - 1][0] + ' and ' + ordered[i][0] + '.');
}

export function validateReceiptHistory(value: unknown, snapshots: Snapshot[]) {
  const observed: Receipt[] = [], byHash = new Map<string, Receipt>();
  function collect(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'receipts') { collect(child); continue; }
      requireInvariant(Array.isArray(child), 'Invalid receipt list.');
      const seen = new Set<string>();
      for (const receipt of child as Receipt[]) {
        requireInvariant(receipt && typeof receipt === 'object' && typeof receipt.hash === 'string' && receipt.hash.length > 0, 'Invalid receipt identity.');
        requireInvariant(!seen.has(receipt.hash), `Duplicate receipt ${receipt.hash} within one list.`);
        seen.add(receipt.hash);
        const previous = byHash.get(receipt.hash);
        requireInvariant(!previous || canonical(previous) === canonical(receipt), `Inconsistent duplicate receipt ${receipt.hash}.`);
        observed.push(receipt); byHash.set(receipt.hash, receipt);
      }
    }
  }
  collect(value);
  for (const r of byHash.values()) {
    requireInvariant(typeof r.actor === 'string' && !!r.actor && typeof r.operation === 'string' && !!r.operation, 'Invalid receipt identity.');
    requireInvariant(typeof r.ok === 'boolean', 'Invalid receipt success status: must be boolean.');
    unsigned(r.fee, 'receipt fee'); unsigned(r.height, 'receipt height', INT64_MAX, true);
    requireInvariant(r.request && typeof r.request.realm === 'string' && !!r.request.realm && typeof r.request.method === 'string' && !!r.request.method && Array.isArray(r.request.args) && r.request.args.every(a => typeof a === 'string'), 'Invalid receipt request.');
    unsigned(r.request.send, 'receipt send attached payment');
    requireInvariant(Array.isArray(r.transfers), 'Invalid receipt transfers.');
    for (const t of r.transfers) {
      requireInvariant(t && ['from', 'to', 'denom'].every(k => typeof t[k as keyof typeof t] === 'string' && !!t[k as keyof typeof t]), 'Invalid transfer identity.');
      unsigned(t.amount, 'transfer amount');
    }
    requireInvariant(r.ok || r.transfers.length === 0, 'Failed receipt contains final transfers despite rollback.');
  }
  for (let i = 1; i < snapshots.length; i++) {
    const before = snapshots[i - 1], after = snapshots[i];
    requireInvariant(unsigned(after.network.height, 'snapshot height') >= unsigned(before.network.height, 'snapshot height'), 'Snapshot height moved backwards.');
    const previous = new Set(before.receipts.map(r => r.hash)), current = new Set(after.receipts.map(r => r.hash));
    requireInvariant([...previous].every(h => current.has(h)), 'Snapshot receipt history is not cumulative (terminal receipt may be missing).');
    for (const r of after.receipts) if (!previous.has(r.hash)) requireInvariant(BigInt(r.height) >= BigInt(before.network.height), 'New receipt height precedes previous snapshot height.');
  }
  return { observed, byHash };
}

function statesIn(value: unknown, states: ProofState[] = []): ProofState[] {
  if (!value || typeof value !== 'object') return states;
  const record = value as Partial<ProofState>;
  if (record.realm && record.source && record.bankBalances) states.push(record as ProofState);
  for (const [key, child] of Object.entries(value)) if (key !== 'receipts') statesIn(child, states);
  return states;
}

export function validateDescriptors(snapshots: Snapshot[], fixtures: Fixture[] = []): void {
  const original = snapshots[0];
  const wrapper = new Map(original.realm.deposits.map(d => [d.id, d]));
  const source = new Map(original.source.deposits.map(d => [d.id, d]));
  for (const fixture of fixtures) for (const key of ['laterId', 'firstId', 'secondId'] as const) requireInvariant(wrapper.has(fixture[key]), 'Complete authored fixture bindings required.');
  for (const state of statesIn(snapshots)) {
    for (const [kind, records, expected, fields] of [
      ['wrapper', state.realm.deposits, wrapper, ['id', 'sourceId', 'beneficiary', 'principal', 'releaseAt']],
      ['source', state.source.deposits, source, ['id', 'depositor', 'principal', 'releaseAt', 'reward']],
    ] as const) {
      requireInvariant(records.length === expected.size && records.every(d => expected.has(d.id)), `Immutable ${kind} descriptor bindings disappeared or changed.`);
      for (const d of records) for (const field of fields) {
        requireInvariant((d as unknown as Record<string, unknown>)[field] === (expected.get(d.id) as unknown as Record<string, unknown>)[field], `Immutable ${kind} descriptor ${d.id}.${field} changed.`);
      }
    }
  }
  const oneWay = (before: ProofState, after: ProofState) => {
    for (const d of before.realm.deposits) {
      requireInvariant(!d.collected || after.realm.deposits.find(n => n.id === d.id)?.collected === true, `Illegal collection reversal for ${d.id}.`);
    }
  };
  for (let i = 1; i < snapshots.length; i++) oneWay(snapshots[i - 1], snapshots[i]);
  for (const snapshot of snapshots) if (snapshot.feeProof) {
    oneWay(snapshot.feeProof.before, snapshot.feeProof.afterRefusal);
    oneWay(snapshot.feeProof.afterRefusal, snapshot.feeProof.afterControl);
  }
}

interface AuthoredFlow {
  main: Fixture; proof: Fixture; exchanged: Snapshot; challenged: Snapshot; paid: Snapshot;
}

function walletTransition(before: ProofState['bankBalances'], after: ProofState['bankBalances'], receipts: Receipt[], label: string): void {
  requireInvariant(sameEvidence(Object.keys(before).sort(), Object.keys(after).sort()), `${label}: wallet identities changed.`);
  for (const [address, amount] of Object.entries(before)) {
    let expected = BigInt(amount);
    for (const r of receipts) {
      if (r.actor === address) expected -= BigInt(r.fee);
      for (const t of r.transfers) if (t.denom === 'ugnot') {
        if (t.from === address) expected -= BigInt(t.amount);
        if (t.to === address) expected += BigInt(t.amount);
      }
    }
    requireInvariant(BigInt(after[address]) === expected, `${label}: fee-accounted wallet transition mismatch.`);
  }
}

// Validate the recorded Execute transition itself, rather than trusting its settled flag.
export function validateFeeControl(flow: AuthoredFlow, snapshots: Snapshot[], byHash: Map<string, Receipt>): void {
  const proof = flow.challenged.feeProof;
  requireInvariant(proof, 'Fee proof missing at challenged checkpoint.');
  for (const s of snapshots.filter(s => s.feeProof)) requireInvariant(sameFeeProof(s.feeProof, proof), 'Fee proof repeated copies disagree.');
  for (const s of snapshots.slice(2)) requireInvariant(s.feeProof, 'Fee proof repeat disappeared.');
  const check = (ok: unknown, detail: string) => requireInvariant(ok, `Fee proof ${detail}.`);
  check(proof.batchId === flow.proof.batchId && proof.stateUnchanged === true && proof.balancesOnlyChainFee === true, 'batch metadata or flags');
  const b = proof.before.realm.batches.find(b => b.id === proof.batchId);
  check(b, 'batch missing');
  if (!b) return;
  const accounts = flow.challenged.accounts, realm = flow.challenged.network.realmPath;
  const participants = ['mara', 'alice', 'bob'].map(role => accounts[role as keyof typeof accounts]);
  check(new Set(participants).size === 3, 'distinct participants');
  for (const role of ['mara', 'alice', 'bob'] as const) check(b[role] === accounts[role], 'participant');
  for (const key of ['laterId', 'firstId', 'secondId'] as const) check(b[key] === flow.proof[key], 'fixture');
  check(new Set([b.laterId, b.firstId, b.secondId]).size === 3, 'distinct deposits');
  check(sameEvidence([...b.authorized].sort(), [...participants].sort()) && b.settled === false, 'exact authorizations before refusal');
  for (const k of ['firstAmount', 'secondAmount', 'firstCompensation', 'secondCompensation', 'fee'] as const) unsigned(b[k], `fee proof ${k}`, MAX_AMOUNT, true);
  unsigned(b.expiresAt, 'fee proof expiry', INT64_MAX, true);
  const funded = BigInt(b.firstCompensation) + BigInt(b.secondCompensation) + BigInt(b.fee);
  check(unsigned(proof.acceptedFee, 'fee proof metadata') === BigInt(b.fee) && unsigned(proof.refusedFee, 'fee proof metadata') === BigInt(b.fee) + 1n && unsigned(proof.fundedTotal, 'fee proof metadata') === funded, 'accepted/refused/funded metadata');
  const refused = byHash.get(proof.refusalHash), control = byHash.get(proof.controlHash);
  check(refused?.ok === false && control?.ok === true && refused.hash !== control.hash, 'refusal/control status');
  if (!refused || !control) return;
  check(refused.operation === 'fee-refusal' && refused.error === 'exact accepted fee required' && control.operation === 'fee-valid-control', 'refusal/control operation or reason');
  for (const [r, fee] of [[refused, proof.refusedFee], [control, proof.acceptedFee]] as const) {
    check(r.actor === accounts.mara && sameEvidence(r.request, { realm, method: 'Execute', args: [b.id, fee], send: String(funded) }), 'request actor, realm, arguments or attached funding');
  }
  check(BigInt(control.height) >= BigInt(refused.height), 'control chronology');
  const proposals = [...byHash.values()].filter(r => r.operation === 'propose-proof');
  check(proposals.length === 1, 'recorded proposal');
  const proposal = proposals[0];
  check(proposal?.ok === true && proposal.actor === b.mara && sameEvidence(proposal.request, { realm, method: 'Propose', args: [b.laterId, b.firstId, b.secondId, b.firstAmount, b.secondAmount, b.firstCompensation, b.secondCompensation, b.fee, b.expiresAt], send: '0' }), 'recorded proposal');
  const grants = participants.map(actor => {
    const matches = [...byHash.values()].filter(r => r.ok === true && r.actor === actor && sameEvidence(r.request, { realm, method: 'Authorize', args: [b.id], send: '0' }));
    check(matches.length === 1 && matches[0].transfers.length === 0, 'recorded authorization');
    const grant = matches[0];
    check(BigInt(grant.height) >= BigInt(proposal.height) && BigInt(grant.height) <= BigInt(refused.height), 'authorization chronology');
    return grant;
  });
  const wrapper = realmPackageAddress(realm);
  const expectedTransfers = [
    { from: accounts.mara, to: wrapper, amount: String(funded), denom: 'ugnot' },
    { from: wrapper, to: b.alice, amount: b.firstCompensation, denom: 'ugnot' },
    { from: wrapper, to: b.bob, amount: b.secondCompensation, denom: 'ugnot' },
    { from: wrapper, to: proof.before.realm.feeRecipient, amount: b.fee, denom: 'ugnot' },
  ];
  check(sameEvidence({ transfers: control.transfers }, { transfers: expectedTransfers }), 'control transfers do not deliver exact compensation and application fee');
  check(refused.transfers.length === 0 && sameEvidence(proof.before.realm, proof.afterRefusal.realm) && sameEvidence(proof.before.source, proof.afterRefusal.source), 'refusal changed rights/source');
  walletTransition(proof.before.bankBalances, proof.afterRefusal.bankBalances, [refused], 'Fee proof refusal wallet');
  const expectedRealm = structuredClone(proof.before.realm);
  const later = expectedRealm.deposits.find(d => d.id === b.laterId)!;
  const early = [b.firstId, b.secondId].map(id => expectedRealm.deposits.find(d => d.id === id)!);
  check(early.every(d => BigInt(b.expiresAt) < BigInt(d.releaseAt) && BigInt(later.releaseAt) > BigInt(d.releaseAt)), 'position transition source or consent window');
  for (const [id, owner] of [[b.laterId, b.mara], [b.firstId, b.alice], [b.secondId, b.bob]]) {
    const d = expectedRealm.deposits.find(d => d.id === id);
    check(d && !d.collected && d.positions.filter(p => BigInt(p.amount) > 0n).length === 1 && d.positions.some(p => p.owner === owner && p.amount === d.principal), 'position preconditions');
    if (d) d.revision = String(BigInt(d.revision) + 1n);
  }
  const move = (id: string, from: string, to: string, amount: string) => {
    const d = expectedRealm.deposits.find(d => d.id === id)!;
    const positions = new Map(d.positions.map(p => [p.owner, BigInt(p.amount)]));
    check((positions.get(from) ?? 0n) >= BigInt(amount), 'position transition insufficient principal');
    positions.set(from, positions.get(from)! - BigInt(amount)); positions.set(to, (positions.get(to) ?? 0n) + BigInt(amount));
    d.positions = [...positions].filter(([, n]) => n > 0n).map(([owner, n]) => ({ owner, amount: String(n) }));
  };
  move(b.firstId, b.alice, b.mara, b.firstAmount); move(b.secondId, b.bob, b.mara, b.secondAmount);
  move(b.laterId, b.mara, b.alice, b.firstAmount); move(b.laterId, b.mara, b.bob, b.secondAmount);
  Object.assign(expectedRealm.batches.find(n => n.id === b.id)!, { authorized: [], settled: true });
  check(sameEvidence(proof.afterControl.realm, expectedRealm), 'position/revision transition or control settlement mismatch');
  check(sameEvidence(proof.before.source, proof.afterControl.source), 'control source changed');
  walletTransition(proof.afterRefusal.bankBalances, proof.afterControl.bankBalances, [control], 'Fee proof control wallet');
  for (const key of ['realm', 'source', 'bankBalances'] as const) check(sameEvidence(proof.afterControl[key], flow.challenged[key]), 'afterControl differs from challenged checkpoint');
  const expectedBefore = structuredClone(flow.exchanged.realm);
  const beforeBatch = expectedBefore.batches.find(n => n.id === b.id);
  check(beforeBatch && !beforeBatch.settled && beforeBatch.authorized.length === 0, 'before authorization anchor');
  if (beforeBatch) beforeBatch.authorized = participants;
  check(sameEvidence(proof.before.realm, expectedBefore) && sameEvidence(proof.before.source, flow.exchanged.source), 'before rights/source detached from exchanged checkpoint');
  const previousHashes = new Set(flow.exchanged.receipts.map(r => r.hash));
  const added = flow.challenged.receipts.filter(r => !previousHashes.has(r.hash));
  check(added.some(r => r.hash === refused.hash) && added.some(r => r.hash === control.hash) && grants.every(g => added.some(r => r.hash === g.hash)), 'control and grants absent from challenged history');
  const beforeReceipts = added.filter(r => r.hash !== refused.hash && r.hash !== control.hash);
  check(beforeReceipts.every(r => (grants.some(g => g.hash === r.hash) || r.ok === false) && BigInt(r.height) <= BigInt(refused.height)), 'before authorization history');
  walletTransition(flow.exchanged.bankBalances, proof.before.bankBalances, beforeReceipts, 'Fee proof before wallet');
}

export function validatePrincipalClaim(flow: Pick<AuthoredFlow, 'main' | 'paid'>): void {
  const claims = flow.paid.receipts.filter(r => r.operation === 'claim' && r.ok === true);
  requireInvariant(claims.length === 1, 'Principal receipt must succeed exactly once as boolean true.');
  const receipt = claims[0];
  requireInvariant(receipt.actor === flow.paid.accounts.mara, 'Principal receipt actor must be Mara.');
  requireInvariant(sameEvidence(receipt.request, { realm: flow.paid.network.realmPath, method: 'ClaimPrincipal', args: [`${flow.main.firstId},${flow.main.secondId}`], send: '0' }), 'Principal receipt request differs from the producer request.');
}

interface RecordedFlow extends AuthoredFlow {
  beforeExchange: Snapshot; rewarded: Snapshot;
  replay?: { ok: boolean; error?: string; receipts: Receipt[]; snapshot?: Snapshot };
}

function addedReceipts(before: Snapshot, after: Snapshot): Receipt[] {
  const seen = new Set(before.receipts.map(r => r.hash));
  return after.receipts.filter(r => !seen.has(r.hash));
}

function onlySuccess(receipts: Receipt[], operation: string, label: string): Receipt {
  const matches = receipts.filter(r => r.operation === operation && r.ok === true);
  requireInvariant(matches.length === 1, label + ': exactly one successful ' + operation + ' receipt required.');
  return matches[0];
}

function boundedTerms(b: Batch, label: string): bigint {
  for (const k of ['firstAmount', 'secondAmount', 'firstCompensation', 'secondCompensation', 'fee'] as const) unsigned(b[k], label + ' ' + k, MAX_AMOUNT, true);
  unsigned(b.expiresAt, label + ' expiry', INT64_MAX, true);
  const total = BigInt(b.firstCompensation) + BigInt(b.secondCompensation) + BigInt(b.fee);
  requireInvariant(total <= MAX_AMOUNT && BigInt(b.firstAmount) + BigInt(b.secondAmount) <= INT64_MAX, label + ': combined amount bounds.');
  return total;
}

function movePosition(d: Deposit, from: string, to: string, amount: bigint, label: string): void {
  const amounts = new Map(d.positions.map(p => [p.owner, BigInt(p.amount)]));
  requireInvariant((amounts.get(from) ?? 0n) >= amount, label + ': insufficient input ownership.');
  amounts.set(from, amounts.get(from)! - amount);
  amounts.set(to, (amounts.get(to) ?? 0n) + amount);
  d.positions = [...amounts].filter(([, n]) => n > 0n).map(([owner, n]) => ({ owner, amount: String(n) }));
}

export function validateMainExecution(flow: RecordedFlow): void {
  const before = flow.beforeExchange, after = flow.exchanged;
  const label = 'Main execution';
  const check = (ok: unknown, detail: string) => requireInvariant(ok, label + ': ' + detail + '.');
  const b = before.realm.batches.find(b => b.id === flow.main.batchId);
  check(b && b.settled === false, 'unsettled batch required');
  if (!b) return;
  const funded = boundedTerms(b, label);
  const participants = ['mara', 'alice', 'bob'].map(role => before.accounts[role as keyof typeof before.accounts]);
  for (const role of ['mara', 'alice', 'bob'] as const) check(b[role] === before.accounts[role], 'participant ownership');
  for (const key of ['laterId', 'firstId', 'secondId'] as const) check(b[key] === flow.main[key], 'fixture identity');
  check(new Set([b.laterId, b.firstId, b.secondId]).size === 3, 'distinct deposits');
  check(sameEvidence({ authorized: b.authorized }, { authorized: participants }), 'exact authorization set');
  const realm = before.network.realmPath;
  const proposal = onlySuccess(before.receipts, 'propose-main', label + ' proposal');
  check(proposal.actor === b.mara && proposal.transfers.length === 0 && sameEvidence(proposal.request, {
    realm, method: 'Propose', args: [b.laterId, b.firstId, b.secondId, b.firstAmount, b.secondAmount,
      b.firstCompensation, b.secondCompensation, b.fee, b.expiresAt], send: '0',
  }), 'recorded proposal request');
  const added = addedReceipts(before, after);
  const execute = onlySuccess(added, 'execute-main', label);
  check(added.every(r => !r.ok || r.hash === execute.hash), 'unexpected successful transition');
  check(execute.actor === b.mara && sameEvidence(execute.request, {
    realm, method: 'Execute', args: [b.id, b.fee], send: String(funded),
  }), 'request actor, realm, arguments or attached funding');
  for (const role of ['mara', 'alice', 'bob'] as const) {
    const grant = onlySuccess(before.receipts, 'authorize-main-' + role, label + ' authorization');
    check(grant.actor === b[role] && grant.transfers.length === 0 && sameEvidence(grant.request, {
      realm, method: 'Authorize', args: [b.id], send: '0',
    }), 'recorded authorization request');
    check(BigInt(grant.height) >= BigInt(proposal.height) && BigInt(grant.height) <= BigInt(execute.height), 'authorization chronology');
  }
  check(BigInt(execute.height) >= BigInt(proposal.height), 'proposal execution chronology');
  const expected = structuredClone(before.realm);
  const later = expected.deposits.find(d => d.id === b.laterId)!;
  const first = expected.deposits.find(d => d.id === b.firstId)!;
  const second = expected.deposits.find(d => d.id === b.secondId)!;
  for (const [d, owner] of [[later, b.mara], [first, b.alice], [second, b.bob]] as const) {
    check(d && !d.collected && d.positions.filter(p => BigInt(p.amount) > 0n).length === 1 &&
      d.positions.some(p => p.owner === owner && p.amount === d.principal), 'input owner preconditions');
    d.revision = String(BigInt(d.revision) + 1n);
  }
  check(BigInt(b.expiresAt) < BigInt(first.releaseAt) && BigInt(b.expiresAt) < BigInt(second.releaseAt) &&
    BigInt(later.releaseAt) > BigInt(first.releaseAt) && BigInt(later.releaseAt) > BigInt(second.releaseAt), 'source or consent window');
  movePosition(first, b.alice, b.mara, BigInt(b.firstAmount), label);
  movePosition(second, b.bob, b.mara, BigInt(b.secondAmount), label);
  movePosition(later, b.mara, b.alice, BigInt(b.firstAmount), label);
  movePosition(later, b.mara, b.bob, BigInt(b.secondAmount), label);
  Object.assign(expected.batches.find(n => n.id === b.id)!, { authorized: [], settled: true });
  check(sameEvidence(expected, after.realm) && sameEvidence(before.source, after.source), 'derived positions, revisions, grants, settlement or unrelated state transition');
  const wrapper = realmPackageAddress(realm);
  check(sameEvidence({ transfers: execute.transfers }, { transfers: [
    { from: b.mara, to: wrapper, amount: String(funded), denom: 'ugnot' },
    { from: wrapper, to: b.alice, amount: b.firstCompensation, denom: 'ugnot' },
    { from: wrapper, to: b.bob, amount: b.secondCompensation, denom: 'ugnot' },
    { from: wrapper, to: before.realm.feeRecipient, amount: b.fee, denom: 'ugnot' },
  ] }), 'exact native compensation and fee transfers');
  walletTransition(before.bankBalances, after.bankBalances, added, label);
}

function packageBankTransition(before: ProofState, after: ProofState, receipts: Receipt[], realm: string, source: string, label: string): void {
  for (const [kind, address] of [['realm', realmPackageAddress(realm)], ['source', realmPackageAddress(source)]] as const) {
    let expected = BigInt(before[kind].bankBalance);
    for (const r of receipts) for (const t of r.transfers) if (t.denom === 'ugnot') {
      if (t.from === address) expected -= BigInt(t.amount);
      if (t.to === address) expected += BigInt(t.amount);
    }
    requireInvariant(BigInt(after[kind].bankBalance) === expected, label + ': ' + kind + ' package bank delta differs from native transfers.');
  }
}

export function validatePrincipalTransition(flow: RecordedFlow): void {
  const before = flow.challenged, after = flow.paid, label = 'Principal collection';
  const check = (ok: unknown, detail: string) => requireInvariant(ok, label + ': ' + detail + '.');
  const added = addedReceipts(before, after), receipt = onlySuccess(added, 'claim', label);
  check(added.every(r => !r.ok || r.hash === receipt.hash), 'unexpected successful transition');
  const wrapper = realmPackageAddress(before.network.realmPath), source = realmPackageAddress(before.network.sourcePath);
  const expected = structuredClone({ realm: before.realm, source: before.source });
  const transfers: Receipt['transfers'] = [];
  for (const id of [flow.main.firstId, flow.main.secondId]) {
    const d = expected.realm.deposits.find(d => d.id === id)!;
    const s = expected.source.deposits.find(s => s.id === d.sourceId)!;
    const amount = d.positions.filter(p => p.owner === receipt.actor).reduce((n, p) => n + BigInt(p.amount), 0n);
    check(amount > 0n, 'claimant has no unpaid position in ' + id);
    if (!d.collected) {
      const principal = BigInt(d.principal), reward = BigInt(s.reward), total = principal + reward;
      check(!s.collected && reward === principal / 20n, 'whole source reward or collection preconditions');
      s.collected = true;
      expected.source.liability = String(BigInt(expected.source.liability) - total);
      expected.source.bankBalance = String(BigInt(expected.source.bankBalance) - total);
      expected.realm.bankBalance = String(BigInt(expected.realm.bankBalance) + total);
      Object.assign(d, { collected: true, reserve: d.principal, rewardCredit: s.reward });
      transfers.push({ from: source, to: wrapper, amount: String(total), denom: 'ugnot' });
    }
    check(amount <= BigInt(d.reserve), 'tagged principal reserve insufficient');
    d.reserve = String(BigInt(d.reserve) - amount);
    d.paid = String(BigInt(d.paid) + amount);
    d.revision = String(BigInt(d.revision) + 1n);
    d.positions = d.positions.filter(p => p.owner !== receipt.actor);
    expected.realm.bankBalance = String(BigInt(expected.realm.bankBalance) - amount);
    transfers.push({ from: wrapper, to: receipt.actor, amount: String(amount), denom: 'ugnot' });
  }
  check(sameEvidence({ transfers: receipt.transfers }, { transfers }), 'exact whole-source and per-deposit principal transfers');
  check(sameEvidence(expected, { realm: after.realm, source: after.source }), 'derived source, reserve, paid, revision, reward-credit or residual position transition');
  packageBankTransition(before, after, added, before.network.realmPath, before.network.sourcePath, label);
  walletTransition(before.bankBalances, after.bankBalances, added, label);
}

export function validateRewardAndReplay(flow: RecordedFlow): void {
  const before = flow.paid, after = flow.rewarded;
  const added = addedReceipts(before, after), reward = onlySuccess(added, 'reward', 'Paid reward');
  const d = before.realm.deposits.find(d => d.id === flow.main.firstId)!;
  requireInvariant(reward.actor === d.beneficiary && reward.actor === after.accounts.alice, 'Paid reward actor must be the original beneficiary.');
  const request = { realm: after.network.realmPath, method: 'ClaimReward', args: [d.id], send: '0' };
  requireInvariant(sameEvidence(reward.request, request), 'Paid reward request differs from the funded deposit.');
  requireInvariant(d.collected && BigInt(d.rewardCredit) > 0n, 'Paid reward requires funded credit.');
  requireInvariant(added.every(r => !r.ok || r.hash === reward.hash), 'Paid reward: unexpected successful transition.');
  const wrapper = realmPackageAddress(after.network.realmPath), source = after.network.sourcePath;
  requireInvariant(sameEvidence({ transfers: reward.transfers }, { transfers: [
    { from: wrapper, to: d.beneficiary, amount: d.rewardCredit, denom: 'ugnot' },
  ] }), 'Paid reward transfers must originate from the wrapper custodian.');
  const expected = structuredClone(before.realm), paid = expected.deposits.find(n => n.id === d.id)!;
  paid.rewardCredit = '0'; paid.rewardPaid = String(BigInt(d.rewardPaid) + BigInt(d.rewardCredit));
  expected.bankBalance = String(BigInt(expected.bankBalance) - BigInt(d.rewardCredit));
  requireInvariant(sameEvidence(expected, after.realm) && sameEvidence(before.source, after.source), 'Paid reward transition changed unrelated principal, source, revisions or credit.');
  walletTransition(before.bankBalances, after.bankBalances, added, 'Paid reward');
  packageBankTransition(before, after, added, after.network.realmPath, source, 'Paid reward');
  const replay = flow.replay;
  // Accounting callers may omit replay; when supplied, apply the same semantics as the archive CLI.
  if (!replay) return;
  requireInvariant(replay.ok === false && replay.snapshot, 'Replay must record a failed action and terminal snapshot.');
  requireInvariant(replay.receipts.length === 1, 'Single replay receipt required.');
  const receipt = replay.receipts[0], terminal = replay.snapshot;
  requireInvariant(BigInt(receipt.height) > BigInt(reward.height), 'Replay later than reward: receipt height must advance.');
  requireInvariant(receipt.ok === false, 'Replay receipt must fail.');
  requireInvariant(receipt.actor === d.beneficiary, 'Replay actor must be the original beneficiary.');
  requireInvariant(receipt.operation === 'reward', 'Replay operation must be reward.');
  requireInvariant(sameEvidence(receipt.request, request), 'Replay request differs from the paid reward request.');
  requireInvariant(receipt.error === 'no funded reward credit' && replay.error === receipt.error, 'Replay refusal reason differs from exhausted funded credit.');
  requireInvariant(receipt.transfers.length === 0, 'Replay final transfers must be empty.');
  requireInvariant(!after.receipts.some(r => r.hash === receipt.hash), 'Replay receipt hash must be new.');
  requireInvariant(sameEvidence({ receipts: terminal.receipts }, { receipts: [...after.receipts, receipt] }), 'Terminal cumulative history differs from single replay receipt.');
  requireInvariant(sameEvidence(terminal.realm, after.realm), 'Replay rights unchanged: terminal transition mismatch.');
  requireInvariant(sameEvidence(terminal.source, after.source), 'Replay source unchanged: terminal transition mismatch.');
  requireInvariant(sameEvidence(Object.keys(after.bankBalances).sort(), Object.keys(terminal.bankBalances).sort()), 'Replay fee-only wallet movement: balance reconciliation failed.');
  for (const [address, amount] of Object.entries(after.bankBalances)) requireInvariant(
    BigInt(terminal.bankBalances[address]) === BigInt(amount) - (address === receipt.actor ? BigInt(receipt.fee) : 0n),
    'Replay fee-only wallet movement: balance reconciliation failed.');
  packageBankTransition(after, terminal, [receipt], after.network.realmPath, source, 'Replay');
}

export function validateSourceIdentity(flow: RecordedFlow): void {
  const start = flow.beforeExchange, realm = start.network.realmPath, source = start.network.sourcePath;
  const wrapperAddress = realmPackageAddress(realm), sourceAddress = realmPackageAddress(source);
  requireInvariant(source === realm + '_source', 'Source identity must belong to the authored wrapper/source pair.');
  const funding = onlySuccess(start.receipts, 'fund-source-rewards', 'Source identity funding');
  const amount = unsigned(funding.request.send, 'source identity funding', MAX_AMOUNT, true);
  requireInvariant(funding.actor === start.accounts.operator && sameEvidence(funding.request, {
    realm: source, method: 'FundRewards', args: [String(amount)], send: String(amount),
  }) && sameEvidence({ transfers: funding.transfers }, { transfers: [
    { from: funding.actor, to: sourceAddress, amount: String(amount), denom: 'ugnot' },
  ] }), 'Source identity funding request or package-bank endpoint mismatch.');
  for (const name of ['main', 'proof'] as const) {
    const fixture = flow[name], originations = start.receipts.filter(r => r.ok && r.operation === 'originate-' + name);
    requireInvariant(originations.length === 3, 'Source identity needs complete fixture originations.');
    const proposal = onlySuccess(start.receipts, 'propose-' + name, 'Source setup ' + name);
    for (const id of [fixture.laterId, fixture.firstId, fixture.secondId]) {
      const d = start.realm.deposits.find(d => d.id === id)!;
      const matches = originations.filter(r => r.actor === d.beneficiary && r.request.args[0] === d.principal);
      requireInvariant(matches.length === 1, 'Source identity origination binding mismatch.');
      const r = matches[0];
      requireInvariant(r.request.realm === realm && r.request.method === 'Originate' && r.request.send === d.principal &&
        sameEvidence(r.request.args, [d.principal, d.releaseAt]) && sameEvidence({ transfers: r.transfers }, { transfers: [
          { from: d.beneficiary, to: wrapperAddress, amount: d.principal, denom: 'ugnot' },
          { from: wrapperAddress, to: sourceAddress, amount: d.principal, denom: 'ugnot' },
        ] }), 'Source identity origination request or package-bank endpoint mismatch.');
      requireInvariant(BigInt(funding.height) <= BigInt(r.height), `Source setup ${name}: funding must not follow origination ${id}.`);
      requireInvariant(BigInt(r.height) <= BigInt(proposal.height), `Source setup ${name}: origination ${id} must not follow proposal.`);
    }
  }
}

export function validateRecordedTiming(flow: RecordedFlow): void {
  const snapshots = [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded];
  if (flow.replay?.snapshot) snapshots.push(flow.replay.snapshot);
  const checkpoints = snapshots.map(s => {
    const blockTime = recordedBlockTime(s.network.blockTime);
    // Financial deadlines retain their existing integer-second bounds.
    return { height: BigInt(s.network.height), blockTime, time: BigInt(Math.floor(Date.parse(s.network.blockTime) / 1000)) };
  });
  for (let i = 1; i < checkpoints.length; i++) requireInvariant(checkpoints[i].blockTime >= checkpoints[i - 1].blockTime, 'Recorded block time moved backwards.');
  const bounds = (receipt: Receipt) => {
    const height = BigInt(receipt.height);
    const lower = checkpoints.filter(c => c.height <= height).map(c => c.time);
    const upper = checkpoints.filter(c => c.height >= height).map(c => c.time);
    return { lower: lower.length ? lower.reduce((a, b) => a > b ? a : b) : undefined,
      upper: upper.length ? upper.reduce((a, b) => a < b ? a : b) : undefined };
  };
  // Snapshot times bracket a receipt by height. They are not invented transaction timestamps.
  for (const name of ['main', 'proof'] as const) {
    const b = flow.beforeExchange.realm.batches.find(b => b.id === flow[name].batchId)!;
    const operations = name === 'main' ? ['propose-main', 'authorize-main-mara', 'authorize-main-alice', 'authorize-main-bob', 'execute-main'] :
      ['propose-proof', 'authorize-proof-mara', 'authorize-proof-alice', 'authorize-proof-bob', 'fee-refusal', 'fee-valid-control'];
    for (const receipt of flow.challenged.receipts.filter(r => operations.includes(r.operation))) {
      const lower = bounds(receipt).lower;
      requireInvariant(lower === undefined || lower < BigInt(b.expiresAt), name + ' execution: recorded consent window has expired.');
    }
  }
  const claim = onlySuccess(flow.paid.receipts, 'claim', 'Principal maturity'), upper = bounds(claim).upper;
  for (const id of [flow.main.firstId, flow.main.secondId]) {
    const d = flow.challenged.realm.deposits.find(d => d.id === id)!;
    requireInvariant(upper !== undefined && upper > BigInt(d.releaseAt), 'Principal maturity: collection cannot occur by the latest recorded block bound.');
  }
  for (let i = 1; i < snapshots.length; i++) packageBankTransition(snapshots[i - 1], snapshots[i], addedReceipts(snapshots[i - 1], snapshots[i]),
    flow.beforeExchange.network.realmPath, flow.beforeExchange.network.sourcePath, 'Recorded checkpoint');
}
