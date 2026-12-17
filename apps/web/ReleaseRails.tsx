export default function ReleaseRails() {
  return <figure className="j-rails" aria-labelledby="release-rails-title">
    <figcaption>
      <span className="j-kicker">How STANDBY works</span>
      <h2 id="release-rails-title">Rights can move.<br />Dates stay fixed.</h2>
      <p>Holders can change who collects principal after maturity while each source keeps its original release date.</p>
    </figcaption>
    <div className="j-rail">
      <div className="j-rail-heading"><span>Source deposit</span><span>Original maturity</span></div>
      <div className="j-rail-track" aria-hidden="true"><i /><i /></div>
      <div className="j-rail-holders"><span>Principal stays backed by its source</span></div>
    </div>
    <div className="j-rail j-rail-later">
      <div className="j-rail-heading"><span>Collection rights</span><span>Can be reassigned</span></div>
      <div className="j-rail-track" aria-hidden="true"><i /><i /></div>
      <div className="j-rail-holders"><span>Exact approvals set the new holders</span></div>
    </div>
    <div className="j-rail-reward">
      <span className="j-reward-symbol" aria-hidden="true">↳</span>
      <p><strong>Original reward stays with its depositor.</strong><span>The source depositor retains the reward even when collection rights move. A funded reward is claimable after source collection.</span></p>
    </div>
  </figure>;
}
