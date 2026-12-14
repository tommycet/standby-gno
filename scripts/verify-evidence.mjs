import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sameEvidence, validateDescriptors, validateRecordedStates, validateReceiptHistory, validateFeeControl, validatePrincipalClaim, validateMainExecution, validatePrincipalTransition, validateRewardAndReplay, validateSourceIdentity, validateRecordedTiming } from '../shared/flow-consistency.ts';

const INT64_MAX = 9_223_372_036_854_775_807n;
function integer(value, label, maximum = INT64_MAX, positive = false) {
  assert(typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value), `${label}: canonical unsigned integer required`);
  const n = BigInt(value);
  assert(n >= (positive ? 1n : 0n) && n <= maximum, `${label}: out of bounds`);
  return n;
}

function verify(e) {
  const final = e.rewarded;
  const unit = final.network.displayDenom === 'mGNOT' ? 1000n : 1000000n;
  assert.equal(final.network.chainId, e.environment === 'testnet' ? 'onyx-1' : 'standby-local-1');
  const sum = values => values.reduce((a, n) => a + BigInt(n), 0n);
  const snapshots = [e.beforeExchange, e.exchanged, e.challenged, e.paid, e.rewarded, e.replay.snapshot];
  const receiptHistory = validateReceiptHistory(e, snapshots);
  for (const s of snapshots) {
    for (const key of ['chainId', 'environment', 'realmPath', 'sourcePath']) {
      assert.equal(s.network[key], final.network[key], 'snapshot network identity');
    }
    assert.deepEqual(s.accounts, final.accounts, 'snapshot account identity');
    const height = integer(s.network.height, 'snapshot height', INT64_MAX, true);
    for (const receipt of s.receipts) {
      assert(integer(receipt.height, 'receipt height', INT64_MAX, true) <= height, 'receipt height exceeds containing snapshot');
    }
  }
  validateRecordedStates(e);
  validateDescriptors(snapshots, [e.main, e.proof]);
  validateFeeControl(e, snapshots, receiptHistory.byHash);
  validatePrincipalClaim(e);
  validateMainExecution(e);
  validatePrincipalTransition(e);
  validateRewardAndReplay(e);
  validateSourceIdentity(e);
  validateRecordedTiming(e);
  const get = (s, id) => { const d = s.realm.deposits.find(d => d.id === id); assert(d); return d; };
  const main = e.paid.realm.batches.find(b => b.id === e.main.batchId); assert(main?.settled);
  assert.equal(BigInt(main.firstAmount) + BigInt(main.secondAmount), 65n * unit);
  const principal = e.paid.receipts.find(r => r.operation === 'claim' && r.ok); assert(principal);
  assert.equal(sum(principal.transfers.filter(t => t.to === final.accounts.mara && t.denom === 'ugnot').map(t => t.amount)), 65n * unit, 'native principal transfer');
  assert.equal(BigInt(e.paid.bankBalances[final.accounts.mara]) - BigInt(e.challenged.bankBalances[final.accounts.mara]), 65n * unit - BigInt(principal.fee), 'principal wallet delta after chain cost');
  assert.equal(BigInt(get(e.paid, e.main.firstId).reserve) + BigInt(get(e.paid, e.main.secondId).reserve), 5n * unit);
  assert(sameEvidence(get(e.paid, e.main.laterId), get(e.exchanged, e.main.laterId)), 'later rights unchanged');
  assert.equal(get(e.paid, e.main.laterId).collected, false);
  assert.equal(BigInt(get(e.paid, e.main.laterId).principal), 100n * unit);
  const reward = final.receipts.find(r => r.operation === 'reward' && r.ok); assert(reward);
  assert.equal(reward.actor, final.accounts.alice, 'paid reward actor');
  assert.deepEqual(reward.request, { realm: final.network.realmPath, method: 'ClaimReward', args: [e.main.firstId], send: '0' }, 'paid reward request');
  assert.equal(sum(reward.transfers.filter(t => t.to === final.accounts.alice && t.denom === 'ugnot').map(t => t.amount)), 2n * unit, 'native original-beneficiary reward');
  assert.equal(BigInt(final.bankBalances[final.accounts.alice]) - BigInt(e.paid.bankBalances[final.accounts.alice]), 2n * unit - BigInt(reward.fee), 'reward wallet delta after chain cost');
  const first = get(final, e.main.firstId);
  assert.equal(first.positions.filter(p => p.owner === final.accounts.alice).length, 0);
  assert.equal(first.rewardCredit, '0'); assert.equal(BigInt(first.rewardPaid), 2n * unit);
  assert.equal(e.replay.ok, false); assert(sameEvidence(e.replay.snapshot.realm, final.realm), 'replay rights unchanged'); assert(sameEvidence(e.replay.snapshot.source, final.source), 'replay source unchanged');
  assert(Array.isArray(e.replay.receipts) && e.replay.receipts.length === 1, 'single replay receipt required');
  const replay = e.replay.receipts[0];
  assert(integer(replay.height, 'receipt height', INT64_MAX, true) > integer(reward.height, 'receipt height', INT64_MAX, true), 'replay later than reward');
  assert.equal(replay.ok, false, 'replay receipt must fail');
  assert.equal(replay.actor, final.accounts.alice, 'replay actor');
  assert.equal(replay.operation, 'reward', 'replay operation');
  assert.deepEqual(replay.request, { realm: final.network.realmPath, method: 'ClaimReward', args: [e.main.firstId], send: '0' }, 'replay request');
  assert.equal(replay.error, 'no funded reward credit', 'replay refusal reason');
  assert.equal(e.replay.error, replay.error, 'replay refusal reason');
  assert.deepEqual(replay.transfers, [], 'replay final transfers');
  assert(typeof replay.hash === 'string' && replay.hash.length > 0 && !final.receipts.some(r => r.hash === replay.hash), 'replay receipt hash must be new');
  const replayFee = integer(replay.fee, 'replay fee');
  assert(sameEvidence({ receipts: e.replay.snapshot.receipts }, { receipts: [...final.receipts, replay] }), 'terminal cumulative history');
  assert.deepEqual(Object.keys(e.replay.snapshot.bankBalances).sort(), Object.keys(final.bankBalances).sort(), 'replay fee-only wallet movement');
  for (const [address, amount] of Object.entries(final.bankBalances)) {
    assert.equal(BigInt(e.replay.snapshot.bankBalances[address]), BigInt(amount) - (address === replay.actor ? replayFee : 0n), 'replay fee-only wallet movement');
  }
  const { refusalHash, controlHash } = e.challenged.feeProof;
  return { environment: e.environment, denomination: final.network.displayDenom ?? 'GNOT', principalHash: principal.hash, rewardHash: reward.hash, refusalHash, controlHash };
}
const args = process.argv.slice(2);
const selfTest = args.includes('--self-test');
const paths = args.filter(a => a !== '--self-test');
if (!paths.length) throw new Error('Supply at least one complete flow-evidence JSON file.');
for (const path of paths) {
  const e = JSON.parse(await readFile(path, 'utf8'));
  const result = verify(e);
  let negativeControls = 0;
  if (selfTest) {
    const editReplay = (x, edit) => {
      const hash = x.replay.receipts[0].hash;
      for (const r of [...x.replay.receipts, ...x.replay.snapshot.receipts]) if (r.hash === hash) edit(r);
    };
    const editFee = (x, edit) => {
      const proof = x.challenged.feeProof;
      for (const s of [x.beforeExchange, x.exchanged, x.challenged, x.paid, x.rewarded, x.replay.snapshot]) {
        for (const r of s.receipts) if ([proof.refusalHash, proof.controlHash].includes(r.hash)) edit(r);
      }
    };
    const mutations = [
      // Preserve the original five controls.
      x => { x.paid.realm.bankBalance = (BigInt(x.paid.realm.bankBalance) + 1n).toString(); },
      x => { x.paid.source.bankBalance = (BigInt(x.paid.source.bankBalance) - 1n).toString(); },
      x => { x.challenged.feeProof.afterRefusal.realm.deposits[0].revision = '999'; },
      x => { x.paid.receipts.find(r => r.operation === 'claim' && r.ok).transfers.find(t => t.to === x.paid.accounts.mara).amount = '1'; },
      x => { x.replay.ok = true; },
      x => { x.paid.source.deposits.find(d => d.id === x.main.firstId).collected = false; },
      x => { for (const key of ['bankBalance', 'liability']) x.paid.source[key] = String(BigInt(x.paid.source[key]) - 1n); },
      x => { x.beforeExchange.realm.deposits = x.beforeExchange.realm.deposits.filter(d => d.id !== x.proof.secondId); },
      x => { x.beforeExchange.realm.deposits.find(d => d.id === x.proof.laterId).sourceId = x.main.laterId; },
      x => { const s = x.beforeExchange.source; s.bankBalance = String(BigInt(s.bankBalance) - BigInt(s.rewardPool) - 1n); s.rewardPool = '-1'; },
      x => {
        const s = x.beforeExchange, d = s.source.deposits.find(d => d.id === x.proof.secondId);
        const removed = BigInt(d.principal) + BigInt(d.reward);
        s.source.deposits = s.source.deposits.filter(d => d.id !== x.proof.secondId);
        s.realm.deposits = s.realm.deposits.filter(d => d.id !== x.proof.secondId);
        for (const key of ['bankBalance', 'liability']) s.source[key] = String(BigInt(s.source[key]) - removed);
      },
      x => { x.replay.receipts = []; },
      x => { editReplay(x, r => { r.request.args = [x.main.secondId]; }); },
      x => { editReplay(x, r => { r.ok = true; }); },
      x => { editReplay(x, r => { r.height = x.rewarded.receipts.find(r => r.operation === 'reward' && r.ok).height; }); },
      x => { editReplay(x, r => { r.height = String(BigInt(x.replay.snapshot.network.height) + 1n); }); },
      x => { editReplay(x, r => { r.transfers = [{ from: r.actor, to: 'other', amount: '1', denom: 'ugnot' }]; }); },
      x => { x.replay.snapshot.bankBalances[x.rewarded.accounts.alice] = x.rewarded.bankBalances[x.rewarded.accounts.alice]; },
      x => { x.replay.snapshot.receipts.pop(); },
      x => { editFee(x, r => { r.request.method = 'UnrelatedMethod'; }); },
      x => { editFee(x, r => { r.actor = x.rewarded.accounts.bob; }); },
      x => { editFee(x, r => { r.request.args.push('ignored'); }); },
      x => { x.challenged.feeProof.acceptedFee = String(BigInt(x.challenged.feeProof.acceptedFee) + 1n); },
      x => { editFee(x, r => { r.request.args[0] = x.main.batchId; }); },
      x => { editFee(x, r => { r.request.send = '1'; }); },
      x => { for (const s of [x.challenged.feeProof.before, x.challenged.feeProof.afterRefusal]) s.realm.batches.find(b => b.id === x.proof.batchId).authorized.fill(x.rewarded.accounts.mara); },
    ];
    for (const mutate of mutations) { const bad = structuredClone(e); mutate(bad); assert.throws(() => verify(bad), 'tampered evidence must fail'); }
    negativeControls = mutations.length;
  }
  console.log(JSON.stringify({ path, ...result, negativeControls }));
}
console.log('evidence verification passed');
