import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import type { Snapshot, ActionResult } from '../../shared/model.ts';

test('recover final public evidence without replaying committed payments', async ({ page, request }, info) => {
  test.skip(process.env.STANDBY_NETWORK !== 'onyx' || !process.env.STANDBY_RECOVERY_CHECKPOINTS, 'Explicit public recovery checkpoint required.');
  const cp = JSON.parse(await readFile(process.env.STANDBY_RECOVERY_CHECKPOINTS!, 'utf8'));
  const read = async (): Promise<Snapshot> => { const r = await request.get('/api/state'); expect(r.ok()).toBe(true); return r.json(); };
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const rewarded = await read();
  expect(rewarded.network.chainId).toBe('onyx-1');
  expect(rewarded.network.displayDenom).toBe('mGNOT');
  expect(rewarded.realm).toEqual(cp.rewardStateBeforeReceiptRecovery.realm);
  expect(rewarded.source).toEqual(cp.rewardStateBeforeReceiptRecovery.source);
  expect(rewarded.bankBalances).toEqual(cp.rewardStateBeforeReceiptRecovery.bankBalances);
  const reward = rewarded.receipts.find(r => r.hash === 'qJt7ZfOL4Xf35G2Kmkw4W2QNSpo/psgm0QsKNfVWols=')!;
  expect(reward.ok).toBe(true);
  expect(reward.transfers.filter(t => t.to === rewarded.accounts.alice).map(t => t.amount)).toEqual(['2000']);
  expect(BigInt(rewarded.bankBalances[rewarded.accounts.alice]) - BigInt(cp.beforeReward.bankBalances[rewarded.accounts.alice])).toBe(2000n - BigInt(reward.fee));
  await page.goto('/');
  await expect(page.getByTestId('main-paid')).toHaveText('65 mGNOT received.');
  await expect(page.getByTestId('public-demo-context')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('03-mara-paid-desktop.png'), fullPage: true });
  await page.locator('details.proof-panel > summary').click();
  await expect(page.getByTestId('fee-proof-verdict')).toBeVisible();
  await page.screenshot({ path: info.outputPath('02-exact-fee-proof.png'), fullPage: true });
  for (const [width, height] of [[768, 1024], [390, 844], [320, 800]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByTestId('main-paid')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`05-paid-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/rewards');
  const main = rewarded.fixtures!.main;
  const entitlement = page.getByTestId(`reward-deposit-${main.firstId}`);
  await expect(entitlement.getByTestId('reward-principal')).toHaveText('0mGNOT');
  await expect(entitlement.getByTestId('reward-credit')).toHaveText('0mGNOT');
  await expect(entitlement.getByTestId('reward-withdraw')).toHaveText('Reward paid');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.locator('details.receipt').filter({ hasText: reward.hash }).locator('summary').click();
  await expect(page.getByText(reward.hash, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('06-alice-reward-paid.png'), fullPage: true });
  const response = await request.post('/api/action', { data: { kind: 'reward', depositId: main.firstId } });
  expect(response.ok()).toBe(true);
  const replay: ActionResult = await response.json();
  expect(replay.ok).toBe(false);
  expect(replay.receipts[0].ok).toBe(false);
  expect(replay.receipts[0].transfers).toEqual([]);
  expect(replay.snapshot!.realm).toEqual(rewarded.realm);
  expect(replay.snapshot!.source).toEqual(rewarded.source);
  expect(BigInt(replay.snapshot!.bankBalances[rewarded.accounts.alice])).toBe(BigInt(rewarded.bankBalances[rewarded.accounts.alice]) - BigInt(replay.receipts[0].fee));
  await page.reload();
  await expect(page.getByTestId(`reward-deposit-${main.firstId}`).getByTestId('reward-withdraw')).toHaveText('Reward paid');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main-content$/);
  expect(errors).toEqual([]);
  await writeFile('research/final-qa/flow-evidence-onyx.json', JSON.stringify({ verifiedAt: new Date().toISOString(), environment: 'testnet',
    provenance: { kind: 'resumed committed public flow', originalSnapshots: 'onyx-interrupted-checkpoints.json', continuationSnapshots: 'onyx-reward-checkpoints.json', rewardReceiptRecovery: 'Exact hash/height read only; no payment was repeated.', interruptedReasons: ['Expected UI denomination label corrected.', 'Post-commit RPC Internal error; receipt recovered from block1695976 index2.'] },
    earlyGuard: { executed: false, reason: 'The first public test stopped before this assertion; real early refusal was already verified in the complete local run. No public time was altered.' },
    main, proof: rewarded.fixtures!.proof, beforeExchange: cp.beforeExchange, exchanged: cp.exchanged, challenged: cp.challenged, paid: cp.paid, rewarded, replay }, null, 2));
});
