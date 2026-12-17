import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import {
  ONYX, amountLimit, buildMessage, buildTransaction, findOwnedDeposit,
  isFreshBlockTime, isPendingWalletAction, parsePrincipal, readLiveChain,
  validAddress, validDepositId, walletRequestRejected, walletResponseOk,
} from '../apps/web/wallet-demo.ts';

const wallet = 'g1' + 'a'.repeat(38);

test('deposit call binds caller, exact principal and release time to Onyx', () => {
  const transaction = buildTransaction(wallet, { kind: 'originate', principal: '50000', releaseAt: '1800000000' });
  assert.deepEqual(transaction.networkInfo, { chainId: 'onyx-1', rpcUrl: ONYX.rpcUrl });
  assert.equal(transaction.messages.length, 1);
  assert.deepEqual(transaction.messages[0], {
    type: '/vm.m_call',
    value: { caller: wallet, func: 'Originate', send: '50000ugnot', pkg_path: ONYX.exchangePath, args: ['50000', '1800000000'] },
  });
});

test('claim calls contain the selected deposit and never attach principal', () => {
  const principal = buildMessage(wallet, { kind: 'claim-principal', depositId: 'deposit-7' });
  assert.equal(principal.value.func, 'ClaimPrincipal');
  assert.deepEqual(principal.value.args, ['deposit-7']);
  assert.equal(principal.value.send, '');
  const reward = buildMessage(wallet, { kind: 'claim-reward', depositId: 'deposit-7' });
  assert.equal(reward.value.func, 'ClaimReward');
  assert.equal(reward.value.send, '');
});

test('wallet call construction rejects malformed addresses, ids and release values', () => {
  assert.equal(validAddress(wallet), true);
  assert.equal(validAddress('g1bad'), false);
  assert.equal(validDepositId('deposit-7'), true);
  assert.equal(validDepositId('deposit-0'), false);
  assert.throws(() => buildMessage('g1bad', { kind: 'claim-principal', depositId: 'deposit-7' }), /valid Gno wallet/);
  assert.throws(() => buildMessage(wallet, { kind: 'claim-reward', depositId: 'deposit-0' }), /deposit id is invalid/);
  assert.throws(() => buildMessage(wallet, { kind: 'originate', principal: '1', releaseAt: '0' }), /future release time/);
});

test('principal input respects the live reward reserve and integer bounds', () => {
  assert.equal(amountLimit('3000'), 60000n);
  assert.equal(amountLimit('invalid'), 0n);
  assert.equal(parsePrincipal('60000', '3000'), '60000');
  assert.throws(() => parsePrincipal('60001', '3000'), /reward reserve cannot cover/);
  for (const value of ['0', '-1', '1.5', '01', '1e3']) assert.throws(() => parsePrincipal(value, '3000'));
});

test('wallet response requires both success status and zero code', () => {
  assert.equal(walletResponseOk({ status: 'success', code: 0 }), true);
  assert.equal(walletResponseOk({ status: 'success', code: 1 }), false);
  assert.equal(walletResponseOk({ status: 'error', code: 0 }), false);
});

test('explicit Adena cancellation is safe to retry, while uncertain failures remain guarded', () => {
  assert.equal(walletRequestRejected({ status: 'failure', code: 4000, type: 'SIGN_REJECTED' }), true);
  assert.equal(walletRequestRejected({ status: 'failure', code: 4000, type: 'TRANSACTION_REJECTED' }), true);
  assert.equal(walletRequestRejected({ status: 'failure', code: 4000, type: 'RPC_ERROR' }), false);
  assert.equal(walletRequestRejected({ status: 'failure', code: 1, type: 'SIGN_REJECTED' }), false);
});

test('freshness rejects future block timestamps and accepts recent past blocks', () => {
  const now = Date.parse('2026-12-17T10:00:00.000Z');
  assert.equal(isFreshBlockTime('2026-12-17T09:59:30.000Z', now), true);
  assert.equal(isFreshBlockTime('2026-12-17T10:00:01.000Z', now), false);
  assert.equal(isFreshBlockTime('2026-12-17T09:58:29.000Z', now), false);
});

test('pending action records are fully validated before reconciliation', () => {
  const valid = { action: { kind: 'originate', principal: '50000', releaseAt: '1800000000' }, address: wallet, previousIds: [], startedAt: '2026-12-17T09:00:00.000Z' };
  assert.equal(isPendingWalletAction(valid), true);
  assert.equal(isPendingWalletAction({ ...valid, action: { kind: 'claim-principal', depositId: 'deposit-7' } }), false);
  assert.equal(isPendingWalletAction({ ...valid, action: { kind: 'originate', principal: 'not-a-number', releaseAt: '1800000000' } }), false);
  assert.equal(isPendingWalletAction({ ...valid, previousIds: ['deposit-0'] }), false);
});

test('reconciliation ignores deposits already present before the wallet call', () => {
  const deposit = {
    id: 'deposit-7', sourceId: 'deposit-7', beneficiary: wallet, principal: '50000',
    releaseAt: '1800000000', collected: false, reserve: '50000', paid: '0',
    rewardCredit: '0', rewardPaid: '0', positions: [],
  };
  const chain = { realm: { schemaVersion: 1, deposits: [deposit] } } as never;
  assert.equal(findOwnedDeposit(chain, wallet, [], '50000', '1800000000'), deposit);
  assert.equal(findOwnedDeposit(chain, wallet, ['deposit-7'], '50000', '1800000000'), undefined);
});

test('public chain reads reject a wrong network and malformed deposit state', async () => {
  const validDeposit = {
    id: 'deposit-1', sourceId: 'deposit-1', beneficiary: wallet, principal: '50000',
    releaseAt: '1800000000', collected: false, reserve: '0', paid: '0',
    rewardCredit: '0', rewardPaid: '0', positions: [{ owner: wallet, amount: '50000' }],
  };
  const makeFetch = (network: string, deposit: Record<string, unknown>) => (async (input: RequestInfo | URL) => {
    const url = new URL(input.toString());
    if (url.pathname.endsWith('/status')) {
      return new Response(JSON.stringify({ result: { node_info: { network }, sync_info: { latest_block_height: '1', latest_block_time: '2026-12-17T09:45:00Z', catching_up: false } } }), { status: 200 });
    }
    const path = Buffer.from(url.searchParams.get('data') || '', 'base64').toString('utf8');
    const state = path.includes('standby_source:state')
      ? { schemaVersion: 1, rewardPool: '3000', liability: '0' }
      : { schemaVersion: 1, deposits: [deposit] };
    return new Response(JSON.stringify({ result: { response: { ResponseBase: { Error: null, Data: Buffer.from(JSON.stringify(state)).toString('base64') } } } }), { status: 200 });
  }) as typeof fetch;

  await assert.rejects(readLiveChain(makeFetch('gnoland-1', validDeposit)), /does not match Onyx/);
  await assert.rejects(readLiveChain(makeFetch('onyx-1', { ...validDeposit, principal: '-1' })), /malformed deposit state/);
  const valid = await readLiveChain(makeFetch('onyx-1', validDeposit));
  assert.equal(valid.network.chainId, ONYX.chainId);
  assert.equal(valid.source.rewardPool, '3000');
});

after(() => console.log('wallet demo checks passed'));
