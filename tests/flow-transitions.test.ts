import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { analyzeEconomics, buildObservedLedger } from '../shared/economics.ts';
import { realmPackageAddress } from '../shared/realm-address.ts';

const root = resolve(import.meta.dirname, '..');
const fresh = process.env.STANDBY_FRESH_FLOW_EVIDENCE;
const inputs = [
  ['original-local', resolve(root, 'research/final-qa/flow-evidence.json')],
  ['public-onyx', resolve(root, 'research/final-qa/flow-evidence-onyx.json')],
  ...(fresh === undefined ? [] : [['fresh-local', fresh]]),
].map(([name, path]) => {
  assert(path && statSync(path).isFile(), name + ': explicit regular input required');
  const bytes = readFileSync(path);
  return { name, path, sha256: createHash('sha256').update(bytes).digest('hex'), flow: JSON.parse(bytes.toString()) };
});
assert.equal(new Set(inputs.map(i => i.sha256)).size, inputs.length, 'each input must have a distinct identity');

function walk(value: any, edit: (value: any) => void) {
  if (!value || typeof value !== 'object') return;
  edit(value);
  for (const v of Object.values(value)) walk(v, edit);
}
function receipts(flow: any, operation: string, edit: (r: any) => void) {
  walk(flow, r => { if (r.operation === operation && r.hash && r.request) edit(r); });
}
function states(flow: any, edit: (s: any) => void) {
  walk(flow, s => { if (s.realm && s.source && s.bankBalances) edit(s); });
}
function seams(flow: any) {
  const results: { seam: string; accepted: boolean; exit: number | null; diagnostic: string }[] = [];
  for (const script of ['verify-evidence', 'analyze-economics']) {
    // spawnSync's input is a socket. dd supplies a real POSIX pipe for /dev/stdin.
    const child = spawnSync('/bin/sh', ['-c', 'dd status=none | "$1" "$2" /dev/stdin',
      'offline-transition', process.execPath, 'scripts/' + script + '.mjs'], {
      cwd: root, input: JSON.stringify(flow), encoding: 'utf8', timeout: 20_000, maxBuffer: 4_000_000,
    });
    assert.ifError(child.error);
    assert(child.status === 0 || child.status === 1, child.stderr);
    assert.doesNotMatch(child.stderr, /ENXIO|ENOENT|ERR_MODULE_NOT_FOUND|SyntaxError/, 'infrastructure failure is not behavioral rejection');
    results.push({ seam: script, accepted: child.status === 0, exit: child.status, diagnostic: child.stderr.slice(0, 1800) });
  }
  for (const api of [buildObservedLedger, analyzeEconomics]) {
    try { api(flow); results.push({ seam: api.name, accepted: true, exit: null, diagnostic: '' }); }
    catch (error) { results.push({ seam: api.name, accepted: false, exit: null, diagnostic: String(error) }); }
  }
  return results;
}
function check(name: string, edit: (flow: any) => void, rejection?: RegExp, prefix = 'b4') {
  for (const input of inputs) test(prefix + '/' + name + ' [' + input.name + ']', t => {
    const flow = structuredClone(input.flow);
    edit(flow);
    const before = JSON.stringify(flow);
    const results = seams(flow);
    t.diagnostic(JSON.stringify({ input: input.path, inputSha256: input.sha256, name, results }));
    assert.equal(JSON.stringify(flow), before, 'validators must not mutate input');
    for (const result of results) {
      assert.equal(result.accepted, !rejection, result.seam + (rejection ? ' accepted invalid ' : ' rejected positive ') + name);
      if (rejection) assert.match(result.diagnostic, rejection, result.seam + ': intended behavioral rejection');
    }
    assert.equal(createHash('sha256').update(readFileSync(input.path)).digest('hex'), input.sha256, 'archive bytes preserved');
  });
}
function reorder(value: any, key = ''): any {
  if (Array.isArray(value)) {
    const values = value.map(v => reorder(v));
    return ['deposits', 'batches', 'positions', 'authorized', 'transfers', 'receipts'].includes(key) ? values.reverse() : values;
  }
  return value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).reverse().map(k => [k, reorder(value[k], k)])) : value;
}
check('positive/authentic', () => {});
for (const input of inputs) test('b4/positive/reordered [' + input.name + ']', t => {
  const results = seams(reorder(input.flow));
  t.diagnostic(JSON.stringify({ input: input.path, inputSha256: input.sha256, results }));
  assert(results.every(r => r.accepted), JSON.stringify(results));
});
check('main/main-input-owner', f => {
  f.beforeExchange.realm.deposits.find((d: any) => d.id === f.main.laterId).positions[0].owner = f.beforeExchange.accounts.alice;
}, /main.*(owner|position|precondition)/i);
check('main/main-execute-method', f => { receipts(f, 'execute-main', r => { r.request.method = 'UnrelatedMethod'; }); }, /main.*request/i);
check('main/main-authorize-method', f => { receipts(f, 'authorize-main-alice', r => { r.request.method = 'UnrelatedMethod'; }); }, /main.*authorization/i);
check('main/main-wrong-output-allocation', f => {
  states(f, s => {
    if (s === f.beforeExchange) return;
    const d = s.realm.deposits.find((d: any) => d.id === f.main.laterId);
    const a = d.positions.find((p: any) => p.owner === f.beforeExchange.accounts.alice);
    const b = d.positions.find((p: any) => p.owner === f.beforeExchange.accounts.bob);
    if (a && b) { const n = BigInt(d.principal) / 20n; a.amount = String(BigInt(a.amount) - n); b.amount = String(BigInt(b.amount) + n); }
  });
}, /main.*transition/i);
check('main/main-grant-precedes-proposal', f => {
  const p = f.beforeExchange.receipts.find((r: any) => r.operation === 'propose-main');
  receipts(f, 'authorize-main-alice', r => { r.height = String(BigInt(p.height) - 1n); });
}, /main.*chronology/i);
check('main/native-wrong-main-Execute-fee', f => {
  receipts(f, 'execute-main', r => { r.request.args[1] = String(BigInt(r.request.args[1]) + 1n); });
}, /main.*request/i);
for (const name of ['main', 'proof'] as const) {
  check('identity/' + name + '-origination-wrong-release', f => {
    receipts(f, 'originate-' + name, r => { r.request.args[1] = String(BigInt(r.request.args[1]) + 1n); });
  }, /source identity origination request/i);
  check('identity/' + name + '-origination-stale-after-descriptor-change', f => {
    const id = f[name].firstId;
    const releaseAt = String(BigInt(f.beforeExchange.realm.deposits.find((d: any) => d.id === id).releaseAt) + 1n);
    states(f, s => {
      const wrapper = s.realm.deposits.find((d: any) => d.id === id);
      const source = s.source.deposits.find((d: any) => d.id === id);
      assert(wrapper && source, name + ': release descriptor required in every recorded financial state');
      wrapper.releaseAt = releaseAt;
      source.releaseAt = releaseAt;
    });
  }, /source identity origination request/i);
}

check('collection/missing-collection-edges', f => {
  const source = realmPackageAddress(f.paid.network.sourcePath);
  receipts(f, 'claim', r => { if (r.ok) r.transfers = r.transfers.filter((t: any) => t.from !== source); });
}, /principal.*(transfer|bank)/i);
check('collection/wrong-principal-custodian', f => {
  receipts(f, 'claim', r => { for (const t of r.transfers) if (t.to === f.paid.accounts.mara) t.from = 'unrelated-custodian'; });
}, /principal.*(transfer|bank)/i);
check('collection/residual-owner-drift', f => {
  for (const s of [f.paid, f.rewarded, f.replay.snapshot]) {
    for (const p of s.realm.deposits.find((d: any) => d.id === f.main.secondId).positions) {
      if (p.owner === f.beforeExchange.accounts.bob) p.owner = f.beforeExchange.accounts.mara;
    }
  }
}, /principal.*transition/i);
check('identity/invalid-source-identity', f => {
  walk(f, x => { if (Object.hasOwn(x, 'sourcePath')) x.sourcePath = 'not-a-realm'; });
}, /source identity|unsupported realm path/i);
check('identity/unrelated-source-identity', f => {
  walk(f, x => { if (Object.hasOwn(x, 'sourcePath')) x.sourcePath = 'gno.land/r/unrelated_source'; });
}, /source identity|principal.*transfer/i);

check('identity/detached-source-pair', f => {
  const original = f.beforeExchange.network.sourcePath, other = 'gno.land/r/detached_source';
  const packageAddresses = new Map([[realmPackageAddress(original), realmPackageAddress(other)]]);
  walk(f, x => {
    if (x.network?.sourcePath === original) x.network.sourcePath = other;
    if (x.source && x.source.sourcePath === original) x.source.sourcePath = other;
    for (const [key, value] of Object.entries(x)) if (typeof value === 'string' && packageAddresses.has(value)) x[key] = packageAddresses.get(value);
    if (x.request?.realm === original) x.request.realm = other;
  });
}, /source identity.*pair/i);
for (const namespace of ['batch4_port', 'alternate_namespace']) check('positive/namespace-' + namespace, f => {
  const oldRealm = f.beforeExchange.network.realmPath, oldSource = f.beforeExchange.network.sourcePath;
  const realm = 'gno.land/r/' + namespace + '/standby', source = realm + '_source';
  const paths = new Map([[oldRealm, realm], [oldSource, source]]);
  const packageAddresses = new Map([[realmPackageAddress(oldRealm), realmPackageAddress(realm)],
    [realmPackageAddress(oldSource), realmPackageAddress(source)]]);
  walk(f, x => {
    if (x.network) {
      if (x.network.realmPath === oldRealm) x.network.realmPath = realm;
      if (x.network.sourcePath === oldSource) x.network.sourcePath = source;
    }
    if (x.source && x.source.sourcePath === oldSource) x.source.sourcePath = source;
    if (x.request && paths.has(x.request.realm)) x.request.realm = paths.get(x.request.realm);
    for (const [key, value] of Object.entries(x)) if (typeof value === 'string' && packageAddresses.has(value)) x[key] = packageAddresses.get(value);
  });
  assert.equal(f.beforeExchange.network.realmPath, realm);
  assert.equal(f.beforeExchange.network.sourcePath, realm + '_source');
  assert.equal(f.beforeExchange.network.sourcePath, source);
});
check('positive/same-block-main-causality', f => {
  for (const operation of ['propose-main', 'authorize-main-mara', 'authorize-main-alice', 'authorize-main-bob', 'execute-main']) {
    receipts(f, operation, r => { r.height = f.beforeExchange.network.height; });
  }
});
check('positive/same-block-proof-control', f => {
  const before = new Set(f.exchanged.receipts.map((r: any) => r.hash));
  const hashes = new Set(f.challenged.receipts.filter((r: any) => !before.has(r.hash)).map((r: any) => r.hash));
  walk(f, r => { if (hashes.has(r.hash)) r.height = f.exchanged.network.height; });
});
check('positive/proof-snapshot-after-consent-expiry', f => {
  const before = BigInt(Math.floor(Date.parse(f.exchanged.network.blockTime) / 1000));
  const expiry = String(before + 1n);
  states(f, s => { s.realm.batches.find((b: any) => b.id === f.proof.batchId).expiresAt = expiry; });
  receipts(f, 'propose-proof', r => { r.request.args[8] = expiry; });
  const previous = new Set(f.exchanged.receipts.map((r: any) => r.hash));
  const hashes = new Set(f.challenged.receipts.filter((r: any) => !previous.has(r.hash)).map((r: any) => r.hash));
  walk(f, r => { if (hashes.has(r.hash)) r.height = f.exchanged.network.height; });
});
check('maturity/premature-principal-collection', f => {
  const release = String(BigInt(Math.floor(Date.parse(f.paid.network.blockTime) / 1000)) + 60n);
  const principal = f.beforeExchange.realm.deposits.find((d: any) => d.id === f.main.firstId).principal;
  states(f, s => {
    s.realm.deposits.find((d: any) => d.id === f.main.firstId).releaseAt = release;
    s.source.deposits.find((d: any) => d.id === f.main.firstId).releaseAt = release;
  });
  receipts(f, 'originate-main', r => { if (r.request.args[0] === principal) r.request.args[1] = release; });
}, /principal.*matur/i);
check('reward/wrong-reward-custodian', f => {
  receipts(f, 'reward', r => { if (r.ok) for (const t of r.transfers) if (t.to === f.rewarded.accounts.alice) t.from = 'unrelated-custodian'; });
}, /reward.*transfer/i);
check('reward/unrelated-residual-drift', f => {
  for (const s of [f.rewarded, f.replay.snapshot]) {
    for (const p of s.realm.deposits.find((d: any) => d.id === f.main.secondId).positions) p.owner = f.beforeExchange.accounts.mara;
  }
}, /reward.*transition/i);
check('replay/unrelated-deposit', f => {
  const hash = f.replay.receipts[0].hash;
  walk(f, r => { if (r.hash === hash && r.request) r.request.args = [f.main.secondId]; });
}, /replay request/i);
check('replay/unrelated-rights-drift', f => {
  f.replay.snapshot.realm.deposits.find((d: any) => d.id === f.main.secondId).positions[0].owner = f.beforeExchange.accounts.mara;
}, /replay rights/i);

// Batch5 cases are synthetic offline clones, never new signed transactions.
const check5 = (name: string, edit: (flow: any) => void, rejection?: RegExp) => check(name, edit, rejection, 'b5');
check5('positive/authentic', () => {});
check5('positive/reordered-containers', f => { Object.assign(f, reorder(f)); });
for (const [name, key] of [['main', 'laterId'], ['proof', 'firstId']] as const) {
  check5('NOT-CHAIN-PROOF/reward-uncollected-' + name, f => {
    const id = f[name][key];
    states(f, s => {
      const d = s.source.deposits.find((d: any) => d.id === id);
      assert(d && !d.collected, 'target must remain uncollected in every recorded state');
      d.reward = String(BigInt(d.reward) + 1n);
      s.source.liability = String(BigInt(s.source.liability) + 1n);
      s.source.rewardPool = String(BigInt(s.source.rewardPool) - 1n);
    });
  }, /source reward.*principal.*20/i);
}
for (const name of ['main', 'proof'] as const) {
  const proposal = (f: any) => f.beforeExchange.receipts.find((r: any) => r.operation === 'propose-' + name);
  for (const key of ['laterId', 'firstId', 'secondId'] as const) {
    const origin = (f: any) => {
      const d = f.beforeExchange.realm.deposits.find((d: any) => d.id === f[name][key]);
      const r = f.beforeExchange.receipts.find((r: any) => r.operation === 'originate-' + name &&
        r.actor === d.beneficiary && r.request.args[0] === d.principal);
      assert(r, 'bound origination required');
      return r;
    };
    check5('NOT-CHAIN-PROOF/chronology-' + name + '-origin-after-proposal-' + key, f => {
      const hash = origin(f).hash, height = String(BigInt(proposal(f).height) + 1n);
      walk(f, r => { if (r.hash === hash && r.request) r.height = height; });
    }, new RegExp('source setup ' + name + '.*origination.*proposal', 'i'));
    check5('NOT-CHAIN-PROOF/chronology-' + name + '-funding-after-origin-' + key, f => {
      const hash = origin(f).hash;
      const funding = f.beforeExchange.receipts.find((r: any) => r.operation === 'fund-source-rewards');
      // Move only the selected origin before funding so proof cases cannot fail on main setup.
      const height = String(BigInt(funding.height) - 1n);
      assert(BigInt(height) > 0n);
      walk(f, r => { if (r.hash === hash && r.request) r.height = height; });
    }, new RegExp('source setup ' + name + '.*funding.*origination', 'i'));
  }
  check5('positive/equal-origin-proposal-height-' + name, f => {
    const height = proposal(f).height;
    receipts(f, 'originate-' + name, r => { r.height = height; });
  });
}
check5('NOT-CHAIN-PROOF/chronology-funding-receipt-moved-after-origin', f => {
  const first = f.beforeExchange.receipts.find((r: any) => r.operation === 'originate-main');
  receipts(f, 'fund-source-rewards', r => { r.height = String(BigInt(first.height) + 1n); });
}, /source setup main.*funding.*origination/i);
check5('positive/equal-funding-origin-proposal-height', f => {
  const height = f.beforeExchange.receipts.find((r: any) => r.operation === 'propose-main').height;
  receipts(f, 'fund-source-rewards', r => { r.height = height; });
  for (const name of ['main', 'proof']) receipts(f, 'originate-' + name, r => { r.height = height; });
});
for (const key of ['rpcUrl', 'signerMode'] as const) {
  const value = key === 'rpcUrl' ? 'https://example.invalid' : 'wallet';
  check5('NOT-CHAIN-PROOF/metadata-rewarded-' + key, f => { f.rewarded.network[key] = value; },
    new RegExp('network identity changed: ' + key, 'i'));
  check5('NOT-CHAIN-PROOF/metadata-embedded-' + key, f => {
    for (const s of [f.challenged, f.paid, f.rewarded, f.replay.snapshot]) {
      s.feeProof.before.network = { ...f.challenged.network, [key]: value };
    }
  }, new RegExp('nested network identity changed: ' + key, 'i'));
  check5('positive/consistent-' + key, f => {
    walk(f, s => { if (s.network) s.network[key] = key === 'rpcUrl' ? 'http://127.0.0.1:36657' : 'wallet'; });
  });
}

// Synthetic offline clones exercise internal consistency, never chain authenticity.
const checkTime = (name: string, edit: (flow: any) => void, rejection?: RegExp) =>
  check(name, edit, rejection, 'block-time');
const conflictingBlockTime = /same block height.*block time/i;
function rewardAtPaidHeight(f: any) {
  f.rewarded.network.height = f.paid.network.height;
  receipts(f, 'reward', r => { if (r.ok) r.height = f.paid.network.height; });
}
checkTime('NOT-CHAIN-PROOF/same-height-different-second', f => {
  rewardAtPaidHeight(f);
  f.rewarded.network.blockTime = new Date(Date.parse(f.paid.network.blockTime) + 1000).toISOString();
}, conflictingBlockTime);
checkTime('NOT-CHAIN-PROOF/same-height-different-nanosecond', f => {
  rewardAtPaidHeight(f);
  f.paid.network.blockTime = f.paid.network.blockTime.replace(/\.\d+Z$/, '.123456788Z');
  f.rewarded.network.blockTime = f.paid.network.blockTime.replace('123456788Z', '123456789Z');
}, conflictingBlockTime);
for (const state of ['before', 'afterRefusal', 'afterControl']) {
  checkTime('NOT-CHAIN-PROOF/embedded-conflicting-' + state, f => {
    for (const s of [f.challenged, f.paid, f.rewarded, f.replay.snapshot]) {
      s.feeProof[state].network = { ...f.challenged.network,
        blockTime: new Date(Date.parse(f.challenged.network.blockTime) + 1000).toISOString() };
    }
  }, conflictingBlockTime);
}
checkTime('NOT-CHAIN-PROOF/embedded-to-embedded-conflict', f => {
  const network = { ...f.challenged.network, height: String(BigInt(f.challenged.network.height) - 1n) };
  for (const s of [f.challenged, f.paid, f.rewarded, f.replay.snapshot]) {
    s.feeProof.before.network = { ...network };
    s.feeProof.afterRefusal.network = { ...network,
      blockTime: new Date(Date.parse(network.blockTime) + 1000).toISOString() };
  }
}, conflictingBlockTime);
checkTime('positive/genuine-archive-and-delayed-recovery', f => {
  if (f.environment === 'onyx') {
    const reward = f.rewarded.receipts.find((r: any) => r.operation === 'reward' && r.ok);
    assert(BigInt(reward.height) < BigInt(f.rewarded.network.height), 'historical recovery snapshot follows reward inclusion');
  }
});
checkTime('positive/same-height-same-nanosecond', f => {
  rewardAtPaidHeight(f);
  f.rewarded.network.blockTime = f.paid.network.blockTime;
});
checkTime('positive/equivalent-fractional-precision', f => {
  rewardAtPaidHeight(f);
  f.paid.network.blockTime = f.paid.network.blockTime.replace(/\.\d+Z$/, '.125Z');
  f.rewarded.network.blockTime = f.paid.network.blockTime.replace('.125Z', '.125000000Z');
});
checkTime('positive/equivalent-timezone-offset', f => {
  rewardAtPaidHeight(f);
  f.paid.network.blockTime = f.paid.network.blockTime.replace(/\.\d+Z$/, '.125Z');
  f.rewarded.network.blockTime = new Date(Date.parse(f.paid.network.blockTime) + 3_600_000)
    .toISOString().replace('Z', '+01:00');
});
checkTime('positive/embedded-recorded-block-time', f => {
  for (const s of [f.challenged, f.paid, f.rewarded, f.replay.snapshot]) {
    for (const state of ['before', 'afterRefusal', 'afterControl']) {
      s.feeProof[state].network = { ...f.challenged.network };
    }
  }
});
