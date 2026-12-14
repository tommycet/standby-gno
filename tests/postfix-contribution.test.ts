import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Source presence and placement only; the browser regression checks rendered visibility.
function openingContribution(source: string) {
  const actions = [...source.matchAll(/<div className="j-hero-action">([\s\S]*?)<\/div>/g)];
  assert.equal(actions.length, 1, 'one opening action must carry the contribution');
  const action = actions[0];
  const intro = source.indexOf('<div className="j-intro-copy">');
  assert.ok(intro >= 0 && intro < action.index!, 'contribution belongs in the opening intro');
  assert.match(action[1], /<button\b[^>]*>[\s\S]*?See the recorded exchange[\s\S]*?<\/button>/, 'caption must accompany the opening CTA');
  const captions = [...action[1].matchAll(/<span>([^<]*)<\/span>/g)];
  assert.equal(captions.length, 1, 'one plain caption must sit beside the CTA');
  const caption = captions[0][1].replace(/\s+/g, ' ').trim();
  for (const required of [/two team-authored Gno realms/i, /\bstandby_source\b/, /\bstandby\b/, /native custody/i, /exact three-party settlement/i]) {
    assert.match(caption, required, 'opening action must name both authored realms and their specific contribution');
  }
  return caption;
}

test('opening action identifies both authored Gno realms, native custody and exact three-party settlement', () => {
  openingContribution(readFileSync('apps/web/Judge.tsx', 'utf8'));
});

test('synthetic only: the placement oracle accepts a complete caption and rejects omissions or a footer-only contribution', () => {
  const sentence = 'Two team-authored Gno realms, standby_source and standby, compose native custody and exact three-party settlement.';
  const fixture = (caption: string, footer = '') => '<div className="j-intro-copy"><div className="j-hero-action"><button>See the recorded exchange</button><span>' + caption + '</span></div><footer>' + footer + '</footer></div>';
  assert.equal(openingContribution(fixture(sentence)), sentence);
  for (const omitted of ['Two team-authored Gno realms', 'standby_source', 'standby,', 'native custody', 'exact three-party settlement']) {
    assert.throws(() => openingContribution(fixture(sentence.replace(omitted, ''))), assert.AssertionError, omitted);
  }
  assert.throws(() => openingContribution(fixture('One real run. Five inspectable checkpoints.', sentence)), assert.AssertionError);
});
