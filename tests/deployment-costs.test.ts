import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { buildDeploymentCostReport } from '../shared/deployment-costs.ts';

const root = resolve(import.meta.dirname, '..');
const analyzer = resolve(root, 'scripts/analyze-economics.mjs');
const archive = resolve(root, 'research/final-qa/public-deployment');
const verificationPath = resolve(archive, 'verification.json');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const canonicalVerificationBytes = await readFile(verificationPath);
const canonicalVerification = JSON.parse(canonicalVerificationBytes.toString('utf8')) as Record<string, any>;

function clonedVerification(): Record<string, any> {
  return structuredClone(canonicalVerification);
}

function reader(overrides = new Map<string, Uint8Array>()) {
  return async (relativePath: string) => overrides.get(relativePath) ?? readFile(resolve(archive, relativePath));
}

function build(verification: Record<string, any>, overrides = new Map<string, Uint8Array>()) {
  return buildDeploymentCostReport({
    verificationBytes: Buffer.from(JSON.stringify(verification)),
    verificationPath: 'research/final-qa/public-deployment/verification.json',
    readArchiveInput: reader(overrides),
  });
}

async function mutateRawResponse(
  verification: Record<string, any>, overrides: Map<string, Uint8Array>, relativePath: string,
  mutate: (document: Record<string, any>) => void, updateRecordedHash = true,
) {
  const document = JSON.parse((await readFile(resolve(archive, relativePath))).toString('utf8')) as Record<string, any>;
  mutate(document);
  const bytes = Buffer.from(JSON.stringify(document));
  overrides.set(relativePath, bytes);
  if (updateRecordedHash) {
    const record = verification.rawResponses.find((row: Record<string, unknown>) => row.file === relativePath);
    assert.ok(record, `archive metadata has a hash for ${relativePath}`);
    record.sha256 = sha256(bytes);
  }
}

test('implicit public archive adds verified deployment fees without changing the 21 flow receipts', () => {
  const run = spawnSync(process.execPath, [analyzer], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ledger.receipts.length, 21);
  assert.equal(report.ledger.totalNativeFees, '4543500');
  assert.equal(report.flowNativeFees, '4543500');
  assert.equal(report.deploymentNativeFees, '2000000');
  assert.equal(report.knownCombinedNativeFees, '6543500');
  assert.equal(report.costCoverage.allCostProfit, null);
  assert.deepEqual(report.missingCosts, ['account creation', 'external wallet funding', 'unrecorded sponsor costs']);
  assert.equal(report.deploymentCosts.records.length, 2);
  assert.deepEqual(report.deploymentCosts.records.map((row: Record<string, unknown>) => row.nativeFee), ['1000000', '1000000']);
});

// Offline controls run the unchanged CLI in disposable trees, preserving retained archive bytes.
async function runDefaultFlowControl(flowBytes: Uint8Array) {
  const retainedPath = resolve(root, 'research/final-qa/flow-evidence-onyx.json');
  const retainedSha = sha256(await readFile(retainedPath));
  const controlRoot = await mkdtemp(resolve(root, '.deployment-identity-control-'));
  try {
    for (const path of [
      'package.json', 'scripts/analyze-economics.mjs', 'shared/economics.ts',
      'shared/flow-consistency.ts', 'shared/model.ts', 'shared/realm-address.ts',
      'shared/deployment-costs.ts', 'server/native-cost.ts',
      'research/final-qa/public-deployment/verification.json',
      'research/final-qa/public-deployment/blocks/1695884-block.json',
      'research/final-qa/public-deployment/blocks/1695884-results.json',
      'research/final-qa/public-deployment/blocks/1695891-block.json',
      'research/final-qa/public-deployment/blocks/1695891-results.json',
    ]) {
      const destination = resolve(controlRoot, path);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(resolve(root, path), destination);
    }
    await writeFile(resolve(controlRoot, 'research/final-qa/flow-evidence-onyx.json'), flowBytes);
    assert.equal(sha256(await readFile(resolve(controlRoot, 'scripts/analyze-economics.mjs'))), sha256(await readFile(analyzer)));
    return spawnSync(process.execPath, [resolve(controlRoot, 'scripts/analyze-economics.mjs')], {
      cwd: controlRoot, encoding: 'utf8', timeout: 10_000,
    });
  } finally {
    await rm(controlRoot, { recursive: true, force: true });
    assert.equal(sha256(await readFile(retainedPath)), retainedSha);
  }
}

for (const input of ['authentic local bytes', 'byte-changed public bytes']) {
  test('implicit default flow refuses ' + input + ' at the public archive location (offline control)', async () => {
    const publicBytes = await readFile(resolve(root, 'research/final-qa/flow-evidence-onyx.json'));
    assert.equal(sha256(publicBytes), '93149680c9caa7dde58f7817e46a9a9d36e6c276fb91eb7bb60048d03dc109c6');
    const bytes = input === 'authentic local bytes'
      ? await readFile(resolve(root, 'research/final-qa/flow-evidence.json'))
      : Buffer.concat([publicBytes, Buffer.from([10])]);
    if (input === 'authentic local bytes') {
      assert.equal(sha256(bytes), '83e40f31c6bdc6ee0877d7463b879db31d73d3b1f67ff9800c78e11f2fb95199');
    } else assert.notEqual(sha256(bytes), sha256(publicBytes));
    const run = await runDefaultFlowControl(bytes);
    const accepted = run.status === 0 ? JSON.parse(run.stdout) : null;
    assert.equal(run.status, 1, accepted ? JSON.stringify({
      deploymentNativeFees: accepted.deploymentNativeFees,
      knownCombinedNativeFees: accepted.knownCombinedNativeFees,
    }) : run.stderr);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /Implicit default flow SHA-256 does not match the pinned public archive/);
    assert.doesNotMatch(run.stderr, /ECONOMICS_ANALYSIS_COMPLETE/);
  });
}

test('explicit public and local flow files never inherit the default public deployment supplement', () => {
  for (const path of [
    'research/final-qa/flow-evidence-onyx.json',
    'research/final-qa/flow-evidence.json',
  ]) {
    const run = spawnSync(process.execPath, [analyzer, path], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0, `${path}: ${run.stderr}`);
    const report = JSON.parse(run.stdout);
    assert.equal(report.deploymentCosts, null);
    assert.equal(report.deploymentNativeFees, null);
    assert.equal(report.knownCombinedNativeFees, null);
    assert.ok(report.missingCosts.includes('deployment (public archive supplement not loaded for explicit flow input)'));
    assert.equal(report.ledger.coverage.allCostProfit, null);
  }
});

test('authentic indexed deployment bytes and committed results produce two independently decoded fees', async () => {
  const report = await buildDeploymentCostReport({
    verificationBytes: canonicalVerificationBytes,
    verificationPath: 'research/final-qa/public-deployment/verification.json',
    expectedVerificationSha256: '5b36141a32031395c74bc4da1a9776b340c2794b000a29c6a5c84dc11f84aa0d',
    readArchiveInput: reader(),
  });
  assert.equal(report.status, 'complete');
  assert.equal(report.verification.sha256, '5b36141a32031395c74bc4da1a9776b340c2794b000a29c6a5c84dc11f84aa0d');
  assert.deepEqual(report.records.map(({ operation, height, index, transactionBytes, transactionSha256, nativeFee }) => ({ operation, height, index, transactionBytes, transactionSha256, nativeFee })), [
    { operation: 'deploy-standby_source', height: '1695884', index: 0, transactionBytes: 4259, transactionSha256: '2f86f62f76a18aa1569e993b6f30061a218858d3811a8f6ebdc5fe1cc4d4bd4e', nativeFee: '1000000' },
    { operation: 'deploy-standby', height: '1695891', index: 0, transactionBytes: 12079, transactionSha256: '670d2e6b08ade054758b01365ab4266c2c05ba486b27a500f31827e2afbb1191', nativeFee: '1000000' },
  ]);
  assert.equal(report.knownDeploymentNativeFees, '2000000');
  assert.equal(report.deploymentNativeFees, '2000000');
  assert.equal(report.records.every(row => row.operation.startsWith('deploy-')), true);
});

test('pinned default metadata rejects even a byte-only change', async () => {
  const changed = Buffer.concat([canonicalVerificationBytes, Buffer.from(' ') ]);
  await assert.rejects(buildDeploymentCostReport({
    verificationBytes: changed, verificationPath: 'verification.json', readArchiveInput: reader(),
    expectedVerificationSha256: '5b36141a32031395c74bc4da1a9776b340c2794b000a29c6a5c84dc11f84aa0d',
  }), /pinned archive/);
});

test('wrong signed transaction hash and wrong transaction index fail closed', async (t) => {
  await t.test('wrong hash', async () => {
    const verification = clonedVerification();
    const first = verification.transactions.find((row: Record<string, unknown>) => row.operation === 'deploy-standby_source');
    first.hash = `A${first.hash.slice(1)}`;
    await assert.rejects(build(verification), /Signed transaction hash mismatch/);
  });
  await t.test('wrong index', async () => {
    const verification = clonedVerification();
    const first = verification.transactions.find((row: Record<string, unknown>) => row.operation === 'deploy-standby_source');
    first.index = 1;
    await assert.rejects(build(verification), /transaction index is absent/);
  });
});

test('wrong block height, committed outcome, and duplicate metadata fail closed', async (t) => {
  await t.test('wrong returned block height', async () => {
    const verification = clonedVerification(), overrides = new Map<string, Uint8Array>();
    await mutateRawResponse(verification, overrides, 'blocks/1695884-block.json', document => {
      document.result.block.header.height = '1695885';
    });
    await assert.rejects(build(verification, overrides), /block height mismatch/);
  });
  await t.test('unsuccessful committed result', async () => {
    const verification = clonedVerification(), overrides = new Map<string, Uint8Array>();
    await mutateRawResponse(verification, overrides, 'blocks/1695884-results.json', document => {
      document.result.results.deliver_tx[0].ResponseBase.Error = 'failed';
      document.result.results.deliver_tx[0].ResponseBase.Log = 'msg:0,success:false,log:failed,events:[]';
    });
    await assert.rejects(build(verification, overrides), /committed outcome is not successful/);
  });
  await t.test('duplicate deployment record', async () => {
    const verification = clonedVerification();
    verification.transactions.push(structuredClone(verification.transactions.find((row: Record<string, unknown>) => row.operation === 'deploy-standby')));
    await assert.rejects(build(verification), /Duplicate archived transaction identity/);
  });
});

test('raw response hashes and event structure are verified before fees are counted', async (t) => {
  await t.test('modified block bytes with the old indexed hash', async () => {
    const verification = clonedVerification(), overrides = new Map<string, Uint8Array>();
    await mutateRawResponse(verification, overrides, 'blocks/1695884-block.json', document => {
      document.result.block.header.time = 'changed';
    }, false);
    await assert.rejects(build(verification, overrides), /response hash mismatch/);
  });
  await t.test('malformed event shape', async () => {
    const verification = clonedVerification(), overrides = new Map<string, Uint8Array>();
    await mutateRawResponse(verification, overrides, 'blocks/1695884-results.json', document => {
      document.result.results.deliver_tx[0].ResponseBase.Events = [{}];
    });
    await assert.rejects(build(verification, overrides), /must be a typed event/);
  });
  await t.test('missing indexed local input', async () => {
    await assert.rejects(buildDeploymentCostReport({
      verificationBytes: canonicalVerificationBytes, verificationPath: 'verification.json',
      readArchiveInput: async () => { throw new Error('ENOENT: archived input missing'); },
    }), /ENOENT: archived input missing/);
  });
});

test('an undecodable but well-formed committed event leaves deployment fees unknown', async () => {
  const verification = clonedVerification(), overrides = new Map<string, Uint8Array>();
  await mutateRawResponse(verification, overrides, 'blocks/1695884-results.json', document => {
    document.result.results.deliver_tx[0].ResponseBase.Events = [{
      '@type': '/tm.StorageDepositEvent', bytes_delta: 'invalid', pkg_path: '/p', fee_delta: '1ugnot',
    }];
  });
  const report = await build(verification, overrides);
  assert.equal(report.status, 'incomplete');
  assert.equal(report.records[0].nativeFee, null);
  assert.equal(report.knownDeploymentNativeFees, '1000000');
  assert.equal(report.deploymentNativeFees, null);
  assert.equal(report.missingCosts.length, 1);
});
