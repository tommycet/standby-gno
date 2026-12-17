import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';


// No repository walk, git history, private research, existing runtime state or installed tools.
export const RELEASE_ALLOWLIST = [
  ...['README.md', 'package.json', 'package-lock.json'].map(path => ({ path })),
  { path: 'scripts/test-e2e.mjs', optional: true },
  ...['LICENSE', 'FACTS.md', 'LIMITS.md', 'CLAIMS.md', 'tsconfig.json', 'vite.config.ts', 'playwright.config.ts', 'chain/README.md', 'chain/gnowork.toml'].map(path => ({ path, optional: true })),
  { path: 'apps/web', recursive: true, optional: true, extensions: ['.ts', '.tsx', '.mjs', '.css', '.html', '.json', '.png', '.svg', '.webp', '.mp4', '.webm', '.woff2'] },
  ...['server', 'shared', 'tests'].map(path => ({ path, recursive: true, optional: true, extensions: ['.ts', '.mjs', '.json'] })),
  ...['chain/standby', 'chain/standby_source'].map(path => ({ path, recursive: true, optional: true, extensions: ['.gno', '.toml'] })),
  ...['aggregate-bound-green', 'aggregate-bound-red', 'final-tests', 'exchange-green', 'exchange-isolated', 'origination-green', 'source-pool-green', 'source-pool-red'].map(name => ({ path: `chain/evidence/${name}.txt`, optional: true })),
  ...['dev', 'native', 'chain', 'onyx', 'test-chain', 'toolchain', 'verify-evidence', 'export-release', 'prepare-judge', 'analyze-economics', 'verify-source-port'].map(name => ({ path: `scripts/${name}.mjs`, optional: true })),
  ...['CONTRACT', 'DEMO', 'VERIFICATION', 'SUBMISSION', 'BRIEFING', 'VIDEO-CLARITY'].map(name => ({ path: `docs/build/${name}.md`, optional: true })),
  ...['docs/media/standby-judge-film.mp4', 'docs/media/standby-film/manifest.json', 'docs/media/standby-film/need.png', 'docs/media/standby-film/bargain.png', 'docs/media/standby-film/wallet-demo.png', 'docs/media/standby-film/wallet-demo-capture.json', 'scripts/render-submission-film.py'].map(path => ({ path, optional: true })),
  { path: 'docs/release', recursive: true, optional: true, extensions: ['.md', '.txt'] },
  ...['flow-evidence.json', 'flow-evidence-onyx.json', 'flow-evidence-onyx-continuation.json', 'chain-tests.txt', 'onyx-interrupted-checkpoints.json', 'onyx-reward-checkpoints.json', 'standby-captioned-demo.mp4'].map(name => ({ path: `research/final-qa/${name}`, optional: true })),
  ...['local-browser', 'onyx-browser', 'onyx-interrupted-browser', 'onyx-reward-interruption-browser'].map(name => ({ path: `research/final-qa/${name}`, recursive: true, optional: true, extensions: ['.png', '.webm'] })),
  ...['verification.json', 'package-manifest.json', 'config.json', 'standby-initial-state.json', 'standby_source-initial-state.json'].map(name => ({ path: `research/final-qa/public-deployment/${name}`, optional: true })),
  { path: 'research/final-qa/public-deployment/blocks', recursive: true, optional: true, extensions: ['.json'] },
  { path: 'research/final-qa/public-deployment/packages', recursive: true, optional: true, extensions: ['.gno', '.toml'] },
  ...['render.py', 'edit-manifest.json', 'paid.png', 'reward-paid.png', 'reward-receipt.png'].map(name => ({ path: `research/final-qa/video-edit/${name}`, optional: true })),
  { path: 'research/build/runtime/onyx-status.json', optional: true },
  { path: 'research/build/skills/mattpocock/LICENSE', optional: true },
  { path: 'research/build/skills/mattpocock/PROVENANCE.json', optional: true },
];

export async function exportRelease({ source, destination, allowlist = RELEASE_ALLOWLIST, sourcePublicationApproved = false }) {
  if (typeof sourcePublicationApproved !== 'boolean') throw new Error('Explicit boolean source publication approval required');
  for (const { path } of allowlist) validatePath(path);
  source = resolve(source);
  destination = resolve(destination);
  if (source === destination || destination.startsWith(source + sep) || source.startsWith(destination + sep)) throw new Error('Destination must be separate from source');
  await assertPhysical(source);
  await assertPhysical(dirname(destination));
  let destinationExists = false;
  try { await lstat(destination); destinationExists = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (destinationExists) throw new Error('Destination already exists; choose a fresh directory');
  const files = [];
  const pending = [];
  const absentOptional = [];
  async function copy(path, recursive, extensions) {
    assertPublicPath(path);
    const input = join(source, path);
    let cursor = source;
    for (const part of path.split('/')) {
      cursor = join(cursor, part);
      if ((await lstat(cursor)).isSymbolicLink()) throw new Error(`Symlink refused: ${path}`);
    }
    const info = await lstat(input);
    if (info.isDirectory()) {
      if (!recursive) throw new Error(`Not a file: ${path}`);
      for (const entry of (await readdir(input, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        if (!entry.isDirectory() && extensions && !extensions.some(ext => entry.name.endsWith(ext))) continue;
        await copy(`${path}/${entry.name}`, true, extensions);
      }
    } else {
      if (extensions && !extensions.some(ext => path.endsWith(ext))) return;
      const bytes = await readFile(input);
      assertPublicContent(bytes, path);
      pending.push({ path, bytes });
      files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  for (const rule of allowlist) {
    try { await lstat(join(source, rule.path)); }
    catch (error) { if (error.code === 'ENOENT' && rule.optional) { absentOptional.push(rule.path); continue; } throw error; }
    await copy(rule.path, rule.recursive, rule.extensions);
  }
  if (sourcePublicationApproved) {
    const license = pending.find(file => file.path === 'LICENSE');
    if (!license) throw new Error('Approved source export requires included MIT LICENSE');
    assertMitLicense(license.bytes);
  }
  await mkdir(destination);
  for (const { path, bytes } of pending) {
    const output = join(destination, path);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, bytes, { flag: 'wx', mode: 0o644 });
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const checks = { hygiene: hygieneReport(files.length), relativeLinks: await checkRelativeLinks(destination, files.map(file => file.path)), privateReferences: await checkPrivateReferences(destination, files.map(file => file.path)) };
  const manifest = {
    schemaVersion: sourcePublicationApproved ? 3 : 2,
    status: sourcePublicationApproved ? 'SOURCE_PUBLICATION_APPROVED_NOT_PUBLISHED' : 'LOCAL_ONLY_NOT_PUBLISHED',
    ownerGates: sourcePublicationApproved ? approvedSourceGates() : { licenseSelection: true, publicationApproval: true, videoHosting: true, hackathonSubmission: true },
    ...(sourcePublicationApproved ? { publication: approvedPublication() } : {}),
    fileCount: files.length,
    totalBytes: files.reduce((total, file) => total + file.bytes, 0),
    contentSha256: createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    allowlist, absentOptional, checks, files,
  };
  manifest.metadataSha256 = metadataDigest(manifest);
  await writeFile(join(destination, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
export async function verifyRelease(destination) {
  await assertPhysical(resolve(destination));
  const manifest = JSON.parse(await readFile(join(destination, 'release-manifest.json'), 'utf8'));
  if (!manifest || !Array.isArray(manifest.files)) throw new Error('Invalid manifest files');
  for (const file of manifest.files) validatePath(file.path);
  await verifyReleaseInventory(destination, manifest.files.map(file => file.path));
  for (const file of manifest.files) {
    validatePath(file.path);
    assertPublicPath(file.path);
    await assertPhysical(dirname(join(destination, file.path)));
    if ((await lstat(join(destination, file.path))).isSymbolicLink()) throw new Error('Symlink in manifest file');
    const bytes = await readFile(join(destination, file.path));
    assertPublicContent(bytes, file.path);
    if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`Manifest mismatch: ${file.path}`);
  }
  if (manifest.fileCount !== manifest.files.length || manifest.totalBytes !== manifest.files.reduce((total, file) => total + file.bytes, 0) || manifest.contentSha256 !== createHash('sha256').update(JSON.stringify(manifest.files)).digest('hex')) throw new Error('Manifest summary mismatch');
  const openGates = { licenseSelection: true, publicationApproval: true, videoHosting: true, hackathonSubmission: true };
  const legacy = manifest.schemaVersion === 2 && manifest.status === 'LOCAL_ONLY_NOT_PUBLISHED' && canonicalJson(manifest.ownerGates) === canonicalJson(openGates) && manifest.publication === undefined;
  const approved = manifest.schemaVersion === 3 && manifest.status === 'SOURCE_PUBLICATION_APPROVED_NOT_PUBLISHED' && canonicalJson(manifest.ownerGates) === canonicalJson(approvedSourceGates()) && canonicalJson(manifest.publication) === canonicalJson(approvedPublication());
  if ((!legacy && !approved) || typeof manifest.metadataSha256 !== 'string' || manifest.metadataSha256 !== metadataDigest(manifest)) throw new Error('Manifest metadata mismatch');
  if (approved) {
    if (!manifest.files.some(file => file.path === 'LICENSE')) throw new Error('Approved source export requires included MIT LICENSE');
    assertMitLicense(await readFile(join(destination, 'LICENSE')));
  }
  const paths = manifest.files.map(file => file.path);
  const observedChecks = { hygiene: hygieneReport(manifest.files.length), relativeLinks: await checkRelativeLinks(destination, paths), privateReferences: await checkPrivateReferences(destination, paths) };
  if (canonicalJson(manifest.checks) !== canonicalJson(observedChecks)) throw new Error('Manifest metadata mismatch: recomputed checks differ');
  return manifest;
}
function approvedSourceGates() { return { licenseSelection: false, publicationApproval: false, videoHosting: true, hackathonSubmission: true, mainnetDeployment: true }; }
function approvedPublication() { return { license: 'MIT', sourcePublicationApproved: true, remoteVerified: false }; }
function assertMitLicense(bytes) {
  const text = bytes.toString('utf8').replace(/\r\n/g, '\n');
  const [header, copyright, ...body] = text.split('\n\n');
  const normalize = value => value.replace(/\s+/g, ' ').trim();
  const expected = "Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n";
  if (header !== 'MIT License' || !/^Copyright \(c\) .+/.test(copyright ?? '') || normalize(body.join('\n\n')) !== normalize(expected)) throw new Error('Approved source export requires complete MIT LICENSE');
}
function canonicalJson(value) {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}
function metadataDigest(manifest) {
  const { metadataSha256: _digest, ...body } = manifest;
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}
async function checkRelativeLinks(root, paths) {
  const issues = [];
  const known = new Set(paths);
  for (const path of paths.filter(p => p.endsWith('.md'))) {
    const text = (await readFile(join(root, path), 'utf8')).replace(/```[\s\S]*?```/g, '');
    const links = [...text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)|^\s*\[[^\]]+\]:\s*(\S+)|(?:href|src)=["']([^"']+)["']/gm)];
    for (const match of links) {
      const target = (match[1] || match[2] || match[3]).replace(/^<|>$/g, '').split(/\s+["']/)[0];
      if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
      let relative;
      try { relative = decodeURIComponent(target.split(/[?#]/)[0]); } catch { issues.push({ file: path, target, kind: 'malformed' }); continue; }
      const resolved = join(dirname(path), relative).replaceAll('\\', '/');
      const privateRef = /(?:^|\/)(?:\.local|\.toolchains|\.git|\.scratch|\.memdoor|\.learnings|keys)(?:\/|$)/.test(relative) || /^\/(?:root|home|Users)\//.test(relative);
      if (privateRef || resolved === '..' || resolved.startsWith('../')) issues.push({ file: path, target, kind: 'private' });
      else if (!known.has(resolved) && !paths.some(p => p.startsWith(resolved.replace(/\/$/, '') + '/'))) issues.push({ file: path, target, kind: 'missing' });
    }
  }
  return issues;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: { source: { type: 'string' }, out: { type: 'string' }, check: { type: 'string' }, 'strict-links': { type: 'boolean' }, 'check-build': { type: 'string' }, 'source-publication-approved': { type: 'boolean' } }, strict: true });
    if (values['check-build']) { console.log(JSON.stringify(await verifyBrowserBuild(resolve(values['check-build'])))); }
    else {
    const manifest = values.check
      ? await verifyRelease(resolve(values.check))
      : await exportRelease({ source: resolve(values.source ?? join(import.meta.dirname, '..')), sourcePublicationApproved: values['source-publication-approved'] ?? false, destination: resolve(values.out ?? (() => { throw new Error('Supply --out <fresh separate directory> or --check <export>'); })()) });
    console.log(JSON.stringify({ status: manifest.status, verified: Boolean(values.check), files: manifest.files.length, relativeLinkIssues: manifest.checks.relativeLinks.length }));
    if (values['strict-links'] && manifest.checks.relativeLinks.length) process.exitCode = 2;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
async function assertPhysical(path) {
  const parent = dirname(path);
  if (parent !== path) await assertPhysical(parent);
  const info = await lstat(path);
  if (info.isSymbolicLink()) throw new Error('Symlink root or ancestor refused');
  if (!info.isDirectory()) throw new Error('Expected a physical directory');
}
function validatePath(path) {
  if (typeof path !== 'string' || !path || path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..') || /[\x00-\x1f\x7f]/.test(path)) throw new Error('Unsafe release path');
}
export async function verifyBrowserBuild(root) {
  const native = await readFile(join(root, 'scripts/native.mjs'), 'utf8');
  const seed = native.match(/publicTestSeed\s*=\s*['"]([^'"]+)['"]/)?.[1];
  const files = [];
  async function walk(path) {
    for (const name of (await readdir(path)).sort()) {
      const absolute = join(path, name);
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error('Symlink in browser build');
      if (info.isDirectory()) await walk(absolute);
      else {
        const text = (await readFile(absolute)).toString('utf8');
        if ((seed && text.includes(seed)) || /publicTestSeed|insecure-password-stdin|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(text)) throw new Error('Signer material in browser build');
        files.push(absolute);
      }
    }
  }
  await walk(join(root, 'dist'));
  if (!files.length) throw new Error('Missing browser build');
  return { files: files.length, signerMaterial: false };
}
async function checkPrivateReferences(root, paths) {
  const references = [];
  for (const file of paths.filter(path => path.endsWith('.md'))) {
    const lines = (await readFile(join(root, file), 'utf8')).split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/(?:research\/(?:strategy|standby-debate|final-winning-flow|winning-case|competition-review|standby-perspectives)\/[^\s\x60)<>]+|\.(?:local|memdoor|scratch|learnings|toolchains)(?:\/[^\s\x60)<>]*)?)/g)) references.push({ file, line: index + 1, reference: match[0] });
    });
  }
  return references;
}
async function verifyReleaseInventory(root, paths) {
  const allowedFiles = new Set(['release-manifest.json', ...paths]);
  const allowedDirectories = new Set();
  for (const path of paths) {
    let parent = dirname(path);
    while (parent !== '.') {
      allowedDirectories.add(parent);
      parent = dirname(parent);
    }
  }
  async function inspect(relative = '') {
    for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`Symlink in release: ${path}`);
      if (entry.isDirectory()) {
        if (!allowedDirectories.has(path)) throw new Error(`Unlisted release directory: ${path}`);
        await inspect(path);
      } else if (!entry.isFile() || !allowedFiles.has(path)) {
        throw new Error(`Unlisted release file: ${path}`);
      }
    }
  }
  await inspect();
}

function assertPublicPath(path) {
  if (path.split('/')[0] === 'release' || path.split('/').some(part => /^(?:\..*|node_modules|dist|keys?|keyhome|credentials?|secrets?|id_rsa|id_ed25519)$/i.test(part)) || /\.(?:pem|key|p12|pfx|db|sqlite)$/i.test(path)) throw new Error(`Forbidden release path: ${path}`);
}
function assertPublicContent(bytes, path) {
  const text = bytes.toString('utf8');
  if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(text) || /\/(?:root|home|Users)\/[\w.-]+/.test(text) || /[A-Za-z]:\\Users\\/.test(text) || /(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16})/.test(text) || /(?:mnemonic|private[_ -]?key|api[_ -]?key|access[_ -]?token|password|client[_ -]?secret|secret)\s*[=:]\s*["'`][^"'`\r\n]{8,}["'`]/i.test(text)) throw new Error(`Sensitive content: ${path}`);
}
function hygieneReport(scannedFiles) {
  return { policy: 'selected-credential-and-personal-path-patterns-v1', status: 'passed', scannedFiles };
}
