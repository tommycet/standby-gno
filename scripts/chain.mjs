import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, symlink, access, copyFile, stat, rename } from 'node:fs/promises';
import { openSync, closeSync, constants } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ROOT, LOCAL, RPC, CHAIN_ID, NETWORK, SOURCE, REALM, key, status, delay, publicTestSeed } from './native.mjs';

if (NETWORK !== 'local') throw new Error('chain:start/stop manage only the local node. Use onyx:prepare/deploy for public testnet.');

async function exists(path) { try { await access(path); return true; } catch { return false; } }

async function processToken(pid) {
  try {
    const text = await readFile(`/proc/${pid}/stat`, 'utf8');
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    return fields[0] === 'Z' ? null : fields[19];
  } catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return null; throw error; }
}
async function ownedNode() {
  const raw = await readFile(resolve(LOCAL, 'node.pid'), 'utf8');
  const pid = Number(raw);
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(pid) || pid <= 1) throw new Error('PID ownership mismatch; invalid PID preserved');
  const token = await processToken(pid);
  if (token === null) return { pid, token };
  const args = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0');
  const binary = resolve(ROOT, '.toolchains/bin/gnoland');
  const executable = args[0] === binary || (args[0] === process.execPath && args[1] === binary);
  const data = args.indexOf('-data-dir');
  if (!executable || data < 0 || data !== args.lastIndexOf('-data-dir') || args[data + 1] !== resolve(LOCAL, 'node')) throw new Error('PID ownership mismatch; existing process preserved');
  return { pid, token };
}
async function waitForExit(pid, token) {
  const until = Date.now() + 2000;
  do {
    if (await processToken(pid) !== token) return true;
    await delay(25);
  } while (Date.now() < until);
  return false;
}
async function stop() {
  if (!await exists(resolve(LOCAL, 'node.pid'))) return;
  const node = await ownedNode();
  if (node.token !== null) {
    try { process.kill(node.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    if (!await waitForExit(node.pid, node.token)) {
      const current = await ownedNode();
      if (current.token === node.token) process.kill(node.pid, 'SIGKILL');
      if (!await waitForExit(node.pid, node.token)) throw new Error('Local node did not exit; state preserved.');
    }
  }
  console.log('Local STANDBY node stopped; state preserved.');
}

async function settles(promise) {
  let timer;
  try {
    return await Promise.race([promise.then(() => true), new Promise(accept => { timer = setTimeout(() => accept(false), 2000); })]);
  } finally { clearTimeout(timer); }
}

async function start(signal) {
  let running;
  try { running = await status({ signal }); }
  catch (error) { if (error.cause?.code !== 'ECONNREFUSED') throw error; }
  if (running) {
    let config;
    try { config = JSON.parse(await readFile(resolve(LOCAL, 'config.json'), 'utf8')); } catch {}
    if (!config?.deployed || config.chainId !== CHAIN_ID || config.rpcUrl !== RPC || config.sourcePath !== SOURCE || config.realmPath !== REALM) throw new Error('Existing local endpoint has no completed owned configuration; state preserved.');
    const owned = await ownedNode();
    if (owned.token === null) throw new Error('Existing local endpoint is not the configured owned node; state preserved.');
    signal.throwIfAborted();
    console.log('STANDBY local node already running.');
    return;
  }
  if (await exists(LOCAL)) throw new Error('Existing local run preserved. Stop the old node, then move .local/standby aside for a new run.');
  const runtime = resolve(ROOT, '.toolchains/gno-onyx');
  const required = [
    ['.toolchains/bin/gnoland', 'executable'],
    ['.toolchains/bin/gnokey', 'executable'],
    ['.toolchains/gno-onyx/gnovm/stdlibs', 'directory'],
    ['.toolchains/gno-onyx/tm2', 'directory'],
    ['.toolchains/gno-onyx/gno.land/genesis/genesis_params.toml', 'file'],
    ['.toolchains/gno-onyx/gno.land/genesis/genesis_txs.jsonl', 'file'],
  ];
  for (const [relative, kind] of required) {
    try {
      const info = await stat(resolve(ROOT, relative));
      if (kind === 'directory' ? !info.isDirectory() : !info.isFile()) throw new Error('Wrong resource type');
      if (kind === 'executable') await access(resolve(ROOT, relative), constants.X_OK);
    } catch {
      throw new Error(`Incomplete local Gno runtime: ${relative}. Run npm run toolchain:install before chain:start.`);
    }
  }
  signal.throwIfAborted();
  await mkdir(dirname(LOCAL), { recursive: true, mode: 0o700 });
  try { await mkdir(LOCAL, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Existing local run preserved. Stop the old node, then move .local/standby aside for a new run.');
    throw error;
  }
  let child;
  let childClosed;
  let spawnError;
  function requireLiveChild() {
    signal.throwIfAborted();
    if (spawnError) throw spawnError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Local node exited before startup completed; inspect ${LOCAL}/node.log`);
  }
  async function loggedKey(args, input, logName) {
    let result;
    try { result = await key(args, input, { signal }); }
    catch (error) {
      if (typeof error.nativeOutput === 'string') {
        try { await writeFile(resolve(LOCAL, logName), `${error.nativeOutput}\n${error.message}\n`); }
        catch (recording) { error.message += `. Could not preserve command log: ${recording.message}`; }
      }
      throw error;
    }
    await writeFile(resolve(LOCAL, logName), result.text);
    return result;
  }
  try {
    signal.throwIfAborted();
    await mkdir(resolve(LOCAL, 'keys'), { mode: 0o700 });
    const accounts = {};
    for (const [index, name] of ['operator', 'mara', 'alice', 'bob'].entries()) {
      const result = await loggedKey(['add', '-recover', '-index', String(index), '-home', resolve(LOCAL, 'keys'), '-insecure-password-stdin', name], `${publicTestSeed}\n\n\n`, `key-${name}.log`);
      if (result.code !== 0) throw new Error(`Could not create local ${name} fixture key`);
      const address = result.text.match(/addr:\s*(g1[a-z0-9]+)/)?.[1];
      if (!address) throw new Error(`Missing ${name} fixture address`);
      accounts[name] = address;
    }
    const minimal = resolve(LOCAL, 'root');
    await mkdir(resolve(minimal, 'examples'), { recursive: true });
    await mkdir(resolve(minimal, 'gno.land/genesis'), { recursive: true });
    for (const name of ['gnovm', 'tm2']) await symlink(resolve(ROOT, '.toolchains/gno-onyx', name), resolve(minimal, name), 'dir');
    for (const name of ['genesis_params.toml', 'genesis_txs.jsonl']) await copyFile(resolve(ROOT, '.toolchains/gno-onyx/gno.land/genesis', name), resolve(minimal, 'gno.land/genesis', name));
    await writeFile(resolve(minimal, 'gno.land/genesis/genesis_balances.txt'), Object.values(accounts).map(address => `${address}=10000000000000ugnot`).join('\n') + '\n');
    signal.throwIfAborted();
    const log = openSync(resolve(LOCAL, 'node.log'), 'a', 0o600);
    try {
      child = spawn(resolve(ROOT, '.toolchains/bin/gnoland'), ['start', '-lazy', '-skip-genesis-sig-verification', '-gnoroot-dir', minimal, '-genesis-balances-file', resolve(minimal, 'gno.land/genesis/genesis_balances.txt'), '-data-dir', resolve(LOCAL, 'node'), '-genesis', resolve(LOCAL, 'genesis.json'), '-chainid', CHAIN_ID, '-log-level', 'error'], { cwd: ROOT, env: { ...process.env, GNOROOT: runtime }, detached: true, stdio: ['ignore', log, log] });
    } finally { closeSync(log); }
    childClosed = new Promise(accept => child.once('close', accept));
    child.on('error', error => { spawnError = error; });
    await new Promise((accept, reject) => {
      child.once('spawn', accept);
      child.once('error', reject);
    });
    await writeFile(resolve(LOCAL, 'node.pid'), String(child.pid));
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      requireLiveChild();
      try { const s = await status({ signal }); if (BigInt(s.sync_info.latest_block_height) > 0n) { ready = true; break; } }
      catch (error) { signal.throwIfAborted(); if (error.message?.startsWith('Wrong network:')) throw error; }
      await delay(200, { signal });
    }
    requireLiveChild();
    if (!ready) throw new Error(`Local node not ready; inspect ${LOCAL}/node.log`);
    const config = { chainId: CHAIN_ID, rpcUrl: RPC, sourcePath: SOURCE, realmPath: REALM, accounts, deployed: false };
    await writeFile(resolve(LOCAL, 'config.json'), JSON.stringify(config, null, 2));
    for (const [path, directory] of [[SOURCE, 'standby_source'], [REALM, 'standby']]) {
      const result = await loggedKey(['maketx', 'addpkg', '-home', resolve(LOCAL, 'keys'), '-insecure-password-stdin', '-pkgpath', path, '-pkgdir', resolve(ROOT, 'chain', directory), '-gas-fee', '1000000ugnot', '-gas-wanted', '200000000', '-max-deposit', '500000000ugnot', '-chainid', CHAIN_ID, '-remote', RPC, 'operator'], '\n', `deploy-${directory}.log`);
      if (result.code !== 0 || !result.text.includes('OK!')) throw new Error(`Deployment failed; inspect ${LOCAL}/deploy-${directory}.log`);
      requireLiveChild();
    }
    requireLiveChild();
    config.deployed = true;
    await writeFile(resolve(LOCAL, 'config.json'), JSON.stringify(config, null, 2));
    requireLiveChild();
    child.unref();
    console.log(`STANDBY deployed to ${CHAIN_ID} at ${RPC}. Local fixture keys only.`);
  } catch (error) {
    try {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        if (!await settles(childClosed)) {
          child.kill('SIGKILL');
          if (!await settles(childClosed)) throw new Error('Owned child did not exit after SIGKILL');
        }
      }
      if (error.nativeTerminationUnconfirmed) throw new Error(`Native child PID ${error.nativeChildPid} termination could not be confirmed`);
    } catch (cleanup) {
      child?.unref();
      throw new Error(`${error.message}. Cleanup failed: ${cleanup.message}; active state preserved at ${LOCAL}. Inspect the owned PID before retrying.`, { cause: error });
    }
    const failed = `${LOCAL}-failed-${randomUUID()}`;
    try { await rename(LOCAL, failed); }
    catch (preservation) { throw new Error(`${error.message}. Child stopped but failed-state quarantine failed: ${preservation.message}; active state preserved at ${LOCAL}.`, { cause: error }); }
    throw new Error(`${error.message}. Failed local attempt preserved at ${failed}; no automatic retry or rollback.`, { cause: error });
  }
}

if (process.argv[2] === 'start') {
  const cancellation = new AbortController();
  const interrupt = signal => cancellation.abort(new Error(`Local startup cancelled by ${signal}`));
  const sigint = () => interrupt('SIGINT');
  const sigterm = () => interrupt('SIGTERM');
  process.on('SIGINT', sigint);
  process.on('SIGTERM', sigterm);
  try { await start(cancellation.signal); }
  finally { process.off('SIGINT', sigint); process.off('SIGTERM', sigterm); }
}
else if (process.argv[2] === 'stop') await stop();
else throw new Error('Usage: node scripts/chain.mjs start|stop');
