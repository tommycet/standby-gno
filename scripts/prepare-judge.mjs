import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { JUDGE_HASHES } from '../apps/web/judge-release.ts';
const root = resolve(import.meta.dirname,'..');
const files = [
  ['research/final-qa/flow-evidence-onyx.json','flow-evidence-onyx.json',JUDGE_HASHES.flow],
  ['research/final-qa/public-deployment/verification.json','verification.json',JUDGE_HASHES.verification],
];
const output = resolve(root,'apps/web/public/evidence');
await mkdir(output,{recursive:true});
for (const [source,name,expected] of files) {
  const input = resolve(root,source), raw = await readFile(input);
  if (createHash('sha256').update(raw).digest('hex') !== expected) throw Error(`Canonical artifact changed: ${source}`);
  await copyFile(input,resolve(output,name));
  console.log(`Staged pinned archive ${name}`);
}
