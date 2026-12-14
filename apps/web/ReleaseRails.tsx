import type { AcceptedEvidence } from './judge-evidence';
import { milli } from './judge-release';

export default function ReleaseRails({ evidence }: { evidence: AcceptedEvidence }) {
  const { flow, derived } = evidence;
  const later = flow.exchanged.realm.deposits.find(deposit => deposit.id === flow.main.laterId)!;
  const rights = (party: 'mara' | 'alice' | 'bob') => milli(later.positions.filter(position => position.owner === flow.exchanged.accounts[party]).reduce((sum, position) => sum + BigInt(position.amount), 0n).toString());
  return <figure className="j-rails" aria-labelledby="release-rails-title">
    <figcaption><span className="j-kicker">The recorded agreement</span><h2 id="release-rails-title">Same release dates.<br />New holders.</h2><p>Reassigned principal rights in mGNOT.<br />Not immediate cash.</p></figcaption>
    <div className="j-rail"><div className="j-rail-heading"><span>Earlier release</span><span>Dates unchanged</span></div><div className="j-rail-track" aria-hidden="true"><i /><i /></div><div className="j-rail-holders"><span><b>{milli(derived.maraEarlyPrincipal)}</b> Mara</span><span><b>{milli(derived.bobReserve)}</b> Bob</span></div></div>
    <div className="j-rail j-rail-later"><div className="j-rail-heading"><span>Later release</span><span>Source-backed</span></div><div className="j-rail-track" aria-hidden="true"><i /><i /></div><div className="j-rail-holders"><span><b>{rights('mara')}</b> Mara</span><span><b>{rights('alice')}</b> Alice</span><span><b>{rights('bob')}</b> Bob</span></div></div>
    <div className="j-rail-reward"><span className="j-reward-symbol" aria-hidden="true">↳</span><p><strong>Alice keeps her original reward.</strong><span>{milli(derived.rewardGross)} mGNOT paid after a principal holder collected the source. Prefunded, not market yield.</span></p></div>
  </figure>;
}
