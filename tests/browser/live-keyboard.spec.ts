import { test, expect } from '@playwright/test';

for (const route of ['/', '/rewards']) {
  test(`keyboard skip reaches live ${route} content after asynchronous client mounting`, async ({ page }) => {
    const errors: string[] = [];
    let actions = 0;
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route('**/api/state', request => request.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.route('**/api/action', request => { actions++; return request.abort(); });
    // Deterministically exercise the dev-only lazy import, not a financial fixture.
    await page.route('**/App.tsx*', async request => {
      await new Promise(resolve => setTimeout(resolve, 250));
      await request.continue();
    });
    await page.goto(route);
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await skip.waitFor({ state: 'attached' });
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    await expect(page).toHaveURL(/#main-content$/);
    expect(actions).toBe(0);
    expect(errors).toEqual([]);
  });
}
