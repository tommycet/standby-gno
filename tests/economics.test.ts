import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { evaluateQuote, buildObservedLedger, analyzeEconomics } from '../shared/economics.ts';
import { validateRecordedStates } from '../shared/flow-consistency.ts';

const flow = JSON.parse(readFileSync(new URL('../research/final-qa/flow-evidence-onyx.json', import.meta.url), 'utf8'));
function suppliedTerms() {
  return {
    now: '1796671718',
    terms: structuredClone(flow.beforeExchange.realm.batches[0]),
    deposits: structuredClone(flow.beforeExchange.realm.deposits),
    minimumCompensation: { alice: '900', bob: '600' },
    payerLiquidFunds: '315600',
    chainCostBudget: { amount: '314000', basis: 'measured', label: 'one archived Execute only; other operations excluded' },
  };
}

function visit(value: any, update: (value: any) => void) {
  if (!value || typeof value !== 'object') return;
  update(value);
  for (const child of Object.values(value)) visit(child, update);
}

test('ledger rejects a wrong source depositor throughout the archive', () => {
  const bad = structuredClone(flow);
  visit(bad, value => {
    if (value.source?.deposits) value.source.deposits[0].depositor = flow.beforeExchange.accounts.bob;
  });
  assert.throws(() => buildObservedLedger(bad), /source depositor.*expected wrapper package address/i);
});

test('ledger rejects a future failed reward replay in every occurrence', () => {
  const bad = structuredClone(flow);
  const hash = bad.replay.receipts[0].hash;
  let changed = 0;
  visit(bad, value => { if (value.hash === hash) { value.height = '999999999'; changed++; } });
  assert.ok(changed >= 2, 'mutate both the replay result and its snapshot receipt');
  assert.equal(bad.replay.snapshot.network.height, '1696091');
  assert.throws(() => buildObservedLedger(bad), /receipt.*height.*exceeds.*containing snapshot/i);
});

test('ledger checks source depositors in every checkpoint and nested fee proof state', () => {
  const names = ['beforeExchange', 'exchanged', 'challenged', 'paid', 'rewarded', 'replay'] as const;
  for (const name of names) {
    const bad = structuredClone(flow);
    const snapshot = name === 'replay' ? bad.replay.snapshot : bad[name];
    snapshot.source.deposits[0].depositor = snapshot.accounts.bob;
    assert.throws(() => buildObservedLedger(bad), /source depositor.*expected wrapper package address/i, name);
  }
  for (const name of ['before', 'afterRefusal', 'afterControl']) {
    const bad = structuredClone(flow);
    bad.challenged.feeProof[name].source.deposits[0].depositor = bad.challenged.accounts.bob;
    assert.throws(() => buildObservedLedger(bad), /source depositor.*expected wrapper package address/i, name);
  }
});

test('depositor authority comes from the realm path independently of fee recipient and source ordering', () => {
  for (const replacement of [flow.beforeExchange.accounts.bob, '', 'g13erc4wyrftlxu499v80au528h7vs82l66273s8',
    'x13erc4wyrftlxu499v80au528h7vs82l66273s9', flow.beforeExchange.source.deposits[0].depositor.toUpperCase()]) {
    const bad = structuredClone(flow);
    visit(bad, value => {
      if (value.realm?.deposits) value.realm.feeRecipient = replacement;
      if (value.source?.deposits) {
        value.source.deposits.reverse();
        for (const d of value.source.deposits) d.depositor = replacement;
      }
    });
    assert.throws(() => buildObservedLedger(bad), /source depositor.*expected wrapper package address/i, replacement);
  }
  const valid = structuredClone(flow);
  visit(valid, value => { if (value.source?.deposits) value.source.deposits.reverse(); });
  assert.equal(buildObservedLedger(valid).totalNativeFees, '4543500');
  for (const path of ['gno.run/path', 'gno.land/r/../standby', 'gno.land/p/standby']) {
    const bad = structuredClone(flow);
    visit(bad, value => { if (value.network) value.network.realmPath = path; });
    assert.throws(() => buildObservedLedger(bad), /unsupported realm path/i, path);
  }
});

test('ledger rejects empty or missing realm paths instead of skipping depositor authority', () => {
  for (const path of ['', undefined, null]) {
    const bad = structuredClone(flow);
    visit(bad, value => { if (value.network) value.network.realmPath = path; });
    assert.throws(() => buildObservedLedger(bad), /unsupported realm path/i, String(path));
  }
});

test('ledger bounds receipts by the first snapshot and nested fee proof containers', () => {
  const bad = structuredClone(flow);
  const hash = bad.beforeExchange.receipts[0].hash;
  visit(bad, value => { if (value.hash === hash) value.height = String(BigInt(bad.beforeExchange.network.height) + 1n); });
  assert.throws(() => buildObservedLedger(bad), /receipt.*height.*exceeds.*containing snapshot/i, 'first snapshot');

  for (const explicitNetwork of [false, true]) {
    const nested = structuredClone(flow);
    nested.beforeExchange.feeProof = structuredClone(flow.challenged.feeProof);
    nested.beforeExchange.feeProof.before.receipts = [structuredClone(flow.exchanged.receipts.at(-1))];
    if (explicitNetwork) nested.beforeExchange.feeProof.before.network = structuredClone(flow.challenged.network);
    assert.throws(() => buildObservedLedger(nested), /(?:receipt|nested snapshot).*height.*exceeds.*containing snapshot/i, `nested network=${explicitNetwork}`);
  }
  const earlier = structuredClone(flow);
  earlier.challenged.feeProof.before = structuredClone(flow.exchanged);
  earlier.challenged.feeProof.before.network.height = earlier.beforeExchange.network.height;
  assert.throws(() => buildObservedLedger(earlier), /receipt.*height.*exceeds.*containing snapshot/i, 'inner snapshot bound');
});

test('ledger rejects newly added receipts older than the previous snapshot', () => {
  const bad = structuredClone(flow);
  const hash = bad.exchanged.receipts.at(-1).hash;
  visit(bad, value => { if (value.hash === hash) value.height = String(BigInt(bad.beforeExchange.network.height) - 1n); });
  assert.throws(() => buildObservedLedger(bad), /new receipt height.*previous snapshot/i);
});

test('chronology keeps cumulative histories and allows different transactions in the same block', () => {
  const sameBlock = structuredClone(flow);
  const existing = sameBlock.beforeExchange.receipts.slice(0, 2);
  assert.notEqual(existing[0].hash, existing[1].hash);
  const height = existing.map((r: any) => BigInt(r.height)).reduce((a: bigint, b: bigint) => a > b ? a : b);
  visit(sameBlock, value => { if (existing.some((r: any) => r.hash === value.hash)) value.height = String(height); });
  const execution = sameBlock.exchanged.receipts.at(-1).hash;
  visit(sameBlock, value => { if (value.hash === execution) value.height = sameBlock.beforeExchange.network.height; });
  const ledger = buildObservedLedger(sameBlock);
  assert.equal(ledger.totalNativeFees, '4543500');
  assert.ok(ledger.checkpoints.every(c => c.reconciled));
  assert.equal(ledger.receipts.filter(r => existing.some((a: any) => a.hash === r.hash)).every(r => r.height === String(height)), true);

  const backwards = structuredClone(flow);
  const lastBefore = backwards.beforeExchange.receipts.map((r: any) => BigInt(r.height)).reduce((a: bigint, b: bigint) => a > b ? a : b);
  backwards.beforeExchange.network.height = String(BigInt(backwards.exchanged.network.height) + 1n);
  visit(backwards, value => { if (value.hash === execution) value.height = String(lastBefore); });
  assert.throws(() => buildObservedLedger(backwards), /snapshot height moved backwards/i);
  const missing = structuredClone(flow);
  missing.exchanged.receipts = missing.exchanged.receipts.filter((r: any) => r.hash !== flow.beforeExchange.receipts[0].hash);
  assert.throws(() => buildObservedLedger(missing), /receipt history is not cumulative/i);
});

test('canonical local and Onyx archives preserve economics and optional terminal checks', () => {
  for (const file of ['flow-evidence.json', 'flow-evidence-onyx.json']) {
    const archive = JSON.parse(readFileSync(new URL(`../research/final-qa/${file}`, import.meta.url), 'utf8'));
    const original = structuredClone(archive);
    const terminal = structuredClone(archive.replay.snapshot);
    terminal.network.height = String(BigInt(terminal.network.height) + 1n);
    const report = analyzeEconomics(archive, terminal);
    assert.ok(report.ledger.checkpoints.every(c => c.reconciled));
    const units = file === 'flow-evidence.json' ? 1000n : 1n;
    assert.equal(report.ledger.obligations.totalPrincipalOutstanding, String(275000n * units));
    assert.equal(report.ledger.obligations.perActor.bob.collectedPrincipalReserve, String(5000n * units));
    assert.equal(report.ledger.obligations.perActor.alice.rewardPaid, String(2000n * units));
    assert.deepEqual(archive, original, 'analysis must be read-only');
    terminal.network.height = String(BigInt(archive.replay.receipts[0].height) - 1n);
    assert.throws(() => buildObservedLedger(archive, terminal), /receipt.*height.*exceeds.*containing snapshot/i);
  }
});

test('existing coverage rejects deleting deposit-6 and aliasing deposit-4 throughout the flow', () => {
  for (const mutation of ['delete', 'alias']) {
    const bad = structuredClone(flow);
    visit(bad, value => {
      if (!value.realm?.deposits) return;
      if (mutation === 'delete') value.realm.deposits = value.realm.deposits.filter((d: any) => d.id !== 'deposit-6');
      else value.realm.deposits.find((d: any) => d.id === 'deposit-4').sourceId = value.realm.deposits.find((d: any) => d.id === 'deposit-1').sourceId;
    });
    assert.throws(() => buildObservedLedger(bad), mutation === 'delete' ? /source.*binding.*incomplete/i : /duplicate.*source.*binding/i);
  }
});

test('explicit supplied terms yield an exact hypothetical quote, without mutation or consent claims', () => {
  const input = suppliedTerms();
  const original = structuredClone(input);
  const quote = evaluateQuote(input);
  assert.equal(quote.status, 'MATCH');
  assert.equal(quote.funding?.attachedPayment, '1600');
  assert.equal(quote.funding?.requiredSeparateCash, '315600');
  assert.equal(quote.funding?.remainingSeparateCash, '0');
  assert.equal(quote.principal?.accelerated, '65000');
  assert.equal(quote.principal?.laterRetained, '35000');
  assert.match(quote.meaning, /hypothetical/);
  assert.match(quote.meaning, /consent/);
  assert.deepEqual(input, original);
  assert.doesNotThrow(() => JSON.stringify(quote));
});

test('negative native bank balances and actor aliases cannot pass a reconciled ledger', () => {
  const bad = structuredClone(flow);
  function negativeBalances(value: any) {
    if (!value || typeof value !== 'object') return;
    if (value.bankBalances) for (const address of Object.keys(value.bankBalances)) value.bankBalances[address] = String(BigInt(value.bankBalances[address]) - 40000000n);
    for (const child of Object.values(value)) negativeBalances(child);
  }
  negativeBalances(bad);
  assert.throws(() => buildObservedLedger(bad), /bank balance|wallet balance|nonnegative/i);
  const alias = structuredClone(flow);
  function overlapActors(value: any) {
    if (!value || typeof value !== 'object') return;
    if (value.accounts) value.accounts.bob = value.accounts.alice;
    for (const child of Object.values(value)) overlapActors(child);
  }
  overlapActors(alias);
  assert.throws(() => buildObservedLedger(alias), /distinct.*actor/i);
});

test('CLI analyzes the real archive as JSON and fails visibly on an absent input file', () => {
  const cli = new URL('../scripts/analyze-economics.mjs', import.meta.url);
  const run = spawnSync(process.execPath, [fileURLToPath(cli)], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout);
  assert.equal(output.ledger.totalNativeFees, '4543500');
  assert.equal(output.sensitivity.cases.length, 18);
  assert.equal(output.recordedTermsQuote.status, 'NO_MATCH');
  assert.equal(output.provenance.flowSha256.length, 64);
  assert.match(run.stderr, /ECONOMICS_ANALYSIS_COMPLETE/);
  const absent = spawnSync(process.execPath, [fileURLToPath(cli), fileURLToPath(new URL('./absent.json', import.meta.url))], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(absent.status, 1);
  assert.equal(absent.stdout, '');
  assert.doesNotMatch(absent.stderr, /ECONOMICS_ANALYSIS_COMPLETE/);
});

test('sensitivity derives the recorded gap, labels projections and retains unattractive and NO_MATCH cases', () => {
  const report = analyzeEconomics(flow);
  assert.equal(report.recordedTermsQuote.status, 'NO_MATCH');
  assert.equal(report.recordedTermsQuote.reasons[0].code, 'MISSING_WILLINGNESS');
  assert.equal(report.sensitivity.recordedGapSeconds, '3420');
  assert.equal(report.sensitivity.cases.length, 18);
  const large = report.sensitivity.cases.find(c => c.principalMultiplier === '1000' && c.duration === 'hypothetical-90-days' && c.compensationBudget === 'recorded-rates-funded-separately')!;
  assert.equal(large.gapSeconds, '7776000');
  assert.equal(large.acceleratedPrincipal, '65000000');
  assert.equal(large.upfrontSeparateCashRequired, '4012500');
  assert.equal(large.aliceCompensationLessFrozenFees, '-215000');
  assert.equal(large.bobCompensationLessFrozenFees, '-315000');
  assert.equal(large.quote.status, 'MATCH');
  assert.ok(report.sensitivity.cases.some(c => c.quote.reasons.some(r => r.code === 'COMPENSATION_TOO_LOW')));
  assert.ok(report.sensitivity.cases.some(c => c.quote.reasons.some(r => r.code === 'INSUFFICIENT_SEPARATE_CASH')));
  assert.equal(report.sensitivity.breakEven.recordedApplicationFeeIncome, '200');
  assert.equal(report.sensitivity.breakEven.nativeFeeOnlyShortfall, '100800');
  assert.equal(report.sensitivity.breakEven.batchesToCoverFrozenOperatorFeesAtOriginalFee, '1010');
  const changed = structuredClone(flow);
  function shift(value: any) {
    if (!value || typeof value !== 'object') return;
    if (value.id === flow.main.laterId && 'releaseAt' in value) value.releaseAt = '1796675339';
    for (const child of Object.values(value)) shift(child);
  }
  shift(changed);
  const laterPrincipal = changed.beforeExchange.realm.deposits.find((d: any) => d.id === changed.main.laterId).principal;
  const laterRelease = changed.beforeExchange.realm.deposits.find((d: any) => d.id === changed.main.laterId).releaseAt;
  visit(changed, value => {
    if (value.operation === 'originate-main' && value.request?.args?.[0] === laterPrincipal) value.request.args[1] = laterRelease;
  });
  assert.equal(analyzeEconomics(changed).sensitivity.recordedGapSeconds, '3480');
  assert.doesNotThrow(() => JSON.stringify(report));
});

test('a supplied later terminal snapshot must agree with archived balances, state and identities', () => {
  const terminal = structuredClone(flow.replay.snapshot);
  terminal.network.height = '1696216';
  assert.equal(buildObservedLedger(flow, terminal).terminalSnapshotCheck.provided, true);
  assert.equal(buildObservedLedger(flow, terminal).terminalSnapshotCheck.balancesMatch, true);
  terminal.bankBalances[terminal.accounts.mara] = '0';
  assert.throws(() => buildObservedLedger(flow, terminal), /terminal snapshot/i);
  const wrongChain = structuredClone(flow.replay.snapshot);
  wrongChain.network.chainId = 'other';
  assert.throws(() => buildObservedLedger(flow, wrongChain), /terminal snapshot/i);
});

test('remaining principal, reserve and reward obligations are reported separately from wallet income', () => {
  const ledger = buildObservedLedger(flow);
  assert.equal(ledger.obligations.totalPrincipalOutstanding, '275000');
  assert.equal(ledger.obligations.uncollectedPrincipal, '270000');
  assert.equal(ledger.obligations.collectedPrincipalReserve, '5000');
  assert.equal(ledger.obligations.uncollectedSourceReward, '13500');
  assert.equal(ledger.obligations.fundedRewardCredit, '1500');
  assert.equal(ledger.obligations.perActor.mara.principalRights, '135000');
  assert.equal(ledger.obligations.perActor.alice.principalRights, '80000');
  assert.equal(ledger.obligations.perActor.bob.principalRights, '60000');
  assert.equal(ledger.obligations.perActor.bob.collectedPrincipalReserve, '5000');
  assert.equal(ledger.obligations.perActor.alice.uncollectedReward, '2000');
  assert.equal(ledger.obligations.deposits[1].principalPaid, '40000');
  assert.equal(ledger.obligations.deposits[1].rewardPaid, '2000');
  const bad = structuredClone(flow);
  bad.replay.snapshot.realm.deposits[0].positions[0].amount = '35001';
  assert.throws(() => buildObservedLedger(bad), /principal conservation/i);
});

test('ledger rejects distinct wrapper IDs reusing one source obligation without extra bank backing', () => {
  const bad = structuredClone(flow);
  const terminal = bad.replay.snapshot;
  const original = terminal.realm.deposits.find((d: { collected: boolean }) => !d.collected);
  assert(original, 'archive must contain an uncollected source');
  terminal.realm.deposits.push({ ...structuredClone(original), id: 'duplicate-wrapper' });
  const genuine = buildObservedLedger(flow);
  assert.equal(genuine.obligations.totalPrincipalOutstanding, '275000');
  assert.ok(genuine.checkpoints.every(c => c.reconciled));
  assert.deepEqual(terminal.bankBalances, flow.replay.snapshot.bankBalances);
  assert.equal(terminal.realm.bankBalance, flow.replay.snapshot.realm.bankBalance);
  assert.equal(terminal.source.bankBalance, flow.replay.snapshot.source.bankBalance);
  assert.throws(() => buildObservedLedger(bad), /duplicate.*source.*binding/i);
});

test('ledger rejects missing wrappers for source obligations, including a fully paid collected source', () => {
  for (const collected of [false, true]) {
    const bad = structuredClone(flow);
    const terminal = bad.replay.snapshot;
    const missing = terminal.realm.deposits.find((d: { collected: boolean; paid: string; principal: string; rewardCredit: string }) =>
      d.collected === collected && (!collected || (d.paid === d.principal && d.rewardCredit === '0')));
    assert(missing, 'archive must contain the lifecycle control');
    terminal.realm.deposits = terminal.realm.deposits.filter((d: { id: string }) => d.id !== missing.id);
    assert.deepEqual(terminal.bankBalances, flow.replay.snapshot.bankBalances);
    assert.equal(terminal.source.bankBalance, flow.replay.snapshot.source.bankBalance);
    assert.equal(terminal.realm.bankBalance, flow.replay.snapshot.realm.bankBalance);
    assert.throws(() => buildObservedLedger(bad), /source.*binding.*incomplete/i, `collected=${collected}`);
  }
});

test('ledger reconciles uncollected wrapper principal and rewards against the complete source liability', () => {
  const bad = structuredClone(flow);
  const terminal = bad.replay.snapshot;
  const d = terminal.realm.deposits.find((d: { collected: boolean }) => !d.collected);
  assert(d);
  const position = d.positions.find((p: { amount: string }) => BigInt(p.amount) > 0n);
  assert(position);
  position.amount = String(BigInt(position.amount) - 1n);
  d.paid = '1';
  assert.deepEqual(terminal.source, flow.replay.snapshot.source);
  assert.deepEqual(terminal.bankBalances, flow.replay.snapshot.bankBalances);
  assert.equal(terminal.realm.bankBalance, flow.replay.snapshot.realm.bankBalance);
  assert.throws(() => buildObservedLedger(bad), /aggregate.*source.*obligation/i);
});

test('authentic lifecycle checkpoints and reordered bindings retain reserves, rewards and terminal checks', () => {
  for (const name of ['beforeExchange', 'exchanged', 'challenged', 'paid', 'rewarded'] as const) {
    const s = structuredClone(flow[name]);
    s.realm.deposits.reverse(); s.source.deposits.reverse();
    assert.doesNotThrow(() => validateRecordedStates(s), name);
    const reordered = structuredClone(flow);
    visit(reordered, value => { if (value.realm?.deposits) value.realm.deposits.reverse(); if (value.source?.deposits) value.source.deposits.reverse(); });
    const later = structuredClone(reordered.replay.snapshot);
    later.network.height = String(BigInt(later.network.height) + 1n);
    const ledger = buildObservedLedger(reordered, later);
    assert.equal(ledger.terminalSnapshotCheck.balancesMatch, true, name);
    assert.ok(ledger.checkpoints.every(c => c.reconciled), name);
  }
  const terminal = structuredClone(flow.replay.snapshot);
  terminal.network.height = String(BigInt(terminal.network.height) + 1n);
  const obligations = buildObservedLedger(flow, terminal).obligations;
  assert.equal(obligations.totalPrincipalOutstanding, '275000');
  assert.equal(obligations.uncollectedPrincipal, '270000');
  assert.equal(obligations.collectedPrincipalReserve, '5000');
  assert.equal(obligations.uncollectedSourceReward, '13500');
  assert.equal(obligations.fundedRewardCredit, '1500');
  for (const [section, field, message] of [
    ['source', 'liability', /source liability backing/i],
    ['source', 'bankBalance', /source liability backing/i],
    ['realm', 'bankBalance', /wrapper custody backing/i],
  ] as const) {
    const bad = structuredClone(flow);
    bad.replay.snapshot[section][field] = String(BigInt(bad.replay.snapshot[section][field]) + 1n);
    assert.throws(() => buildObservedLedger(bad), message);
  }
  const missing = structuredClone(flow);
  missing.replay.snapshot.source.deposits.shift();
  assert.throws(() => buildObservedLedger(missing), /source identity|source binding coverage/i);
});

test('ledger rejects inconsistent duplicate hashes and unexplained wallet changes, and permits identical copies across snapshots', () => {
  const repeated = structuredClone(flow);
  const original = repeated.replay.snapshot.receipts[0];
  repeated.replay.snapshot.receipts[0] = Object.fromEntries(Object.entries(original).reverse());
  assert.equal(buildObservedLedger(repeated).totalNativeFees, '4543500');
  for (const key of ['fee', 'height', 'operation', 'actor', 'ok', 'request', 'transfers']) {
    const bad = structuredClone(flow);
    const r = bad.exchanged.receipts[0];
    r[key] = key === 'ok' ? false : key === 'request' ? { ...r.request, send: '1' } : key === 'transfers' ? [] : '1';
    assert.throws(() => buildObservedLedger(bad), /inconsistent duplicate/i, key);
  }
  const wallet = structuredClone(flow);
  wallet.replay.snapshot.bankBalances[wallet.rewarded.accounts.alice] = '3808801';
  assert.throws(() => buildObservedLedger(wallet), /balance.*reconcil/i);
  const missing = structuredClone(flow);
  missing.replay.snapshot.receipts.pop();
  assert.throws(() => buildObservedLedger(missing), /terminal.*receipt/i);
});

test('all recorded receipts are deduplicated and include setup, authorization, failed controls and replay costs', () => {
  const ledger = buildObservedLedger(flow);
  assert.equal(ledger.receipts.length, 21);
  assert.equal(ledger.totalNativeFees, '4543500');
  assert.equal(ledger.receipts.filter(r => !r.ok).length, 2);
  assert.equal(ledger.actors.mara.nativeFees, '2412500');
  assert.equal(ledger.actors.mara.nativeIncoming, '65000');
  assert.equal(ledger.actors.mara.nativeOutgoing, '203200');
  assert.equal(ledger.actors.mara.recordedNetWalletDelta, '-2550700');
  assert.equal(ledger.actors.alice.recordedNetWalletDelta, '-1191200');
  assert.equal(ledger.actors.bob.recordedNetWalletDelta, '-973800');
  assert.equal(ledger.actors.operator.recordedNetWalletDelta, '-120800');
  assert.equal(ledger.actors.mara.observedWindow.delta, '-870700');
  assert.equal(ledger.actors.alice.observedWindow.delta, '-296200');
  assert.ok(ledger.checkpoints.every(c => c.reconciled));
  const refusal = ledger.receipts.find(r => r.operation === 'fee-refusal')!;
  assert.equal(refusal.requestedAttachedPayment, '1600');
  assert.equal(refusal.nativeTransfers.length, 0);
  assert.equal(refusal.fee, '100000');
  const execute = ledger.receipts.find(r => r.operation === 'execute-main')!;
  assert.equal(execute.actorNativeOutgoing, '1600');
  assert.equal(execute.actorNetWalletDelta, '-315600');
  assert.equal(ledger.coverage.allCostProfit, null);
  assert.doesNotThrow(() => JSON.stringify(ledger));
});

test('negative, zero, malformed, unsafe-number, maximum and overflowing inputs obey contract integer bounds', () => {
  for (const bad of ['-1', '0', '1000000000000001', '9223372036854775808', '1.5', '1e3', '', ' 1', '01', 9007199254740992]) {
    const q = suppliedTerms(); q.terms.firstAmount = bad;
    assert.equal(evaluateQuote(q).status, 'NO_MATCH', String(bad));
  }
  for (const key of ['firstCompensation', 'secondCompensation', 'fee']) {
    const q = suppliedTerms(); q.terms[key] = '-1';
    assert.equal(evaluateQuote(q).status, 'NO_MATCH');
  }
  const overflow = suppliedTerms(); overflow.chainCostBudget.amount = '9223372036854775807';
  assert.equal(evaluateQuote(overflow).reasons[0].code, 'OVERFLOW');
  const overFunding = suppliedTerms(); overFunding.terms.firstCompensation = '1000000000000000';
  assert.equal(evaluateQuote(overFunding).status, 'NO_MATCH');
  const max = suppliedTerms();
  max.terms.firstAmount = '999999999999999'; max.terms.secondAmount = '1';
  max.deposits[0].principal = '1000000000000000'; max.deposits[0].positions[0].amount = '1000000000000000';
  max.deposits[1].principal = '1000000000000000'; max.deposits[1].positions[0].amount = '1000000000000000';
  assert.equal(evaluateQuote(max).status, 'MATCH');
  assert.equal(evaluateQuote(max).principal?.laterRetained, '0');
  const big = suppliedTerms(); big.terms.firstAmount = 40000n;
  assert.equal(evaluateQuote(big).status, 'MATCH');
  assert.doesNotThrow(() => JSON.stringify(evaluateQuote(big)));
});

test('rights and explicit willingness are required and separate cash includes the labelled chain budget', () => {
  for (const [change, code] of [
    [(q: any) => { q.deposits[0].positions[0].amount = '64000'; q.deposits[0].principal = '64000'; }, 'INSUFFICIENT_RIGHTS'],
    [(q: any) => { q.deposits[2].positions[0].amount = '24000'; q.deposits[2].principal = '24000'; }, 'INSUFFICIENT_RIGHTS'],
    [(q: any) => { q.deposits[1].positions[0].owner = q.terms.bob; }, 'INSUFFICIENT_RIGHTS'],
    [(q: any) => { q.deposits[1].positions.push({ owner: q.terms.mara, amount: '1' }); q.deposits[1].principal = '40001'; }, 'INSUFFICIENT_RIGHTS'],
    [(q: any) => { q.deposits[1].collected = true; }, 'INSUFFICIENT_RIGHTS'],
    [(q: any) => { delete q.minimumCompensation.bob; }, 'MISSING_WILLINGNESS'],
    [(q: any) => { q.minimumCompensation.alice = '901'; }, 'COMPENSATION_TOO_LOW'],
    [(q: any) => { q.payerLiquidFunds = '315599'; }, 'INSUFFICIENT_SEPARATE_CASH'],
    [(q: any) => { delete q.payerLiquidFunds; }, 'INSUFFICIENT_SEPARATE_CASH'],
    [(q: any) => { delete q.chainCostBudget; }, 'MISSING_COST_ASSUMPTION'],
    [(q: any) => { q.chainCostBudget.label = ''; }, 'MISSING_COST_ASSUMPTION'],
  ] as const) {
    const q = suppliedTerms(); change(q);
    const result = evaluateQuote(q);
    assert.equal(result.status, 'NO_MATCH', code);
    assert.equal(result.reasons[0].code, code);
  }
});

test('future windows require matching early dates and reject equality, crossing, maturity and expired consent', () => {
  for (const [change, code] of [
    [(q: any) => { q.deposits[2].releaseAt = '1796671860'; }, 'MISMATCHED_DATES'],
    [(q: any) => { q.deposits[0].releaseAt = q.deposits[1].releaseAt; }, 'INVALID_DATES'],
    [(q: any) => { q.deposits[0].releaseAt = '1796671800'; }, 'INVALID_DATES'],
    [(q: any) => { q.now = q.deposits[1].releaseAt; }, 'EXPIRED_CONSENT'],
    [(q: any) => { q.terms.expiresAt = q.now; }, 'EXPIRED_CONSENT'],
    [(q: any) => { q.terms.expiresAt = q.deposits[1].releaseAt; }, 'INVALID_DATES'],
  ] as const) {
    const q = suppliedTerms(); change(q);
    const result = evaluateQuote(q);
    assert.equal(result.status, 'NO_MATCH');
    assert.equal(result.reasons[0].code, code);
  }
});

test('absent counterparties, overlapping owners and reused deposits return actionable NO_MATCH', () => {
  const cases = [
    (q: ReturnType<typeof suppliedTerms>) => { delete q.terms.bob; },
    (q: ReturnType<typeof suppliedTerms>) => { q.terms.bob = q.terms.alice; },
    (q: ReturnType<typeof suppliedTerms>) => { q.terms.secondId = q.terms.firstId; },
    (q: ReturnType<typeof suppliedTerms>) => { q.deposits = q.deposits.filter((d: { id: string }) => d.id !== q.terms.secondId); },
  ];
  for (const mutate of cases) {
    const q = suppliedTerms(); mutate(q);
    const result = evaluateQuote(q);
    assert.equal(result.status, 'NO_MATCH');
    assert.ok(result.reasons.some(r => ['MISSING_COUNTERPARTY', 'OVERLAPPING_COUNTERPARTIES'].includes(r.code)));
    assert.ok(result.reasons.every(r => r.message.length > 15));
  }
});
