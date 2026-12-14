/** Browser-safe acceptance and derivation for the recorded Onyx judge release. */

export interface Position {
  owner: string;
  amount: string;
}

export interface RealmDeposit {
  id: string;
  sourceId: string;
  beneficiary: string;
  principal: string;
  releaseAt: string;
  revision: string;
  collected: boolean;
  reserve: string;
  paid: string;
  rewardCredit: string;
  rewardPaid: string;
  positions: Position[];
}

export interface SourceDeposit {
  id: string;
  depositor: string;
  principal: string;
  releaseAt: string;
  reward: string;
  collected: boolean;
}

export interface Batch {
  id: string;
  laterId: string;
  firstId: string;
  secondId: string;
  firstAmount: string;
  secondAmount: string;
  firstCompensation: string;
  secondCompensation: string;
  fee: string;
  expiresAt: string;
  mara: string;
  alice: string;
  bob: string;
  authorized: string[];
  settled: boolean;
}

export interface RealmSnapshot {
  schemaVersion: number;
  feeRecipient: string;
  bankBalance: string;
  deposits: RealmDeposit[];
  batches: Batch[];
}

export interface SourceSnapshot {
  schemaVersion: number;
  sourcePath: string;
  rewardModel: string;
  bankBalance: string;
  rewardPool: string;
  liability: string;
  deposits: SourceDeposit[];
}

export interface Network {
  chainId: string;
  environment: string;
  label: string;
  rpcUrl: string;
  realmPath: string;
  sourcePath: string;
  height: string;
  blockTime: string;
  observedAt: string;
  signerMode: string;
  displayDenom: string;
}

export interface Accounts {
  operator: string;
  mara: string;
  alice: string;
  bob: string;
}

export interface Fixture {
  laterId: string;
  firstId: string;
  secondId: string;
  batchId: string;
}

export interface Transfer {
  from: string;
  to: string;
  amount: string;
  denom: string;
}

export interface ReceiptRequest {
  realm: string;
  method: string;
  args: string[];
  send: string;
}

export interface Receipt {
  hash: string;
  height: string;
  operation: string;
  actor: string;
  ok: boolean;
  fee: string;
  transfers: Transfer[];
  request: ReceiptRequest;
  error?: string;
}

export interface ProofSnapshot {
  realm: RealmSnapshot;
  source: SourceSnapshot;
  bankBalances: Record<string, string>;
}

export interface FeeProof extends ProofSnapshot {
  batchId: string;
  acceptedFee: string;
  refusedFee: string;
  fundedTotal: string;
  refusalHash: string;
  controlHash: string;
  stateUnchanged: boolean;
  balancesOnlyChainFee: boolean;
  before: ProofSnapshot;
  afterRefusal: ProofSnapshot;
  afterControl: ProofSnapshot;
}

export interface Snapshot extends ProofSnapshot {
  network: Network;
  accounts: Accounts;
  fixtures: { main: Fixture; proof: Fixture };
  receipts: Receipt[];
  feeProof: FeeProof | null;
}

export interface FlowEvidence {
  verifiedAt: string;
  environment: string;
  provenance: {
    kind: string;
    originalSnapshots: string;
    continuationSnapshots: string;
    rewardReceiptRecovery: string;
    interruptedReasons: string[];
  };
  earlyGuard: { executed: boolean; reason: string };
  main: Fixture;
  proof: Fixture;
  beforeExchange: Snapshot;
  exchanged: Snapshot;
  challenged: Snapshot;
  paid: Snapshot;
  rewarded: Snapshot;
  replay: {
    ok: boolean;
    snapshot: ProofSnapshot;
    receipts: Receipt[];
    error: string;
  };
}

export interface VerificationTransaction {
  hash: string;
  height: string;
  index: number;
  operation: string;
  ok: boolean;
  blockTime: string;
  nativeTransfers: Transfer[];
}

export interface VerificationEvidence {
  verifiedAt: string;
  rpc: string;
  chainId: string;
  method: string;
  transactions: VerificationTransaction[];
  rawResponses: { file: string; sha256: string }[];
  sourceManifestVerified: boolean;
}

export interface DerivedEvidence {
  originalEarlyPrincipal: bigint;
  originalLaterPrincipal: bigint;
  maraEarlyPrincipal: bigint;
  maraLaterPrincipal: bigint;
  bobReserve: bigint;
  aliceReward: bigint;
  principalGross: bigint;
  principalNetworkFee: bigint;
  principalNet: bigint;
  rewardGross: bigint;
  rewardNetworkFee: bigint;
  rewardNet: bigint;
  compensation: bigint;
  applicationFee: bigint;
  applicationFunding: bigint;
  refusalNetworkFee: bigint;
}

export interface AcceptedEvidence {
  flow: FlowEvidence;
  verification: VerificationEvidence;
  receipts: {
    execute: Receipt;
    principal: Receipt;
    reward: Receipt;
    refusal: Receipt;
    control: Receipt;
  };
  derived: DerivedEvidence;
}

function byId<T extends { id: string }>(values: T[], id: string): T {
  const matches = values.filter((value) => value.id === id);
  if (matches.length !== 1) throw new Error(`Expected one record with id ${id}`);
  return matches[0];
}

function receipt(snapshot: Snapshot, operation: string, ok: boolean): Receipt {
  const matches = snapshot.receipts.filter((item) => item.operation === operation && item.ok === ok);
  if (matches.length !== 1) throw new Error(`Expected one ${operation} receipt with ok=${ok}`);
  return matches[0];
}

function sum(values: string[]): bigint {
  return values.reduce((total, value) => total + BigInt(value), 0n);
}

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Evidence rejected: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateTransferShape(value: unknown): void {
  invariant(isRecord(value), 'malformed native transfer');
  invariant(typeof value.from === 'string' && typeof value.to === 'string', 'transfer accounts');
  invariant(typeof value.amount === 'string' && typeof value.denom === 'string', 'transfer amount');
}

function validateVerificationShape(value: VerificationEvidence): void {
  invariant(typeof value.verifiedAt === 'string' && typeof value.rpc === 'string', 'verification metadata');
  invariant(typeof value.chainId === 'string' && typeof value.method === 'string', 'verification chain metadata');
  invariant(Array.isArray(value.transactions), 'verification transactions');
  for (const transaction of value.transactions) {
    invariant(isRecord(transaction), 'verification transaction');
    invariant(typeof transaction.hash === 'string' && typeof transaction.height === 'string', 'transaction identity');
    invariant(typeof transaction.index === 'number' && Number.isInteger(transaction.index), 'transaction index');
    invariant(typeof transaction.operation === 'string' && typeof transaction.ok === 'boolean', 'transaction result');
    invariant(typeof transaction.blockTime === 'string' && Array.isArray(transaction.nativeTransfers), 'transaction record');
    transaction.nativeTransfers.forEach(validateTransferShape);
  }
  invariant(Array.isArray(value.rawResponses), 'archival response manifest');
  for (const response of value.rawResponses) {
    invariant(isRecord(response) && typeof response.file === 'string', 'archival response path');
    invariant(typeof response.sha256 === 'string' && /^[0-9a-f]{64}$/.test(response.sha256), 'archival response hash');
  }
  invariant(typeof value.sourceManifestVerified === 'boolean', 'source manifest flag');
}

function assertSnapshotIdentity(value: unknown): asserts value is Snapshot {
  invariant(isRecord(value), 'malformed snapshot');
  const network = value.network;
  invariant(isRecord(network), 'malformed snapshot network');
  invariant(network.environment === 'testnet' && network.chainId === 'onyx-1', 'wrong network');
  invariant(network.displayDenom === 'mGNOT', 'wrong display denomination');
  invariant(network.rpcUrl === 'https://rpc.onyx.testnets.gno.land:443', 'wrong archive RPC identity');
  invariant(network.realmPath === 'gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby', 'wrong exchange identity');
  invariant(network.sourcePath === 'gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby_source', 'wrong source identity');
  invariant(isRecord(value.realm) && value.realm.schemaVersion === 1 && Array.isArray(value.realm.deposits) && Array.isArray(value.realm.batches), 'malformed realm snapshot');
  invariant(isRecord(value.source) && value.source.schemaVersion === 1 && Array.isArray(value.source.deposits), 'malformed source snapshot');
  invariant(Array.isArray(value.receipts), 'malformed receipt snapshot');
}

function transferred(receiptValue: Receipt, to: string): bigint {
  return sum(receiptValue.transfers
    .filter((transfer) => transfer.to === to && transfer.denom === 'ugnot')
    .map((transfer) => transfer.amount));
}

export function acceptEvidence(flowInput: unknown, verificationInput: unknown): AcceptedEvidence {
  invariant(isRecord(flowInput), 'missing or malformed flow');
  invariant(isRecord(verificationInput), 'missing or malformed verification');
  const flow = structuredClone(flowInput) as unknown as FlowEvidence;
  const verification = structuredClone(verificationInput) as unknown as VerificationEvidence;
  validateVerificationShape(verification);
  invariant(flow.environment === 'testnet' && flow.verifiedAt === '2026-12-07T19:39:24.953Z', 'wrong or undated flow');
  invariant(flow.provenance?.kind === 'resumed committed public flow', 'wrong public provenance');
  invariant(flow.earlyGuard?.executed === false, 'public early guard was not executed');
  invariant(flow.main?.laterId === 'deposit-1' && flow.main.firstId === 'deposit-2' && flow.main.secondId === 'deposit-3' && flow.main.batchId === 'batch-1', 'wrong main fixture identity');
  invariant(flow.proof?.laterId === 'deposit-4' && flow.proof.firstId === 'deposit-5' && flow.proof.secondId === 'deposit-6' && flow.proof.batchId === 'batch-2', 'wrong fee proof fixture identity');
  invariant(verification.chainId === 'onyx-1' && verification.rpc === 'https://rpc.onyx.testnets.gno.land:443', 'wrong archival network');
  invariant(verification.verifiedAt === '2026-12-07T19:44:28.991365+00:00' && verification.sourceManifestVerified === true, 'unverified or undated archive');
  for (const snapshot of [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded]) assertSnapshotIdentity(snapshot);
  const final = flow.rewarded;
  const accounts = final.accounts;
  const execute = receipt(final, 'execute-main', true);
  const principal = receipt(final, 'claim', true);
  const reward = receipt(final, 'reward', true);
  const refusal = receipt(final, 'fee-refusal', false);
  const control = receipt(final, 'fee-valid-control', true);
  const beforeLater = byId(flow.beforeExchange.realm.deposits, flow.main.laterId);
  const beforeFirst = byId(flow.beforeExchange.realm.deposits, flow.main.firstId);
  const beforeSecond = byId(flow.beforeExchange.realm.deposits, flow.main.secondId);
  const later = byId(final.realm.deposits, flow.main.laterId);
  const first = byId(final.realm.deposits, flow.main.firstId);
  const second = byId(final.realm.deposits, flow.main.secondId);
  const mainBatch = byId(flow.paid.realm.batches, flow.main.batchId);
  const principalGross = transferred(principal, accounts.mara);
  const principalNetworkFee = BigInt(principal.fee);
  const rewardGross = transferred(reward, accounts.alice);
  const rewardNetworkFee = BigInt(reward.fee);

  return {
    flow,
    verification,
    receipts: { execute, principal, reward, refusal, control },
    derived: {
      originalEarlyPrincipal: BigInt(beforeFirst.principal) + BigInt(beforeSecond.principal),
      originalLaterPrincipal: BigInt(beforeLater.principal),
      maraEarlyPrincipal: principalGross,
      maraLaterPrincipal: sum(later.positions
        .filter((position) => position.owner === accounts.mara)
        .map((position) => position.amount)),
      bobReserve: BigInt(second.reserve),
      aliceReward: BigInt(first.rewardPaid),
      principalGross,
      principalNetworkFee,
      principalNet: principalGross - principalNetworkFee,
      rewardGross,
      rewardNetworkFee,
      rewardNet: rewardGross - rewardNetworkFee,
      compensation: BigInt(mainBatch.firstCompensation) + BigInt(mainBatch.secondCompensation),
      applicationFee: BigInt(mainBatch.fee),
      applicationFunding: BigInt(execute.request.send),
      refusalNetworkFee: BigInt(refusal.fee),
    },
  };
}
