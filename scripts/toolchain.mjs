import { access, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const checkout = resolve(root, '.toolchains/gno-onyx');
const revision = '296f29ac3a70e2110bdc84c0975aa43625b31132';
async function run(file, args, cwd = root, capture = false) {
  return new Promise((accept, reject) => {
    const child = spawn(file, args, { cwd, env: { ...process.env, GOTOOLCHAIN: 'auto' }, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
    let output = '';
    if (capture) child.stdout.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? accept(output.trim()) : reject(new Error(`${file} exited ${code}`)));
  });
}
let present = false;
try { await access(checkout); present = true; } catch {}
if (!present) {
  await mkdir(resolve(root, '.toolchains'), { recursive: true });
  await run('git', ['clone', '--filter=blob:none', '--no-checkout', 'https://github.com/gnolang/gno.git', checkout]);
  await run('git', ['checkout', '--detach', revision], checkout);
}
const actual = await run('git', ['rev-parse', 'HEAD'], checkout, true);
if (actual !== revision) throw new Error(`Existing Gno checkout preserved: expected ${revision}, found ${actual}.`);
const changes = await run('git', ['status', '--porcelain', '--untracked-files=no'], checkout, true);
if (changes) throw new Error('Existing Gno source changes preserved; use a clean pinned checkout.');
const module = await readFile(resolve(checkout, 'go.mod'), 'utf8');
console.log(`Building deployed Onyx revision ${actual}; ${module.match(/^go .+$/m)?.[0]}. Go may download its declared toolchain.`);
await mkdir(resolve(root, '.toolchains/bin'), { recursive: true });
for (const [name, pkg] of [['gno', './gnovm/cmd/gno'], ['gnokey', './gno.land/cmd/gnokey'], ['gnoland', './gno.land/cmd/gnoland']]) {
  await run('go', ['build', '-o', resolve(root, '.toolchains/bin', name), pkg], checkout);
}
console.log('Pinned Gno toolchain ready. Run npm run test:chain, then npm run chain:start.');
