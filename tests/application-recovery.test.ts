import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, rename, readdir, symlink, link, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Batch, Receipt, RealmState, SourceState } from '../shared/model.ts';

// SYNTHETIC / NOT CHAIN PROOF. Calls mutate only this fixture and its local journal.
const forbidden = new Set(['../server/chain.ts', '../server/receipts.ts', '../scripts/native.mjs']
  .map(path => new URL(path, import.meta.url).href));
let forbiddenAttempts = 0;
registerHooks({ resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (forbidden.has(result.url) || result.url === 'node:child_process') {
    forbiddenAttempts++;
    throw new Error('Real signer/process module forbidden in recovery tests: ' + result.url);
  }
  return result;
} });
const { createApplication } = await import('../server/application.ts');
const accounts = { operator: 'synthetic-operator', mara: 'synthetic-mara', alice: 'synthetic-alice', bob: 'synthetic-bob' };
const instant = Date.parse('2026-12-12T20:00:00Z');
const config = { chainId: 'synthetic-chain', rpcUrl: 'http://no-network.invalid', realmPath: 'gno.land/r/standby', sourcePath: 'gno.land/r/standby_source', accounts };

// Package address is the independently pinned local Gno vector, not the helper under test.
const packageAddress = 'g1gtty4r5a4k9czecne8uz3lh775jeakjr9kwtr7';
const canonicalHash = 'A'.repeat(43) + '=';
async function harness(t: { diagnostic: (text: string) => void }, fixtureConfig = config, depositor = packageAddress) {
  const local = await mkdtemp(join(tmpdir(), 'standby-application-recovery-'));
  t.diagnostic('Retained synthetic state: ' + local);
  await writeFile(join(local, 'NOT-CHAIN-PROOF.txt'), 'Synthetic application seam only; no signing or network. Retained for diagnosis.\n');
  const state = {
    realm: { schemaVersion: 1, feeRecipient: accounts.operator, bankBalance: '0', deposits: [], batches: [] } as RealmState,
    source: { schemaVersion: 1, sourcePath: fixtureConfig.sourcePath, rewardModel: 'synthetic', bankBalance: '0', rewardPool: '0', liability: '0', deposits: [] } as SourceState,
    calls: [] as Receipt[], clock: instant, healthy: true, receiptOk: true,
    failAt: 0, failMode: 'throw' as 'throw' | 'observe', observeFailure: false,
    callError: undefined as Error | undefined,
    afterCall: undefined as (() => Promise<void> | void) | undefined,
    mutateReceipt: undefined as ((receipt: Receipt) => void) | undefined,
    beforeCall: undefined as (() => Promise<void> | void) | undefined,
  };
  const deps = {
    local, network: 'local' as const, now: () => state.clock,
    config: async () => structuredClone(fixtureConfig),
    chainStatus: async () => ({ sync_info: { latest_block_height: '100', latest_block_time: new Date(state.clock).toISOString(), catching_up: !state.healthy } }),
    realmState: async () => {
      if (state.observeFailure) { state.observeFailure = false; throw new Error('synthetic post-commit observation unavailable'); }
      return structuredClone(state.realm);
    },
    sourceState: async () => structuredClone(state.source), bankBalance: async () => '10000000000',
    call: async (actor: string, realm: string, method: string, args: (string | number)[], send = '0', operation = method): Promise<Receipt> => {
      await state.beforeCall?.();
      if (state.callError) { state.calls.push({ operation } as Receipt); throw state.callError; }
      const values = args.map(String), signer = accounts[actor as keyof typeof accounts];
      if (method === 'FundRewards') {
        state.source.rewardPool = (BigInt(state.source.rewardPool) + BigInt(send)).toString();
        state.source.bankBalance = (BigInt(state.source.bankBalance) + BigInt(send)).toString();
      } else if (method === 'Originate') {
        const [principal, releaseAt] = values, id = 'deposit-' + (state.realm.deposits.length + 1);
        state.realm.deposits.push({ id, sourceId: id, beneficiary: signer, principal, releaseAt, revision: '1', collected: false,
          reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: signer, amount: principal }] });
        const reward = (BigInt(principal) / 20n).toString();
        state.source.deposits.push({ id, depositor, principal, releaseAt, reward, collected: false });
        state.source.bankBalance = (BigInt(state.source.bankBalance) + BigInt(principal)).toString();
        state.source.rewardPool = (BigInt(state.source.rewardPool) - BigInt(reward)).toString();
        state.source.liability = (BigInt(state.source.liability) + BigInt(principal) + BigInt(reward)).toString();
      } else if (method === 'Propose') {
        const [laterId, firstId, secondId, firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt] = values;
        const batch: Batch = { id: 'batch-' + (state.realm.batches.length + 1), laterId, firstId, secondId,
          firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt,
          mara: accounts.mara, alice: accounts.alice, bob: accounts.bob, authorized: [], settled: false };
        state.realm.batches.push(batch);
      }
      const receipt: Receipt = { hash: Buffer.alloc(32, state.calls.length + 1).toString('base64'), height: '101', actor: signer, operation,
        ok: state.receiptOk, fee: '7', transfers: [], request: { realm, method, args: values, send } };
      state.calls.push(receipt);
      await mkdir(join(local, 'transactions'), { recursive: true });
      await writeFile(join(local, 'transactions/receipts.jsonl'), state.calls.map(r => JSON.stringify(r)).join('\n') + '\n');
      await state.afterCall?.();
      state.mutateReceipt?.(receipt);
      if (state.calls.length === state.failAt) {
        if (state.failMode === 'throw') throw Object.assign(new Error('synthetic receipt lookup pending; do not resubmit'), { transactionHash: receipt.hash, transactionHeight: receipt.height });
        state.observeFailure = true;
      }
      return receipt;
    },
  };
  return { local, state, deps, restart: () => createApplication(deps), app: createApplication(deps) };
}

async function seed(local: string) {
  const fixture = { laterId: 'deposit-1', firstId: 'deposit-2', secondId: 'deposit-3', batchId: 'batch-1' };
  await writeFile(join(local, 'fixtures.json'), JSON.stringify({ main: fixture, proof: fixture }));
}

test('NATIVE-01 baseline: unresolved writer blocks queued, later and restarted actions', async t => {
  const { local, state, app, restart } = await harness(t);
  await seed(local);
  state.callError = Object.assign(new Error('synthetic native writer unresolved'), {
    nativeTerminationUnconfirmed: true, nativeChildPid: 4242, nativeOutput: 'synthetic diagnostic output',
    transactionHash: canonicalHash, transactionHeight: '101',
  });
  const first = app.executeAction({ kind: 'reward', depositId: 'deposit-2' });
  const queued = app.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  const failed = await first;
  state.callError = undefined;
  assert.equal((await queued).ok, false, 'queued action must not sign behind unresolved native writer');
  assert.equal((await app.executeAction({ kind: 'claim' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'authorize', fixture: 'main', party: 'bob' })).ok, false);
  assert.equal(state.calls.length, 1, 'no queued/later/restarted request may reach signing');
  assert.deepEqual(failed.recovery, { required: true, reason: 'The adapter has an unresolved writer hold.', transactionHash: canonicalHash, transactionHeight: '101' });
  assert.equal(Object.hasOwn(failed.recovery ?? {}, 'nativeOutput'), false, 'process diagnostics must not leave the server adapter');
  assert.deepEqual(failed.snapshot?.writerHold, { required: true, transactionHash: canonicalHash, transactionHeight: '101' });
  assert.deepEqual((await restart().readSnapshot()).writerHold, { required: true, transactionHash: canonicalHash, transactionHeight: '101' });
  assert.equal(state.calls.length, 1, 'reading the durable writer hold must never sign');
});

test('snapshot exposes only bounded safe recovery receipt identifiers', async t => {
  const { local, state, app, restart } = await harness(t);
  await seed(local);
  state.callError = Object.assign(new Error('synthetic unresolved outcome'), {
    transactionHash: 'unsafe hash with spaces', transactionHeight: '0',
  });
  const failed = await app.executeAction({ kind: 'reward', depositId: 'deposit-2' });
  assert.deepEqual(failed.snapshot?.writerHold, { required: true });
  assert.deepEqual(failed.recovery, { required: true, reason: 'The adapter has an unresolved writer hold.' });
  assert.deepEqual((await restart().readSnapshot()).writerHold, { required: true });
});

test('an interrupted setup lease is visible after restart and blocks every later action', async t => {
  const { local, state, app, restart } = await harness(t);
  await seed(local);
  const directory = join(local, 'application-recovery');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'setup-active.json'), JSON.stringify({ schemaVersion: 1, pid: 4242 }));
  const recovered = restart();
  assert.deepEqual((await recovered.readSnapshot()).writerHold, { required: true });
  const actions = [
    { kind: 'authorize', fixture: 'main', party: 'alice' },
    { kind: 'revoke', fixture: 'main', party: 'alice' },
    { kind: 'execute', fixture: 'main' },
    { kind: 'claim' },
    { kind: 'reward', depositId: 'deposit-2' },
    { kind: 'challenge' },
  ] as const;
  for (const action of actions) {
    const result = await recovered.executeAction(action);
    assert.equal(result.ok, false, action.kind);
    assert.equal(result.snapshot?.writerHold?.required, true, action.kind);
    assert.match(result.error ?? '', /setup holds the adapter/i);
  }
  assert.equal(state.calls.length, 0);
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false, 'the existing lease prevents a second setup owner');
  assert.equal(state.calls.length, 0);
  await assert.rejects(readFile(join(directory, 'writer.json')), { code: 'ENOENT' });
});

for (const [index, label] of [[1, 'funding'], [2, 'origination'], [5, 'proposal']] as const) {
  test('restart after successful ' + label + ' and failed observation keeps exact windows and avoids rebroadcast', async t => {
    const { state, app, restart, local } = await harness(t);
    state.failAt = index; state.failMode = 'observe';
    // Funding is followed by a fresh read before the next intent too.
    assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
    assert.equal(state.calls.length, index);
    const original = JSON.parse(await readFile(join(local, 'application-recovery/setup.json'), 'utf8')).windows;
    const recovered = await restart().executeAction({ kind: 'setup' });
    assert.equal(recovered.ok, true, recovered.error);
    assert.equal(state.calls.length, 9);
    assert.equal(state.calls.filter(call => call.request.method === 'FundRewards').length, 1);
    assert.equal(state.calls.filter(call => call.request.method === 'Originate').length, 6);
    assert.deepEqual(state.realm.deposits.map(d => d.releaseAt), [original[0].later, original[0].early, original[0].early, original[1].later, original[1].early, original[1].early].map(String));
    assert.equal(recovered.snapshot?.fixtures?.main.laterId, 'deposit-1');
    assert.equal(recovered.snapshot?.fixtures?.main.batchId, 'batch-1');
  });
}

test('full setup metadata publication failure recovers metadata on explicit restart without signing', async t => {
  const { state, app, restart, local } = await harness(t);
  await mkdir(join(local, 'fixtures.json'));
  const failed = await app.executeAction({ kind: 'setup' });
  assert.equal(failed.ok, false);
  assert.equal(state.calls.length, 9);
  await rename(join(local, 'fixtures.json'), join(local, 'retained-metadata-obstruction'));
  state.clock += 4000_000; // All consent windows expired; publishing known IDs still signs nothing.
  const result = await restart().executeAction({ kind: 'setup' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.snapshot?.fixtures?.proof.batchId, 'batch-2');
  assert.equal(state.calls.length, 9);
});

test('known settled failure allows unrelated valid operations and retains the failed receipt', async t => {
  const { state, app, restart, local } = await harness(t);
  await seed(local); state.receiptOk = false;
  assert.equal((await app.executeAction({ kind: 'reward', depositId: 'deposit-2' })).ok, false);
  state.receiptOk = true;
  const result = await restart().executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  assert.equal(result.ok, true, result.error);
  assert.equal(state.calls.length, 2);
  assert.equal(result.snapshot?.receipts[0].ok, false);
});

for (const mutation of ['actor', 'realm', 'args', 'send', 'operation', 'hash', 'noncanonical-hash', 'zero-height', 'leading-zero-height', 'overflow-height', 'outcome'] as const) {
  test('different ' + mutation + ' in a returned setup receipt refuses recovery without additional calls', async t => {
    const { state, app, restart } = await harness(t);
    state.mutateReceipt = receipt => {
      if (mutation === 'actor') receipt.actor = 'different-actor';
      if (mutation === 'realm') receipt.request.realm = 'different/realm';
      if (mutation === 'args') receipt.request.args = ['999'];
      if (mutation === 'send') receipt.request.send = '999';
      if (mutation === 'operation') receipt.operation = 'different-operation';
      if (mutation === 'hash') receipt.hash = '';
      if (mutation === 'noncanonical-hash') receipt.hash = 'synthetic-notchainproof';
      if (mutation === 'zero-height') receipt.height = '0';
      if (mutation === 'leading-zero-height') receipt.height = '0101';
      if (mutation === 'overflow-height') receipt.height = '9223372036854775808';
      if (mutation === 'outcome') (receipt as unknown as { ok: unknown }).ok = 'true';
    };
    assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
    assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
    assert.equal(state.calls.length, 1);
  });
}

for (const mutation of ['state', 'ambiguous', 'expiry', 'actor', 'network', 'window', 'intent'] as const) {
  test('interrupted setup refuses ' + mutation + ' change without new signing', async t => {
    const { state, deps, app, restart, local } = await harness(t);
    state.failAt = 2; state.failMode = 'observe';
    assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
    if (mutation === 'state') state.realm.deposits[0].beneficiary = accounts.bob;
    if (mutation === 'ambiguous') state.realm.deposits.push({ ...state.realm.deposits[0], id: 'ambiguous-extra' });
    if (mutation === 'expiry') state.clock += 121_000;
    if (mutation === 'actor') deps.config = async () => ({ ...config, accounts: { ...accounts, alice: 'different-alice' } });
    if (mutation === 'network') deps.config = async () => ({ ...config, chainId: 'different-chain' });
    if (mutation === 'window' || mutation === 'intent') {
      const path = join(local, 'application-recovery/setup.json'), saved = JSON.parse(await readFile(path, 'utf8'));
      if (mutation === 'window') saved.windows[0].later++;
      else saved.steps[0].request.send = '999';
      await writeFile(path, JSON.stringify(saved));
    }
    const refused = await restart().executeAction({ kind: 'setup' });
    assert.equal(refused.ok, false);
    assert.match(refused.error ?? '', /recovery|expired|differ|inspect/i);
    assert.equal(state.calls.length, 2);
  });
}

test('no checkpoint on already funded state refuses instead of adopting deposits or funding again', async t => {
  const { state, app } = await harness(t);
  state.source.rewardPool = '20'; state.source.bankBalance = '20';
  const result = await app.executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /checkpoint|funded|inspect/i);
  assert.equal(state.calls.length, 0);
});

test('failed healthy guard causes no recovery writes and later healthy setup still works', async t => {
  const { state, app, local } = await harness(t);
  state.healthy = false;
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 0);
  assert.deepEqual(await readdir(local), ['NOT-CHAIN-PROOF.txt']);
  state.healthy = true;
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, true);
  assert.equal(state.calls.length, 9);
});

for (const contents of ['null', '{}', 'not-json']) {
  test('existing malformed writer marker ' + contents + ' never clears on restart', async t => {
    const { app, state, local, restart } = await harness(t);
    await seed(local); await mkdir(join(local, 'application-recovery'));
    await writeFile(join(local, 'application-recovery/writer.json'), contents);
    const failed = await app.executeAction({ kind: 'claim' });
    assert.equal(failed.ok, false);
    assert.equal(failed.snapshot?.writerHold?.required, true);
    assert.equal(failed.recovery?.required, true);
    const restarted = await restart().executeAction({ kind: 'claim' });
    assert.equal(restarted.ok, false);
    assert.equal(restarted.snapshot?.writerHold?.required, true);
    assert.equal(restarted.recovery?.required, true);
    assert.equal(state.calls.length, 0);
    assert.equal(await readFile(join(local, 'application-recovery/writer.json'), 'utf8'), contents);
  });
}

test('a different application instance does not cache a partial or completed external writer marker', async t => {
  const { local, state, app, restart } = await harness(t);
  const directory = join(local, 'application-recovery');
  await mkdir(directory, { recursive: true });
  const marker = join(directory, 'writer.json');
  await writeFile(marker, '{');
  const observer = restart();
  assert.equal((await observer.readSnapshot()).writerHold?.required, true);
  const refused = await observer.executeAction({ kind: 'setup' });
  assert.equal(refused.ok, false);
  assert.equal(refused.recovery?.required, true);
  assert.equal(state.calls.length, 0);
  await writeFile(marker, JSON.stringify({ schemaVersion: 1, id: '11111111-1111-4111-8111-111111111111', pid: 4242, request: { operation: 'synthetic-active-writer' } }));
  assert.equal((await observer.readSnapshot()).writerHold?.required, true);
  await unlink(marker);
  const completed = await observer.executeAction({ kind: 'setup' });
  assert.equal(completed.ok, true, completed.error);
  assert.equal(state.calls.length, 9);
});

test('corrupt writer failure details preserve a client-visible hold without exposing their contents', async t => {
  const { app, state, local } = await harness(t);
  await seed(local);
  const directory = join(local, 'application-recovery');
  await mkdir(directory, { recursive: true });
  const id = '11111111-1111-4111-8111-111111111111';
  await writeFile(join(directory, 'writer.json'), JSON.stringify({ schemaVersion: 1, id, pid: 4242 }));
  await writeFile(join(directory, 'failure-' + id + '.json'), 'SYNTHETIC-SECRET /synthetic/private/keys');
  const snapshot = await app.readSnapshot();
  const result = await app.executeAction({ kind: 'claim' });
  assert.equal(snapshot.writerHold?.required, true);
  assert.equal(result.ok, false);
  assert.equal(result.snapshot?.writerHold?.required, true);
  assert.deepEqual(result.recovery, { required: true, reason: 'The adapter has an unresolved writer hold.' });
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC-SECRET|synthetic\/private/);
  assert.equal(state.calls.length, 0);
});

test('unwritable recovery directory fails before any call and preserves unknown files', async t => {
  const { app, state, local, restart } = await harness(t);
  await writeFile(join(local, 'application-recovery'), 'unknown file retained');
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 0);
  assert.equal(await readFile(join(local, 'application-recovery'), 'utf8'), 'unknown file retained');
});

test('symlinked recovery directory is refused before signing and never altered', async t => {
  const { app, state, local } = await harness(t);
  await seed(local); await mkdir(join(local, 'foreign'));
  await symlink(join(local, 'foreign'), join(local, 'application-recovery'));
  assert.equal((await app.executeAction({ kind: 'claim' })).ok, false);
  assert.equal(state.calls.length, 0);
  assert.deepEqual(await readdir(join(local, 'foreign')), []);
});

test('setup checkpoint failure after the intent preserves unknown outcome and prevents replay', async t => {
  const { app, restart, local, state } = await harness(t);
  state.afterCall = async () => {
    if (state.calls.length !== 1) return;
    const path = join(local, 'application-recovery/setup.json');
    await rename(path, path + '.retained-before-failure');
    await mkdir(path);
  };
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 1);
  await rename(join(local, 'application-recovery/setup.json'), join(local, 'retained-checkpoint-obstruction'));
  await rename(join(local, 'application-recovery/setup.json.retained-before-failure'), join(local, 'application-recovery/setup.json'));
  state.afterCall = undefined;
  const recovered = await restart().executeAction({ kind: 'setup' });
  assert.equal(recovered.ok, true, recovered.error);
  assert.equal(state.calls.length, 9);
});

test('writer audit persistence failure leaves the marker and blocks restart signing', async t => {
  const { app, restart, state, local } = await harness(t);
  await seed(local);
  state.afterCall = async () => {
    const active = JSON.parse(await readFile(join(local, 'application-recovery/writer.json'), 'utf8'));
    await mkdir(join(local, 'application-recovery/settled-' + active.id + '.json'));
  };
  const failed = await app.executeAction({ kind: 'claim' });
  assert.equal(failed.ok, false);
  assert.equal((await restart().executeAction({ kind: 'claim' })).ok, false);
  assert.equal(state.calls.length, 1);
  assert((await readdir(join(local, 'application-recovery'))).includes('writer.json'));
});

test('failure diagnostic persistence failure still holds the durable pre-signing marker', async t => {
  const { app, restart, state, local } = await harness(t);
  await seed(local);
  state.beforeCall = async () => {
    const active = JSON.parse(await readFile(join(local, 'application-recovery/writer.json'), 'utf8'));
    await mkdir(join(local, 'application-recovery/failure-' + active.id + '.json'));
  };
  state.callError = Object.assign(new Error('synthetic retained failure'), { nativeTerminationUnconfirmed: true, nativeChildPid: 4242 });
  assert.equal((await app.executeAction({ kind: 'claim' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'claim' })).ok, false);
  assert.equal(state.calls.length, 1);
});

test('unknown call without transaction identity blocks all restarted actions even if no state change is visible', async t => {
  const { app, restart, state, local } = await harness(t);
  await seed(local); state.callError = new Error('synthetic unknown transaction identity');
  assert.equal((await app.executeAction({ kind: 'claim' })).ok, false);
  state.callError = undefined;
  assert.equal((await restart().executeAction({ kind: 'claim' })).ok, false);
  assert.equal(state.calls.length, 1);
});

test('ambiguous settled audit evidence is refused without another call', async t => {
  const { app, restart, state, local } = await harness(t);
  state.afterCall = async () => {
    if (state.calls.length !== 1) return;
    const checkpoint = join(local, 'application-recovery/setup.json');
    await rename(checkpoint, checkpoint + '.retained'); await mkdir(checkpoint);
  };
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  await rename(join(local, 'application-recovery/setup.json'), join(local, 'retained-obstruction'));
  await rename(join(local, 'application-recovery/setup.json.retained'), join(local, 'application-recovery/setup.json'));
  const directory = join(local, 'application-recovery');
  const audit = (await readdir(directory)).find(name => name.startsWith('settled-') && name.endsWith('.json'))!;
  await link(join(directory, audit), join(directory, 'settled-00000000-0000-0000-0000-000000000000.json'));
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 1);
});

test('a second application cannot replace the setup plan while the first is funding', async t => {
  const { app, restart, state, local } = await harness(t);
  let second: Awaited<ReturnType<typeof app.executeAction>> | undefined;
  state.afterCall = async () => {
    if (state.calls.length !== 1) return;
    const marker = join(local, 'application-recovery/writer.json');
    // Retain an extra copy; the real marker remains in place while the second request inspects.
    await writeFile(join(local, 'writer-copy.json'), await readFile(marker));
    second = await restart().executeAction({ kind: 'setup' });
  };
  const first = await app.executeAction({ kind: 'setup' });
  assert.equal(first.ok, true, first.error);
  assert.equal(second?.ok, false);
  assert.equal(state.calls.length, 9);
});

test('an altered yet otherwise valid original window cannot replace the durable setup plan', async t => {
  const { app, restart, state, local } = await harness(t);
  state.failAt = 1; state.failMode = 'observe';
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  const path = join(local, 'application-recovery/setup.json');
  const checkpoint = JSON.parse(await readFile(path, 'utf8'));
  checkpoint.windows[0].early += 10;
  await writeFile(path, JSON.stringify(checkpoint));
  const second = await restart().executeAction({ kind: 'setup' });
  assert.equal(second.ok, false, 'even a syntactically valid replacement of the original window must refuse');
  assert.equal(state.calls.length, 1);
});

for (const index of [1, 5, 9]) {
  test('thrown receipt lookup after committed setup call ' + index + ' holds restart despite observed transactions', async t => {
    const { app, restart, state } = await harness(t);
    state.failAt = index;
    const first = await app.executeAction({ kind: 'setup' });
    assert.equal(first.ok, false);
    assert.equal(state.calls.length, index);
    state.failAt = 0;
    const refused = await restart().executeAction({ kind: 'setup' });
    assert.equal(refused.ok, false);
    assert.match(refused.error ?? '', /writer|manual|outcome/i);
    assert.equal(state.calls.length, index);
  });
}

test('every setup intent is durable before the synthetic signing seam', async t => {
  const { app, state, local } = await harness(t);
  state.beforeCall = async () => {
    const cp = JSON.parse(await readFile(join(local, 'application-recovery/setup.json'), 'utf8'));
    const writer = JSON.parse(await readFile(join(local, 'application-recovery/writer.json'), 'utf8'));
    assert.equal((await app.readSnapshot()).writerHold?.required, true, 'the active setup lease blocks parallel writers until fixture publication');
    const intent = cp.steps.at(-1);
    assert.equal(cp.steps.length, state.calls.length + 1);
    assert.equal(intent.receipt, undefined);
    assert.equal(intent.id, writer.request.setupStep);
    const { setupStep, ...request } = writer.request;
    assert.deepEqual(intent.request, request);
  };
  const result = await app.executeAction({ kind: 'setup' });
  assert.equal(result.ok, true, result.error);
  assert.equal(state.calls.length, 9);
});

test('concurrent snapshots expose an in-progress writer until its receipt is durable', async t => {
  const { app, state, local } = await harness(t);
  await seed(local);
  let during: Awaited<ReturnType<typeof app.readSnapshot>> | undefined;
  state.beforeCall = async () => { during = await app.readSnapshot(); };
  const result = await app.executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
  assert.equal(during?.writerHold?.required, true);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.snapshot?.writerHold, undefined);
  assert.equal(state.calls.length, 1);
});

test('abandoned setup owner lease never expires or clears from a stale PID', async t => {
  const { app, restart, state, local } = await harness(t);
  await mkdir(join(local, 'application-recovery'));
  await writeFile(join(local, 'application-recovery/setup-active.json'), JSON.stringify({ pid: 99999999 }));
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 0);
  assert.equal(JSON.parse(await readFile(join(local, 'application-recovery/setup-active.json'), 'utf8')).pid, 99999999);
});

for (const index of [2, 9]) {
  test('explicit synthetic operator evidence resolves thrown step ' + index + ' without resubmission', async t => {
    const { app, restart, state, local } = await harness(t);
    state.failAt = index;
    assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
    const directory = join(local, 'application-recovery');
    const marker = JSON.parse(await readFile(join(directory, 'writer.json'), 'utf8'));
    const receipt = state.calls.at(-1)!;
    // SIMULATED manual inspection: fixture call has returned, no child exists, exact committed receipt known.
    // Production operators must independently establish owned writer exit and transaction outcome first.
    await writeFile(join(directory, 'manual-resolution-' + marker.id + '.json'), JSON.stringify({ notChainProof: true, writerExitEstablished: true, outcome: receipt }));
    await writeFile(join(directory, 'settled-' + marker.id + '.json'), JSON.stringify({ schemaVersion: 1, id: marker.id, request: marker.request, receipt }));
    await rename(join(directory, 'writer.json'), join(directory, 'retained-writer-' + marker.id + '.json'));
    state.failAt = 0;
    const next = await restart().executeAction({ kind: 'setup' });
    assert.equal(next.ok, true, next.error);
    assert.equal(state.calls.length, 9, 'only demonstrably not-yet-attempted steps may sign after explicit resolution');
    assert.equal(next.snapshot?.fixtures?.main.laterId, 'deposit-1');
    assert.equal(next.snapshot?.fixtures?.proof.batchId, 'batch-2');
    assert.equal(state.calls.filter(r => r.operation === 'fund-source-rewards').length, 1);
  });
}

test('valid early-duration environment changes do not change resumed original windows', async t => {
  const { app, restart, state, local } = await harness(t);
  const old = process.env.STANDBY_EARLY_SECONDS;
  t.after(() => { if (old === undefined) delete process.env.STANDBY_EARLY_SECONDS; else process.env.STANDBY_EARLY_SECONDS = old; });
  process.env.STANDBY_EARLY_SECONDS = '120';
  state.failAt = 1; state.failMode = 'observe';
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  const windows = JSON.parse(await readFile(join(local, 'application-recovery/setup-plan.json'), 'utf8')).windows;
  process.env.STANDBY_EARLY_SECONDS = '240';
  const next = await restart().executeAction({ kind: 'setup' });
  assert.equal(next.ok, true, next.error);
  assert.equal(state.realm.deposits[1].releaseAt, String(windows[0].early));
});

test('reused transaction identity across distinct setup steps is ambiguous and must hold', async t => {
  const { app, restart, state } = await harness(t);
  state.mutateReceipt = receipt => { receipt.hash = canonicalHash; };
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 2);
});

test('NATIVE-02 baseline: committed origination and receipt lookup failure retain setup identity intent', async t => {
  const { state, app, restart, local } = await harness(t);
  state.failAt = 2;
  const first = await app.executeAction({ kind: 'setup' });
  assert.equal(first.ok, false);
  assert.equal(state.realm.deposits.length, 1, 'the injected origination really committed in the synthetic chain');
  assert.equal(state.calls.length, 2);
  const retry = await restart().executeAction({ kind: 'setup' });
  assert.equal(retry.ok, false);
  assert.match(retry.error ?? '', /writer|manual|outcome|inspect/i);
  assert.equal(retry.snapshot?.fixtures, null, 'baseline symptom: committed identities are unavailable to actions');
  const checkpoint = JSON.parse(await readFile(join(local, 'application-recovery/setup.json'), 'utf8'));
  assert.equal(checkpoint.windows[0].later, instant / 1000 + 3600);
  const next = await restart().executeAction({ kind: 'setup' });
  assert.equal(next.ok, false, 'unresolved writer must remain held even with an observed journal receipt');
  assert.match(next.error ?? '', /writer|manual|outcome|inspect/i);
  assert.equal(state.calls.length, 2, 'never rebroadcast a known or uncertain setup call');
});

test('NATIVE-02 known-exit baseline: restart resumes a committed origination after observation failure', async t => {
  const { state, app, restart } = await harness(t);
  state.failAt = 2; state.failMode = 'observe';
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.realm.deposits.length, 1);
  const recovered = await restart().executeAction({ kind: 'setup' });
  assert.equal(recovered.ok, true, recovered.error);
  assert.equal(state.calls.length, 9, 'finish only never-attempted steps; no extra funding or origination');
  assert.equal(recovered.snapshot?.fixtures?.main.laterId, 'deposit-1');
});

after(() => assert.equal(forbiddenAttempts, 0, 'no real signer, RPC, process or native module was loaded'));

// AR01: removing configured source/owner binding must make these real application checks fail.
test('AR01 wrong observed source path alone refuses before funding', async t => {
  const { app, state, restart } = await harness(t);
  state.source.sourcePath = 'gno.land/r/another_source';
  const result = await app.executeAction({ kind: 'setup' });
  t.diagnostic(JSON.stringify({ case: 'wrong-source-path-alone', ok: result.ok, calls: state.calls.length, sourcePath: state.source.sourcePath }));
  assert.equal(result.ok, false, 'wrong SourceState.sourcePath must not be accepted');
  assert.match(result.error ?? '', /source.*path/i);
  assert.equal(result.snapshot?.fixtures, null);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 0, 'contradictory initial source cannot fund');
});

test('AR01 wrong source depositor alone stops after its observation without another call', async t => {
  const { app, state, restart } = await harness(t);
  state.afterCall = () => { if (state.calls.length === 2) state.source.deposits[0].depositor = accounts.operator; };
  const result = await app.executeAction({ kind: 'setup' });
  t.diagnostic(JSON.stringify({ case: 'wrong-depositor-alone', ok: result.ok, calls: state.calls.length, depositor: state.source.deposits[0].depositor }));
  assert.equal(result.ok, false, 'nonempty depositor must be the configured exchange package');
  assert.match(result.error ?? '', /source.*depositor/i);
  assert.equal(result.snapshot?.fixtures, null);
  assert.equal((await restart().executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 2, 'no call follows an observed owner contradiction');
});

test('AR01 resumed consistent wrong source path cannot inherit authority from a tampered plan', async t => {
  const { app, state, restart, local } = await harness(t);
  state.failAt = 2; state.failMode = 'observe';
  assert.equal((await app.executeAction({ kind: 'setup' })).ok, false);
  assert.equal(state.calls.length, 2);
  for (const name of ['setup-plan.json', 'setup.json']) {
    const path = join(local, 'application-recovery', name), saved = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path + '.original-before-AR01', await readFile(path));
    saved.initial.source.sourcePath = 'gno.land/r/another_source';
    for (const step of saved.steps ?? []) if (step.after) step.after.source.sourcePath = 'gno.land/r/another_source';
    await writeFile(path, JSON.stringify(saved));
  }
  state.source.sourcePath = 'gno.land/r/another_source';
  const result = await restart().executeAction({ kind: 'setup' });
  t.diagnostic(JSON.stringify({ case: 'wrong-path-resume', ok: result.ok, calls: state.calls.length }));
  assert.equal(result.ok, false, 'matching saved observations cannot override configured source authority');
  assert.match(result.error ?? '', /source.*path/i);
  assert.equal(result.snapshot?.fixtures, null);
  assert.equal(state.calls.length, 2);
});

for (const currentValid of [false, true]) {
  test('AR01 completed checkpoint validates earlier source depositors with current valid=' + currentValid, async t => {
    const { app, state, restart, local } = await harness(t);
    const complete = await app.executeAction({ kind: 'setup' });
    assert.equal(complete.ok, true, complete.error);
    assert.equal(state.calls.length, 9);
    await rename(join(local, 'fixtures.json'), join(local, 'fixtures.original-before-AR01.json'));
    const path = join(local, 'application-recovery/setup.json'), saved = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path + '.original-before-AR01', await readFile(path));
    for (const [index, step] of saved.steps.entries()) {
      if (currentValid && index === saved.steps.length - 1) continue;
      for (const source of step.after.source.deposits) source.depositor = accounts.bob;
    }
    if (!currentValid) for (const source of state.source.deposits) source.depositor = accounts.bob;
    await writeFile(path, JSON.stringify(saved));
    const result = await restart().executeAction({ kind: 'setup' });
    t.diagnostic(JSON.stringify({ case: 'checkpoint-owners', currentValid, ok: result.ok, calls: state.calls.length }));
    assert.equal(result.ok, false, 'every saved observation needs its own owner validation');
    assert.match(result.error ?? '', /source.*depositor/i);
    assert.equal(result.snapshot?.fixtures, null, 'invalid history cannot republish fixture identities');
    assert.equal(state.calls.length, 9);
  });
}

test('AR01 current source authority change before next intent prevents another call', async t => {
  const { restart, state, deps } = await harness(t);
  const sourceState = deps.sourceState;
  let reads = 0;
  deps.sourceState = async () => {
    if (++reads === 4) state.source.sourcePath = 'gno.land/r/another_source';
    return sourceState();
  };
  const result = await restart().executeAction({ kind: 'setup' });
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /source.*path/i);
  assert.equal(state.calls.length, 1, 'a contradictory fresh read after funding cannot originate');
  assert.equal(result.snapshot?.fixtures, null);
});

for (const vector of [
  { label: 'local', realmPath: 'gno.land/r/standby', sourcePath: 'gno.land/r/standby_source', depositor: 'g1gtty4r5a4k9czecne8uz3lh775jeakjr9kwtr7' },
  { label: 'address namespace', realmPath: 'gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby',
    sourcePath: 'gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby_source', depositor: 'g13erc4wyrftlxu499v80au528h7vs82l66273s9' },
]) {
  test('AR01 valid ' + vector.label + ' synthetic source completes nine calls and read-only recovery', async t => {
    const { app, state, restart, local } = await harness(t, { ...config, realmPath: vector.realmPath, sourcePath: vector.sourcePath }, vector.depositor);
    const result = await app.executeAction({ kind: 'setup' });
    assert.equal(result.ok, true, result.error);
    assert.equal(state.calls.length, 9);
    assert.equal(state.source.deposits.length, 6);
    assert.equal(state.source.sourcePath, vector.sourcePath);
    assert(state.source.deposits.every(deposit => deposit.depositor === vector.depositor));
    assert.deepEqual(state.calls.map(receipt => receipt.request.method), ['FundRewards', 'Originate', 'Originate', 'Originate', 'Propose', 'Originate', 'Originate', 'Originate', 'Propose']);
    await rename(join(local, 'fixtures.json'), join(local, 'fixtures.original-before-AR01.json'));
    const recovered = await restart().executeAction({ kind: 'setup' });
    assert.equal(recovered.ok, true, recovered.error);
    assert.deepEqual(recovered.snapshot?.fixtures, result.snapshot?.fixtures);
    assert.equal(state.calls.length, 9);
  });
}

for (const paths of [
  { realmPath: 'synthetic/realm', sourcePath: config.sourcePath },
  { realmPath: 'gno.land/r/../standby', sourcePath: config.sourcePath },
  { realmPath: config.realmPath, sourcePath: 'gno.run/g1abc' },
]) {
  test('AR01 unsupported configured realm paths refuse before funding ' + JSON.stringify(paths), async t => {
    const { app, state } = await harness(t, { ...config, ...paths });
    const result = await app.executeAction({ kind: 'setup' });
    assert.equal(result.ok, false, 'use ordinary Gno realm path validation');
    assert.match(result.error ?? '', /unsupported realm path/i);
    assert.equal(state.calls.length, 0);
    assert.equal(result.snapshot?.fixtures, null);
  });
}

// AR03: dropping either optional capture field must break error/result/disk/restart checks.
for (const capture of [
  { label: 'truncated', fields: { nativeOutputTruncated: true, nativeIdentityOutput: "HEIGHT: 101\nTX HASH: synthetic-pending-hash\n" } },
  { label: 'explicit complete', fields: { nativeOutputTruncated: false, nativeIdentityOutput: '' } },
  { label: 'missing', fields: {} },
  { label: 'invalid types', fields: { nativeOutputTruncated: 'false', nativeIdentityOutput: 42 } },
]) {
  test('AR03 ' + capture.label + ' diagnostics survive application error persistence and restart without releasing hold', async t => {
    const { app, restart, state, local } = await harness(t);
    await seed(local);
    state.callError = Object.assign(new Error('synthetic native capture failed'), {
      nativeTerminationUnconfirmed: true, nativeChildPid: 4242, nativeOutput: 'synthetic raw output; not receipt evidence',
      transactionHash: canonicalHash, transactionHeight: '101', ...capture.fields,
    });
    const failed = await app.executeAction({ kind: 'reward', depositId: 'deposit-2' });
    const directory = join(local, 'application-recovery');
    const markerBefore = await readFile(join(directory, 'writer.json'), 'utf8');
    const marker = JSON.parse(markerBefore);
    const detailBefore = await readFile(join(directory, 'failure-' + marker.id + '.json'), 'utf8');
    const detail = JSON.parse(detailBefore);
    state.callError = undefined;
    const same = await app.executeAction({ kind: 'claim' });
    const restarted = await restart().executeAction({ kind: 'authorize', fixture: 'main', party: 'alice' });
    t.diagnostic(JSON.stringify({ case: capture.label, result: failed.recovery, detail, restarted: restarted.recovery, calls: state.calls.length }));
    for (const result of [failed, same, restarted]) {
      assert.equal(result.ok, false);
      assert.equal(result.recovery?.required, true);
      assert.equal(result.recovery?.nativeTerminationUnconfirmed, undefined);
      assert.equal(result.recovery?.nativeChildPid, undefined);
      assert.equal(result.recovery?.transactionHash, canonicalHash);
      assert.equal(result.recovery?.transactionHeight, '101');
      assert.deepEqual(result.receipts, []);
    }
    assert.equal(state.calls.length, 1, 'diagnostics, false truncation and identity text never authorize another call');
    assert.equal(await readFile(join(directory, 'writer.json'), 'utf8'), markerBefore);
    assert.equal(await readFile(join(directory, 'failure-' + marker.id + '.json'), 'utf8'), detailBefore);
    const expected = typeof capture.fields.nativeOutputTruncated === 'boolean'
      ? capture.fields : {};
    for (const value of [failed.recovery, same.recovery, restarted.recovery]) {
      assert.equal(Object.hasOwn(value ?? {}, 'nativeOutput'), false);
      assert.equal(Object.hasOwn(value ?? {}, 'nativeIdentityOutput'), false);
      assert.equal(Object.hasOwn(value ?? {}, 'nativeOutputTruncated'), false);
    }
    for (const value of [detail]) {
      const actual = value as unknown as Record<string, unknown>;
      for (const field of ['nativeOutputTruncated', 'nativeIdentityOutput']) {
        assert.equal(Object.hasOwn(actual, field), Object.hasOwn(expected, field), field + ' presence in ' + capture.label);
        assert.equal(actual[field], (expected as Record<string, unknown>)[field], field + ' value in ' + capture.label);
      }
    }
  });
}
