import { useEffect, useRef, useState } from 'react';
import { readJudgeRelease, milli } from './judge-release';
import type { AcceptedEvidence, Receipt, Snapshot } from './judge-evidence';
import './judge.css';
import ReleaseRails from './ReleaseRails';
import GnoAttribution from './GnoAttribution';
import { deriveRecordedCosts } from './judge-costs';
const ARCHIVE_ROOT = 'https://onyx.testnets.gno.land/r/g1fm2wevc76j5wtl05304ylukkhgkkzsp446egg4/';
const FRESH_ROOT = 'https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/';
const stages = ['The bargain', 'Rights exchanged', 'Exact consent', 'Principal paid', 'Original reward'];
const next = ['See the recorded exchange', 'Next: exact consent', 'Next: principal paid', 'Next: original reward'];
function time(raw: string) { return new Date(Number(raw) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC'); }
function owner(s: Snapshot, address: string) { return Object.entries(s.accounts).find(([, value]) => value === address)?.[0] ?? 'realm account'; }
function held(s: Snapshot, id: string, party: string) { return s.realm.deposits.find(d => d.id === id)!.positions.filter(p => p.owner === s.accounts[party as keyof typeof s.accounts]).reduce((sum,p) => sum + BigInt(p.amount), 0n); }
function ReceiptView({ receipt, evidence }: { receipt: Receipt; evidence: AcceptedEvidence }) {
  return <details className="j-receipt"><summary>{receipt.ok ? 'Committed' : 'Refused'} · {receipt.operation} · block {receipt.height}</summary><dl><dt>Transaction hash</dt><dd><code>{receipt.hash}</code></dd><dt>Signed method and arguments</dt><dd><code>{receipt.request.method}({receipt.request.args.join(', ')})</code></dd><dt>Attached payment</dt><dd>{milli(receipt.request.send)} mGNOT ({receipt.request.send} ugnot)</dd><dt>Native chain fee</dt><dd>{milli(receipt.fee)} mGNOT</dd></dl><ul>{receipt.transfers.map((t,i) => <li key={i}>{owner(evidence.flow.rewarded,t.from)} → {owner(evidence.flow.rewarded,t.to)}: {milli(t.amount)} mGNOT</li>)}</ul></details>;
}
export default function Judge() {
  const [evidence, setEvidence] = useState<AcceptedEvidence | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const costs = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setEvidence(null); setError(''); setStage(0);
    (async () => {
      const buffers = await Promise.all(['flow-evidence-onyx.json','verification.json'].map(async name => {
        const response = await fetch(`/evidence/${name}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw Error(`Recorded evidence unavailable (${response.status}).`);
        return response.arrayBuffer();
      }));
      const accepted = await readJudgeRelease(buffers[0],buffers[1]);
      if (!controller.signal.aborted) setEvidence(accepted);
    })().catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Recorded evidence rejected.'); });
    return () => controller.abort();
  }, [attempt]);
  function go(index: number) {
    setStage(index);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
  const f = evidence?.flow, d = evidence?.derived;
  const cash = evidence ? deriveRecordedCosts(evidence) : null;
  const batch = f?.exchanged.realm.batches.find(b => b.id === f.main.batchId);
  const early = f?.beforeExchange.realm.deposits.find(p => p.id === f.main.firstId);
  const later = f?.beforeExchange.realm.deposits.find(p => p.id === f.main.laterId);
  const intervalMinutes = early && later ? (BigInt(later.releaseAt) - BigInt(early.releaseAt)) / 60n : null;
  return <div className="judge">
    <a className="j-skip" href="#judge-main">Skip to walkthrough</a>
    <header className="j-top">
      <a href="/judge" className="j-brand" aria-label="STANDBY recorded walkthrough"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M5 5h22v7H12v8h15v7H5v-7h15v-8H5z" fill="currentColor" /></svg><span>STANDBY</span></a>
      <span className="j-mode">Recorded Onyx testnet</span>
      <a className="j-public" href={`${FRESH_ROOT}standby:state`} target="_blank" rel="noreferrer">Fresh exchange state · Dec 14 <span aria-hidden="true">↗</span></a>
    </header>
    <main id="judge-main" tabIndex={-1}>
      <div className="j-intro">
        <div className="j-intro-copy">
          <p className="j-kicker">A change of plans, not a broken promise</p>
          <h1>Change who waits.<br /><span>Keep the promise.</span></h1>
          <p className="j-lead">Mara needs principal earlier. Alice and Bob agree to wait longer. Source dates stay fixed.</p>
          <aside className="j-boundary" aria-label="Recorded demonstration limits">
            <strong>Recorded Onyx archive. No transactions here.</strong>
            <p>Team-authored, prefunded source and clients. All demo keys share server control.</p>
            <p>1 mGNOT = 0.001 GNOT. Native chain costs exceed these small fixtures.</p>
            <details><summary>Run details &amp; trust boundary</summary><p>December 7, 2026 · Onyx testnet · edited/recovered execution. These controls inspect saved evidence; they never sign, pay or query a live API. Archive identity is not independent consensus verification.</p></details>
          </aside>
          {evidence && stage === 0 && <div className="j-bargain" data-testid="priced-bargain" aria-label="Complete recorded bargain">
            <p><strong>Mara</strong> {milli(d!.originalLaterPrincipal)} later → {milli(d!.maraEarlyPrincipal)} earlier + {milli(d!.maraLaterPrincipal)} later.</p>
            <p><strong>Alice</strong> {milli(held(f!.exchanged,f!.main.laterId,'alice'))} later + {milli(batch!.firstCompensation)} compensation.</p>
            <p><strong>Bob</strong> {milli(held(f!.exchanged,f!.main.laterId,'bob'))} later + {milli(held(f!.exchanged,f!.main.secondId,'bob'))} earlier + {milli(batch!.secondCompensation)} compensation.</p>
            <p>Mara pays {milli(d!.applicationFunding)} separately: {milli(d!.compensation)} compensation + {milli(d!.applicationFee)} application fee, plus extra native chain costs. All amounts mGNOT.</p>
            <p className="j-bargain-time">Archived {intervalMinutes!.toString()}-minute release gap, not a production financing term or immediate cash.</p>
          </div>}
          {evidence && stage === 0 && <div className="j-hero-action"><button className="j-primary" onClick={() => go(1)}>See the recorded exchange <span aria-hidden="true">→</span></button><a className="j-cost-link" href="#recorded-cash-costs" onClick={event => { if (costs.current) { event.preventDefault(); costs.current.open = true; costs.current.querySelector('summary')?.focus({ preventScroll: true }); costs.current.scrollIntoView({ block: 'start', behavior: 'instant' }); } }}>Recorded cash costs</a><span>Two team-authored Gno realms, standby_source and standby, compose native custody and exact three-party settlement.</span></div>}
          {evidence && stage > 0 && <a className="j-return" href="#recorded-checkpoints">Continue at the selected checkpoint <span aria-hidden="true">↓</span></a>}
        </div>
        {evidence ? <ReleaseRails evidence={evidence} /> : <div className="j-rail-pending" aria-hidden="true"><span>Source dates stay fixed.</span><span>Outcome figures wait for accepted evidence.</span></div>}
      </div>
  {error ? <section className="j-error" role="alert"><h2>Evidence unavailable. No outcome accepted.</h2><p>{error}</p><button onClick={() => setAttempt(a => a+1)}>Retry recorded evidence</button></section> : !evidence ? <section className="j-loading" role="status">Checking the recorded release bytes…</section> : <div data-testid="judge-ready"><nav className="j-route" aria-label="Recorded checkpoints">{stages.map((label,i) => <button key={label} aria-current={i===stage ? 'step':undefined} onClick={() => go(i)}><span>0{i+1}</span>{label}</button>)}</nav><section key={stage} ref={panel} id="recorded-checkpoints" className="j-stage" data-testid="judge-stage"><div className="j-controls">{stage > 0 && <><button onClick={() => go(stage-1)}>Previous checkpoint</button>{stage < 4 ? <button className="j-primary" onClick={() => go(stage+1)}>{next[stage]} <span aria-hidden="true">→</span></button> : <button className="j-primary" onClick={() => go(0)}>Restart walkthrough</button>}</>}</div><div className="j-stage-title"><p className="j-kicker">Recorded checkpoint {stage+1} / {stages.length}</p><h2 ref={heading} tabIndex={-1}>{['A recorded exchange of waiting time.', 'The rights changed. No early redemption.', 'One changed fee. No changed consent.', '65 mGNOT principal reached Mara.', 'Her principal moved. The reward stayed hers.'][stage]}</h2></div>
  {(stage===0 || stage===1) && <><div className="j-deal">{(['mara','alice','bob'] as const).map(party => <article key={party}><h3>{party[0].toUpperCase()+party.slice(1)}</h3><p className="j-before">Before: {party==='mara' ? `${milli(d!.originalLaterPrincipal)} later` : `${milli(held(f!.beforeExchange, party==='alice' ? f!.main.firstId : f!.main.secondId, party))} earlier`}</p><p className="j-position">{party==='mara' ? <><b>{milli(d!.maraEarlyPrincipal)}</b> earlier<br /><b>{milli(d!.maraLaterPrincipal)}</b> later</> : party==='alice' ? <><b>{milli(held(f!.exchanged,f!.main.laterId,'alice'))}</b> later</> : <><b>{milli(held(f!.exchanged,f!.main.laterId,'bob'))}</b> later<br /><b>{milli(held(f!.exchanged,f!.main.secondId,'bob'))}</b> earlier</>}</p><p className="j-comp">{party==='mara' ? `Pays ${milli(d!.applicationFunding)} separately` : `Receives ${milli(party==='alice' ? batch!.firstCompensation : batch!.secondCompensation)} compensation`}</p></article>)}</div><p className="j-note">All principal amounts in mGNOT. Without the exchange, Mara’s original 100 stays at its original later release. The agreement does not create immediate cash.</p><div className="j-dates"><p><span>Original earlier release</span><strong>{time(early!.releaseAt)}</strong></p><p><span>Original later release</span><strong>{time(later!.releaseAt)}</strong></p><p><span>Separate application fee</span><strong>{milli(d!.applicationFee)} mGNOT</strong></p></div>{stage===1 && <><p>All three exact authorizations were consumed. Source dates and original reward beneficiaries stayed fixed.</p><ReceiptView receipt={evidence.receipts.execute} evidence={evidence}/></>}</>}
  {stage===2 && <><p className="j-explain">The proof batch changed only the accepted application fee: <strong>{milli(f!.challenged.feeProof!.acceptedFee)} mGNOT ({f!.challenged.feeProof!.acceptedFee} ugnot) → {milli(f!.challenged.feeProof!.refusedFee)} mGNOT ({f!.challenged.feeProof!.refusedFee} ugnot)</strong>. Both calls attached {milli(f!.challenged.feeProof!.fundedTotal)} mGNOT ({f!.challenged.feeProof!.fundedTotal} ugnot). The changed fee refused; the original fee then succeeded on that same batch.</p><p>After refusal, the recorded source, rights and authorizations were unchanged. Only the actual native chain fee was spent. This demonstrates exact consent, not a complete security audit.</p><div className="j-fee-comparison" data-testid="fee-comparison" aria-label="Recorded fee refusal and successful control">
      <div><h3>Accepted application fee</h3><p>{milli(f!.challenged.feeProof!.acceptedFee)} mGNOT ({f!.challenged.feeProof!.acceptedFee} ugnot): control committed.</p></div>
      <div><h3>Attempted application fee</h3><p>{milli(f!.challenged.feeProof!.refusedFee)} mGNOT ({f!.challenged.feeProof!.refusedFee} ugnot): altered call refused.</p></div>
      <p>{milli(f!.challenged.feeProof!.fundedTotal)} mGNOT attached payment ({f!.challenged.feeProof!.fundedTotal} ugnot) on both calls. Same proof batch; only the accepted fee argument changed.</p>
      <ul>
        <li>{JSON.stringify(f!.challenged.feeProof!.before.source) === JSON.stringify(f!.challenged.feeProof!.afterRefusal.source) ? 'Source unchanged' : 'Source comparison differs'}</li>
        <li>{JSON.stringify(f!.challenged.feeProof!.before.realm.deposits) === JSON.stringify(f!.challenged.feeProof!.afterRefusal.realm.deposits) ? 'Principal rights unchanged' : 'Principal rights comparison differs'}</li>
        <li>{JSON.stringify(f!.challenged.feeProof!.before.realm.batches) === JSON.stringify(f!.challenged.feeProof!.afterRefusal.realm.batches) ? 'Authorizations unchanged' : 'Authorizations comparison differs'}</li>
      </ul><p>Native transaction cost of the refused call: {milli(d!.refusalNetworkFee)} mGNOT ({d!.refusalNetworkFee.toString()} ugnot). These are common-control team signers, not independent wallet consent.</p>
    </div><ReceiptView receipt={evidence.receipts.refusal} evidence={evidence}/><ReceiptView receipt={evidence.receipts.control} evidence={evidence}/><p className="j-note">A public early-claim refusal was not executed. The separate local run covers that maturity guard.</p></>}
  {stage===3 && <><div className="j-payoff"><strong>{milli(d!.principalGross)}<small>mGNOT gross principal paid</small></strong><p className="j-cost"><span>{milli(d!.principalGross)} gross − {milli(d!.principalNetworkFee)} native fee = </span><strong className="j-net" data-testid="payout-net">{milli(d!.principalNet)} <span>mGNOT wallet delta</span></strong><span>For this claim, not a lifecycle return.</span></p><div><p>Bob’s tagged principal reserve: <b>{milli(d!.bobReserve)} mGNOT</b>.</p><p>The later {milli(d!.originalLaterPrincipal)} mGNOT source stayed uncollected at this recorded checkpoint.</p></div></div><p>Actual source maturity passed before collection. Whole early sources paid the exchange; it paid reassigned principal and kept source-tagged reserves and reward credits.</p><p className="j-note">All source dates in this archived run have now passed. “Uncollected” does not mean still time-locked today.</p><ReceiptView receipt={evidence.receipts.principal} evidence={evidence}/></>}
  {stage===4 && <><div className="j-payoff"><strong>{milli(d!.rewardGross)}<small>mGNOT original reward paid</small></strong><p className="j-cost"><span>{milli(d!.rewardGross)} gross − {milli(d!.rewardNetworkFee)} native fee = </span><strong className="j-net" data-testid="payout-net">{milli(d!.rewardNet)} <span>mGNOT wallet delta</span></strong><span>For this reward transaction, not a lifecycle return.</span></p><p>Alice holds 0 original principal. Her reward requires prior source collection by a principal holder.</p></div><p className="j-explain">A principal holder collected the source first. That funded Alice’s original reward credit. She then withdrew through another team-authored client without a new marketplace grant.</p><p>Alice could not trigger source collection herself with zero principal. Her withdrawal becomes independent only after collection.</p><ReceiptView receipt={evidence.receipts.reward} evidence={evidence}/><p>The payment committed before an immediate RPC receipt read failed. Its exact hash was reconciled read-only; no payment was repeated. The recorded reward replay refused.</p></>}
  </section>
  <details ref={costs} id="recorded-cash-costs" className="j-proof j-cash-costs">
    <summary>Recorded cash costs and remaining rights</summary>
    <section aria-labelledby="main-cash-heading" data-testid="main-cash-costs">
      <h3 id="main-cash-heading">Mara’s main Execute + ClaimPrincipal</h3>
      <p>Two transactions only: the successful main exchange and Mara’s principal claim. The source paid after maturity; no immediate cash or useful financing is established.</p>
      <dl className="j-cash-values">
        <div><dt>Native chain fees</dt><dd>{milli(cash!.main.nativeFees)} mGNOT ({cash!.main.nativeFees.toString()} ugnot)</dd></div>
        <div><dt>Attached exchange funding</dt><dd>{milli(cash!.main.attachedFunding)} mGNOT ({cash!.main.attachedFunding.toString()} ugnot)</dd></div>
        <div><dt>Principal received</dt><dd>{milli(cash!.main.nativeIncoming)} mGNOT ({cash!.main.nativeIncoming.toString()} ugnot)</dd></div>
        <div><dt>Receipt cash delta</dt><dd><strong>{milli(cash!.main.cashDelta)} mGNOT ({cash!.main.cashDelta.toString()} ugnot)</strong></dd></div>
      </dl>
      <p>Cash delta counts actual transfers in − transfers out − native fees. Attached funding is counted once in transfers out. Setup, proof and replay are outside this two-transaction view.</p>
      <ReceiptView receipt={evidence.receipts.execute} evidence={evidence}/><ReceiptView receipt={evidence.receipts.principal} evidence={evidence}/>
    </section>
    <section aria-labelledby="cash-ledger-heading">
      <h3 id="cash-ledger-heading">Cumulative recorded receipt cash ledger</h3>
      <p data-testid="cost-scope">{cash!.receiptCount} unique receipts, deduplicated by transaction hash across the whole main + proof + refusal/replay flow, including both fixtures and recorded setup. Native fees include committed refusals. These are receipt cash deltas, not completed lifecycle losses or profits.</p>
      <div className="j-cash-ledger">{cash!.rows.map(row => <section key={row.party} aria-label={row.party + ' recorded cash and rights'} data-testid={'cash-ledger-' + row.party}>
        <h4>{row.party === 'operator' ? 'Operator' : row.party[0].toUpperCase() + row.party.slice(1)}</h4>
        <dl className="j-cash-values">
          <div><dt>Native fees</dt><dd>{milli(row.nativeFees)} mGNOT ({row.nativeFees.toString()} ugnot)</dd></div>
          <div><dt>Transfers in</dt><dd>{milli(row.nativeIncoming)} mGNOT ({row.nativeIncoming.toString()} ugnot)</dd></div>
          <div><dt>Transfers out</dt><dd>{milli(row.nativeOutgoing)} mGNOT ({row.nativeOutgoing.toString()} ugnot)</dd></div>
          <div><dt>Receipt cash delta</dt><dd><strong>{milli(row.cashDelta)} mGNOT ({row.cashDelta.toString()} ugnot)</strong></dd></div>
          <div><dt>Outstanding principal</dt><dd>{milli(row.outstandingPrincipal)} mGNOT ({row.outstandingPrincipal.toString()} ugnot)</dd></div>
          <div><dt>Uncollected source reward</dt><dd>{milli(row.uncollectedReward)} mGNOT ({row.uncollectedReward.toString()} ugnot)</dd></div>
          <div><dt>Funded reward credit</dt><dd>{milli(row.fundedRewardCredit)} mGNOT ({row.fundedRewardCredit.toString()} ugnot)</dd></div>
        </dl>
      </section>)}</div>
      <p>Outstanding principal and reward liabilities are measured at the rewarded checkpoint. Unclaimed rights are capital obligations, not earnings. Uncollected rewards require a principal holder to collect the source; funded reward credits remain payable. All archived release dates have now passed.</p>
      <p>Excluded: the two recorded deployment fees are outside this receipt table. Costs of account creation, external wallet funding and unrecorded sponsorship are unknown; all-cost profit remains unknown. Common-control team signers do not establish independent willingness, demand or a positive return.</p>
    </section>
  </details>
  <details className="j-proof"><summary>Inspect the recorded evidence and trust boundary</summary><p>Both exact raw JSON files match source-pinned SHA-256 values before parsing. That binds this story to the retained publisher archive; it is not a fresh RPC read, independent consensus proof or third-party audit. The source includes a separate financial consistency verifier and archived transaction-byte/result matching.</p><div className="j-links"><a href="/evidence/flow-evidence-onyx.json" download>Download complete recorded flow</a><a href="/evidence/verification.json" download>Download archived block verification</a><a href={`${ARCHIVE_ROOT}standby:state`} target="_blank" rel="noreferrer">Dec 7 archive exchange state</a><a href={`${ARCHIVE_ROOT}standby_source:state`} target="_blank" rel="noreferrer">Dec 7 archive source state</a><a href={`${FRESH_ROOT}standby:state`} target="_blank" rel="noreferrer">Dec 14 fresh exchange state</a><a href={`${FRESH_ROOT}standby_source:state`} target="_blank" rel="noreferrer">Dec 14 fresh source state</a></div><p>December 7 links identify the recorded deployment. December 14 links open the fresh deployment as separate live observations; public pages may be unavailable or lagging. The walkthrough remains the December 7 archive.</p><pre tabIndex={0}>{JSON.stringify(f,null,2)}</pre></details></div>}
  <section className="j-limits"><h2>What this does—and does not—show.</h2><p>Native Gno realms compose source custody, exact consent, principal rights and original rewards. Principal/yield separation and multi-party matching have prior art. This is an executed composition, not a worldwide-first financial primitive.</p><p>No external demand, independent adoption, BUBBLE integration, production wallet or net-profit claim. Live local reproduction is a separate development mode with explicit demo signers.</p></section></main><footer className="j-footer"><span>STANDBY · source-backed release rights · recorded evidence, not live execution</span><GnoAttribution /></footer></div>;
}
