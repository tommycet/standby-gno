import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { realmPackageAddress } from '../shared/realm-address.ts';

test('realm address matches canonical local and Onyx source depositor vectors', () => {
  const vectors = [
    ['gno.land/r/standby', 'g1gtty4r5a4k9czecne8uz3lh775jeakjr9kwtr7'],
    ['gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/standby', 'g13erc4wyrftlxu499v80au528h7vs82l66273s9'],
    ['gno.land/r/another_namespace/nested-123', 'g1u4gst079pg4r9hz8fh2m7py4r4x9r7gm8ma40w'],
    ['gno.land/r/gnoland/faucet', 'g1ttrq7mp4zy6dssnmgyyktnn4hcj3ys8xhju0n7'],
    ['gno.land/r/demo/tamagotchi', 'g1a3tu874agjlkrpzt9x90xv3uzncapcn959yte4'],
  ];
  for (const [path, address] of vectors) assert.equal(realmPackageAddress(path), address);
  for (const file of ['flow-evidence.json', 'flow-evidence-onyx.json']) {
    const flow = JSON.parse(readFileSync(new URL(`../research/final-qa/${file}`, import.meta.url), 'utf8'));
    const snapshot = flow.beforeExchange;
    const expected = realmPackageAddress(snapshot.network.realmPath);
    for (const deposit of snapshot.source.deposits) assert.equal(deposit.depositor, expected);
    assert.notEqual(snapshot.accounts.bob, expected);
    assert.notEqual(snapshot.realm.feeRecipient, expected);
    assert.notEqual(realmPackageAddress(`${snapshot.network.realmPath}/other`), expected);
  }
});

test('realm address refuses unsupported path forms instead of guessing run addressing', () => {
  for (const path of ['', 'gno.run/g1abc', 'gno.land/e/g1abc/run', 'gno.land/p/standby',
    'gno.land/r/../standby', 'gno.land/r/standby/..', 'gno.land/r/standby/',
    'gno.land/r//standby', 'gno.land/r/Standby', 'gno.land/r/standby#child',
    'gno.land/r/standby%2fother', 'gno.land/r/standby__other', 'https://gno.land/r/standby',
    'other.land/r/standby', 'gno.land/r/standby_test', 'gno.land/r/standby\n']) {
    assert.throws(() => realmPackageAddress(path), /unsupported realm path/i, JSON.stringify(path));
  }
});
