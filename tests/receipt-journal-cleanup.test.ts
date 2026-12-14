import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const journalSuite = fileURLToPath(new URL('./receipt-journal.test.ts', import.meta.url));
const mode = process.env.RECEIPT_CLEANUP_TEST_MODE;

function variable(value: bigint) {
  const out=[];
  do { out.push(Number(value & 127n) | (value > 127n ? 128 : 0)); value >>= 7n; } while (value);
  return Buffer.from(out);
}
function field(n: number, input: string | Buffer) {
  const bytes=Buffer.from(input);
  return Buffer.concat([variable(BigInt(n*8+2)),variable(BigInt(bytes.length)),bytes]);
}
async function unsafeBaselineTeardown() {
  const local=await mkdtemp(join(tmpdir(),'standby-cleanup-red-'));
  const tx=Buffer.concat([field(1,'synthetic message'),field(2,field(2,'100000ugnot')),field(3,'synthetic signature')]);
  const hash=createHash('sha256').update(tx).digest('base64');
  const submission={hash,height:'123',actor:'synthetic-alice',operation:'reward',fee:null,cliOk:false,request:{realm:'synthetic/realm',method:'ClaimReward',args:['deposit-2'],send:'0'}};
  const fixture={submission,output:`HEIGHT: 123\nTX HASH: ${hash}\n`,journalFault:'park-owner',block:{block:{header:{height:'123',time:'2026-12-12T12:00:00Z'},data:{txs:[tx.toString('base64')]}}},results:{height:'123',results:{deliver_tx:[{ResponseBase:{Error:null,Events:[]}}]}}};
  await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
  await writeFile(join(local,'config.json'),JSON.stringify({accounts:{alice:'synthetic-alice'}}));
  await mkdir(join(local,'transactions/submissions'),{recursive:true});
  await writeFile(join(local,'transactions/submissions/123-synthetic.json'),JSON.stringify(submission));
  const child=spawn(process.execPath,[journalSuite,'--receipt-worker',local,'recover'],{stdio:['ignore','pipe','pipe','ipc']});
  let output='';
  child.stdout!.on('data',chunk=>{output+=chunk;});
  child.stderr!.on('data',chunk=>{output+=chunk;});
  let readyResolve:(value: void)=>void, lockedResolve:(value: void)=>void;
  const ready=new Promise<void>(resolve=>{readyResolve=resolve;});
  const locked=new Promise<void>(resolve=>{lockedResolve=resolve;});
  child.on('message',(message:any)=>{if(message.ready)readyResolve();if(message.locked)lockedResolve();});
  const closed=once(child,'close');
  child.send({start:true});
  await ready;
  await locked;
  await rm(local,{recursive:true,force:true});
  const rootWasRemovedWhileLive=child.exitCode===null&&child.signalCode===null;
  process.stdout.write(`CLEANUP_RED_ROOT_REMOVED_WITH_LIVE_WORKER=${rootWasRemovedWhileLive}\nCLEANUP_RED_ROOT=${local}\n`);
  try { assert.equal(rootWasRemovedWhileLive,false,'baseline cleanup removed the fixture root while its owned journal worker was still live'); }
  finally {
    if(child.exitCode===null&&child.signalCode===null&&child.connected)child.send({release:true});
    await closed;
    await rm(local,{recursive:true,force:true});
  }
}

async function runInnerProbe(probe: string, expectExit: number, required: string) {
  const childEnv={...process.env};
  delete childEnv.NODE_TEST_CONTEXT;
  childEnv.RECEIPT_CLEANUP_PROBE=probe;
  const child=spawn(process.execPath,['--test','--test-name-pattern=cleanup-probe',journalSuite],{
    cwd:process.cwd(),
    env:childEnv,
    stdio:['ignore','pipe','pipe'],
  });
  let output='';
  child.stdout!.on('data',chunk=>{output+=chunk;});
  child.stderr!.on('data',chunk=>{output+=chunk;});
  const closed=once(child,'close');
  const watchdog=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');},15000);
  const [code,signal]=await closed as [number|null,NodeJS.Signals|null];
  clearTimeout(watchdog);
  assert.equal(code,expectExit,output);
  assert.equal(signal,null,output);
  assert.match(output,new RegExp(required));
  const root=output.match(/CLEANUP_ROOT(?:_REMOVED|_PRESERVED)?=([^\r\n]+)/)?.[1];
  assert(root,`probe root marker missing\n${output}`);
  let exists=true;
  try { await stat(root); } catch (error:any) { if(error.code==='ENOENT')exists=false; else throw error; }
  return {output,root,exists};
}

test('cleanup-baseline-red: old teardown removes a live owner root', {skip:mode!=='red'}, async()=>{
  await unsafeBaselineTeardown();
});

test('cleanup supervisor: normal completion closes every owned child before root removal', {skip:mode==='red'}, async()=>{
  const result=await runInnerProbe('normal',0,'CLEANUP_ROOT_REMOVED=');
  assert.equal(result.exists,false,result.output);
  assert.match(result.output,/✔ cleanup-probe:normal/);
});

test('cleanup supervisor: assertion failure after lock closes the worker and preserves the original failure', {skip:mode==='red'}, async()=>{
  const result=await runInnerProbe('assertion',1,'SYNTHETIC_ASSERTION_AFTER_LOCK');
  assert.equal(result.exists,false,result.output);
  assert.match(result.output,/CLEANUP_ROOT_REMOVED=/);
});

test('cleanup supervisor: startup failure is closed before its root is removed', {skip:mode==='red'}, async()=>{
  const result=await runInnerProbe('startup',0,'CLEANUP_ROOT_REMOVED=');
  assert.equal(result.exists,false,result.output);
  assert.match(result.output,/✔ cleanup-probe:startup-failure/);
});

test('cleanup supervisor: unconfirmed termination preserves diagnostics and the root', {skip:mode==='red'}, async()=>{
  const result=await runInnerProbe('no-signal',0,'CLEANUP_OWNER_CLOSE_CONFIRMED=true');
  assert.equal(result.exists,false,result.output);
  assert.match(result.output,/CLEANUP_ROOT_PRESERVED=/);
  assert.match(result.output,/CLEANUP_ROOT_REMOVED=/);
});
