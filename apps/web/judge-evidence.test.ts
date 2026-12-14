import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { acceptEvidence } from './judge-evidence.ts';

const flow = JSON.parse(readFileSync('research/final-qa/flow-evidence-onyx.json', 'utf8'));
const verification = JSON.parse(
  readFileSync('research/final-qa/public-deployment/verification.json', 'utf8'),
);

function rejectMutation(mutate: (flow: any, verification: any) => void) {
  const changedFlow = structuredClone(flow);
  const changedVerification = structuredClone(verification);
  mutate(changedFlow, changedVerification);
  assert.throws(() => acceptEvidence(changedFlow, changedVerification));
}

test('accepts the canonical Onyx release and derives its exact public outcome', () => {
  const accepted = acceptEvidence(flow, verification);

  assert.equal(accepted.flow.verifiedAt, '2026-12-07T19:39:24.953Z');
  assert.equal(accepted.verification.chainId, 'onyx-1');
  assert.equal(accepted.flow.rewarded.network.realmPath,
    'gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby');
  assert.equal(accepted.receipts.principal.request.method, 'ClaimPrincipal');
  assert.deepEqual(accepted.receipts.principal.request.args, ['deposit-2,deposit-3']);
  assert.deepEqual(accepted.derived, {
    originalEarlyPrincipal: 70000n,
    originalLaterPrincipal: 100000n,
    maraEarlyPrincipal: 65000n,
    maraLaterPrincipal: 35000n,
    bobReserve: 5000n,
    aliceReward: 2000n,
    principalGross: 65000n,
    principalNetworkFee: 103500n,
    principalNet: -38500n,
    rewardGross: 2000n,
    rewardNetworkFee: 100000n,
    rewardNet: -98000n,
    compensation: 1500n,
    applicationFee: 100n,
    applicationFunding: 1600n,
    refusalNetworkFee: 100000n,
  });
});

test('rejects missing archival verification', () => {
  assert.throws(() => acceptEvidence(flow, undefined));
});
