import { expect, test } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:5173', video: 'off' });

function snapshot() {
  const now = Math.floor(Date.now() / 1000);
  const accounts = { operator: 'operator', mara: 'mara-address', alice: 'alice-address', bob: 'bob-address' };
  const releaseAt = String(now + 600);
  const deposits = [
    { id: 'later', sourceId: 'later', beneficiary: accounts.mara, principal: '100000', releaseAt: String(now + 3600), revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.mara, amount: '100000' }] },
    { id: 'first', sourceId: 'first', beneficiary: accounts.alice, principal: '40000', releaseAt, revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.alice, amount: '40000' }] },
    { id: 'second', sourceId: 'second', beneficiary: accounts.bob, principal: '30000', releaseAt, revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.bob, amount: '30000' }] },
  ];
  const sourceDeposits = deposits.map(deposit => ({ id: deposit.id, depositor: 'exchange-package', principal: deposit.principal, releaseAt: deposit.releaseAt, reward: '2000', collected: deposit.collected }));
  const batch = { id: 'main', laterId: 'later', firstId: 'first', secondId: 'second', firstAmount: '40000', secondAmount: '25000', firstCompensation: '900', secondCompensation: '600', fee: '100', expiresAt: String(now + 1800), ...accounts, authorized: [], settled: false };
  return {
    realm: { schemaVersion: 1, feeRecipient: 'exchange-package', bankBalance: '0', deposits, batches: [batch] },
    source: { schemaVersion: 1, sourcePath: 'synthetic/source', rewardModel: 'synthetic', bankBalance: '1000000', rewardPool: '6000', liability: '90000', deposits: sourceDeposits },
    network: { chainId: 'synthetic-ui', environment: 'local', label: 'Synthetic fixture', rpcUrl: 'http://127.0.0.1:26657', realmPath: 'synthetic/realm', sourcePath: 'synthetic/source', height: '100', blockTime: new Date(now * 1000).toISOString(), observedAt: new Date().toISOString(), catchingUp: false, signerMode: 'local-test-keys', displayDenom: 'GNOT' },
    accounts,
    bankBalances: { [accounts.operator]: '1000000', [accounts.mara]: '1000000', [accounts.alice]: '1000000', [accounts.bob]: '1000000' },
    fixtures: { main: { laterId: 'later', firstId: 'first', secondId: 'second', batchId: 'main' }, proof: { laterId: 'proof-later', firstId: 'proof-first', secondId: 'proof-second', batchId: 'proof' } },
    receipts: [],
    feeProof: null,
  };
}

async function wireState(page: import('@playwright/test').Page) {
  await page.route('**/api/state', route => route.fulfill({ json: snapshot() }));
}

test('unknown action outcome survives reload and remains blocked until reviewed', async ({ page }) => {
  await page.addInitScript(() => { window.confirm = () => true; });
  await wireState(page);
  let posts = 0;
  await page.route('**/api/action', async route => { posts++; await route.abort(); });
  await page.goto('/');

  const authorize = page.getByTestId('authorize-main-alice');
  await expect(authorize).toBeEnabled();
  await authorize.click();
  await expect(page.getByTestId('action-outcome')).toContainText('Outcome unknown. Do not resubmit.');
  await expect(authorize).toBeDisabled();
  expect(posts).toBe(1);

  const clear = page.getByRole('button', { name: 'I verified no commit — clear browser hold' });
  await expect(clear).toBeDisabled();
  await page.getByRole('button', { name: 'Refresh chain state' }).first().click();
  await expect(clear).toBeEnabled();

  await page.reload();
  await expect(page.getByTestId('action-outcome')).toContainText('Outcome unknown. Do not resubmit.');
  await expect(authorize).toBeDisabled();
  expect(posts).toBe(1);
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(authorize).toBeEnabled();
  expect(posts).toBe(1);
});

test('a browser that cannot save the hold sends no action', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'standby.transaction-outcome-unknown.v1') throw new DOMException('storage blocked', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });
  await wireState(page);
  let posts = 0;
  await page.route('**/api/action', async route => { posts++; await route.abort(); });
  await page.goto('/');
  const authorize = page.getByTestId('authorize-main-alice');
  await authorize.click();
  await expect(page.getByTestId('action-outcome')).toContainText('No request was sent.');
  await expect(authorize).toBeDisabled();
  expect(posts).toBe(0);
  await page.getByRole('button', { name: 'Refresh chain state' }).first().click();
  await expect(authorize).toBeEnabled();
  expect(posts).toBe(0);
});

test('an aborted action stays unknown through a transient writer hold until explicitly cleared', async ({ page }) => {
  let writerActive = false;
  let posts = 0;
  await page.route('**/api/state', route => route.fulfill({ json: writerActive ? { ...snapshot(), writerHold: { required: true } } : snapshot() }));
  await page.route('**/api/action', async route => { posts++; writerActive = true; await route.abort(); });
  await page.goto('/');
  const authorize = page.getByTestId('authorize-main-alice');
  await expect(authorize).toBeEnabled();
  await authorize.click();
  await expect(page.getByTestId('action-outcome')).toContainText('Outcome unknown. Do not resubmit.');
  await page.getByRole('button', { name: 'Refresh chain state' }).first().click();
  await expect(page.getByTestId('action-outcome')).toContainText('Outcome unknown. Do not resubmit.');
  await expect(authorize).toBeDisabled();
  await expect(page.getByRole('button', { name: 'I verified no commit — clear browser hold' })).toHaveCount(0);
  writerActive = false;
  await page.getByRole('button', { name: 'Refresh chain state' }).first().click();
  await expect(page.getByTestId('action-outcome')).toContainText('Outcome unknown. Do not resubmit.');
  await expect(page.getByTestId('action-outcome')).not.toContainText('Recovery state');
  const clear = page.getByRole('button', { name: 'I verified no commit — clear browser hold' });
  await expect(clear).toBeEnabled();
  await expect(authorize).toBeDisabled();
  expect(posts).toBe(1);
  page.once('dialog', dialog => dialog.accept());
  await clear.click();
  await expect(authorize).toBeEnabled();
  expect(posts).toBe(1);
});
