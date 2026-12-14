import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../server/http.ts';

test('the signing API rejects a forged browser origin before any chain operation', async () => {
  const server = createApiServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://another-site.example' },
      body: JSON.stringify({ kind: 'setup' }),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'Origin is not permitted to use local test signers.');
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test('the public command seam refuses malformed commands without accessing local keys', async () => {
  const server = createApiServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'authorize', fixture: 'main', party: '../keys' }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Invalid command.');
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
