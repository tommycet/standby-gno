import test, { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Batch, Receipt, RealmState, SourceState } from '../shared/model.ts';

// SYNTHETIC / NOT CHAIN PROOF. Only createApplication's read/call/time seams run. Never load a native signer.
const forbidden = new Set(['../server/chain.ts', '../server/receipts.ts', '../scripts/native.mjs']
  .map(path => new URL(path, import.meta.url).href));
let forbiddenAttempts = 0;
registerHooks({ resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (forbidden.has(result.url) || result.url === 'node:child_process') {
    forbiddenAttempts++;
    throw new Error('Real chain/key module forbidden in setup tests: ' + result.url);
  }
  return result;
} });
const { createApplication } = await import('../server/application.ts');
const now = Date.parse('2026-12-12T20:00:00Z');
const accounts = { operator: 'synthetic-operator', mara: 'synthetic-mara', alice: 'synthetic-alice', bob: 'synthetic-bob' };
const emptyRealm: RealmState = { schemaVersion: 1, feeRecipient: accounts.operator, bankBalance: '0', deposits: [], batches: [] };
const emptySource: SourceState = { schemaVersion: 1, sourcePath: 'gno.land/r/standby_source', rewardModel: 'synthetic', bankBalance: '0', rewardPool: '0', liability: '0', deposits: [] };

type Context = Pick<TestContext, 'after' | 'diagnostic' | 'passed'>;
async function harness(t: Context, duration?: string, network: 'local' | 'onyx' = 'local') {
  const previous = process.env.STANDBY_EARLY_SECONDS;
  if (duration === undefined) delete process.env.STANDBY_EARLY_SECONDS;
  else process.env.STANDBY_EARLY_SECONDS = duration;
  t.after(() => {
    if (previous === undefined) delete process.env.STANDBY_EARLY_SECONDS;
    else process.env.STANDBY_EARLY_SECONDS = previous;
  });
  const local = await mkdtemp(join(tmpdir(), 'standby-setup-preflight-'));
  t.after(() => t.passed ? rm(local, { recursive: true, force: true }) : t.diagnostic('Retained failed setup state: ' + local));
  const state = {
    realm: structuredClone(emptyRealm), source: structuredClone(emptySource),
    balances: Object.fromEntries(Object.values(accounts).map(address => [address, '10000000000'])),
    calls: [] as Receipt[], healthy: true, healthReads: 0,
    afterCall: undefined as (() => void) | undefined,
    setupClock: undefined as string | undefined,
  };
  const app = createApplication({
    local, network, now: () => now,
    config: async () => ({ chainId: 'synthetic-chain', rpcUrl: 'http://no-network.invalid', realmPath: 'gno.land/r/standby', sourcePath: 'gno.land/r/standby_source', accounts }),
    chainStatus: async () => {
      state.healthReads++;
      return { sync_info: { latest_block_height: '100', latest_block_time: state.setupClock && state.healthReads === 2 ? state.setupClock : new Date(now).toISOString(), catching_up: !state.healthy } };
    },
    realmState: async () => structuredClone(state.realm), sourceState: async () => structuredClone(state.source),
    bankBalance: async address => state.balances[address] ?? '0',
    call: async (actor, realm, method, args, send = '0', operation = method): Promise<Receipt> => {
      const values = args.map(String);
      const signer = accounts[actor as keyof typeof accounts];
      let error: string | undefined;
      if (method === 'FundRewards') {
        state.source.rewardPool = (BigInt(state.source.rewardPool) + BigInt(send)).toString();
        state.source.bankBalance = (BigInt(state.source.bankBalance) + BigInt(send)).toString();
      } else if (method === 'Originate') {
        const [principal, releaseAt] = values;
        const id = 'deposit-' + (state.realm.deposits.length + 1);
        state.realm.deposits.push({ id, sourceId: id, beneficiary: signer, principal, releaseAt, revision: '1', collected: false,
          reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: signer, amount: principal }] });
        const reward = (BigInt(principal) / 20n).toString();
        state.source.deposits.push({ id, depositor: 'g1gtty4r5a4k9czecne8uz3lh775jeakjr9kwtr7', principal, releaseAt, reward, collected: false });
        state.source.bankBalance = (BigInt(state.source.bankBalance) + BigInt(principal)).toString();
        state.source.rewardPool = (BigInt(state.source.rewardPool) - BigInt(reward)).toString();
        state.source.liability = (BigInt(state.source.liability) + BigInt(principal) + BigInt(reward)).toString();
      } else if (method === 'Propose') {
        const [laterId, firstId, secondId, firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt] = values;
        const [later, first, second] = [laterId, firstId, secondId].map(id => state.realm.deposits.find(d => d.id === id)!);
        const seconds = Math.floor(now / 1000);
        if (Number(later.releaseAt) <= Number(first.releaseAt) || Number(later.releaseAt) <= Number(second.releaseAt) ||
          Number(expiresAt) <= seconds || Number(expiresAt) >= Number(first.releaseAt) || Number(expiresAt) >= Number(second.releaseAt)) {
          error = 'invalid source or consent window';
        } else {
          const batch: Batch = { id: 'batch-' + (state.realm.batches.length + 1), laterId, firstId, secondId, firstAmount, secondAmount,
            firstCompensation, secondCompensation, fee, expiresAt, mara: accounts.mara, alice: accounts.alice, bob: accounts.bob, authorized: [], settled: false };
          state.realm.batches.push(batch);
        }
      } else throw new Error('Unexpected synthetic call: ' + method);
      state.balances[signer] = (BigInt(state.balances[signer]) - 7n - (error ? 0n : BigInt(send))).toString();
      const receipt: Receipt = { hash: Buffer.alloc(32, state.calls.length + 1).toString('base64'), height: '101', actor: signer, operation, ok: !error,
        ...(error ? { error } : {}), fee: '7', transfers: [], request: { realm, method, args: values, send } };
      state.calls.push(receipt);
      state.afterCall?.();
      return receipt;
    },
  });
  return { app, state, local };
}

for (const duration of ['not-a-number', 'NaN', 'Infinity', '-Infinity', '-1', '0', '', '   ', '1', '29', '30', '30.5', '120.5', '3599.5', '3600', '7200', '9007199254740991', '1e309']) {
  test('invalid duration ' + JSON.stringify(duration) + ' refuses setup with zero side effects', async t => {
    const { app, state, local } = await harness(t, duration);
    const before = structuredClone({ realm: state.realm, source: state.source, balances: state.balances });
    const result = await app.executeAction({ kind: 'setup' });
    t.diagnostic(JSON.stringify({ duration, ok: result.ok, error: result.error, calls: state.calls.map(r => ({ operation: r.operation, ok: r.ok })),
      deposits: state.realm.deposits.length, rewardPool: state.source.rewardPool, files: await readdir(local) }));
    assert.equal(result.ok, false, 'invalid setup must refuse');
    assert.deepEqual(state.calls, [], 'invalid duration must reject before the first call() or native fee');
    assert.deepEqual(result.receipts, []);
    assert.deepEqual({ realm: state.realm, source: state.source, balances: state.balances }, before, 'invalid setup must leave deposits, rewards and wallets unchanged');
    assert.deepEqual(await readdir(local), [], 'invalid setup must not create fixture or other files');
    assert.match(result.error ?? '', /early release|setup window/i);
  });
}

for (const network of ['local', 'onyx'] as const) {
  for (const duration of [undefined, '240', '31', '3599']) {
    test('healthy ' + network + ' setup ' + (duration ?? 'default120') + ' completes six positions and both batches', async t => {
      const { app, state, local } = await harness(t, duration, network);
      const result = await app.executeAction({ kind: 'setup' });
      assert.equal(result.ok, true, result.error);
      assert.equal(state.calls.length, 9);
      assert.equal(result.receipts.length, 9);
      assert(state.calls.every(r => r.ok));
      assert.deepEqual(state.calls.map(r => r.operation), ['fund-source-rewards', 'originate-main', 'originate-main', 'originate-main', 'propose-main', 'originate-proof', 'originate-proof', 'originate-proof', 'propose-proof']);
      assert.equal(state.realm.deposits.length, 6);
      assert.equal(state.source.deposits.length, 6);
      assert.equal(state.realm.batches.length, 2);
      assert(state.realm.deposits.every(d => d.revision === '1' && d.positions.length === 1 && d.positions[0].amount === d.principal));
      const seconds = now / 1000;
      const early = seconds + Number(duration ?? 120);
      assert.deepEqual(state.realm.deposits.map(d => d.releaseAt), [seconds + 3600, early, early, seconds + 3600, seconds + 900, seconds + 900].map(String));
      assert.deepEqual(state.realm.batches.map(b => b.expiresAt), [early - 1, seconds + 899].map(String));
      const unit = network === 'local' ? 1000000n : 1000n;
      assert.equal(state.source.bankBalance, (360n * unit).toString());
      assert.equal(state.source.liability, (357n * unit).toString());
      assert.equal(state.source.rewardPool, (3n * unit).toString());
      assert.equal(state.realm.bankBalance, '0');
      assert.deepEqual(JSON.parse(await readFile(join(local, 'fixtures.json'), 'utf8')), result.snapshot?.fixtures);
      assert.deepEqual(result.snapshot?.fixtures, {
        main: { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-1' },
        proof: { laterId: 'deposit-4', firstId: 'deposit-5', secondId: 'deposit-6', batchId: 'batch-2' },
      });
      // Recovery evidence now survives successful setup; the original 9-call/state invariants above remain mandatory.
      assert.deepEqual(await readdir(local), ['application-recovery', 'fixtures.json']);
      const checkpoint = JSON.parse(await readFile(join(local, 'application-recovery/setup.json'), 'utf8'));
      assert.equal(checkpoint.steps.length, 9);
      assert(checkpoint.steps.every((step: { receipt?: Receipt; after?: unknown }) => step.receipt?.ok === true && step.after));
    });
  }
}

test('unhealthy setup blocks all calls and filesystem writes', async t => {
  const { app, state, local } = await harness(t, '240');
  state.healthy = false;
  const result = await app.executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /catching up/i);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(result.receipts, []);
  assert.deepEqual(state.realm, emptyRealm);
  assert.deepEqual(state.source, emptySource);
  assert.deepEqual(await readdir(local), []);
});

test('setup still checks fresh health immediately before every submitted write', async t => {
  const { app, state, local } = await harness(t, '240');
  state.afterCall = () => { state.healthy = false; };
  const result = await app.executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /catching up/i);
  assert.deepEqual(state.calls.map(r => r.operation), ['fund-source-rewards']);
  assert.equal(state.realm.deposits.length, 0);
  assert.equal(result.receipts.length, 1);
  // The known first funding call must retain its checkpoint across health failure.
  assert.deepEqual(await readdir(local), ['application-recovery']);
});

test('malformed setup clock refuses before funding, rather than leaving a partial run', async t => {
  const { app, state, local } = await harness(t, '240');
  state.setupClock = 'not-a-time';
  const result = await app.executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(result.receipts, []);
  assert.deepEqual(state.source, emptySource);
  assert.deepEqual(await readdir(local), []);
});

after(() => assert.equal(forbiddenAttempts, 0, 'no real signer/native module was imported'));
