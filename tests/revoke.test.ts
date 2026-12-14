import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiServer } from '../server/http.ts';
import { createApplication } from '../server/application.ts';
import type { Receipt, RealmState, SourceState } from '../shared/model.ts';

const accounts = { operator: 'synthetic-operator', mara: 'synthetic-mara', alice: 'synthetic-alice', bob: 'synthetic-bob' };
const now = Date.now();
const sync = { sync_info: { latest_block_height: '100', latest_block_time: new Date(now).toISOString(), catching_up: false } };
const fixture = { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-1' };
const emptySource: SourceState = { schemaVersion: 1, sourcePath: 'synthetic/source', rewardModel: 'synthetic', bankBalance: '0', rewardPool: '0', liability: '0', deposits: [] };
const initialRealm: RealmState = { schemaVersion: 1, feeRecipient: 'synthetic-recipient', bankBalance: '0', deposits: [], batches: [{
  id: fixture.batchId, laterId: fixture.laterId, firstId: fixture.firstId, secondId: fixture.secondId,
  firstAmount: '40', secondAmount: '25', firstCompensation: '9', secondCompensation: '6', fee: '1',
  expiresAt: String(Math.floor(now / 1000) + 300), mara: accounts.mara, alice: accounts.alice, bob: accounts.bob,
  authorized: [], settled: false,
}] };

async function harness(t: { after: (fn: () => Promise<void>) => void }) {
  const local = await mkdtemp(join(tmpdir(), 'standby-revoke-'));
  t.after(() => rm(local, { recursive: true, force: true }));
  await writeFile(join(local, 'fixtures.json'), JSON.stringify({ main: fixture, proof: { ...fixture, batchId: 'batch-2' } }));
  const state = { realm: structuredClone(initialRealm), syncing: false, calls: [] as { actor: string; method: string; args: string[]; send: string }[], healthReads: 0 };
  const application = createApplication({
    local, network: 'local', now: () => now,
    config: async () => ({ chainId: 'synthetic-chain', rpcUrl: 'http://no-network.invalid', realmPath: 'synthetic/realm', sourcePath: 'synthetic/source', accounts }),
    chainStatus: async () => { state.healthReads++; return { sync_info: { ...sync.sync_info, catching_up: state.syncing } }; },
    realmState: async () => structuredClone(state.realm), sourceState: async () => structuredClone(emptySource),
    bankBalance: async () => '100',
    call: async (actor, _realm, method, args, send): Promise<Receipt> => {
      const batch = state.realm.batches[0];
      const requestArgs = args.map(String);
      const signer = accounts[actor as keyof typeof accounts] ?? actor;
      state.calls.push({ actor: signer, method, args: requestArgs, send: send ?? '0' });
      let ok = true, error: string | undefined;
      const isParty = signer === batch.mara || signer === batch.alice || signer === batch.bob;
      if (method === 'Authorize') {
        if (!isParty || batch.settled) { ok = false; error = 'not a participant'; }
        else if (!batch.authorized.includes(signer)) batch.authorized.push(signer);
      } else if (method === 'Revoke') {
        if (!isParty) { ok = false; error = 'not a participant'; }
        else if (batch.settled) { ok = false; error = 'batch already settled'; }
        else if (!batch.authorized.includes(signer)) { ok = false; error = 'no unspent authorization'; }
        else batch.authorized = batch.authorized.filter(address => address !== signer);
      } else if (method === 'Execute') {
        if (signer !== batch.mara) { ok = false; error = 'payer only'; }
        else if (batch.settled) { ok = false; error = 'batch already settled'; }
        else if (![batch.mara, batch.alice, batch.bob].every(address => batch.authorized.includes(address))) { ok = false; error = 'complete authorization required'; }
        else { batch.settled = true; batch.authorized = []; }
      } else { ok = false; error = 'unknown synthetic method'; }
      return { hash: Buffer.alloc(32, state.calls.length).toString('base64'), height: '101', operation: method, actor, ok, ...(error ? { error } : {}), fee: '1', transfers: [], request: { realm: 'synthetic/realm', method, args: requestArgs, send: send ?? '0' } };
    },
  });
  const server = createApiServer({ readSnapshot: application.readSnapshot, executeAction: application.executeAction });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
  const base = `http://127.0.0.1:${address.port}`;
  async function action(command: unknown) {
    const response = await fetch(`${base}/api/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
    return { status: response.status, body: await response.json() as { ok?: boolean; error?: string; receipts?: Receipt[]; snapshot?: { realm: RealmState } } };
  }
  return { state, action };
}

test('HTTP participant revoke removes only its grant, blocks Execute, and permits reauthorization recovery', async t => {
  const { state, action } = await harness(t);
  for (const party of ['mara', 'alice', 'bob'] as const) {
    const result = await action({ kind: 'authorize', fixture: 'main', party });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true, result.body.error);
  }
  const readsBeforeRevoke = state.healthReads;
  const revoked = await action({ kind: 'revoke', fixture: 'main', party: 'alice' });
  assert.equal(revoked.status, 200, 'the typed revoke command must pass the HTTP allowlist');
  assert.equal(revoked.body.ok, true, revoked.body.error);
  assert.deepEqual(state.realm.batches[0].authorized, [accounts.mara, accounts.bob], 'only Alice’s own grant is cleared');
  assert.deepEqual(state.calls.at(-1), { actor: accounts.alice, method: 'Revoke', args: [fixture.batchId], send: '0' });
  assert(state.healthReads - readsBeforeRevoke >= 2, 'the application checks fresh write health at entry and immediately before Revoke');

  const refused = await action({ kind: 'execute', fixture: 'main' });
  assert.equal(refused.body.ok, false);
  assert.match(refused.body.error ?? '', /complete authorization required/);
  assert.equal(refused.body.receipts?.[0].ok, false);
  assert.equal(state.realm.batches[0].settled, false);

  const restored = await action({ kind: 'authorize', fixture: 'main', party: 'alice' });
  assert.equal(restored.body.ok, true, restored.body.error);
  const executed = await action({ kind: 'execute', fixture: 'main' });
  assert.equal(executed.body.ok, true, executed.body.error);
  assert.equal(state.realm.batches[0].settled, true);
  assert.deepEqual(state.calls.filter(call => call.method === 'Revoke').map(call => call.actor), [accounts.alice], 'one successful participant revoke and no repeated call');
});

test('malformed outsiders and participants without their own grant cannot dispatch Revoke', async t => {
  const { state, action } = await harness(t);
  state.realm.batches[0].authorized = [accounts.alice];
  const before = state.calls.length;
  const outsider = await action({ kind: 'revoke', fixture: 'main', party: 'outsider' });
  assert.equal(outsider.status, 400);
  const extraField = await action({ kind: 'revoke', fixture: 'main', party: 'alice', actor: 'synthetic-outsider' });
  assert.equal(extraField.status, 400);
  const otherParticipant = await action({ kind: 'revoke', fixture: 'main', party: 'bob' });
  assert.equal(otherParticipant.body.ok, false);
  assert.equal(otherParticipant.body.error, 'The action could not be completed. Review the available receipt and adapter recovery status.');
  assert.equal(state.calls.length, before, 'rejected commands must not reach the mock signer');
  assert.deepEqual(state.realm.batches[0].authorized, [accounts.alice]);
});

test('fresh health is required for revoke and a later healthy action proceeds once', async t => {
  const { state, action } = await harness(t);
  state.realm.batches[0].authorized = [accounts.alice];
  state.syncing = true;
  const blocked = await action({ kind: 'revoke', fixture: 'main', party: 'alice' });
  assert.equal(blocked.body.ok, false);
  assert.equal(blocked.body.error, 'The action could not be completed. Review the available receipt and adapter recovery status.');
  assert.deepEqual(blocked.body.receipts, []);
  assert.equal(state.calls.length, 0);
  state.syncing = false;
  const recovered = await action({ kind: 'revoke', fixture: 'main', party: 'alice' });
  assert.equal(recovered.body.ok, true, recovered.body.error);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0]?.method, 'Revoke');
});
