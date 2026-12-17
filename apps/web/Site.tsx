import { useEffect } from 'react';
import type { ReactNode } from 'react';
import Judge from './Judge';
import WalletDemo from './WalletDemo';
import './site.css';

const docs = [
  { href: '/docs/getting-started', label: 'Getting started', note: 'Connect a wallet and make a testnet deposit.' },
  { href: '/docs/how-it-works', label: 'How it works', note: 'The source, rights and reward flow.' },
  { href: '/docs/network', label: 'Network and safety', note: 'Onyx paths, fees and transaction boundaries.' },
  { href: '/docs/recorded-proof', label: 'Recorded proof', note: 'What the archived walkthrough establishes.' },
];

function Mark() {
  return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 4h24v7H12v5h16v12H4v-7h16v-5H4z" fill="currentColor" /></svg>;
}

function Header({ current }: { current: string }) {
  return <header className="site-header">
    <a className="site-brand" href="/" aria-label="STANDBY overview"><Mark /><span>STANDBY</span></a>
    <nav className="site-nav" aria-label="Main navigation">
      <a href="/" aria-current={current === '/' ? 'page' : undefined}>Overview</a>
      <a href="/app" aria-current={current === '/app' ? 'page' : undefined}>Live app</a>
      <a href="/docs" aria-current={current.startsWith('/docs') ? 'page' : undefined}>Docs</a>
      <a href="/judge" aria-current={current === '/judge' ? 'page' : undefined}>Recorded proof</a>
    </nav>
    <a className="site-header-action" href="/app">Open testnet app <span aria-hidden="true">↗</span></a>
  </header>;
}

function Footer() {
  return <footer className="site-footer">
    <a className="site-brand" href="/"><Mark /><span>STANDBY</span></a>
    <p>Gno deposit rights, with source dates and original rewards kept visible.</p>
    <nav aria-label="Footer navigation"><a href="/docs">Docs</a><a href="/app">Live app</a><a href="/judge">Recorded proof</a></nav>
    <small>Onyx testnet demo · test tokens have no mainnet value</small>
  </footer>;
}

function ReleaseDiagram() {
  return <div className="release-diagram" role="img" aria-label="Principal collection rights can move between wallets while the source release time and original reward beneficiary remain unchanged">
    <div className="diagram-heading"><span>ONE SOURCE</span><span>RIGHTS CAN MOVE</span><span>SOURCE DATE STAYS</span></div>
    <svg viewBox="0 0 780 370" aria-hidden="true">
      <path className="diagram-track" d="M84 105H694" />
      <path className="diagram-track diagram-track-muted" d="M84 275H694" />
      <path className="diagram-move" d="M210 142C290 165 365 210 475 237" />
      <circle className="diagram-dot" cx="84" cy="105" r="10" />
      <circle className="diagram-dot" cx="694" cy="105" r="10" />
      <circle className="diagram-dot diagram-dot-lime" cx="84" cy="275" r="10" />
      <circle className="diagram-dot diagram-dot-lime" cx="694" cy="275" r="10" />
      <rect className="diagram-transfer" x="197" y="94" width="26" height="22" rx="4" />
      <rect className="diagram-transfer diagram-transfer-next" x="462" y="264" width="26" height="22" rx="4" />
      <path className="diagram-date" d="M694 105v170" />
      <path className="diagram-date-cap" d="M681 190h26" />
    </svg>
    <div className="diagram-label diagram-label-left"><strong>Deposit begins</strong><span>Principal stays in the source.</span></div>
    <div className="diagram-label diagram-label-move"><strong>Holder changes</strong><span>Collection rights move by agreement.</span></div>
    <div className="diagram-label diagram-label-end"><strong>Release date</strong><span>Original reward stays with its beneficiary.</span></div>
    <div className="diagram-legend"><span><i className="legend-principal"></i> principal ownership</span><span><i className="legend-reward"></i> original reward</span><span><i className="legend-date"></i> fixed source date</span></div>
  </div>;
}

function FlowDiagram() {
  return <ol className="flow-steps" aria-label="Deposit lifecycle with an optional exchange">
    <li>
      <span className="flow-number">01</span>
      <div><h3>Create a deposit</h3><p>The source records the amount, the release date and who keeps the original reward.</p></div>
    </li>
    <li>
      <span className="flow-number">02</span>
      <div><h3>Exchange if needed</h3><p>All three holders approve the same terms. The payer executes with the agreed compensation and application fee.</p></div>
    </li>
    <li>
      <span className="flow-number">03</span>
      <div><h3>Collect after release</h3><p>Each holder can claim their principal share after its source matures. The original beneficiary withdraws the reward separately.</p></div>
    </li>
  </ol>;
}

function SettlementDiagram() {
  return <figure className="settlement-diagram" aria-labelledby="settlement-caption">
    <figcaption className="settlement-source" id="settlement-caption"><span>After the source release date</span><strong>Two separate claims</strong></figcaption>
    <div className="settlement-branches">
      <div className="settlement-branch settlement-branch-principal"><span>Principal</span><strong>Current rights holders</strong><small>Each holder collects the amount assigned to their address.</small></div>
      <div className="settlement-branch settlement-branch-reward"><span>Original reward</span><strong>Original beneficiary</strong><small>Can withdraw the reward credit after principal collection.</small></div>
    </div>
  </figure>;
}

function Home() {
  return <main id="main-content" className="site-main home-page">
    <section className="home-hero">
      <div className="home-copy">
        <p className="site-overline">Gno deposit rights</p>
        <h1>Trade the right to collect.<br /><span>Keep the original schedule.</span></h1>
        <p className="site-lede">STANDBY lets deposit holders reassign principal collection rights without changing the source release date or who owns its original reward.</p>
        <div className="hero-actions"><a className="site-button" href="/app">Try the Onyx testnet app <span aria-hidden="true">↗</span></a><a className="site-underlink" href="/docs/how-it-works">How it works</a></div>
        <p className="hero-caption">Adena wallet required. The live app submits deposits and eligible claims to Onyx testnet; the recorded exchange is a separate read-only archive.</p>
      </div>
      <ReleaseDiagram />
    </section>

    <section className="home-product" aria-labelledby="product-title">
      <div className="product-heading"><p className="site-overline">What the product does</p><h2 id="product-title">One source. Three things to track.</h2></div>
      <div className="product-rows">
        <article><span>01</span><div><h3>Principal rights</h3><p>See who holds the right to collect each deposit’s principal after its release.</p></div><a href="/docs/how-it-works#principal">Details</a></article>
        <article><span>02</span><div><h3>Source maturity</h3><p>Keep the original release date attached to the source when ownership rights change.</p></div><a href="/docs/how-it-works#maturity">Details</a></article>
        <article><span>03</span><div><h3>Original rewards</h3><p>Track reward credits separately, so a principal transfer does not redirect the original beneficiary’s reward.</p></div><a href="/docs/how-it-works#rewards">Details</a></article>
      </div>
    </section>

    <section className="home-explainer" aria-labelledby="explainer-title">
      <div className="explainer-heading">
        <p className="site-overline">Why exchange collection rights?</p>
        <h2 id="explainer-title">The deposit stays in one place. The claim can move.</h2>
        <div className="explainer-copy"><p>A timed deposit has a fixed release date. Your plans may change before it arrives. STANDBY lets holders who need different collection dates agree on an exchange.</p><p>You receive rights in other deposits, while the other holders receive rights in yours. Each source deposit keeps its release date and original reward beneficiary.</p></div>
      </div>
      <p className="flow-caption">The full protocol · exchange shown in <a href="/judge">recorded proof</a></p>
      <FlowDiagram />
      <div className="settlement-row">
        <div className="settlement-copy"><p className="site-overline">Who gets what</p><h3>Changing the holder keeps the original reward intact.</h3><p>Principal is the amount deposited. The right to collect it can be split between holders. The original reward has its own beneficiary, even when that person no longer holds principal rights.</p><p>Both are claimed from the contract. A date passing does not send funds to a wallet automatically.</p><a className="site-underlink" href="/docs/how-it-works#rewards">How collection works <span aria-hidden="true">↗</span></a></div>
        <SettlementDiagram />
      </div>
      <aside className="home-explainer-note"><strong>Try it today</strong><span>The live Onyx app lets you create a deposit and claim eligible principal and rewards. The exchange walkthrough uses recorded testnet receipts. Demo rewards come from a funded test reserve.</span></aside>
    </section>

    <section className="home-dark" aria-labelledby="demo-title">
      <div><p className="site-overline">Live on Onyx testnet</p><h2 id="demo-title">Use your own wallet.</h2><p>Connect Adena to create a deposit from your address. When its chosen release time passes, come back to collect principal and withdraw the funded reward.</p><a className="site-button site-button-light" href="/app">Open the live app <span aria-hidden="true">↗</span></a><div className="dark-links"><a href="/docs">Read the docs <span aria-hidden="true">↗</span></a><a href="/judge">View recorded exchange proof <span aria-hidden="true">↗</span></a></div></div>
      <div className="dark-details"><p>Wallet-signed testnet calls</p><strong>Originate → collect → withdraw</strong><span>Each step is submitted from the connected wallet. The fee appears in Adena before approval.</span></div>
    </section>
  </main>;
}

function DocsIndex() {
  return <article className="docs-article">
    <p className="site-overline">Documentation</p><h1>STANDBY docs</h1>
    <p className="docs-lede">STANDBY is a Gno application for managing collection rights on timed deposits. These pages explain the product, the live testnet flow and what the archived proof contains.</p>
    <div className="docs-index-list">{docs.map((item, index) => <a href={item.href} key={item.href}><span>0{index + 1}</span><div><h2>{item.label}</h2><p>{item.note}</p></div><b aria-hidden="true">↗</b></a>)}</div>
    <aside className="docs-callout"><strong>Start with the live app</strong><p>To send a real testnet action from your wallet, open the app and connect Adena.</p><a href="/app">Open the Onyx app</a></aside>
  </article>;
}

function GettingStarted() {
  return <article className="docs-article">
    <p className="site-overline">Docs / Getting started</p><h1>Make a testnet deposit.</h1>
    <p className="docs-lede">Bring an Adena wallet with Onyx test GNOT. The live app reads the public chain and asks your wallet to sign each transaction.</p>
    <ol className="docs-steps">
      <li><h2>Install Adena</h2><p>Get the wallet from the <a href="https://www.adena.app/" target="_blank" rel="noreferrer">official Adena site</a>. Create or select a wallet in Adena. STANDBY never asks for its recovery phrase or private key.</p></li>
      <li><h2>Get Onyx test GNOT</h2><p>Select Onyx testnet (<code>onyx-1</code>) in Adena, then request test tokens from the <a href="https://faucet.gno.land/" target="_blank" rel="noreferrer">Gno Faucet Hub</a>. Keep enough for the deposit and the separate network fee.</p></li>
      <li><h2>Connect the live app</h2><p>Open <a href="/app">the STANDBY app</a> and approve its connection request. It checks Adena’s public address and chain ID, then reads the shared reward reserve and current Onyx block.</p></li>
      <li><h2>Set the deposit</h2><p>Enter a whole-number principal in ugnot and choose a release time later than the latest Onyx block. The app checks the amount against the reward reserve before enabling the wallet request.</p></li>
      <li><h2>Review and sign in Adena</h2><p>The app requests <code>Originate</code> with the exact principal and release time. Adena shows the network fee separately. Confirm the destination, amount and fee before signing.</p></li>
      <li><h2>Return after release</h2><p>Reconnect the same wallet after the source matures, then select <code>Collect principal</code>. The original beneficiary can withdraw the funded reward in a separate transaction.</p></li>
    </ol>
    <aside className="docs-callout docs-callout-amber"><strong>Onyx testnet only</strong><p>Test GNOT has no mainnet value. Faucet access and the shared reward reserve may be limited. The frontend currently exposes deposits and eligible claims; multi-party rights exchange calls are documented separately and are not part of this wallet flow.</p></aside>
  </article>;
}

function HowItWorks() {
  return <article className="docs-article">
    <p className="site-overline">Docs / Protocol</p><h1>How STANDBY handles a deposit.</h1>
    <p className="docs-lede">The exchange realm records principal ownership and consent. A separate source realm tracks custody, maturity and the reward pool.</p>
    <section className="docs-section" id="principal"><p className="site-overline">01 · Principal</p><h2>Collection rights follow the holder record.</h2><p><code>Originate</code> creates a source deposit and assigns the first principal position to the wallet that called it. Holders can propose a reciprocal exchange using <code>Propose</code>; each named participant must call <code>Authorize</code> before the payer can call <code>Execute</code> with the exact accepted fee.</p><p>The live judge app currently exposes a wallet-signed deposit, principal collection and reward withdrawal. It does not present the team-controlled exchange fixture as independent wallet consent.</p></section>
    <section className="docs-section" id="maturity"><p className="site-overline">02 · Source date</p><h2>The original release time stays attached.</h2><p>Every source stores its release time when created. A collection attempt checks that timestamp on chain. Transferring principal rights does not extend or restart that source clock.</p></section>
    <section className="docs-section" id="rewards"><p className="site-overline">03 · Rewards</p><h2>The original beneficiary remains recorded.</h2><p>The source reserve funds the 5% reward when a deposit is created. When a principal holder collects after maturity, STANDBY records the reward credit for the original beneficiary. <code>ClaimReward</code> is a separate call restricted to that beneficiary.</p></section>
    <div className="docs-methods"><span>Originate</span><span>Propose</span><span>Authorize / Revoke</span><span>Execute</span><span>ClaimPrincipal</span><span>ClaimReward</span></div>
  </article>;
}

function NetworkDocs() {
  return <article className="docs-article">
    <p className="site-overline">Docs / Network and safety</p><h1>Network details.</h1>
    <p className="docs-lede">The public interactive page targets the existing STANDBY deployment on Onyx testnet. It makes no mainnet calls.</p>
    <dl className="network-facts">
      <div><dt>Network</dt><dd>Onyx public testnet</dd></div><div><dt>Chain ID</dt><dd><code>onyx-1</code></dd></div>
      <div><dt>RPC</dt><dd><a href="https://rpc.onyx.testnets.gno.land/status" target="_blank" rel="noreferrer"><code>rpc.onyx.testnets.gno.land</code></a></dd></div>
      <div><dt>Exchange realm</dt><dd><a href="https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby:state" target="_blank" rel="noreferrer"><code>gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby</code></a></dd></div>
      <div><dt>Source realm</dt><dd><a href="https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source:state" target="_blank" rel="noreferrer"><code>gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source</code></a></dd></div>
    </dl>
    <section className="docs-section"><h2>What a wallet action does</h2><p>The browser requests the Adena wallet to sign one Gno <code>/vm.m_call</code>. The app does not relay it through the old development API or a server-held signer. A pending-action guard prevents accidental resubmission while the app rereads public state.</p><p>Onyx state can lag or become unavailable. An accepted wallet request is shown as confirmed only when the public realm reflects the expected change. Refresh reads state; it never sends a second transaction.</p></section>
    <aside className="docs-callout docs-callout-amber"><strong>Fees are separate</strong><p>The attached principal is not the transaction fee. Adena shows the fee in its approval screen; the fee can exceed these deliberately small testnet amounts. Review the wallet prompt before signing.</p></aside>
  </article>;
}

function RecordedDocs() {
  return <article className="docs-article">
    <p className="site-overline">Docs / Evidence</p><h1>Recorded proof and its limits.</h1>
    <p className="docs-lede">The recorded walkthrough demonstrates a completed Onyx exchange using retained receipts. It is a separate artifact from the wallet-connected app.</p>
    <section className="docs-section"><h2>What the archive shows</h2><p>The December 7 recording walks through the agreement, changed principal rights, fee refusal and control, principal collection, original reward withdrawal and transaction receipts. Evidence data is checked against pinned release hashes before the walkthrough renders.</p><p>The archive is read-only. Its signers were controlled by the team, and the release dates in that run have passed. It is not a live network read, third-party audit, independent wallet-consent test or evidence of user demand.</p></section>
    <section className="docs-section"><h2>What the live app shows</h2><p>The live app reads current Onyx realm state and asks the connected Adena wallet to sign deposits and eligible claims. It does not import the archived receipts as current status.</p></section>
    <a className="site-button site-button-outline" href="/judge">Open the recorded walkthrough</a>
  </article>;
}

const pages: Record<string, { title: string; component: () => ReactNode }> = {
  '/docs': { title: 'STANDBY docs', component: DocsIndex },
  '/docs/getting-started': { title: 'Getting started', component: GettingStarted },
  '/docs/how-it-works': { title: 'How it works', component: HowItWorks },
  '/docs/network': { title: 'Network and safety', component: NetworkDocs },
  '/docs/recorded-proof': { title: 'Recorded proof', component: RecordedDocs },
};

function Docs({ path }: { path: string }) {
  const page = pages[path] || pages['/docs'];
  const Content = page.component;
  return <main id="main-content" className="site-main docs-page">
    <div className="docs-shell">
      <aside className="docs-sidebar"><p className="site-overline">STANDBY / DOCS</p><a className="docs-home" href="/docs">Documentation home</a><nav aria-label="Documentation pages">{docs.map(item => <a key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}>{item.label}</a>)}</nav><a className="docs-side-cta" href="/app">Open live app <span aria-hidden="true">↗</span></a></aside>
      <Content />
    </div>
  </main>;
}

export default function Site() {
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  const isDocs = path.startsWith('/docs');
  const pageTitle = isDocs ? (pages[path] || pages['/docs']).title : path === '/app' ? 'Live app' : path === '/judge' ? 'Recorded proof' : 'Overview';
  useEffect(() => { document.title = pageTitle + ' · STANDBY'; }, [pageTitle]);
  if (path === '/judge') return <Judge />;
  return <div className="site-shell"><a className="skip-link" href="#main-content">Skip to content</a><Header current={isDocs ? '/docs' : path} />
    {path === '/app' ? <WalletDemo /> : isDocs ? <Docs path={path} /> : path === '/' || path === '/rewards' ? <Home /> : <main id="main-content" className="site-main not-found"><p className="site-overline">Page not found</p><h1>That page isn’t here.</h1><a className="site-button" href="/">Back to the overview</a></main>}
    <Footer />
  </div>;
}
