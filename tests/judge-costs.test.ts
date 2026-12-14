import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deriveRecordedCosts } from '../apps/web/judge-costs.ts';
import { readJudgeRelease } from '../apps/web/judge-release.ts';
import type { AcceptedEvidence, Receipt } from '../apps/web/judge-evidence.ts';
import { buildObservedLedger } from '../shared/economics.ts';

const flowBytes = readFileSync('apps/web/public/evidence/flow-evidence-onyx.json');
const verificationBytes = readFileSync('apps/web/public/evidence/verification.json');
const bytes = (value: Uint8Array) => Uint8Array.from(value).buffer;
const accepted = () => readJudgeRelease(bytes(flowBytes), bytes(verificationBytes));
const row = (evidence: AcceptedEvidence, party: string) => deriveRecordedCosts(evidence).rows.find(value => value.party === party)!;

test('accepted archive: main costs use only the selected successful Execute and ClaimPrincipal', async () => {
  const evidence = await accepted(), before = structuredClone(evidence);
  const costs = deriveRecordedCosts(evidence);
  assert.deepEqual(costs.main.receiptHashes, [evidence.receipts.execute.hash, evidence.receipts.principal.hash]);
  assert.equal(costs.main.nativeFees, 417500n);
  assert.equal(costs.main.attachedFunding, 1600n);
  assert.equal(costs.main.nativeOutgoing, 1600n);
  assert.equal(costs.main.nativeIncoming, 65000n);
  assert.equal(costs.main.cashDelta, -354100n);
  assert.notEqual(evidence.receipts.execute.hash, evidence.receipts.control.hash);
  assert.notDeepEqual(evidence.receipts.execute.request.args, evidence.receipts.control.request.args);
  assert.deepEqual(evidence, before, 'derivation does not change accepted evidence');
});

test('accepted archive: all 21 deduplicated receipts and remaining rights agree with independent accounting', async () => {
  const evidence = await accepted(), costs = deriveRecordedCosts(evidence);
  const independent = buildObservedLedger(JSON.parse(flowBytes.toString()));
  assert.equal(costs.receiptCount, 21);
  assert.deepEqual(new Set(costs.receiptHashes), new Set(independent.receipts.map(receipt => receipt.hash)));
  for (const actual of costs.rows) {
    const expected = independent.actors[actual.party];
    const rights = independent.obligations.perActor[actual.party];
    assert.equal(actual.address, evidence.flow.rewarded.accounts[actual.party]);
    assert.equal(actual.nativeFees.toString(), expected.nativeFees);
    assert.equal(actual.nativeIncoming.toString(), expected.nativeIncoming);
    assert.equal(actual.nativeOutgoing.toString(), expected.nativeOutgoing);
    assert.equal(actual.cashDelta.toString(), expected.recordedNetWalletDelta);
    assert.equal(actual.outstandingPrincipal.toString(), rights.principalRights);
    assert.equal(actual.uncollectedReward.toString(), rights.uncollectedReward);
    assert.equal(actual.fundedRewardCredit.toString(), rights.fundedRewardCredit);
  }
  assert.equal(costs.allCostProfit, null);
  assert.equal(independent.coverage.allCostProfit, null);
});

test('synthetic only: reordered cumulative histories and compatible duplicate hashes do not double count', async () => {
  const original = await accepted(), synthetic = structuredClone(original);
  for (const snapshot of [synthetic.flow.beforeExchange, synthetic.flow.exchanged, synthetic.flow.challenged, synthetic.flow.paid, synthetic.flow.rewarded, synthetic.flow.replay]) {
    snapshot.receipts.reverse();
    for (const receipt of snapshot.receipts) receipt.transfers.reverse();
    snapshot.receipts.push(...structuredClone(snapshot.receipts));
  }
  synthetic.flow.rewarded.realm.deposits.reverse();
  synthetic.flow.rewarded.source.deposits.reverse();
  const actual = deriveRecordedCosts(synthetic), expected = deriveRecordedCosts(original);
  assert.equal(actual.receiptCount, expected.receiptCount);
  assert.deepEqual(actual.main, expected.main);
  assert.deepEqual(actual.rows, expected.rows);
});

test('synthetic only: committed refusals charge native fees and retain outside-party transfers with exact large integers', async () => {
  const synthetic = await accepted(), address = synthetic.flow.rewarded.accounts.bob;
  const before = row(synthetic, 'bob'), amount = 900719925474099312345n;
  const receipt: Receipt = { ...structuredClone(synthetic.receipts.refusal), hash: 'synthetic-refusal', actor: address,
    fee: amount.toString(), transfers: [
      { from: 'outside-party', to: address, amount: (amount + 7n).toString(), denom: 'ugnot' },
      { from: address, to: 'outside-party', amount: '13', denom: 'ugnot' },
      { from: 'outside-party', to: address, amount: amount.toString(), denom: 'other' },
    ] };
  assert.equal(receipt.ok, false);
  synthetic.flow.replay.receipts.push(receipt);
  const actual = row(synthetic, 'bob');
  assert.equal(actual.nativeFees, before.nativeFees + amount);
  assert.equal(actual.nativeIncoming, before.nativeIncoming + amount + 7n);
  assert.equal(actual.nativeOutgoing, before.nativeOutgoing + 13n);
  assert.equal(actual.cashDelta, before.cashDelta - 6n);
});

test('synthetic only: fee ownership follows account addresses and send is not counted twice', async () => {
  const synthetic = await accepted(), before = row(synthetic, 'mara');
  synthetic.flow.replay.receipts.push({ ...structuredClone(synthetic.receipts.execute), hash: 'synthetic-named-actor',
    actor: 'mara', fee: '999', request: { ...synthetic.receipts.execute.request, send: '888' }, transfers: [] });
  const actual = row(synthetic, 'mara');
  assert.deepEqual(actual, before);
  assert.equal(deriveRecordedCosts(synthetic).receiptCount, 22);
  assert.equal(deriveRecordedCosts(synthetic).main.cashDelta, -354100n);
});

test('synthetic only: a conflicting duplicate hash cannot silently replace recorded costs', async () => {
  const synthetic = await accepted();
  synthetic.flow.replay.receipts.push({ ...structuredClone(synthetic.receipts.execute), fee: '1' });
  assert.throws(() => deriveRecordedCosts(synthetic), /Conflicting recorded receipt hash/);
});

test('synthetic only: principal and reward liabilities remain separate from wallet cash', async () => {
  const synthetic = await accepted(), address = synthetic.flow.rewarded.accounts.mara;
  const deposit = synthetic.flow.rewarded.realm.deposits.find(value => value.beneficiary === address && !value.collected)!;
  const before = row(synthetic, 'mara'), amount = 900719925474099312345n;
  const position = deposit.positions.find(value => value.owner === address)!;
  const previous = BigInt(position.amount);
  position.amount = amount.toString();
  deposit.rewardCredit = '7';
  const actual = row(synthetic, 'mara');
  assert.equal(actual.outstandingPrincipal, before.outstandingPrincipal - previous + amount);
  assert.equal(actual.fundedRewardCredit, before.fundedRewardCredit + 7n);
  assert.equal(actual.uncollectedReward, before.uncollectedReward);
  assert.equal(actual.cashDelta, before.cashDelta);
});

test('publisher byte drift is rejected before cost derivation can run', async () => {
  let reachedFinancialDerivation = false;
  for (const changed of ['flow', 'verification']) {
    await assert.rejects(async () => {
      const evidence = await readJudgeRelease(bytes(changed === 'flow' ? Buffer.concat([flowBytes, Buffer.from([10])]) : flowBytes),
        bytes(changed === 'verification' ? Buffer.concat([verificationBytes, Buffer.from([10])]) : verificationBytes));
      reachedFinancialDerivation = true;
      deriveRecordedCosts(evidence);
    }, /pinned release/);
  }
  assert.equal(reachedFinancialDerivation, false);
});
