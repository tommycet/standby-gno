import { createServer } from 'node:http';
import { isCanonicalTransactionHash, isCanonicalTransactionHeight } from '../shared/model.ts';
import type { Action, ActionResult, RecoveryStatus, Snapshot, WriterHoldStatus } from '../shared/model.ts';

function publicWriterHold(value: WriterHoldStatus | undefined): WriterHoldStatus | undefined {
  if (!value?.required) return undefined;
  return { required: true,
    ...(isCanonicalTransactionHash(value.transactionHash) ? { transactionHash: value.transactionHash } : {}),
    ...(isCanonicalTransactionHeight(value.transactionHeight) ? { transactionHeight: value.transactionHeight } : {}) };
}

function publicSnapshot(value: Snapshot): Snapshot {
  if (!value.writerHold) return value;
  const writerHold = publicWriterHold(value.writerHold);
  return { ...value, ...(writerHold ? { writerHold } : { writerHold: undefined }) };
}

function validCommand(value: unknown): value is Action {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const command = value as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    setup: ['kind'], authorize: ['kind', 'fixture', 'party'], revoke: ['kind', 'fixture', 'party'], execute: ['kind', 'fixture'],
    challenge: ['kind'], claim: ['kind'], reward: ['kind', 'depositId'],
  };
  if (typeof command.kind !== 'string' || !Object.hasOwn(fields, command.kind)) return false;
  if (Object.keys(command).sort().join() !== fields[command.kind].toSorted().join()) return false;
  if (['authorize', 'revoke', 'execute'].includes(command.kind) && !['main', 'proof'].includes(String(command.fixture))) return false;
  if (['authorize', 'revoke'].includes(command.kind) && !['mara', 'alice', 'bob'].includes(String(command.party))) return false;
  if (command.kind === 'reward' && (typeof command.depositId !== 'string' || !/^deposit-[1-9][0-9]{0,9}$/.test(command.depositId))) return false;
  return true;
}

type ApiDependencies = Pick<typeof import('./application.ts'), 'readSnapshot' | 'executeAction'>;

function publicActionResult(result: ActionResult): ActionResult {
  const recovery: RecoveryStatus | undefined = result.recovery ? { required: true, reason: 'The adapter has an unresolved writer hold.',
    ...(isCanonicalTransactionHash(result.recovery.transactionHash)
      ? { transactionHash: result.recovery.transactionHash } : {}),
    ...(isCanonicalTransactionHeight(result.recovery.transactionHeight)
      ? { transactionHeight: result.recovery.transactionHeight } : {}) } : undefined;
  const error = typeof result.error !== 'string' ? undefined
    : /complete authorization required/i.test(result.error) ? 'complete authorization required'
    : 'The action could not be completed. Review the available receipt and adapter recovery status.';
  return { ...result, ...(result.snapshot ? { snapshot: publicSnapshot(result.snapshot) } : {}), ...(error === undefined ? {} : { error }), ...(recovery ? { recovery } : { recovery: undefined }) };
}

export function createApiServer(dependencies?: ApiDependencies) {
  return createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    const allowed = new Set(['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:4318']);
    if (request.method === 'POST' && origin && !allowed.has(origin)) {
      response.writeHead(403).end(JSON.stringify({ error: 'Origin is not permitted to use local test signers.' }));
      return;
    }
    if (!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(request.headers.host ?? '')) {
      response.writeHead(403).end(JSON.stringify({ error: 'Local host required.' })); return;
    }
    try {
      if (request.method === 'GET' && request.url === '/api/state') {
        const { readSnapshot } = dependencies ?? await import('./application.ts');
        const body = JSON.stringify(publicSnapshot(await readSnapshot()));
        response.writeHead(200).end(body); return;
      }
      if (request.method === 'POST' && request.url === '/api/action') {
        if (!request.headers['content-type']?.startsWith('application/json')) {
          response.writeHead(415).end(JSON.stringify({ error: 'JSON content required.' })); return;
        }
        let raw = '';
        for await (const chunk of request) {
          raw += chunk.toString();
          if (raw.length > 4096) { response.writeHead(413).end(JSON.stringify({ error: 'Command too large.' })); return; }
        }
        let command: unknown;
        try { command = JSON.parse(raw); } catch { response.writeHead(400).end(JSON.stringify({ error: 'Invalid command.' })); return; }
        if (!validCommand(command)) { response.writeHead(400).end(JSON.stringify({ error: 'Invalid command.' })); return; }
        const { executeAction } = dependencies ?? await import('./application.ts');
        const body = JSON.stringify(publicActionResult(await executeAction(command)));
        response.writeHead(200).end(body); return;
      }
      response.writeHead(404).end(JSON.stringify({ error: 'Unknown route' }));
    } catch {
      response.writeHead(503).end(JSON.stringify({ error: 'Chain unavailable.' }));
    }
  });
}
