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
  for (const required of [/two Gno realms/i, /settle exact terms/i, /source dates stay fixed/i]) {
    assert.match(caption, required, 'opening action must explain the Gno mechanism in product language');
  }
  return caption;
}

test('opening action explains the product and names its Gno implementation', () => {
  openingContribution(readFileSync('apps/web/Judge.tsx', 'utf8'));
});

test('synthetic only: the placement oracle accepts a complete caption and rejects omissions or a footer-only contribution', () => {
  const sentence = 'Two Gno realms settle exact terms while source dates stay fixed.';
  const fixture = (caption: string, footer = '') => '<div className="j-intro-copy"><div className="j-hero-action"><button>See the recorded exchange</button><span>' + caption + '</span></div><footer>' + footer + '</footer></div>';
  assert.equal(openingContribution(fixture(sentence)), sentence);
  for (const omitted of ['Two Gno realms', 'settle exact terms', 'source dates stay fixed']) {
    assert.throws(() => openingContribution(fixture(sentence.replace(omitted, ''))), assert.AssertionError, omitted);
  }
  assert.throws(() => openingContribution(fixture('One real run. Five inspectable checkpoints.', sentence)), assert.AssertionError);
});
