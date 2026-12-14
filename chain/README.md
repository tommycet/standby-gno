# STANDBY Gno realms

These two authored realms implement the funded demonstration in [CONTRACT.md](../docs/build/CONTRACT.md). They target the Onyx checkout pinned in [the pinned-runtime attribution](../docs/release/ATTRIBUTION.md#gno-runtime): `296f29ac3a70e2110bdc84c0975aa43625b31132`. The source reward is a **prefunded fixture of principal/20**, not market yield or a claim on BUBBLE.

## Reproduce the realm tests

From the repository root:

```sh
GNOROOT="$PWD/.toolchains/gno-onyx" .toolchains/bin/gno test -C chain -v ./standby_source ./standby
```

The empty `chain/gnowork.toml` makes both sibling modules visible to the resolver. Running from the repository root without `-C chain` does not discover that workspace. [final-tests.txt](evidence/final-tests.txt) and [aggregate-bound-green.txt](evidence/aggregate-bound-green.txt) are empty historical artifacts (0 bytes each), not successful-output evidence. The nonempty [December 7 native test log](../research/final-qa/chain-tests.txt) shows `TestRewardPoolAcceptsRealFunding` and `TestCompleteExchangePaysMaraAndRetainsAliceReward` passing in their respective packages. That is retained historical output, not fresh verification of the current source or specific proof of the aggregate-bound fix.

The tests exercise public functions and public snapshots, issuing native test coins and controlling only the unit-test chain clock. Caller realms are set in each test frame because `testing.SetRealm` inside a helper does not change the caller's frame. One sequential exchange test keeps source-import state and the native test bank context together. Its gas total covers many operations and repeated snapshot reads; it is not a per-transaction estimate.

## Public contract

The source module is `gno.land/r/standby_source`; deploy it before `gno.land/r/standby`.

| Realm | Function after the automatic `cur realm` argument | Funding / authority |
| --- | --- | --- |
| Source | `FundRewards(amount int64)` | Direct wallet call with exactly `amount` ugnot attached |
| Source | `Create(id string, principal, releaseAt int64)` | Exact exchange realm as immediate caller; actual native principal already received |
| Source | `Collect(id string) int64` | Recorded exchange depositor; strictly after release; returns paid reward |
| Exchange | `Originate(principal, releaseAt int64) string` | Direct wallet call with exactly `principal` ugnot; returns `deposit-N` |
| Exchange | `Propose(laterID, firstID, secondID string, firstAmount, secondAmount, firstCompensation, secondCompensation, fee, expiresAt int64) string` | Later owner; returns `batch-N` |
| Exchange | `Authorize(batchID string)` / `Revoke(batchID string)` | Only the calling batch participant's grant changes |
| Exchange | `Execute(batchID string, exactFee int64)` | Batch payer; all three current grants; exact separate compensation-plus-fee envelope |
| Exchange | `ClaimPrincipal(depositIDs string)` | Caller has unpaid rights in every unique comma-separated ID |
| Exchange | `ClaimReward(depositID string)` | Immutable original beneficiary; funded credit exists |
| Both | `Render("state") string` | Public JSON snapshot |

All domain amounts use `int64` ugnot; 1 GNOT = 1,000,000 ugnot. Positive payment inputs are bounded at 1,000,000,000,000,000 ugnot, aggregate additions check overflow, and a proposed compensation-plus-fee budget must fit that funding bound. Release and expiry use actual `time.Now().Unix()`. Collection requires `now > releaseAt`; grants and execution require `now < expiresAt`. A proposal's expiry must precede both early releases.

The exchange's deployment creator is the immutable fee recipient. Wallet authentication uses `cur.Previous().IsUserCall()` and `cur.Previous().Address()`. It excludes intermediate realms and `maketx run` callers. Cross-realm source operations use `cross(cur)`; the source checks the exchange's immediate package path and address. `OriginCaller()` is used only to initialize the fee recipient, never to authorize a participant.

`batch-N` is a unique batch nonce. Terms, the three participants, and the three input revisions are private immutable batch fields. Authorize validates that complete stored batch. Settlement consumes all three grants and advances all input revisions. Changing a fee requires another proposal and new grants. The prototype proposes exchanges only while each input has one complete owner; it does not implement a marketplace for already split positions.

## Custody and the winning proof

Reward funding enters the source's separate native bank account before origination. Each source deposit reserves its reward from that pool. The exchange forwards a new principal transfer before source creation; the source checks backing for all existing liabilities, unreserved pool funds, and the incoming principal. Source collection sends a deposit's entire principal plus its reserved reward once.

For the main fixture, 100 later + 40 early + 30 early remains 170 principal. The 40+25 exchange sends separately funded compensation 0.90/0.60 and fee 0.10. It changes no source maturity or beneficiary. When the early sources mature, the exchange verifies their actual native bank deltas before crediting tagged reserves or rewards. Whole collection receives 70 principal, pays Mara 65, and retains Bob's 5 against Bob's original source ID. The later 100 remains in the source. Alice's original 40 has zero principal rights for Alice and a funded 2 reward credit, claimable by Alice through any direct-call client.

The public exchange snapshot matches [shared/model.ts](../shared/model.ts): lowercase field names, decimal strings for all amounts/revisions/timestamps, numeric `schemaVersion: 1`, booleans for status, and no mutable persistent references. `bankBalance` is an actual native bank read. Source snapshots also expose the pool, liabilities, deposit maturity, collection state, and fixture reward label.

After local deployment, direct public reads are:

```sh
.toolchains/bin/gnokey query vm/qrender -remote http://127.0.0.1:26657 -data 'gno.land/r/standby_source:state'
.toolchains/bin/gnokey query vm/qrender -remote http://127.0.0.1:26657 -data 'gno.land/r/standby:state'
```

Use the application/node launcher for actual signed calls; setup and isolated local genesis/key generation are documented in [the root setup guide](../README.md) and [the launcher source](../scripts/chain.mjs). These realm tests do not alone establish a public deployment.

## Verification record and boundaries

The implementation followed the repository's vendored Matt Pocock TDD skill at `research/build/skills/mattpocock/skills/engineering/tdd/SKILL.md`, with the public function/snapshot seams agreed in CONTRACT.

- [source-pool-red.txt](evidence/source-pool-red.txt) records a genuine missing-function RED; [source-pool-green.txt](evidence/source-pool-green.txt) records its first GREEN.
- `origination-red.txt` in the private development log is a dependency-resolution failure, not a behavioral RED. [origination-green.txt](evidence/origination-green.txt) records the first working source-backed origination slice.
- `exchange-helper-red.txt` in the private development log records the caller-context test-helper mistake. [exchange-isolated.txt](evidence/exchange-isolated.txt) records the corrected complete principal/reward slice; [exchange-green.txt](evidence/exchange-green.txt) adds consent, revision, expiry, funding, replay and fee control checks.
- [aggregate-bound-red.txt](evidence/aggregate-bound-red.txt) records a proposal incorrectly accepting an oversized combined compensation budget. Each component fits its own bound; the expected specific refusal is missing. The corresponding [aggregate-bound-green.txt](evidence/aggregate-bound-green.txt) is empty. Specific historical proof of that fix and state-invariance assertion remains missing.
- [final-tests.txt](evidence/final-tests.txt) is also empty; it establishes no direct final-package run in this historical artifact. The nonempty [December 7 native test log](../research/final-qa/chain-tests.txt) has the narrower named-test scope described above. The fresh December 14 namespace-ported source and exchange package runs passed; see [the current verification record](../docs/build/VERIFICATION.md).

The historical development notes describe four passes: source-backed main flow and exact public JSON; caller authority, custody, immutable terms, maturity and retained rewards review; refusal and combined-budget checks; then formatting and reproduction documentation. The claimed final rerun is not established by the empty artifacts above.

Refusal tests use `revive` to observe the expected refusal and selected unchanged snapshots. They do not alone establish whole-transaction bank rollback. The separate signed local and Onyx acceptance records now check committed execution, native deltas, refused application state, gas-separated balances and maturity; see [VERIFICATION.md](../docs/build/VERIFICATION.md). The December 7 public deployment and recovered 65 mGNOT principal / 2 mGNOT reward payments are archived facts, not a claim of present RPC health. All source release dates in that recorded public run have passed. Fresh funding or deployment is separate opt-in integration work; do not repeat completed writes.
