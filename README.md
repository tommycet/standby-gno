# STANDBY

**Change who waits. Keep the source’s commitment.**

Mara committed 100 GNOT for a later release and now needs 65 earlier. Alice and Bob accept a longer wait. After setup and three-holder authorization, one Gno Execute applies the agreed principal-rights exchange: Mara gets 65 earlier and keeps 35 later; Alice gets 40 later; Bob gets 25 later and keeps 5 earlier. Mara separately funds 0.90 for Alice, 0.60 for Bob and a 0.10 application fee. Chain costs are additional. Source release dates stay fixed.

At actual early maturity, the source pays its whole 70 principal. The exchange pays Mara 65 and reserves Bob’s remaining 5 against his source deposit. Alice owns zero principal in her original deposit, but its original reward beneficiary stays Alice. After a principal holder collects that source and funds the credit, the separate `/rewards` client discovers and pays her original 2 GNOT reward through the same public realm. Alice cannot trigger source collection herself once she holds none of its principal.

This is a **Gno application with archived and fresh Onyx testnet deployments**, real signed native transactions, an authored prefunded source and a responsive React frontend. The fresh December 14 deployment completed its main exchange once, then a resumed run collected 65 mGNOT principal, paid Alice’s original 2 mGNOT reward, and verified a refused replay. The separate fee-proof batch expired before continuation and was left untouched; the complete fee refusal/control remains in the clearly dated December 7 archive. At 2026-12-14 14:25:03 UTC the Onyx RPC reported `onyx-1`, height 1856508, and `catching_up: false`; both fresh realm state pages returned HTTP 200 around 14:24 UTC. The complete local example uses GNOT; public functional demonstrations use mGNOT (1 mGNOT = 0.001 GNOT). Named demo accounts and rewards are fixtures; they do not establish demand, independent users or market yield. Hackathon screening, mainnet deployment and submission are not claimed. [Verification and limits](docs/build/VERIFICATION.md).

## For judges: 60 seconds

The production browser build opens a read-only walkthrough of the actual December 7 Onyx archive. No wallet, local chain, signer or API is mounted. In development, the existing live exchange remains at `/` and the recorded view is at `/judge`.

```sh
npm ci
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173
```

Open the printed local preview address. Inspect the reciprocal deal, select **See the recorded exchange**, then step through exact consent, principal payment and the original reward. The evidence panel downloads the exact flow and archived block verification. Byte pinning binds the view to the retained publisher archive, not independent consensus or fresh RPC state. Current public realm links are separate observations.

![Read-only recorded deal, showing all three holders and the fixture boundary](apps/web/public/judge-priced-overview.png)

The reference-led redesign uses a light editorial layout, original release-rights rails and a first-screen recorded action on phones. It draws on inspected current Morpho and Spark frontends, not their assets or financial claims. [Design references and checks](docs/release/DESIGN.md).

![Current 390px recorded walkthrough, with the no-transaction boundary and primary action](apps/web/public/judge-priced-mobile.png)

The owner will shoot and approve the submission video. Use the [recording handoff](docs/release/OWNER-RECORDING.md) for the actual walkthrough and evidence sequence. Existing [90-second alternate](docs/media/standby-judge-film.mp4) and [62-second edit](research/final-qa/standby-captioned-demo.mp4) remain unchanged historical references, not an approved final video. [Media provenance](docs/build/VIDEO-CLARITY.md).

## Run the live local flow

Requires Linux with readable `/proc/self/stat` and `/proc/self/cmdline` for local process ownership and cleanup, Node 26.13 or newer, npm, Git and Go with automatic toolchain download enabled. The pinned Gno revision declares Go 1.25.9. No existing wallet or user funds are used. The recorded production walkthrough above needs only Node/npm and installed dependencies; it does not use the local native launcher.

```sh
(
  set -eu
  if [ "$(uname -s)" != Linux ] || ! test -r /proc/self/stat || ! test -r /proc/self/cmdline; then
    printf '%s\n' 'Local node ownership/cleanup requires Linux with readable /proc.' >&2
    exit 1
  fi
  npm ci
  npm run toolchain:install
  npm run test:chain
  npm run chain:start
  npm run dev
)
```

Open the printed local dev address. Select **Fund the real demo**, authorize the exact terms as Mara, Alice and Bob, then execute. The early source matures about two real minutes after funding; collection stays disabled until committed chain time is strictly after that release. Collect to receive 65, then open **Rewards client** and withdraw Alice’s 2. The default interval is chosen for demonstration, not a claim about an external issuer’s maturity.

Expand **Separate proof batch**, authorize its three participants, and run the fee refusal/control. Both calls attach exactly 1.60. The first changes only the accepted fee from 0.100000 to 0.100001 and must fail without changing the realm, source or grants. The original fee then succeeds on that same batch. Compared snapshots, signed arguments, funding and both receipts are inspectable and downloadable.

The server binds loopback only and signs with published, worthless development keys in `.local/standby/keys`. The app labels that mode explicitly. `/api/state` and both Gno `Render("state")` views read actual chain state. The adapter stores receipt evidence and fixture identifiers, not a financial ledger. A fresh browser context can open `/rewards` without exchange cookies or browser storage; it is another team-authored client, not evidence of third-party adoption.

If a known submitted transaction has a pending receipt after an RPC read failure, run `npm run receipt:reconcile` (or `STANDBY_NETWORK=onyx npm run receipt:reconcile` for public Onyx). It reads the exact known hash/height and updates local receipt evidence; it never signs or broadcasts. Committed chain results determine success even when the CLI response failed. Receipt reconciliation does not clear an application-held writer hold or authorize a retry. Follow [application writer and setup recovery](docs/release/APPLICATION-RECOVERY.md): quiesce entrypoints, retain the run, establish independent evidence of the exact owned writer/setup owner's exit, inspect the exact original request and committed outcome, then archive only the inspected markers and restart the application to discard its in-memory hold. If owner exit or outcome remains uncertain, keep the hold. Receipt request fields rely on the trusted native invocation and local journal; uncertain attribution requires independent verification of the committed message and signer before release.

The launcher preserves existing runs. To create a fresh run: stop the dev server, run `npm run chain:stop`, move `.local/standby` to an unused backup path, then run `npm run chain:start` and `npm run dev`. Keep the backup to retain its receipts. Do not replay a request whose transaction outcome is unknown; inspect chain state and receipts first.

## Public Onyx deployment

The fresh [exchange](https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby:state) and [funded source](https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source:state) were deployed on `onyx-1` on December 14, 2026, using a newly generated operator wallet whose encrypted recovery material is stored outside the repository. At height 1856508 (2026-12-14 14:25:03 UTC), the RPC reported `catching_up: false`; both public state views returned HTTP 200 around 14:24 UTC. The Onyx GPAS status page marked the fresh source path passed at 13:28:48 UTC and the exchange path passed at 13:29:33 UTC. The signed main exchange committed once at height 1855815. Its 65 mGNOT principal claim committed at 1856478, Alice’s original 2 mGNOT reward at 1856480, and a reward replay was refused at 1856481. The separate fee-proof batch expired before the resumed run and received no authorizations or settlement; the fully executed fee refusal/control is preserved in the December 7 archive. These are deliberately small functional amounts. Native chain costs exceed the demo payouts, so gross transfers do not imply a net wallet gain. The later 100 mGNOT deposit remained uncollected at the 14:25 UTC snapshot, with release scheduled for 14:42:46 UTC; its later collection is not verified. GPAS package passes do not confirm separate internal screening or GNOT allocation. [Deployment and execution evidence](docs/build/VERIFICATION.md).

If you have separately prepared the public demo configuration and testnet-only keys on your own machine, stop the local dev server and run `npm run dev:onyx`. The clean source export intentionally includes neither that private configuration nor signer state. Its production recorded walkthrough needs neither. The live frontend remains served locally and queries the configured public realms; all three named accounts share the loopback adapter's control. This is not an Adena wallet integration.

For a fresh deployment under your own new testnet namespace:

```sh
npm run onyx:prepare # creates fresh, isolated testnet-only keys and staged namespaced packages
npm run onyx:fund    # one legitimate operator faucet request; never automatically retries
npm run onyx:deploy  # funds the three demo actors, submits source first, awaits callable packages
STANDBY_EARLY_SECONDS=180 npm run dev:onyx
```

The faucet advertised 50 test GNOT once per address per 24 hours at the December 7 check; this is not guaranteed future availability. The deployment script preserves every attempted write, checks balances and refuses a blind repeat. Keep `.local/standby-onyx` private and backed up if you want continued control. Only module/import/realm identity paths change in the staged package; a SHA256 manifest records the exact deployed sources. [Recorded deployment requirements](docs/build/VERIFICATION.md) and [runtime attribution](docs/release/ATTRIBUTION.md).

## Live write health

The loopback adapter pauses signing unless the node explicitly reports synchronized status, a positive block height and valid timestamps. The bounded demo policy accepts a block at most 120 seconds old and an observation at most 30 seconds old; neither clock may be more than 30 seconds ahead. It checks at action entry and immediately before each signed call. Missing sync data does not authorize a write. A new HTTP response alone cannot make a lagging chain fresh. This is an interlock, not a consensus/finality guarantee; it never retries a possibly committed transaction.

## Verify it

The complete `npm test` suite unconditionally requires Linux with readable `/proc` process metadata (including `/proc/self/stat` and `/proc/self/cmdline`), plus `/bin/sh`, Node 26.13 or newer and installed npm dependencies.

Retained reproduction used cached dependencies and `--test-concurrency=1`; default test concurrency and uncached reproduction remain unverified.

```sh
npm test                         # HTTP boundary, GNOT/mGNOT formatting and receipt recovery
npm run build                    # strict frontend, server and test type checks; production bundle
npm run verify:evidence          # both saved signed flows + tamper self-check; count printed per flow
npm run toolchain:install        # pinned native prerequisites; needs Git, Go and network
npm run test:chain               # both original Gno suites, then native namespace-port controls
# npm run test:port              # port suite only: 11 tests including seven native mutation controls
npx playwright install chromium # once, for the browser suite
```

For production browser checks, follow the two-terminal production instructions below: build and keep the preview running before executing the test command.

`npm run build` needs Node and installed npm dependencies. The complete `npm test` suite uses shell and process-ownership fixtures even without a native toolchain. Native tests require the pinned `.toolchains` installation: `test:chain` includes `test:port`, which fails visibly when its native binary is absent. It never silently skips missing prerequisites. Use a disposable copy for native verification to preserve the historical `research/final-qa/chain-tests.txt` output in a frozen source package.

Browser checks have explicit scopes. Bare `test:e2e` exits with usage instead of collecting two incompatible signed scenarios. Collection runs no tests and needs no services:

~~~sh
npm run test:e2e:local:revoke -- --list
npm run test:e2e:local:flow -- --list
npm run test:e2e:production -- --list
npm run test:e2e:public:recovery -- --list
~~~

Run the complete local browser coverage in **two independently owned fresh local deployment copies**. The revoke scenario funds and settles its batch; the complete flow must start empty and cannot reuse that deployment. Environment changes alone do not reset chain state. Use the following shell recipe on Linux with readable `/proc/self/stat` and `/proc/self/cmdline`, from the source root after installing the pinned toolchain. It checks the platform before allocation or local state/key creation, then validates the allocated directory before copying. Pick a new directory each time; never copy `.local` or a prior receipt journal. The subshell leaves interactive caller options unchanged. If preparation fails, preserve the partially prepared copies and logs for inspection:

~~~sh
(
  set -eu
  if [ "$(uname -s)" != Linux ] || ! test -r /proc/self/stat || ! test -r /proc/self/cmdline; then
    printf '%s\n' 'Local node ownership/cleanup requires Linux with readable /proc.' >&2
    exit 1
  fi
  STANDBY_BROWSER_COPIES="$(mktemp -d)"
  case "$STANDBY_BROWSER_COPIES" in
    /*) ;;
    *) printf '%s\n' 'Copy allocation must return a nonempty absolute directory.' >&2; exit 1 ;;
  esac
  if [ "$STANDBY_BROWSER_COPIES" = / ] || ! test -d "$STANDBY_BROWSER_COPIES" || test -L "$STANDBY_BROWSER_COPIES" || ! test -O "$STANDBY_BROWSER_COPIES"; then
    printf '%s\n' 'Copy allocation must be an owned physical directory other than /.' >&2
    exit 1
  fi
  mkdir "$STANDBY_BROWSER_COPIES/revoke" "$STANDBY_BROWSER_COPIES/flow"
  for scenario in revoke flow; do
    cp -R apps chain docs research scripts server shared tests "$STANDBY_BROWSER_COPIES/$scenario/"
    cp package.json package-lock.json tsconfig.json vite.config.ts playwright.config.ts "$STANDBY_BROWSER_COPIES/$scenario/"
    cp -R .toolchains "$STANDBY_BROWSER_COPIES/$scenario/"
    (cd "$STANDBY_BROWSER_COPIES/$scenario" && npm ci)
  done
  printf 'Revoke copy: %s/revoke\nFlow copy: %s/flow\n' "$STANDBY_BROWSER_COPIES" "$STANDBY_BROWSER_COPIES"
)
~~~

Use the printed absolute copy paths in the terminals below. Keep `STANDBY_RESUME_CHECKPOINTS` and `STANDBY_RECOVERY_CHECKPOINTS` unset. Run the two scenarios sequentially: the launcher uses fixed loopback ports 26657, 4318 and 5173. If any are occupied, stop and resolve their ownership before starting; never stop an unrelated process. These commands use only the published worthless local fixture keys, with no public network deployment.

1. **Revoke copy.** In terminal A, change to the printed revoke path, run `STANDBY_NETWORK=local npm run chain:start`, then `STANDBY_NETWORK=local STANDBY_EARLY_SECONDS=240 npm run dev`. Wait for the API and Vite ready messages. In terminal B, change to that same revoke path and run:

   ~~~sh
   STANDBY_NETWORK=local STANDBY_EARLY_SECONDS=240 npm run test:e2e:local:revoke
   ~~~

   The 240-second setting is required in **both** the DEV/API process and the test process. The test checks empty state before funding and preserves its evidence in `test-results/local-revoke/`. It does not replace the complete-flow archive.
2. Stop terminal A's dev process with Ctrl-C. From the revoke copy, run `STANDBY_NETWORK=local npm run chain:stop`. Confirm its dev/API and node have exited before using the flow copy. Keep its `.local` state and test outputs, including any failure; do not delete or reuse them.
3. **Flow copy.** In terminal A, change to the printed flow path, run `STANDBY_NETWORK=local npm run chain:start`, then `STANDBY_NETWORK=local STANDBY_EARLY_SECONDS=120 npm run dev`. In terminal B, change to that same flow path and run:

   ~~~sh
   STANDBY_NETWORK=local STANDBY_EARLY_SECONDS=120 npm run test:e2e:local:flow
   ~~~

   This scope runs attribution, synthetic revoke/health/keyboard controls and the complete signed flow in serial order. Its early collection waits for actual committed chain time. Its outage/retry check follows the complete signed flow and reads its resulting state. Keep `test-results/local-flow/` and the freshly written `research/final-qa/flow-evidence.json` in this disposable copy; the source package's historical archive stays intact.
4. Stop the flow dev process with Ctrl-C, then run `STANDBY_NETWORK=local npm run chain:stop` from the flow copy. Confirm its dev/API and node have exited. Preserve both copies and all failure logs. On a signed-scenario failure, inspect its recorded chain/receipts before any further action; a new run needs a third fresh copy, never an automatic retry.

For the separate read-only production scope, return to the source root. No chain or API is needed. Build and keep the preview running in terminal A, then run the test in terminal B from the same source root:

~~~sh
# Terminal A
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173 --strictPort
# Terminal B
npm run test:e2e:production
~~~

The production command explicitly selects all six recorded-view suites, including cost/lifecycle checks, and supplies `JUDGE_BASE_URL=http://127.0.0.1:4173` (override only for another owned preview). Stop the preview with Ctrl-C after verification. Production tests use `test-results/production/`; some retained specs also write fresh shots under `docs/media/judge-shots/`. Keep each invocation's outputs before another run, since Playwright clears its selected output directory. `--output <fresh-directory>` and `--reporter=json` are supported on scoped commands for separate evidence retention.

Public browser recovery is a historical fixture-specific opt-in command: `test:e2e:public:recovery` collects exactly `public-recovery.spec.ts` and requires its matching archived transaction and preserved checkpoints. It submits a new signed refused reward replay and spends its native fee, even though principal and reward are not paid again. This differs from read-only `receipt:reconcile`. Execution requires explicit public authorization, a resolved writer hold under the application recovery procedure, and a separately configured own public adapter. Setting `STANDBY_NETWORK=onyx` and `STANDBY_RECOVERY_CHECKPOINTS` supplies test inputs, not that authorization or writer resolution; without them its one test is intentionally skipped. The local and production scopes do not collect it. Do not run a new signed flow against the already completed public fixture.

The browser suite checks actual bank deltas after chain costs, source liabilities, the 5 reserve, the untouched later 100, fee refusal/control, fresh-client reward discovery/payment/replay, responsive layouts, keyboard navigation, stale reads and outage recovery. It separately tests fail-closed archive loading, byte mutations and retry. The historical public recovery test requires matching recovery checkpoints, explicit public authorization and a resolved writer hold before its new signed refused replay; do not run a new signed flow against the already completed public fixture. Browser screenshots, traces and detailed results go to `test-results/` and `playwright-report/`; automatic video recording is off. Selected historical evidence is linked from [the verification record](docs/build/VERIFICATION.md).

No environment file or private key is required to build the recorded view. `STANDBY_NETWORK` selects the local default or `onyx` live adapter; `STANDBY_EARLY_SECONDS` changes a new fixture's maturity interval. Pass those optional settings on the command line. Vite supplies `import.meta.env.DEV` itself; it is not a user credential.

## What is implemented

- [Two Gno realms](chain/README.md): immutable exact batch terms, three grants, revision and expiry validation, whole-source collection, tagged principal reserves and funded original-beneficiary reward credits.
- [Typed adapter](server/application.ts) and [public JSON model](shared/model.ts): signed CLI calls, transaction-to-block matching, committed execution results and bank transfer receipts.
- [Modern browser clients](apps/web/App.tsx): responsive exchange and independent-session reward discovery, real pending/error/stale states, source custody and downloadable proof.
- [Demo script](docs/build/DEMO.md), [contract](docs/build/CONTRACT.md) and [independent reviews](research/final-qa/).

Frontend versions were verified against their registries: React 19.3.1, TypeScript 7.0.2, Vite 8.4.1, Tailwind 4.3.5 and Playwright 1.65.2. Exact versions and integrity hashes are locked in `package-lock.json`. Gno intentionally targets the deployed Onyx revision `296f29ac3a70e2110bdc84c0975aa43625b31132`, rather than an incompatible moving branch. [Technology pin and attribution](docs/release/ATTRIBUTION.md).

## Judging context and claim boundaries

The official Gnome Tavern rubric is technical 40%, appeal 20%, creativity 20% and documentation/demo 20%. The December 11 update requires working testnet at submission AND working mainnet by December 18, 2026 at 01:00 UTC, with its link and realm path at the top of BUIDL Details. Public source, README, video and a genuine Gno component are also mandatory. The second/final GNOT-support screening cutoff is December 16 at 01:00 UTC, with distribution by 13:00 UTC. A December 14 @_gnoland status says builds without GNOT were not selected for the next review and are not prize-eligible; the notices leave the improved-build/second-batch route's prize eligibility unclear. STANDBY's authenticated screening status is unknown. No mainnet deployment is recorded; the owner conditionally authorized it after the same testnet deployer receives GNOT on `gnoland-1`. At 19:09:59 UTC that address had no `gnoland-1` balance. See the [official event](https://dorahacks.io/hackathon/gnome-tavern/detail) and [dated event requirements](docs/release/EVENT.md). Local completion alone does not meet the public deployment requirement.

The contribution is the demonstrated composition of exact multi-holder principal exchange, unchanged source commitments and an original reward paid through another client on Gno. Principal/yield separation and multi-party matching have prior art; this is not a globally first financial primitive. [Prior-art comparison](docs/release/PRIOR-ART.md).

The authored source pays a prefunded fixture reward of principal/20. This is not BUBBLE redemption, legacy-position import or issuer support. [Protocol boundaries](LIMITS.md). Earlier concepts remain private dated research history and are superseded by this implementation.

The clean source is published under the [MIT license](LICENSE) at [github.com/tommycet/standby-gno](https://github.com/tommycet/standby-gno). An anonymous clone passed the recorded build, financial-evidence and native Gno checks; see [publication status](docs/release/PUBLICATION.md). No hackathon submission is claimed. The owner-shot final video remains pending; historical media is preserved rather than presented as that deliverable. [Submission copy and remaining steps](docs/build/SUBMISSION.md). Mainnet deployment is conditionally authorized after the same testnet deployer receives GNOT on `gnoland-1`; the funding condition is unmet. Owner video delivery/hosting, authenticated personal fields and actual BUIDL submission remain outstanding. The code-review and testing workflows use the vendored, attributed [Matt Pocock skills](docs/release/ATTRIBUTION.md#engineering-workflow-attribution) and installed Superpowers skills; their use does not imply endorsement or independent audit certification.


## Price a supplied bargain, including costs

The read-only [economic ledger and quote evaluator](docs/release/ECONOMICS.md) accounts for every recorded receipt, includes failed calls and source obligations, and rejects missing counterparties, insufficient rights, incompatible dates, missing willingness and insufficient separate cash. Run `node scripts/analyze-economics.mjs`. An arithmetic MATCH means only supplied hypothetical constraints passed; it is not an offer, independent consent or a transaction. The recorded team terms alone return NO_MATCH because external willingness is unknown.

[Public problem evidence and alternatives](docs/release/PUBLIC-EVIDENCE.md) establish analogous lockup complaints, not demand for STANDBY. No non-team counterparties, executable same-asset alternative quote or source-maintainer endorsement is claimed. Native Gno source-port tests and the [minimal source interface](docs/release/SOURCE-INTERFACE.md) expose exact counterpart and prefunded reward coupling, not a BUBBLE adapter.
