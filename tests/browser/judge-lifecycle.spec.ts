import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const flowBytes = readFileSync('apps/web/public/evidence/flow-evidence-onyx.json');
const verificationBytes = readFileSync('apps/web/public/evidence/verification.json');
const flow = JSON.parse(flowBytes.toString());
const parties = ['mara', 'alice', 'bob', 'operator'] as const;
const receipts = [...new Map([flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded, flow.replay]
  .flatMap(snapshot => snapshot.receipts).map(receipt => [receipt.hash, receipt])).values()] as any[];
function wallet(selected: any[], address: string) {
  return selected.reduce((totals, receipt) => {
    if (receipt.actor === address) totals.fees += BigInt(receipt.fee);
    for (const transfer of receipt.transfers) if (transfer.denom === 'ugnot') {
      if (transfer.to === address) totals.incoming += BigInt(transfer.amount);
      if (transfer.from === address) totals.outgoing += BigInt(transfer.amount);
    }
    totals.delta = totals.incoming - totals.outgoing - totals.fees;
    return totals;
  }, { fees: 0n, incoming: 0n, outgoing: 0n, delta: 0n });
}

test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:4190', video: 'off' });
for (const [width, height] of [[1440, 1000], [320, 800], [390, 844]]) {
  test('recorded cash-cost link opens the actual scoped ledger by keyboard at ' + width + 'px', async ({ page }, info) => {
    const unexpected: string[] = [], errors: string[] = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:4190').origin || url.pathname.startsWith('/api/')) {
        unexpected.push(url.pathname); return route.abort();
      }
      return route.continue();
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible();
    const cta = page.getByRole('button', { name: 'See the recorded exchange', exact: true });
    const bargain = page.getByTestId('priced-bargain');
    const link = page.getByRole('link', { name: 'Recorded cash costs', exact: true });
    await expect(link, 'The priced bargain needs a real recorded cash-cost explanation link').toBeVisible();
    await expect(link).toHaveAttribute('href', '#recorded-cash-costs');
    await expect(bargain).toContainText('65 earlier + 35 later');
    await expect(bargain).toContainText('40 later + 0.9 compensation');
    await expect(bargain).toContainText('25 later + 5 earlier + 0.6 compensation');
    await expect(bargain).toContainText('1.6 separately: 1.5 compensation + 0.1 application fee');
    const disclosure = page.locator('#recorded-cash-costs');
    const summary = disclosure.locator(':scope > summary');
    await expect(summary, 'The below-walkthrough ledger needs a semantic disclosure control').toHaveCount(1);
    await expect(disclosure).not.toHaveAttribute('open', '');
    const bounds = await Promise.all([cta, bargain, page.locator('.j-boundary'), link].map(async locator => {
      const box = await locator.boundingBox(); expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y).toBeGreaterThanOrEqual(0); expect(box!.y + box!.height).toBeLessThanOrEqual(height);
      return box!;
    }));
    await page.screenshot({ path: info.outputPath('costs-closed-' + width + '.png'), fullPage: true });
    await cta.focus(); await page.keyboard.press('Tab'); await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(disclosure).toHaveAttribute('open', '');
    await expect(summary).toBeFocused();
    const main = page.getByTestId('main-cash-costs');
    await expect(main).toContainText('Two transactions only');
    const selected = receipts.filter(receipt => receipt.operation === 'execute-main' || (receipt.operation === 'claim' && receipt.ok));
    const totals = wallet(selected, flow.rewarded.accounts.mara);
    for (const value of [totals.fees, totals.outgoing, totals.incoming, totals.delta]) await expect(main).toContainText(value + ' ugnot');
    await expect(main).toContainText('no immediate cash');
    await expect(page.getByTestId('cost-scope')).toContainText(receipts.length + ' unique receipts');
    await expect(page.getByTestId('cost-scope')).toContainText('main + proof + refusal/replay');
    for (const party of parties) {
      const address = flow.rewarded.accounts[party];
      const totals = wallet(receipts, address);
      const outstanding = flow.rewarded.realm.deposits.reduce((sum: bigint, deposit: any) =>
        sum + deposit.positions.filter((p: any) => p.owner === address).reduce((n: bigint, p: any) => n + BigInt(p.amount), 0n), 0n);
      const row = page.getByTestId('cash-ledger-' + party);
      for (const value of [totals.fees, totals.incoming, totals.outgoing, totals.delta, outstanding]) await expect(row).toContainText(value + ' ugnot');
    }
    for (const text of ['not completed lifecycle losses or profits', 'reward liabilities', 'deployment fees', 'account creation', 'all-cost profit remains unknown']) await expect(disclosure).toContainText(text);
    await expect(page.getByRole('link', { name: 'Download complete recorded flow', includeHidden: true })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Download archived block verification', includeHidden: true })).toHaveCount(1);
    const ledgerBounds = await page.locator('[data-testid^="cash-ledger-"]').evaluateAll(elements => elements.map(element => {
      const r = element.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width, top: r.top, bottom: r.bottom };
    }));
    for (const box of ledgerBounds) { expect(box.x).toBeGreaterThanOrEqual(0); expect(box.right).toBeLessThanOrEqual(width); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('costs-open-' + width + '.png'), fullPage: true });
    const disclosureBounds = await disclosure.boundingBox();
    await info.attach('cost-bounds.json', { body: JSON.stringify({ width, height, cta: bounds[0], bargain: bounds[1], boundary: bounds[2], link: bounds[3], ledgerBounds, disclosureBounds }, null, 2), contentType: 'application/json' });
    const mara = page.getByTestId('cash-ledger-mara');
    await mara.screenshot({ path: info.outputPath('ledger-mara-' + width + '.png') });
    const pairs = await mara.locator('dl > div').evaluateAll(elements => elements.map(element => {
      const label = element.querySelector('dt')!, value = element.querySelector('dd')!;
      const a = label.getBoundingClientRect(), b = value.getBoundingClientRect();
      return { label: label.textContent, value: value.textContent, labelX: a.x, labelTop: a.top, labelBottom: a.bottom,
        valueX: b.x, valueTop: b.top, valueBottom: b.bottom, valueRight: b.right };
    }));
    await info.attach('mara-pairs-' + width + '.json', { body: JSON.stringify(pairs, null, 2), contentType: 'application/json' });
    expect(pairs.map(pair => pair.label)).toEqual(['Native fees', 'Transfers in', 'Transfers out', 'Receipt cash delta',
      'Outstanding principal', 'Uncollected source reward', 'Funded reward credit']);
    for (const pair of pairs) expect(pair.value).toMatch(/^-?[\d.]+ mGNOT \(-?\d+ ugnot\)$/);
    if (width <= 390) for (const [index, pair] of pairs.entries()) {
      expect(pair.valueTop - pair.labelBottom, pair.label + ': value must sit below its label').toBeGreaterThanOrEqual(2);
      expect(pair.valueTop - pair.labelBottom, pair.label + ': within-pair spacing').toBeLessThanOrEqual(8);
      expect(Math.abs(pair.valueX - pair.labelX), pair.label + ': common left edge').toBeLessThanOrEqual(1);
      expect(pair.valueRight).toBeLessThanOrEqual(width);
      if (index) {
        const between = pair.labelTop - pairs[index - 1].valueBottom;
        expect(between, pair.label + ': clear pair separation').toBeGreaterThanOrEqual(12);
        expect(between).toBeGreaterThan(pair.valueTop - pair.labelBottom);
      }
    }
    await page.keyboard.press('Space'); await expect(disclosure).not.toHaveAttribute('open', '');
    await page.keyboard.press('Enter'); await expect(disclosure).toHaveAttribute('open', '');
    expect(unexpected).toEqual([]); expect(errors).toEqual([]);
  });
}
for (const name of ['flow-evidence-onyx.json', 'verification.json']) {
  test('altered publisher ' + name + ' rejects before cost outcomes and exact retry recovers', async ({ page }) => {
    let changed = true;
    const original = name === 'verification.json' ? verificationBytes : flowBytes;
    await page.route('**/evidence/' + name, route => route.fulfill({ contentType: 'application/json', body: changed ? Buffer.concat([original, Buffer.from([10])]) : original }));
    await page.goto('/judge');
    await expect(page.getByRole('alert')).toContainText('No outcome accepted');
    await expect(page.getByTestId('judge-ready')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Recorded cash costs', exact: true })).toHaveCount(0);
    await expect(page.locator('#recorded-cash-costs')).toHaveCount(0);
    await expect(page.getByTestId('main-cash-costs')).toHaveCount(0);
    await expect(page.getByTestId('cash-ledger-mara')).toHaveCount(0);
    changed = false; await page.getByRole('button', { name: 'Retry recorded evidence' }).click();
    await expect(page.getByTestId('judge-ready')).toBeVisible();
    await page.getByRole('link', { name: 'Recorded cash costs', exact: true }).click();
    await expect(page.getByTestId('cash-ledger-mara')).toBeVisible();
  });
}
