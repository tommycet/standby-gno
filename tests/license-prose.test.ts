import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('release prose records approved MIT application licensing and verified public source publication', async () => {
  const [license, publication, attribution, briefing] = await Promise.all([
    'LICENSE', 'docs/release/PUBLICATION.md', 'docs/release/ATTRIBUTION.md', 'docs/build/BRIEFING.md',
  ].map(path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')));
  assert.match(license, /^MIT License\n/);
  assert.match(publication, /explicitly owner-approved on December 12, 2026/);
  for (const [name, text] of [['ATTRIBUTION', attribution], ['BRIEFING', briefing]]) {
    assert.match(text, /owner-approved MIT/i, `${name}: application license approval must be clear`);
    assert.match(text, /source publication (?:was |is )?approved/i, `${name}: source approval must be clear`);
    assert.doesNotMatch(text, /remote publication\/access (?:is )?not yet verified/i, `${name}: publication status must not be stale`);
    assert.doesNotMatch(text, /no project-wide MIT|must choose the project license|source license\/publication approval/i, `${name}: stale approval gate`);
  }
  assert.match(attribution, /published to the public repository/i);
  assert.match(briefing, /public repository was verified from a signed-out clone/i);
  assert.match(attribution, /not an MIT dependency/);
  assert.match(attribution, /not a legal clearance/);
  assert.match(attribution, /GNO-LICENSE-NOTICE\.txt/);
  assert.match(attribution, /THIRD-PARTY-LICENSES\.txt/);
  assert.match(briefing, /upstream Gno and dependency terms and notices/i);
  assert.match(briefing, /local 90-second film and timed captions are ready/);
  assert.match(briefing, /actual entry confirmation/);
});
