import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT } from './native.mjs';

await mkdir(resolve(ROOT, 'research/final-qa'), { recursive: true });
const child = spawn(resolve(ROOT, '.toolchains/bin/gno'), ['test', '-C', 'chain', '-v', './standby_source', './standby'], {
  cwd: ROOT, env: { ...process.env, GNOROOT: resolve(ROOT, '.toolchains/gno-onyx') }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; process.stdout.write(chunk); });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('close', async code => {
  await writeFile(resolve(ROOT, 'research/final-qa/chain-tests.txt'), output);
  process.exitCode = code ?? 1;
});
