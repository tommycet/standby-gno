import test, { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RealmState, SourceState, Receipt } from '../shared/model.ts';

// Synthetic fixtures only. No real chain/key module may load through this seam.
const forbidden = new Set(['../server/chain.ts', '../server/receipts.ts', '../scripts/native.mjs']
  .map(path => new URL(path, import.meta.url).href));
let forbiddenAttempts = 0;
registerHooks({ resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (forbidden.has(result.url) || result.url === 'node:child_process') {
    forbiddenAttempts++;
    throw new Error(`Real chain/key module forbidden in chain-health tests: ${result.url}`);
  }
  return result;
} });

const now = Date.parse('2026-12-10T20:00:00.000Z');
const status = { sync_info: { latest_block_height: '100', latest_block_time: '2026-12-10T19:59:59.232805580Z', catching_up: false } };
const accounts = { operator: 'synthetic-operator', mara: 'synthetic-mara', alice: 'synthetic-alice', bob: 'synthetic-bob' };
const realm: RealmState = { schemaVersion: 1, feeRecipient: 'synthetic-recipient', bankBalance: '0', deposits: [], batches: [] };
const source: SourceState = { schemaVersion: 1, sourcePath: 'gno.land/r/standby_source', rewardModel: 'synthetic', bankBalance: '0', rewardPool: '0', liability: '0', deposits: [] };

async function harness(t: Pick<TestContext, 'after' | 'diagnostic' | 'passed'>) {
  const local = await mkdtemp(join(tmpdir(), 'standby-chain-health-'));
  t.after(() => t.passed ? rm(local, { recursive: true, force: true }) : t.diagnostic('Retained failed health state: ' + local));
  const state = { status: structuredClone(status) as unknown, clock: now, realm: structuredClone(realm), source: structuredClone(source), calls: [] as string[], times: [] as number[], callError: undefined as Error | undefined, statusError: undefined as Error | undefined, bankBalances: Object.fromEntries(Object.values(accounts).map(address => [address, '100'])), onCall: undefined as (() => void) | undefined, onRealmRead: undefined as (() => void) | undefined };
  const { createApplication } = await import('../server/application.ts');
  const application = createApplication({
    local, network: 'local', now: () => state.times.length ? state.times.shift()! : state.clock,
    config: async () => ({ chainId: 'synthetic-chain', rpcUrl: 'http://no-network.invalid', realmPath: 'gno.land/r/standby', sourcePath: 'gno.land/r/standby_source', accounts }),
    chainStatus: async () => { if (state.statusError) throw state.statusError; return state.status; },
    realmState: async () => { state.onRealmRead?.(); return structuredClone(state.realm); }, sourceState: async () => structuredClone(state.source), bankBalance: async address => state.bankBalances[address] ?? '0',
    call: async (_actor, _realm, _method, _args, _send, operation): Promise<Receipt> => {
      state.calls.push(operation ?? _method);
      state.onCall?.();
      const actor = accounts[_actor as keyof typeof accounts];
      state.bankBalances[actor] = (BigInt(state.bankBalances[actor]) - 1n).toString();
      if (state.callError) throw state.callError;
      return { hash: Buffer.alloc(32, state.calls.length).toString('base64'), height: '101', operation: operation ?? _method, actor, ok: operation !== 'fee-refusal', fee: '1', transfers: [],
        request: { realm: _realm, method: _method, args: _args.map(String), send: _send ?? '0' } };
    },
  });
  return { application, state, local };
}

test('application injection never loads real chain/key modules', async t => {
  await assert.doesNotReject(async () => {
    const { application } = await harness(t);
    assert.equal((await application.readSnapshot()).network.height, '100');
  }, 'injectable application must not load real chain/key modules');
  assert.equal(forbiddenAttempts, 0);
  await assert.rejects(import('../server/chain.ts'), /Real chain\/key module forbidden/);
  await assert.rejects(import('../scripts/native.mjs'), /Real chain\/key module forbidden/);
  assert.equal(forbiddenAttempts, 2, 'the module guard must actively deny both production entrypoints');
});

test('snapshots preserve boolean sync status and fail closed on absent or malformed sync data', async t => {
  const { application, state } = await harness(t);
  for (const flag of [false, true, undefined, null, 'false', 'true', 0, 1, {}, []]) {
    state.status = { sync_info: { ...status.sync_info, catching_up: flag } };
    const snapshot = await application.readSnapshot();
    assert.equal(snapshot.network.catchingUp, typeof flag === 'boolean' ? flag : true, `catching_up=${JSON.stringify(flag)}`);
    assert.equal(snapshot.network.blockTime, status.sync_info.latest_block_time);
    assert.equal(snapshot.network.observedAt, '2026-12-10T20:00:00.000Z');
  }
  for (const malformed of [null, undefined, {}, { sync_info: null }, { sync_info: [] }, { sync_info: { latest_block_height: 100, latest_block_time: 123 } }]) {
    state.status = malformed;
    const snapshot = await application.readSnapshot();
    assert.equal(snapshot.network.catchingUp, true);
    assert.equal(snapshot.network.height, '');
    assert.equal(snapshot.network.blockTime, '');
  }
  assert.equal(state.calls.length, 0);
});

async function seedFixtures(local: string) {
  const main = { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-1' };
  const proof = { laterId: 'deposit-4', firstId: 'deposit-5', secondId: 'deposit-6', batchId: 'batch-2' };
  await writeFile(join(local, 'fixtures.json'), JSON.stringify({ main, proof }));
}

test('unhealthy live requests cannot reach the signer and a later healthy request recovers once', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  const unhealthy = [
    { sync_info: { ...status.sync_info, latest_block_time: '2026-12-10T18:41:00Z' } },
    { sync_info: { ...status.sync_info, catching_up: true } },
    ...[undefined, null, 'false', 'true', 0].map(catching_up => ({ sync_info: { ...status.sync_info, catching_up } })),
    null, undefined, {}, { sync_info: null },
    { sync_info: { ...status.sync_info, latest_block_time: 'invalid' } },
    { sync_info: { ...status.sync_info, latest_block_time: '2026-12-10T20:00:30.001Z' } },
    { sync_info: { ...status.sync_info, latest_block_height: '0' } },
  ];
  for (const bad of unhealthy) {
    state.status = bad;
    const result = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
    assert.equal(result.ok, false, 'unhealthy live request must be blocked');
    assert.equal(result.receipts.length, 0);
    assert.match(result.error ?? '', /chain|sync/i);
    assert.deepEqual(state.calls, [], 'unhealthy response must not reach signer');
  }
  state.status = structuredClone(status);
  const recovered = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.receipts.length, 1);
  assert.deepEqual(state.calls, ['authorize-main-alice']);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(state.calls, ['authorize-main-alice'], 'recovery must not replay earlier actions');
});

test('a health failure after the first setup write blocks successive writes without repeating the first', async t => {
  const { application, state } = await harness(t);
  // Setup recovery validates actual funding observations, so this fixture must model that committed effect.
  state.onCall = () => {
    state.source.rewardPool = '20000000'; state.source.bankBalance = '20000000';
    state.status = { sync_info: { ...status.sync_info, catching_up: true } };
  };
  const result = await application.executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.deepEqual(state.calls, ['fund-source-rewards'], 'health failure must stop the next setup write');
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].operation, 'fund-source-rewards');
  assert.match(result.error ?? '', /catching up/i);
});

function prepareChallenge(state: { realm: RealmState }) {
  state.realm.batches = [{ id: 'batch-2', laterId: 'deposit-4', firstId: 'deposit-5', secondId: 'deposit-6',
    firstAmount: '40', secondAmount: '25', firstCompensation: '9', secondCompensation: '6', fee: '1',
    expiresAt: '9999999999', mara: accounts.mara, alice: accounts.alice, bob: accounts.bob, authorized: Object.values(accounts).slice(1), settled: false }];
}

test('fee-refusal direct call is guarded even when health fails after action entry', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  prepareChallenge(state);
  state.onRealmRead = () => { state.status = { sync_info: { ...status.sync_info, catching_up: true } }; };
  const result = await application.executeAction({ kind: 'challenge' });
  assert.deepEqual(state.calls, [], 'fee-refusal must not bypass the per-call health guard');
  assert.equal(result.ok, false);
  assert.equal(result.receipts.length, 0);
  assert.match(result.error ?? '', /catching up/i);
});

test('a stale block after fee refusal preserves its receipt and blocks the control transaction', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  prepareChallenge(state);
  state.onCall = () => { state.status = { sync_info: { ...status.sync_info, latest_block_time: '2026-12-10T18:41:00Z' } }; };
  const result = await application.executeAction({ kind: 'challenge' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /block.*old/i);
  assert.deepEqual(state.calls, ['fee-refusal']);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].operation, 'fee-refusal');
  assert.equal(result.receipts[0].ok, false);
  await assert.rejects(readFile(join(local, 'fee-proof.json')), { code: 'ENOENT' });
  state.onCall = undefined;
  state.status = structuredClone(status);
  const next = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'bob' });
  assert.equal(next.ok, true);
  assert.deepEqual(state.calls, ['fee-refusal', 'authorize-main-bob']);
});

test('healthy challenge preserves expected refusal, fee-only balance proof and one successful control', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  prepareChallenge(state);
  const result = await application.executeAction({ kind: 'challenge' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(state.calls, ['fee-refusal', 'fee-valid-control']);
  assert.deepEqual(result.receipts.map(receipt => receipt.ok), [false, true]);
  const proof = result.snapshot?.feeProof;
  assert(proof);
  assert.equal(proof.refusalHash, result.receipts[0].hash);
  assert.equal(proof.controlHash, result.receipts[1].hash);
  assert.equal(proof.stateUnchanged, true);
  assert.equal(proof.balancesOnlyChainFee, true);
  assert.equal(proof.before.bankBalances[accounts.mara], '100');
  assert.equal(proof.afterRefusal.bankBalances[accounts.mara], '99');
  assert.equal(proof.afterControl.bankBalances[accounts.mara], '98');
  assert.deepEqual(JSON.parse(await readFile(join(local, 'fee-proof.json'), 'utf8')), proof);
});

test('unknown transaction outcome remains an error without resubmission or action replay', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  state.callError = new Error('Transaction outcome unknown. Inspect synthetic journal; do not resubmit.');
  const result = await application.executeAction({ kind: 'reward', depositId: 'deposit-2' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /outcome unknown.*do not resubmit/);
  assert.deepEqual(result.receipts, []);
  assert.deepEqual(state.calls, ['reward']);
  state.callError = undefined;
  await application.readSnapshot();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(state.calls, ['reward'], 'neither snapshot reconciliation nor health recovery may replay a payment');
  const next = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  // An unknown outcome now holds every later signer until explicit owned-writer/outcome inspection.
  assert.equal(next.ok, false);
  assert.match(next.error ?? '', /writer|manual|outcome|inspect/i);
  assert.deepEqual(state.calls, ['reward']);
});

test('status transport failure has no cached fallback and a new healthy request can recover', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  state.statusError = new Error('Synthetic status unavailable.');
  const failed = await application.executeAction({ kind: 'claim' });
  assert.equal(failed.ok, false);
  assert.match(failed.error ?? '', /status unavailable/);
  assert.deepEqual(state.calls, []);
  state.statusError = undefined;
  const recovered = await application.executeAction({ kind: 'claim' });
  assert.equal(recovered.ok, true);
  assert.deepEqual(state.calls, ['claim']);
});

test('action entry checks health before business prerequisites for every action kind', async t => {
  const { application, state } = await harness(t);
  state.status = { sync_info: { ...status.sync_info, catching_up: true } };
  const actions: import('../shared/model.ts').Action[] = [{ kind: 'setup' }, { kind: 'challenge' }, { kind: 'claim' },
    { kind: 'authorize', fixture: 'main', party: 'mara' }, { kind: 'execute', fixture: 'main' }, { kind: 'reward', depositId: 'deposit-2' }];
  for (const command of actions) {
    const result = await application.executeAction(command);
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /catching up/);
    assert.deepEqual(result.receipts, []);
  }
  assert.deepEqual(state.calls, []);
});

test('server rejects stale or future observation clocks at the same shared guard', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  for (const observation of [now - 30_001, now + 30_001]) {
    state.times = [observation, now];
    const result = await application.executeAction({ kind: 'claim' });
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /observation.*stale|observation.*future/);
    assert.deepEqual(state.calls, []);
  }
});


test('a block one nanosecond beyond the future boundary cannot reach the signer but exact 30 seconds can', async t => {
  const { application, state, local } = await harness(t);
  await seedFixtures(local);
  for (const beyond of ['2026-12-10T20:00:30.000000001Z', '2026-12-10T20:00:30.000999999Z']) {
    state.status = { sync_info: { ...status.sync_info, latest_block_time: beyond } };
    const result = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
    assert.equal(result.ok, false, 'submillisecond future status must be blocked before signer');
    assert.match(result.error ?? '', /block.*future/);
    assert.deepEqual(result.receipts, []);
    assert.deepEqual(state.calls, []);
  }
  state.status = { sync_info: { ...status.sync_info, latest_block_time: '2026-12-10T20:00:30.000000000Z' } };
  const exact = await application.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  assert.equal(exact.ok, true, exact.error);
  assert.equal(exact.receipts.length, 1);
  assert.deepEqual(state.calls, ['authorize-main-alice']);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(state.calls, ['authorize-main-alice'], 'healthy exact-boundary control must not replay blocked requests');
});

after(() => assert.equal(forbiddenAttempts, 2, 'only the two deliberately denied probes may attempt real modules'));
