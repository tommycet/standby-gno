function timestamp(value: unknown): { milliseconds: number; nanosecondRemainder: number } | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts || Number(parts[1]) > 23 || Number(parts[2]) > 59 || Number(parts[3]) > 59) return undefined;
  const calendar = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0, 10) !== value.slice(0, 10)) return undefined;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? { milliseconds, nanosecondRemainder: Number((parts[4] ?? '').padEnd(9, '0').slice(3)) } : undefined;
}

// Bounded demo policy, not a finality guarantee: blocks <=120s old, observations
// <=30s old, either clock <=30s ahead. Archived data remains readable, not writable.
// Future comparisons keep nanoseconds on the relative delta, never the epoch.
// Age checks keep conservative millisecond flooring (age overestimated by <1ms).
export function chainWriteHealth(network: unknown, now = Date.now()): { ok: boolean; reason: string } {
  if (!Number.isFinite(now) || !network || typeof network !== 'object' || Array.isArray(network)) return { ok: false, reason: 'Chain sync information is unavailable or invalid.' };
  const status = network as Record<string, unknown>;
  if (status.catchingUp !== false) return { ok: false, reason: status.catchingUp === true ? 'Chain is catching up; writes are paused.' : 'Chain sync information is unavailable or invalid.' };
  if (typeof status.height !== 'string' || !/^[1-9][0-9]*$/.test(status.height)) return { ok: false, reason: 'Chain sync height is unavailable or invalid.' };
  const blockTime = timestamp(status.blockTime);
  const observedAt = timestamp(status.observedAt);
  if (!blockTime) return { ok: false, reason: 'Chain block time is unavailable or invalid.' };
  if (!observedAt) return { ok: false, reason: 'Chain observation time is unavailable or invalid.' };
  if (blockTime.milliseconds - now + blockTime.nanosecondRemainder / 1_000_000 > 30_000) return { ok: false, reason: 'Chain block time is more than 30 seconds in the future.' };
  if (observedAt.milliseconds - now + observedAt.nanosecondRemainder / 1_000_000 > 30_000) return { ok: false, reason: 'Chain observation time is more than 30 seconds in the future.' };
  if (now - blockTime.milliseconds > 120_000) return { ok: false, reason: 'Chain block is too old for demo writes (maximum 120 seconds).' };
  if (now - observedAt.milliseconds > 30_000) return { ok: false, reason: 'Chain observation is stale (maximum 30 seconds).' };
  return { ok: true, reason: '' };
}
