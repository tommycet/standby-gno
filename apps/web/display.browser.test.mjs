import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from '@playwright/test';

// Isolated presentation fixtures. Never posts an action or proves a chain payment.
function snapshot(milli) {
  const unit = milli ? 1000n : 1_000_000n;
  const amount = value => (BigInt(value) * unit).toString();
  const now = new Date().toISOString();
  const accounts = { mara: 'g1-fixture-mara', alice: 'g1-fixture-alice', bob: 'g1-fixture-bob', operator: 'g1-fixture-operator' };
  const deposit = (id, beneficiary, principal, positions, collected = false) => ({ id, sourceId: id, beneficiary, principal: amount(principal), releaseAt: collected ? '1' : '4102444800', revision: '2', collected, reserve: amount(id === 'second' && collected ? 5 : 0), paid: amount(id === 'first' && collected ? 40 : id === 'second' && collected ? 25 : 0), rewardCredit: beneficiary === accounts.alice ? amount(2) : '0', rewardPaid: '0', positions: (collected ? [] : positions).map(([owner, value]) => ({ owner, amount: amount(value) })) });
  const deposits = [deposit('later', accounts.mara, 100, [[accounts.mara, 35], [accounts.alice, 40], [accounts.bob, 25]]), deposit('first', accounts.alice, 40, [[accounts.mara, 40]], true), deposit('second', accounts.bob, 30, [[accounts.mara, 25], [accounts.bob, 5]], true)];
  const batch = { id: 'main', laterId: 'later', firstId: 'first', secondId: 'second', firstAmount: amount(40), secondAmount: amount(25), firstCompensation: (unit * 9n / 10n).toString(), secondCompensation: (unit * 6n / 10n).toString(), fee: (unit / 10n).toString(), expiresAt: '4102444800', ...accounts, authorized: [], settled: true };
  const realm = { schemaVersion: 1, feeRecipient: accounts.operator, bankBalance: amount(7), deposits, batches: [batch] };
  const source = { schemaVersion: 1, sourcePath: 'gno.land/r/isolated_presentation_fixture_source', rewardModel: 'prefunded fixture', bankBalance: amount(110), liability: amount(102), rewardPool: amount(8), deposits: deposits.map(d => ({ id: d.id, depositor: 'fixture-realm', principal: d.principal, releaseAt: d.releaseAt, reward: amount(2), collected: d.collected })) };
  const bankBalances = Object.fromEntries(Object.values(accounts).map(address => [address, amount(100)]));
  const proofState = { realm, source, bankBalances };
  return { exchangePackageAddress: "fixture-realm", realm, source, accounts, bankBalances, network: { chainId: milli ? 'isolated-testnet-fixture' : 'isolated-local-fixture', environment: milli ? 'testnet' : 'local', displayDenom: milli ? 'mGNOT' : 'GNOT', signerMode: milli ? 'testnet-demo-keys' : 'local-test-keys', label: 'Isolated presentation fixture', rpcUrl: 'http://127.0.0.1/isolated-fixture', realmPath: 'gno.land/r/isolated_presentation_fixture', sourcePath: source.sourcePath, height: '1', observedAt: now, blockTime: now }, fixtures: { main: { laterId: 'later', firstId: 'first', secondId: 'second', batchId: 'main' }, proof: { laterId: 'none', firstId: 'none', secondId: 'none', batchId: 'none' } }, receipts: [{ hash: 'isolated-fixture-claim', height: '1', operation: 'claim', actor: accounts.mara, ok: true, fee: '1', transfers: [{ from: 'fixture-realm', to: accounts.mara, amount: amount(40), denom: 'ugnot' }, { from: 'fixture-realm', to: accounts.mara, amount: amount(25), denom: 'ugnot' }], request: { realm: 'gno.land/r/isolated_presentation_fixture', method: 'ClaimPrincipal', args: ['first,second'], send: '0' } }], feeProof: { batchId: 'proof', acceptedFee: (unit / 10n).toString(), refusedFee: (unit / 10n + 1n).toString(), fundedTotal: (unit * 16n / 10n).toString(), refusalHash: 'isolated-refusal', controlHash: 'isolated-control', stateUnchanged: true, balancesOnlyChainFee: true, before: proofState, afterRefusal: proofState, afterControl: proofState } };
}

test('local and public unit snapshots render payments, proof and rewards accurately', async () => {
  const browser = await chromium.launch({ headless: true });
  let blockedActions = 0;
  try {
    for (const milli of [false, true]) {
      const state = snapshot(milli);
      const denom = milli ? 'mGNOT' : 'GNOT';
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/api/state', route => route.fulfill({ json: state }));
      await page.route('**/api/action', route => { blockedActions++; return route.abort(); });
      await page.goto('http://127.0.0.1:5173/');
      await page.getByTestId('main-paid').waitFor();
      assert.equal(await page.getByTestId('public-demo-context').count(), milli ? 1 : 0);
      if (milli) assert.ok((await page.getByTestId('public-demo-context').innerText()).includes('Displayed payouts are gross. Native chain fees may exceed these demo amounts'));
      assert.equal(await page.getByTestId('main-paid').innerText(), milli ? '65 mGNOT received.' : '65 received.');
      await page.locator('.proof-panel > summary').click();
      const proof = await page.getByTestId('fee-proof-verdict').innerText();
      assert.ok(proof.includes(`0.100000 ${denom}`));
      assert.ok(proof.includes(`${milli ? '0.101000' : '0.100001'} ${denom}`));
      assert.ok(proof.includes(`1.600000 ${denom}`));
      await page.locator('.source-panel > summary').click();
      assert.ok((await page.locator('.source-body').innerText()).includes('all three demo accounts controlled by the same server'));
      if (milli) {
        assert.ok((await page.locator('.source-body').innerText()).includes('1 mGNOT = 0.001 GNOT'));
        assert.equal(await page.getByText(/65 GNOT/).count(), 0);
        assert.ok((await page.locator('.signer-block').innerText()).includes('Testnet demo signer'));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${denom} main mobile overflow`);
      await page.goto('http://127.0.0.1:5173/rewards');
      await page.getByTestId('reward-deposit-first').waitFor();
      assert.equal(await page.getByTestId('public-demo-context').count(), milli ? 1 : 0);
      assert.equal((await page.getByTestId('reward-credit').innerText()).replace(/\s/g, ''), `2${denom}`);
      assert.equal(await page.getByTestId('reward-withdraw').innerText(), `Withdraw 2 ${denom}`);
      assert.ok((await page.locator('.rewards-signer').innerText()).includes(milli ? 'testnet demo key' : 'local test key'));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${denom} reward mobile overflow`);
      assert.deepEqual(errors, []);
      // A settled batch without committed transfer evidence must still say "due".
      state.receipts = [];
      await page.goto('http://127.0.0.1:5173/');
      await page.getByTestId('main-outcome').waitFor();
      assert.equal(await page.getByTestId('main-paid').count(), 0);
      assert.ok((await page.getByTestId('main-outcome').innerText()).includes('due earlier.'));
      await page.close();
    }
    assert.equal(blockedActions, 0);
  } finally { await browser.close(); }
});
