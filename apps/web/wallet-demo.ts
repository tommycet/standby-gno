export const ONYX = {
  chainId: 'onyx-1',
  rpcUrl: 'https://rpc.onyx.testnets.gno.land',
  root: 'https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x',
  exchangePath: 'gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby',
  sourcePath: 'gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source',
} as const;

export interface NetworkStatus {
  chainId: string;
  height: string;
  blockTime: string;
  catchingUp: boolean;
}

export interface Position { owner: string; amount: string }
export interface UserDeposit {
  id: string;
  sourceId: string;
  beneficiary: string;
  principal: string;
  releaseAt: string;
  collected: boolean;
  reserve: string;
  paid: string;
  rewardCredit: string;
  rewardPaid: string;
  positions: Position[];
}
export interface RealmState { schemaVersion: number; deposits: UserDeposit[] }
export interface SourceState { schemaVersion: number; rewardPool: string; liability: string }
export interface LiveChain { network: NetworkStatus; realm: RealmState; source: SourceState; observedAt: string }

export type WalletAction =
  | { kind: 'originate'; principal: string; releaseAt: string }
  | { kind: 'claim-principal'; depositId: string }
  | { kind: 'claim-reward'; depositId: string };

export interface PendingWalletAction {
  action: WalletAction;
  address: string;
  previousIds: string[];
  previousPaid?: string;
  previousHolding?: string;
  previousRewardPaid?: string;
  previousRewardCredit?: string;
  transactionHash?: string;
  startedAt: string;
}

export interface AdenaMessage {
  type: '/vm.m_call';
  value: { caller: string; func: string; send: string; pkg_path: string; args: string[] };
}
export interface AdenaAccount { address: string; coins?: string; chainId: string }
export interface AdenaResponse<T = unknown> { code: number; status: string; message?: string; type?: string; data?: T; tx_hash?: string; hash?: string }
export interface AdenaApi {
  AddEstablish(siteName: string): Promise<AdenaResponse> | AdenaResponse;
  GetAccount(): Promise<AdenaResponse<AdenaAccount>> | AdenaResponse<AdenaAccount>;
  DoContract(request: { messages: AdenaMessage[]; networkInfo: { chainId: string; rpcUrl: string } }): Promise<AdenaResponse> | AdenaResponse;
}

declare global { interface Window { adena?: AdenaApi } }

const ADDRESS = /^g1[a-z0-9]{38,60}$/;
const DEPOSIT_ID = /^deposit-[1-9][0-9]*$/;
const MAX_PRINCIPAL = 1_000_000_000_000_000n;

export function validAddress(value: string): boolean { return ADDRESS.test(value); }
export function validDepositId(value: string): boolean { return DEPOSIT_ID.test(value); }

function unsignedInteger(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32 && /^(0|[1-9][0-9]*)$/.test(value);
}

export function isFreshBlockTime(value: string, now = Date.now(), maxAge = 90_000): boolean {
  const timestamp = Date.parse(value);
  const age = now - timestamp;
  return Number.isFinite(timestamp) && age >= 0 && age < maxAge;
}

export function isPendingWalletAction(value: unknown): value is PendingWalletAction {
  if (!value || typeof value !== 'object') return false;
  const pending = value as Record<string, unknown>;
  if (!validAddress(typeof pending.address === 'string' ? pending.address : '') ||
      !Array.isArray(pending.previousIds) || !pending.previousIds.every(id => typeof id === 'string' && validDepositId(id)) ||
      typeof pending.startedAt !== 'string' || !Number.isFinite(Date.parse(pending.startedAt)) ||
      (pending.transactionHash !== undefined && (typeof pending.transactionHash !== 'string' || pending.transactionHash.length <= 8))) return false;
  if (!pending.action || typeof pending.action !== 'object') return false;
  const action = pending.action as Record<string, unknown>;
  if (action.kind === 'originate') return unsignedInteger(action.principal) && BigInt(action.principal) > 0n && BigInt(action.principal) <= MAX_PRINCIPAL && unsignedInteger(action.releaseAt) && Number.isSafeInteger(Number(action.releaseAt)) && BigInt(action.releaseAt) > 0n;
  if (action.kind === 'claim-principal') return typeof action.depositId === 'string' && validDepositId(action.depositId) && unsignedInteger(pending.previousPaid) && unsignedInteger(pending.previousHolding) && BigInt(pending.previousHolding) > 0n;
  if (action.kind === 'claim-reward') return typeof action.depositId === 'string' && validDepositId(action.depositId) && unsignedInteger(pending.previousRewardPaid) && unsignedInteger(pending.previousRewardCredit) && BigInt(pending.previousRewardCredit) > 0n;
  return false;
}

export function amountLimit(rewardPool: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(rewardPool)) return 0n;
  const pool = BigInt(rewardPool);
  return pool > MAX_PRINCIPAL / 20n ? MAX_PRINCIPAL : pool * 20n;
}

export function parsePrincipal(value: string, rewardPool: string): string {
  if (!/^[1-9][0-9]*$/.test(value)) throw new Error('Enter a whole number of ugnot greater than zero.');
  const amount = BigInt(value);
  if (amount > MAX_PRINCIPAL) throw new Error('The amount exceeds the realm limit.');
  if (!/^(0|[1-9][0-9]*)$/.test(rewardPool) || amount > amountLimit(rewardPool)) throw new Error('The shared reward reserve cannot cover this deposit. Refresh the live reserve and choose a smaller amount.');
  return amount.toString();
}

export function publicAmount(value: string | bigint): string {
  const amount = BigInt(value);
  const sign = amount < 0n ? '-' : '';
  const absolute = amount < 0n ? -amount : amount;
  const fraction = (absolute % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return sign + (absolute / 1000n).toString() + (fraction ? '.' + fraction : '') + ' mGNOT';
}

export function buildMessage(address: string, action: WalletAction): AdenaMessage {
  if (!validAddress(address)) throw new Error('A valid Gno wallet address is required.');
  if (action.kind === 'originate') {
    const principal = parsePrincipal(action.principal, MAX_PRINCIPAL.toString());
    if (!/^[1-9][0-9]*$/.test(action.releaseAt) || BigInt(action.releaseAt) <= 0n) throw new Error('Choose a future release time.');
    return { type: '/vm.m_call', value: { caller: address, func: 'Originate', send: principal + 'ugnot', pkg_path: ONYX.exchangePath, args: [principal, action.releaseAt] } };
  }
  if (!validDepositId(action.depositId)) throw new Error('The deposit id is invalid. Refresh the public realm state.');
  return { type: '/vm.m_call', value: { caller: address, func: action.kind === 'claim-principal' ? 'ClaimPrincipal' : 'ClaimReward', send: '', pkg_path: ONYX.exchangePath, args: [action.depositId] } };
}

export function buildTransaction(address: string, action: WalletAction) {
  return { messages: [buildMessage(address, action)], networkInfo: { chainId: ONYX.chainId, rpcUrl: ONYX.rpcUrl } };
}

function decodeBase64(value: string): string {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function requestJson<T>(url: string, fetcher: typeof fetch): Promise<T> {
  const response = await fetcher(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('Onyx read failed (' + response.status + ').');
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object') throw new Error('Onyx returned an invalid response.');
  return body as T;
}

async function qrender<T>(path: string, fetcher: typeof fetch): Promise<T> {
  const url = new URL(ONYX.rpcUrl + '/abci_query');
  url.searchParams.set('path', '"vm/qrender"');
  url.searchParams.set('data', btoa(path + ':state'));
  const payload = await requestJson<{ result?: { response?: { ResponseBase?: { Error?: unknown; Data?: unknown } } }; error?: { message?: string } }>(url.toString(), fetcher);
  if (payload.error) throw new Error(payload.error.message || 'Onyx query failed.');
  const response = payload.result?.response?.ResponseBase;
  if (response?.Error) throw new Error('The deployed STANDBY realm is unavailable.');
  if (typeof response?.Data !== 'string' || !response.Data) throw new Error('Onyx returned no realm state.');
  try { return JSON.parse(decodeBase64(response.Data)) as T; }
  catch { throw new Error('Onyx returned unreadable realm state.'); }
}

export async function readLiveChain(fetcher: typeof fetch = fetch): Promise<LiveChain> {
  const [statusBody, realm, source] = await Promise.all([
    requestJson<{ result?: { node_info?: { network?: unknown }; sync_info?: { latest_block_height?: unknown; latest_block_time?: unknown; catching_up?: unknown } } }>(ONYX.rpcUrl + '/status', fetcher),
    qrender<RealmState>(ONYX.exchangePath, fetcher),
    qrender<SourceState>(ONYX.sourcePath, fetcher),
  ]);
  const result = statusBody.result;
  const network = result?.node_info?.network;
  const height = result?.sync_info?.latest_block_height;
  const blockTime = result?.sync_info?.latest_block_time;
  const catchingUp = result?.sync_info?.catching_up;
  if (network !== ONYX.chainId || typeof height !== 'string' || !/^[1-9][0-9]*$/.test(height) || typeof blockTime !== 'string' || !Number.isFinite(Date.parse(blockTime)) || typeof catchingUp !== 'boolean') {
    throw new Error('The RPC response does not match Onyx testnet.');
  }
  if (realm.schemaVersion !== 1 || !Array.isArray(realm.deposits) || source.schemaVersion !== 1 || !/^(0|[1-9][0-9]*)$/.test(source.rewardPool) || !/^(0|[1-9][0-9]*)$/.test(source.liability)) {
    throw new Error('The deployed STANDBY state has an unsupported format.');
  }
  for (const deposit of realm.deposits) {
    if (!deposit || !validDepositId(deposit.id) || deposit.sourceId !== deposit.id || !validAddress(deposit.beneficiary) || !/^(0|[1-9][0-9]*)$/.test(deposit.principal) || !/^[1-9][0-9]*$/.test(deposit.releaseAt) || typeof deposit.collected !== 'boolean' || ![deposit.reserve, deposit.paid, deposit.rewardCredit, deposit.rewardPaid].every(value => /^(0|[1-9][0-9]*)$/.test(value)) || !Array.isArray(deposit.positions) || deposit.positions.some(position => !position || !validAddress(position.owner) || !/^(0|[1-9][0-9]*)$/.test(position.amount))) {
      throw new Error('Onyx returned malformed deposit state. Writes are disabled until the public realm data can be checked.');
    }
  }
  return { network: { chainId: network, height, blockTime, catchingUp }, realm, source, observedAt: new Date().toISOString() };
}

export function walletResponseOk(response: AdenaResponse): boolean {
  return response?.status === 'success' && response.code === 0;
}

export function walletRequestRejected(response: AdenaResponse): boolean {
  return response?.status === 'failure' && response.code === 4000 && (response.type === 'TRANSACTION_REJECTED' || response.type === 'SIGN_REJECTED');
}

export function findOwnedDeposit(chain: LiveChain, address: string, previousIds: string[], principal: string, releaseAt: string): UserDeposit | undefined {
  const prior = new Set(previousIds);
  return chain.realm.deposits.find(deposit => !prior.has(deposit.id) && deposit.beneficiary === address && deposit.principal === principal && deposit.releaseAt === releaseAt);
}
