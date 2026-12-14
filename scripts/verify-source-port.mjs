import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  root: { type: 'string', default: process.cwd() },
  toolchain: { type: 'string' },
  scratch: { type: 'string', default: process.env.TMPDIR ?? tmpdir() },
  namespace: { type: 'string', default: 'gno.land/r/standby_port' },
} });

try {
  const root = resolve(values.root);
  const toolchain = resolve(values.toolchain ?? join(root, '.toolchains'));
  const namespace = values.namespace;
  if (!/^gno\.land\/r\/[a-z][a-z0-9_]*(?:\/[a-z][a-z0-9_]*)*$/.test(namespace)) {
    throw new Error('Use a Gno realm namespace with lowercase identifier segments, without a trailing slash.');
  }
  const sourcePath = `${namespace}/standby_source`;
  const realmPath = `${namespace}/standby`;
  const oldSource = 'gno.land/r/standby_source';
  const oldRealm = 'gno.land/r/standby';
  const files = ['gnowork.toml'];
  for (const pkg of ['standby_source', 'standby']) {
    if (!(await lstat(join(root, 'chain', pkg))).isDirectory()) throw new Error(`Not a native directory: ${pkg}`);
    for (const name of (await readdir(join(root, 'chain', pkg))).sort()) {
      if (name === 'gnomod.toml' || name.endsWith('.gno')) files.push(`${pkg}/${name}`);
    }
  }
  const inputs = [];
  for (const path of files) {
    const input = join(root, 'chain', path);
    if (!(await lstat(input)).isFile()) throw new Error(`Not a regular native file: ${path}`);
    inputs.push({ path, text: await readFile(input, 'utf8') });
  }
  for (const pkg of ['standby_source', 'standby']) {
    const module = inputs.find(file => file.path === `${pkg}/gnomod.toml`);
    const expected = pkg === 'standby_source' ? oldSource : oldRealm;
    if (!module?.text.includes(`module = "${expected}"`)) throw new Error(`Not the original template module: ${pkg}`);
  }
  for (const path of [join(toolchain, 'bin/gno'), join(toolchain, 'gno-onyx/gnovm/stdlibs')]) {
    await lstat(path);
  }
  const scratch = resolve(values.scratch);
  await mkdir(scratch, { recursive: true });
  const runDir = await mkdtemp(join(scratch, 'standby-source-port-'));
  for (const file of inputs) {
    const output = join(runDir, 'chain', file.path);
    await mkdir(resolve(output, '..'), { recursive: true });
    const port = text => text.replaceAll(`"${oldSource}"`, `"${sourcePath}"`)
      .replaceAll(`"${oldRealm}"`, `"${realmPath}"`);
    await writeFile(output, port(file.text), { flag: 'wx' });
  }
  await mkdir(join(runDir, 'tmp'));
  const args = ['test', '-C', 'chain', '-v', './standby_source', './standby'];
  const result = spawnSync(join(toolchain, 'bin/gno'), args, {
    cwd: runDir, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: 4_000_000,
    env: { ...process.env, GNOROOT: join(toolchain, 'gno-onyx'), GNOHOME: join(runDir, 'gno-home'), TMPDIR: join(runDir, 'tmp') },
  });
  const output = (result.stdout ?? '') + (result.stderr ?? '');
  await writeFile(join(runDir, 'gno-tests.txt'), output, { flag: 'wx' });
  const passed = result.status === 0 && !result.error
    && output.includes('--- PASS: TestRewardPoolAcceptsRealFunding')
    && output.includes('--- PASS: TestCompleteExchangePaysMaraAndRetainsAliceReward')
    && !output.includes('--- FAIL:');
  const report = { status: passed ? 'PASS' : 'FAIL', runDir, sourcePath, realmPath,
    command: [join(toolchain, 'bin/gno'), ...args], exitCode: result.status,
    error: result.error?.message ?? null };
  await writeFile(join(runDir, 'result.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
  if (!passed) { process.stderr.write(output); process.exitCode = 1; }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
