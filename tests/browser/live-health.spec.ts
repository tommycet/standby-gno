import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
test.use({baseURL:'http://127.0.0.1:5173',video:'off'});
test('live UI refuses a freshly observed catching-up chain while healthy control enables setup',async({page})=>{
 const archive=JSON.parse(readFileSync('research/final-qa/flow-evidence-onyx.json','utf8'));
 const state=structuredClone(archive.beforeExchange);
 state.realm.deposits=[];state.realm.batches=[];state.fixtures=null;state.receipts=[];state.feeProof=null;
 state.network.blockTime=new Date().toISOString();state.network.observedAt=new Date().toISOString();state.network.catchingUp=false;
 await page.route('**/api/state',route=>route.fulfill({json:state}));
 let posts=0;await page.route('**/api/action',route=>{posts++;return route.abort();});
 await page.goto('/');await expect(page.getByTestId('setup')).toBeEnabled();
 state.network.catchingUp=true;
 await page.reload();
 await expect(page.getByTestId('setup')).toBeDisabled({timeout:3000});
 await expect(page.getByRole('status').filter({hasText:'Chain is catching up'})).toBeVisible();
 expect(posts).toBe(0);
});
