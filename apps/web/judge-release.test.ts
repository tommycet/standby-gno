import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {readJudgeRelease,milli} from './judge-release.ts';
const flow=readFileSync('research/final-qa/flow-evidence-onyx.json','utf8');
const verification=readFileSync('research/final-qa/public-deployment/verification.json','utf8');
const bytes=(text:string)=>new TextEncoder().encode(text).buffer;
const release=(flowText:string,verificationText:string)=>readJudgeRelease(bytes(flowText),bytes(verificationText));
test('the browser accepts the exact pinned public archive and derives real amounts',async()=>{
 const accepted=await release(flow,verification);
 assert.equal(accepted.derived.principalGross,65000n);assert.equal(accepted.derived.rewardGross,2000n);
});
test('byte identity rejects any financial route schema status or archive drift before a story is accepted',async()=>{
 const mutations=[
 (x:any)=>x.rewarded.realm.deposits[1].rewardPaid='9999',
 (x:any)=>x.rewarded.accounts.alice='g1different',
 (x:any)=>x.exchanged.network.realmPath='gno.land/r/other',
 (x:any)=>x.earlyGuard.executed=true,
 (x:any)=>x.challenged.feeProof.stateUnchanged=false,
 (x:any)=>x.rewarded.receipts[0].ok=false,
 ];
 for(const mutate of mutations){const changed=JSON.parse(flow);mutate(changed);await assert.rejects(release(JSON.stringify(changed),verification),/pinned release/);}
 for(const v of ['', '{bad', verification+' ']) await assert.rejects(release(flow,v),/pinned release/);
 await assert.rejects(release(flow+' ',verification),/pinned release/);
 const changed=JSON.parse(verification);changed.transactions[0].nativeTransfers=[];
 await assert.rejects(release(flow,JSON.stringify(changed)),/pinned release/);
});
test('UTF-8 BOM bytes are rejected independently on each artifact before decoding',async()=>{
 await assert.rejects(release('\ufeff'+flow,verification),/pinned release/);
 await assert.rejects(release(flow,'\ufeff'+verification),/pinned release/);
});
test('mGNOT display uses exact integers including signed small values without floating rounding',()=>{
 for(const [raw,want] of [['0','0'],['1','0.001'],['1000','1'],['65000','65'],['-38500','-38.5'],['-98000','-98'],['123456789123456789','123456789123456.789']]) assert.equal(milli(raw),want);
});
