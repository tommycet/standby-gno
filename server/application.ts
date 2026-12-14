import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chainWriteHealth } from '../shared/health.ts';
import { realmPackageAddress } from '../shared/realm-address.ts';
import { createWriterBarrier, recoverSetup, setupLeasePresent, writeRecoveryJson } from './application-recovery.ts';
import { isCanonicalTransactionHash, isCanonicalTransactionHeight } from '../shared/model.ts';
import type { Action, ActionResult, FeeProof, Fixture, ProofState, Receipt, RecoveryStatus, Snapshot } from '../shared/model.ts';

type ApplicationDependencies = Pick<typeof import('./chain.ts'), 'bankBalance' | 'call' | 'chainStatus' | 'config' | 'realmState' | 'sourceState'> & {
  local: string;
  network: 'local' | 'onyx';
  now?: () => number;
};

// Production chain/key modules are loaded only by the default entrypoints below.
export function createApplication(dependencies: ApplicationDependencies) {
  const { bankBalance, call, chainStatus, config, realmState, sourceState } = dependencies;
  const LOCAL = dependencies.local;
  const NETWORK = dependencies.network;
  const now = dependencies.now ?? Date.now;
  const writer = createWriterBarrier(LOCAL);
  async function metadata(): Promise<{ main: Fixture; proof: Fixture } | null> {
    try { return JSON.parse(await readFile(resolve(LOCAL, 'fixtures.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }

  async function receiptHistory(): Promise<Receipt[]> {
    try { return (await readFile(resolve(LOCAL, 'transactions/receipts.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => {
      const { result, blockTime, ...receipt } = JSON.parse(line); return receipt;
    }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  }
  async function feeProof(): Promise<FeeProof | null> {
    try { return JSON.parse(await readFile(resolve(LOCAL, 'fee-proof.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  function proofState(s: Snapshot): ProofState { return { realm: s.realm, source: s.source, bankBalances: s.bankBalances }; }

  function safeWriterHash(value: unknown): string | undefined {
    return isCanonicalTransactionHash(value) ? value : undefined;
  }

  function safeWriterHeight(value: unknown): string | undefined {
    return isCanonicalTransactionHeight(value) ? value : undefined;
  }

  function publicRecovery(value: Pick<RecoveryStatus, 'transactionHash' | 'transactionHeight'> | undefined): RecoveryStatus | undefined {
    if (!value) return undefined;
    const transactionHash = safeWriterHash(value.transactionHash);
    const transactionHeight = safeWriterHeight(value.transactionHeight);
    return { required: true, reason: 'The adapter has an unresolved writer hold.',
      ...(transactionHash ? { transactionHash } : {}), ...(transactionHeight ? { transactionHeight } : {}) };
  }

  async function readNetwork(c: Awaited<ReturnType<ApplicationDependencies['config']>>): Promise<Snapshot['network']> {
    const state = await chainStatus();
    const sync = state?.sync_info;
    return { chainId: c.chainId, environment: NETWORK === 'onyx' ? 'testnet' : 'local', label: NETWORK === 'onyx' ? 'Onyx public testnet · scaled demo' : 'Local Gno chain', rpcUrl: c.rpcUrl,
      realmPath: c.realmPath, sourcePath: c.sourcePath, height: typeof sync?.latest_block_height === 'string' ? sync.latest_block_height : '',
      blockTime: typeof sync?.latest_block_time === 'string' ? sync.latest_block_time : '', catchingUp: typeof sync?.catching_up === 'boolean' ? sync.catching_up : true,
      observedAt: new Date(now()).toISOString(), signerMode: NETWORK === 'onyx' ? 'testnet-demo-keys' : 'local-test-keys', displayDenom: NETWORK === 'onyx' ? 'mGNOT' : 'GNOT' };
  }

  async function readSnapshot(): Promise<Snapshot> {
    const c = await config();
    const [realm, source, network, fixtures, receipts, proof, recovery, setupLease] = await Promise.all([realmState(), sourceState(), readNetwork(c), metadata(), receiptHistory(), feeProof(), writer.observe(), setupLeasePresent(LOCAL)]);
    const entries = await Promise.all(Object.values(c.accounts as Record<string, string>).map(async address => [address, await bankBalance(address)] as const));
    let exchangePackageAddress: string | undefined;
    try { exchangePackageAddress = realmPackageAddress(c.realmPath); } catch {}
    const transactionHash = safeWriterHash(recovery?.transactionHash);
    const transactionHeight = safeWriterHeight(recovery?.transactionHeight);
    const writerHold = recovery || setupLease ? { required: true as const, ...(transactionHash ? { transactionHash } : {}), ...(transactionHeight ? { transactionHeight } : {}) } : undefined;
    return { ...(exchangePackageAddress ? { exchangePackageAddress } : {}), realm, source, feeProof: proof, network, accounts: c.accounts, bankBalances: Object.fromEntries(entries), fixtures, receipts, ...(writerHold ? { writerHold } : {}) };
  }

  async function action(command: Action): Promise<ActionResult> {
    const c = await config();
    const receipts: Receipt[] = [];
    const assertWriteHealth = async () => {
      const health = chainWriteHealth(await readNetwork(c), now());
      if (!health.ok) throw new Error(health.reason);
    };
    const guardedCall: typeof call = async (...args) => {
      await assertWriteHealth();
      return writer.run({ actor: args[0], realm: args[1], method: args[2], args: args[3].map(String), send: args[4] ?? '0', operation: args[5] ?? args[2] }, () => call(...args), command.kind === 'setup');
    };
    const submit = async (actor: string, method: string, args: (string | number)[], send = '0', operation = method, realm = c.realmPath) => {
      const receipt = await guardedCall(actor, realm, method, args, send, operation);
      receipts.push(receipt);
      if (!receipt.ok) throw new Error(receipt.error ?? 'Chain rejected the operation.');
      return receipt;
    };
    try {
      await assertWriteHealth();
      await writer.assertAvailable();
      if (command.kind !== 'setup' && await setupLeasePresent(LOCAL)) throw new Error('An active or interrupted setup holds the adapter; inspect its recovery checkpoint before any action.');
      if (command.kind === 'setup') {
        const earlySeconds = Number(process.env.STANDBY_EARLY_SECONDS ?? 120);
        if (!Number.isInteger(earlySeconds) || earlySeconds <= 30 || earlySeconds >= 3600) throw new Error('Early release must be an integer greater than 30 and less than 3600 seconds.');
        const clock = await chainStatus();
        const now = Math.floor(Date.parse(clock.sync_info.latest_block_time) / 1000);
        const windows = (['main', 'proof'] as const).map(purpose => ({ purpose,
          early: now + (purpose === 'main' ? earlySeconds : 900), later: now + 3600 }));
        // Validate both fixture windows before any funding or irreversible call.
        for (const { early, later } of windows) {
          if (!Number.isSafeInteger(early) || !Number.isSafeInteger(later) || early <= now + 30 || early >= later) throw new Error('Invalid setup window: early release needs more than 30 seconds of slack and must precede later release.');
        }
        await recoverSetup({ local: LOCAL, context: { chainId: c.chainId, rpcUrl: c.rpcUrl, realmPath: c.realmPath, sourcePath: c.sourcePath, accounts: c.accounts, network: NETWORK },
          windows, startedAt: now,
          acquireLease: writer.acquireSetupLease,
          publish: fixtures => writeRecoveryJson(resolve(LOCAL, 'fixtures.json'), fixtures),
          seconds: async () => Math.floor(Date.parse((await chainStatus()).sync_info.latest_block_time) / 1000),
          observe: async () => ({ realm: await realmState(), source: await sourceState() }),
          invoke: async (request, setupStep, beforeSigning) => {
            await assertWriteHealth();
            await writer.assertAvailable();
            await beforeSigning();
            const receipt = await writer.run({ ...request, setupStep }, () => call(request.actor, request.realm, request.method, request.args, request.send, request.operation), true);
            receipts.push(receipt);
            return receipt;
          },
        });
      } else {
        const fixtures = await metadata();
        if (!fixtures) throw new Error('Create funded source positions before this action.');
        if (command.kind === 'authorize') await submit(command.party, 'Authorize', [fixtures[command.fixture].batchId], '0', `authorize-${command.fixture}-${command.party}`);
        else if (command.kind === 'revoke') {
          const batch = (await realmState()).batches.find(item => item.id === fixtures[command.fixture].batchId);
          if (!batch) throw new Error('Batch missing from public realm.');
          if (batch.settled) throw new Error('Settled authorization cannot be revoked.');
          if (!batch.authorized.includes(c.accounts[command.party])) throw new Error('This participant has no unspent authorization to revoke.');
          await submit(command.party, 'Revoke', [batch.id], '0', 'revoke-' + command.fixture + '-' + command.party);
        }
        else if (command.kind === 'execute') {
          const batch = (await realmState()).batches.find(item => item.id === fixtures[command.fixture].batchId);
          if (!batch) throw new Error('Batch missing from public realm.');
          await submit('mara', 'Execute', [batch.id, batch.fee], (BigInt(batch.firstCompensation) + BigInt(batch.secondCompensation) + BigInt(batch.fee)).toString(), `execute-${command.fixture}`);
        } else if (command.kind === 'claim') await submit('mara', 'ClaimPrincipal', [`${fixtures.main.firstId},${fixtures.main.secondId}`], '0', 'claim');
        else if (command.kind === 'reward') await submit('alice', 'ClaimReward', [command.depositId], '0', 'reward');
        else if (command.kind === 'challenge') {
          const before = await readSnapshot();
          const batch = before.realm.batches.find(item => item.id === fixtures.proof.batchId);
          if (!batch || batch.settled || batch.authorized.length !== 3) throw new Error('Proof batch needs all three unspent authorizations.');
          const total = (BigInt(batch.firstCompensation) + BigInt(batch.secondCompensation) + BigInt(batch.fee)).toString();
          const refused = await guardedCall('mara', c.realmPath, 'Execute', [batch.id, (BigInt(batch.fee) + 1n).toString()], total, 'fee-refusal');
          receipts.push(refused);
          if (refused.ok) throw new Error('Invalid fee unexpectedly succeeded; stop and inspect chain.');
          const after = await readSnapshot();
          if (JSON.stringify(before.realm) !== JSON.stringify(after.realm)) throw new Error('Fee refusal changed application state; inspect chain.');
          if (JSON.stringify(before.source) !== JSON.stringify(after.source)) throw new Error('Fee refusal changed funded source state; inspect chain.');
          for (const [address, balance] of Object.entries(before.bankBalances)) {
            const expected = BigInt(balance) - (address === c.accounts.mara ? BigInt(refused.fee) : 0n);
            if (BigInt(after.bankBalances[address]) !== expected) throw new Error('Fee refusal changed application balances beyond chain cost.');
          }
          const control = await submit('mara', 'Execute', [batch.id, batch.fee], total, 'fee-valid-control');
          const proof: FeeProof = { batchId: batch.id, acceptedFee: batch.fee, refusedFee: (BigInt(batch.fee) + 1n).toString(),
            fundedTotal: total, refusalHash: refused.hash, controlHash: control.hash, stateUnchanged: true, balancesOnlyChainFee: true,
            before: proofState(before), afterRefusal: proofState(after), afterControl: proofState(await readSnapshot()) };
          await writeFile(resolve(LOCAL, 'fee-proof.json'), JSON.stringify(proof, null, 2));
        }
      }
      return { ok: true, snapshot: await readSnapshot(), receipts };
    } catch (error) {
      let snapshot: Snapshot | undefined;
      try { snapshot = await readSnapshot(); } catch {}
      let setupHold = true;
      try { setupHold = await setupLeasePresent(LOCAL); } catch {}
      const recovery = publicRecovery(writer.status()) ?? (setupHold ? { required: true as const, reason: 'An active or interrupted setup holds the adapter.' } : publicRecovery(snapshot?.writerHold));
      return { ok: false, snapshot, receipts, error: error instanceof Error ? error.message : 'Operation failed.', ...(recovery ? { recovery } : {}) };
    }
  }

  let pending = Promise.resolve();
  function executeAction(command: Action): Promise<ActionResult> {
    const next = pending.then(() => action(command));
    pending = next.then(() => undefined, () => undefined);
    return next;
  }

  return { readSnapshot, executeAction };
}

let production: Promise<ReturnType<typeof createApplication>> | undefined;
function defaultApplication() {
  return production ??= Promise.all([import('./chain.ts'), import('../scripts/native.mjs')]).then(([chain, native]) =>
    createApplication({ ...chain, local: native.LOCAL, network: native.NETWORK === 'onyx' ? 'onyx' : 'local' }));
}

export async function readSnapshot(): Promise<Snapshot> {
  return (await defaultApplication()).readSnapshot();
}

export async function executeAction(command: Action): Promise<ActionResult> {
  return (await defaultApplication()).executeAction(command);
}
