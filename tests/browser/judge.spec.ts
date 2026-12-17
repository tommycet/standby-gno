import { test, expect } from '@playwright/test';
test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:5173', video: 'off' });
test('recorded judge path is API-free and reveals real principal then original reward', async ({ page }) => {
  let apiCalls = 0;
  await page.route('**/api/**', route => { apiCalls++; return route.abort(); });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/judge');
  await expect(page.getByRole('heading', { name: 'Move collection rights. Keep deposit dates.' })).toBeVisible({ timeout: 3000 });
  await expect(page.getByText('Onyx · read-only archive', { exact: true })).toBeVisible();
  await expect(page.locator('.j-public')).toHaveAttribute('href', 'https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby:state');
  await expect(page.getByTestId('judge-ready')).toBeVisible();
  await page.getByRole('button', { name: 'See the recorded exchange' }).click();
  await expect(page.getByTestId('judge-stage')).toContainText('65 earlier');
  await page.getByRole('button', { name: 'Next: rights changed' }).click();
  await page.getByRole('button', { name: 'Next: fee control' }).click();
  const fees = page.getByTestId('fee-comparison');
  await expect(fees.getByRole('heading', { name: 'Accepted application fee', exact: true })).toBeVisible();
  await expect(fees).toContainText('0.1 mGNOT (100 ugnot): control committed.');
  await expect(fees.getByRole('heading', { name: 'Attempted application fee', exact: true })).toBeVisible();
  await expect(fees).toContainText('0.101 mGNOT (101 ugnot): altered call refused.');
  await page.getByRole('button', { name: 'Next: principal paid' }).click();
  await expect(page.getByTestId('judge-stage')).toContainText('1695975');
  await page.getByRole('button', { name: 'Next: original reward' }).click();
  await expect(page.getByTestId('judge-stage')).toContainText('1695976');
  await expect(page.getByTestId('judge-stage')).toContainText('A principal holder collected the source first');
  await page.getByText('Inspect the recorded evidence and trust boundary', { exact: true }).click();
  const realmLinks = page.locator('.j-links a[target="_blank"]');
  await expect(realmLinks).toHaveCount(4);
  await expect(realmLinks.nth(0)).toHaveAttribute('href', 'https://onyx.testnets.gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby:state');
  await expect(realmLinks.nth(1)).toHaveAttribute('href', 'https://onyx.testnets.gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby_source:state');
  await expect(realmLinks.nth(2)).toHaveAttribute('href', 'https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby:state');
  await expect(realmLinks.nth(3)).toHaveAttribute('href', 'https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source:state');
  await expect(page.getByText('December 7 links identify the recorded deployment.', { exact: false })).toBeVisible();
  expect(apiCalls).toBe(0);
  expect(errors).toEqual([]);
});

for (const [width, height] of [[320, 800], [390, 844]]) {
  test(`recorded testnet mode is visible before disclosure at ${width}x${height}`, async ({ page }, info) => {
    await page.route('**/api/**', route => route.abort());
    await page.setViewportSize({ width, height });
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible({ timeout: 3000 });
    const label = page.getByText('Onyx · read-only archive', { exact: true });
    await expect(label).toBeVisible({ timeout: 3000 });
    const labelBounds = await label.boundingBox();
    await expect(page.locator('.j-boundary details')).not.toHaveAttribute('open');
    await expect(page.getByText('Dec 7 Onyx playback · read-only · team-controlled signers', { exact: true })).toBeVisible();
    await expect(page.getByText('Saved receipts only; this page cannot sign or send transactions.', { exact: true })).toBeVisible();
    const bargain = page.getByTestId('priced-bargain');
    await expect(page.locator('.j-intro')).not.toContainText('Mara 100 later');
    const action = page.getByRole('button', { name: 'See the recorded exchange', exact: true });
    const actionBounds = await action.boundingBox();
    expect(actionBounds).not.toBeNull();
    expect(actionBounds!.y + actionBounds!.height).toBeLessThanOrEqual(height);
    await action.click();
    await expect(bargain).toBeInViewport();
    await expect(bargain).toContainText('Mara 100 later → 65 earlier + 35 later.');
    await expect(bargain).toContainText('Alice 40 later + 0.9 compensation.');
    await expect(bargain).toContainText('Bob 25 later + 5 earlier + 0.6 compensation.');
    const bounds = { label: labelBounds, bargain: await bargain.boundingBox() };
    for (const box of [bounds.label, bounds.bargain]) {
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(height);
    }
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width);
    await info.attach('mode-geometry', { body: JSON.stringify({ width, height, scrollWidth, ...bounds }), contentType: 'application/json' });
    await page.screenshot({ path: info.outputPath(`testnet-${width}x${height}.png`) });
  });
}
