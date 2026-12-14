import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { analyzeEconomics, evaluateQuote } from '../shared/economics.ts';
import { loadPublicDeploymentCosts } from '../shared/deployment-costs.ts';

const EXPECTED_DEFAULT_FLOW_SHA256 = '93149680c9caa7dde58f7817e46a9a9d36e6c276fb91eb7bb60048d03dc109c6';

// Read-only: output JSON goes to stdout; the success marker goes to stderr.
try {
  const args = process.argv.slice(2);
  let flowPath, terminalPath, quotePath;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--terminal' || arg === '--quote') {
      const path = args.shift();
      if (!path || path.startsWith('--')) throw new Error(`${arg} needs a JSON file path.`);
      if (arg === '--terminal') {
        if (terminalPath) throw new Error('Only one terminal snapshot may be supplied.');
        terminalPath = resolve(path);
      } else {
        if (quotePath) throw new Error('Only one supplied quote may be evaluated.');
        quotePath = resolve(path);
      }
    } else if (arg.startsWith('--') || flowPath) {
      throw new Error('Usage: node scripts/analyze-economics.mjs [flow.json] [--terminal snapshot.json] [--quote supplied-terms.json]');
    } else flowPath = resolve(arg);
  }
  const implicitDefaultFlow = !flowPath;
  flowPath ??= resolve(import.meta.dirname, '../research/final-qa/flow-evidence-onyx.json');
  const bytes = await readFile(flowPath);
  const hash = data => createHash('sha256').update(data).digest('hex');
  const flowSha256 = hash(bytes);
  if (implicitDefaultFlow && flowSha256 !== EXPECTED_DEFAULT_FLOW_SHA256) {
    throw new Error('Implicit default flow SHA-256 does not match the pinned public archive; supply an explicit flow path to analyze without the public deployment supplement.');
  }
  const terminalBytes = terminalPath ? await readFile(terminalPath) : null;
  const report = analyzeEconomics(JSON.parse(bytes.toString('utf8')), terminalBytes ? JSON.parse(terminalBytes.toString('utf8')) : undefined);
  const deploymentCosts = implicitDefaultFlow ? await loadPublicDeploymentCosts() : null;
  const flowNativeFees = report.ledger.totalNativeFees;
  const deploymentNativeFees = deploymentCosts?.deploymentNativeFees ?? null;
  const knownCombinedNativeFees = deploymentNativeFees === null ? null
    : (BigInt(flowNativeFees) + BigInt(deploymentNativeFees)).toString();
  const missingCosts = [...report.ledger.coverage.unknownCosts];
  if (deploymentCosts?.status === 'complete') {
    const deploymentIndex = missingCosts.indexOf('deployment');
    if (deploymentIndex !== -1) missingCosts.splice(deploymentIndex, 1);
  } else if (!deploymentCosts) {
    const deploymentIndex = missingCosts.indexOf('deployment');
    if (deploymentIndex !== -1) missingCosts[deploymentIndex] = 'deployment (public archive supplement not loaded for explicit flow input)';
  } else {
    const deploymentIndex = missingCosts.indexOf('deployment');
    if (deploymentIndex !== -1) missingCosts.splice(deploymentIndex, 1);
    missingCosts.push(...deploymentCosts.missingCosts);
  }
  const result = {
    provenance: { flowPath, flowSha256, terminalPath: terminalPath ?? null,
      terminalSha256: terminalBytes ? hash(terminalBytes) : null,
      canonicalVerifier: 'scripts/verify-evidence.mjs remains the separate flow verifier; this ledger does not authenticate chain receipts.' },
    ...report,
    flowNativeFees,
    deploymentNativeFees,
    knownCombinedNativeFees,
    deploymentCosts,
    sourceProvenance: {
      flow: { path: flowPath, sha256: flowSha256 },
      deploymentVerification: deploymentCosts?.verification ?? null,
    },
    missingCosts,
    costCoverage: {
      basis: 'Known flow-receipt fees plus separately verified deployment fees when the implicit public Onyx archive is used.',
      allCostProfit: null,
      missingCosts,
    },
    ...(quotePath ? { suppliedQuote: evaluateQuote(JSON.parse(await readFile(quotePath, 'utf8'))) } : {}),
  };
  console.log(JSON.stringify(result, null, 2));
  console.error('ECONOMICS_ANALYSIS_COMPLETE');
} catch (error) {
  console.error(`Economics analysis failed: ${error.message}`);
  process.exitCode = 1;
}
