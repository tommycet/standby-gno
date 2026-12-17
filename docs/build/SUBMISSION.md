# STANDBY submission copy

Preparation only. No entry has been submitted. The clean-source MIT repository is public and its signed-out clone has passed the documented checks; see the publication record. The 90-second product-first demo film and WebVTT captions are ready locally; public video hosting and authenticated personal form/terms remain owner steps. The initial screening cutoff passed on December 16. The owner instructed proceeding without waiting on initial screening; account eligibility and final submission status remain unverified. No mainnet deployment is recorded. A December 17 `gnoland-1` balance query for the same deployer returned an empty value, so funding is not verified.

## Event contract

Official event: https://dorahacks.io/hackathon/gnome-tavern/detail
Current official detail and Terms sections 1–14 read: December 14, 2026 at 00:26 UTC. The explicit mainnet update is dated December 11. Submission closes December 18, 2026 at 01:00 UTC. The December 16 @_gnoland notice says the final GNOT support batch has been sent, no more batches will be sent, and builds that received no GNOT in either batch are not prize-eligible; account-specific receipt status remains unverified. The [Gno status page](https://status.gno.land/) showed all listed services online when checked during this review and displayed a last-update time of 8:44 PM UTC. Recheck the event and owner-visible form before submission.
Rubric: technical quality 40%, user appeal 20%, creativity 20%, docs/demo 20%.
Required: working Gno testnet at submission AND working mainnet by December 18 at 01:00 UTC; mainnet link and realm path at the top of BUIDL Details; genuine realm/package, public source repository, README, demo video and short description.
Second/final GNOT support screening cutoff: December 16 at 01:00 UTC; distribution was scheduled by 13:00 UTC. The December 16 organizer notice says the final support batch has been sent, no more batches will be sent, and builds that received no GNOT in either batch are not prize-eligible. The owner’s account must confirm whether this build received a payment. The December 14 notice about automatic GPAS publication describes package checks, not contest screening or support allocation.
Mainnet deployment: not performed. The same testnet deployer still has no confirmed mainnet funding in the latest query. A global `gnokey v1.8.1` exists, but this checkout lacks its pinned toolchain and reviewed mainnet command path. No mainnet costs have been simulated. The current package hashes, exact staging rules, and one-time deployment sequence are documented in the mainnet deployment procedure. Do not infer mainnet fees from Onyx settings.
No official video time cap was verified. The final local film is 90 seconds with timed WebVTT captions; it still needs public hosting and attachment. Review the current form in the owner’s authenticated session; historical questions are not a current form schema.

## Project name

STANDBY

## Tagline

Move collection rights between locked Gno deposits while keeping source maturity dates fixed.

## Short description

STANDBY exchanges when holders receive their principal without changing the source's release dates. A holder who needs an earlier release agrees exact terms with holders willing to wait longer. One Gno transaction reallocates all principal rights and pays separately funded compensation. The original reward remains with its original beneficiary, even after that beneficiary has sold all original principal. Another team-authored client discovers and pays that funded reward through the same public realm. A principal holder must collect the source first; a zero-principal reward beneficiary cannot independently trigger collection.

## What was built

Two authored Gno realms, a responsive exchange and rewards client, a loopback transaction adapter, native custody and consent checks, receipt reconciliation and reproducible evidence verification. The source reward is prefunded fixture data, not market yield. This is a prototype; the three demo accounts share the local adapter's control. The new read-only walkthrough exposes recorded proof without a signer or live API.

## Recorded deployment

Public MIT source: https://github.com/tommycet/standby-gno

Exchange state:
https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby:state

Funded source state:
https://onyx.testnets.gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source:state

Realm paths:
gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby
gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby_source

Historical testnet activity and RPC status (December 14, 2026): both new Onyx `:state` pages returned HTTP 200 around 14:24 UTC. At 14:25:03 UTC the `onyx-1` RPC reported block 1856508 and `catching_up: false`. The fresh signed main exchange committed once at height 1855815. The resumed testnet browser run collected 65 mGNOT principal at height 1856478, paid Alice’s original 2 mGNOT reward at height 1856480, and verified a refused reward replay at height 1856481. It did not re-submit the exchange. The proof batch for the exact-fee refusal/control expired before continuation and remained unauthorized and unsettled; the complete refusal/control is evidenced separately by the December 7 deployment archive. Full continuation snapshots and receipts are in [flow-evidence-onyx-continuation.json](../../research/final-qa/flow-evidence-onyx-continuation.json).
These are historical transaction and RPC observations, not proof of current block progress. Fresh no-cache Onyx RPC reads at 20:08:03 and 20:09:31 UTC on December 14 returned the same `onyx-1` committed height 1861500, block time 19:12:57.390561196 UTC, block hash, and app hash; the endpoint's reported backend moniker was the same in those two samples. An `/abci_query` at 20:09:55 returned the same testnet balance, `29192800ugnot` (29.1928 GNOT), for this address. Both realm state pages returned HTTP 200.

At 20:23:23 UTC, a fresh `onyx-1` preflight reported height 1862450, latest block time 20:23:18.947313921 UTC, `catching_up: false`, and the same `29192800ugnot` testnet balance. This is 950 blocks beyond the 20:09 observation. Independent no-cache samples then reported height 1862454 at 20:23:36 and 1862476 at 20:24:57, an increase of 22 blocks in 81 seconds. At 20:24:57, `/status` and `/abci_info` reported different app hashes for height 1862476. A `/block?height=1862476` read at 20:27:25 returned the `/status` app hash; the cause of the inconsistent `/abci_info` response is unknown. At 20:26:31, `/status` and `/abci_info` agreed at height 1862502 and on the app hash; `/block?height=1862502` at 20:28:03 agreed on the height, block time and app hash. Both realm state pages returned HTTP 200 at 20:27:43. These samples show the exposed head advancing through 20:26 UTC and a later three-way same-height match, but do not establish continued progress tomorrow or contest eligibility. Recheck an advancing committed height and both realm pages immediately before submission. The earlier stale reads do not prove a whole-chain halt.

A separate read-only preflight at 20:33:05 UTC reported Onyx height 1862609, latest block time 20:33:00.506149434 UTC, `catching_up: false`, and `29192800ugnot`; mainnet `gnoland-1` was at height 2287772, block time 20:33:00.877582607 UTC, `catching_up: false`, with no bank-query error and an empty same-wallet balance response. This confirms a later advancing Onyx head and that the mainnet funding condition remains unmet at that sample time. Both realm state pages had last been checked at 20:27:43; repeat them together with advancing-block checks immediately before submission. The [public Onyx RPC status endpoint](https://rpc.onyx.testnets.gno.land/status) can be checked with fresh requests.

Encrypted testnet wallet recovery material is stored outside this repository; no private key material is included in the submission copy or public source. The Onyx GPAS status page marked the fresh source path passed at 2026-12-14 13:28:48 UTC and the exchange path passed at 13:29:33 UTC. The local package manifest dated 13:26:11 UTC has original hashes matching all four current native source files and records the namespace-transformed deployment hashes. This ties the visible passes to the current candidate's two package paths. A GPAS pass is a package check; organizer screening and GNOT support allocation remain unconfirmed. The older December 7 results are historical for the earlier paths.

Testnet deployer/operator address: `g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x`. This is the public address associated with both fresh realm paths and the wallet to check for any GNOT support. The encrypted private-key recovery remains outside the source repository.

No mainnet deployment is recorded. The owner’s stated condition is to use the same deployer wallet after it receives GNOT on `gnoland-1`; the December 17 query returned an empty value. Before broadcasting, simulate both exact packages, record gas and storage costs, and confirm the total is covered by the wallet balance. Mainnet is required by December 18 at 01:00 UTC; its link and realm path must appear at the top of BUIDL Details. Path selection is permanent, and deployment adds a storage deposit to gas.

## Demonstration and evidence

The final local film is [standby-judge-film.mp4](../media/standby-judge-film.mp4), with timed captions in [standby-judge-film.vtt](../media/standby-judge-film.vtt). It opens with a read-only capture of the current wallet interface and Onyx status, then presents archived December 7 Onyx transactions and receipts. No wallet was connected and no transaction was sent for the new capture. Its render and verification procedure is in [VIDEO-CLARITY.md](VIDEO-CLARITY.md). Public hosting and attachment to the BUIDL entry remain open.

The December 7 public archive paid 65 mGNOT gross principal at block 1695975 and 2 mGNOT original reward at block 1695976. The December 14 deployment repeated the main exchange and, in a separate continuation, paid 65 mGNOT at block 1856478 and the original 2 mGNOT reward at block 1856480. One mGNOT is 0.001 GNOT. Native chain costs exceed these payouts. Both runs leave a 5 mGNOT source-tagged reserve. In the newer run, a later 100 mGNOT source remained uncollected at the 14:25 UTC snapshot, before its scheduled release.

The altered-fee refusal retains the same attached payment as its successful original-fee control. Public early-claim refusal was not executed; local evidence covers that guard. Alice's post-commit receipt read was recovered without repeating payment. Both clients are team-authored; this is not independent adoption.

Evidence: [verification](VERIFICATION.md), [demonstration provenance](DEMO.md), [briefing](BRIEFING.md), [known limits](../../LIMITS.md).

## Contribution and prior art

Principal/reward separation and multi-party matching already exist elsewhere. STANDBY demonstrates their specific source-aware composition on Gno: exact multi-holder consent, unchanged source commitments, whole-source collection into tagged principal reserves and an original reward surviving transfer of all principal. It does not claim a globally first primitive, BUBBLE integration, legacy-position import or favorable all-in market pricing.

## Team and project declaration
The owner supplies actual team identities, eligibility, contact details, project history, and any required disclosure directly in the authenticated entry. Do not infer personal attestations from the demo accounts.
Codex and Hermes-assisted workflows supported research, coding, testing, design and review. Separate agent reviews are simulated critique, not actual jurors, customer validation or a third-party security audit.

## Owner-only release checklist

- MIT clean-source publication: owner-approved, published and verified from a signed-out clone; see the publication record.
- Mainnet: obtain and confirm funding, complete the pinned-toolchain and per-package mainnet simulations, deploy the current source and exchange packages once, verify both paths, then add their links at the top of BUIDL Details. The funding and mainnet-tooling gates are unmet.
- Host the final local video and captions. If desired, host the read-only judge build. Verify public links signed out and on a phone. Keep the loopback signer private.
- Recheck official rules, current owner-visible fields and latest event notices.
- Confirm age, residence/jurisdiction, affiliation eligibility, contact and KYC availability. Supply a payout address only if wanted/required; never infer it from demo keys.
- Disclose actual project start/existing-work history. Do not invent human authorship or dates.
- Complete the entry before the cutoff, retain its confirmation and freeze the submitted revision/artifacts.

Public repository URL/revision/access: published and verified from a signed-out clone; see the [publication record](../release/PUBLICATION.md). Freeze the public revision used in the final entry.
Public video URL: not hosted.
Submission confirmation: none.

The owner still needs to host the final video, complete authenticated personal/team fields, submit the BUIDL entry and retain its receipt. Mainnet deployment remains blocked until the wallet receives GNOT and a reviewed mainnet path and successful cost simulations are in place. See the mainnet deployment procedure.

Official requirements and personal-attestation boundaries: [dated release summary](../release/EVENT.md) and the linked official event. Recheck the owner-visible form and notices before submitting.
