import test from 'node:test';
import assert from 'node:assert/strict';
import { chainWriteHealth } from '../shared/health.ts';

const now = Date.parse('2026-12-10T20:00:00.000Z');
const healthy = { height: '100', blockTime: '2026-12-10T19:59:59.000Z', observedAt: '2026-12-10T20:00:00.000Z', catchingUp: false };

function health(network: unknown, at = now) {
  return chainWriteHealth(network, at);
}

test('a newly observed response cannot make an old chain block writable', async () => {
  const result = await health({ ...healthy, blockTime: '2026-12-10T18:41:00.000Z' });
  assert.equal(result.ok, false);
  assert.match(result.reason, /block.*old|block.*stale/i);
});

test('live writes require an explicit boolean synchronized flag', async () => {
  for (const catchingUp of [true, undefined, null, 'false', 'true', 0, 1, {}, []]) {
    const result = await health({ ...healthy, catchingUp });
    assert.equal(result.ok, false, `catchingUp=${JSON.stringify(catchingUp)} must fail closed`);
    assert.match(result.reason, /sync|catching/i);
  }
  const archive = { ...healthy };
  delete (archive as { catchingUp?: boolean }).catchingUp;
  assert.equal((await health(archive)).ok, false);
  assert.deepEqual(await health(healthy), { ok: true, reason: '' });
});

test('write health fails closed on invalid status data and time bounds', async () => {
  const rejected: unknown[] = [null, undefined, [], {},
    ...[undefined, null, '', 'not-a-time', 123, '2026-12-10', '2026-02-30T00:00:00Z', '2026-12-10T24:00:00Z'].flatMap(value => [
      { ...healthy, blockTime: value }, { ...healthy, observedAt: value },
    ]),
    ...[undefined, null, '', '0', '-1', '1.5', 100].map(height => ({ ...healthy, height })),
    { ...healthy, blockTime: '2026-12-10T20:00:30.001Z' },
    { ...healthy, observedAt: '2026-12-10T20:00:30.001Z' },
    { ...healthy, observedAt: '2026-12-10T19:59:29.999Z' },
    { ...healthy, blockTime: '2026-12-10T19:57:59.999Z' },
  ];
  for (const network of rejected) {
    const result = await health(network);
    assert.equal(result.ok, false, `invalid status must fail closed: ${JSON.stringify(network)}`);
    assert.equal(typeof result.reason, 'string');
    assert(result.reason.length > 0);
  }
  for (const invalidNow of [NaN, Infinity, -Infinity]) assert.equal((await health(healthy, invalidNow)).ok, false);
  for (const network of [healthy,
    { ...healthy, blockTime: '2026-12-10T19:58:00.000Z', observedAt: '2026-12-10T19:59:30.000Z' },
    { ...healthy, blockTime: '2026-12-10T20:00:30.000Z', observedAt: '2026-12-10T20:00:30.000Z' },
    { ...healthy, blockTime: '2026-12-10T19:59:59.232805580Z' },
    { ...healthy, blockTime: '2026-12-10T20:59:59.000+01:00' },
  ]) assert.deepEqual(await health(network), { ok: true, reason: '' });
});

test('the default clock works without overrides and the shared check does not mutate its input', () => {
  const at = Date.now();
  const network = Object.freeze({ ...healthy, observedAt: new Date(at).toISOString(), blockTime: new Date(at).toISOString() });
  assert.deepEqual(chainWriteHealth(network), { ok: true, reason: '' });
  assert.deepEqual(chainWriteHealth(network, at), chainWriteHealth(network, at));
  assert.equal(chainWriteHealth({ ...network, blockTime: new Date(at - 120_001).toISOString() }).ok, false);
});

for (const field of ['blockTime', 'observedAt'] as const) {
  test(`${field} enforces the 30-second future boundary to one nanosecond`, () => {
    for (const exact of ['2026-12-10T20:00:30.000000000Z', '2026-12-10T21:00:30.000000000+01:00']) {
      assert.deepEqual(health({ ...healthy, [field]: exact }), { ok: true, reason: '' });
    }
    for (const beyond of ['2026-12-10T20:00:30.000000001Z', '2026-12-10T20:00:30.000999999Z',
      '2026-12-10T21:00:30.000000001+01:00']) {
      const result = health({ ...healthy, [field]: beyond });
      assert.equal(result.ok, false, `${field} must reject a submillisecond excess over 30 seconds: ${beyond}`);
      assert.match(result.reason, /future/);
    }
    assert.deepEqual(health({ ...healthy, [field]: '2026-12-10T20:00:29.999999999Z' }), { ok: true, reason: '' });
  });
}
