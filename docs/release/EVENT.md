# Event requirements

## Status update · December 17, 2026

The December 16 initial screening cutoff has passed. The organizer’s December 16 notice says the second and final GNOT support batch was sent, no further batches will be sent, recipients passed initial screening, and builds that received no GNOT in either batch are not prize-eligible. The final BUIDL deadline is December 18, 2026 at 01:00 UTC. The owner may still submit a build, but the authenticated account must confirm whether this build received support and remains prize-eligible. Mainnet is required and is not deployed for STANDBY; funding and mainnet tooling/cost simulation gates remain unmet. See the [mainnet deployment procedure](MAINNET-DEPLOYMENT.md).

Primary-source check: December 14, 2026, 00:26 UTC (full official DoraHacks detail page and Terms sections 1–14 read through Agent Reach/Jina). The @_gnoland account-archive status update dated 12:00 UTC and Gno status page were also checked. The status page showed all listed services online and displayed a last-update time of 8:44 PM UTC. The owner's visible BUIDL status, form and first-batch status remain unverified. This is not the owner's completed eligibility form.

## Mandatory deployment gate

A working testnet deployment is required at submission AND a working mainnet deployment is required by December 18, 2026 at 01:00 UTC. The mainnet deployment link and realm/package path must be at the top of the BUIDL Details. Judges review mainnet as the final build. Mainnet paths are permanent; deployment locks a storage deposit in addition to gas.[1]

The December 11 event page described a final support review and allowed a new entry after the earlier cutoff.[1] The December 16 organizer notice supersedes that earlier schedule: the final support batch was sent, no further GNOT batches will be sent, and a build that received no GNOT in either batch is not prize-eligible.[6] The owner’s account must confirm whether this build received GNOT. GPAS approval is separate from contest screening and support allocation.

## Artifacts and rubric

Required: working testnet and mainnet deployments/links, genuine Gno component, public source repository, explanatory README, working-project demo video and short description. Technical quality is 40%, user appeal 20%, creativity 20%, docs/demo 20%.[1]

Gno.land team members judge in their areas of expertise. No named roster, official video duration cap, mandatory wallet brand, minimum financial notional or minimum upfront user count was verified. Retention-prize adoption/usage thresholds are separate from initial entry requirements; team-funded addresses do not count toward usage.[1]

## STANDBY status

Historical testnet observation: at 2026-12-14 14:25:03 UTC, the Onyx RPC reported `onyx-1`, block 1856508, and `catching_up: false`. Around 14:24 UTC, both new Onyx testnet state pages returned HTTP 200. The fresh signed exchange committed once at height 1855815; a resumed browser run collected 65 mGNOT principal at 1856478, paid Alice's original 2 mGNOT reward at 1856480, and verified a refused reward replay at 1856481. The separate fee-proof batch expired before continuation and was left untouched; its complete refusal/control evidence is from the December 7 archive. The Onyx GPAS status page marks the fresh source path `passed` at 13:28:48 UTC and the fresh exchange path `passed` at 13:29:33 UTC. The package manifest and current native source hashes match, tying those results to these paths. These historical passes do not confirm separate organizer screening or current chain progress.

The 20:08:03 and 20:09:31 UTC reads are now historical: they reached the same backend and showed no advancement at height 1861500, block time 19:12:57.390561196 UTC, across 88 seconds. Both realm state pages returned HTTP 200, and the 20:09:55 `/abci_query` returned 29192800ugnot for the saved address. This is testnet balance only. An earlier 20:23:23 UTC Onyx preflight reported height 1862450 and latest block time 20:23:18.947313921 UTC, 950 blocks beyond the stale head, with `catching_up: false`; mainnet `gnoland-1` was at height 2,287,607 and the same deployer balance remained empty. Further fresh Onyx `/status` samples reported height 1862454 at 20:23:36 and 1862476 at 20:24:57, an increase of 22 blocks in 81 seconds. At 20:24:57, `/status` and `/abci_info` disagreed on the app hash at height 1862476. A `/block?height=1862476` read at 20:27:25 matched `/status`'s app hash; the cause of the inconsistent `/abci_info` response is unknown. At 20:26:31, `/status` and `/abci_info` matched at height 1862502, and `/block?height=1862502` at 20:28:03 confirmed that height, block time, and app hash. Both realm state pages returned HTTP 200 at 20:27:43. A same-wallet mainnet query at 20:27:43 returned an empty balance with no RPC error. This 20:23–20:28 sample set shows Onyx advancing through 20:26 UTC and includes one inconsistent intermediate hash response; a later block read matched `/status`, and the subsequent height 1862502 three-way check matched. The samples establish progress at those times, not continued progress before submission. Recheck Onyx progress and both realm pages immediately before submission.

A further read-only preflight at **20:33:05 UTC** reported Onyx height **1,862,609**, block time `2026-12-14T20:33:00.506149434Z`, `catching_up=false`, and `29192800ugnot` (testnet balance). Mainnet `gnoland-1` was at height **2,287,772**, block time `2026-12-14T20:33:00.877582607Z`, `catching_up=false`; its bank query had no error and returned an empty result for the same wallet. This is a later Onyx progress sample and confirms that the conditional mainnet funding trigger remained unmet at that time. The two realm pages were last checked at 20:27:43; recheck them and advancing Onyx blocks immediately before submission.

The service-level picture is consistent with the new advancing head: at 12:00 UTC, the @_gnoland account archive said the Onyx RPC, GPAS and faucet were back to normal and parked packages were processing. The Gno status page showed all listed services online when checked at 20:49 UTC; its displayed last-update time was 8:44 PM UTC. Service health does not establish tomorrow's chain progress or contest eligibility.


The December 14 status said packages parked on mainnet would be published and new packages passing GPAS would publish automatically beginning December 15.[2] The December 16 notice later confirmed the final support batch had been sent and no more batches would follow.[6] Package publication, contest screening and support allocation are separate checks.

No mainnet deployment is recorded. A read-only check on December 17 confirmed `gnoland-1` at height 2,339,887 with `catching_up: false`; the `bank/balances/<testnet-deployer>` query returned an empty value. The owner’s plan is to use the same key after funding is confirmed. No mainnet transaction was signed or broadcast, and no exact mainnet cost simulation is available. Mainnet is a hard entry gate, with a permanent realm path and storage deposit plus gas. See the [mainnet deployment procedure](MAINNET-DEPLOYMENT.md).

The public MIT repository was verified from a signed-out clone on December 14; see the [publication record](PUBLICATION.md). The rebuilt 90-second film and captions are local, and still need public hosting. Personal eligibility, the current form and terms, the account’s GNOT receipt, and actual submission remain unverified. The owner chose to proceed without initial screening. The owner’s stated mainnet condition is that the same testnet deployer wallet first receives GNOT on `gnoland-1`; the December 17 query returned an empty value. The organizer says no further support batches will be sent. See the [submission checklist](../build/SUBMISSION.md); no entry confirmation or account-level screening result is claimed.

## Sources

[1] https://dorahacks.io/hackathon/gnome-tavern/detail#update-mainnet-deployment-required (full-page read December 14, 2026, 00:26 UTC)
[2] https://www.teapaw.org/_gnoland (public archive of the @_gnoland December 14, 2026 12:00 UTC status update; recheck the original official channel before relying on eligibility)
[3] https://gpas.onyx.testnets.gno.land/ (Onyx package-status page; fresh STANDBY path passes read December 14, 2026)
[4] https://status.gno.land/ (Gno service status; checked at 20:49 UTC and reported all listed services online with a displayed last-update time of 8:44 PM UTC)
[5] https://rpc.onyx.testnets.gno.land/status (public Onyx RPC status endpoint used for the dated height and block-time observations)
[6] https://www.teapaw.org/_gnoland (public archive of the @_gnoland December 16, 2026 final GNOT-batch notice; the owner account remains the source for account-specific receipt status)
