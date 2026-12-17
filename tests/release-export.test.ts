import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const parent = process.env.TMPDIR || tmpdir();
  await mkdir(parent, { recursive: true });
  const home = await mkdtemp(join(parent, 'standby-export-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const source = join(home, 'source');
  await mkdir(source);
  return { home, source, destination: join(home, 'release') };
}
async function exporter() {
  const modulePath = resolve(import.meta.dirname, '../scripts/export-release.mjs');
  try { return await import(modulePath); }
  catch (error) { assert.fail(`release exporter not implemented: ${String(error)}`); }
}

test('copies only explicitly allowlisted source without private working files', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), '# Source\n');
  for (const path of ['.local/keys', '.git', 'research/private', 'node_modules', 'release']) {
    await mkdir(join(f.source, path), { recursive: true });
    await writeFile(join(f.source, path, 'secret.txt'), 'not public');
  }
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.deepEqual(manifest.files.map((item: { path: string }) => item.path), ['README.md']);
  assert.equal(await readFile(join(f.destination, 'README.md'), 'utf8'), '# Source\n');
  await assert.rejects(readFile(join(f.destination, '.local/keys/secret.txt')));
});
test('rejects path traversal before creating a release', async t => {
  const f = await fixture(t);
  await writeFile(join(f.home, 'outside.txt'), 'must never copy');
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: '../outside.txt' }] }), /Unsafe release path/);
  await assert.rejects(readFile(join(f.home, 'release-manifest.json')));
});
test('rejects symlinked allowlisted files and ancestors', async t => {
  const f = await fixture(t);
  const { symlink } = await import('node:fs/promises');
  const outside = join(f.home, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'leak.txt'), 'private');
  await symlink(outside, join(f.source, 'public'));
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'public/leak.txt' }] }), /Symlink/);
});
test('rejects key homes even if explicitly requested by a caller', async t => {
  const f = await fixture(t);
  await mkdir(join(f.source, '.local/keys'), { recursive: true });
  await writeFile(join(f.source, '.local/keys/signing.key'), 'private');
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: '.local', recursive: true }] }), /Forbidden release path/);
});
test('rejects source-nested release destinations without importing itself', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), '# Source');
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, destination: join(f.source, 'output'), allowlist: [{ path: 'README.md' }] }), /Destination must be separate/);
});
test('rejects sensitive key content under an innocent allowlisted name before writing', async t => {
  const f = await fixture(t);
  const marker = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  await writeFile(join(f.source, 'README.md'), marker + '\nnot-public');
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'README.md' }] }), /Sensitive content/);
  await assert.rejects(readFile(join(f.destination, 'README.md')));
});
test('writes deterministic SHA-256 manifest and detects subsequent source drift', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  const { exportRelease, verifyRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.equal(manifest.files[0].sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(manifest.files[0].bytes, 3);
  assert.deepEqual(JSON.parse(await readFile(join(f.destination, 'release-manifest.json'), 'utf8')), manifest);
  await verifyRelease(f.destination);
  await writeFile(join(f.destination, 'README.md'), 'changed');
  await assert.rejects(verifyRelease(f.destination), /Manifest mismatch/);
});
test('reports missing and private documentation links without rewriting source', async t => {
  const f = await fixture(t);
  const text = '# Source\n[missing](docs/no.md) [private](.local/keys/secret) [remote](https://example.org/)';
  await writeFile(join(f.source, 'README.md'), text);
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.deepEqual(manifest.checks.relativeLinks.map((item: { target: string; kind: string }) => [item.target, item.kind]), [['docs/no.md', 'missing'], ['.local/keys/secret', 'private']]);
  assert.equal(await readFile(join(f.destination, 'README.md'), 'utf8'), text);
});
test('default curated policy includes implementation and public proof but not raw strategy', async t => {
  const f = await fixture(t);
  const samples = ['README.md', 'package.json', 'package-lock.json', 'apps/web/App.tsx', 'apps/web/public/data/flow-evidence-onyx.json', 'chain/standby/standby.gno', 'chain/gnowork.toml', 'server/application.ts', 'shared/model.ts', 'scripts/dev.mjs', 'research/final-qa/flow-evidence.json', 'research/final-qa/flow-evidence-onyx.json', 'research/final-qa/public-deployment/blocks/1695976-results.json', 'research/private/strategy.md', 'scripts/index_sources.py'];
  for (const path of samples) { await mkdir(join(f.source, path, '..'), { recursive: true }); await writeFile(join(f.source, path), 'sample'); }
  const { exportRelease } = await exporter();
  const manifest = await exportRelease(f);
  const paths = manifest.files.map((item: { path: string }) => item.path);
  for (const path of samples.slice(0, -2)) assert(paths.includes(path), `omitted ${path}`);
  for (const path of samples.slice(-2)) assert(!paths.includes(path));
});
test('CLI exports and verifies a local artifact without publication', async t => {
  const f = await fixture(t);
  for (const path of ['README.md', 'package.json', 'package-lock.json']) await writeFile(join(f.source, path), '{}');
  const { spawnSync } = await import('node:child_process');
  const cli = resolve(import.meta.dirname, '../scripts/export-release.mjs');
  const result = spawnSync(process.execPath, [cli, '--source', f.source, '--out', f.destination], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /LOCAL_ONLY_NOT_PUBLISHED/);
  const verified = spawnSync(process.execPath, [cli, '--check', f.destination], { encoding: 'utf8' });
  assert.equal(verified.status, 0, verified.stderr);
  assert.match(verified.stdout, /verified/);
});
test('preflights all allowlisted content before copying any source', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'public');
  await writeFile(join(f.source, 'sensitive.txt'), ['-----BEGIN', 'PRIVATE KEY-----'].join(' '));
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'README.md' }, { path: 'sensitive.txt' }] }), /Sensitive content/);
  await assert.rejects(readFile(join(f.destination, 'README.md')));
});
test('rejects symlink roots and symlink destination parents', async t => {
  const f = await fixture(t);
  const { symlink } = await import('node:fs/promises');
  await writeFile(join(f.source, 'README.md'), 'public');
  await symlink(f.source, join(f.home, 'alias'));
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, source: join(f.home, 'alias'), allowlist: [{ path: 'README.md' }] }), /Symlink/);
  await mkdir(join(f.home, 'output'));
  await symlink(join(f.home, 'output'), join(f.home, 'destination-alias'));
  await assert.rejects(exportRelease({ ...f, destination: join(f.home, 'destination-alias/release'), allowlist: [{ path: 'README.md' }] }), /Symlink/);
});
test('rejects infrastructure personal paths and assigned credentials in selected text', async t => {
  const { exportRelease } = await exporter();
  const values = [join('/', 'home', 'someone', 'private.json'), ['api', 'Key = "', 'sk', '-123456789012345678901234567890"'].join('')];
  for (const value of values) {
    const f = await fixture(t);
    await writeFile(join(f.source, 'README.md'), value);
    await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'README.md' }] }), /Sensitive content/);
  }
});
test('manifest verification refuses path traversal before reading an outside file', async t => {
  const f = await fixture(t);
  await mkdir(f.destination);
  await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify({ files: [{ path: '../outside', bytes: 0, sha256: '' }] }));
  const { verifyRelease } = await exporter();
  await assert.rejects(verifyRelease(f.destination), /Unsafe release path/);
});
test('browser build scanner refuses leaked server-side development seed', async t => {
  const f = await fixture(t);
  await mkdir(join(f.source, 'scripts'));
  await mkdir(join(f.source, 'dist/assets'), { recursive: true });
  await writeFile(join(f.source, 'scripts/native.mjs'), "export const publicTestSeed = 'published test fixture seed';");
  await writeFile(join(f.source, 'dist/index.html'), '<html>judge</html>');
  await writeFile(join(f.source, 'dist/assets/app.js'), "const seed = 'published test fixture seed';");
  const { verifyBrowserBuild } = await exporter();
  assert.equal(typeof verifyBrowserBuild, 'function');
  await assert.rejects(verifyBrowserBuild(f.source), /Signer material/);
  await writeFile(join(f.source, 'dist/assets/app.js'), 'console.log("read-only evidence")');
  assert.equal((await verifyBrowserBuild(f.source)).files, 2);
});
test('omits non-allowlisted browser-run metadata from a curated media tree', async t => {
  const f = await fixture(t);
  await mkdir(join(f.source, 'public'));
  await writeFile(join(f.source, 'public/scene.png'), 'public pixels');
  await writeFile(join(f.source, 'public/.last-run.json'), '{"metadata":"local only"}');
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'public', recursive: true, extensions: ['.png'] }] });
  assert.deepEqual(manifest.files.map((item: { path: string }) => item.path), ['public/scene.png']);
});
test('manifest verification rejects a symlink even when its bytes still match', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  const { exportRelease, verifyRelease } = await exporter();
  await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  const { symlink } = await import('node:fs/promises');
  await rm(join(f.destination, 'README.md'));
  await symlink(join(f.source, 'README.md'), join(f.destination, 'README.md'));
  await assert.rejects(verifyRelease(f.destination), /Symlink/);
});
test('manifest records explicit local-only gates, content identity and absent optional inputs', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }, { path: 'unwritten.md', optional: true }] });
  assert.equal(manifest.fileCount, 1);
  assert.equal(manifest.totalBytes, 3);
  assert.equal(manifest.contentSha256.length, 64);
  assert.deepEqual(manifest.absentOptional, ['unwritten.md']);
  assert.equal(manifest.ownerGates.licenseSelection, true);
  assert.equal(manifest.ownerGates.publicationApproval, true);
  assert.equal(manifest.checks.hygiene.status, 'passed');
});
test('verification rejects altered manifest totals rather than trusting a declared count', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  const { exportRelease, verifyRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  manifest.fileCount = 999;
  await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyRelease(f.destination), /Manifest summary mismatch/);
});
test('refuses a pre-existing destination without changing its sentinel', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  await mkdir(f.destination);
  await writeFile(join(f.destination, 'sentinel'), 'keep');
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'README.md' }] }), /Destination already exists/);
  assert.equal(await readFile(join(f.destination, 'sentinel'), 'utf8'), 'keep');
});
test('reports excluded strategy references without exporting them to repair links', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), '[private plan](research/strategy/PLAN.md)');
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.deepEqual(manifest.checks.privateReferences, [{ file: 'README.md', line: 1, reference: 'research/strategy/PLAN.md' }]);
});
test('includes public facts limits and briefing but excludes root history and harness files', async t => {
  const f = await fixture(t);
  const include = ['README.md', 'package.json', 'package-lock.json', 'FACTS.md', 'LIMITS.md', 'CLAIMS.md', 'docs/build/BRIEFING.md'];
  for (const path of [...include, 'CONTEXT.md']) {
    await mkdir(join(f.source, path, '..'), { recursive: true });
    await writeFile(join(f.source, path), 'public or excluded source');
  }
  const { exportRelease } = await exporter();
  const manifest = await exportRelease(f);
  const paths = manifest.files.map((item: { path: string }) => item.path);
  for (const path of include) assert(paths.includes(path), `omitted ${path}`);
  assert(!paths.includes('CONTEXT.md'));
  assert(!paths.includes('AGENTS.md'));
});
test('includes curated release documentation while excluding root release archives', async t => {
  const f = await fixture(t);
  await mkdir(join(f.source, 'docs/release'), { recursive: true });
  await writeFile(join(f.source, 'docs/release/README.md'), '# Local release');
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'docs/release', recursive: true }] });
  assert.equal(manifest.files[0].path, 'docs/release/README.md');
});
test('selects the alternate film master inputs and manifest without intermediate media', async t => {
  const f = await fixture(t);
  const include = ['README.md', 'package.json', 'package-lock.json', 'docs/media/standby-judge-film.mp4', 'docs/media/standby-film/manifest.json', 'docs/media/standby-film/need.png', 'docs/media/standby-film/bargain.png', 'docs/media/standby-film/wallet-demo.png', 'docs/media/standby-film/wallet-demo-capture.json', 'scripts/render-submission-film.py', 'docs/build/VIDEO-CLARITY.md'];
  const exclude = ['docs/media/standby-film/00-need.mp4', 'docs/media/standby-film/02-overlay.png'];
  for (const path of [...include, ...exclude]) { await mkdir(join(f.source, path, '..'), { recursive: true }); await writeFile(join(f.source, path), 'sample'); }
  const { exportRelease } = await exporter();
  const manifest = await exportRelease(f);
  const paths = manifest.files.map((item: { path: string }) => item.path);
  for (const path of include) assert(paths.includes(path), `omitted ${path}`);
  for (const path of exclude) assert(!paths.includes(path));
});

for (const extra of ['secret.key', 'private-notes']) {
  test(`verification refuses unlisted ${extra} in an otherwise valid export`, async t => {
    const f = await fixture(t);
    await writeFile(join(f.source, 'README.md'), 'abc');
    const { exportRelease, verifyRelease } = await exporter();
    await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
    if (extra === 'private-notes') await mkdir(join(f.destination, extra));
    else await writeFile(join(f.destination, extra), 'unlisted content');
    await assert.rejects(verifyRelease(f.destination), /Unlisted release (?:file|directory)/);
  });
}

const metadataFields = ['status', 'ownerGates', 'allowlist', 'absentOptional', 'checks', 'schemaVersion', 'metadataSha256'];
for (const field of metadataFields) {
  test(`verification refuses tampered manifest metadata: ${field}`, async t => {
    const f = await fixture(t);
    await writeFile(join(f.source, 'README.md'), 'abc');
    const { exportRelease, verifyRelease } = await exporter();
    const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
    const changes: Record<string, unknown> = {
      status: 'PUBLISHED', ownerGates: {}, allowlist: [], absentOptional: ['invented.md'],
      checks: { hygiene: 'failed', relativeLinks: [], privateReferences: [] }, schemaVersion: 999,
      metadataSha256: '0'.repeat(64),
    };
    manifest[field] = changes[field];
    await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify(manifest));
    await assert.rejects(verifyRelease(f.destination), /Manifest metadata mismatch/);
  });
}
async function rehashMetadata(manifest: Record<string, unknown>) {
  const { createHash } = await import('node:crypto');
  const { metadataSha256: _digest, ...body } = manifest;
  const canonical = JSON.stringify(body, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  manifest.metadataSha256 = createHash('sha256').update(canonical).digest('hex');
}
test('verification refuses rehashed owner-gate closure in a local-only artifact', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'abc');
  const { exportRelease, verifyRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  manifest.ownerGates.licenseSelection = false;
  await rehashMetadata(manifest);
  await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyRelease(f.destination), /Manifest metadata mismatch/);
});
test('verification recomputes link findings instead of trusting a rehashed clean report', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), '[missing](docs/absent.md)');
  const { exportRelease, verifyRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.equal(manifest.checks.relativeLinks.length, 1);
  manifest.checks.relativeLinks = [];
  await rehashMetadata(manifest);
  await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify(manifest));
  await assert.rejects(verifyRelease(f.destination), /Manifest metadata mismatch/);
});

test('bounded hygiene policy rejects a commonly named assigned secret', async t => {
  const f = await fixture(t);
  const text = ['sec', 'ret', ' = ', JSON.stringify('12345678')].join('');
  await writeFile(join(f.source, 'README.md'), text);
  const { exportRelease } = await exporter();
  await assert.rejects(exportRelease({ ...f, allowlist: [{ path: 'README.md' }] }), /Sensitive content/);
});
test('bounded hygiene report names its policy and actual inspected-file count', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'public');
  const { exportRelease } = await exporter();
  const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
  assert.deepEqual(manifest.checks.hygiene, {
    policy: 'selected-credential-and-personal-path-patterns-v1', status: 'passed', scannedFiles: 1,
  });
});
for (const kind of ['sensitive content', 'key filename']) {
  test(`bounded hygiene verification rescans a rehashed payload: ${kind}`, async t => {
    const f = await fixture(t);
    await writeFile(join(f.source, 'README.md'), 'abc');
    const { exportRelease, verifyRelease } = await exporter();
    const manifest = await exportRelease({ ...f, allowlist: [{ path: 'README.md' }] });
    const { createHash } = await import('node:crypto');
    const file = manifest.files[0];
    const bytes = Buffer.from(kind === 'key filename' ? 'abc' : ['-----BEGIN', 'PRIVATE KEY-----'].join(' '));
    await rm(join(f.destination, file.path));
    if (kind === 'key filename') file.path = 'archive.key';
    await writeFile(join(f.destination, file.path), bytes);
    file.bytes = bytes.length;
    file.sha256 = createHash('sha256').update(bytes).digest('hex');
    manifest.totalBytes = bytes.length;
    manifest.contentSha256 = createHash('sha256').update(JSON.stringify(manifest.files)).digest('hex');
    await rehashMetadata(manifest);
    await writeFile(join(f.destination, 'release-manifest.json'), JSON.stringify(manifest));
    await assert.rejects(verifyRelease(f.destination), /Sensitive content|Forbidden release path/);
  });
}

test('explicit source approval includes MIT but never claims verified remote publication', async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, 'README.md'), 'public');
  await writeFile(join(f.source, 'LICENSE'), await readFile(resolve(import.meta.dirname, '../LICENSE')));
  const { exportRelease, verifyRelease } = await exporter();
  const manifest = await exportRelease({ ...f, sourcePublicationApproved: true, allowlist: [{ path: 'README.md' }, { path: 'LICENSE' }] });
  assert.equal(manifest.schemaVersion, 3);
  assert.equal(manifest.status, 'SOURCE_PUBLICATION_APPROVED_NOT_PUBLISHED');
  assert.deepEqual(manifest.ownerGates, { licenseSelection: false, publicationApproval: false, videoHosting: true, hackathonSubmission: true, mainnetDeployment: true });
  assert.deepEqual(manifest.publication, { license: 'MIT', sourcePublicationApproved: true, remoteVerified: false });
  await verifyRelease(f.destination);
});
