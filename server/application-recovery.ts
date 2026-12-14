import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { realmPackageAddress } from '../shared/realm-address.ts';
import { isCanonicalTransactionHash, isCanonicalTransactionHeight } from '../shared/model.ts';
import type { Batch, Fixture, RealmState, Receipt, RecoveryStatus, SourceState } from '../shared/model.ts';

async function syncDirectory(path: string) {
  const file = await open(path, 'r');
  try { await file.sync(); } finally { await file.close(); }
}

export async function readRecoveryJson(path: string): Promise<any | null> {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  try {
    if (!(await file.stat()).isFile()) throw new Error('Recovery record is not a regular file; inspect manually.');
    const value = JSON.parse(await file.readFile('utf8'));
    if (value === null) throw new Error('Null recovery record; inspect manually.');
    return value;
  } finally { await file.close(); }
}

export async function setupLeasePresent(local: string): Promise<boolean> {
  try { await lstat(join(local, 'application-recovery', 'setup-active.json')); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

class SetupLeaseConflict extends Error {
  constructor() { super('An active or interrupted setup holds the adapter; inspect its recovery checkpoint before any action.'); }
}

export async function writeRecoveryJson(path: string, value: unknown) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  const file = await open(temporary, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(value, null, 2)); await file.sync(); }
  finally { await file.close(); }
  // Keep failed temporary files for diagnosis; never delete unknown runtime files.
  await rename(temporary, path);
  await syncDirectory(dirname(path));
}

async function createRecoveryJson(path: string, value: unknown) {
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(value, null, 2)); await file.sync(); }
  finally { await file.close(); }
  await syncDirectory(dirname(path));
}

export function failureMetadata(error: unknown) {
  const value = error as Record<string, unknown> | null;
  return {
    reason: error instanceof Error ? error.message : 'Operation failed.',
    ...(typeof value?.nativeTerminationUnconfirmed === 'boolean' ? { nativeTerminationUnconfirmed: value.nativeTerminationUnconfirmed } : {}),
    ...(Number.isSafeInteger(value?.nativeChildPid) ? { nativeChildPid: value!.nativeChildPid as number } : {}),
    ...(typeof value?.transactionHash === 'string' ? { transactionHash: value.transactionHash } : {}),
    ...(typeof value?.transactionHeight === 'string' ? { transactionHeight: value.transactionHeight } : {}),
    ...(typeof value?.nativeOutput === 'string' ? { nativeOutput: value.nativeOutput } : {}),
    ...(typeof value?.nativeOutputTruncated === 'boolean' ? { nativeOutputTruncated: value.nativeOutputTruncated } : {}),
    ...(typeof value?.nativeIdentityOutput === 'string' ? { nativeIdentityOutput: value.nativeIdentityOutput } : {}),
  };
}

export function createWriterBarrier(local: string) {
  const directory = join(local, 'application-recovery');
  const marker = join(directory, 'writer.json');
  let memoryHold: RecoveryStatus | undefined;
  let activeWriter = false;
  async function checkDirectory() {
    try {
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Recovery directory is not an owned directory; inspect manually.');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  function unreadableRecoveryHold(): RecoveryStatus {
    return { required: true, reason: 'Recovery data could not be safely read; manual inspection is required.' };
  }
  async function persistedHold(): Promise<RecoveryStatus | undefined> {
    await checkDirectory();
    const active = await readRecoveryJson(marker);
    if (active === null) return undefined;
    const detail = typeof active?.id === 'string' && /^[a-f0-9-]{36}$/.test(active.id)
      ? await readRecoveryJson(join(directory, 'failure-' + active.id + '.json')) : null;
    return { required: true, reason: 'Unresolved writer/outcome; establish owned writer exit and transaction outcome before manual recovery.',
      ...(detail ? failureMetadata(Object.assign(new Error(detail.reason), detail)) : {}) };
  }
  async function assertAvailable() {
    if (memoryHold) throw new Error('Unresolved writer/outcome; manual inspection required. ' + memoryHold.reason);
    let persisted: RecoveryStatus | undefined;
    try { persisted = await persistedHold(); }
    catch {
      throw new Error('Recovery data could not be safely read; manual inspection is required.');
    }
    if (persisted) throw new Error('Unresolved writer/outcome; manual inspection required. ' + persisted.reason);
  }
  async function observe(): Promise<RecoveryStatus | undefined> {
    if (memoryHold) return memoryHold;
    if (activeWriter) return { required: true, reason: 'A writer is active; wait for its committed outcome.' };
    try { return await persistedHold(); }
    catch { return unreadableRecoveryHold(); }
  }
  async function acquireSetupLease(): Promise<() => Promise<void>> {
    await assertAvailable();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await checkDirectory();
    const id = randomUUID(), lease = join(directory, 'setup-active.json');
    let writerFile: Awaited<ReturnType<typeof open>> | undefined;
    let writerIdentity: { dev: bigint; ino: bigint } | undefined;
    let leaseFile: Awaited<ReturnType<typeof open>> | undefined;
    let leaseIdentity: { dev: bigint; ino: bigint } | undefined;
    let leaseTransferred = false;
    activeWriter = true;
    try {
      writerFile = await open(marker, 'wx', 0o600);
      writerIdentity = await writerFile.stat({ bigint: true });
      await writerFile.writeFile(JSON.stringify({ schemaVersion: 1, id, pid: process.pid, request: { operation: 'setup-lease' } }));
      await writerFile.sync();
      await syncDirectory(directory);
      await syncDirectory(local);
      leaseFile = await open(lease, 'wx', 0o600);
      leaseIdentity = await leaseFile.stat({ bigint: true });
      await leaseFile.writeFile(JSON.stringify({ schemaVersion: 1, id, pid: process.pid }));
      await leaseFile.sync();
      await syncDirectory(directory);
      const current = await lstat(marker, { bigint: true });
      if (current.dev !== writerIdentity.dev || current.ino !== writerIdentity.ino) throw new Error('Writer marker changed while acquiring setup lease; inspect manually.');
      await unlink(marker);
      await syncDirectory(directory);
      leaseTransferred = true;
      let released = false;
      return async () => {
        if (released) return;
        try {
          const currentLease = await lstat(lease, { bigint: true });
          if (currentLease.dev !== leaseIdentity!.dev || currentLease.ino !== leaseIdentity!.ino) throw new Error('Setup lease changed; manual inspection required.');
          await unlink(lease);
          await syncDirectory(directory);
          released = true;
        } catch {
          memoryHold ??= { required: true, reason: 'Setup lease could not be safely released; manual inspection is required.' };
          throw new Error('Setup lease could not be safely released; manual inspection is required.');
        } finally {
          try { await leaseFile!.close(); }
          catch {
            memoryHold ??= { required: true, reason: 'Setup lease could not be safely released; manual inspection is required.' };
            throw new Error('Setup lease could not be safely released; manual inspection is required.');
          }
        }
      };
    } catch (error) {
      if (writerFile && writerIdentity) {
        try {
          const current = await lstat(marker, { bigint: true });
          if (current.dev !== writerIdentity.dev || current.ino !== writerIdentity.ino) throw new Error('Writer marker changed while acquiring setup lease; inspect manually.');
          await unlink(marker);
          await syncDirectory(directory);
        } catch (cleanupError) {
          const detail = failureMetadata(new AggregateError([error, cleanupError], 'Could not clear the pre-signing writer marker after setup-lease acquisition failed.', { cause: error }));
          memoryHold = { required: true, ...detail };
          try { await writeRecoveryJson(join(directory, 'failure-' + id + '.json'), detail); }
          catch { /* The synced writer marker still holds all new writers. */ }
        }
      }
      throw error;
    } finally {
      activeWriter = false;
      await writerFile?.close();
      if (!leaseTransferred) await leaseFile?.close();
    }
  }
  async function run(request: unknown, invoke: () => Promise<Receipt>, allowSetupLease = false): Promise<Receipt> {
    await assertAvailable();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await checkDirectory();
    const id = randomUUID();
    let file: Awaited<ReturnType<typeof open>> | undefined;
    let identity: { dev: bigint; ino: bigint } | undefined;
    activeWriter = true;
    try {
      file = await open(marker, 'wx', 0o600);
      identity = await file.stat({ bigint: true });
      await file.writeFile(JSON.stringify({ schemaVersion: 1, id, pid: process.pid, request }));
      await file.sync();
      await syncDirectory(directory);
      await syncDirectory(local);
      if (!allowSetupLease && await setupLeasePresent(local)) throw new SetupLeaseConflict();
      const receipt = await invoke();
      await writeRecoveryJson(join(directory, 'settled-' + id + '.json'), { schemaVersion: 1, id, request, receipt });
      const current = await lstat(marker, { bigint: true });
      if (current.dev !== identity.dev || current.ino !== identity.ino) throw new Error('Writer marker changed; inspect manually.');
      await unlink(marker);
      await syncDirectory(directory);
      return receipt;
    } catch (error) {
      if (file) {
        if (error instanceof SetupLeaseConflict && identity) {
          try {
            const current = await lstat(marker, { bigint: true });
            if (current.dev !== identity.dev || current.ino !== identity.ino) throw new Error('Writer marker changed; inspect manually.');
            await unlink(marker); await syncDirectory(directory);
          } catch (cleanupError) {
            const detail = failureMetadata(new AggregateError([error, cleanupError], 'Could not clear a pre-signing writer marker blocked by setup recovery.', { cause: error }));
            memoryHold = { required: true, ...detail };
            try { await writeRecoveryJson(join(directory, 'failure-' + id + '.json'), detail); }
            catch { /* The synced pre-signing marker still holds all new writers. */ }
          }
        } else {
          const detail = failureMetadata(error);
          memoryHold = { required: true, ...detail };
          try { await writeRecoveryJson(join(directory, 'failure-' + id + '.json'), detail); }
          catch { /* The synced pre-signing marker still holds all new writers. */ }
        }
      }
      throw error;
    } finally { activeWriter = false; await file?.close(); }
  }
  return { assertAvailable, acquireSetupLease, run, observe, status: () => memoryHold };
}

type Context = { chainId: string; rpcUrl: string; realmPath: string; sourcePath: string; accounts: Record<string, string>; network: 'local' | 'onyx' };
type Observed = { realm: RealmState; source: SourceState };
type Window = { purpose: 'main' | 'proof'; early: number; later: number };
type Request = { actor: string; realm: string; method: string; args: string[]; send: string; operation: string };
type Step = { id: string; request: Request; receipt?: Receipt; after?: Observed; createdId?: string };
type Checkpoint = { schemaVersion: 1; context: Context; startedAt: number; windows: Window[]; initial: Observed; steps: Step[] };

function requireRecovery(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error('Setup recovery refused: ' + reason + ' Inspect application-recovery; do not resubmit uncertain calls.');
}
function equal(a: unknown, b: unknown) { return isDeepStrictEqual(a, b); }
function validateSourceAuthority(source: SourceState, context: Context): string {
  const depositor = realmPackageAddress(context.realmPath);
  realmPackageAddress(context.sourcePath);
  requireRecovery(source.sourcePath === context.sourcePath, 'source path differs from the configured source path.');
  requireRecovery(source.deposits.every(deposit => deposit.depositor === depositor), 'source depositor differs from the configured exchange package address.');
  return depositor;
}
function fixtureFrom(steps: Step[], offset: number): Fixture {
  return { laterId: steps[offset].createdId!, firstId: steps[offset + 1].createdId!, secondId: steps[offset + 2].createdId!, batchId: steps[offset + 3].createdId! };
}
function nextRequest(checkpoint: Checkpoint, index: number): Request {
  const c = checkpoint.context, unit = c.network === 'onyx' ? 1000n : 1000000n;
  const units = (value: bigint) => (value * unit).toString();
  if (index === 0) return { actor: 'operator', realm: c.sourcePath, method: 'FundRewards', args: [units(20n)], send: units(20n), operation: 'fund-source-rewards' };
  const windowIndex = index <= 4 ? 0 : 1, offset = windowIndex * 4 + 1;
  const window = checkpoint.windows[windowIndex], part = index - offset;
  if (part < 3) {
    const actor = ['mara', 'alice', 'bob'][part], amount = units([100n, 40n, 30n][part]);
    return { actor, realm: c.realmPath, method: 'Originate', args: [amount, String(part === 0 ? window.later : window.early)], send: amount, operation: 'originate-' + window.purpose };
  }
  const ids = checkpoint.steps.slice(offset, offset + 3).map(step => step.createdId);
  requireRecovery(ids.length === 3 && ids.every(id => typeof id === 'string' && id), 'proposed deposit identities are incomplete.');
  return { actor: 'mara', realm: c.realmPath, method: 'Propose', args: [...ids as string[], units(40n), units(25n), (unit * 9n / 10n).toString(), (unit * 6n / 10n).toString(), (unit / 10n).toString(), String(window.early - 1)], send: '0', operation: 'propose-' + window.purpose };
}
function validateReceipt(receipt: Receipt, request: Request, context: Context) {
  requireRecovery(receipt && isCanonicalTransactionHash(receipt.hash) && isCanonicalTransactionHeight(receipt.height)
    && typeof receipt.ok === 'boolean' && receipt.actor === context.accounts[request.actor] && receipt.operation === request.operation
    && equal(receipt.request, { realm: request.realm, method: request.method, args: request.args, send: request.send }), 'receipt identity/request differs from recorded intent.');
}
function observeStep(before: Observed, after: Observed, step: Step, context: Context): string | undefined {
  validateSourceAuthority(before.source, context);
  const depositor = validateSourceAuthority(after.source, context);
  const expected = structuredClone(before), { request } = step;
  let createdId: string | undefined;
  if (request.method === 'FundRewards') {
    expected.source.bankBalance = (BigInt(before.source.bankBalance) + BigInt(request.send)).toString();
    expected.source.rewardPool = (BigInt(before.source.rewardPool) + BigInt(request.send)).toString();
  } else if (request.method === 'Originate') {
    const added = after.realm.deposits.filter(item => !before.realm.deposits.some(old => old.id === item.id));
    const sources = after.source.deposits.filter(item => !before.source.deposits.some(old => old.id === item.id));
    requireRecovery(added.length === 1 && sources.length === 1, 'new origination identity is absent or ambiguous.');
    const deposit = added[0], source = sources[0], [principal, releaseAt] = request.args;
    const reward = (BigInt(principal) / 20n).toString(), beneficiary = context.accounts[request.actor];
    requireRecovery(typeof deposit.id === 'string' && deposit.id.length > 0 && source.id === deposit.id && deposit.sourceId === source.id, 'source/deposit identity differs.');
    expected.realm.deposits.push({ id: deposit.id, sourceId: source.id, beneficiary, principal, releaseAt, revision: '1', collected: false,
      reserve: '0', paid: '0', rewardCredit: '0', rewardPaid: '0', positions: [{ owner: beneficiary, amount: principal }] });
    expected.source.deposits.push({ id: source.id, depositor, principal, releaseAt, reward, collected: false });
    expected.source.bankBalance = (BigInt(before.source.bankBalance) + BigInt(principal)).toString();
    expected.source.rewardPool = (BigInt(before.source.rewardPool) - BigInt(reward)).toString();
    expected.source.liability = (BigInt(before.source.liability) + BigInt(principal) + BigInt(reward)).toString();
    createdId = deposit.id;
  } else {
    const added = after.realm.batches.filter(item => !before.realm.batches.some(old => old.id === item.id));
    requireRecovery(added.length === 1 && typeof added[0].id === 'string' && added[0].id.length > 0, 'new proposal identity is absent or ambiguous.');
    const [laterId, firstId, secondId, firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt] = request.args;
    const batch: Batch = { id: added[0].id, laterId, firstId, secondId, firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt,
      mara: context.accounts.mara, alice: context.accounts.alice, bob: context.accounts.bob, authorized: [], settled: false };
    expected.realm.batches.push(batch);
    createdId = batch.id;
  }
  requireRecovery(equal(expected, after), 'observed operation/actor/realm/amount/release or source state differs from the intended transition.');
  return createdId;
}

type SetupOptions = {
  local: string; context: Context; windows: Window[]; startedAt: number; seconds: () => Promise<number>;
  acquireLease: () => Promise<() => Promise<void>>;
  publish: (fixtures: { main: Fixture; proof: Fixture }) => Promise<void>;
  observe: () => Promise<Observed>;
  invoke: (request: Request, step: string, beforeSigning: () => Promise<void>) => Promise<Receipt>;
};

export async function recoverSetup(options: SetupOptions): Promise<{ main: Fixture; proof: Fixture }> {
  const releaseLease = await options.acquireLease();
  try {
    const fixtures = await runSetup(options);
    await options.publish(fixtures);
    return fixtures;
  } finally { await releaseLease(); }
}

async function runSetup(options: SetupOptions): Promise<{ main: Fixture; proof: Fixture }> {
  const { local, context, observe } = options;
  const directory = join(local, 'application-recovery'), path = join(directory, 'setup.json');
  const planPath = join(directory, 'setup-plan.json');
  const plan = await readRecoveryJson(planPath);
  let checkpoint: Checkpoint | null = await readRecoveryJson(path);
  if (checkpoint === null) {
    requireRecovery(plan === null, 'original plan exists without its checkpoint; manual inspection required.');
    const initial = await observe();
    validateSourceAuthority(initial.source, context);
    requireRecovery(initial.realm.deposits.length === 0 && initial.realm.batches.length === 0 && initial.source.deposits.length === 0
      && initial.source.rewardPool === '0' && initial.source.liability === '0' && initial.source.bankBalance === '0', 'funded state exists without an attributable setup checkpoint.');
    checkpoint = { schemaVersion: 1, context, startedAt: options.startedAt, windows: options.windows, initial, steps: [] };
    await createRecoveryJson(planPath, { schemaVersion: 1, context, startedAt: checkpoint.startedAt, windows: checkpoint.windows, initial });
    await writeRecoveryJson(path, checkpoint);
  }
  const receiptHashes = new Set<string>();
  const acceptReceipt = (receipt: Receipt, request: Request) => {
    validateReceipt(receipt, request, context);
    requireRecovery(!receiptHashes.has(receipt.hash), 'one transaction identity is attributed to multiple steps.');
    receiptHashes.add(receipt.hash);
  };
  const original = plan ?? await readRecoveryJson(planPath);
  requireRecovery(equal(original, { schemaVersion: checkpoint.schemaVersion, context: checkpoint.context, startedAt: checkpoint.startedAt, windows: checkpoint.windows, initial: checkpoint.initial }), 'checkpoint differs from immutable original plan.');
  requireRecovery(checkpoint.schemaVersion === 1 && equal(checkpoint.context, context), 'network, realm, RPC or configured actors differ from the original setup.');
  requireRecovery(Number.isSafeInteger(checkpoint.startedAt) && Array.isArray(checkpoint.windows) && checkpoint.windows.length === 2
    && checkpoint.windows.every((w, i) => w.purpose === (i ? 'proof' : 'main') && Number.isSafeInteger(w.early) && w.later === checkpoint!.startedAt + 3600
      && (i ? w.early === checkpoint!.startedAt + 900 : w.early > checkpoint!.startedAt + 30 && w.early < w.later))
    && Array.isArray(checkpoint.steps) && checkpoint.steps.length <= 9 && checkpoint.initial?.realm && checkpoint.initial?.source, 'checkpoint is malformed; original release windows cannot be established.');
  let previous = checkpoint.initial;
  validateSourceAuthority(previous.source, context);
  for (let index = 0; index < 9; index++) {
    const request = nextRequest(checkpoint, index);
    let step = checkpoint.steps[index];
    if (step) {
      requireRecovery(typeof step.id === 'string' && /^[a-f0-9-]{36}$/.test(step.id) && equal(step.request, request), 'step intent differs from original operation/actor/realm/args/send.');
      if (!step.receipt) {
        // A settled audit is written only after call() resolves, so it proves owned writer exit.
        const matches = [];
        for (const name of await readdir(directory)) {
          if (!/^settled-[a-f0-9-]{36}\.json$/.test(name)) continue;
          const audit = await readRecoveryJson(join(directory, name));
          if (audit?.request?.setupStep === step.id) matches.push(audit);
        }
        requireRecovery(matches.length === 1 && equal(matches[0].request, { ...request, setupStep: step.id }), 'attempted step has no unique settled writer/outcome proof; manual inspection required.');
        step.receipt = matches[0].receipt;
      }
      acceptReceipt(step.receipt!, request);
      requireRecovery(step.receipt!.ok, 'recorded step committed with failure; it will not be retried automatically.');
      if (step.after) {
        requireRecovery(observeStep(previous, step.after, step, context) === step.createdId, 'checkpoint identity does not match its observations.');
        previous = step.after;
        continue;
      }
      requireRecovery(checkpoint.steps.length === index + 1, 'a later step exists behind an unresolved identity.');
    } else {
      const current = await observe();
      validateSourceAuthority(current.source, context);
      requireRecovery(equal(current, previous), 'chain state differs from the last checkpoint; manual inspection required.');
      const seconds = await options.seconds();
      requireRecovery(Number.isSafeInteger(seconds) && checkpoint.windows.every(window => window.early - 1 > seconds), 'original release/consent window expired; no new funding or origination is allowed.');
      step = { id: randomUUID(), request };
      const intent = step;
      step.receipt = await options.invoke(request, step.id, async () => {
        checkpoint!.steps.push(intent);
        await writeRecoveryJson(path, checkpoint);
      });
      acceptReceipt(step.receipt, request);
      await writeRecoveryJson(path, checkpoint);
      requireRecovery(step.receipt.ok, 'recorded step committed with failure; it will not be retried automatically.');
    }
    const after = await observe();
    step.createdId = observeStep(previous, after, step, context);
    step.after = after;
    previous = after;
    await writeRecoveryJson(path, checkpoint);
  }
  const current = await observe();
  validateSourceAuthority(current.source, context);
  requireRecovery(equal(current, previous), 'completed setup state differs; metadata recovery needs manual inspection.');
  return { main: fixtureFrom(checkpoint.steps, 1), proof: fixtureFrom(checkpoint.steps, 5) };
}
