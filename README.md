# STANDBY

## Overview

STANDBY is a three-party exchange for locked Gno deposits. Holders approve exact terms to transfer collection rights between deposits while each source keeps its maturity date. Settlement pays agreed compensation, and a funded reward remains attached to the depositor who created it.

The project contains two Gno realms, a typed transaction adapter, and a React application. The public walkthrough reads saved Onyx testnet receipts; it does not connect a wallet or submit transactions.

## Product flow

1. A depositor creates a source-backed principal deposit and may fund an original reward.
2. Holders propose how principal collection rights and compensation will be reassigned.
3. The affected holders authorize the exact settlement terms.
4. The exchange records the new rights. Each source maturity and original reward beneficiary stays fixed.
5. After maturity, a principal holder collects the source. Its funded reward can then be claimed by the original depositor.

## Run the recorded walkthrough

The production build displays a read-only walkthrough from retained receipts. It needs Node.js 26.13 or newer and npm.

For a five-minute judge script and concise answers to likely questions, see the [judge kit](docs/build/JUDGE-KIT.md).

```sh
npm ci
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173
```

Open the local address and select **See the recorded exchange**. The walkthrough includes the agreement, changed rights, fee-control proof, principal collection, original reward, and receipt-level costs.

## Implementation

- [`chain/`](chain/README.md) contains the source and exchange realms. The source realm holds deposits and reward credits; the exchange realm checks authorization and settles collection rights.
- [`server/`](server/application.ts) contains the typed transaction adapter and committed-result checks.
- [`apps/web/`](apps/web/App.tsx) contains the exchange interface and recorded walkthrough.
- [Development guide](docs/build/DEVELOPMENT.md) covers local setup, verification, and recovery.

## Evidence and limits

The included Onyx record covers a test settlement, a refused altered-fee call, principal collection, reward withdrawal, and a refused replay. Amounts are shown in mGNOT; 1 mGNOT equals 0.001 GNOT. The example is team-controlled and prefunded. It does not establish independent consent, outside demand, production use, or a positive return. The [verification record](docs/build/VERIFICATION.md) explains the evidence and its limits.

## Release status

No mainnet deployment has occurred. A read-only check on December 17, 2026 confirmed `gnoland-1`; the same testnet deployer’s balance query returned an empty value, so funding is unverified. This checkout has no pinned mainnet toolchain, reviewed mainnet deploy command, or package cost simulations. Keep the deployer key outside the repository. See the [mainnet release procedure](docs/release/MAINNET-DEPLOYMENT.md) and [submission checklist](docs/build/SUBMISSION.md) for the remaining gates.

The initial screening cutoff has passed, and the organizer says no more GNOT support batches will be sent. The final BUIDL deadline is December 18, 2026 at 01:00 UTC. The organizer also says builds that received no GNOT in either batch are not prize-eligible; the owner must check the authenticated account to confirm this build’s status. See the [event record](docs/release/EVENT.md).

## Development

The complete `npm test` suite unconditionally requires Linux with readable `/proc` process metadata (including `/proc/self/stat` and `/proc/self/cmdline`), plus `/bin/sh`, Node 26.13 or newer and installed npm dependencies.

```sh
npm test
```

For protocol rules, see the [implementation contract](docs/build/CONTRACT.md). For the example economics and prior art, see [economics](docs/release/ECONOMICS.md), [prior art](docs/release/PRIOR-ART.md), and [protocol limits](LIMITS.md).

## License

[MIT](LICENSE).
