import {test,expect} from '@playwright/test';
import {readFileSync,mkdirSync} from 'node:fs';
const production=process.env.JUDGE_BASE_URL??'http://127.0.0.1:4173';
test.use({baseURL:production,video:'off'});
for(const width of [320,390,768,1440]) test(`recorded production walkthrough fits ${width}px with keyboard and raw evidence`,async({page})=>{
 let api=0;await page.route('**/api/**',route=>{api++;return route.abort();});
 await page.setViewportSize({width,height:900});await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('/');await expect(page.getByTestId('judge-ready')).toBeVisible();
 await expect(page.locator('body')).not.toContainText('Fund the real demo');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 mkdirSync('docs/media/judge-shots',{recursive:true});
 await page.screenshot({path:`docs/media/judge-shots/overview-${width}.png`,fullPage:true});
 await page.getByRole('button',{name:'Original reward',exact:false}).last().focus();
 await page.keyboard.press('Enter');
 await expect(page.getByTestId('judge-stage')).toContainText('1695976');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:`docs/media/judge-shots/reward-${width}.png`,fullPage:true});
 const proof=page.locator('details.j-proof').filter({has:page.getByText('Inspect the recorded evidence and trust boundary',{exact:true})});
 const summary=proof.locator(':scope > summary'),costs=page.locator('#recorded-cash-costs');
 await expect(summary).toHaveCount(1);
 await expect(costs).not.toHaveAttribute('open');
 await expect(proof.locator('pre')).not.toBeVisible();
 await summary.click();
 await expect(proof.locator('pre')).toBeVisible();
 await expect(costs).not.toHaveAttribute('open');expect(api).toBe(0);
});
for(const kind of ['missing','malformed','wrong-route','wrong-receipt']) test(`recorded proof fails closed on ${kind} then recovers by explicit retry`,async({page})=>{
 let bad=true,api=0;await page.route('**/api/**',route=>{api++;return route.abort();});
 await page.route('**/evidence/flow-evidence-onyx.json',async route=>{
  if(!bad)return route.continue();
  if(kind==='missing')return route.fulfill({status:404,body:'not here'});
  if(kind==='malformed')return route.fulfill({contentType:'application/json',body:'{bad'});
  const changed=JSON.parse(readFileSync('research/final-qa/flow-evidence-onyx.json','utf8'));
  if(kind==='wrong-route')changed.rewarded.network.realmPath='gno.land/r/not-standby';
  else changed.rewarded.receipts.find((r:{operation:string})=>r.operation==='reward').transfers=[];
  return route.fulfill({json:changed});
 });
 await page.goto('/judge');
 await expect(page.getByRole('heading',{name:'Evidence unavailable. No outcome accepted.'})).toBeVisible();
 await expect(page.getByTestId('judge-ready')).toHaveCount(0);await expect(page.getByTestId('judge-stage')).toHaveCount(0);
 await expect(page.getByText('65 mGNOT principal reached Mara.',{exact:true})).toHaveCount(0);
 bad=false;await page.getByRole('button',{name:'Retry recorded evidence'}).click();
 await expect(page.getByTestId('judge-ready')).toBeVisible();expect(api).toBe(0);
});
test('production legacy and live paths never mount the signer client',async({page})=>{
 let api=0;await page.route('**/api/**',route=>{api++;return route.abort();});
 for(const path of ['/rewards','/live']){await page.goto(path);await expect(page.getByTestId('judge-ready')).toBeVisible();await expect(page.locator('body')).not.toContainText('Chosen signer');}
 expect(api).toBe(0);
});
