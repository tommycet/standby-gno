import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ONYX, amountLimit, buildTransaction, findOwnedDeposit, isFreshBlockTime,
  isPendingWalletAction, parsePrincipal, publicAmount, readLiveChain,
  validAddress, walletRequestRejected, walletResponseOk,
} from './wallet-demo';
import type { AdenaAccount, LiveChain, PendingWalletAction, UserDeposit, WalletAction } from './wallet-demo';

type PendingAction = PendingWalletAction;
type ConfirmedAction = { action: WalletAction; depositId: string; transactionHash?: string };
type PendingRead = { status: 'none' } | { status: 'valid'; value: PendingAction } | { status: 'invalid' };

const PENDING_KEY = 'standby-wallet-action-v1';
const money = publicAmount;
const seconds = (value: string) => Number(value);
const blockTime = (value: string) => Date.parse(value);
const maxTime = (value: string) => {
  const date = new Date(value);
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

function readPending(): PendingRead {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return { status: 'none' };
    const value: unknown = JSON.parse(raw);
    return isPendingWalletAction(value) ? { status: 'valid', value } : { status: 'invalid' };
  } catch { return { status: 'invalid' }; }
}

function holdAmount(deposit: UserDeposit, address: string): bigint {
  return deposit.positions.filter(position => position.owner === address).reduce((total, position) => total + BigInt(position.amount), 0n);
}

function transactionHash(response: unknown): string | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const record = response as Record<string, unknown>;
  const data = record.data && typeof record.data === 'object' ? record.data as Record<string, unknown> : {};
  for (const candidate of [record.tx_hash, record.txHash, record.hash, data.tx_hash, data.txHash, data.hash]) {
    if (typeof candidate === 'string' && candidate.length > 8) return candidate;
  }
  return undefined;
}

function actionConfirmed(pending: PendingAction, chain: LiveChain): UserDeposit | undefined {
  const action = pending.action;
  if (action.kind === 'originate') return findOwnedDeposit(chain, pending.address, pending.previousIds, action.principal, action.releaseAt);
  const deposit = chain.realm.deposits.find(item => item.id === action.depositId);
  if (!deposit) return undefined;
  if (action.kind === 'claim-principal') {
    const previousPaid = BigInt(pending.previousPaid || '0');
    const previousHolding = BigInt(pending.previousHolding || '0');
    return BigInt(deposit.paid) >= previousPaid + previousHolding && holdAmount(deposit, pending.address) === 0n && previousHolding > 0n ? deposit : undefined;
  }
  if (deposit.beneficiary !== pending.address) return undefined;
  const previousPaid = BigInt(pending.previousRewardPaid || '0');
  const previousCredit = BigInt(pending.previousRewardCredit || '0');
  return BigInt(deposit.rewardPaid) >= previousPaid + previousCredit && deposit.rewardCredit === '0' && previousCredit > 0n ? deposit : undefined;
}

function accountFrom(response: Awaited<ReturnType<NonNullable<Window['adena']>['GetAccount']>>): AdenaAccount {
  if (!walletResponseOk(response) || !response.data || typeof response.data.address !== 'string' || typeof response.data.chainId !== 'string') {
    throw new Error(response.message || 'Adena did not return a connected account.');
  }
  if (!validAddress(response.data.address)) throw new Error('Adena returned an invalid Gno address.');
  return response.data;
}

function reserveText(pool: string) {
  const units = BigInt(pool);
  const max = amountLimit(pool);
  return { pool: money(units), max: max.toString(), maxLabel: money(max) };
}

function DepositCard({ deposit, address, chain, busy, run }: {
  deposit: UserDeposit; address: string; chain: LiveChain; busy: boolean; run: (action: WalletAction, deposit: UserDeposit) => void;
}) {
  const held = holdAmount(deposit, address);
  const latest = Math.floor(blockTime(chain.network.blockTime) / 1000);
  const release = seconds(deposit.releaseAt);
  const matured = latest > release;
  const rewardCredit = BigInt(deposit.rewardCredit);
  const hasPrincipal = held > 0n;
  return <article className="wallet-deposit">
    <div className="wallet-deposit-top"><div><p className="site-overline">{deposit.id}</p><h3>{hasPrincipal ? 'Your deposit' : 'Deposit record'}</h3></div>
      <span className={matured ? 'state-tag state-ready' : 'state-tag'}>{matured ? 'Matured' : 'Locked'}</span>
    </div>
    <dl className="deposit-facts">
      <div><dt>Principal you can collect</dt><dd>{money(held)}</dd></div>
      <div><dt>Release time</dt><dd>{maxTime(new Date(release * 1000).toISOString())}</dd></div>
      <div><dt>Reward available</dt><dd>{money(rewardCredit)}</dd></div>
      <div><dt>Reward already withdrawn</dt><dd>{money(deposit.rewardPaid)}</dd></div>
    </dl>
    <div className="wallet-deposit-actions">
      {hasPrincipal && <button className="site-button site-button-compact" type="button" disabled={!matured || busy} onClick={() => run({ kind: 'claim-principal', depositId: deposit.id }, deposit)}>{matured ? 'Collect principal' : 'Waiting for release'}</button>}
      {rewardCredit > 0n && <button className={hasPrincipal ? 'site-link-button' : 'site-button site-button-compact'} type="button" disabled={busy} onClick={() => run({ kind: 'claim-reward', depositId: deposit.id }, deposit)}>Withdraw reward</button>}
      {!hasPrincipal && rewardCredit === 0n && <span className="wallet-muted">No funds due to this wallet.</span>}
    </div>
  </article>;
}

export default function WalletDemo() {
  const submitLock = useRef(false);
  const [initialPending] = useState(() => readPending());
  const [chain, setChain] = useState<LiveChain | null>(null);
  const [wallet, setWallet] = useState<AdenaAccount | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(() => initialPending.status === 'valid' ? initialPending.value : null);
  const [invalidPending, setInvalidPending] = useState(initialPending.status === 'invalid');
  const [confirmedAction, setConfirmedAction] = useState<ConfirmedAction | null>(null);
  const [amount, setAmount] = useState('50000');
  const [release, setRelease] = useState(() => {
    const value = new Date(Date.now() + 5 * 60_000);
    value.setSeconds(0, 0);
    return value.getFullYear() + '-' + String(value.getMonth() + 1).padStart(2, '0') + '-' + String(value.getDate()).padStart(2, '0') + 'T' + String(value.getHours()).padStart(2, '0') + ':' + String(value.getMinutes()).padStart(2, '0');
  });

  const reconcile = useCallback((fresh: LiveChain) => {
    const current = readPending();
    if (current.status === 'invalid') { setInvalidPending(true); setPendingAction(null); return; }
    setInvalidPending(false);
    if (current.status === 'none') { setPendingAction(null); return; }
    const completed = actionConfirmed(current.value, fresh);
    if (!completed) { setPendingAction(current.value); return; }
    setConfirmedAction({ action: current.value.action, depositId: completed.id, ...(current.value.transactionHash ? { transactionHash: current.value.transactionHash } : {}) });
    setPendingAction(null);
    try { window.localStorage.removeItem(PENDING_KEY); } catch { /* leave an honest confirmation in this tab */ }
    if (current.value.action.kind === 'originate') setNotice('Onyx now shows ' + completed.id + ' under your wallet. The deposit is live.');
    if (current.value.action.kind === 'claim-principal') setNotice('Onyx shows the principal collected for ' + completed.id + '. Check its reward credit below.');
    if (current.value.action.kind === 'claim-reward') setNotice('Onyx shows the original reward withdrawn for ' + completed.id + '.');
  }, []);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setError('');
    try {
      const fresh = await readLiveChain();
      setChain(fresh);
      setError('');
      reconcile(fresh);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not read Onyx.');
    }
  }, [reconcile]);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(true), 8_000); return () => window.clearInterval(timer); }, [refresh]);

  useEffect(() => {
    const checkWallet = async () => {
      if (!wallet || !window.adena) return;
      try {
        const current = accountFrom(await window.adena.GetAccount());
        if (current.address !== wallet.address || current.chainId !== wallet.chainId) setWallet(current);
      } catch { setWallet(null); }
    };
    window.addEventListener('focus', checkWallet);
    return () => window.removeEventListener('focus', checkWallet);
  }, [wallet]);

  const live = !!chain && !chain.network.catchingUp && isFreshBlockTime(chain.network.blockTime);
  const reserve = useMemo(() => chain ? reserveText(chain.source.rewardPool) : null, [chain?.source.rewardPool]);
  const ownDeposits = useMemo(() => chain && wallet ? chain.realm.deposits.filter(deposit => deposit.beneficiary === wallet.address || deposit.positions.some(position => position.owner === wallet.address) || BigInt(deposit.rewardCredit) > 0n && deposit.beneficiary === wallet.address) : [], [chain, wallet]);
  const wrongNetwork = !!wallet && wallet.chainId !== ONYX.chainId;

  const connect = async () => {
    setError(''); setNotice('');
    if (!window.adena) { setError('Adena is not detected. Install or open the Gno wallet, then reload this page.'); return; }
    try {
      const established = await window.adena.AddEstablish('STANDBY — live Onyx demo');
      if (!walletResponseOk(established)) throw new Error(established.message || 'Adena did not approve this site connection.');
      const account = accountFrom(await window.adena.GetAccount());
      setWallet(account);
      if (account.chainId !== ONYX.chainId) setError('Switch Adena to Onyx testnet (onyx-1), then choose “Check wallet” again.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Wallet connection failed.'); }
  };

  const checkWallet = async () => {
    setError('');
    if (!window.adena) { setError('Adena is not detected.'); return; }
    try { setWallet(accountFrom(await window.adena.GetAccount())); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not read the current Adena account.'); }
  };

  const submit = async (action: WalletAction, deposit?: UserDeposit) => {
    if (submitLock.current || busy || pendingAction || invalidPending) return;
    submitLock.current = true;
    setBusy(true);
    setError(''); setNotice('');
    try {
      if (!wallet || !window.adena) { setError('Connect Adena before submitting.'); return; }
      if (wrongNetwork) { setError('Switch Adena to Onyx testnet (onyx-1) before submitting.'); return; }
      if (!chain || !live) { setError('Onyx state is stale or catching up. Refresh and wait for a current block before writing.'); return; }

      let confirmedAccount: AdenaAccount;
      try { confirmedAccount = accountFrom(await window.adena.GetAccount()); }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not verify the active wallet.'); return; }
      if (confirmedAccount.address !== wallet.address || confirmedAccount.chainId !== ONYX.chainId) {
        setWallet(confirmedAccount);
        setError('The selected wallet or network changed. Review the updated account before continuing.');
        return;
      }

      let prepared: WalletAction = action;
      if (action.kind === 'originate') {
        try {
          const principal = parsePrincipal(amount, chain.source.rewardPool);
          const releaseAt = Math.floor(new Date(release).getTime() / 1000);
          if (!Number.isSafeInteger(releaseAt) || releaseAt <= Math.floor(blockTime(chain.network.blockTime) / 1000)) throw new Error('Choose a release time later than the latest Onyx block.');
          prepared = { kind: 'originate', principal, releaseAt: String(releaseAt) };
        } catch (reason) { setError(reason instanceof Error ? reason.message : 'Check the deposit amount and release time.'); return; }
      }

      const previous: PendingAction = {
        action: prepared,
        address: wallet.address,
        previousIds: chain.realm.deposits.map(item => item.id),
        ...(deposit ? {
          previousPaid: deposit.paid,
          previousHolding: holdAmount(deposit, wallet.address).toString(),
          previousRewardPaid: deposit.rewardPaid,
          previousRewardCredit: deposit.rewardCredit,
        } : {}),
        startedAt: new Date().toISOString(),
      };
      try { window.localStorage.setItem(PENDING_KEY, JSON.stringify(previous)); }
      catch { setError('This browser could not save a pending-action guard. No wallet request was sent.'); return; }
      setPendingAction(previous); setConfirmedAction(null);
      try {
        const response = await window.adena.DoContract(buildTransaction(wallet.address, prepared));
        if (walletRequestRejected(response)) {
          let cleared = true;
          try { window.localStorage.removeItem(PENDING_KEY); } catch { cleared = false; }
          if (cleared) {
            setPendingAction(null);
            setNotice('Request cancelled in Adena. No transaction was submitted; you can review and try again.');
          } else {
            setPendingAction(previous);
            setError('Adena cancelled the request, but this browser could not clear its saved action guard. Check Onyx before trying again.');
          }
          return;
        }
        const hash = transactionHash(response);
        const stored = { ...previous, ...(hash ? { transactionHash: hash } : {}) };
        try { window.localStorage.setItem(PENDING_KEY, JSON.stringify(stored)); } catch { /* retain the in-memory guard */ }
        setPendingAction(stored);
        if (!walletResponseOk(response)) {
          setError('Adena did not return a confirmed transaction. Refresh Onyx before taking another action.');
        } else {
          setNotice(hash ? 'Wallet submitted the transaction. Checking public realm state…' : 'Wallet returned success. Checking public realm state…');
          for (let attempt = 0; attempt < 7; attempt++) {
            await new Promise(resolve => window.setTimeout(resolve, attempt === 0 ? 1_500 : 2_500));
            const fresh = await readLiveChain();
            setChain(fresh);
            const completed = actionConfirmed(stored, fresh);
            if (completed) {
              try { window.localStorage.removeItem(PENDING_KEY); } catch { /* retain the visible result */ }
              setConfirmedAction({ action: prepared, depositId: completed.id, ...(hash ? { transactionHash: hash } : {}) });
              setPendingAction(null);
              if (prepared.kind === 'originate') setNotice('Onyx now shows ' + completed.id + ' under your wallet. The deposit is live.');
              if (prepared.kind === 'claim-principal') setNotice('Onyx shows the principal collected for ' + completed.id + '. Check its reward credit below.');
              if (prepared.kind === 'claim-reward') setNotice('Onyx shows the original reward withdrawn for ' + completed.id + '.');
              break;
            }
          }
          if (readPending().status === 'valid') setError('The chain has not shown the expected state yet. Do not submit again; use “Check Onyx” to reconcile this transaction.');
        }
      } catch (reason) {
        setError((reason instanceof Error ? reason.message : 'The wallet response was interrupted.') + ' Refresh Onyx before trying again so a submitted transaction is not repeated.');
      }
    } finally { submitLock.current = false; setBusy(false); }
  };

  return <main id="main-content" className="site-main wallet-page">
    <section className="wallet-intro">
      <div>
        <p className="site-overline">Live application · Onyx testnet</p>
        <h1>Try a deposit with your wallet.</h1>
        <p className="site-lede">Create a timed Gno deposit, then collect its principal and original reward after release. Every transaction is submitted by Adena from the wallet you connect.</p>
      </div>
      <div className="wallet-chain-card" aria-label="Live network status">
        <div className="chain-card-top"><span className={live ? 'chain-light chain-online' : 'chain-light'}></span><span>{chain?.network.catchingUp ? 'Onyx is catching up' : live ? 'Onyx is current' : chain ? 'Block is stale' : 'Connecting to Onyx'}</span></div>
        <dl>
          <div><dt>Network</dt><dd>Onyx testnet</dd></div>
          <div><dt>Chain ID</dt><dd><code>onyx-1</code></dd></div>
          <div><dt>Block</dt><dd>{chain?.network.height ?? '—'}</dd></div>
          <div><dt>Shared reward reserve</dt><dd>{reserve?.pool ?? 'Loading'}</dd></div>
        </dl>
        <button className="site-text-button" type="button" onClick={() => void refresh()}>Check Onyx</button>
      </div>
    </section>

    {error && <p className="site-alert" role="alert">{error}</p>}
    {notice && <p className="site-notice" role="status">{notice}</p>}

    {confirmedAction && <section className="wallet-result" aria-labelledby="wallet-result-title">
      <div><p className="site-overline">Confirmed in public Onyx state</p><h2 id="wallet-result-title">{confirmedAction.action.kind === 'originate' ? 'Deposit created' : confirmedAction.action.kind === 'claim-principal' ? 'Principal collected' : 'Reward withdrawn'}</h2><p>{confirmedAction.depositId} · Adena submitted this action and the live realm reflects it.</p>
        {confirmedAction.transactionHash && <p className="wallet-result-hash"><span>Transaction hash</span><code>{confirmedAction.transactionHash}</code></p>}
      </div>
      <div className="wallet-result-links"><a href={ONYX.root + '/standby:state'} target="_blank" rel="noreferrer">Open live realm state <span aria-hidden="true">↗</span></a></div>
    </section>}

    {pendingAction && <section className="pending-box" aria-live="polite">
      <div><p className="site-overline">Awaiting reconciliation</p><h2>Check before trying again.</h2>
        <p>Adena may have submitted this action even if the response was interrupted. Refreshing only reads public state; it never sends another transaction.</p>
        {pendingAction.transactionHash && <p className="pending-hash"><span>Transaction hash</span> <code>{pendingAction.transactionHash}</code></p>}
      </div>
      <button className="site-button site-button-compact" type="button" disabled={busy} onClick={() => void refresh()}>Check Onyx</button>
    </section>}

    {invalidPending && <section className="pending-box pending-box-error" aria-live="polite">
      <div><p className="site-overline">Saved action needs review</p><h2>STANDBY found an unreadable wallet record.</h2>
        <p>No new transaction is enabled until you clear this malformed browser record. This only removes local browser data; it never touches Onyx.</p>
      </div>
      <button className="site-button site-button-compact" type="button" disabled={busy} onClick={() => { try { window.localStorage.removeItem(PENDING_KEY); setInvalidPending(false); setNotice('The unreadable local record was cleared. Check Onyx before starting a new action.'); } catch { setError('This browser could not clear the unreadable action record.'); } }}>Clear local record</button>
    </section>}

    {!wallet ? <section className="connect-panel">
      <div className="connect-number">01</div>
      <div><p className="site-overline">Onyx testnet · wallet signed</p><h2>Connect Adena</h2><p>STANDBY reads your public address and asks Adena to sign each transaction. Your recovery phrase and private key stay in your wallet.</p><div className="wallet-help-links"><a href="https://www.adena.app/" target="_blank" rel="noreferrer">Get Adena <span aria-hidden="true">↗</span></a><a href="https://faucet.gno.land/" target="_blank" rel="noreferrer">Get test GNOT <span aria-hidden="true">↗</span></a><a href="/docs/getting-started">Setup guide</a></div></div>
      <button className="site-button" type="button" onClick={() => void connect()}>Connect wallet</button>
    </section> : <section className="wallet-workspace">
      <div className="wallet-account-bar">
        <div><p className="site-overline">Connected wallet</p><code>{wallet.address}</code></div>
        <div className="account-network"><span className={wrongNetwork ? 'state-tag state-error' : 'state-tag state-ready'}>{wrongNetwork ? 'Wrong network' : wallet.chainId}</span><button className="site-text-button" type="button" onClick={() => void checkWallet()}>Check wallet</button></div>
      </div>

      {!wrongNetwork && <section className="originate-panel" aria-labelledby="originate-title">
        <div className="originate-copy"><p className="site-overline">01 · Start with a deposit</p><h2 id="originate-title">Set the principal and release time.</h2>
          <p>STANDBY sends your principal to its source realm. A 5% reward is reserved from the shared testnet pool. The wallet will show its network fee separately before you approve.</p>
          <p className="capacity-line">Current reserve supports up to <strong>{reserve?.max ?? '—'} ugnot</strong> principal ({reserve?.maxLabel ?? '—'}) across new deposits.</p>
        </div>
        <form className="originate-form" onSubmit={event => { event.preventDefault(); void submit({ kind: 'originate', principal: amount, releaseAt: '1' }); }}>
          <label htmlFor="principal">Principal <span>ugnot</span></label>
          <input id="principal" inputMode="numeric" pattern="[0-9]*" min="1" max={reserve?.max} value={amount} onChange={event => setAmount(event.target.value)} disabled={busy || !!pendingAction || invalidPending || !chain || wrongNetwork} aria-describedby="principal-note" />
          <p id="principal-note" className="field-note">{amount && /^[0-9]+$/.test(amount) ? money(amount) : 'Enter a whole number of ugnot.'} · attached to the Originate call</p>
          <label htmlFor="release-time">Release time</label>
          <input id="release-time" type="datetime-local" value={release} onChange={event => setRelease(event.target.value)} disabled={busy || !!pendingAction || invalidPending || !chain || wrongNetwork} />
          <p className="field-note">Choose a future Onyx block time. After release, return here to collect.</p>
          <button className="site-button" type="submit" disabled={busy || !!pendingAction || invalidPending || !wallet || wrongNetwork || !chain || !live || !reserve || amountLimit(chain.source.rewardPool) === 0n || !!(amount && /^[0-9]+$/.test(amount) && BigInt(amount) > amountLimit(chain.source.rewardPool))}>
            {busy ? 'Waiting for wallet…' : 'Review in Adena'}
          </button>
          <p className="wallet-fee-note">The deposit principal and Adena’s transaction fee are separate. Fees can exceed this small testnet amount; review the wallet prompt and cancel if the fee is not acceptable.</p>
        </form>
      </section>}

      <section className="your-deposits" aria-labelledby="deposits-title">
        <div className="section-heading-row"><div><p className="site-overline">02 · Your activity</p><h2 id="deposits-title">Deposits tied to this wallet</h2></div><button className="site-text-button" type="button" onClick={() => void refresh()}>Refresh state</button></div>
        {!chain ? <p className="wallet-muted">Reading the public realm…</p> : ownDeposits.length === 0 ? <p className="empty-deposits">No deposits belong to this address yet. Create one above and it will appear here after the chain records it.</p> : <div className="deposit-list">{ownDeposits.map(deposit => <DepositCard key={deposit.id} deposit={deposit} address={wallet.address} chain={chain} busy={busy || !!pendingAction || invalidPending || wrongNetwork || !live} run={(action, record) => void submit(action, record)} />)}</div>}
      </section>
    </section>}

    <aside className="wallet-boundary"><strong>Testnet transaction</strong><p>These are real Onyx testnet calls to the STANDBY realms. Do not send mainnet funds. The shared testnet reserve is finite, and testnet amounts have no mainnet value.</p></aside>
    <section className="wallet-code-row"><span>Calls use</span><code>{ONYX.exchangePath}</code><a href={ONYX.root + '/standby:state'} target="_blank" rel="noreferrer">Open live realm state</a><a href="/docs/network">Network details</a></section>
  </main>;
}
