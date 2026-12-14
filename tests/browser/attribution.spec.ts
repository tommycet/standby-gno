import { test, expect } from '@playwright/test';

test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:5318', video: 'off' });

test('active Gno attribution stays visible in the recorded root after evidence rejection', async ({ page }) => {
  await page.route('**/evidence/flow-evidence-onyx.json', route => route.fulfill({ status: 404, body: 'synthetic unavailable' }));
  await page.goto('/judge');
  const attribution = page.getByRole('link', { name: 'Built on Gno.land', exact: true });
  await expect(attribution).toBeVisible();
  await expect(attribution).toHaveAttribute('href', 'https://gno.land');
  await expect(page.getByRole('alert')).toContainText('Evidence unavailable. No outcome accepted.');
  await expect(attribution).toBeVisible();
});

for (const path of ['/', '/rewards']) {
  test(`active Gno attribution remains in the ${path === '/' ? 'exchange' : 'rewards'} loading and error states`, async ({ page }) => {
    let release!: () => void;
    await page.route('**/api/state', async route => {
      await new Promise<void>(resolve => { release = resolve; });
      await route.fulfill({ status: 503, json: { error: 'synthetic state unavailable' } });
    });
    await page.goto(path);
    const attribution = page.getByRole('link', { name: 'Built on Gno.land', exact: true });
    await expect(attribution).toBeVisible();
    await expect(attribution).toHaveAttribute('href', 'https://gno.land');
    release();
    await expect(page.getByRole('alert')).toContainText('Source read failed');
    await expect(attribution).toBeVisible();
  });
}
