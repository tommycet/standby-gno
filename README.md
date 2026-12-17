# STANDBY

STANDBY is a Gno application for timed deposits and transferable principal collection rights. A deposit keeps its original release time when its collection rights move; its funded reward remains assigned to the original depositor.

## Live testnet app

The interactive app at **/app** connects to Adena and reads the deployed STANDBY realms on Onyx testnet. After the wallet owner approves a request, it can:

- create a timed deposit with **Originate**;
- collect principal after the source release time with **ClaimPrincipal**;
- withdraw a funded reward as its original beneficiary with **ClaimReward**.

Adena signs each transaction from the connected wallet. The app does not receive or store private keys. Principal is sent separately from the wallet’s network fee, which Adena shows before signing. New deposits also use the shared, finite Onyx reward reserve; the app reads that reserve before enabling a deposit.

The on-chain realms also implement the multi-party **Propose**, **Authorize**, and **Execute** exchange. Those calls are not exposed in the current wallet interface. The recorded exchange at **/judge** uses team-controlled signers and retained receipts; it is read-only and does not count as a new wallet transaction.

## Site pages

- **/** — Product overview
- **/app** — Live Onyx wallet app
- **/docs** — Documentation index
- **/docs/getting-started** — Adena, testnet funds, and first deposit
- **/docs/how-it-works** — Contract and deposit behavior
- **/docs/network** — Onyx network and transaction details
- **/docs/recorded-proof** — Archive scope and evidence limits
- **/judge** — Read-only recorded exchange walkthrough

## Try the live app

1. Install Adena from the [official wallet site](https://www.adena.app/).
2. In Adena, select Onyx testnet (onyx-1) and request test GNOT from the [Gno Faucet Hub](https://faucet.gno.land/).
3. Open **/app**, connect Adena, choose a principal and release time, then review the transaction and fee in the wallet.
4. After the selected release time, return with the same wallet to collect principal. The original beneficiary can withdraw the funded reward separately.

Test GNOT has no mainnet value. Faucet access and the shared reward reserve may be limited. The app does not deploy to or submit transactions on mainnet.

## Run locally

Requires Node.js 26.13 or newer and npm. From the repository root:

~~~sh
npm ci
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173
~~~

Open the local preview and visit **/**, **/app**, or any docs route above. The live app still reads public Onyx state and requires Adena for wallet actions. The archived walkthrough is available at **/judge**.

## Verify

The complete `npm test` suite unconditionally requires Linux with readable `/proc` process metadata (including `/proc/self/stat` and `/proc/self/cmdline`), plus `/bin/sh`, Node 26.13 or newer and installed npm dependencies.

~~~sh
npm ci
npm test
npm run build
~~~

The browser wallet flow has a separate scoped check: `npm run test:e2e:site`. It needs the installed Playwright Chromium browser. The recorded-view checks use `npm run test:e2e:production` with a built preview on port 4173; see the [development guide](docs/build/DEVELOPMENT.md).

## Project layout

- chain/standby/ — Collection rights, exchange consent, and settlement.
- chain/standby_source/ — Source custody, maturity, and prefunded rewards.
- apps/web/ — Product site, wallet app, and recorded walkthrough.
- server/ — Local development adapter and receipt handling.
- docs/build/ — Engineering notes, judge materials, and verification records.

No mainnet deployment has occurred. See [mainnet deployment readiness](docs/release/MAINNET-DEPLOYMENT.md) for the current release requirements and [the development guide](docs/build/DEVELOPMENT.md) for local workflows.

## License

[MIT](LICENSE).
