import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const recorded = JSON.parse(readFileSync('research/final-qa/flow-evidence-onyx.json', 'utf8'));
const milli = (ugnot: string) => { const value = BigInt(ugnot); const fraction = (value % 1000n).toString().padStart(3, '0').replace(/0+$/, ''); return `${value / 1000n}${fraction ? `.${fraction}` : ''}`; };
type PayoutReceipt = { actor: string; fee: string; transfers: { from: string; to: string; denom: string; amount: string }[] };
function recordedWalletDelta(receipt: PayoutReceipt) {
  const delta = receipt.transfers.filter(t => t.denom === 'ugnot').reduce((sum, t) =>
    sum + (t.to === receipt.actor ? BigInt(t.amount) : 0n) - (t.from === receipt.actor ? BigInt(t.amount) : 0n), -BigInt(receipt.fee));
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(Number(delta) / 1000);
}

test.use({ baseURL: process.env.JUDGE_BASE_URL ?? 'http://127.0.0.1:4190', video: 'off' });
test('accepted overview uses the supported recorded heading', async ({ page }) => {
  await page.goto('/judge');
  await expect(page.getByTestId('judge-ready')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'One agreement changes collection rights.', exact: true })).toBeVisible({ timeout: 2000 });
});

for (const [width, height] of [[320,800], [390,844], [768,1024], [1440,1000]]) {
  test(`computed wallet deltas have comparable emphasis at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible();
    for (const [label, operation, scope] of [['Principal paid', 'claim', 'claim'], ['Original reward', 'reward', 'reward transaction']]) {
      const receipt = recorded.rewarded.receipts.find((r: { operation: string; ok: boolean }) => r.operation === operation && r.ok);
      await page.getByRole('button', { name: label, exact: false }).last().click();
      const net = page.getByTestId('payout-net');
      await expect(net).toBeVisible({ timeout: 2000 });
      await expect(net).toHaveRole('strong');
      await expect(net).toHaveText(`${recordedWalletDelta(receipt)} mGNOT wallet delta`);
      const cost = page.locator('.j-payoff .j-cost');
      await expect(cost).toContainText(`For this ${scope}, not a lifecycle return.`);
      await expect(page.locator('.j-payoff > strong')).toContainText(/mGNOT (gross principal|original reward) paid/);
      const typography = await net.evaluate(element => {
        const gross = element.closest('.j-payoff')!.querySelector(':scope > strong')!;
        const result = getComputedStyle(element), original = getComputedStyle(gross);
        return { resultSize: parseFloat(result.fontSize), grossSize: parseFloat(original.fontSize),
          resultWeight: Number(result.fontWeight), grossWeight: Number(original.fontWeight) };
      });
      expect(typography.resultSize).toBeGreaterThanOrEqual(typography.grossSize * 0.75);
      expect(typography.resultSize).toBeLessThanOrEqual(typography.grossSize);
      expect(typography.resultWeight).toBeGreaterThanOrEqual(typography.grossWeight);
      const box = await net.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await expect(page.locator('.j-payoff')).toContainText('requires prior source collection by a principal holder');
  });
}
for (const [width,height] of [[320,800],[390,844]]) {
  test(`the complete priced archive bargain and action fit the initial ${width}px screen`, async ({page}) => {
    await page.setViewportSize({width,height});
    await page.goto('/judge');
    await expect(page.getByTestId('judge-ready')).toBeVisible();
    const bargain=page.getByTestId('priced-bargain');
    await page.getByRole('button',{name:'See the recorded exchange',exact:true}).click();
    await expect(bargain).toBeVisible();
    await expect(bargain).toContainText('65 earlier + 35 later');
    await expect(bargain).toContainText('40 later + 0.9 compensation');
    await expect(bargain).toContainText('25 later + 5 earlier + 0.6 compensation');
    await expect(bargain).toContainText('1.6 separately: 1.5 compensation + 0.1 application fee');
    await expect(bargain).toContainText('57-minute');
    await expect(bargain).toContainText('extra native chain costs');
    const box=await bargain.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y+box!.height).toBeLessThanOrEqual(height);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
test('payout totals put native cost and net change beside gross before receipts',async({page})=>{
  await page.goto('/judge');
  await expect(page.getByTestId('judge-ready')).toBeVisible();
  for(const [label,expected] of [['Principal paid','65 gross − 103.5 native fee = -38.5'],['Original reward','2 gross − 100 native fee = -98']]){
    await page.getByRole('button',{name:label,exact:false}).last().click();
    await expect(page.locator('.j-payoff .j-cost')).toContainText(expected);
    const cost=await page.locator('.j-payoff .j-cost').boundingBox();
    const receipt=await page.locator('.j-stage .j-receipt').boundingBox();
    expect(cost!.y+cost!.height).toBeLessThan(receipt!.y);
  }
 await page.getByRole('button',{name:'Principal paid',exact:false}).last().click();
 await expect(page.getByTestId('main-execution-delta')).toContainText('receipt cash delta is -354.1 mGNOT');
 await expect(page.getByTestId('main-execution-delta')).toContainText('after attached funding and native fees');
});
test('fee comparison exposes actual unchanged rights source and grants',async({page})=>{
 await page.goto('/judge'); await expect(page.getByTestId('judge-ready')).toBeVisible();
 await page.getByRole('button',{name:'Fee control',exact:false}).last().click();
 const proof=page.getByTestId('fee-comparison');
 const fees=recorded.challenged.feeProof;
 await expect(proof).toContainText('Accepted application fee'); await expect(proof).toContainText(`${milli(fees.acceptedFee)} mGNOT (${fees.acceptedFee} ugnot)`);
 await expect(proof).toContainText('Attempted application fee'); await expect(proof).toContainText(`${milli(fees.refusedFee)} mGNOT (${fees.refusedFee} ugnot)`);
 await expect(proof).toContainText(`${milli(fees.fundedTotal)} mGNOT attached payment (${fees.fundedTotal} ugnot)`);
 const refused=recorded.challenged.receipts.find((receipt:{operation:string})=>receipt.operation==='fee-refusal');
 await expect(proof).toContainText(`Native transaction cost of the refused call: ${milli(refused.fee)} mGNOT (${refused.fee} ugnot)`);
 for(const label of ['Source unchanged','Principal rights unchanged','Authorizations unchanged'])await expect(proof).toContainText(label);
 for(const [width,height] of [[320,800],[390,844]]){
  await page.setViewportSize({width,height});
  await proof.scrollIntoViewIfNeeded();
  await expect(proof).toContainText(`${milli(fees.acceptedFee)} mGNOT`);
  await expect(proof).toContainText(`${milli(fees.refusedFee)} mGNOT`);
  await expect(proof).toContainText(`${milli(refused.fee)} mGNOT`);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
});
test('new economic and bargain surfaces fail closed on byte mutation',async({page})=>{
 await page.route('**/evidence/flow-evidence-onyx.json',async route=>{const response=await route.fetch();return route.fulfill({response,body:(await response.text())+'\n'});});
 await page.goto('/judge');await expect(page.getByRole('alert')).toContainText('No outcome accepted');
 await expect(page.getByTestId('priced-bargain')).toHaveCount(0);await expect(page.getByTestId('fee-comparison')).toHaveCount(0);await expect(page.locator('.j-payoff')).toHaveCount(0);
});
