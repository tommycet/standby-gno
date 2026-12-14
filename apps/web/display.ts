import { formatGnot } from '../../shared/model.ts';

export type DisplayDenom = 'GNOT' | 'mGNOT';
type DisplayNetwork = { environment: 'local' | 'testnet'; signerMode: string; displayDenom?: DisplayDenom };

/** Display conversion only. Source state, signed arguments and receipts remain ugnot. */
export function displayFor(network: DisplayNetwork) {
  const denom = network.displayDenom ?? 'GNOT';
  const scale = denom === 'mGNOT' ? 1000n : 1n;
  const money = (value = '0') => formatGnot((BigInt(value) * scale).toString(), 6);
  const exactMoney = (value: string) => {
    const amount = BigInt(value) * scale;
    const sign = amount < 0n ? '-' : '';
    const absolute = amount < 0n ? -amount : amount;
    return `${sign}${absolute / 1_000_000n}.${(absolute % 1_000_000n).toString().padStart(6, '0')}`;
  };
  const story = (value: string) => `${value}${denom === 'mGNOT' ? ' mGNOT' : ''}`;
  const signerLabel = network.signerMode === 'wallet' ? 'wallet signer' : network.environment === 'testnet' ? 'testnet demo key' : 'local test key';
  return { denom, money, exactMoney, story, signerLabel };
}
