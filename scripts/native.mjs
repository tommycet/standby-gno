import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const ROOT = resolve(import.meta.dirname, '..');
export const NETWORK = process.env.STANDBY_NETWORK ?? 'local';
if (!['local', 'onyx'].includes(NETWORK)) throw new Error('STANDBY_NETWORK must be local or onyx.');
export const LOCAL = resolve(ROOT, NETWORK === 'onyx' ? '.local/standby-onyx' : '.local/standby');
export const RPC = NETWORK === 'onyx' ? 'https://rpc.onyx.testnets.gno.land:443' : 'http://127.0.0.1:26657';
export const CHAIN_ID = NETWORK === 'onyx' ? 'onyx-1' : 'standby-local-1';
export const SOURCE = 'gno.land/r/standby_source';
export const REALM = 'gno.land/r/standby';
export const publicTestSeed = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';

export function run(file, args, { input = '', timeout = 90_000, cwd = ROOT, signal } = {}) {
  return new Promise((accept, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const child = spawn(file, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GNOROOT: resolve(ROOT, '.toolchains/gno-onyx') } });
    let stdout = '', stderr = '', failure, grace, settlement;
    let settled = false;
    let outputBytes = 0, outputLimited = false;
    function finish(error, value) {
      if (settled) return;
      settled = true;
      for (const handle of [timer, grace, settlement]) clearTimeout(handle);
      signal?.removeEventListener('abort', abort);
      // A capture limit (or interrupted writer) cannot turn an unfinished line
      // into a complete identity. Never join partial records across the pipes.
      const complete = text => error || outputLimited
        ? text.slice(0, text.lastIndexOf('\n') + 1)
          // Keep any partial marker visible as invalid/ambiguous evidence.
          + (text.endsWith('\n') || !text ? '' : text.slice(text.lastIndexOf('\n') + 1) + '\0\n')
        : text + '\n';
      const capture = { nativeOutputTruncated: outputLimited, nativeIdentityOutput: complete(stdout) + complete(stderr) };
      if (error) {
        Object.defineProperty(error, 'nativeOutput', { value: stdout + stderr });
        for (const [name, value] of Object.entries(capture)) Object.defineProperty(error, name, { value });
        reject(error);
      } else accept({ ...value, ...capture });
    }
    function unconfirmed(cause) {
      if (settled) return;
      const error = new Error(`${failure?.message ?? 'Native command failed.'} Native child termination could not be confirmed; inspect PID ${child.pid} before retrying.`, { cause });
      error.nativeTerminationUnconfirmed = true;
      error.nativeChildPid = child.pid;
      child.unref();
      for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
      finish(error);
    }
    function terminate(reason = 'time/output limit reached', cause) {
      if (failure || settled) return;
      failure = new Error(`Native command outcome unknown: ${reason}. Inspect chain before retrying.`, { cause });
      try { child.kill('SIGTERM'); }
      catch (error) { unconfirmed(error); return; }
      grace = setTimeout(() => {
        if (settled) return;
        try { child.kill('SIGKILL'); }
        catch (error) { unconfirmed(error); return; }
        settlement = setTimeout(() => unconfirmed(new Error('Native child did not close after SIGKILL')), 2000);
      }, 2000);
    }
    const abort = () => terminate(`cancelled (${signal.reason?.message ?? 'startup interrupted'})`, signal.reason);
    const timer = setTimeout(terminate, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    for (const [stream, append] of [[child.stdout, data => { stdout += data; }], [child.stderr, data => { stderr += data; }]]) {
      stream.on('data', chunk => {
        if (settled || outputLimited) return;
        const text = chunk.toString();
        const encoded = Buffer.from(text);
        const remaining = 2_000_000 - outputBytes;
        // Keep late pipe data until close/settlement, without changing the first
        // failure. Do not split a UTF-8 character at the combined output bound.
        const bounded = encoded.length > remaining
          ? new StringDecoder('utf8').write(encoded.subarray(0, remaining)) : text;
        append(bounded);
        outputBytes += Buffer.byteLength(bounded);
        if (encoded.length > remaining) { outputLimited = true; terminate(); }
      });
    }
    child.on('error', error => child.pid ? unconfirmed(error) : finish(error));
    child.on('close', code => finish(failure, { code, stdout, stderr, text: stdout + stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export async function key(args, input = '', { signal } = {}) {
  return run(resolve(ROOT, '.toolchains/bin/gnokey'), args, { input, signal });
}

export async function rpc(path, { signal } = {}) {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(`${RPC}${path}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`Chain RPC ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  return body.result;
}

export async function status(options) {
  const result = await rpc('/status', options);
  if (result.node_info.network !== CHAIN_ID) throw new Error(`Wrong network: expected ${CHAIN_ID}`);
  return result;
}

export const delay = (milliseconds, { signal } = {}) => new Promise((accept, reject) => {
  if (signal?.aborted) { reject(signal.reason); return; }
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); accept(); }, milliseconds);
  signal?.addEventListener('abort', abort, { once: true });
});
