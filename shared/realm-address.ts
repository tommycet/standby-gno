import { createHash } from 'node:crypto';

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

// Pinned Gno: gnolang/misc.go DerivePkgBech32Addr -> crypto.AddressFromPreimage
// -> first 20 SHA-256 bytes; tm2/pkg/bech32 uses 8-to-5 bits and Bech32 (xor 1).
// This intentionally supports ordinary gno.land realms only, never run/sub-realm paths.
export function realmPackageAddress(realmPath: string): string {
  if (typeof realmPath !== 'string' ||
      !/^gno\.land\/r\/[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*(?:\/[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*)*$/.test(realmPath) ||
      realmPath.endsWith('_test')) {
    throw new Error('Unsupported realm path: expected an ordinary gno.land/r realm without traversal or run addressing.');
  }
  const bytes = createHash('sha256').update(`pkgPath:${realmPath}`, 'utf8').digest().subarray(0, 20);
  const words: number[] = [];
  let accumulator = 0, bits = 0;
  for (const byte of bytes) {
    accumulator = ((accumulator << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((accumulator >>> bits) & 31);
    }
  }
  if (bits) words.push((accumulator << (5 - bits)) & 31);
  // HRP expansion for the runtime's address prefix "g": high bits, zero, low bits.
  let checksum = 1;
  for (const word of [3, 0, 7, ...words, 0, 0, 0, 0, 0, 0]) {
    const high = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ word;
    for (let i = 0; i < GENERATORS.length; i++) if ((high >>> i) & 1) checksum ^= GENERATORS[i];
  }
  checksum ^= 1;
  const suffix = Array.from({ length: 6 }, (_, i) => CHARSET[(checksum >>> (5 * (5 - i))) & 31]).join('');
  return `g1${words.map(word => CHARSET[word]).join('')}${suffix}`;
}
