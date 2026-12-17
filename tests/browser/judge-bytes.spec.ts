import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
test.use({baseURL:process.env.JUDGE_BASE_URL??'http://127.0.0.1:4173',video:'off'});
for (const name of ['flow-evidence-onyx.json','verification.json']) {
 test(`BOM-prefixed ${name} fails closed before any accepted story, then exact bytes recover`,async({page})=>{
  let bad=true,api=0;
  await page.route('**/api/**',route=>{api++;return route.abort();});
  const path=name==='verification.json'?'research/final-qa/public-deployment/verification.json':`research/final-qa/${name}`;
  const original=readFileSync(path);
  await page.route(`**/evidence/${name}`,route=>route.fulfill({contentType:'application/json',body:bad?Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),original]):original}));
  await page.goto('/judge');
  const ready=page.getByTestId('judge-ready');
  const rejected=page.getByRole('heading',{name:'Evidence unavailable. No outcome accepted.'});
  await expect(ready.or(rejected)).toBeVisible();
  await expect(ready,'BOM-prefixed evidence must not mount a success story').toHaveCount(0,{timeout:2000});
  await expect(rejected).toBeVisible();
  await expect(page.getByTestId('judge-stage')).toHaveCount(0);
  await expect(page.locator('.j-proof')).toHaveCount(0);
  bad=false;await page.getByRole('button',{name:'Retry recorded evidence'}).click();
  await expect(ready).toBeVisible();
  await expect(page.getByTestId('judge-stage')).toContainText('One agreement changes collection rights.');
  expect(api).toBe(0);
 });
}
