import { test, expect, type APIRequestContext } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import type { Action, ActionResult, Snapshot } from '../../shared/model.ts';
import { realmPackageAddress } from '../../shared/realm-address.ts';

async function state(request: APIRequestContext): Promise<Snapshot> {
  const response = await request.get('/api/state');
  expect(response.ok()).toBe(true);
  return response.json();
}
async function action(request: APIRequestContext, command: Action): Promise<ActionResult> {
  const response = await request.post('/api/action', { data: command });
  expect(response.status()).toBe(200);
  return response.json();
}

test('the browser verifies principal and Alice’s retained reward, with fee proof when its batch is live', async ({ page, browser, request }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const resume = process.env.STANDBY_RESUME_CHECKPOINTS ? JSON.parse(await readFile(process.env.STANDBY_RESUME_CHECKPOINTS, 'utf8')) as { empty: Snapshot; funded: Snapshot; beforeExchange: Snapshot; exchanged: Snapshot } : null;
  const live = await state(request);
  if (resume) expect(live.realm).toEqual(resume.exchanged.realm);
  const empty = resume?.empty ?? live;
  const scale = (raw: bigint) => raw / (empty.network.displayDenom === 'mGNOT' ? 1000n : 1n);
  const amount = (raw: string) => scale(BigInt(raw)).toString();
  const denom = empty.network.displayDenom ?? 'GNOT';
  expect(empty.realm.deposits).toHaveLength(0);
  for (const address of Object.values(empty.accounts)) expect(BigInt(empty.bankBalances[address])).toBeGreaterThan(scale(340_000_000n));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Exchange deposit collection rights.' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('01-empty-desktop.png'), fullPage: true });
  if (!resume) {
    await page.getByTestId('setup').click();
    await expect(page.getByTestId('authorize-main-mara')).toBeEnabled({ timeout: 90_000 });
  }
  const funded = resume?.funded ?? await state(request);
  expect(funded.realm.deposits).toHaveLength(6);
  expect(funded.realm.deposits.reduce((sum, d) => sum + BigInt(d.principal), 0n)).toBe(scale(340_000_000n));
  expect(funded.source.bankBalance).toBe(amount('360000000'));
  expect(funded.source.liability).toBe(amount('357000000'));
  expect(funded.source.rewardPool).toBe(amount('3000000'));
  expect(funded.receipts.every(r => r.ok)).toBe(true);
  const main = funded.fixtures!.main;
  const proof = funded.fixtures!.proof;
  for (const party of resume ? [] : ['mara', 'alice', 'bob']) {
    await page.getByTestId(`authorize-main-${party}`).click();
    await expect(page.getByTestId(`authorize-main-${party}`)).toHaveText('Authorized');
  }
  const beforeExchange = resume?.beforeExchange ?? await state(request);
  if (!resume) await page.getByTestId('execute-main').click();
  await expect(page.getByTestId('main-outcome')).toContainText(denom === 'mGNOT' ? '65 mGNOT allocated earlier.' : '65 allocated earlier.');
  const exchanged = resume?.exchanged ?? await state(request);
  const original = exchanged.realm.deposits.find(d => d.id === main.laterId)!;
  expect(original.positions).toEqual([
    { owner: exchanged.accounts.mara, amount: amount('35000000') },
    { owner: exchanged.accounts.alice, amount: amount('40000000') },
    { owner: exchanged.accounts.bob, amount: amount('25000000') },
  ]);
  const executeReceipt = exchanged.receipts.find(r => r.operation === 'execute-main')!;
  expect(executeReceipt.ok).toBe(true);
  expect(executeReceipt.transfers.filter(t => t.denom === 'ugnot').reduce((n, t) => n + BigInt(t.amount), 0n)).toBe(scale(3_200_000n));
  expect(BigInt(beforeExchange.bankBalances[exchanged.accounts.mara]) - BigInt(exchanged.bankBalances[exchanged.accounts.mara])).toBe(scale(1_600_000n) + BigInt(executeReceipt.fee));
  const beforeEarlyGuard = await state(request);
  const earlyRelease = Number(exchanged.realm.deposits.find(d => d.id === main.firstId)!.releaseAt) * 1000;
  const earlyGuard = { executed: Date.parse(beforeEarlyGuard.network.blockTime) < earlyRelease, reason: resume ? 'The live exchange was resumed after its earlier release time had passed. No early claim was submitted during this continuation.' : 'Fresh uninterrupted run.' };
  if (earlyGuard.executed) {
    await expect(page.getByTestId('claim-main')).toBeDisabled();
    const earlyRefusal = await action(request, { kind: 'claim' });
    expect(earlyRefusal.ok).toBe(false);
    expect(earlyRefusal.snapshot!.realm).toEqual(exchanged.realm);
    expect(earlyRefusal.snapshot!.source).toEqual(exchanged.source);
    expect(earlyRefusal.receipts[0].transfers).toEqual([]);
  } else expect(resume).not.toBeNull();

  await page.locator('details.proof-panel > summary').click();
  const proofStateNow = await state(request);
  const proofBatchNow = proofStateNow.realm.batches.find(b => b.id === proof.batchId)!;
  const proofExpired = Date.parse(proofStateNow.network.blockTime) >= Number(proofBatchNow.expiresAt) * 1000;
  let challenged: Snapshot;
  if (resume && proofExpired) {
    // The separate 15-minute proof window elapsed while the original main exchange
    // was preserved for recovery. Do not attempt authorization against an expired batch.
    expect(proofBatchNow.authorized).toHaveLength(0);
    expect(proofBatchNow.settled).toBe(false);
    challenged = proofStateNow;
  } else {
    for (const party of ['mara', 'alice', 'bob']) {
      await page.getByTestId(`authorize-proof-${party}`).click();
      await expect(page.getByTestId(`authorize-proof-${party}`)).toHaveText('Authorized');
    }
    await page.getByTestId('challenge-proof').click();
    await expect(page.getByTestId('challenge-proof')).toHaveText('Proof batch settled — inspect both receipts', { timeout: 60_000 });
    challenged = await state(request);
    const refused = challenged.receipts.find(r => r.operation === 'fee-refusal')!;
    const control = challenged.receipts.find(r => r.operation === 'fee-valid-control')!;
    expect(refused.ok).toBe(false);
    expect(refused.transfers).toEqual([]);
    expect(control.ok).toBe(true);
    expect(refused.request).toEqual({ realm: challenged.network.realmPath, method: 'Execute', args: [proof.batchId, (scale(100000n) + 1n).toString()], send: amount('1600000') });
    expect(control.request).toEqual({ realm: challenged.network.realmPath, method: 'Execute', args: [proof.batchId, amount('100000')], send: amount('1600000') });
    const evidence = challenged.feeProof!;
    expect(evidence.before.realm).toEqual(evidence.afterRefusal.realm);
    expect(evidence.before.source).toEqual(evidence.afterRefusal.source);
    expect(evidence.refusalHash).toBe(refused.hash);
    expect(evidence.controlHash).toBe(control.hash);
    expect(evidence.before.realm.batches.find(b => b.id === proof.batchId)!.authorized).toHaveLength(3);
    for (const [address, balance] of Object.entries(evidence.before.bankBalances)) {
      expect(BigInt(evidence.afterRefusal.bankBalances[address])).toBe(BigInt(balance) - (address === challenged.accounts.mara ? BigInt(refused.fee) : 0n));
    }
    await expect(page.getByTestId('fee-proof-verdict')).toBeVisible();
    expect(challenged.realm.batches.find(b => b.id === proof.batchId)!.settled).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath('02-exchanged-desktop.png'), fullPage: true });

  const release = Number(exchanged.realm.deposits.find(d => d.id === main.firstId)!.releaseAt) * 1000;
  await expect.poll(async () => Date.parse((await state(request)).network.blockTime), { timeout: 240_000, intervals: [2000] }).toBeGreaterThan(release);
  await expect(page.getByTestId('claim-main')).toBeEnabled();
  const beforeClaim = await state(request);
  await page.getByTestId('claim-main').click();
  await expect(page.getByTestId('main-paid')).toHaveText(denom === 'mGNOT' ? '65 mGNOT received.' : '65 received.');
  const paid = await state(request);
  const claim = paid.receipts.find(r => r.operation === 'claim' && r.ok)!;
  expect(claim.transfers.filter(t => t.to === paid.accounts.mara && t.denom === 'ugnot').reduce((n, t) => n + BigInt(t.amount), 0n)).toBe(scale(65_000_000n));
  expect(BigInt(paid.bankBalances[paid.accounts.mara]) - BigInt(beforeClaim.bankBalances[paid.accounts.mara])).toBe(scale(65_000_000n) - BigInt(claim.fee));
  const first = paid.realm.deposits.find(d => d.id === main.firstId)!;
  const second = paid.realm.deposits.find(d => d.id === main.secondId)!;
  expect(first.collected && second.collected).toBe(true);
  expect(BigInt(first.paid) + BigInt(second.paid)).toBe(scale(65_000_000n));
  expect(BigInt(first.reserve) + BigInt(second.reserve)).toBe(scale(5_000_000n));
  expect(paid.realm.deposits.find(d => d.id === main.laterId)).toEqual(original);
  expect(first.positions.some(p => p.owner === paid.accounts.alice)).toBe(false);
  expect(first.rewardCredit).toBe(amount('2000000'));
  expect(paid.source.bankBalance).toBe(amount('286500000'));
  expect(paid.source.liability).toBe(amount('283500000'));
  expect(paid.realm.bankBalance).toBe(amount('8500000'));
  expect(paid.source.deposits.find(d => d.id === main.laterId)!.collected).toBe(false);
  expect(paid.source.deposits.find(d => d.id === main.laterId)!.principal).toBe(amount('100000000'));
  await page.screenshot({ path: testInfo.outputPath('03-mara-paid-desktop.png'), fullPage: true });

  // A fresh browser context has no exchange cookies or local storage.
  const client = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const rewardPage = await client.newPage();
  rewardPage.on('pageerror', error => errors.push(error.message));
  await rewardPage.goto('http://127.0.0.1:5173/rewards');
  const entitlement = rewardPage.getByTestId(`reward-deposit-${main.firstId}`);
  await expect(entitlement.getByTestId('reward-principal')).toHaveText(`0${denom}`);
  await expect(entitlement.getByTestId('reward-credit')).toHaveText(`2${denom}`);
  await rewardPage.screenshot({ path: testInfo.outputPath('04-alice-independent-client.png'), fullPage: true });
  const beforeReward = await state(request);
  await entitlement.getByTestId('reward-withdraw').click();
  await expect(entitlement.getByTestId('reward-withdraw')).toHaveText('Reward paid');
  await rewardPage.screenshot({ path: testInfo.outputPath('06-alice-reward-paid.png'), fullPage: true });
  const rewarded = await state(request);
  const reward = rewarded.receipts.find(r => r.operation === 'reward' && r.ok)!;
  expect(reward.transfers.filter(t => t.to === rewarded.accounts.alice && t.denom === 'ugnot').reduce((n, t) => n + BigInt(t.amount), 0n)).toBe(scale(2_000_000n));
  expect(BigInt(rewarded.bankBalances[rewarded.accounts.alice]) - BigInt(beforeReward.bankBalances[rewarded.accounts.alice])).toBe(scale(2_000_000n) - BigInt(reward.fee));
  expect(rewarded.realm.deposits.find(d => d.id === main.firstId)!.rewardCredit).toBe('0');
  expect(rewarded.realm.bankBalance).toBe(amount('6500000'));
  expect(rewarded.source).toEqual(paid.source);
  const replay = await action(request, { kind: 'reward', depositId: main.firstId });
  expect(replay.ok).toBe(false);
  expect(replay.snapshot!.realm).toEqual(rewarded.realm);
  await rewardPage.reload();
  await expect(rewardPage.getByTestId(`reward-deposit-${main.firstId}`).getByTestId('reward-withdraw')).toHaveText('Reward paid');
  for (const [width, height] of [[768, 1024], [390, 844], [320, 800]]) {
    await rewardPage.setViewportSize({ width, height });
    await rewardPage.emulateMedia({ reducedMotion: 'reduce' });
    expect(await rewardPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(rewardPage.getByTestId(`reward-deposit-${main.firstId}`).getByTestId('reward-withdraw')).toHaveText('Reward paid');
    await rewardPage.screenshot({ path: testInfo.outputPath(`07-reward-paid-${width}.png`), fullPage: true });
  }
  await client.close();

  for (const [width, height] of [[768, 1024], [390, 844], [320, 800]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.screenshot({ path: testInfo.outputPath(`05-paid-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByTestId('main-paid')).toBeVisible();
  }
  await page.keyboard.press('Control+Home');
  await page.goto('/');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main-content$/);
  await expect(page.locator('#main-content')).toBeFocused();
  expect(errors).toEqual([]);
  await mkdir('research/final-qa', { recursive: true });
  const provenance = resume ? { kind: 'continued live Onyx flow', startPoint: 'The trace records the empty state, setup, all three authorizations, and the single successful main exchange.', proofBatch: proofExpired ? 'The separate proof batch expired before this continuation; it was left untouched. Fee refusal and control remain evidenced by the separately dated archived Onyx flow.' : 'Proof challenge completed in this continuation.', continuation: 'Principal collection, reward withdrawal, and replay refusal were observed after resuming. The completed main exchange was not resubmitted.' } : undefined;
  const evidencePath = resume && proofExpired ? 'research/final-qa/flow-evidence-onyx-continuation.json' : `research/final-qa/flow-evidence${empty.network.environment === 'testnet' ? '-onyx' : ''}.json`;
  await writeFile(evidencePath, JSON.stringify({ verifiedAt: new Date().toISOString(), environment: empty.network.environment, ...(provenance ? { provenance } : {}), main, proof, earlyGuard, beforeExchange, exchanged, challenged, paid, rewarded, replay }, null, 2));
});

test('source outages expose a retry and never fabricate a payment', async ({ page }) => {
  await page.route('**/api/state', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }));
  await page.goto('/rewards');
  await expect(page.getByRole('heading', { name: 'Source unavailable.' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Source read failed');
  await expect(page.getByTestId('reward-withdraw')).toHaveCount(0);
  await page.unroute('**/api/state');
  await page.getByTestId('refresh-state').click();
  await expect(page.getByRole('heading', { name: 'Original reward entitlements' })).toBeVisible();
});

// Intercepted archived snapshots isolate the live client's stale-state guard;
// these controls do not claim to execute fresh native financial transactions.
for (const kind of ['claim', 'reward'] as const) {
  test(`a stale snapshot blocks ${kind} only after its fresh control enables signing`, async ({ page }) => {
    const archive = JSON.parse(await readFile('research/final-qa/flow-evidence-onyx.json', 'utf8'));
    const fixture: Snapshot = kind === 'claim' ? archive.exchanged : archive.paid;
    fixture.exchangePackageAddress ??= realmPackageAddress(fixture.network.realmPath);
    let stale = false;
    let actions = 0;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/state', route => {
      const snapshot = structuredClone(fixture);
      snapshot.network.catchingUp = false;
      snapshot.network.blockTime = new Date().toISOString();
      snapshot.network.observedAt = stale ? '2026-01-01T00:00:00Z' : new Date().toISOString();
      return route.fulfill({ json: snapshot });
    });
    await page.route('**/api/action', route => { actions++; return route.abort(); });
    await page.goto(kind === 'claim' ? '/' : '/rewards');
    const control = kind === 'claim' ? page.getByTestId('claim-main')
      : page.getByTestId(`reward-deposit-${archive.main.firstId}`).getByTestId('reward-withdraw');
    await expect(control, 'healthy baseline must actually allow the intended action').toBeEnabled();
    stale = true;
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'Chain observation is stale (maximum 30 seconds).' })).toBeVisible({ timeout: 1800 });
    await expect(control).toBeDisabled();
    await control.evaluate(element => (element as HTMLButtonElement).click());
    expect(actions, 'disabled stale control must not submit an action').toBe(0);
    expect(errors).toEqual([]);
  });
}
