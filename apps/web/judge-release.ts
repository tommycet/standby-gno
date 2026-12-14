import { acceptEvidence, type AcceptedEvidence } from './judge-evidence.ts';

// Publisher archive identity, not independent consensus verification or live state.
export const JUDGE_HASHES = Object.freeze({
  flow: '93149680c9caa7dde58f7817e46a9a9d36e6c276fb91eb7bb60048d03dc109c6',
  verification: '5b36141a32031395c74bc4da1a9776b340c2794b000a29c6a5c84dc11f84aa0d',
});
async function digest(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function readJudgeRelease(flowBytes: ArrayBuffer, verificationBytes: ArrayBuffer): Promise<AcceptedEvidence> {
  const [flowHash, verificationHash] = await Promise.all([digest(flowBytes), digest(verificationBytes)]);
  if (flowHash !== JUDGE_HASHES.flow || verificationHash !== JUDGE_HASHES.verification) throw new Error('Recorded evidence does not match the pinned release. No outcome is accepted.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return acceptEvidence(JSON.parse(decoder.decode(flowBytes)), JSON.parse(decoder.decode(verificationBytes)));
}
export function milli(value: bigint | string): string {
  const raw = BigInt(value), absolute = raw < 0n ? -raw : raw;
  const fraction = (absolute % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${raw < 0n ? '-' : ''}${absolute / 1000n}${fraction ? `.${fraction}` : ''}`;
}
