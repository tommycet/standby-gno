import assert from 'node:assert/strict';
import test from 'node:test';
import { RELEASE_ALLOWLIST } from '../scripts/export-release.mjs';
test('clean source release includes the required judge evidence build script',()=>{
 assert.ok(RELEASE_ALLOWLIST.some((entry:{path:string})=>entry.path==='scripts/prepare-judge.mjs'),'required judge staging script must be exported');
});
