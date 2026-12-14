# Curated source release

**STANDBY is built on [Gno.land](https://gno.land/). An export is a local source snapshot, not an upload or submission.**

The owner approved MIT clean-source publication. See [actual publication status](PUBLICATION.md) for a verified remote/revision/access. The generic exporter remains conservative by default; explicit approved-source mode records that authorization without claiming an upload.

## Create and check

From the source checkout, choose a fresh directory outside the checkout. Its parent must already exist. The exporter refuses existing destinations, overlapping source/output trees, symlink roots/ancestors, unsafe paths, key homes, credential-shaped text and personal infrastructure paths. It copies only `RELEASE_ALLOWLIST` in [the exporter](../../scripts/export-release.mjs), never the full repository or its history.

```sh
node scripts/export-release.mjs --out "$HOME/standby-source-release"
node scripts/export-release.mjs --check "$HOME/standby-source-release"
node scripts/export-release.mjs --check "$HOME/standby-source-release" --strict-links
```

The last command exits 2 if included Markdown still points to a missing or excluded relative target. Missing evidence is reported, never repaired by changing an archived source or substituting another file. The ordinary check exits 1 on unsafe paths, symlinks, absent or unlisted files/directories, changed hashes or inconsistent manifest metadata. Inspect `release-manifest.json` for the explicit allowlist, absent optional inputs, per-file SHA-256/byte counts, a deterministic content identity and relative-link findings. Schema v2 adds a canonical SHA-256 consistency digest over every manifest field except that digest itself. Verification preserves legacy schema-v2 local-only status/open gates and recomputes relative-link and private-reference findings. Explicit `--source-publication-approved` creates schema v3 only with an included complete MIT LICENSE; it records closed license-selection/publication-approval gates but leaves actual remote publication unverified, and video/submission/mainnet gates open. The manifest itself is not included in its own file digest list.

The hygiene report names the bounded `selected-credential-and-personal-path-patterns-v1` policy and the actual inspected-file count. Export and verification both reject selected key/credential paths, private-key markers, common token prefixes, quoted assignments to credential/secret names, and personal home paths. Verification rescans those names and bytes rather than trusting a prior report. This pattern filter is not a complete secret detector, dependency audit or security certification; owner content review is still required.

The export is a source snapshot, not a signed release or publisher authentication. A manifest and its self-contained hashes can be replaced together; compare the independently supplied archive SHA-256 to identify a delivered package. Refresh it into another fresh path after implementation/doc changes; the tool does not merge or silently overwrite a previous snapshot. No commit ID or remote is invented for an uncommitted working tree.

## Reproduce without any pre-existing wallet

Requires the Node version in [package.json](../../package.json).

The complete `npm test` suite unconditionally requires Linux with readable `/proc` process metadata (including `/proc/self/stat` and `/proc/self/cmdline`), plus `/bin/sh`, Node 26.13 or newer and installed npm dependencies.

Retained reproduction used cached dependencies and `--test-concurrency=1`; default test concurrency and uncached reproduction remain unverified. In the exported directory:

```sh
node scripts/export-release.mjs --check . --strict-links
npm ci
npm test
npm run build
npm run verify:evidence
node scripts/export-release.mjs --check-build .
```

`npm test` does not require `.toolchains`, but its shell and process-ownership fixtures require the platform above. `--check-build` scans the complete production `dist` output, including public evidence, for the server-side development seed and signer/secret markers. Source installation, tests, bundle generation and saved-evidence checks need no private key home. The server-side native launcher intentionally contains an upstream published worthless development seed for reproducing a new local fixture; that is not a testnet signer export and must never enter the browser build. No existing local or public deployment state is shipped.

A fresh native-toolchain verification is separate:

```sh
npm run toolchain:install
npm run test:chain
```

This downloads/builds the exact Gno revision, rather than copying a local toolchain. It needs Git, Go and network access. `npm run test:chain` runs both original native suites, then `npm run test:port`: 11 tests including seven native mutation controls under the ported namespace. The port suite can also be invoked separately with `npm run test:port`; a missing native binary is a visible failure, never a skip. The native test command regenerates its own `research/final-qa/chain-tests.txt`; use a disposable verification copy if preserving the source manifest byte-for-byte. Neither command starts a chain, requests faucet funding, signs, deploys or submits anything. Actual live browser writes require a separately initialized local node and adapter; saved-evidence verification alone is not a new live execution.

Run `--check` on the pristine source before installation, and exercise a disposable copy when keeping a frozen source artifact. Exact inventory intentionally rejects `node_modules`, `dist`, new toolchains, runtime state, logs and package-manager caches created during verification; they are not part of the source manifest. A distributable archive must use only the manifest-listed source files plus `release-manifest.json`, not recursively archive the verification directory after installation.

## Included and excluded

Included: implemented browser/API/shared code and tests, both Gno source/test packages and gnowork, selected native test evidence, exact production/test launchers, selected build docs, integer flow snapshots, public block/result archive, deployed-source manifest, original selected capture media, captioned film/edit provenance and third-party notices. Generated judge walkthrough assets under `apps/web` are selected when present.

Excluded: private runtime state and all key homes, installed dependencies/toolchains, git history, scratch/planning/workflow state, personal infrastructure settings, raw strategy/research, source-indexer scripts, unrelated concepts and prior release archives. Runtime/engineering source attribution is curated in [ATTRIBUTION.md](ATTRIBUTION.md); broad research directories are not transitively pulled in to satisfy old links.

## Owner-only gates

- MIT application license and clean-source publication were explicitly approved by the owner, not inferred from dependency licenses. Include LICENSE and retain third-party notices.
- Verify runtime license/attribution obligations and the exact publication contents.
- Confirm actual source URL/revision/access in the publication record. Final owner-shot video approval/hosting remains separate.
- Mainnet deployment is conditionally authorized after the same testnet deployer receives GNOT on `gnoland-1`; that funding condition is currently unmet. Simulate the exact packages and confirm gas/storage costs fit the received balance before broadcasting.
- Review required source/deployment/video links logged out, then complete the event form, terms and final submission.

No exporter command performs or independently authorizes a remote write, mainnet transaction or submission. Private preparation and an existing testnet realm do not mean a public source repository, hosted video or hackathon entry exists.


## Local launcher failures

The local launcher refuses a responsive wrong-network endpoint and any existing incomplete run. An already-running result requires the expected network, a completed deployment configuration and an exactly identified owned node. Startup acquires a fresh run directory exclusively before creating fixture keys.

A failed attempt stops only the child that invocation created. It waits for exit, escalates TERM to KILL after a bounded wait when needed, then moves that attempt's state to a unique sibling directory whose name includes `standby-failed-`. The printed path retains keys, logs and any partial deployment configuration for inspection; it is not packaged. No transaction rollback or automatic retry is claimed. After inspecting the failure, a new explicit start can create a separate fixture without replacing that retained attempt.

If signaling or quarantine fails, startup reports the original error and cleanup failure, retains the active directory and does not claim the child was stopped or the state moved. Inspect its PID and logs before retrying. Successful-run state is never automatically moved or erased. Explicit stop checks the observed process's executable and data-directory arguments, waits for that observed process lifetime to end, and preserves the run directory. Spawn-token persistence across runs is not implemented. These checks use Linux process metadata and do not claim atomic protection against a process running as the same OS account.

Startup temporarily handles SIGINT and SIGTERM, aborts pending RPC, delay and key-command work, then enters the same bounded owned-child cleanup. The handlers are removed after successful detachment or failed-start cleanup. Uncatchable termination and machine failure are outside this graceful lifecycle; the existing-state guard still prevents a later start from overwriting their leftovers.

Native key commands retain their time/output limits and escalate TERM to KILL after a bounded grace period. A deadline, output limit or cancellation keeps an explicit outcome-unknown diagnostic and never triggers a deployment retry. Available native output and diagnostics are saved in the attempt's key/deployment logs. If native-child termination cannot be confirmed, the separately owned node is still stopped when possible, but the active directory is retained rather than quarantined; inspect the reported native PID and logs before any manual recovery.
