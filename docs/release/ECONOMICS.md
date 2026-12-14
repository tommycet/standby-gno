# Economics and supplied-counterparty planner

This is a deterministic read-only evaluator for three supplied counterparties and a receipt-accounting tool. It creates no offers or transactions. `MATCH` only means the supplied hypothetical constraints passed. It does not establish independent willingness, consent, freshness, profitability or submitted settlement. The default archive quote returns `NO_MATCH / MISSING_WILLINGNESS` because a team-controlled demonstration is not a market offer.

The recorded walkthrough has a “Recorded cash costs” link beside its initial action, opening the cash-cost disclosure below the walkthrough. Amounts come from the existing SHA-256-accepted archive bytes using BigInt, with no additional data feed. Its main Execute + Mara ClaimPrincipal view covers only those two successful transactions: 417500 ugnot native fees + 1600 ugnot attached funding against 65000 ugnot principal received gives a -354100 ugnot receipt cash delta. That excludes setup, proof and replay and establishes neither immediate cash nor useful financing.

The adjacent cumulative ledger covers all 21 unique receipts across main + proof + refusal/replay, including both fixtures and recorded setup, and counts native fees even on committed refusals. It keeps remaining principal rights and reward liabilities at the rewarded checkpoint beside the cash deltas. These are not completed lifecycle losses or profits. The two recorded deployment fees sit outside that table; account creation, external funding and unrecorded sponsor costs remain unknown, and all-cost profit remains null. The archive remains a common-control demonstration with no independent willingness or demand established.

## Reproduce

Use the existing Node 26.13+ runtime; no dependencies are added. From the project root:

```sh
node --test tests/economics.test.ts
node scripts/verify-evidence.mjs --self-test research/final-qa/flow-evidence-onyx.json
node scripts/analyze-economics.mjs
```

An optional `--terminal` argument accepts a separately supplied later snapshot; no current live snapshot is implied. The CLI defaults to the project-relative Onyx archive, accepts another flow file, emits complete JSON on stdout, and emits `ECONOMICS_ANALYSIS_COMPLETE` on stderr only after success. Only an implicit default-flow run whose actual input bytes match the pinned public flow SHA-256 adds the separately verified public deployment-fee supplement; supplying any flow path leaves that supplement out. Local or byte-changed input at the default public location is refused before analysis or supplement loading, emits no success JSON, and exits nonzero. Invalid input exits nonzero. `--quote supplied-terms.json` additionally evaluates an explicit quote. The tool reads files and writes only its standard streams.

The separate canonical verifier remains the authority for the archived flow assertions and its tamper controls. This analyzer checks accounting consistency; it does not authenticate receipts against a live node. It records the input SHA-256 and optional terminal snapshot SHA-256.

## Quote interface and constraints

Import `evaluateQuote` from `shared/economics.ts`. Supply `now` and `terms`, the existing public `deposits` shape, explicit `minimumCompensation` for Alice and Bob, Mara's `payerLiquidFunds`, and `chainCostBudget` with `amount`, `basis` and `label`. Times are integer Unix seconds; amounts are integer ugnot. Use canonical unsigned decimal strings or bigint; JS numbers, signed strings, exponent notation and whitespace are rejected. Returned monetary values are normalized strings, so JSON needs no bigint replacer.

A required cash deadline is not an input and is not validated. `MATCH` does not establish that principal will be available by the user's required cash deadline. The evaluator checks source-date and consent-window ordering, but does not model transaction inclusion or the time needed to execute the exchange and collect principal. Supplied hypothetical constraints are not a real offer or evidence of deadline fit.

`terms` uses the existing batch field names: `mara`, `alice`, `bob`, `laterId`, `firstId`, `secondId`, `firstAmount`, `secondAmount`, `firstCompensation`, `secondCompensation`, `fee`, `expiresAt`. The fee is the exact supplied application fee, not a percentage or a native chain fee.

The evaluator requires three distinct supplied owners and three distinct deposits, one positive original principal owner per uncollected deposit, positive available principal, and enough Mara principal for the sum of the early amounts. It follows the contract's positive amount cap of 1,000,000,000,000,000 and signed-int64 addition bounds. Each compensation and the application fee must be positive; their combined attached funding must also fit the contract cap. Zero willingness minima and a zero labelled chain budget are permitted as explicit caller assumptions, not implied facts.

The planner deliberately requires matching early release dates. Its strict order is `now < consent expiry < matching early release < later release`. The deployed `Propose` implementation permits unequal early dates provided both precede the later date; requiring equal early dates is the narrower B4 planner policy, not a protocol change. Equality at expiry or between early and later dates is refused. Collected or split ownership, insufficient rights, missing minima, a below-minimum offer, and insufficient separate cash all yield actionable `NO_MATCH` reasons.

Mara must supply separate liquid funds equal to both compensations plus the exact application fee plus the provided chain-cost budget. Neither locked principal nor an expected later claim funds that upfront payment. A caller choosing an Execute-only budget must label omitted proposal, authorization, origination and collection costs. The archive sensitivity instead freezes the entire observed Mara workload as a clearly labelled counterfactual budget.

Example using explicit illustrative minima (not observed independent willingness):

```ts
const quote = evaluateQuote({
  now: '1796671718',
  terms: flow.beforeExchange.realm.batches[0],
  deposits: flow.beforeExchange.realm.deposits,
  minimumCompensation: { alice: '900', bob: '600' },
  payerLiquidFunds: '315600',
  chainCostBudget: {
    amount: '314000', basis: 'measured',
    label: 'One recorded Execute only; other operation costs excluded',
  },
});
// MATCH; attached 1600, separate cash 315600, accelerated principal 65000.
// Evaluated at the historical supplied time, not the current date.
// Required cash deadline and transaction inclusion are not modelled or validated.
```

## Frozen observed ledger

Source: `research/final-qa/flow-evidence-onyx.json`, Onyx `onyx-1`, December 7, 2026. All amounts below are ugnot; the archived UI display unit is mGNOT (1,000 ugnot). No fiat or mainnet conversion is assumed.

Flow SHA-256: `93149680c9caa7dde58f7817e46a9a9d36e6c276fb91eb7bb60048d03dc109c6`.

There are 21 unique receipt hashes and 83 repeated occurrences across cumulative snapshots and the replay response. Every occurrence is compared by canonical field content; an inconsistent hash duplicate is rejected. Reordered object keys do not create a discrepancy. Identical duplicates count once. Every unique receipt is included, including both demonstration fixtures and failed calls. All native transfer edges remain in the JSON ledger; non-native edges, if present, are listed separately.

| Actor | Receipts | Native fees | Native incoming | Native outgoing | Receipt-derived net delta | Observed snapshot-window delta |
|---|---:|---:|---:|---:|---:|---:|
| operator | 1 | 101000 | 200 | 20000 | -120800 | 200 |
| mara | 10 | 2412500 | 65000 | 203200 | -2550700 | -870700 |
| alice | 6 | 1115000 | 3800 | 80000 | -1191200 | -296200 |
| bob | 4 | 915000 | 1200 | 60000 | -973800 | -98800 |

Native fees total **4,543,500 ugnot**. The net formula is native incoming minus native outgoing minus actor-paid native fees. Principal deposits and returns are included in cash movements but are capital, not earnings. The initial snapshot is already after reward funding, both fixture originations, proposals and main authorizations. There is no observed pre-setup wallet baseline. The full net column is therefore receipt-derived; the last column is directly observed from height 1695919 to replay height 1696091. All five adjacent snapshot intervals reconcile against newly appearing unique receipts.

| Height | Actor | Operation | Outcome | Native fee | Actor native incoming | Actor native outgoing |
|---|---|---|---|---:|---:|---:|
| 1695908 | operator | fund-source-rewards | success | 101000 | 0 | 20000 |
| 1695909 | mara | originate-main | success | 420800 | 0 | 100000 |
| 1695910 | alice | originate-main | success | 357500 | 0 | 40000 |
| 1695911 | bob | originate-main | success | 357500 | 0 | 30000 |
| 1695912 | mara | propose-main | success | 315800 | 0 | 0 |
| 1695913 | mara | originate-proof | success | 357500 | 0 | 100000 |
| 1695914 | alice | originate-proof | success | 357500 | 0 | 40000 |
| 1695915 | bob | originate-proof | success | 357500 | 0 | 30000 |
| 1695916 | mara | propose-proof | success | 284400 | 0 | 0 |
| 1695917 | mara | authorize-main-mara | success | 101500 | 0 | 0 |
| 1695918 | alice | authorize-main-alice | success | 100000 | 0 | 0 |
| 1695919 | bob | authorize-main-bob | success | 100000 | 0 | 0 |
| 1695920 | mara | execute-main | success | 314000 | 0 | 1600 |
| 1695969 | mara | authorize-proof-mara | success | 101000 | 0 | 0 |
| 1695970 | alice | authorize-proof-alice | success | 100000 | 0 | 0 |
| 1695971 | bob | authorize-proof-bob | success | 100000 | 0 | 0 |
| 1695972 | mara | fee-refusal | failure | 100000 | 0 | 0 |
| 1695973 | mara | fee-valid-control | success | 314000 | 0 | 1600 |
| 1695975 | mara | claim | success | 103500 | 65000 | 0 |
| 1695976 | alice | reward | success | 100000 | 2000 | 0 |
| 1696091 | alice | reward | failure | 100000 | 0 | 0 |

`request.send` describes requested attached payment and is not added to transfers. Execute's 1,600 attaches once, then pays 900 to Alice, 600 to Bob and 100 to the operator. Origination transfers principal through the wrapper to the source; it is only one outgoing payment for that holder. A claim's source-to-wrapper collection includes principal plus prefunded reward; only the wrapper-to-Mara principal edges are Mara's incoming cash. The refused Execute requests 1,600 but has no final transfers; only its 100,000 native fee counts. The failed reward replay also pays a 100,000 fee and receives nothing.

This is complete accounting of the recorded receipt set, not complete project costs. Reward funding of 20,000 and its 101,000 native fee are included. The receipt ledger remains exactly 21 flow receipts and its native-fee total remains 4,543,500 ugnot. Deployment transactions are accounted for separately from that flow ledger.

## Archived deployment-fee supplement

The implicit default Onyx report first requires the actual flow bytes to match SHA-256 93149680c9caa7dde58f7817e46a9a9d36e6c276fb91eb7bb60048d03dc109c6. The default filename alone does not bind flow identity. After that check it reads the local `research/final-qa/public-deployment` archive. Its pinned `verification.json` hash is checked, then each deployment's recorded block and result file hashes, block heights, transaction index, signed transaction bytes and hash, and committed success result are checked before passing the signed bytes and committed events to the existing `server/native-cost.ts` decoder. No network request, signing, broadcast or chain execution occurs. The deployment records are `deploy-standby_source` at height 1695884, index 0, and `deploy-standby` at height 1695891, index 0; each signed transaction has a decoded fee of 1,000,000 ugnot.

The report therefore shows `flowNativeFees: 4543500`, `deploymentNativeFees: 2000000` and `knownCombinedNativeFees: 6543500` for this default archive run. Deployment fees are not inserted into application receipts, checkpoints or flow totals. The combined value is only a known-fee subtotal; account creation, external wallet funding and unrecorded sponsor costs remain missing, so `allCostProfit` remains `null`. Supplying an explicit local or other flow file leaves deployment fees `null` and reports deployment as missing. The captured archival RPC responses are cross-checked evidence, not independent consensus or light-client proof.

## Remaining capital and reward obligations

At the last archive state there are 275,000 principal rights outstanding: 270,000 still in the source and 5,000 collected into wrapper reserve. Another 13,500 reward units remain in uncollected sources, 1,500 are funded wrapper reward credit and 3,000 are unused source reward pool. The source bank holds 286,500 = 283,500 liabilities + 3,000 unused pool; the wrapper holds 6,500 = 5,000 principal reserve + 1,500 reward credit. The ledger checks these identities and principal conservation, source identity and reward backing per deposit.

| Actor | Principal rights | Uncollected principal | Collected reserve rights | Uncollected reward | Funded reward credit | Reward already paid |
|---|---:|---:|---:|---:|---:|---:|
| operator | 0 | 0 | 0 | 0 | 0 | 0 |
| mara | 135000 | 135000 | 0 | 10000 | 0 | 0 |
| alice | 80000 | 80000 | 0 | 2000 | 0 | 2000 |
| bob | 60000 | 55000 | 5000 | 1500 | 1500 | 0 |

The JSON lists every deposit, its remaining owners, paid principal, release time and beneficiary. Main first-source principal of 40,000 and second-source principal of 25,000 were collected for Mara. Alice's 2,000 reward was paid after her principal position became zero. Bob retains 5,000 collected principal plus 1,500 reward credit. Proof-fixture and later-source obligations remain outstanding. Uncollected rewards depend on a principal holder collecting the entire source strictly after its release. None of these residual rights is spendable early redemption or realized earnings.

## Explicit sensitivity assumptions

The main recorded release difference is computed from the archive: 1,796,675,279 minus 1,796,671,859 = 3,420 seconds, or 57 minutes. The 30-day and 90-day cases replace that later-release gap with 2,592,000 and 7,776,000 seconds. They keep the early release and historical evaluation/consent window fixed. They do not represent observed long-duration behavior or changed contract semantics.

Eighteen JSON cases cover 1x/1000x principal, all three date gaps, and three compensation/cash hypotheses. Scaling multiplies principal, requested principal, compensation and application fee by 1,000. Hypothetical willingness minima equal the scaled recorded team compensations. Cases either fund sufficient separate cash explicitly, retain the original recorded Mara wallet of 3,320,000, or offer half those hypothetical minima. Half-minimum offers always remain `NO_MATCH`; at 1000x the original wallet cannot cover 4,012,500, so those cases also remain `NO_MATCH`.

| Hypothetical scale | Accelerated principal | Alice / Bob compensation | Application fee | Separate cash required using frozen Mara costs | Alice compensation less frozen fees | Bob compensation less frozen fees | Application fee less frozen operator fees |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1x | 65000 | 900 / 600 | 100 | 2414100 | -1114100 | -914400 | -100900 |
| 1000x | 65000000 | 900000 / 600000 | 100000 | 4012500 | -215000 | -315000 | -1000 |

Those residuals compare one modelled compensation/application fee with each actor's entire archived two-fixture native fee workload. That deliberately broad frozen overhead includes setup, proof/control and failed calls. It is not the marginal cost of a future single batch. It excludes retained source rewards from compensation because those rewards existed before the exchange. The identical costs across durations/scales are frozen-cost arithmetic only. New notionals, dates, state size, execution or deployment can change actual fees. There is no constant-cost-at-scale claim, annualized yield or assumed market price.

The operator actually receives 200 total application fees against 101,000 recorded native fees, a native-fee-only shortfall of 100,800 before its 20,000 reward contribution or missing costs. At a 100 application fee it would take 1,010 fee-paying batches merely to cover that frozen 101,000 overhead, assuming zero further costs. That counterfactual break-even is not a viable business claim. Longer hypothetical lockups do not create willingness or remedy any of the unattractive residuals shown here.
