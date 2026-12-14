import { test, expect } from '@playwright/test';
const baseURL = process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:4188';
test.use({ baseURL, video: 'off' });
for (const [width, height] of [[390, 844], [320, 800], [768, 1024], [1440, 1000]]) {
  test(`initial recorded action is inside the ${width}px viewport with a keyboard destination`, async ({ page }, info) => {
    let api = 0;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => { api++; return route.abort(); });
    await page.setViewportSize({ width, height });
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible({ timeout: 3000 });
    const contribution = page.locator('.j-hero-action > span');
    await expect(contribution).toContainText('Two team-authored Gno realms, standby_source and standby, compose native custody and exact three-party settlement.');
    await expect(contribution).toBeVisible();
    if (width === 1440) await expect(contribution).toBeInViewport({ ratio: 1 });
    const action = page.getByRole('button', { name: 'See the recorded exchange', exact: true });
    const box = await action.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, 'primary recorded action must be usable before scrolling').toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const link of await page.locator('.j-top a').all()) {
      const target = await link.boundingBox();
      expect(target!.height, 'header links must retain a 44px touch target').toBeGreaterThanOrEqual(44);
      expect(target!.width).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: info.outputPath(`after-overview-${width}.png`) });
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to walkthrough' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#judge-main')).toBeFocused();
    expect(await page.getByRole('link', { name: 'Skip to walkthrough' }).evaluate(element => element.getBoundingClientRect().bottom <= 0)).toBe(true);
    for (const label of ['The bargain', 'Rights exchanged', 'Exact consent', 'Principal paid', 'Original reward']) {
      await page.getByRole('button', { name: label, exact: false }).last().click();
      await expect(page.getByTestId('judge-stage')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.screenshot({ path: info.outputPath(`after-reward-${width}.png`) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.locator('.j-stage').evaluate(element => getComputedStyle(element).animationName)).toBe('none');
    expect(api).toBe(0);
    expect(errors).toEqual([]);
  });
}

for (const [width, height] of [[320, 800], [390, 844]]) {
  test(`checkpoint controls follow visible top-to-bottom keyboard order at ${width}px`, async ({ page }) => {
    await page.route('**/api/**', route => route.abort());
    await page.setViewportSize({ width, height });
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible();
    await page.getByRole('button', { name: 'Exact consent', exact: false }).last().click();
    const previous = page.getByRole('button', { name: 'Previous checkpoint', exact: true });
    const next = page.getByRole('button', { name: 'Next: principal paid', exact: false });
    const previousBox = await previous.boundingBox();
    const nextBox = await next.boundingBox();
    expect(previousBox).not.toBeNull();
    expect(nextBox).not.toBeNull();
    expect(previousBox!.y + previousBox!.height, 'Previous is visually above Next').toBeLessThanOrEqual(nextBox!.y);
    await previous.focus();
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(previous).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
