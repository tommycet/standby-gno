import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { request as httpRequest } from 'node:http';
import { createApiServer } from '../server/http.ts';
import type { Action, Snapshot } from '../shared/model.ts';

// A missing injection must fail locally, never fall through to RPC or signers.
const applicationUrl = new URL('../server/application.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (resolved.url === applicationUrl) throw new Error('HTTP tests must not load the real application or signers.');
    return resolved;
  },
});

// Synthetic response data only; these are not observed chain values.
const snapshot: Snapshot = {
  realm: { schemaVersion: 1, feeRecipient: 'synthetic-recipient', bankBalance: '0', deposits: [], batches: [] },
  source: { schemaVersion: 1, sourcePath: 'synthetic/source', rewardModel: 'synthetic', bankBalance: '0', rewardPool: '0', liability: '0', deposits: [] },
  network: { chainId: 'synthetic-http-test', environment: 'local', label: 'Synthetic HTTP fixture', rpcUrl: 'http://no-network.invalid',
    realmPath: 'synthetic/realm', sourcePath: 'synthetic/source', height: '1', blockTime: '2026-01-01T00:00:00Z', observedAt: '2026-01-01T00:00:00Z', signerMode: 'local-test-keys' },
  accounts: { operator: 'synthetic-operator', mara: 'synthetic-mara', alice: 'synthetic-alice', bob: 'synthetic-bob' },
  bankBalances: {}, fixtures: null, receipts: [], feeProof: null,
};

async function listening(server: ReturnType<typeof createApiServer>) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: ReturnType<typeof createApiServer>) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

const jsonHeaders = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173' };

test('HTTP dependencies can be injected without loading application or signers', { timeout: 5000 }, async () => {
  const commands: Action[] = [];
  let reads = 0;
  const server = createApiServer({
    readSnapshot: async () => { reads++; return snapshot; },
    executeAction: async command => { commands.push(command); return { ok: true, receipts: [] }; },
  });
  const base = await listening(server);
  try {
    const state = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
    assert.equal(state.status, 200);
    assert.deepEqual(await state.json(), snapshot);
    const action = await fetch(`${base}/api/action`, { method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({ kind: 'setup' }), signal: AbortSignal.timeout(2000) });
    assert.equal(action.status, 200);
    assert.deepEqual(await action.json(), { ok: true, receipts: [] });
    assert.equal(reads, 1);
    assert.deepEqual(commands, [{ kind: 'setup' }]);
  } finally { await close(server); }
});

test('action responses redact internal diagnostics while preserving a sanitized recovery hold', { timeout: 5000 }, async () => {
  const server = createApiServer({
    readSnapshot: async () => snapshot,
    executeAction: async () => ({ ok: false, receipts: [], error: 'SYNTHETIC-SECRET /synthetic/private/keys pid 1234',
      snapshot: { ...snapshot, writerHold: { required: true, transactionHash: 'A'.repeat(42) + 'B=', transactionHeight: '101' } },
      recovery: { required: true, reason: 'SYNTHETIC-SECRET /synthetic/private/keys', transactionHash: 'A'.repeat(42) + 'B=', transactionHeight: 'not-a-height' } }),
  });
  const base = await listening(server);
  try {
    const response = await fetch(new URL('/api/action', base), { method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({ kind: 'claim' }), signal: AbortSignal.timeout(2000) });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.error, 'The action could not be completed. Review the available receipt and adapter recovery status.');
    assert.deepEqual(body.recovery, { required: true, reason: 'The adapter has an unresolved writer hold.' });
    assert.deepEqual(body.snapshot.writerHold, { required: true, transactionHeight: '101' });
    assert.doesNotMatch(JSON.stringify(body), /SYNTHETIC-SECRET|synthetic\/private|1234/);
  } finally { await close(server); }
});

test('state dependency failure returns a sanitized 503 and a later read succeeds on the same server', { timeout: 5000 }, async () => {
  let reads = 0;
  let actions = 0;
  const server = createApiServer({
    readSnapshot: async () => {
      reads++;
      await new Promise<void>(resolve => setImmediate(resolve));
      if (reads === 1) throw new Error('SYNTHETIC-SECRET /synthetic/private/keys dependency stderr');
      return snapshot;
    },
    executeAction: async () => { actions++; throw new Error('Actions must not run for GET.'); },
  });
  const base = await listening(server);
  try {
    const failed = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(failed.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await failed.json(), { error: 'Chain unavailable.' });
    assert.equal(reads, 1);
    assert(server.listening);
    const recovered = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), snapshot);
    assert.equal(reads, 2);
    assert.equal(actions, 0);
  } finally { await close(server); }
});

test('action dependency failure returns a sanitized 503 without retry and the server keeps serving reads', { timeout: 5000 }, async () => {
  const commands: Action[] = [];
  let reads = 0;
  const server = createApiServer({
    readSnapshot: async () => { reads++; return snapshot; },
    executeAction: async command => {
      commands.push(command);
      await new Promise<void>(resolve => setImmediate(resolve));
      throw new Error('SYNTHETIC-SECRET /synthetic/private/keys action stderr');
    },
  });
  const base = await listening(server);
  try {
    const failed = await fetch(`${base}/api/action`, { method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({ kind: 'execute', fixture: 'main' }), signal: AbortSignal.timeout(2000) });
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(failed.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await failed.json(), { error: 'Chain unavailable.' });
    assert.deepEqual(commands, [{ kind: 'execute', fixture: 'main' }]);
    assert.equal(reads, 0);
    assert(server.listening);
    const state = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
    assert.equal(state.status, 200);
    assert.deepEqual(await state.json(), snapshot);
    assert.equal(reads, 1);
    assert.equal(commands.length, 1);
  } finally { await close(server); }
});

// Characterize existing validation boundaries; these do not introduce new policy.
const guardCases: { name: string; method: 'GET' | 'POST'; path: string; status: number; error: string;
  headers?: Record<string, string>; body?: string }[] = [
  { name: 'forged origin', method: 'POST', path: '/api/action', status: 403,
    error: 'Origin is not permitted to use local test signers.', headers: { Origin: 'https://another-site.example' }, body: '{"kind":"setup"}' },
  { name: 'non-local host', method: 'GET', path: '/api/state', status: 403,
    error: 'Local host required.', headers: { Host: 'another-site.example' } },
  { name: 'non-JSON media type', method: 'POST', path: '/api/action', status: 415,
    error: 'JSON content required.', headers: { 'Content-Type': 'text/plain' }, body: '{"kind":"setup"}' },
  { name: 'unknown command field', method: 'POST', path: '/api/action', status: 400,
    error: 'Invalid command.', body: '{"kind":"setup","signer":"synthetic-override"}' },
  { name: 'invalid signer selection', method: 'POST', path: '/api/action', status: 400,
    error: 'Invalid command.', body: '{"kind":"authorize","fixture":"main","party":"../keys"}' },
  { name: 'invalid JSON', method: 'POST', path: '/api/action', status: 400,
    error: 'Invalid command.', body: '{' },
  { name: 'oversized command', method: 'POST', path: '/api/action', status: 413,
    error: 'Command too large.', body: 'x'.repeat(4097) },
  { name: 'unknown route', method: 'GET', path: '/api/unknown', status: 404, error: 'Unknown route' },
];

for (const scenario of guardCases) {
  test(`HTTP guard rejects ${scenario.name} before invoking dependencies`, { timeout: 5000 }, async () => {
    let calls = 0;
    const server = createApiServer({
      readSnapshot: async () => { calls++; throw new Error('Guard must precede state dependency.'); },
      executeAction: async () => { calls++; throw new Error('Guard must precede action dependency.'); },
    });
    const base = await listening(server);
    try {
      // node:http lets this test set Host explicitly (fetch may normalize it).
      const result = await new Promise<{ status?: number; type?: string; cache?: string; body: string }>((resolve, reject) => {
        const request = httpRequest(new URL(scenario.path, base), {
          method: scenario.method, headers: { ...jsonHeaders, ...scenario.headers }, agent: false,
        }, response => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', chunk => { body += chunk; });
          response.on('error', reject);
          response.on('end', () => resolve({ status: response.statusCode, type: response.headers['content-type'],
            cache: response.headers['cache-control'], body }));
        });
        request.on('error', reject);
        request.setTimeout(2000, () => request.destroy(new Error('HTTP guard request timed out.')));
        request.end(scenario.body);
      });
      assert.equal(result.status, scenario.status);
      assert.equal(result.type, 'application/json; charset=utf-8');
      assert.equal(result.cache, 'no-store');
      assert.deepEqual(JSON.parse(result.body), { error: scenario.error });
      assert.equal(calls, 0);
    } finally { await close(server); }
  });
}

for (const route of ['state', 'action'] as const) {
  test(`${route} non-Error rejection stays sanitized and does not poison later reads`, { timeout: 5000 }, async () => {
    let failed = false;
    const server = createApiServer({
      readSnapshot: async () => {
        if (route === 'state' && !failed) { failed = true; throw { internal: 'SYNTHETIC-SECRET object rejection' }; }
        return snapshot;
      },
      executeAction: async () => { throw 'SYNTHETIC-SECRET string rejection'; },
    });
    const base = await listening(server);
    try {
      const failedResponse = await fetch(`${base}/api/${route}`, route === 'state'
        ? { signal: AbortSignal.timeout(2000) }
        : { method: 'POST', headers: jsonHeaders, body: '{"kind":"claim"}', signal: AbortSignal.timeout(2000) });
      assert.equal(failedResponse.status, 503);
      assert.deepEqual(await failedResponse.json(), { error: 'Chain unavailable.' });
      const recovered = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
      assert.equal(recovered.status, 200);
      assert.deepEqual(await recovered.json(), snapshot);
    } finally { await close(server); }
  });

  test(`${route} serialization failure returns 503 before success headers are committed`, { timeout: 5000 }, async () => {
    let failed = false;
    const toJSON = () => { throw new Error('SYNTHETIC-SECRET serialization failure'); };
    const server = createApiServer({
      readSnapshot: async () => {
        if (route === 'state' && !failed) { failed = true; return { ...snapshot, toJSON }; }
        return snapshot;
      },
      executeAction: async () => ({ ok: true, receipts: [], toJSON }),
    });
    const base = await listening(server);
    try {
      const failedResponse = await fetch(`${base}/api/${route}`, route === 'state'
        ? { signal: AbortSignal.timeout(2000) }
        : { method: 'POST', headers: jsonHeaders, body: '{"kind":"claim"}', signal: AbortSignal.timeout(2000) });
      assert.equal(failedResponse.status, 503);
      assert.deepEqual(await failedResponse.json(), { error: 'Chain unavailable.' });
      const recovered = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(2000) });
      assert.equal(recovered.status, 200);
      assert.deepEqual(await recovered.json(), snapshot);
    } finally { await close(server); }
  });
}

