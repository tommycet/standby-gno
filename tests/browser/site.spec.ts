import { expect, test } from '@playwright/test';
import type { AdenaApi } from '../../apps/web/wallet-demo';

test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:4173', video: 'off' });

const pages = [
  ['/', 'Overview'],
  ['/docs', 'STANDBY docs'],
  ['/docs/getting-started', 'Getting started'],
  ['/docs/how-it-works', 'How it works'],
  ['/docs/network', 'Network and safety'],
  ['/docs/recorded-proof', 'Recorded proof'],
];

test('product and documentation routes render at desktop and phone widths', async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    for (const [path, title] of pages) {
      await page.goto(path);
      await expect(page).toHaveTitle(title + ' · STANDBY');
      await expect(page.locator('main h1').first()).toBeVisible();
      const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
      expect(dimensions.content, path + ' overflows at ' + width + 'px').toBeLessThanOrEqual(dimensions.viewport + 1);
    }
  }
});

test('wallet demo connects Adena and reconciles a wallet-signed test deposit on phone width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const address = 'g1' + 'a'.repeat(38);
  const current = new Date(Date.now() - 1_000).toISOString();
  let deposits: Record<string, unknown>[] = [];
  await page.addInitScript(({ address }) => {
    const target = window as unknown as { adena?: AdenaApi; __standbyRequest?: unknown; __standbyCalls?: number; __delayAccount?: boolean };
    window.localStorage.setItem('standby-wallet-action-v1', JSON.stringify({
      action: { kind: 'originate', principal: 'not-a-number', releaseAt: '1' },
      address, previousIds: [], startedAt: new Date().toISOString(),
    }));
    target.adena = {
      AddEstablish: async () => ({ status: 'success', code: 0 }),
      GetAccount: async () => {
        if (target.__delayAccount) await new Promise(resolve => setTimeout(resolve, 100));
        return { status: 'success', code: 0, data: { address, chainId: 'onyx-1' } };
      },
      DoContract: async request => {
        target.__standbyCalls = (target.__standbyCalls ?? 0) + 1;
        target.__standbyRequest = request;
        if (target.__standbyCalls === 1) return { status: 'failure', code: 4000, type: 'SIGN_REJECTED' };
        return { status: 'success', code: 0, data: { hash: '0x123456789abcdef' } };
      },
    };
  }, { address });
  await page.route('https://rpc.onyx.testnets.gno.land/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) {
      await route.fulfill({ json: { result: { node_info: { network: 'onyx-1' }, sync_info: { latest_block_height: '1920000', latest_block_time: current, catching_up: false } } } });
      return;
    }
    const path = Buffer.from(url.searchParams.get('data') || '', 'base64').toString('utf8');
    const state = path.includes('standby_source:state')
      ? { schemaVersion: 1, rewardPool: '100000', liability: '0', deposits: [] }
      : { schemaVersion: 1, deposits };
    await route.fulfill({ json: { result: { response: { ResponseBase: { Error: null, Data: Buffer.from(JSON.stringify(state)).toString('base64') } } } } });
  });
  await page.goto('/app');
  await expect(page.getByText('Onyx is current')).toBeVisible();
  const desktop = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(desktop.content, 'wallet demo overflows at desktop width').toBeLessThanOrEqual(desktop.viewport + 1);
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(phone.content, 'wallet demo overflows at phone width').toBeLessThanOrEqual(phone.viewport + 1);
  await expect(page.getByRole('heading', { name: 'STANDBY found an unreadable wallet record.' })).toBeVisible();
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.getByText(address)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review in Adena' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clear local record' }).click();
  await expect(page.getByRole('button', { name: 'Review in Adena' })).toBeEnabled();
  await page.getByRole('button', { name: 'Review in Adena' }).click();
  await expect(page.getByRole('status')).toContainText('Request cancelled in Adena');
  await expect(page.getByRole('button', { name: 'Review in Adena' })).toBeEnabled();
  await page.evaluate(() => {
    const target = window as unknown as { __delayAccount?: boolean };
    target.__delayAccount = true;
    const form = document.querySelector('.originate-form')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __standbyCalls?: number }).__standbyCalls)).toBe(2);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __standbyRequest?: unknown }).__standbyRequest)).toBeTruthy();
  const request = await page.evaluate(() => (window as unknown as { __standbyRequest?: unknown }).__standbyRequest) as { messages: Array<{ value: { caller: string; func: string; send: string; pkg_path: string; args: string[] } }>; networkInfo: { chainId: string } };
  expect(request.networkInfo.chainId).toBe('onyx-1');
  expect(request.messages[0].value).toMatchObject({ caller: address, func: 'Originate', send: '50000ugnot', pkg_path: 'gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby' });
  expect(request.messages[0].value.args[0]).toBe('50000');
  const releaseAt = request.messages[0].value.args[1];
  deposits = [{ id: 'deposit-1', sourceId: 'deposit-1', beneficiary: address, principal: '50000', releaseAt, collected: false, reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: address, amount: '50000' }] }];
  await expect(page.getByRole('status').filter({ hasText: 'Onyx now shows deposit-1' })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('heading', { name: 'Deposit created', exact: true })).toBeVisible();
  await expect(page.getByText('deposit-1', { exact: true })).toBeVisible();
  await expect(page.getByText('0x123456789abcdef', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __standbyCalls?: number }).__standbyCalls)).toBe(2);
});
