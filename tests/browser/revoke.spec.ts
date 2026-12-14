import { test, expect } from '@playwright/test';

type Party = 'mara' | 'alice' | 'bob';
function syntheticSnapshot(options: { authorized?: Party[]; settled?: boolean; stale?: boolean } = {}) {
  const now = Date.now();
  const accounts = { operator: 'operator', mara: 'mara-address', alice: 'alice-address', bob: 'bob-address' };
  const deposits = [
    { id: 'deposit-1', sourceId: 'source-1', beneficiary: accounts.mara, principal: '100000', releaseAt: String(Math.floor(now / 1000) + 3600), revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.mara, amount: '100000' }] },
    { id: 'deposit-2', sourceId: 'source-2', beneficiary: accounts.alice, principal: '40000', releaseAt: String(Math.floor(now / 1000) + 600), revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.alice, amount: '40000' }] },
    { id: 'deposit-3', sourceId: 'source-3', beneficiary: accounts.bob, principal: '30000', releaseAt: String(Math.floor(now / 1000) + 600), revision: '1', collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: accounts.bob, amount: '30000' }] },
  ];
  return {
    realm: { schemaVersion: 1, feeRecipient: 'recipient', bankBalance: '0', deposits, batches: [{ id: 'batch-1', laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', firstAmount: '40000', secondAmount: '25000', firstCompensation: '900', secondCompensation: '600', fee: '100', expiresAt: String(Math.floor(now / 1000) + 300), mara: accounts.mara, alice: accounts.alice, bob: accounts.bob, authorized: (options.authorized ?? ['alice']).map(party => accounts[party]), settled: options.settled ?? false }] },
    source: { schemaVersion: 1, sourcePath: 'synthetic/source', rewardModel: 'synthetic', bankBalance: '1000000', rewardPool: '1000', liability: '0', deposits },
    network: { chainId: 'synthetic-ui', environment: 'local', label: 'Synthetic fixture', rpcUrl: 'http://no-network.invalid', realmPath: 'synthetic/realm', sourcePath: 'synthetic/source', height: '100', blockTime: new Date(now).toISOString(), observedAt: new Date(now - (options.stale ? 60_000 : 0)).toISOString(), catchingUp: false, signerMode: 'local-test-keys', displayDenom: 'GNOT' },
    accounts, bankBalances: { [accounts.mara]: '1000000', [accounts.alice]: '1000000', [accounts.bob]: '1000000' },
    fixtures: { main: { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-1' }, proof: { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-2' } }, receipts: [], feeProof: null,
  };
}

test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:5318', video: 'off' });

async function wireSyntheticApi(page: import('@playwright/test').Page, state: ReturnType<typeof syntheticSnapshot>, onAction?: (command: { kind: string; party?: Party }) => Promise<void> | void) {
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.route('**/api/action', async route => {
    const command = route.request().postDataJSON() as { kind: string; party?: Party; fixture?: 'main' | 'proof' };
    await onAction?.(command);
    if (command.kind === 'revoke' && command.fixture === 'main' && command.party) {
      const account = state.accounts[command.party];
      state.realm.batches[0].authorized = state.realm.batches[0].authorized.filter((address: string) => address !== account);
    }
    if (command.kind === 'execute' && command.fixture === 'main') {
      state.realm.batches[0].settled = true;
      state.realm.batches[0].authorized = [];
    }
    await route.fulfill({ json: { ok: true, receipts: [{ ok: true, hash: 'synthetic-receipt', height: '100' }], snapshot: structuredClone(state) } });
  });
}

test('accepted unspent grant exposes participant revoke and clears only that participant', async ({ page }) => {
  const state = syntheticSnapshot({ authorized: ['alice', 'bob'] });
  const commands: unknown[] = [];
  await wireSyntheticApi(page, state, command => { commands.push(command); });
  await page.goto('/');
  const revokeAlice = page.getByRole('button', { name: 'Revoke Alice authorization', exact: true });
  await expect(revokeAlice).toBeVisible();
  await expect(page.getByRole('button', { name: 'Revoke Bob authorization', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Revoke Mara authorization', exact: true })).toHaveCount(0);
  const aliceRow = page.locator('.authorization').filter({ hasText: 'alice-address' });
  await revokeAlice.click();
  await expect(aliceRow.getByText('Authorization needed', { exact: true })).toBeVisible();
  await expect(page.getByText('Exact terms authorized', { exact: true }).first()).toBeVisible();
  await expect(revokeAlice).toHaveCount(0);
  expect(commands).toEqual([{ kind: 'revoke', fixture: 'main', party: 'alice' }]);
  expect(state.realm.batches[0].authorized).toEqual(['bob-address']);
});

test('revoke is hidden after settlement and disabled for stale or pending state', async ({ page }) => {
  const settled = syntheticSnapshot({ authorized: [], settled: true });
  await wireSyntheticApi(page, settled);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Revoke .* authorization/ })).toHaveCount(0);

  const stale = syntheticSnapshot({ authorized: ['alice'], stale: true });
  await page.unrouteAll({ behavior: 'wait' });
  await wireSyntheticApi(page, stale);
  await page.reload();
  const staleRevoke = page.getByRole('button', { name: 'Revoke Alice authorization', exact: true });
  await expect(staleRevoke).toBeVisible();
  await expect(staleRevoke).toBeDisabled();

  const pending = syntheticSnapshot({ authorized: ['alice'] });
  await page.unrouteAll({ behavior: 'wait' });
  let releaseAction!: () => Promise<void> | void;
  let actionArrived!: () => void;
  const arrived = new Promise<void>(resolve => { actionArrived = resolve; });
  await wireSyntheticApi(page, pending, async command => {
    if (command.kind !== 'revoke') return;
    actionArrived();
    await new Promise<void>(resolve => { releaseAction = resolve; });
  });
  await page.reload();
  const pendingRevoke = page.getByRole('button', { name: 'Revoke Alice authorization', exact: true });
  await pendingRevoke.click();
  await arrived;
  await expect(pendingRevoke).toBeDisabled();
  await releaseAction();
  await expect(pendingRevoke).toHaveCount(0);
});

test('settlement control still executes after all three live UI grants are present', async ({ page }) => {
  const state = syntheticSnapshot({ authorized: ['mara', 'alice', 'bob'] });
  await wireSyntheticApi(page, state);
  await page.goto('/');
  const execute = page.getByRole('button', { name: 'Execute complete exchange', exact: true });
  await expect(execute).toBeEnabled();
  await execute.click();
  await expect(page.getByRole('button', { name: /Revoke .* authorization/ })).toHaveCount(0);
  await expect(page.getByText('Authorization spent', { exact: true })).toHaveCount(3);
});
