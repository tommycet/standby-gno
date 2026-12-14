const MAX_TX_BYTES = 1024 * 1024;
const INT64_MAX = (1n << 63n) - 1n;

export type CommittedCostResult =
  | { kind: 'available'; amount: string }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'invalid'; reason: string };

class UnsupportedNativeCostError extends Error {}

export function nativeCostAmount(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 19 && /^(0|[1-9][0-9]*)$/.test(value)
    && BigInt(value) <= INT64_MAX ? value : null;
}

function int64(value: bigint): bigint {
  if (value < -INT64_MAX - 1n || value > INT64_MAX) throw new Error('Outside native int64 range');
  return value;
}

function coin(value: unknown): bigint {
  const match = typeof value === 'string' ? value.match(/^(0|[1-9][0-9]*)([a-zA-Z][a-zA-Z0-9/]*)$/) : null;
  // Invalid amounts must never become fallback-eligible by changing the denom.
  if (!match || nativeCostAmount(match[1]) === null) throw new Error('Malformed or out-of-range native coin');
  if (match[2] !== 'ugnot') {
    if (match[2].endsWith('ugnot')) throw new Error('Malformed native coin');
    throw new UnsupportedNativeCostError('Unsupported native denomination');
  }
  return BigInt(match[1]);
}

// Restricted to pinned std.proto Tx/Fee framing; message/signature contents stay opaque.
function fields(bytes: Uint8Array, visit: (field: number, wire: number, value: Uint8Array | bigint) => void, knownFields: ReadonlySet<number> = new Set()) {
  let offset = 0;
  let unsupported: string | undefined;
  function checkedVisit(field: number, wire: number, value: Uint8Array | bigint) {
    try { visit(field, wire, value); }
    catch (error) {
      if (!(error instanceof UnsupportedNativeCostError)) throw error;
      // A bounded extension cannot hide a later malformed or contradictory field.
      unsupported ??= error.message;
    }
  }
  function variable(): bigint {
    let value = 0n;
    for (let i = 0; i < 10; i++) {
      if (offset >= bytes.length) throw new Error('Truncated varint');
      const byte = bytes[offset++];
      if (i === 9 && byte > 1) throw new Error('Varint overflow');
      value |= BigInt(byte & 127) << BigInt(i * 7);
      if (byte < 128) {
        if (i > 0 && byte === 0) throw new Error('Noncanonical varint');
        return value;
      }
    }
    throw new Error('Unterminated varint');
  }
  while (offset < bytes.length) {
    const tag = variable();
    const field = Number(tag >> 3n), wire = Number(tag & 7n);
    if (field < 1 || field > 0x1fffffff) throw new Error('Invalid field number');
    if (wire === 0) checkedVisit(field, wire, variable());
    else if (wire === 2) {
      const length = variable();
      if (length > BigInt(bytes.length - offset)) throw new Error('Truncated field');
      const end = offset + Number(length);
      checkedVisit(field, wire, bytes.subarray(offset, end));
      offset = end;
    } else if (wire === 1 || wire === 5) {
      const length = wire === 1 ? 8 : 4;
      if (bytes.length - offset < length) throw new Error('Truncated fixed-width field');
      const end = offset + length;
      checkedVisit(field, wire, bytes.subarray(offset, end));
      offset = end;
    } else if (wire === 3 || wire === 4) {
      if (knownFields.has(field)) throw new Error('Malformed known field group');
      // Pinned proto3 Tx/Fee writers emit no groups. Even a balanced group is
      // outside this framing, rather than a bounded extension eligible for fallback.
      throw new Error('Invalid protobuf group framing');
    } else throw new Error('Invalid wire type');
  }
  return unsupported;
}

function signedGasFee(bytes: Uint8Array): { amount: bigint | undefined; unsupported: string | undefined } {
  if (!bytes.length || bytes.length > MAX_TX_BYTES) throw new UnsupportedNativeCostError('Unsupported transaction size');
  let feeBytes: Uint8Array | undefined;
  let messages = 0, signatures = 0, memos = 0;
  const unsupportedTx = fields(bytes, (field, wire, value) => {
    if (wire !== 2 || typeof value === 'bigint') throw new Error('Unexpected Tx field encoding');
    switch (field) {
      case 1: if (!value.length) throw new Error('Empty message'); messages++; break;
      case 2: if (feeBytes) throw new Error('Duplicate Tx fee'); feeBytes = value; break;
      case 3: if (!value.length) throw new Error('Empty signature'); signatures++; break;
      case 4: if (++memos > 1) throw new Error('Duplicate memo'); break;
      default: throw new UnsupportedNativeCostError('Unsupported Tx field');
    }
  }, new Set([1, 2, 3, 4]));
  if (!feeBytes || !messages || !signatures) throw new Error('Incomplete signed Tx framing');
  let fee: bigint | undefined;
  let gasWantedSeen = false, feeSeen = false;
  const unsupportedFee = fields(feeBytes, (field, wire, value) => {
    if (field === 1 && wire === 0 && typeof value === 'bigint') {
      if (gasWantedSeen || (value & 1n)) throw new Error('Duplicate or negative gas wanted');
      int64(value >> 1n);
      gasWantedSeen = true;
    } else if (field === 2 && wire === 2 && typeof value !== 'bigint') {
      if (feeSeen || value.length > 24) throw new Error('Duplicate or oversized gas fee');
      feeSeen = true;
      fee = coin(new TextDecoder('utf-8', { fatal: true }).decode(value));
    } else if (field !== 1 && field !== 2) throw new UnsupportedNativeCostError('Unsupported Fee field');
    else throw new Error('Malformed known Fee field');
  }, new Set([1, 2]));
  if (!feeSeen) throw new Error('Missing signed gas fee');
  return { amount: fee, unsupported: unsupportedTx ?? unsupportedFee };
}

function storageDelta(events: unknown): bigint {
  // Pinned amino emits a nil []Event as explicit null; undefined is missing evidence.
  if (events === null) return 0n;
  if (!Array.isArray(events) || events.length > 10000) throw new Error('Missing or malformed event list');
  let delta = 0n;
  for (const event of events) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event['@type'] !== 'string') throw new Error('Malformed typed event');
    const type: string = event['@type'];
    const deposit = type === '/tm.StorageDepositEvent', unlock = type === '/tm.StorageUnlockEvent';
    if (!deposit && !unlock) {
      if (/storage/i.test(type) || ['fee_delta', 'fee_refund', 'refund_withheld', 'bytes_delta'].some(key => Object.hasOwn(event, key))) throw new Error('Unsupported storage-like event');
      continue;
    }
    const allowed = ['@type', 'bytes_delta', 'pkg_path', ...(deposit ? ['fee_delta'] : ['fee_refund', 'refund_withheld'])];
    if (Object.keys(event).some(key => !allowed.includes(key))) throw new Error('Ambiguous storage event');
    if (typeof event.bytes_delta !== 'string' || event.bytes_delta.length > 20 || !/^(0|-?[1-9][0-9]*)$/.test(event.bytes_delta)) throw new Error('Invalid storage byte delta');
    const bytes = int64(BigInt(event.bytes_delta));
    if ((deposit && bytes < 0n) || (unlock && bytes > 0n) || typeof event.pkg_path !== 'string' || !event.pkg_path.length) throw new Error('Incomplete storage event');
    const amount = coin(deposit ? event.fee_delta : event.fee_refund);
    if (unlock && Object.hasOwn(event, 'refund_withheld') && typeof event.refund_withheld !== 'boolean') throw new Error('Invalid refund flag');
    // An omitted bool is native Go/amino false; only true withholds the refund.
    delta = int64(delta + (deposit ? amount : event.refund_withheld === true ? 0n : -amount));
  }
  return delta;
}

export function committedTransactionCostResult(signedBytes: Uint8Array, events: unknown): CommittedCostResult {
  let delta: bigint;
  try { delta = storageDelta(events); }
  catch (error) {
    return { kind: 'invalid', reason: error instanceof Error ? error.message : 'Malformed storage evidence' };
  }
  try {
    const gas = signedGasFee(signedBytes);
    if (gas.amount === undefined) {
      return delta === 0n
        ? { kind: 'unsupported', reason: gas.unsupported ?? 'Unsupported signed gas fee' }
        : { kind: 'invalid', reason: 'Cannot validate storage total against unsupported signed gas fee' };
    }
    const total = int64(gas.amount + delta);
    if (total < 0n) return { kind: 'invalid', reason: 'Negative total transaction cost' };
    if (gas.unsupported) return { kind: 'unsupported', reason: gas.unsupported };
    return { kind: 'available', amount: total.toString() };
  } catch (error) {
    if (error instanceof UnsupportedNativeCostError && delta === 0n) return { kind: 'unsupported', reason: error.message };
    return { kind: 'invalid', reason: error instanceof Error ? error.message : 'Malformed transaction cost evidence' };
  }
}

export function committedTransactionCost(signedBytes: Uint8Array, events: unknown): string | null {
  const result = committedTransactionCostResult(signedBytes, events);
  return result.kind === 'available' ? result.amount : null;
}
