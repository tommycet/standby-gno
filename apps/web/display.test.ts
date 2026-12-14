import assert from 'node:assert/strict';
import test from 'node:test';
import { displayFor } from './display.ts';

test('local default preserves GNOT and existing narrative text', () => {
  const local = displayFor({ environment: 'local', signerMode: 'local-test-keys' });
  assert.equal(local.denom, 'GNOT');
  assert.equal(local.money('65000000'), '65');
  assert.equal(local.exactMoney('100001'), '0.100001');
  assert.equal(local.story('65'), '65');
  assert.equal(local.signerLabel, 'local test key');
});

test('testnet milli display preserves exact integer ugnot and names every story unit', () => {
  const publicDemo = displayFor({ environment: 'testnet', signerMode: 'testnet-demo-keys', displayDenom: 'mGNOT' });
  assert.equal(publicDemo.denom, 'mGNOT');
  assert.equal(publicDemo.money('65000'), '65');
  assert.equal(publicDemo.money('2000'), '2');
  assert.equal(publicDemo.exactMoney('100'), '0.100000');
  assert.equal(publicDemo.exactMoney('101'), '0.101000');
  assert.equal(publicDemo.exactMoney('1600'), '1.600000');
  assert.equal(publicDemo.money('1'), '0.001');
  assert.equal(publicDemo.money('-1000'), '-1');
  assert.equal(publicDemo.story('65'), '65 mGNOT');
  assert.equal(publicDemo.signerLabel, 'testnet demo key');
});

test('simultaneous network formatters are immutable and never switch each other', () => {
  const local = displayFor({ environment: 'local', signerMode: 'local-test-keys', displayDenom: 'GNOT' });
  const publicDemo = displayFor({ environment: 'testnet', signerMode: 'testnet-demo-keys', displayDenom: 'mGNOT' });
  assert.equal(local.money('1000'), '0.001');
  assert.equal(publicDemo.money('1000'), '1');
  assert.equal(local.money('1000'), '0.001');
  assert.equal(local.story('65'), '65');
});
