import { test, expect, type APIResponse, type Response as BrowserResponse } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { chainWriteHealth } from '../../shared/health.ts';
import { realmPackageAddress } from '../../shared/realm-address.ts';
import type { Action, ActionResult, Batch, Party, Receipt, Snapshot } from '../../shared/model.ts';

// Parent execution only: a NEW EMPTY local node and DEV/API with EARLY_SECONDS=240.
// This independent scenario never overwrites the canonical winning-flow evidence.
test.use({ baseURL: process.env.STANDBY_LOCAL_REVOKE_BASE_URL ?? 'http://127.0.0.1:5173', video: 'off' });
test.describe.configure({ retries: 0 });
const parties: Party[] = ['mara', 'alice', 'bob'];
const desktop = { width: 1440, height: 1000 };
const executeCommand: Action = { kind: 'execute', fixture: 'main' };

function loopback(value: string): URL {
  const url = new URL(value);
  expect(url.protocol, 'local HTTP target required before any request').toBe('http:');
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(url.hostname);
  expect(url.username + url.password + url.search + url.hash).toBe('');
  expect(url.pathname).toBe('/');
  expect(url.port, 'explicit local port required').not.toBe('');
  return url;
}
function batch(snapshot: Snapshot): Batch {
  expect(snapshot.fixtures, 'fixture identity must be known; stop, never rerun setup').not.toBeNull();
  const found = snapshot.realm.batches.filter(b => b.id === snapshot.fixtures!.main.batchId);
  expect(found).toHaveLength(1);
  return found[0];
}
function knownReceipt(receipt: Receipt, before: Snapshot, after: Snapshot) {
  expect(receipt.hash, 'unknown/pending identity stops; never resubmit').toMatch(/^[A-Za-z0-9+/]{43}=$/);
  expect(Buffer.from(receipt.hash, 'base64')).toHaveLength(32);
  expect(Buffer.from(receipt.hash, 'base64').toString('base64')).toBe(receipt.hash);
  expect(receipt.height).toMatch(/^[1-9][0-9]*$/);
  expect(BigInt(receipt.height)).toBeGreaterThanOrEqual(BigInt(before.network.height));
  expect(BigInt(receipt.height)).toBeLessThanOrEqual(BigInt(after.network.height));
  expect(receipt.fee, 'use the observed native fee, never a fixed assumed cost').toMatch(/^(0|[1-9][0-9]*)$/);
  expect(Object.values(after.accounts)).toContain(receipt.actor);
}
function addedReceipts(before: Snapshot, after: Snapshot, result: ActionResult, count: number): Receipt[] {
  const previous = new Map(before.receipts.map(r => [r.hash, r]));
  expect(previous.size).toBe(before.receipts.length);
  expect(new Set(after.receipts.map(r => r.hash)).size).toBe(after.receipts.length);
  for (const receipt of before.receipts) expect(after.receipts.filter(r => r.hash === receipt.hash)).toEqual([receipt]);
  const added = after.receipts.filter(r => !previous.has(r.hash));
  expect(added, 'exact newly committed set must match this HTTP response').toHaveLength(count);
  expect(result.receipts).toEqual(added);
  for (const receipt of added) knownReceipt(receipt, before, after);
  return added;
}
function wallets(before: Snapshot, after: Snapshot, receipts: Receipt[], flows: [string, bigint][] = []) {
  expect(Object.keys(after.bankBalances).sort()).toEqual(Object.keys(before.bankBalances).sort());
  const deltas = new Map<string, bigint>();
  for (const [address, amount] of flows) deltas.set(address, (deltas.get(address) ?? 0n) + amount);
  for (const receipt of receipts) deltas.set(receipt.actor, (deltas.get(receipt.actor) ?? 0n) - BigInt(receipt.fee));
  for (const [address, balance] of Object.entries(before.bankBalances)) {
    expect(BigInt(after.bankBalances[address]), 'exact observed wallet delta for ' + address).toBe(BigInt(balance) + (deltas.get(address) ?? 0n));
  }
}
function grantOnly(before: Snapshot, after: Snapshot, grants: string[]) {
  const expected = structuredClone(before.realm);
  expected.batches.find(b => b.id === before.fixtures!.main.batchId)!.authorized = grants;
  expect(after.realm, 'all positions, revisions, immutable batch terms and proof batch stay fixed').toEqual(expected);
  expect(after.source, 'source custody, liability and rewards stay fixed').toEqual(before.source);
  expect(after.fixtures).toEqual(before.fixtures);
  expect(after.feeProof).toEqual(before.feeProof);
}

test('local signed revoke refuses an exact funded execute, then reauthorization settles the same batch', async ({ page, request, baseURL }, info) => {
  expect(info.retry, 'no automatic transaction replay').toBe(0);
  expect(info.repeatEachIndex, 'use one new empty namespace per scenario').toBe(0);
  expect(process.env.STANDBY_NETWORK ?? 'local').toBe('local');
  for (const key of ['STANDBY_RESUME_CHECKPOINTS', 'STANDBY_RECOVERY_CHECKPOINTS']) expect(process.env[key], key + ' must be unset').toBeUndefined();
  expect(process.env.STANDBY_EARLY_SECONDS, 'parent must set this in both test and DEV/API processes').toBe('240');
  const base = loopback(baseURL ?? '');
  const rpc = loopback(process.env.STANDBY_LOCAL_REVOKE_RPC_URL ?? 'http://127.0.0.1:26657');
  const output = process.env.STANDBY_LOCAL_REVOKE_OUTPUT_DIR
    ? resolve(process.env.STANDBY_LOCAL_REVOKE_OUTPUT_DIR, 'local-revoke-' + info.testId.replace(/[^a-zA-Z0-9_-]/g, '_'))
    : dirname(info.outputPath('local-revoke-evidence.json'));
  const canonical = resolve('research/final-qa');
  expect(output === canonical || output.startsWith(canonical + sep), 'use a separate test output directory').toBe(false);
  const sidecar = resolve(output, 'local-revoke-evidence.json');
  await mkdir(output, { recursive: true });
  const evidence = {
    schemaVersion: 1, scenario: 'standalone-local-signed-revoke', status: 'started',
    testId: info.testId, startedAt: new Date().toISOString(), finishedAt: undefined as string | undefined, baseURL: base.href, expectedRpcUrl: rpc.href,
    canonicalFlowUnchanged: true, corroboration: 'Parent must export raw indexed blocks/results for the four cycle hashes; this test reads only the local API.',
    snapshots: {} as Record<string, Snapshot>, actions: [] as { label: string; via: 'UI' | 'HTTP'; command: Action; response?: ActionResult }[],
    http: [] as unknown[], uiActionRequests: [] as Action[], screenshots: [] as string[],
    cycle: {} as Record<string, { hash: string; height: string; ok: boolean }>, pageErrors: [] as string[], failure: undefined as string | undefined,
  };
  await writeFile(sidecar, JSON.stringify(evidence, null, 2), { flag: 'wx' });
  const persist = () => writeFile(sidecar, JSON.stringify(evidence, null, 2));
  let identity: Snapshot | undefined;
  let previous: Snapshot | undefined;
  function unchanged(before: Snapshot, after: Snapshot) {
    for (const key of ['realm', 'source', 'bankBalances', 'fixtures', 'feeProof', 'receipts'] as const) expect(after[key], key + ' must match the preceding confirmed state').toEqual(before[key]);
  }
  function network(snapshot: Snapshot) {
    expect(snapshot.network.environment, 'public targets refuse before any action').toBe('local');
    expect(snapshot.network.chainId).toBe('standby-local-1');
    expect(loopback(snapshot.network.rpcUrl).href, 'configured local RPC must match parent selection').toBe(rpc.href);
    expect(snapshot.network.signerMode).toBe('local-test-keys');
    expect(snapshot.network.displayDenom).toBe('GNOT');
    expect(chainWriteHealth(snapshot.network), 'fresh synchronized chain required').toEqual({ ok: true, reason: '' });
    expect(snapshot.source.sourcePath).toBe(snapshot.network.sourcePath);
    realmPackageAddress(snapshot.network.realmPath);
    realmPackageAddress(snapshot.network.sourcePath);
    if (identity) {
      expect(snapshot.accounts).toEqual(identity.accounts);
      expect(snapshot.network.realmPath).toBe(identity.network.realmPath);
      expect(snapshot.network.sourcePath).toBe(identity.network.sourcePath);
      expect(snapshot.realm.feeRecipient).toBe(identity.realm.feeRecipient);
      expect(BigInt(snapshot.network.height)).toBeGreaterThanOrEqual(BigInt(identity.network.height));
    }
  }
  async function decoded(response: APIResponse | BrowserResponse, label: string): Promise<unknown> {
    const raw = await response.text();
    const headers = response.headers();
    evidence.http.push({ label, url: response.url(), status: response.status(), headers, rawBody: raw });
    await persist();
    expect(new URL(response.url()).origin).toBe(base.origin);
    expect(response.status(), 'HTTP status preserved, including committed refusals').toBe(200);
    expect(headers['content-type']).toMatch(/^application\/json\b/);
    expect(headers['cache-control']).toBe('no-store');
    return JSON.parse(raw);
  }
  async function state(label: string): Promise<Snapshot> {
    const response = await request.get(new URL('/api/state', base).href, { maxRetries: 0, maxRedirects: 0, timeout: 30_000 });
    const snapshot = await decoded(response, label) as Snapshot;
    evidence.snapshots[label] = snapshot;
    await persist();
    network(snapshot);
    return snapshot;
  }
  async function screenshot(name: string) {
    const path = resolve(output, name + '.png');
    await page.screenshot({ path, fullPage: true });
    evidence.screenshots.push(path);
    await persist();
  }
  async function showReceipt(receipt: Receipt) {
    const details = page.locator('details.receipt').filter({ hasText: receipt.hash });
    await expect(details).toHaveCount(1);
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    await expect(details.getByTestId('receipt-outcome')).toHaveText(receipt.ok ? 'Committed' : 'Refused');
    await expect(details.getByText(receipt.hash, { exact: true })).toBeVisible();
    await expect(details.locator('.signed-request')).toContainText(receipt.request.method);
  }
  async function submit(label: string, command: Action, control?: string): Promise<{ before: Snapshot; after: Snapshot; result: ActionResult }> {
    const before = await state(label + '-before');
    expect(previous, 'every action must have a confirmed preceding state').toBeDefined();
    unchanged(previous!, before);
    if (command.kind === 'setup') {
      expect(before.realm.deposits).toEqual([]);
      expect(before.source.deposits).toEqual([]);
      expect(before.realm.batches).toEqual([]);
      expect(before.fixtures).toBeNull();
      expect(before.receipts).toEqual([]);
    } else {
      expect(BigInt(batch(before).expiresAt) - BigInt(Math.floor(Date.parse(before.network.blockTime) / 1000)), 'stop rather than sign near expiry').toBeGreaterThan(15n);
    }
    const attempt = { label, via: control ? 'UI' as const : 'HTTP' as const, command, response: undefined as ActionResult | undefined };
    evidence.actions.push(attempt);
    await persist();
    let response: APIResponse | BrowserResponse;
    if (control) {
      const [observed] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).origin === base.origin && new URL(r.url()).pathname === '/api/action' &&
          r.request().method() === 'POST' && JSON.stringify(r.request().postDataJSON()) === JSON.stringify(command), { timeout: 90_000 }),
        page.getByTestId(control).click({ timeout: 30_000 }),
      ]);
      const headers = await observed.request().allHeaders();
      evidence.http.push({ label, requestMethod: observed.request().method(), requestHeaders: headers, requestBody: observed.request().postData() });
      expect(headers['content-type']).toMatch(/^application\/json\b/);
      expect(headers.origin).toBe(base.origin);
      response = observed;
    } else {
      const headers = { 'Content-Type': 'application/json', Origin: base.origin };
      evidence.http.push({ label, requestMethod: 'POST', requestHeaders: headers, requestBody: JSON.stringify(command) });
      response = await request.post(new URL('/api/action', base).href, { headers, data: command, maxRetries: 0, maxRedirects: 0, timeout: 90_000 });
    }
    const result = await decoded(response, label) as ActionResult;
    attempt.response = result;
    await persist();
    expect(result.snapshot, 'identity unknown or pending: stop without resubmission').toBeDefined();
    expect(result.receipts.length, 'missing committed receipt: stop without retry').toBe(command.kind === 'setup' ? 9 : 1);
    const after = result.snapshot!;
    evidence.snapshots[label + '-after'] = after;
    network(after);
    addedReceipts(before, after, result, command.kind === 'setup' ? 9 : 1);
    const live = await state(label + '-confirmed');
    unchanged(after, live);
    previous = live;
    return { before, after, result };
  }
  function single(result: ActionResult, before: Snapshot, after: Snapshot, operation: string, party: Party, method: string, args: string[], ok: boolean, send = '0'): Receipt {
    const [receipt] = addedReceipts(before, after, result, 1);
    expect(result.ok).toBe(ok);
    expect(receipt.ok).toBe(ok);
    expect(receipt.operation).toBe(operation);
    expect(receipt.actor).toBe(after.accounts[party]);
    expect(receipt.request).toEqual({ realm: after.network.realmPath, method, args, send });
    return receipt;
  }
  async function grants(expected: Party[]) {
    for (const party of parties) {
      const row = page.locator('.authorization').filter({ has: page.getByTestId('authorize-main-' + party) });
      await expect(row.getByText(expected.includes(party) ? 'Exact terms authorized' : 'Authorization needed', { exact: true })).toBeVisible();
      await expect(page.getByTestId('authorize-main-' + party)).toHaveText(expected.includes(party) ? 'Authorized' : 'Authorize as ' + party[0].toUpperCase() + party.slice(1));
    }
  }
  page.on('pageerror', error => evidence.pageErrors.push(error.message));
  page.on('request', incoming => {
    if (incoming.method() === 'POST' && new URL(incoming.url()).pathname === '/api/action') evidence.uiActionRequests.push(incoming.postDataJSON() as Action);
  });
  try {
    const empty = await state('empty');
    expect(empty.realm.deposits).toEqual([]);
    expect(empty.realm.batches).toEqual([]);
    expect(empty.source.deposits).toEqual([]);
    expect(empty.fixtures).toBeNull();
    expect(empty.feeProof).toBeNull();
    expect(empty.receipts).toEqual([]);
    expect(empty.realm.bankBalance).toBe('0');
    expect([empty.source.bankBalance, empty.source.rewardPool, empty.source.liability]).toEqual(['0', '0', '0']);
    expect(new Set(Object.values(empty.accounts)).size).toBe(4);
    for (const address of Object.values(empty.accounts)) {
      expect(address).toMatch(/^g1[a-z0-9]{38,60}$/);
      expect(BigInt(empty.bankBalances[address])).toBeGreaterThan(340_000_000n);
    }
    expect(empty.realm.feeRecipient).toBe(empty.accounts.operator);
    identity = empty;
    previous = empty;
    await page.setViewportSize(desktop);
    await page.goto(base.href);
    await expect(page.getByTestId('setup')).toBeEnabled();
    const fundedAction = await submit('setup', { kind: 'setup' }, 'setup');
    const funded = fundedAction.after;
    expect(fundedAction.result.ok).toBe(true);
    expect(funded.realm.deposits).toHaveLength(6);
    expect(funded.source.deposits).toHaveLength(6);
    expect(funded.realm.batches).toHaveLength(2);
    expect(funded.realm.bankBalance).toBe('0');
    expect([funded.source.bankBalance, funded.source.rewardPool, funded.source.liability]).toEqual(['360000000', '3000000', '357000000']);
    const main = funded.fixtures!.main, proof = funded.fixtures!.proof;
    expect(new Set([main.laterId, main.firstId, main.secondId, proof.laterId, proof.firstId, proof.secondId]).size).toBe(6);
    expect(main.batchId).not.toBe(proof.batchId);
    expect(funded.realm.batches.every(b => !b.settled && b.authorized.length === 0)).toBe(true);
    const mainTerms = batch(funded);
    expect([mainTerms.firstAmount, mainTerms.secondAmount, mainTerms.firstCompensation, mainTerms.secondCompensation, mainTerms.fee]).toEqual(['40000000', '25000000', '900000', '600000', '100000']);
    expect(BigInt(mainTerms.expiresAt) - BigInt(Math.floor(Date.parse(funded.network.blockTime) / 1000)), 'leave realistic time for the full signed cycle').toBeGreaterThan(90n);
    const byId = (s: Snapshot, id: string) => s.realm.deposits.find(d => d.id === id)!;
    const start = BigInt(byId(funded, main.firstId).releaseAt) - 240n;
    expect(funded.source.rewardModel).toBe('prefunded fixture principal/20');
    const setupReceipts = fundedAction.result.receipts;
    expect(setupReceipts.map(r => r.operation)).toEqual(['fund-source-rewards', 'originate-main', 'originate-main', 'originate-main', 'propose-main', 'originate-proof', 'originate-proof', 'originate-proof', 'propose-proof']);
    expect(setupReceipts.every(r => r.ok)).toBe(true);
    expect(setupReceipts[0].actor).toBe(funded.accounts.operator);
    expect(setupReceipts[0].request).toEqual({ realm: funded.network.sourcePath, method: 'FundRewards', args: ['20000000'], send: '20000000' });
    for (const [fixture, early, offset] of [[main, start + 240n, 1], [proof, start + 900n, 5]] as const) {
      for (const [index, id, party, principal, releaseAt] of [[0, fixture.laterId, 'mara', '100000000', start + 3600n], [1, fixture.firstId, 'alice', '40000000', early], [2, fixture.secondId, 'bob', '30000000', early]] as const) {
        const deposit = byId(funded, id);
        expect(deposit).toEqual({ id, sourceId: id, beneficiary: funded.accounts[party], principal, releaseAt: releaseAt.toString(), revision: '1', collected: false,
          reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: funded.accounts[party], amount: principal }] });
        expect(funded.source.deposits.filter(d => d.id === id)).toEqual([{ id, depositor: realmPackageAddress(funded.network.realmPath), principal, releaseAt: releaseAt.toString(), reward: (BigInt(principal) / 20n).toString(), collected: false }]);
        expect(setupReceipts[offset + index].actor).toBe(funded.accounts[party]);
        expect(setupReceipts[offset + index].request).toEqual({ realm: funded.network.realmPath, method: 'Originate', args: [principal, releaseAt.toString()], send: principal });
      }
      expect(setupReceipts[offset + 3].actor).toBe(funded.accounts.mara);
      expect(setupReceipts[offset + 3].request).toEqual({ realm: funded.network.realmPath, method: 'Propose', args: [fixture.laterId, fixture.firstId, fixture.secondId, '40000000', '25000000', '900000', '600000', '100000', (early - 1n).toString()], send: '0' });
      expect(funded.realm.batches.filter(b => b.id === fixture.batchId)).toEqual([{ id: fixture.batchId, laterId: fixture.laterId, firstId: fixture.firstId, secondId: fixture.secondId,
        firstAmount: '40000000', secondAmount: '25000000', firstCompensation: '900000', secondCompensation: '600000', fee: '100000', expiresAt: (early - 1n).toString(),
        mara: funded.accounts.mara, alice: funded.accounts.alice, bob: funded.accounts.bob, authorized: [], settled: false }]);
    }
    wallets(empty, funded, setupReceipts, [[funded.accounts.operator, -20_000_000n], [funded.accounts.mara, -200_000_000n], [funded.accounts.alice, -80_000_000n], [funded.accounts.bob, -60_000_000n]]);
    for (const party of parties) {
      const step = await submit('grant-' + party, { kind: 'authorize', fixture: 'main', party }, 'authorize-main-' + party);
      const receipt = single(step.result, step.before, step.after, 'authorize-main-' + party, party, 'Authorize', [main.batchId], true);
      expect(receipt.transfers).toEqual([]);
      grantOnly(step.before, step.after, parties.slice(0, parties.indexOf(party) + 1).map(p => funded.accounts[p]));
      wallets(step.before, step.after, [receipt]);
      await expect(page.getByTestId('authorize-main-' + party)).toHaveText('Authorized');
    }
    const before = await state('before-revoke');
    expect(batch(before).authorized).toEqual(parties.map(p => before.accounts[p]));
    expect({ ...batch(before), authorized: [] }).toEqual(mainTerms);
    await grants(parties);
    await expect(page.getByTestId('execute-main')).toBeEnabled();
    await screenshot('01-before-desktop');

    const revoked = await submit('revoke', { kind: 'revoke', fixture: 'main', party: 'alice' }, 'revoke-main-alice');
    const revokeReceipt = single(revoked.result, revoked.before, revoked.after, 'revoke-main-alice', 'alice', 'Revoke', [main.batchId], true);
    expect(revokeReceipt.transfers).toEqual([]);
    grantOnly(revoked.before, revoked.after, [before.accounts.mara, before.accounts.bob]);
    wallets(revoked.before, revoked.after, [revokeReceipt]);
    evidence.cycle.revoke = { hash: revokeReceipt.hash, height: revokeReceipt.height, ok: revokeReceipt.ok };
    await grants(['mara', 'bob']);
    await expect(page.getByTestId('revoke-main-alice')).toHaveCount(0);
    await expect(page.getByTestId('execute-main')).toBeDisabled();
    await showReceipt(revokeReceipt);
    await screenshot('02-revoked-desktop');
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await grants(['mara', 'bob']);
      await expect(page.getByTestId('execute-main')).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await screenshot('03-revoked-390');
    } finally { await page.setViewportSize(desktop); }

    // Deliberate bypass uses the real HTTP command, never a disabled UI click.
    const refused = await submit('refused-execute', executeCommand);
    const refusedReceipt = single(refused.result, refused.before, refused.after, 'execute-main', 'mara', 'Execute', [main.batchId, '100000'], false, '1600000');
    expect(refused.result.error).toMatch(/complete authorization required/);
    expect(refusedReceipt.error).toMatch(/complete authorization required/);
    expect(refusedReceipt.transfers).toEqual([]);
    expect(refused.after.realm).toEqual(refused.before.realm);
    expect(refused.after.source).toEqual(refused.before.source);
    expect(refused.after.fixtures).toEqual(refused.before.fixtures);
    wallets(refused.before, refused.after, [refusedReceipt]);
    evidence.cycle.refusedExecute = { hash: refusedReceipt.hash, height: refusedReceipt.height, ok: refusedReceipt.ok };
    await page.reload();
    await grants(['mara', 'bob']);
    await expect(page.getByTestId('execute-main')).toBeDisabled();
    await showReceipt(refusedReceipt);
    await screenshot('04-refusal-desktop');

    const restored = await submit('reauthorize', { kind: 'authorize', fixture: 'main', party: 'alice' }, 'authorize-main-alice');
    const restoredReceipt = single(restored.result, restored.before, restored.after, 'authorize-main-alice', 'alice', 'Authorize', [main.batchId], true);
    expect(restoredReceipt.transfers).toEqual([]);
    grantOnly(restored.before, restored.after, parties.map(p => before.accounts[p]));
    wallets(restored.before, restored.after, [restoredReceipt]);
    evidence.cycle.reauthorize = { hash: restoredReceipt.hash, height: restoredReceipt.height, ok: restoredReceipt.ok };
    expect(batch(restored.after)).toEqual(batch(before));
    await grants(parties);
    await expect(page.getByTestId('execute-main')).toBeEnabled();
    await showReceipt(restoredReceipt);
    await screenshot('05-reauthorized-desktop');

    const success = await submit('successful-execute', executeCommand, 'execute-main');
    const executed = single(success.result, success.before, success.after, 'execute-main', 'mara', 'Execute', [main.batchId, '100000'], true, '1600000');
    expect(executed.request).toEqual(refusedReceipt.request);
    expect(executed.hash).not.toBe(refusedReceipt.hash);
    const expectedRealm = structuredClone(success.before.realm);
    const expectedBatch = expectedRealm.batches.find(b => b.id === main.batchId)!;
    expectedBatch.settled = true;
    expectedBatch.authorized = [];
    for (const id of [main.laterId, main.firstId, main.secondId]) {
      const deposit = expectedRealm.deposits.find(d => d.id === id)!;
      deposit.revision = (BigInt(deposit.revision) + 1n).toString();
      deposit.positions = id === main.laterId ? [{ owner: before.accounts.mara, amount: '35000000' }, { owner: before.accounts.alice, amount: '40000000' }, { owner: before.accounts.bob, amount: '25000000' }]
        : id === main.firstId ? [{ owner: before.accounts.mara, amount: '40000000' }]
        : [{ owner: before.accounts.bob, amount: '5000000' }, { owner: before.accounts.mara, amount: '25000000' }];
    }
    expect(success.after.realm).toEqual(expectedRealm);
    expect(success.after.source).toEqual(before.source);
    expect(success.after.fixtures).toEqual(before.fixtures);
    expect(success.after.feeProof).toBeNull();
    const realmAddress = realmPackageAddress(success.after.network.realmPath);
    const transfers = [
      { from: before.accounts.mara, to: realmAddress, amount: '1600000', denom: 'ugnot' },
      { from: realmAddress, to: before.accounts.alice, amount: '900000', denom: 'ugnot' },
      { from: realmAddress, to: before.accounts.bob, amount: '600000', denom: 'ugnot' },
      { from: realmAddress, to: before.realm.feeRecipient, amount: '100000', denom: 'ugnot' },
    ];
    const ordered = (items: Receipt['transfers']) => items.map(t => JSON.stringify(t)).sort();
    expect(ordered(executed.transfers)).toEqual(ordered(transfers));
    wallets(success.before, success.after, [executed], [[before.accounts.mara, -1_600_000n], [before.accounts.alice, 900_000n], [before.accounts.bob, 600_000n], [before.realm.feeRecipient, 100_000n]]);
    evidence.cycle.successfulExecute = { hash: executed.hash, height: executed.height, ok: executed.ok };
    await expect(page.getByTestId('main-outcome')).toContainText('65 allocated earlier.');
    for (const party of parties) await expect(page.getByTestId('authorize-main-' + party)).toHaveText('Spent');
    await expect(page.getByTestId('revoke-main-alice')).toHaveCount(0);
    await showReceipt(executed);
    await screenshot('06-success-desktop');
    const final = await state('final');
    expect(final.realm).toEqual(success.after.realm);
    expect(final.source).toEqual(success.after.source);
    expect(final.bankBalances).toEqual(success.after.bankBalances);
    expect(final.receipts).toEqual(success.after.receipts);
    unchanged(success.after, final);
    expect(final.receipts).toHaveLength(16);
    expect(final.receipts.filter(r => r.operation === 'revoke-main-alice')).toEqual([revokeReceipt]);
    expect(final.receipts.filter(r => r.operation === 'execute-main')).toEqual([refusedReceipt, executed]);
    expect(new Set(Object.values(evidence.cycle).map(r => r.hash)).size).toBe(4);
    expect(evidence.uiActionRequests).toEqual([{ kind: 'setup' }, ...parties.map(party => ({ kind: 'authorize', fixture: 'main', party })),
      { kind: 'revoke', fixture: 'main', party: 'alice' }, { kind: 'authorize', fixture: 'main', party: 'alice' }, executeCommand]);
    expect(evidence.pageErrors).toEqual([]);
    evidence.status = 'passed-local-signed-cycle';
  } catch (error) {
    evidence.status = 'stopped-no-retry';
    evidence.failure = error instanceof Error ? error.stack ?? error.message : String(error);
    throw error;
  } finally { evidence.finishedAt = new Date().toISOString(); await persist(); }
});
