import { readFile, open, lstat, unlink, rename } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { rpc } from '../scripts/native.mjs';
import { committedTransactionCostResult, nativeCostAmount } from './native-cost.ts';
import type { Receipt } from '../shared/model.ts';
export interface Submission { hash: string; height: string; operation: string; actor: string; fee: string | null; request: Receipt['request']; cliOk: boolean; error?: string }
type RpcRead = (path: string) => Promise<any>;
class UnknownTransactionCostError extends Error {}

function validatedTransfers(events: unknown): Receipt['transfers'] {
  if (events === null) return [];
  if (!Array.isArray(events) || events.length > 10000) throw new Error('Missing or malformed event list');
  const transfers: Receipt['transfers'] = [];
  let storage = 0n;
  for (const event of events) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event['@type'] !== 'string' || !event['@type']) throw new Error('Malformed typed event');
    const type = event['@type'];
    if (type === '/bank.TransferEvent') {
      if (Object.keys(event).some(key => !['@type', 'from', 'to', 'coins'].includes(key))
        || typeof event.from !== 'string' || !event.from || typeof event.to !== 'string' || !event.to
        || typeof event.coins !== 'string' || !event.coins) throw new Error('Malformed transfer event');
      const denoms = new Set<string>();
      for (const coin of event.coins.split(',')) {
        const match = coin.match(/^(0|[1-9][0-9]*)([a-zA-Z][a-zA-Z0-9/]*)$/);
        if (!match || nativeCostAmount(match[1]) === null || denoms.has(match[2])) throw new Error('Unsupported bank event coin');
        denoms.add(match[2]);
        transfers.push({from: event.from, to: event.to, amount: match[1], denom: match[2]});
      }
    } else if (type === '/tm.StorageDepositEvent' || type === '/tm.StorageUnlockEvent') {
      const deposit = type === '/tm.StorageDepositEvent';
      const allowed = ['@type', 'bytes_delta', 'pkg_path', ...(deposit ? ['fee_delta'] : ['fee_refund', 'refund_withheld'])];
      const raw = event.bytes_delta;
      const amount = (deposit ? event.fee_delta : event.fee_refund);
      if (Object.keys(event).some(key => !allowed.includes(key))
        || typeof raw !== 'string' || raw.length > 20 || !/^(0|-?[1-9][0-9]*)$/.test(raw)
        || BigInt(raw) < -(1n << 63n) || BigInt(raw) > (1n << 63n) - 1n
        || (deposit ? BigInt(raw) < 0n : BigInt(raw) > 0n)
        || typeof event.pkg_path !== 'string' || !event.pkg_path
        || typeof amount !== 'string' || !amount.endsWith('ugnot') || nativeCostAmount(amount.slice(0, -5)) === null
        || (!deposit && Object.hasOwn(event, 'refund_withheld') && typeof event.refund_withheld !== 'boolean')) throw new Error('Malformed storage event');
      storage += deposit ? BigInt(amount.slice(0, -5)) : event.refund_withheld === true ? 0n : -BigInt(amount.slice(0, -5));
      if (storage < -(1n << 63n) || storage > (1n << 63n) - 1n) throw new Error('Storage delta outside native int64');
    } else if (/storage/i.test(type) || ['fee_delta', 'fee_refund', 'refund_withheld', 'bytes_delta'].some(key => Object.hasOwn(event, key))) throw new Error('Unsupported storage-like event');
  }
  return transfers;
}
export async function observeCommitted(s: Submission, read: RpcRead = rpc, pause = async (ms: number) => new Promise(resolve => setTimeout(resolve, ms)), attempts = 8): Promise<{ receipt: Receipt; result: unknown; blockTime: string }> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { return await observeOnce(s, read); }
    catch (error) {
      if (error instanceof UnknownTransactionCostError) throw error;
      if (attempt + 1 === attempts) throw new Error(`Receipt lookup pending for ${s.hash} at height ${s.height}; do not resubmit the payment. Run receipt:reconcile after RPC recovery. ${error instanceof Error ? error.message : 'RPC unavailable'}`);
      await pause(Math.min(250 * 2 ** attempt, 2000));
    }
  }
  throw new Error('Receipt lookup requires at least one attempt.');
}
async function observeOnce(s: Submission, read: RpcRead): Promise<{ receipt: Receipt; result: unknown; blockTime: string }> {
  if (nativeCostAmount(s.height) === null || s.height === '0') throw new Error('Noncanonical requested height');
  const [block, results] = await Promise.all([read(`/block?height=${s.height}`), read(`/block_results?height=${s.height}`)]);
  if (block.block?.header?.height !== s.height || results.height !== s.height) throw new Error('RPC response height mismatch');
  const txs: unknown = block.block?.data?.txs;
  const delivered: unknown = results.results?.deliver_tx;
  if (!Array.isArray(txs) || !Array.isArray(delivered) || txs.length !== delivered.length) throw new Error('Block/result cardinality mismatch');
  if (!txs.every(bytes => typeof bytes === 'string' && bytes.length > 0 && Buffer.from(bytes, 'base64').toString('base64') === bytes)
    || !delivered.every(row => row && typeof row === 'object' && row.ResponseBase && typeof row.ResponseBase === 'object')) throw new Error('Incomplete block/result evidence');
  const indexes = txs.flatMap((bytes, index) => createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('base64') === s.hash ? [index] : []);
  if (indexes.length !== 1) throw new Error('Submitted hash is absent or ambiguous in the named block.');
  const index = indexes[0];
  const committed = delivered[index];
  if (!committed) throw new Error('Committed transaction result unavailable.');
  const base = committed.ResponseBase;
  if (!Object.hasOwn(base, 'Error') || (base.Error !== null && (typeof base.Error !== 'object' || Array.isArray(base.Error)))) throw new Error('Missing or malformed committed outcome');
  const ok = base.Error === null;
  let transfers: Receipt['transfers'];
  try { transfers = validatedTransfers(base.Events); }
  catch (error) { throw new UnknownTransactionCostError(`Transaction ${s.hash} at height ${s.height} committed ${ok ? 'successfully' : 'with failure'}; total transaction cost unknown due to incomplete event evidence. Receipt pending; do not resubmit the payment. ${error instanceof Error ? error.message : 'Malformed events'}`); }
  const recovered = committedTransactionCostResult(Buffer.from(txs[index], 'base64'), Object.hasOwn(base, 'Events') ? base.Events : undefined);
  const recorded = nativeCostAmount(s.fee);
  if (recovered.kind === 'invalid') throw new UnknownTransactionCostError(`Transaction ${s.hash} at height ${s.height} committed ${ok ? 'successfully' : 'with failure'}; total transaction cost unknown because decoded evidence is invalid. Receipt pending; do not resubmit the payment. ${recovered.reason}`);
  if (recovered.kind === 'available' && recorded !== null && recovered.amount !== recorded) throw new UnknownTransactionCostError(`Transaction ${s.hash} at height ${s.height} committed ${ok ? 'successfully' : 'with failure'}; total transaction cost conflict between recorded CLI total and signed-byte/event recovery. Receipt pending; do not resubmit the payment. Inspect both cost sources before running receipt:reconcile.`);
  const fee = recovered.kind === 'available' ? recovered.amount : recorded;
  if (fee === null) throw new UnknownTransactionCostError(`Transaction ${s.hash} at height ${s.height} committed ${ok ? 'successfully' : 'with failure'}; total transaction cost unknown. Receipt pending; do not resubmit the payment. Restore verified signed-byte/event evidence or a complete cost record before running receipt:reconcile.`);
  return { receipt: { hash: s.hash, height: s.height, operation: s.operation, actor: s.actor, fee, request: s.request, ok, transfers,
    ...(!ok ? { error: s.error ?? base.Log ?? 'Chain rejected operation' } : {}) }, result: committed, blockTime: block.block.header.time };
}

export async function recordedReceiptHashes(path: string): Promise<Set<string>> {
  try {
    const text = await readFile(path, 'utf8');
    return new Set(text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line).hash));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }
}

export async function insertObservedReceipt(path: string, observed: Awaited<ReturnType<typeof observeCommitted>>): Promise<boolean> {
  const lockPath = `${path}.lock`;
  let lock;
  for (let attempt = 0; attempt < 50; attempt++) {
    try { lock = await open(lockPath, 'wx', 0o600); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (attempt === 49) throw new Error('Receipt journal locked; receipt pending; do not resubmit. Confirm the journal writer has exited before manually clearing its lock.');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  if (!lock) throw new Error('Receipt journal lock unavailable; do not resubmit.');
  const identity = await lock.stat({ bigint: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid }));
    await lock.sync();
    // Re-read under the exclusive cross-process lock; a preloaded set is only a hint.
    if ((await recordedReceiptHashes(path)).has(observed.receipt.hash)) return false;
    const previous = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
    const row = JSON.stringify({ ...observed.receipt, blockTime: observed.blockTime, result: observed.result });
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(previous + (previous && !previous.endsWith('\n') ? '\n' : '') + row + '\n'); await file.sync(); }
    finally { await file.close(); }
    // Atomic replacement keeps interrupted writes out of the JSONL seen by existing readers.
    await rename(temporary, path);
    return true;
  } finally {
    try { await unlink(temporary); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    finally {
      try {
        const current = await lstat(lockPath, { bigint: true });
        if (current.dev !== identity.dev || current.ino !== identity.ino) throw new Error('Receipt journal lock changed; manual inspection required; do not resubmit.');
        await unlink(lockPath);
      } finally { await lock.close(); }
    }
  }
}
