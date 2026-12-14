import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT, LOCAL, NETWORK, RPC, CHAIN_ID, key, status, delay } from './native.mjs';
if (NETWORK !== 'onyx') throw new Error('Set STANDBY_NETWORK=onyx. This script never manages mainnet.');
const exists = async path => { try { await access(path); return true; } catch { return false; } };
const configPath = resolve(LOCAL, 'config.json');
const save = async (name, data) => writeFile(resolve(LOCAL, name), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
const readConfig = async () => JSON.parse(await readFile(configPath, 'utf8'));
async function prepare() {
  await status();
  if (await exists(configPath)) { console.log(JSON.stringify(await readConfig(), null, 2)); return; }
  const home = resolve(LOCAL, 'keys');
  if (await exists(home)) throw new Error('Existing keys without config preserved; inspect before continuing.');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const accounts = {};
  for (const name of ['operator', 'mara', 'alice', 'bob']) {
    const result = await key(['add', '-home', home, '-insecure-password-stdin', '-nobackup', name], '\n\n');
    if (result.code !== 0) throw new Error(`Could not generate fresh ${name} demo key; output withheld.`);
    const address = result.text.match(/addr:\s*(g1[a-z0-9]+)/)?.[1];
    if (!address) throw new Error(`Missing generated ${name} address; inspect key listing locally.`);
    accounts[name] = address;
  }
  const sourcePath = `gno.land/r/${accounts.operator}/standby_source`;
  const realmPath = `gno.land/r/${accounts.operator}/standby`;
  const manifest = [];
  for (const directory of ['standby_source', 'standby']) {
    const target = resolve(LOCAL, 'packages', directory);
    await mkdir(target, { recursive: true });
    for (const name of await readdir(resolve(ROOT, 'chain', directory))) {
      if (!(name === 'gnomod.toml' || (name.endsWith('.gno') && !name.endsWith('_test.gno')))) continue;
      const original = await readFile(resolve(ROOT, 'chain', directory, name), 'utf8');
      const staged = original.replaceAll('gno.land/r/standby_source', sourcePath).replaceAll('gno.land/r/standby', realmPath);
      await writeFile(resolve(target, name), staged);
      manifest.push({ file: `${directory}/${name}`, originalSha256: createHash('sha256').update(original).digest('hex'), deployedSha256: createHash('sha256').update(staged).digest('hex') });
    }
  }
  await save('package-manifest.json', { at: new Date().toISOString(), transformation: 'Only namespace/module/import/identity path substitution; original production logic unchanged.', manifest });
  const config = { chainId: CHAIN_ID, rpcUrl: RPC, sourcePath, realmPath, accounts, deployed: false, displayDenom: 'mGNOT' };
  await save('config.json', config);
  console.log(JSON.stringify(config, null, 2));
}
async function fund() {
  await status();
  const c = await readConfig();
  const { bankBalance } = await import('../server/chain.ts');
  if (await exists(resolve(LOCAL, 'faucet-attempt.json'))) throw new Error('A faucet attempt is already recorded. Inspect its receipt and on-chain balance; never blindly replay.');
  const before = await bankBalance(c.accounts.operator);
  if (before !== '0') throw new Error('Operator already funded; faucet request not needed.');
  const request = { address: c.accounts.operator, chain_id: CHAIN_ID };
  await save('faucet-attempt.json', { at: new Date().toISOString(), request, before });
  const response = await fetch('https://faucet-agent.onyx.testnets.gno.land/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(60_000) });
  const body = await response.text();
  const after = await bankBalance(c.accounts.operator);
  const receipt = { at: new Date().toISOString(), status: response.status, retryAfter: response.headers.get('retry-after'), body, before, after };
  await save('faucet-receipt.json', receipt);
  console.log(JSON.stringify(receipt, null, 2));
  if (!response.ok || BigInt(after) <= BigInt(before)) throw new Error('Faucet funding not confirmed. Inspect recorded outcome and balance.');
}
async function deploy() {
  await status();
  const c = await readConfig();
  const { bankBalance, sourceState, realmState } = await import('../server/chain.ts');
  for (const actor of ['mara', 'alice', 'bob']) {
    if (BigInt(await bankBalance(c.accounts[actor])) > 0n) continue;
    const name = `fund-${actor}.log`;
    if (await exists(resolve(LOCAL, name))) throw new Error(`Prior ${actor} funding attempt preserved; inspect before retry.`);
    await writeFile(resolve(LOCAL, name), 'STARTED; inspect chain before replay if interrupted.\n');
    const r = await key(['maketx', 'send', '-home', resolve(LOCAL, 'keys'), '-insecure-password-stdin', '-chainid', CHAIN_ID, '-remote', RPC, '-to', c.accounts[actor], '-send', '5000000ugnot', '-gas-fee', '100000ugnot', '-gas-wanted', '10000000', 'operator'], '\n');
    await writeFile(resolve(LOCAL, name), r.text);
    if (r.code !== 0 || BigInt(await bankBalance(c.accounts[actor])) !== 5000000n) throw new Error(`Unconfirmed ${actor} funding; inspect ${name}.`);
    console.log(`Funded ${actor}: 5 test GNOT for chain costs and milli-GNOT fixture.`);
  }
  for (const [directory, path, query] of [['standby_source', c.sourcePath, sourceState], ['standby', c.realmPath, realmState]]) {
    let live = false;
    try { await query(); live = true; } catch {}
    const log = resolve(LOCAL, `deploy-${directory}.log`);
    if (!live && !await exists(log)) {
      await writeFile(log, 'STARTED; inspect chain before replay if interrupted.\n');
      const r = await key(['maketx', 'addpkg', '-home', resolve(LOCAL, 'keys'), '-insecure-password-stdin', '-pkgpath', path, '-pkgdir', resolve(LOCAL, 'packages', directory), '-gas-fee', '1000000ugnot', '-gas-wanted', '200000000', '-max-deposit', '25000000ugnot', '-chainid', CHAIN_ID, '-remote', RPC, 'operator'], '\n');
      await writeFile(log, r.text);
      if (r.code !== 0 || !r.text.includes('OK!')) throw new Error(`Submission not confirmed. Inspect ${log}; no automatic rebroadcast.`);
      console.log(`Submitted ${path}; waiting for public approval and callable state.`);
    }
    for (let attempt = 0; !live && attempt < 120; attempt++) {
      try { const state = await query(); await save(`${directory}-initial-state.json`, state); live = true; } catch { await delay(5000); }
    }
    if (!live) throw new Error(`Package not yet callable: ${path}. Prior submission preserved; rerun deploy to check status without resubmitting.`);
    console.log(`Callable: ${path}`);
  }
  c.deployed = true;
  await save('config.json', c);
  console.log(`Confirmed deployed and callable on ${CHAIN_ID}; public demo is denominated in mGNOT, not GNOT.`);
}
const command = process.argv[2];
if (command === 'prepare') await prepare();
else if (command === 'fund') await fund();
else if (command === 'deploy') await deploy();
else throw new Error('Usage: STANDBY_NETWORK=onyx node scripts/onyx.mjs prepare|fund|deploy');
