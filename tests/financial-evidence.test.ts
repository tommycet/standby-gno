import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import type { ActionResult, Fixture, Receipt, Snapshot, ProofState } from '../shared/model.ts';
import { validateRecordedStates } from '../shared/flow-consistency.ts';
import { buildObservedLedger, analyzeEconomics } from '../shared/economics.ts';
import { realmPackageAddress } from '../shared/realm-address.ts';

interface Flow {
  environment: string;
  main: Fixture;
  proof: Fixture;
  beforeExchange: Snapshot;
  exchanged: Snapshot;
  challenged: Snapshot;
  paid: Snapshot;
  rewarded: Snapshot;
  replay: ActionResult & { snapshot: Snapshot };
}
const root = resolve(import.meta.dirname, '..');
const fresh = process.env.STANDBY_FRESH_FLOW_EVIDENCE;
const archives = [
  ['local', resolve(root, 'research/final-qa/flow-evidence.json')],
  ['public', resolve(root, 'research/final-qa/flow-evidence-onyx.json')],
  ...(fresh === undefined ? [] : [['fresh-local', fresh]]),
].map(([name, path]) => {
  try {
    assert(path && statSync(path).isFile(), 'expected a regular JSON file');
    return { name, path, flow: JSON.parse(readFileSync(path, 'utf8')) as Flow };
  } catch (error) {
    throw new Error(`${name === 'fresh-local' ? 'STANDBY_FRESH_FLOW_EVIDENCE' : name + ' archive'}: ${String(error)}`, { cause: error });
  }
});

// The public seam is the existing read-only CLI. Negative files are labeled
// in their names and are never represented as new chain execution.
function runClone(flow: Flow) {
  const dir = mkdtempSync(join(tmpdir(), 'standby-evidence-negative-clone-'));
  try {
    const path = join(dir, 'NOT-CHAIN-PROOF.json');
    writeFileSync(path, JSON.stringify(flow));
    return spawnSync(process.execPath, ['scripts/verify-evidence.mjs', path], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
function reject(name: string, mutate: (flow: Flow) => void, diagnostic: RegExp) {
  for (const archive of archives) test(`${name} [${archive.name}]`, t => {
    const clone = structuredClone(archive.flow);
    mutate(clone);
    const child = runClone(clone);
    t.diagnostic(JSON.stringify({ negativeClone: true, case: name, archive: archive.name, childExit: child.status, stdout: child.stdout, stderr: child.stderr }));
    assert.ifError(child.error);
    assert.equal(child.status, 1, `negative clone accepted: ${name} [${archive.name}]`);
    assert.match(child.stderr, new RegExp(diagnostic.source, diagnostic.flags.includes('i') ? diagnostic.flags : diagnostic.flags + 'i'), 'the intended invariant must reject the clone');
  });
}
const snapshots = (flow: Flow) => [flow.beforeExchange, flow.exchanged, flow.challenged, flow.paid, flow.rewarded, flow.replay.snapshot];
function editFeeProofs(flow: Flow, edit: (proof: NonNullable<Snapshot['feeProof']>) => void) {
  for (const s of snapshots(flow)) if (s.feeProof) edit(s.feeProof);
}
function editReceipts(flow: Flow, hash: string, edit: (r: Receipt) => void) {
  for (const s of snapshots(flow)) for (const r of s.receipts) if (r.hash === hash) edit(r);
  for (const r of flow.replay.receipts) if (r.hash === hash) edit(r);
}

for (const archive of archives) test(`positive: authentic ${archive.name} archive remains accepted`, () => {
  const child = spawnSync(process.execPath, ['scripts/verify-evidence.mjs', '--self-test', archive.path!], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /evidence verification passed/);
  const economics = spawnSync(process.execPath, ['scripts/analyze-economics.mjs', archive.path!], { cwd: root, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(economics.error);
  assert.equal(economics.status, 0, economics.stderr);
  const original = structuredClone(archive.flow);
  assert(buildObservedLedger(archive.flow).checkpoints.every(c => c.reconciled));
  assert.equal(analyzeEconomics(archive.flow).ledger.coverage.allCostProfit, null);
  assert.deepEqual(archive.flow, original, 'both direct APIs remain read-only');
});

reject('source: collected disagreement at paid snapshot', e => {
  e.paid.source.deposits.find(d => d.id === e.main.firstId)!.collected = false;
}, /source collection agreement/);

reject('source: coordinated bank and liability decrement', e => {
  e.paid.source.bankBalance = String(BigInt(e.paid.source.bankBalance) - 1n);
  e.paid.source.liability = String(BigInt(e.paid.source.liability) - 1n);
}, /recomputed source liability/);

reject('source: missing wrapper across every checkpoint', e => {
  for (const s of snapshots(e)) {
    s.realm.deposits = s.realm.deposits.filter(d => d.id !== e.proof.secondId);
    if (s.feeProof) for (const state of [s.feeProof.before, s.feeProof.afterRefusal, s.feeProof.afterControl]) state.realm.deposits = state.realm.deposits.filter(d => d.id !== e.proof.secondId);
  }
}, /complete source bindings/);
reject('source: aliased wrapper source binding', e => {
  for (const s of snapshots(e)) s.realm.deposits.find(d => d.id === e.proof.laterId)!.sourceId = e.main.laterId;
}, /unique source bindings/);
reject('source: duplicate wrapper identity', e => {
  e.beforeExchange.realm.deposits.push(structuredClone(e.beforeExchange.realm.deposits[0]!));
}, /unique wrapper identities/);

reject('source: duplicate collected source identity', e => {
  e.paid.source.deposits.push(structuredClone(e.paid.source.deposits.find(d => d.id === e.main.firstId)!));
}, /unique source identities/);
reject('source: mismatched authored identity with unique bindings', e => {
  const a = e.beforeExchange.realm.deposits.find(d => d.id === e.main.laterId)!;
  const b = e.beforeExchange.realm.deposits.find(d => d.id === e.proof.laterId)!;
  [a.sourceId, b.sourceId] = [b.sourceId, a.sourceId];
}, /authored source identity/);
reject('source: paid source remains in wrapper-only proof state', e => {
  e.challenged.feeProof!.afterControl.source.deposits[0]!.collected = true;
}, /source collection agreement/);

reject('source: negative unused reward pool with adjusted bank', e => {
  const s = e.beforeExchange.source;
  s.bankBalance = String(BigInt(s.bankBalance) - BigInt(s.rewardPool) - 1n);
  s.rewardPool = '-1';
}, /source reward pool.*canonical unsigned integer/);
reject('source: noncanonical amount with conserved totals', e => {
  const s = e.beforeExchange;
  const d = s.realm.deposits.find(d => d.id === e.proof.laterId)!;
  d.principal = '0' + d.principal;
  s.source.deposits.find(a => a.id === d.sourceId)!.principal = d.principal;
}, /principal.*canonical unsigned integer/);
reject('source: principal above the authored amount bound', e => {
  const s = e.beforeExchange;
  const d = s.realm.deposits.find(d => d.id === e.proof.laterId)!;
  const difference = 1_000_000_000_000_001n - BigInt(d.principal);
  d.principal = '1000000000000001'; d.positions[0]!.amount = d.principal;
  s.source.deposits.find(a => a.id === d.sourceId)!.principal = d.principal;
  s.source.liability = String(BigInt(s.source.liability) + difference);
  s.source.bankBalance = String(BigInt(s.source.bankBalance) + difference);
}, /principal.*out of bounds/);
reject('source: negative position hidden by compensating positive position', e => {
  const d = e.beforeExchange.realm.deposits.find(d => d.id === e.proof.laterId)!;
  d.positions[0]!.amount = String(BigInt(d.principal) + 1n);
  d.positions.push({ owner: e.beforeExchange.accounts.alice, amount: '-1' });
}, /position amount.*canonical unsigned integer/);
reject('source: nonboolean collection flags', e => {
  const id = e.main.firstId;
  // JSON corruption deliberately bypasses the production types.
  Object.assign(e.paid.realm.deposits.find(d => d.id === id)!, { collected: 'true' });
  Object.assign(e.paid.source.deposits.find(d => d.id === id)!, { collected: 'true' });
}, /collected.*boolean/);
reject('source: wallet amount beyond signed int64', e => {
  e.beforeExchange.bankBalances[e.beforeExchange.accounts.operator] = '9223372036854775808';
}, /wallet balance.*out of bounds/);

reject('source: source and wrapper removed together before exchange', e => {
  const s = e.beforeExchange;
  const d = s.source.deposits.find(d => d.id === e.proof.secondId)!;
  const removed = BigInt(d.principal) + BigInt(d.reward);
  s.source.deposits = s.source.deposits.filter(d => d.id !== e.proof.secondId);
  s.realm.deposits = s.realm.deposits.filter(d => d.id !== e.proof.secondId);
  s.source.liability = String(BigInt(s.source.liability) - removed);
  s.source.bankBalance = String(BigInt(s.source.bankBalance) - removed);
}, /complete authored fixture bindings/);

reject('replay: missing action receipt', e => { e.replay.receipts = []; }, /single replay receipt|duplicate receipt.*list/);
reject('replay: multiple action receipts', e => { e.replay.receipts.push(structuredClone(e.replay.receipts[0]!)); }, /single replay receipt|duplicate receipt.*list/);

reject('replay: unrelated deposit failure', e => {
  editReceipts(e, e.replay.receipts[0]!.hash, r => { r.request.args = [e.main.secondId]; });
}, /replay request/);
reject('replay: successful receipt disguised by outer false', e => {
  editReceipts(e, e.replay.receipts[0]!.hash, r => { r.ok = true; });
}, /replay receipt must fail/);
for (const [label, edit] of [
  ['wrong method', (r: Receipt) => { r.request.method = 'ClaimPrincipal'; }],
  ['wrong actor', (r: Receipt) => { r.actor = 'someone-else'; }],
  ['wrong realm', (r: Receipt) => { r.request.realm = 'gno.land/r/unrelated'; }],
  ['extra argument', (r: Receipt) => { r.request.args.push('ignored'); }],
  ['attached send', (r: Receipt) => { r.request.send = '1'; }],
  ['wrong operation', (r: Receipt) => { r.operation = 'unrelated'; }],
  ['unrelated error', (r: Receipt) => { r.error = 'source not mature'; }],
  ['final transfer', (r: Receipt) => { r.transfers = [{ from: r.actor, to: 'somewhere', amount: '1', denom: 'ugnot' }]; }],
] as const) reject(`replay: ${label}`, e => { editReceipts(e, e.replay.receipts[0]!.hash, edit); }, /replay (request|actor|operation|refusal reason|final transfers)|failed receipt contains final transfers/);
reject('replay: outer error differs from failed receipt', e => { e.replay.error = 'unrelated'; }, /replay refusal reason/);

for (const [label, height] of [
  ['before reward', (h: bigint) => String(h - 1n)],
  ['at reward', (h: bigint) => String(h)],
  ['beyond containing snapshot', () => '999999999'],
  ['noncanonical height', () => '01'],
] as const) reject(`replay: ${label}`, e => {
  const h = BigInt(e.rewarded.receipts.find(r => r.operation === 'reward' && r.ok)!.height);
  editReceipts(e, e.replay.receipts[0]!.hash, r => { r.height = height(h); });
}, /replay later than reward|receipt height/);
reject('replay: earlier cumulative receipt beyond its snapshot', e => {
  const hash = e.beforeExchange.receipts[0]!.hash;
  editReceipts(e, hash, r => { r.height = '999999999'; });
}, /receipt height.*containing snapshot/);
reject('replay: successful reward request must identify the paid deposit', e => {
  const hash = e.rewarded.receipts.find(r => r.operation === 'reward' && r.ok)!.hash;
  editReceipts(e, hash, r => { r.request.args = [e.main.secondId]; });
}, /paid reward request/);

reject('replay: missing fee-only wallet movement', e => {
  e.replay.snapshot.bankBalances[e.rewarded.accounts.alice] = e.rewarded.bankBalances[e.rewarded.accounts.alice]!;
}, /replay fee-only wallet movement/);
reject('replay: other wallet changed during failed call', e => {
  const a = e.rewarded.accounts.bob;
  e.replay.snapshot.bankBalances[a] = String(BigInt(e.replay.snapshot.bankBalances[a]!) - 1n);
}, /replay fee-only wallet movement/);
reject('replay: terminal receipt is missing', e => { e.replay.snapshot.receipts.pop(); }, /terminal cumulative history|inconsistent duplicate receipt|receipt history is not cumulative|duplicate receipt.*list/);
reject('replay: terminal receipt disagrees with action receipt', e => {
  e.replay.snapshot.receipts.at(-1)!.fee = '100001';
}, /terminal cumulative history|inconsistent duplicate receipt|receipt history is not cumulative|duplicate receipt.*list/);
reject('replay: earlier history was dropped', e => { e.replay.snapshot.receipts.shift(); }, /terminal cumulative history|inconsistent duplicate receipt|receipt history is not cumulative|duplicate receipt.*list/);
reject('replay: earlier history was rewritten', e => { e.replay.snapshot.receipts[0]!.operation = 'changed'; }, /terminal cumulative history|inconsistent duplicate receipt|receipt history is not cumulative|duplicate receipt.*list/);
reject('replay: terminal history has duplicate replay', e => { e.replay.snapshot.receipts.push(structuredClone(e.replay.receipts[0]!)); }, /terminal cumulative history|inconsistent duplicate receipt|receipt history is not cumulative|duplicate receipt.*list/);
reject('replay: receipt fee is negative', e => { editReceipts(e, e.replay.receipts[0]!.hash, r => { r.fee = '-1'; }); }, /receipt fee.*canonical unsigned integer/);
reject('replay: network realm differs at terminal snapshot', e => { e.replay.snapshot.network.realmPath = 'gno.land/r/other'; }, /snapshot network identity/);
reject('replay: reused receipt hash in otherwise consistent terminal history', e => {
  const replayHash = e.replay.receipts[0]!.hash;
  editReceipts(e, replayHash, r => { r.hash = e.rewarded.receipts[0]!.hash; });
}, /replay receipt hash must be new|duplicate receipt.*list|inconsistent duplicate receipt/);

for (const which of ['refusalHash', 'controlHash'] as const) {
  for (const [label, edit] of [
    ['wrong method', (r: Receipt, _e: Flow) => { r.request.method = 'UnrelatedMethod'; }],
    ['wrong actor', (r: Receipt, e: Flow) => { r.actor = e.rewarded.accounts.bob; }],
    ['extra argument', (r: Receipt, _e: Flow) => { r.request.args.push('ignored'); }],
  ] as const) reject(`fee: ${which} ${label}`, e => {
    editReceipts(e, e.challenged.feeProof![which], r => { edit(r, e); });
  }, /fee proof request (actor|realm|arguments)/);
}
reject('fee: matching requests in an unrelated realm', e => {
  for (const key of ['refusalHash', 'controlHash'] as const) editReceipts(e, e.challenged.feeProof![key], r => { r.request.realm = 'gno.land/r/unrelated'; });
}, /fee proof request/);

for (const field of ['batchId', 'acceptedFee', 'refusedFee', 'fundedTotal'] as const) reject(`fee: incorrect ${field} metadata`, e => {
  editFeeProofs(e, proof => { proof[field] = field === 'batchId' ? e.main.batchId : String(BigInt(proof[field]) + 1n); });
}, /fee proof.*(batch|metadata)/);
reject('fee: two similar Execute requests reference the wrong batch', e => {
  for (const key of ['refusalHash', 'controlHash'] as const) editReceipts(e, e.challenged.feeProof![key], r => { r.request.args[0] = e.main.batchId; });
}, /fee proof request/);
reject('fee: arbitrary adjacent fees on the same batch', e => {
  for (const key of ['refusalHash', 'controlHash'] as const) editReceipts(e, e.challenged.feeProof![key], r => { r.request.args[1] = String(BigInt(r.request.args[1]!) + 17n); });
}, /fee proof request/);
reject('fee: identical attached amounts do not fund compensation plus accepted fee', e => {
  for (const key of ['refusalHash', 'controlHash'] as const) editReceipts(e, e.challenged.feeProof![key], r => { r.request.send = '1'; });
}, /fee proof request.*funding/);

reject('fee: duplicate authorizations masquerade as three participants', e => {
  editFeeProofs(e, proof => { for (const state of [proof.before, proof.afterRefusal]) state.realm.batches.find(b => b.id === e.proof.batchId)!.authorized.fill(e.rewarded.accounts.mara); });
}, /fee proof exact authorizations/);
reject('fee: missing recorded participant authorization', e => {
  const hash = e.challenged.receipts.find(r => r.operation === 'authorize-proof-alice')!.hash;
  editReceipts(e, hash, r => { r.request.method = 'UnrelatedMethod'; });
}, /fee proof recorded authorization/);
reject('fee: batch fee changed without changing recorded proposal', e => {
  editFeeProofs(e, proof => {
    for (const state of [proof.before, proof.afterRefusal, proof.afterControl]) state.realm.batches.find(b => b.id === e.proof.batchId)!.fee = String(BigInt(proof.acceptedFee) + 5n);
    proof.acceptedFee = String(BigInt(proof.acceptedFee) + 5n); proof.refusedFee = String(BigInt(proof.refusedFee) + 5n); proof.fundedTotal = String(BigInt(proof.fundedTotal) + 5n);
  });
  const proof = e.challenged.feeProof!;
  for (const key of ['refusalHash', 'controlHash'] as const) editReceipts(e, proof[key], r => { r.request.args[1] = String(BigInt(r.request.args[1]!) + 5n); r.request.send = proof.fundedTotal; });
}, /fee proof recorded proposal/);
reject('fee: proof fixture identity changed', e => { e.proof.firstId = e.main.firstId; }, /fee proof fixture/);
reject('fee: valid control does not consume authorizations', e => {
  editFeeProofs(e, proof => { proof.afterControl.realm.batches.find(b => b.id === e.proof.batchId)!.authorized = [...proof.before.realm.batches.find(b => b.id === e.proof.batchId)!.authorized]; });
}, /fee proof.*control settlement/);

reject('fee: unrelated refusal error', e => { editReceipts(e, e.challenged.feeProof!.refusalHash, r => { r.error = 'source not mature'; }); }, /fee proof refusal\/control operation or reason/);
reject('fee: falsey receipt status is not an explicit refusal', e => { editReceipts(e, e.challenged.feeProof!.refusalHash, r => { Object.assign(r, { ok: null }); }); }, /receipt.*success status.*boolean/);
reject('fee: control receipt operation is unrelated', e => { editReceipts(e, e.challenged.feeProof!.controlHash, r => { r.operation = 'unrelated'; }); }, /fee proof refusal\/control operation or reason/);
reject('fee: refusal receipt operation is unrelated', e => { editReceipts(e, e.challenged.feeProof!.refusalHash, r => { r.operation = 'unrelated'; }); }, /fee proof refusal\/control operation or reason/);
reject('fee: authorization observed only after refusal', e => {
  const hash = e.challenged.receipts.find(r => r.operation === 'authorize-proof-alice')!.hash;
  const refusal = e.challenged.receipts.find(r => r.hash === e.challenged.feeProof!.refusalHash)!;
  editReceipts(e, hash, r => { r.height = String(BigInt(refusal.height) + 1n); });
}, /fee proof authorization chronology/);
reject('fee: valid control predates refused call', e => {
  const refusal = e.challenged.receipts.find(r => r.hash === e.challenged.feeProof!.refusalHash)!;
  editReceipts(e, e.challenged.feeProof!.controlHash, r => { r.height = String(BigInt(refusal.height) - 1n); });
}, /fee proof control chronology/);

// These existing refusal invariants already rejected corruption before this
// correction; they are regression coverage, not new RED/GREEN claims.
reject('fee: refusal changed principal rights', e => { editFeeProofs(e, p => { p.afterRefusal.realm.deposits[0]!.revision = '999'; }); }, /fee proof refusal changed rights\/source/);
reject('fee: refusal changed source', e => {
  editFeeProofs(e, p => {
    const s = p.afterRefusal.source;
    s.rewardPool = String(BigInt(s.rewardPool) + 1n); s.bankBalance = String(BigInt(s.bankBalance) + 1n);
  });
}, /fee proof refusal changed rights\/source/);
reject('fee: refusal consumed grants', e => { editFeeProofs(e, p => { p.afterRefusal.realm.batches.find(b => b.id === e.proof.batchId)!.authorized = []; }); }, /fee proof refusal changed rights\/source/);
reject('fee: refusal changed another wallet', e => {
  editFeeProofs(e, p => { const a = e.rewarded.accounts.bob;
    p.afterRefusal.bankBalances[a] = String(BigInt(p.afterRefusal.bankBalances[a]!) - 1n);
  });
}, /fee proof refusal wallet/);

// Offline archive consistency regressions exercise both CLIs and both direct APIs.
function b3Visit(value: any, edit: (value: any) => void) {
  if (!value || typeof value !== 'object') return;
  edit(value);
  for (const child of Object.values(value)) b3Visit(child, edit);
}
function b3Reject(family: number, name: string, mutate: (flow: any) => void, diagnostic: RegExp) {
  for (const archive of archives) test(`b3/F${family}: ${name} [${archive.name}]`, t => {
    const clone = structuredClone(archive.flow);
    mutate(clone);
    const dir = mkdtempSync(join(tmpdir(), 'standby-b3-negative-'));
    const results: { seam: string; rejected: boolean; message: string }[] = [];
    try {
      const path = join(dir, 'NOT-CHAIN-PROOF.json');
      writeFileSync(path, JSON.stringify(clone));
      for (const cli of ['verify-evidence', 'analyze-economics']) {
        const child = spawnSync(process.execPath, [`scripts/${cli}.mjs`, path], { cwd: root, encoding: 'utf8', timeout: 10_000 });
        assert.ifError(child.error);
        results.push({ seam: cli, rejected: child.status === 1, message: child.stderr });
      }
      for (const api of [buildObservedLedger, analyzeEconomics]) {
        try { api(clone); results.push({ seam: api.name, rejected: false, message: 'accepted' }); }
        catch (error) { results.push({ seam: api.name, rejected: true, message: String(error) }); }
      }
      t.diagnostic(JSON.stringify(results));
      for (const result of results) {
        assert(result.rejected, `${result.seam} accepted ${name}`);
        assert.match(result.message, diagnostic, `${result.seam}: intended invariant`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

b3Reject(1, 'original beneficiary cannot drift after payment', e => {
  for (const s of [e.rewarded, e.replay.snapshot]) s.realm.deposits.find((d: any) => d.id === e.main.secondId).beneficiary = s.accounts.mara;
}, /immutable wrapper descriptor.*beneficiary/i);
b3Reject(1, 'coordinated wrapper and source future date drift', e => {
  for (const s of snapshots(e).slice(1)) b3Visit(s, v => {
    if (v.realm?.deposits && v.source?.deposits) for (const ds of [v.realm.deposits, v.source.deposits]) {
      const d = ds.find((d: any) => d.id === e.main.laterId); d.releaseAt = String(BigInt(d.releaseAt) + 3600n);
    }
  });
}, /immutable (wrapper|source) descriptor.*releaseAt/i);
b3Reject(1, 'source reward cannot be rewritten with coordinated backing', e => {
  for (const s of snapshots(e).slice(1)) b3Visit(s, v => {
    if (v.source?.deposits) {
      const d = v.source.deposits.find((d: any) => d.id === e.proof.secondId);
      d.reward = String(BigInt(d.reward) + 1n);
      for (const k of ['liability', 'bankBalance']) v.source[k] = String(BigInt(v.source[k]) + 1n);
    }
  });
}, /immutable source descriptor.*reward/i);

for (const which of ['before', 'afterRefusal', 'afterControl']) {
  b3Reject(2, `embedded ${which} cannot redefine package authority`, e => {
    const s = e.challenged.feeProof[which];
    const realmPath = 'gno.land/r/alternate';
    s.network = { ...e.challenged.network, realmPath };
    for (const d of s.source.deposits) d.depositor = realmPackageAddress(realmPath);
  }, /nested.*identity|snapshot network identity/i);
}
b3Reject(2, 'embedded wrapper coverage is complete', e => {
  e.challenged.feeProof.before.realm.deposits.pop();
}, /source.*binding|authored fixture/i);
b3Reject(2, 'embedded source liability is recomputed', e => {
  e.challenged.feeProof.afterControl.source.liability = String(BigInt(e.challenged.feeProof.afterControl.source.liability) + 1n);
}, /source liability/i);
b3Reject(2, 'embedded positions conserve principal', e => {
  e.challenged.feeProof.afterControl.realm.deposits[0].positions[0].amount = '1';
}, /principal conservation/i);
b3Reject(2, 'embedded accounts cannot redefine authority', e => {
  e.challenged.feeProof.before.accounts = { ...e.challenged.accounts, alice: e.challenged.accounts.bob };
}, /nested.*identity/i);

b3Reject(3, 'same hash cannot rewrite an earlier receipt', e => {
  e.beforeExchange.receipts[0].request.method = 'UnrelatedMethod';
}, /inconsistent duplicate receipt/i);
b3Reject(3, 'intermediate history cannot drop an old receipt', e => { e.exchanged.receipts.shift(); }, /receipt history is not cumulative/i);
b3Reject(3, 'a receipt list cannot contain a repeated hash', e => {
  e.exchanged.receipts.push(structuredClone(e.exchanged.receipts[0]));
}, /duplicate receipt.*list/i);
b3Reject(3, 'checkpoint height cannot move backwards', e => {
  e.beforeExchange.network.height = String(BigInt(e.exchanged.network.height) + 1n);
}, /snapshot height moved backwards/i);
b3Reject(3, 'new receipts cannot predate the prior checkpoint', e => {
  const hash = e.exchanged.receipts.find((r: any) => r.operation === 'execute-main').hash;
  editReceipts(e, hash, r => { r.height = String(BigInt(e.beforeExchange.network.height) - 1n); });
}, /new receipt height.*previous snapshot/i);
for (const [name, edit, error] of [
  ['string status', (r: any) => { r.ok = 'false'; }, /success status|must be boolean/i],
  ['null fee', (r: any) => { r.fee = null; }, /receipt fee.*canonical/i],
  ['leading zero send', (r: any) => { r.request.send = '00'; }, /send|attached payment/i],
  ['negative transfer', (r: any) => { r.transfers[0].amount = '-1'; }, /transfer amount|native transfer/i],
] as const) b3Reject(3, `all receipt copies validate ${name}`, e => {
  const hash = e.beforeExchange.receipts.find((r: any) => r.transfers.length).hash;
  editReceipts(e, hash, edit);
}, error);
b3Reject(3, 'malformed receipt copy cannot be silently dropped', e => {
  e.challenged.feeProof.before.receipts = [null];
}, /invalid receipt/i);

b3Reject(4, 'nativeP2 unchanged precontrol owners in every copy', e => {
  for (const s of snapshots(e)) if (s.feeProof) s.feeProof.afterControl.realm.deposits = structuredClone(s.feeProof.before.realm.deposits);
}, /fee proof.*(challenged checkpoint|position.*transition)/i);
b3Reject(4, 'detached control wallet set to one', e => {
  for (const s of snapshots(e)) if (s.feeProof) s.feeProof.afterControl.bankBalances[e.rewarded.accounts.mara] = '1';
}, /fee proof.*(challenged checkpoint|wallet)/i);
b3Reject(4, 'missing exact control compensation transfers', e => {
  editReceipts(e, e.challenged.feeProof.controlHash, r => { r.transfers = []; });
}, /fee proof.*control transfers/i);
b3Reject(4, 'later proof copy must agree semantically', e => {
  const p = e.rewarded.feeProof; p.afterControl.bankBalances[e.rewarded.accounts.mara] = String(BigInt(p.afterControl.bankBalances[e.rewarded.accounts.mara]) + 1n);
}, /fee proof.*repeat/i);
b3Reject(4, 'coherently detached checkpoint still needs derived exchange', e => {
  const ds = structuredClone(e.challenged.feeProof.before.realm.deposits);
  for (const s of snapshots(e).slice(2)) {
    for (const d of s.realm.deposits) if ([e.proof.laterId, e.proof.firstId, e.proof.secondId].includes(d.id)) Object.assign(d, structuredClone(ds.find((a: any) => a.id === d.id)));
    if (s.feeProof) s.feeProof.afterControl.realm.deposits = structuredClone(ds);
  }
}, /fee proof.*position.*transition/i);
b3Reject(4, 'coherent extra revision cannot stand in for lawful transition', e => {
  for (const s of snapshots(e).slice(2)) {
    s.realm.deposits.find((d: any) => d.id === e.proof.laterId)!.revision = '3';
    if (s.feeProof) s.feeProof.afterControl.realm.deposits.find((d: any) => d.id === e.proof.laterId)!.revision = '3';
  }
}, /fee proof.*position.*transition/i);
b3Reject(4, 'coherently offset proof wallets need actual preceding checkpoint', e => {
  const a = e.challenged.accounts.mara;
  for (const s of snapshots(e).slice(2)) {
    s.bankBalances[a] = String(BigInt(s.bankBalances[a]) + 1n);
    if (s.feeProof) for (const state of [s.feeProof.before, s.feeProof.afterRefusal, s.feeProof.afterControl]) state.bankBalances[a] = String(BigInt(state.bankBalances[a]) + 1n);
  }
}, /fee proof.*before.*wallet/i);

for (const [name, edit, diagnostic] of [
  ['principal unrelated method', (r: any) => { r.request.method = 'UnrelatedMethod'; }, /principal.*request/i],
  ['principal wrong actor', (r: any, e: Flow) => { r.actor = e.paid.accounts.alice; }, /principal.*actor/i],
  ['principal wrong realm', (r: any) => { r.request.realm = 'gno.land/r/unrelated'; }, /principal.*request/i],
  ['principal extra argument', (r: any) => { r.request.args.push('ignored'); }, /principal.*request/i],
  ['principal split arguments instead of producer CSV', (r: any, e: Flow) => { r.request.args = [e.main.firstId, e.main.secondId]; }, /principal.*request/i],
  ['principal nonzero attached send', (r: any) => { r.request.send = '1'; }, /principal.*request/i],
  ['principal string false success', (r: any) => { r.ok = 'false'; }, /receipt.*success.*boolean/i],
  ['principal leading-zero fee', (r: any) => { r.fee = '0' + r.fee; }, /receipt fee.*canonical/i],
  ['unrelated setup null fee', (r: any) => { r.fee = null; }, /receipt fee.*canonical/i],
] as const) b3Reject(5, name, e => {
  const hash = name === 'unrelated setup null fee' ? e.beforeExchange.receipts[0]!.hash : e.paid.receipts.find((r: Receipt) => r.operation === 'claim' && r.ok)!.hash;
  b3Visit(e, r => { if (r.hash === hash) edit(r, e); });
}, diagnostic);

b3Reject(1, 'a collected source cannot reverse to an earlier uncollected state', e => {
  const s = e.replay.snapshot, id = e.main.firstId;
  Object.assign(s.realm.deposits.find((d: any) => d.id === id), structuredClone(e.exchanged.realm.deposits.find((d: any) => d.id === id)));
  const source = s.source.deposits.find((d: any) => d.id === id);
  source.collected = false;
  for (const key of ['liability', 'bankBalance']) s.source[key] = String(BigInt(s.source[key]) + BigInt(source.principal) + BigInt(source.reward));
}, /illegal collection reversal/i);

function reorderEvidence(value: any, key = ''): any {
  if (Array.isArray(value)) {
    const result = value.map(v => reorderEvidence(v));
    return ['deposits', 'batches', 'positions', 'authorized', 'transfers', 'receipts'].includes(key) ? result.reverse() : result;
  }
  return value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).reverse().map(k => [k, reorderEvidence(value[k], k)])) : value;
}
for (const archive of archives) for (const mode of ['reordered sets and object keys', 'same-block control and grants', 'identical nested authority']) {
  test(`positive: ${mode} [${archive.name}]`, () => {
    let e = structuredClone(archive.flow);
    if (mode === 'reordered sets and object keys') e = reorderEvidence(e);
    if (mode === 'same-block control and grants') {
      const previous = new Set(e.exchanged.receipts.map(r => r.hash));
      const hashes = new Set(e.challenged.receipts.filter(r => !previous.has(r.hash)).map(r => r.hash));
      b3Visit(e, r => { if (hashes.has(r.hash)) r.height = e.exchanged.network.height; });
    }
    if (mode === 'identical nested authority') for (const s of snapshots(e)) if (s.feeProof) {
      for (const state of [s.feeProof.before, s.feeProof.afterRefusal, s.feeProof.afterControl]) Object.assign(state, { network: structuredClone(e.challenged.network), accounts: structuredClone(e.challenged.accounts) });
    }
    const child = runClone(e);
    assert.ifError(child.error); assert.equal(child.status, 0, child.stderr);
    const dir = mkdtempSync(join(tmpdir(), 'standby-b3-positive-'));
    try {
      const path = join(dir, 'OFFLINE-CONTROL.json'); writeFileSync(path, JSON.stringify(e));
      const analysis = spawnSync(process.execPath, ['scripts/analyze-economics.mjs', path], { cwd: root, encoding: 'utf8', timeout: 60_000 });
      assert.ifError(analysis.error); assert.equal(analysis.status, 0, analysis.stderr);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    assert(buildObservedLedger(e).checkpoints.every(c => c.reconciled));
    assert.equal(analyzeEconomics(e).ledger.coverage.allCostProfit, null);
  });
}

for (const archive of archives) {
  test(`b5/state-reward-every-deposit-and-container [${archive.name}]`, t => {
    let checked = 0;
    for (const [index, snapshot] of snapshots(archive.flow).entries()) {
      const targets: { label: string; state: ProofState }[] = [{ label: 'checkpoint-' + index, state: snapshot }];
      if (snapshot.feeProof) for (const key of ['before', 'afterRefusal', 'afterControl'] as const) {
        targets.push({ label: 'checkpoint-' + index + '/feeProof/' + key, state: snapshot.feeProof[key] });
      }
      for (const { label, state } of targets) for (const original of state.source.deposits) {
        const clone = structuredClone(state);
        const d = clone.source.deposits.find(d => d.id === original.id)!;
        d.reward = String(BigInt(d.reward) + 1n);
        if (d.collected) {
          const wrapper = clone.realm.deposits.find(w => w.sourceId === d.id)!;
          wrapper.rewardCredit = String(BigInt(wrapper.rewardCredit) + 1n);
          clone.realm.bankBalance = String(BigInt(clone.realm.bankBalance) + 1n);
        } else {
          clone.source.liability = String(BigInt(clone.source.liability) + 1n);
          clone.source.rewardPool = String(BigInt(clone.source.rewardPool) - 1n);
        }
        assert.throws(() => validateRecordedStates(clone, snapshot), /source reward.*principal.*20/i,
          `NOT-CHAIN-PROOF ${label}/${d.id} collected=${d.collected}`);
        checked++;
      }
    }
    t.diagnostic(JSON.stringify({ synthetic: true, archive: archive.name, stateDepositChecks: checked }));
  });
  test(`b5/positive/state-reward-integer-division [${archive.name}]`, () => {
    for (const principal of [19n, 20n, 21n, 39n, 40n, 41n]) {
      const state = structuredClone(archive.flow.beforeExchange);
      const d = state.source.deposits.find(d => d.id === archive.flow.main.laterId)!;
      const wrapper = state.realm.deposits.find(w => w.sourceId === d.id)!;
      const old = BigInt(d.principal) + BigInt(d.reward);
      d.principal = wrapper.principal = String(principal);
      d.reward = String(principal / 20n);
      assert.equal(wrapper.positions.length, 1);
      wrapper.positions[0]!.amount = String(principal);
      const change = principal + principal / 20n - old;
      state.source.liability = String(BigInt(state.source.liability) + change);
      state.source.rewardPool = String(BigInt(state.source.rewardPool) - change);
      assert.doesNotThrow(() => validateRecordedStates(state));
    }
  });
}
