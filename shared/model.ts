export type Integer = string;

export function isCanonicalTransactionHash(value: unknown): value is string {
  return typeof value === 'string' && value.length === 44 && /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value);
}

export function isCanonicalTransactionHeight(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= (1n << 63n) - 1n;
}

export type Party = 'mara' | 'alice' | 'bob';
export interface Position { owner: string; amount: Integer }
export interface Deposit {
  id: string; sourceId: string; beneficiary: string; principal: Integer;
  releaseAt: Integer; revision: Integer; collected: boolean;
  reserve: Integer; paid: Integer; rewardCredit: Integer; rewardPaid: Integer;
  positions: Position[];
}
export interface Batch {
  id: string; laterId: string; firstId: string; secondId: string;
  firstAmount: Integer; secondAmount: Integer;
  firstCompensation: Integer; secondCompensation: Integer; fee: Integer;
  expiresAt: Integer; mara: string; alice: string; bob: string;
  authorized: string[]; settled: boolean;
}
export interface RealmState {
  schemaVersion: 1; feeRecipient: string; bankBalance: Integer;
  deposits: Deposit[]; batches: Batch[];
}
export interface SourceState {
  schemaVersion: 1; sourcePath: string; rewardModel: string;
  bankBalance: Integer; rewardPool: Integer; liability: Integer;
  deposits: { id: string; depositor: string; principal: Integer; releaseAt: Integer; reward: Integer; collected: boolean }[];
}
export interface Fixture { laterId: string; firstId: string; secondId: string; batchId: string }
export interface Receipt {
  hash: string; height: Integer; operation: string; actor: string;
  ok: boolean; error?: string; fee: Integer;
  transfers: { from: string; to: string; amount: Integer; denom: string }[];
  request: { realm: string; method: string; args: string[]; send: Integer };
}
export interface ProofState { realm: RealmState; source: SourceState; bankBalances: Record<string, Integer> }
export interface FeeProof {
  batchId: string; acceptedFee: Integer; refusedFee: Integer; fundedTotal: Integer;
  refusalHash: string; controlHash: string;
  stateUnchanged: true; balancesOnlyChainFee: true;
  before: ProofState; afterRefusal: ProofState; afterControl: ProofState;
}
export interface Snapshot {
  exchangePackageAddress?: string;
  realm: RealmState;
  source: SourceState;
  network: {
    chainId: string; environment: 'local' | 'testnet'; label: string;
    rpcUrl: string; realmPath: string; sourcePath: string;
    height: Integer; blockTime: string; observedAt: string;
    catchingUp?: boolean; // Archived snapshots may omit this; live writes require explicit false.
    signerMode: 'local-test-keys' | 'testnet-demo-keys' | 'wallet';
    displayDenom?: 'GNOT' | 'mGNOT';
  };
  accounts: Record<Party | 'operator', string>;
  bankBalances: Record<string, Integer>;
  fixtures: { main: Fixture; proof: Fixture } | null;
  receipts: Receipt[];
  feeProof: FeeProof | null;
  writerHold?: WriterHoldStatus;
}
export type Action =
  | { kind: 'setup' }
  | { kind: 'authorize'; fixture: 'main' | 'proof'; party: Party }
  | { kind: 'revoke'; fixture: 'main' | 'proof'; party: Party }
  | { kind: 'execute'; fixture: 'main' | 'proof' }
  | { kind: 'challenge' }
  | { kind: 'claim' }
  | { kind: 'reward'; depositId: string };
export interface RecoveryStatus {
  required: true; reason: string;
  nativeTerminationUnconfirmed?: boolean; nativeChildPid?: number;
  nativeOutputTruncated?: boolean; nativeIdentityOutput?: string;
  transactionHash?: string; transactionHeight?: string;
}
export interface WriterHoldStatus { required: true; transactionHash?: string; transactionHeight?: string }
export interface ActionResult { ok: boolean; snapshot?: Snapshot; receipts: Receipt[]; error?: string; recovery?: RecoveryStatus }

export function formatGnot(value: Integer, maxDecimals = 2): string {
  const units = BigInt(value);
  const sign = units < 0n ? '-' : '';
  const abs = units < 0n ? -units : units;
  const whole = (abs / 1_000_000n).toLocaleString('en-US');
  const fraction = (abs % 1_000_000n).toString().padStart(6, '0').slice(0, maxDecimals).replace(/0+$/, '');
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}
