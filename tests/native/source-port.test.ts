import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const cli = join(root, 'scripts/verify-source-port.mjs');
const toolchain = resolve(process.env.STANDBY_PORT_TOOLCHAIN ?? join(root, '.toolchains'));
const namespace = 'gno.land/r/standby_port_test';

async function scratch(t: { after: (fn: () => Promise<void>) => void }) {
  const parent = process.env.TMPDIR ?? tmpdir();
  await mkdir(parent, { recursive: true });
  const home = await mkdtemp(join(parent, 'source-port-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

async function nativeFiles() {
  const files = ['gnowork.toml'];
  for (const pkg of ['standby_source', 'standby']) {
    for (const name of await readdir(join(root, 'chain', pkg))) {
      if (name === 'gnomod.toml' || name.endsWith('.gno')) files.push(`${pkg}/${name}`);
    }
  }
  return Promise.all(files.sort().map(async path => ({
    path, text: await readFile(join(root, 'chain', path), 'utf8'),
  })));
}

test('CLI runs both real native suites after porting every coupled path without editing inputs', async t => {
  const home = await scratch(t);
  const before = await nativeFiles();
  const result = spawnSync(process.execPath, [cli, '--root', root, '--toolchain', toolchain,
    '--scratch', home, '--namespace', namespace], { encoding: 'utf8', timeout: 180_000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'PASS');
  assert.equal(report.sourcePath, `${namespace}/standby_source`);
  assert.equal(report.realmPath, `${namespace}/standby`);
  const output = await readFile(join(report.runDir, 'gno-tests.txt'), 'utf8');
  assert.match(output, /--- PASS: TestRewardPoolAcceptsRealFunding/);
  assert.match(output, /--- PASS: TestCompleteExchangePaysMaraAndRetainsAliceReward/);
  assert.doesNotMatch(output, /--- FAIL:|\[no test files\]/);
  const second = spawnSync(process.execPath, [cli, '--root', root, '--toolchain', toolchain,
    '--scratch', home, '--namespace', namespace], { encoding: 'utf8', timeout: 180_000 });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.notEqual(JSON.parse(second.stdout).runDir, report.runDir, 'each invocation must retain a fresh run');
  assert.equal(await readFile(join(report.runDir, 'gno-tests.txt'), 'utf8'), output, 'prior evidence was overwritten');
  for (const file of before) {
    const ported = await readFile(join(report.runDir, 'chain', file.path), 'utf8');
    const restored = ported.replaceAll(`"${namespace}/standby_source"`, '"gno.land/r/standby_source"')
      .replaceAll(`"${namespace}/standby"`, '"gno.land/r/standby"');
    assert.equal(restored, file.text, `non-namespace semantics changed: ${file.path}`);
    const original = await readFile(join(root, 'chain', file.path), 'utf8');
    assert.equal(createHash('sha256').update(original).digest('hex'),
      createHash('sha256').update(file.text).digest('hex'), `input changed: ${file.path}`);
  }
});

test('CLI discovers the current root toolchain and never needs a fixed host path', async t => {
  const home = await scratch(t);
  const current = join(home, 'current');
  await cp(join(root, 'chain'), join(current, 'chain'), { recursive: true });
  await symlink(toolchain, join(current, '.toolchains'));
  const result = spawnSync(process.execPath, [cli, '--scratch', home], {
    cwd: current, encoding: 'utf8', timeout: 180_000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).sourcePath, 'gno.land/r/standby_port/standby_source');
});

test('CLI rejects malformed namespaces before creating a run', async t => {
  const home = await scratch(t);
  for (const namespace of ['gno.land/r/standby_port/', 'gno.land/r/../standby_port', 'gno.land/r/Port']) {
    const result = spawnSync(process.execPath, [cli, '--root', root, '--scratch', home, '--namespace', namespace], {
      encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Use a Gno realm namespace/);
    assert.deepEqual(await readdir(home), []);
  }
});

test('native behavior catches stale imports, identities, caller authority and test bank paths', async t => {
  const home = await scratch(t);
  const baseline = spawnSync(process.execPath, [cli, '--root', root, '--toolchain', toolchain,
    '--scratch', home, '--namespace', namespace], { encoding: 'utf8', timeout: 180_000 });
  assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
  const { runDir } = JSON.parse(baseline.stdout);
  const mutations = [
    { name: 'source-identity', path: 'standby_source/source.gno',
      from: `const sourcePath = "${namespace}/standby_source"`, to: 'const sourcePath = "gno.land/r/standby_source"',
      refusal: /source identity must report its actual funded bank/ },
    { name: 'counterparty-authority', path: 'standby_source/source.gno',
      from: `const exchangePath = "${namespace}/standby"`, to: 'const exchangePath = "gno.land/r/standby"',
      refusal: /exchange caller required/ },
    { name: 'exchange-identity', path: 'standby/standby.gno',
      from: `const realmPath = "${namespace}/standby"`, to: 'const realmPath = "gno.land/r/standby"',
      refusal: /exchange identity must report its actual funded bank/ },
    { name: 'principal-destination', path: 'standby/standby.gno',
      from: `const sourcePath = "${namespace}/standby_source"`, to: 'const sourcePath = "gno.land/r/standby_source"',
      refusal: /fresh principal funding required/ },
    { name: 'test-bank-path', path: 'standby_source/source_test.gno',
      from: `chain.PackageAddress("${namespace}/standby_source")`, to: 'chain.PackageAddress("gno.land/r/standby_source")',
      refusal: /unfunded rewards/ },
    { name: 'source-import', path: 'standby/standby.gno',
      from: `source "${namespace}/standby_source"`, to: 'source "gno.land/r/standby_source"',
      refusal: /reward pool insufficient/ },
    { name: 'zero-principal-collection', path: 'standby/standby.gno',
      from: 'if holding(d, caller) <= 0 {', to: 'if holding(d, caller) < 0 {',
      refusal: /expected refusal: no unpaid principal/ },
  ];
  for (const mutation of mutations) {
    await t.test(mutation.name, async () => {
      const where = join(home, mutation.name);
      await cp(join(runDir, 'chain'), join(where, 'chain'), { recursive: true });
      const path = join(where, 'chain', mutation.path);
      const original = await readFile(path, 'utf8');
      assert(original.includes(mutation.from), 'mutation must alter a live path');
      await writeFile(path, original.replace(mutation.from, mutation.to));
      if (mutation.name === 'source-import') {
        // Resolve the stale import locally, never by fetching an issuer from RPC.
        const decoy = join(where, 'chain', 'old_source');
        await cp(join(where, 'chain/standby_source'), decoy, { recursive: true });
        await writeFile(join(decoy, 'gnomod.toml'), 'module = "gno.land/r/standby_source"\ngno = "0.9"\n');
        const code = await readFile(join(decoy, 'source.gno'), 'utf8');
        await writeFile(join(decoy, 'source.gno'), code.replace(`const sourcePath = "${namespace}/standby_source"`,
          'const sourcePath = "gno.land/r/standby_source"'));
      }
      const native = spawnSync(join(toolchain, 'bin/gno'), ['test', '-C', 'chain', '-v', './standby_source', './standby'], {
        cwd: where, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: 4_000_000,
        env: { ...process.env, GNOROOT: join(toolchain, 'gno-onyx'), GNOHOME: join(where, 'gno-home') },
      });
      const output = native.stdout + native.stderr;
      assert.equal(native.status, 1, output);
      assert.match(output, mutation.refusal);
      t.diagnostic(`${mutation.name}: native exit ${native.status}; ${output.match(mutation.refusal)?.[0]}`);
    });
  }
});
