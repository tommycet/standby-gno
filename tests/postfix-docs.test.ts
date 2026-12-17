import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const entrypoints = ['README.md', 'docs/release/README.md'];
const completeSuiteNotice = (text: string) => text.split('\n').find(line => /complete .*npm test.*suite/i.test(line)) ?? '';

function checkPlatformNotice(text: string) {
  const notice = completeSuiteNotice(text);
  assert.match(notice, /unconditionally requires Linux/, 'declare the complete suite platform unconditionally');
  assert.match(notice, /readable .*\/proc/, 'readable process metadata is required');
  assert.match(notice, /\/bin\/sh/, 'the shell fixtures invoke the absolute /bin/sh path');
  return notice;
}
function checkNoticeOrder(text: string) {
  const notice = checkPlatformNotice(text);
  const command = /^npm test(?:[ \t]+#.*)?$/m.exec(text);
  assert.ok(command, 'keep the complete suite command');
  assert.ok(text.indexOf(notice) < command.index, 'prerequisites must precede the full-suite command');
}
function checkNoNodeOnlyPromise(text: string) {
  assert.doesNotMatch(text, /npm test[^\n]*(?:need only Node|dependencies only)|npm test[^\n]*and[^\n]*build[^\n]*need only Node/i,
    'the complete suite must not be promised to work with Node alone');
}

for (const path of entrypoints) {
  const text = read(path);
  test('platform: ' + path + ' declares all unconditional complete-suite prerequisites', () => { checkPlatformNotice(text); });
  test('platform: ' + path + ' discloses prerequisites before npm test', () => checkNoticeOrder(text));
  test('platform: ' + path + ' removes the contrary Node-only test promise', () => checkNoNodeOnlyPromise(text));
}

test('platform: both entrypoints use the same complete-suite notice', () => {
  const notices = entrypoints.map(path => checkPlatformNotice(read(path)));
  assert.equal(notices[0], notices[1]);
});

test('platform: labeled synthetic prose controls reject missing, conditional and late prerequisites', () => {
  const notice = 'The complete npm test suite unconditionally requires Linux with readable /proc and /bin/sh.';
  checkNoticeOrder(notice + '\nnpm test\n');
  checkNoNodeOnlyPromise(notice);
  for (const fragment of ['Linux', 'readable /proc', '/bin/sh']) {
    assert.throws(() => checkPlatformNotice(notice.replace(fragment, '')), fragment);
  }
  assert.throws(() => checkPlatformNotice(notice.replace('unconditionally requires', 'optionally uses')));
  assert.throws(() => checkNoticeOrder('npm test\n' + notice));
  assert.throws(() => checkNoNodeOnlyPromise(notice + '\n' + 'npm test and npm run build need only Node and dependencies.'));
});

function checkClientHandoff(text: string) {
  assert.match(text, /same deposit/i, 'explicitly join the exchange and rewards views');
  for (const identity of ['network', 'realm', 'source', 'main.firstId', 'deposit-2']) {
    assert.ok(text.includes(identity), 'show identity component: ' + identity);
  }
  assert.match(text, /fresh (?:browser )?context|fresh.session/i);
  assert.match(text, /no exchange cookies or browser storage/i);
  for (const field of ['Principal here', 'Funded claimable reward', 'Original reward beneficiary', 'Reward paid', 'request.args[0]']) {
    assert.ok(text.includes(field), 'show entitlement/payment field: ' + field);
  }
  assert.match(text, /Principal here[^.\n]*0/);
  assert.match(text, /Original reward beneficiary[^.\n]*Alice/);
}
function checkRouteBoundary(text: string) {
  assert.match(text, /production[^.\n]*including[^.\n]*\/rewards[^.\n]*archive/i);
  assert.match(text, /development[^.\n]*http:\/\/127\.0\.0\.1:5173\/rewards/i);
}
function checkOwnerBoundary(text: string) {
  assert.match(text, /OWNER step[^.\n]*outstanding/);
  assert.match(text, /no continuous fresh.session clip has been verified/i);
  assert.match(text, /does not close the actual owner.video gate/i);
  assert.match(text, /Do not replay[^.\n]*settled/i);
  for (const label of ['Historical local', 'Historical Onyx', 'Fresh local', 'common control', 'same team']) {
    assert.ok(text.includes(label), 'retain on-screen label: ' + label);
  }
}

test('recording: the owner visibly joins the same deposit to the separate fresh-session client and beneficiary payment', () => {
  checkClientHandoff(read('docs/release/OWNER-RECORDING.md'));
});

test('recording: production /rewards remains an archive and the live client is a development route', () => {
  checkRouteBoundary(read('docs/release/OWNER-RECORDING.md'));
});

test('recording: capture remains an OWNER step with historical/local/common-control/same-team labels and no settled replay', () => {
  checkOwnerBoundary(read('docs/release/OWNER-RECORDING.md'));
});

test('recording: handoff names retained stills, source test and missing local reward-context footage honestly', () => {
  const text = read('docs/release/OWNER-RECORDING.md');
  for (const path of [
    'tests/browser/winning-flow.spec.ts',
    'research/final-qa/local-browser/04-alice-independent-client.png',
    'research/final-qa/flow-evidence-onyx.json',
    'docs/media/standby-film/manifest.json',
  ]) assert.ok(text.includes(path), 'retained source: ' + path);
  assert.match(text, /original local main recording[^.\n]*does not record the separate reward context/i);
  assert.match(text, /reward scene[^\n]*is a still/i);
});

test('recording: cited client test, route and retained evidence support the handoff without executing signed scenarios', () => {
  const text = read('docs/release/OWNER-RECORDING.md');
  assert.match(text, /04-alice-independent-client\.png[\s\S]*06-alice-reward-paid\.png/);
  const scenario = read('tests/browser/winning-flow.spec.ts');
  assert.match(scenario, /browser\.newContext/);
  assert.match(scenario, /rewardPage\.goto\('http:\/\/127\.0\.0\.1:5173\/rewards'\)/);
  assert.match(scenario, /reward-principal[\s\S]*reward-credit[\s\S]*04-alice-independent-client\.png/);
  const entry = read('apps/web/main.tsx');
  assert.match(entry, /import Site from ['"]\.\/Site['"]/);
  assert.match(entry, /import\.meta\.env\.DEV && \(path === ['"]\/local['"] \|\| path\.startsWith\(['"]\/local\/['"]\)\)/);
  assert.match(entry, /else \{\s*root\.render\([\s\S]*<Site/);
  const flow = JSON.parse(read('research/final-qa/flow-evidence-onyx.json'));
  const deposit = flow.paid.realm.deposits.find((item: { id: string }) => item.id === flow.main.firstId);
  assert.equal(deposit.id, 'deposit-2');
  assert.equal(deposit.sourceId, 'deposit-2');
  assert.equal(deposit.beneficiary, flow.paid.accounts.alice);
  assert.deepEqual(deposit.positions, []);
  assert.equal(deposit.rewardCredit, '2000');
  const receipt = flow.rewarded.receipts.find((item: { operation: string; ok: boolean }) => item.operation === 'reward' && item.ok);
  assert.equal(receipt.request.args[0], deposit.id);
  assert.equal(receipt.actor, deposit.beneficiary);
  assert.equal(receipt.transfers.find((transfer: { to: string }) => transfer.to === deposit.beneficiary).amount, '2000');
});

test('recording: labeled synthetic controls reject a missing identity join, wrong production route and premature video closure', () => {
  const text = read('docs/release/OWNER-RECORDING.md');
  checkClientHandoff(text);
  checkRouteBoundary(text);
  checkOwnerBoundary(text);
  assert.throws(() => checkClientHandoff(text.replaceAll('main.firstId', 'main.laterId')));
  assert.throws(() => checkClientHandoff(text.replaceAll('request.args[0]', 'unjoined receipt')));
  assert.throws(() => checkRouteBoundary(text.replaceAll('archive', 'live client')));
  assert.throws(() => checkOwnerBoundary(text.replaceAll('OWNER step', 'completed step')));
});
