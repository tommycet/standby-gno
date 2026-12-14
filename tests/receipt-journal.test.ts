import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { registerHooks } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { once } from 'node:events';

// Disposable Node workers only. Every worker replaces the native module before importing chain.ts.
// No worker can launch a gnokey or reach an RPC transport.
if (process.argv[2] === '--receipt-worker') {
  const local = process.argv[3], mode = process.argv[4];
  const fixture = JSON.parse(await readFile(join(local, 'fixture.json'), 'utf8'));
  Object.assign(globalThis, { __receiptJournal: fixture });
  const native = new URL('../scripts/native.mjs', import.meta.url).href;
  let signalledLock = false;
  const hook = registerHooks({load(url, context, next) {
    if (url === 'node:child_process') throw new Error('Nested/native subprocess forbidden');
    if (url !== native) return next(url, context);
    return {format: 'module', shortCircuit: true, source: `
      import { appendFile } from 'node:fs/promises';
      const f = globalThis.__receiptJournal;
      export const LOCAL = ${JSON.stringify(local)};
      export const RPC = 'http://synthetic.invalid';
      export const CHAIN_ID = 'synthetic';
      export async function status() { return {}; }
      export async function key() {
        await appendFile(LOCAL + '/broadcasts.jsonl', 'synthetic-key-call\\n');
        const error = new Error('synthetic writer rejected after output');
        Object.assign(error, {nativeOutput: f.output, nativeTerminationUnconfirmed: true, nativeChildPid: process.pid});
        throw error;
      }
      export async function rpc(path) {
        if (f.rpcDelay) await new Promise(resolve => setTimeout(resolve, f.rpcDelay));
        if (path === '/block?height=' + f.submission.height) return f.block;
        if (path === '/block_results?height=' + f.submission.height) return f.results;
        throw new Error('Unexpected synthetic RPC');
      }
    `};
  }});
  // Instrument real filesystem primitives to park/fail at the journal commit boundary.
  // Only this worker is affected; the real exclusive open/recheck/rename still run.
  if (fixture.journalFault) {
    const {syncBuiltinESMExports} = await import('node:module');
    const fs = (await import('node:fs')).default.promises;
    const originalOpen=fs.open, originalRename=fs.rename;
    fs.open=async function(path: any, flags: any, mode: any) {
      if (String(path).endsWith('.lock') && fixture.journalFault==='lock-open-error') throw Object.assign(new Error('Synthetic lock open denied'), {code:'EACCES'});
      const handle=await originalOpen(path,flags,mode);
      if (String(path).endsWith('.lock') && !signalledLock) {
        signalledLock=true;
        if(fixture.journalFault==='park-owner') {
          process.send!({locked:true}); await once(process,'message');
        }
        if(fixture.journalFault==='corrupt-after-lock') await writeFile(join(local,'transactions/receipts.jsonl'),'{"hash":');
      }
      if(String(path).endsWith('.tmp') && fixture.journalFault==='temp-write-error') handle.writeFile=async()=>{throw new Error('Synthetic journal write error');};
      return handle;
    } as typeof fs.open;
    fs.rename=async function(from: any,to: any) {
      if(fixture.journalFault==='rename-error') throw new Error('Synthetic atomic replace error');
      return originalRename(from,to);
    };
    syncBuiltinESMExports();
  }
  try {
    const chain = await import('../server/chain.ts');
    process.send!({ready: true});
    await once(process, 'message');
    if (mode === 'submit') {
      const s=fixture.submission;
      await chain.call('alice', s.request.realm, s.request.method, s.request.args, s.request.send, s.operation);
      throw new Error('Expected native rejection');
    }
    const rows = await chain.reconcileReceipts();
    process.send!({rows});
  } catch (error: any) {
    process.send!({error: error.message, unconfirmed: error.nativeTerminationUnconfirmed, output: error.nativeOutput});
  } finally { hook.deregister(); process.disconnect!(); }
} else {
  function variable(value: bigint) {
    const out=[];
    do {out.push(Number(value & 127n) | (value > 127n ? 128 : 0));value >>= 7n;} while(value);
    return Buffer.from(out);
  }
  function field(n: number, input: string | Buffer) {
    const b=Buffer.from(input); return Buffer.concat([variable(BigInt(n*8+2)),variable(BigInt(b.length)),b]);
  }
  async function setup(persist=true) {
    const local=await mkdtemp(join(tmpdir(), 'standby-journal-'));
    const bytes=Buffer.concat([field(1,'synthetic message'),field(2,field(2,'100000ugnot')),field(3,'synthetic signature')]);
    const hash=createHash('sha256').update(bytes).digest('base64');
    const submission={hash,height:'123',actor:'synthetic-alice',operation:'reward',fee:null,cliOk:false,
      request:{realm:'synthetic/realm',method:'ClaimReward',args:['deposit-2'],send:'0'}};
    const fixture={submission,output:`HEIGHT: 123\nTX HASH: ${hash}\npartial trailing metrics\n`, journalFault:'',
      block:{block:{header:{height:'123',time:'2026-12-12T12:00:00Z'},data:{txs:[bytes.toString('base64')]}}},
      results:{height:'123',results:{deliver_tx:[{ResponseBase:{Error:null,Events:[]}}]}}};
    await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
    await writeFile(join(local,'config.json'),JSON.stringify({accounts:{alice:'synthetic-alice'}}));
    await mkdir(join(local,'transactions/submissions'),{recursive:true});
    if(persist) await writeFile(join(local,'transactions/submissions/123-synthetic.json'),JSON.stringify(submission));
    return {local,fixture};
  }
  const workersByRoot = new Map<string, Set<any>>();
  async function cleanupFixture(local: string) {
    const workers = [...(workersByRoot.get(local) ?? [])];
    const unconfirmed = [];
    for (const worker of workers) {
      if (!worker.closed) {
        if (worker.child.exitCode === null && worker.child.signalCode === null) {
          try { worker.child.kill('SIGTERM'); } catch { /* close confirmation decides whether cleanup is safe */ }
          await Promise.race([worker.closedPromise, new Promise(resolve => setTimeout(resolve, 250))]);
          if (!worker.closed) {
            try { worker.child.kill('SIGKILL'); } catch { /* close confirmation decides whether cleanup is safe */ }
            await Promise.race([worker.closedPromise, new Promise(resolve => setTimeout(resolve, 500))]);
          }
        } else await Promise.race([worker.closedPromise, new Promise(resolve => setTimeout(resolve, 250))]);
      }
      if (!worker.closed) unconfirmed.push(worker);
    }
    if (unconfirmed.length) {
      const diagnostic = {
        at: new Date().toISOString(),
        reason: 'Owned receipt worker close was not confirmed; fixture root preserved.',
        workers: unconfirmed.map(worker => ({ pid: worker.child.pid, exitCode: worker.child.exitCode, signalCode: worker.child.signalCode, output: worker.output })),
      };
      await writeFile(join(local, 'cleanup-diagnostic.json'), JSON.stringify(diagnostic, null, 2));
      throw new Error(`Owned receipt worker close unconfirmed; fixture root preserved: ${local}`);
    }
    const closedPids = workers.map(worker => worker.child.pid);
    await rm(local,{recursive:true,force:true});
    workersByRoot.delete(local);
    return { closedPids, removed: true };
  }
  async function worker(local: string, mode='recover') {
    const preloads=process.execArgv.flatMap((arg,i,args)=>arg==='--import'?['--import',args[i+1]]:arg.startsWith('--import=')?[arg]:[]);
    const child=spawn(process.execPath,[...preloads,fileURLToPath(import.meta.url),'--receipt-worker',local,mode],{stdio:['ignore','pipe','pipe','ipc']});
    let output='', response:any, lockedResolve:()=>void;
    const locked=new Promise<void>(resolve=>{lockedResolve=resolve;});
    assert(child.stdout && child.stderr);
    child.stdout.on('data',b=>{output+=b;}); child.stderr.on('data',b=>{output+=b;});
    const rootWorkers=workersByRoot.get(local) ?? new Set<any>();
    workersByRoot.set(local,rootWorkers);
    let closeResolve:(value: any)=>void;
    const handle:any={child,output:'',closed:false,closedPromise:new Promise(resolve=>{closeResolve=resolve;})};
    rootWorkers.add(handle);
    child.on('message',(m:any)=>{if(m.locked)lockedResolve(); else if(!m.ready)response=m;});
    const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
    child.once('close',(code,signal)=>{handle.closed=true;closeResolve({code,signal});});
    // This handle belongs only to this disposable child, which has never exited when signalled.
    const timer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');},8000);
    handle.done=handle.closedPromise.then(async()=>{clearTimeout(timer);const exit:any=await exited;assert.equal(exit.code,0,output);return response;});
    handle.done.catch(()=>{});
    handle.output=output;
    child.stdout.on('data',()=>{handle.output=output;});child.stderr.on('data',()=>{handle.output=output;});
    await new Promise<void>((resolve,reject)=>{
      child.on('message',(m:any)=>{if(m.ready)resolve();});
      child.once('error',reject);child.once('exit',()=>reject(new Error('Worker exited before readiness: '+output)));
    });
    return {child,done:handle.done,closedPromise:handle.closedPromise,get closed(){return handle.closed;},get output(){return output;},locked,start:()=>child.send({start:true})};
  }
  async function run(local: string, mode='recover') { const w=await worker(local,mode); w.start(); return w.done; }
  async function journal(local: string) {return (await readFile(join(local,'transactions/receipts.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));}
  async function noSigning(local: string) {await assert.rejects(readFile(join(local,'broadcasts.jsonl')),{code:'ENOENT'});}

  test('receipt-cost-01 restart after rejecting writer exit recovers exact known hash with zero new signing', async t => {
    const {local,fixture}=await setup(false);
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      const rejected=await run(local,'submit');
      assert.equal(rejected.unconfirmed,true);assert.equal(rejected.output,fixture.output);
      assert.match(rejected.error,/do not resubmit/i);
      assert((await readFile(join(local,'transactions/cli.log'),'utf8')).includes(fixture.output));
      const files=await readdir(join(local,'transactions/submissions'));assert.equal(files.length,1);
      const submission=JSON.parse(await readFile(join(local,'transactions/submissions',files[0]),'utf8'));
      assert.equal(submission.hash,fixture.submission.hash);assert.equal(submission.fee,null);
      assert.deepEqual(submission.request,fixture.submission.request);
      const recovered=await run(local);
      assert.equal(recovered.rows.length,1);assert.equal(recovered.rows[0].hash,fixture.submission.hash);
      assert.equal(recovered.rows[0].fee,'100000');assert.equal((await journal(local)).length,1);
      assert.deepEqual((await run(local)).rows,[]);
      assert.equal((await readFile(join(local,'broadcasts.jsonl'),'utf8')).trim().split('\n').length,1);
  });

  test('receipt-cost-04 separate simultaneous processes recover one physical/logical row and restart returns none', async t => {
    const {local}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      const workers=await Promise.all(Array.from({length:6},()=>worker(local)));
      workers.forEach(w=>w.start());
      const results=await Promise.all(workers.map(w=>w.done));
      assert(results.every(r=>!r.error),JSON.stringify(results));
      assert.equal(results.flatMap(r=>r.rows).length,1);
      assert.equal((await journal(local)).length,1);
      assert.deepEqual((await run(local)).rows,[]);
      await noSigning(local);
  });

  test('receipt-cost-04 unknown lock is never stolen and explicit owner cleanup permits restarted recovery', async t => {
    const {local}=await setup();const lock=join(local,'transactions/receipts.jsonl.lock');
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      const sentinel='unknown lock owner; do not steal';await writeFile(lock,sentinel);
      const blocked=await run(local);assert.match(blocked.error,/locked.*pending.*do not resubmit/i);
      assert.equal(await readFile(lock,'utf8'),sentinel);
      await assert.rejects(readFile(join(local,'transactions/receipts.jsonl')),{code:'ENOENT'});
      // This test created the sentinel; no process owns it.
      await rm(lock);
      assert.equal((await run(local)).rows.length,1);assert.deepEqual((await run(local)).rows,[]);
      await noSigning(local);
  });

  test('receipt-cost-04 malformed existing journal releases own lock and preserves bytes until explicit repair', async t => {
    const {local}=await setup();const path=join(local,'transactions/receipts.jsonl');
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      await writeFile(path,'{"hash":');
      assert((await run(local)).error);
      assert.equal(await readFile(path,'utf8'),'{"hash":');
      await assert.rejects(readFile(path+'.lock'),{code:'ENOENT'});
      await writeFile(path,'');assert.equal((await run(local)).rows.length,1);await noSigning(local);
  });

  test('receipt-cost-04 active lock survives another process timeout until its owner commits', async t => {
    const {local,fixture}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      fixture.journalFault='park-owner';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
      const owner=await worker(local);owner.start();await owner.locked;
      fixture.journalFault='';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
      const blocked=await run(local);assert.match(blocked.error,/locked.*do not resubmit/i);
      owner.child.send({release:true});assert.equal((await owner.done).rows.length,1);
      assert.equal((await journal(local)).length,1);assert.deepEqual((await run(local)).rows,[]);await noSigning(local);
  });

  test('receipt-cost-04 writer crash leaves an unstealable lock and restart recovers only after explicit fixture cleanup', async t => {
    const {local,fixture}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
      fixture.journalFault='park-owner';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
      const owner=await worker(local);owner.start();await owner.locked;
      const exited=once(owner.child,'exit');
      const expectedExit=owner.done.catch((error: unknown)=>error);
      assert.equal(owner.child.exitCode,null);owner.child.kill('SIGKILL');
      const [code,signal]=await exited;assert.equal(code,null);assert.equal(signal,'SIGKILL');await expectedExit;
      fixture.journalFault='';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
      const blocked=await run(local);assert.match(blocked.error,/locked.*do not resubmit/i);
      await assert.rejects(readFile(join(local,'transactions/receipts.jsonl')),{code:'ENOENT'});
      // Exact disposable owner has exited, so this test may remove only its own sentinel.
      await rm(join(local,'transactions/receipts.jsonl.lock'));
      assert.equal((await run(local)).rows.length,1);assert.deepEqual((await run(local)).rows,[]);await noSigning(local);
  });

  test('receipt-cost-04 lock acquisition, parse, write and replace failures preserve state and release only owned locks', async t => {
    for(const fault of ['lock-open-error','corrupt-after-lock','temp-write-error','rename-error']) await t.test(fault,async t=>{
      const {local,fixture}=await setup();
      t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);});
        fixture.journalFault=fault;await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
        const failed=await run(local);assert.match(failed.error,/pending.*do not resubmit/i);
        await assert.rejects(readFile(join(local,'transactions/receipts.jsonl.lock')),{code:'ENOENT'});
        assert.deepEqual((await readdir(join(local,'transactions'))).filter(f=>f.endsWith('.tmp')),[]);
        if(fault==='corrupt-after-lock') {
          assert.equal(await readFile(join(local,'transactions/receipts.jsonl'),'utf8'),'{"hash":');
          await writeFile(join(local,'transactions/receipts.jsonl'),'');
        } else await assert.rejects(readFile(join(local,'transactions/receipts.jsonl')),{code:'ENOENT'});
        fixture.journalFault='';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
        assert.equal((await run(local)).rows.length,1);await noSigning(local);
    });
  });

  const cleanupProbe = process.env.RECEIPT_CLEANUP_PROBE;
  test('cleanup-probe:normal', {skip: cleanupProbe !== 'normal'}, async t => {
    const {local}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);console.log(`CLEANUP_ROOT_REMOVED=${local}`);});
    console.log(`CLEANUP_ROOT=${local}`);
    const w=await worker(local);w.start();
    assert.equal((await w.done).rows.length,1);
    assert(w.closed,'worker close must be observed before the test can clean its root');
  });

  test('cleanup-probe:assertion-after-lock', {skip: cleanupProbe !== 'assertion'}, async t => {
    const {local,fixture}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);console.log(`CLEANUP_ROOT_REMOVED=${local}`);});
    fixture.journalFault='park-owner';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
    console.log(`CLEANUP_ROOT=${local}`);
    const owner=await worker(local);owner.start();await owner.locked;
    throw new Error('SYNTHETIC_ASSERTION_AFTER_LOCK');
  });

  test('cleanup-probe:startup-failure', {skip: cleanupProbe !== 'startup'}, async t => {
    const {local}=await setup();
    t.after(async()=>{const result=await cleanupFixture(local);assert.equal(result.removed,true);console.log(`CLEANUP_ROOT_REMOVED=${local}`);});
    await writeFile(join(local,'fixture.json'),'not-json');
    console.log(`CLEANUP_ROOT=${local}`);
    await assert.rejects(worker(local),/Worker exited before readiness/);
  });

  test('cleanup-probe:no-signal-preserves-root', {skip: cleanupProbe !== 'no-signal'}, async t => {
    const {local,fixture}=await setup();
    let owner:any, originalKill:any;
    t.after(async()=>{
      if(owner&&!owner.closed) {
        if(originalKill)owner.child.kill=originalKill;
        if(owner.child.connected)owner.child.send({release:true});
        await owner.closedPromise;
      }
      await cleanupFixture(local);
    });
    fixture.journalFault='park-owner';await writeFile(join(local,'fixture.json'),JSON.stringify(fixture));
    owner=await worker(local);owner.start();await owner.locked;
    originalKill=owner.child.kill;
    owner.child.kill=()=>false;
    await assert.rejects(cleanupFixture(local),/close unconfirmed.*fixture root preserved/i);
    assert.equal((await readFile(join(local,'fixture.json'),'utf8')).length>0,true);
    const diagnostic=JSON.parse(await readFile(join(local,'cleanup-diagnostic.json'),'utf8'));
    assert.equal(diagnostic.workers[0].pid,owner.child.pid);
    console.log(`CLEANUP_ROOT_PRESERVED=${local}`);
    owner.child.kill=originalKill;
    owner.child.send({release:true});
    await owner.done;
    assert(owner.closed,'worker close must be observed after its owner releases the parked journal');
    console.log('CLEANUP_OWNER_CLOSE_CONFIRMED=true');
    const result=await cleanupFixture(local);assert.equal(result.removed,true);
    console.log(`CLEANUP_ROOT_REMOVED=${local}`);
  });
}
