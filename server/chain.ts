import { readFile, appendFile, mkdir, open, rename, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { LOCAL, RPC, CHAIN_ID, key, rpc, status } from '../scripts/native.mjs';
import { observeCommitted, insertObservedReceipt, recordedReceiptHashes, type Submission } from './receipts.ts';
import { nativeCostAmount } from './native-cost.ts';
import { isCanonicalTransactionHeight } from '../shared/model.ts';
import type { RealmState, SourceState, Receipt } from '../shared/model.ts';

export async function config() {
  try { return JSON.parse(await readFile(resolve(LOCAL, 'config.json'), 'utf8')); }
  catch { throw new Error('Selected chain is not configured. Run chain:start (local) or onyx:prepare (public testnet).'); }
}

async function query(route: string, data?: string): Promise<string> {
  const result = await key(['query', route, ...(data ? ['-data', data] : []), '-remote', RPC]);
  if (result.code !== 0) throw new Error(result.text.slice(0, 1500));
  const marker = result.stdout.indexOf('data: ');
  if (marker < 0) throw new Error('Chain query returned no data.');
  return result.stdout.slice(marker + 6).trim();
}

export async function realmState(): Promise<RealmState> {
  const c = await config();
  const result = JSON.parse(await query('vm/qrender', `${c.realmPath}:state`));
  if (result.schemaVersion !== 1 || !Array.isArray(result.deposits) || !Array.isArray(result.batches)) throw new Error('Unsupported deployed realm state.');
  return result;
}
export async function sourceState(): Promise<SourceState> {
  const c = await config();
  const result = JSON.parse(await query('vm/qrender', `${c.sourcePath}:state`));
  if (result.schemaVersion !== 1 || !Array.isArray(result.deposits)) throw new Error('Unsupported deployed source state.');
  return result;
}

export async function bankBalance(address: string): Promise<string> {
  if (!/^g1[a-z0-9]{38,60}$/.test(address)) throw new Error('Invalid bank address.');
  const raw = await query(`bank/balances/${address}`);
  const value = JSON.parse(raw);
  const match = typeof value === 'string' ? value.match(/(?:^|,)([0-9]+)ugnot(?:,|$)/) : null;
  return match?.[1] ?? '0';
}

export async function chainStatus() { return status(); }

function totalTransactionCost(output: string): string | null {
  const records = output.split(/\r?\n/).filter(line => /TOTAL[ \t]+TX[ \t]+COST/i.test(line));
  if (records.length !== 1) return null;
  return nativeCostAmount(records[0].match(/^[ \t]*TOTAL TX COST:[ \t]+(0|[1-9][0-9]*)ugnot[ \t]*$/)?.[1]);
}

function transactionIdentity(output: string): { hash: string; height: string } | null {
  const hashes = output.split(/\r?\n/).filter(line => /\bTX[ \t]+HASH[ \t]*:/i.test(line));
  const heights = output.split(/\r?\n/).filter(line => /\bHEIGHT[ \t]*:/i.test(line));
  if (hashes.length !== 1 || heights.length !== 1) return null;
  const hash = hashes[0].match(/^[ \t]*TX HASH:[ \t]+([A-Za-z0-9+/]{43}=)[ \t]*$/)?.[1];
  const height = heights[0].match(/^[ \t]*HEIGHT:[ \t]+([0-9]+)[ \t]*$/)?.[1];
  if (!hash || !height || !isCanonicalTransactionHeight(height) || Buffer.from(hash, 'base64').toString('base64') !== hash) return null;
  return { hash, height };
}

type NativeCapture = { code: number | null; text: string; nativeOutputTruncated?: boolean; nativeIdentityOutput?: string };

function pendingNative(message: string, cause: unknown, identity?: { hash: string; height: string }, output?: string, nativeFailure?: unknown, capture?: NativeCapture): Error {
  const error = new Error(`${message} Receipt pending; do not resubmit the payment. Inspect transactions/cli.log and confirm writer exit before reconciliation.`, { cause });
  const sources = [cause, nativeFailure, capture].filter(value => value && typeof value === 'object') as Record<string, unknown>[];
  const nativeOutput = output ?? sources.map(source => source.nativeOutput).find(value => typeof value === 'string');
  if (typeof nativeOutput === 'string') Object.defineProperty(error, 'nativeOutput', { value: nativeOutput, enumerable: true });
  for (const name of ['nativeTerminationUnconfirmed', 'nativeChildPid', 'nativeOutputTruncated', 'nativeIdentityOutput'] as const) {
    const source = sources.find(candidate => Object.hasOwn(candidate, name));
    if (source) Object.defineProperty(error, name, { value: source[name], enumerable: true });
  }
  if (identity) {
    Object.defineProperty(error, 'transactionHash', { value: identity.hash, enumerable: true });
    Object.defineProperty(error, 'transactionHeight', { value: identity.height, enumerable: true });
  }
  return error;
}

export async function call(actor: string, realm: string, method: string, args: (string | number)[], send = '0', operation = method): Promise<Receipt> {
  const c = await config();
  if (!Object.hasOwn(c.accounts, actor)) throw new Error('Unknown configured demo signer.');
  let nativeFailure: unknown;
  let result: NativeCapture;
  try { result = await key(['maketx', 'call', '-home', resolve(LOCAL, 'keys'), '-insecure-password-stdin',
    '-chainid', CHAIN_ID, '-remote', RPC, '-pkgpath', realm, '-func', method,
    '-gas-fee', '100000ugnot', '-gas-wanted', '100000000', '-max-deposit', '100000000ugnot', '-simulate', 'skip',
    ...(send !== '0' ? ['-send', `${send}ugnot`] : []), ...args.flatMap(value => ['-args', String(value)]), actor], '\n');
  } catch (error) {
    nativeFailure = error;
    const captured = error as { nativeOutput?: unknown; nativeOutputTruncated?: unknown; nativeIdentityOutput?: unknown } | null;
    result = { code: null, text: typeof captured?.nativeOutput === 'string' ? captured.nativeOutput : '',
      nativeOutputTruncated: captured?.nativeOutputTruncated === true,
      ...(typeof captured?.nativeIdentityOutput === 'string' ? { nativeIdentityOutput: captured.nativeIdentityOutput } : {}) };
  }
  const identity = transactionIdentity(result.nativeIdentityOutput
    ?? (result.nativeOutputTruncated ? result.text.slice(0, result.text.lastIndexOf('\n') + 1) : result.text));
  const persistenceErrors: unknown[] = [];
  const logPath = resolve(LOCAL, 'transactions/cli.log');
  try { await mkdir(resolve(LOCAL, 'transactions'), { recursive: true }); } catch (error) { persistenceErrors.push(error); }
  try { await appendFile(logPath, `\n${operation} ${actor}\n${result.text}`); } catch (error) { persistenceErrors.push(error); }
  if (!identity) {
    const cause = persistenceErrors.length ? new AggregateError(persistenceErrors, 'Native output log persistence failed', { cause: nativeFailure }) : nativeFailure;
    throw pendingNative('Transaction identity unknown or ambiguous.', cause, undefined, result.text, nativeFailure, result);
  }
  const { hash, height } = identity;
  const submission: Submission = { hash, height, operation, actor: c.accounts[actor],
    fee: result.nativeOutputTruncated ? null : totalTransactionCost(result.nativeIdentityOutput ?? result.text),
    request: { realm, method, args: args.map(String), send }, cliOk: result.code === 0,
    ...(result.code !== 0 ? { error: result.text.match(/Data:\s*([^\n]+)/)?.[1] } : {}) };
  const submissionDirectory = resolve(LOCAL, 'transactions/submissions');
  const submissionPath = resolve(submissionDirectory, `${height}-${createHash('sha256').update(hash).digest('hex')}.json`);
  try { await mkdir(submissionDirectory, { recursive: true }); } catch (error) { persistenceErrors.push(error); }
  try { await persistSubmission(submissionPath, submission); } catch (error) { persistenceErrors.push(error); }
  if (persistenceErrors.length) {
    const cause = new AggregateError(persistenceErrors, `Native output/submission persistence failed for ${hash} at height ${height}`, { cause: nativeFailure });
    throw pendingNative(`Native output/submission persistence failed for ${hash} at height ${height}.`, cause, identity, result.text, nativeFailure, result);
  }
  if (result.code === null) throw pendingNative(`Native command rejected after reporting ${hash} at height ${height}.`, nativeFailure, identity, result.text, nativeFailure, result);
  try { return (await recordObserved(submission)).receipt; }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Receipt observation or persistence failed';
    throw pendingNative(message, error, identity, result.text, nativeFailure, result);
  }
}

async function persistSubmission(path: string, submission: Submission): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const file = await open(temporary, 'wx', 0o600);
  const errors: unknown[] = [];
  try { await file.writeFile(JSON.stringify(submission, null, 2)); await file.sync(); }
  catch (error) { errors.push(error); }
  try { await file.close(); } catch (error) { errors.push(error); }
  // Failed temp files stay available for diagnosis; nothing ever unlinks a name
  // it did not create. Readers only enumerate final .json submissions.
  if (errors.length) throw new AggregateError(errors, `Submission temporary write failed: ${temporary}`);
  await rename(temporary, path);
  const directory = await open(dirname(path), 'r');
  try { await directory.sync(); } finally { await directory.close(); }
}

function validatedSubmission(value: unknown): Submission {
  const s = value as Submission | null;
  if (!s || typeof s !== 'object' || Array.isArray(s)
    || typeof s.hash !== 'string' || Buffer.from(s.hash, 'base64').length !== 32 || Buffer.from(s.hash, 'base64').toString('base64') !== s.hash
    || nativeCostAmount(s.height) === null || s.height === '0'
    || typeof s.actor !== 'string' || !s.actor || typeof s.operation !== 'string' || !s.operation
    || typeof s.cliOk !== 'boolean' || (s.fee !== null && nativeCostAmount(s.fee) === null)
    || !s.request || typeof s.request !== 'object' || Array.isArray(s.request)
    || typeof s.request.realm !== 'string' || !s.request.realm || typeof s.request.method !== 'string' || !s.request.method
    || !Array.isArray(s.request.args) || !s.request.args.every(arg => typeof arg === 'string')
    || typeof s.request.send !== 'string' || !/^(0|[1-9][0-9]*)$/.test(s.request.send)
    || (s.error !== undefined && typeof s.error !== 'string')) throw new Error('Malformed submission record');
  return s;
}

async function recordObserved(submission: Submission): Promise<{receipt: Receipt; inserted: boolean}> {
  const observed = await observeCommitted(submission);
  let inserted: boolean;
  try { inserted = await insertObservedReceipt(resolve(LOCAL, 'transactions/receipts.jsonl'), observed); }
  catch (error) { throw new Error(`Receipt journal pending for ${submission.hash} at height ${submission.height}; do not resubmit the payment. ${error instanceof Error ? error.message : 'Journal unavailable'}`, {cause: error}); }
  return {receipt: observed.receipt, inserted};
}

export async function reconcileReceipts(): Promise<Receipt[]> {
  await status();
  const directory = resolve(LOCAL, 'transactions/submissions');
  const known = await recordedReceiptHashes(resolve(LOCAL, 'transactions/receipts.jsonl'));
  const recovered: Receipt[] = [];
  const errors: Error[] = [];
  for (const file of await readdir(directory)) {
    if (!file.endsWith('.json')) continue;
    let submission: Submission | undefined;
    try {
      submission = validatedSubmission(JSON.parse(await readFile(resolve(directory, file), 'utf8')));
      if (known.has(submission.hash)) continue;
      const observed = await recordObserved(submission);
      if (observed.inserted) recovered.push(observed.receipt);
      known.add(submission.hash);
    } catch (error) {
      const identity = submission ? { hash: submission.hash, height: submission.height } : undefined;
      const detail = submission && error instanceof Error ? error.message : 'Malformed or unreadable submission record.';
      errors.push(pendingNative(`Submission ${resolve(directory, file)}: ${detail}`, error, identity));
    }
  }
  if (errors.length) throw new AggregateError(errors, `Receipt reconciliation pending; do not resubmit the payment. ${errors.map(error => error.message).join('\n')}`);
  return recovered;
}
