import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { committedTransactionCost } from '../server/native-cost.ts';

const EXPECTED_VERIFICATION_SHA256 = '5b36141a32031395c74bc4da1a9776b340c2794b000a29c6a5c84dc11f84aa0d';
const HEX_SHA256 = /^[0-9a-f]{64}$/;
const TX_HASH = /^[A-Za-z0-9+/]{43}=$/;

export type DeploymentArchiveReader = (relativePath: string) => Promise<Uint8Array>

export interface DeploymentFeeRecord {
  operation: string;
  height: string;
  index: number;
  transactionHash: string;
  transactionBytes: number;
  transactionSha256: string;
  committedOutcome: 'success';
  blockPath: string;
  blockSha256: string;
  resultsPath: string;
  resultsSha256: string;
  nativeFee: string | null;
}

export interface DeploymentCostReport {
  status: 'complete' | 'incomplete';
  chainId: 'onyx-1';
  verification: { path: string; sha256: string; verifiedAt: string };
  method: string;
  records: DeploymentFeeRecord[];
  knownDeploymentNativeFees: string;
  deploymentNativeFees: string | null;
  missingCosts: string[];
  evidenceLimit: string;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function json(bytes: Uint8Array, label: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error(`${label} is not valid UTF-8 JSON`); }
  return object(value, label);
}

function height(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) throw new Error(`${label} must be a canonical positive block height`);
  return value;
}

function canonicalTxHash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !TX_HASH.test(value)) throw new Error(`${label} must be a canonical base64 SHA-256 hash`);
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== value) throw new Error(`${label} must be a canonical base64 SHA-256 hash`);
  return value;
}

function responseEvents(value: unknown, label: string): unknown[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 10_000) throw new Error(`${label} must be null or a bounded event array`);
  for (const [index, event] of value.entries()) {
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof (event as Record<string, unknown>)['@type'] !== 'string') {
      throw new Error(`${label}[${index}] must be a typed event`);
    }
  }
  return value;
}

function rawResponseIndex(value: unknown): Map<string, string> {
  if (!Array.isArray(value)) throw new Error('verification.rawResponses must be an array');
  const paths = new Map<string, string>();
  for (const [index, item] of value.entries()) {
    const row = object(item, `verification.rawResponses[${index}]`);
    if (typeof row.file !== 'string') throw new Error(`verification.rawResponses[${index}].file is not a supported archive path`);
    const rawFile = row.file;
    const fileName = rawFile.startsWith('blocks/') && rawFile.endsWith('.json')
      ? rawFile.slice('blocks/'.length, -'.json'.length) : '';
    const separator = fileName.lastIndexOf('-');
    if (separator < 1 || !/^[1-9][0-9]{0,15}$/.test(fileName.slice(0, separator))
      || !['block', 'results'].includes(fileName.slice(separator + 1))) {
      throw new Error(`verification.rawResponses[${index}].file is not a supported archive path`);
    }
    if (typeof row.sha256 !== 'string' || !HEX_SHA256.test(row.sha256)) throw new Error(`verification.rawResponses[${index}].sha256 is invalid`);
    if (paths.has(rawFile)) throw new Error(`Duplicate raw response path ${rawFile}`);
    paths.set(rawFile, row.sha256);
  }
  return paths;
}

/** Validates archived deployment records using only supplied bytes; it never accesses a network. */
export async function buildDeploymentCostReport(options: {
  verificationBytes: Uint8Array;
  verificationPath: string;
  readArchiveInput: DeploymentArchiveReader;
  expectedVerificationSha256?: string;
}): Promise<DeploymentCostReport> {
  const verificationSha = sha256(options.verificationBytes);
  if (options.expectedVerificationSha256 && verificationSha !== options.expectedVerificationSha256) {
    throw new Error('Deployment verification metadata SHA-256 does not match the pinned archive');
  }
  const verification = json(options.verificationBytes, 'Deployment verification metadata');
  if (verification.chainId !== 'onyx-1' || verification.sourceManifestVerified !== true || typeof verification.verifiedAt !== 'string' || typeof verification.method !== 'string') {
    throw new Error('Deployment verification metadata is incomplete or for an unsupported chain');
  }
  if (!Array.isArray(verification.transactions)) throw new Error('verification.transactions must be an array');
  const rawResponses = rawResponseIndex(verification.rawResponses);
  const identities = new Set<string>();
  const hashes = new Set<string>();
  const allRows = verification.transactions.map((item, index) => {
    const row = object(item, `verification.transactions[${index}]`);
    const rowHeight = height(row.height, `transactions[${index}].height`);
    if (!Number.isSafeInteger(row.index) || (row.index as number) < 0) throw new Error(`transactions[${index}].index must be a nonnegative safe integer`);
    if (typeof row.operation !== 'string' || !row.operation.length || typeof row.ok !== 'boolean') throw new Error(`transactions[${index}] is missing operation or committed outcome`);
    const hash = canonicalTxHash(row.hash, `transactions[${index}].hash`);
    const identity = `${rowHeight}:${row.index}`;
    if (identities.has(identity) || hashes.has(hash)) throw new Error(`Duplicate archived transaction identity ${identity}`);
    identities.add(identity); hashes.add(hash);
    return { operation: row.operation, height: rowHeight, index: row.index as number, hash, ok: row.ok };
  });
  const deployments = allRows.filter(row => row.operation.startsWith('deploy-'));
  if (!deployments.length) throw new Error('Deployment archive has no recorded deployment transactions');

  const records: DeploymentFeeRecord[] = [];
  for (const deployment of deployments) {
    if (!deployment.ok) throw new Error(`Deployment ${deployment.operation} is not recorded as successful`);
    const blockPath = `blocks/${deployment.height}-block.json`;
    const resultsPath = `blocks/${deployment.height}-results.json`;
    const blockExpectedSha = rawResponses.get(blockPath), resultsExpectedSha = rawResponses.get(resultsPath);
    if (!blockExpectedSha || !resultsExpectedSha) throw new Error(`Deployment ${deployment.operation} is missing indexed block or result evidence`);
    const [blockBytes, resultsBytes] = await Promise.all([options.readArchiveInput(blockPath), options.readArchiveInput(resultsPath)]);
    const blockSha = sha256(blockBytes), resultsSha = sha256(resultsBytes);
    if (blockSha !== blockExpectedSha || resultsSha !== resultsExpectedSha) throw new Error(`Archived response hash mismatch for ${deployment.operation}`);
    const blockDocument = json(blockBytes, blockPath), resultsDocument = json(resultsBytes, resultsPath);
    const blockResult = object(blockDocument.result, `${blockPath}.result`);
    const block = object(blockResult.block, `${blockPath}.result.block`);
    const blockMeta = object(blockResult.block_meta, `${blockPath}.result.block_meta`);
    const header = object(block.header, `${blockPath}.result.block.header`);
    const metaHeader = object(blockMeta.header, `${blockPath}.result.block_meta.header`);
    if (height(header.height, `${blockPath}.block.header.height`) !== deployment.height || height(metaHeader.height, `${blockPath}.block_meta.header.height`) !== deployment.height) {
      throw new Error(`Archived block height mismatch for ${deployment.operation}`);
    }
    const data = object(block.data, `${blockPath}.result.block.data`);
    if (!Array.isArray(data.txs) || deployment.index >= data.txs.length) throw new Error(`Archived transaction index is absent for ${deployment.operation}`);
    const encodedTx = data.txs[deployment.index];
    if (typeof encodedTx !== 'string') throw new Error(`Archived transaction bytes are malformed for ${deployment.operation}`);
    const signedBytes = Buffer.from(encodedTx, 'base64');
    if (!signedBytes.length || signedBytes.toString('base64') !== encodedTx) {
      throw new Error(`Signed transaction hash mismatch for ${deployment.operation}`);
    }
    const transactionSha = sha256(signedBytes);
    if (Buffer.from(transactionSha, 'hex').toString('base64') !== deployment.hash) throw new Error(`Signed transaction hash mismatch for ${deployment.operation}`);

    const resultsRoot = object(resultsDocument.result, `${resultsPath}.result`);
    if (height(resultsRoot.height, `${resultsPath}.result.height`) !== deployment.height) throw new Error(`Archived result height mismatch for ${deployment.operation}`);
    const resultSet = object(resultsRoot.results, `${resultsPath}.result.results`);
    if (!Array.isArray(resultSet.deliver_tx) || resultSet.deliver_tx.length !== data.txs.length || deployment.index >= resultSet.deliver_tx.length) {
      throw new Error(`Committed result index is absent or misaligned for ${deployment.operation}`);
    }
    const delivery = object(resultSet.deliver_tx[deployment.index], `${resultsPath}.deliver_tx[${deployment.index}]`);
    const responseBase = object(delivery.ResponseBase, `${resultsPath}.deliver_tx[${deployment.index}].ResponseBase`);
    if (responseBase.Error !== null || typeof responseBase.Log !== 'string' || !/(^|,)success:true(,|$)/.test(responseBase.Log)) {
      throw new Error(`Archived committed outcome is not successful for ${deployment.operation}`);
    }
    const events = responseEvents(responseBase.Events, `${resultsPath}.deliver_tx[${deployment.index}].Events`);
    const nativeFee = committedTransactionCost(signedBytes, events);
    records.push({
      operation: deployment.operation, height: deployment.height, index: deployment.index, transactionHash: deployment.hash,
      transactionBytes: signedBytes.length, transactionSha256: transactionSha, committedOutcome: 'success',
      blockPath, blockSha256: blockSha, resultsPath, resultsSha256: resultsSha, nativeFee,
    });
  }
  const known = records.reduce((sum, record) => sum + (record.nativeFee === null ? 0n : BigInt(record.nativeFee)), 0n);
  const missingCosts = records.filter(record => record.nativeFee === null).map(record => `deployment fee could not be decoded for ${record.operation} at ${record.height}:${record.index}`);
  const complete = missingCosts.length === 0;
  return {
    status: complete ? 'complete' : 'incomplete', chainId: 'onyx-1',
    verification: { path: options.verificationPath, sha256: verificationSha, verifiedAt: verification.verifiedAt },
    method: verification.method, records, knownDeploymentNativeFees: known.toString(),
    deploymentNativeFees: complete ? known.toString() : null, missingCosts,
    evidenceLimit: 'Archived RPC responses and signed bytes are cross-checked locally; this is not an independent consensus or light-client proof.',
  };
}

/** Reads only the pinned public archive shipped with this source tree. */
export async function loadPublicDeploymentCosts(): Promise<DeploymentCostReport> {
  const archiveRoot = resolve(import.meta.dirname, '../research/final-qa/public-deployment');
  const verificationPath = resolve(archiveRoot, 'verification.json');
  const verificationBytes = await readFile(verificationPath);
  return buildDeploymentCostReport({
    verificationBytes, verificationPath: 'research/final-qa/public-deployment/verification.json',
    expectedVerificationSha256: EXPECTED_VERIFICATION_SHA256,
    readArchiveInput: async relativePath => readFile(resolve(archiveRoot, relativePath)),
  });
}
