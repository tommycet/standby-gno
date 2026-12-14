# Event requirements

Primary-source check: December 14, 2026, 00:26 UTC (full official DoraHacks detail page and Terms sections 1–14 read through Agent Reach/Jina). The @_gnoland December 14 status update dated 12:00 UTC was read from a public archive. The owner's visible BUIDL status, form and first-batch status remain unverified. This is not the owner's completed eligibility form.

## Mandatory deployment gate

A working testnet deployment is required at submission AND a working mainnet deployment is required by December 18, 2026 at 01:00 UTC. The mainnet deployment link and realm/package path must be at the top of the BUIDL Details. Judges review mainnet as the final build. Mainnet paths are permanent; deployment locks a storage deposit in addition to gas.[1]

The December 11 event page says the second/final GNOT support batch requires GPAS and initial screening by December 16 at 01:00 UTC, with distribution by 13:00 UTC; screening/support is not an award. It says first-batch recipients must use the same key that deployed their testnet build, and an improved submission may be entered as a new build if the first batch was not received.[1] The December 14 @_gnoland update says builds without GNOT were not selected for the next review and will not be prize-eligible.[2] That leaves unclear whether an improved/new entry can regain second-batch or prize eligibility. Do not assume it can; check the owner's authenticated BUIDL status or ask the organizer.

## Artifacts and rubric

Required: working testnet and mainnet deployments/links, genuine Gno component, public source repository, explanatory README, working-project demo video and short description. Technical quality is 40%, user appeal 20%, creativity 20%, docs/demo 20%.[1]

Gno.land team members judge in their areas of expertise. No named roster, official video duration cap, mandatory wallet brand, minimum financial notional or minimum upfront user count was verified. Retention-prize adoption/usage thresholds are separate from initial entry requirements; team-funded addresses do not count toward usage.[1]

## STANDBY status

At 2026-12-14 14:25:03 UTC, the Onyx RPC reported `onyx-1`, block 1856508, and `catching_up: false`. Around 14:24 UTC, both new Onyx testnet state pages returned HTTP 200. The fresh signed exchange committed once at height 1855815; a resumed browser run collected 65 mGNOT principal at 1856478, paid Alice's original 2 mGNOT reward at 1856480, and verified a refused reward replay at 1856481. The separate fee-proof batch expired before continuation and was left untouched; its complete refusal/control evidence is from the December 7 archive. The Onyx GPAS status page marks the fresh source path `passed` at 13:28:48 UTC and the fresh exchange path `passed` at 13:29:33 UTC. The package manifest and current native source hashes match, tying those results to these paths. The GPAS passes do not confirm separate organizer screening or GNOT allocation.


The December 14 status also says packages parked on mainnet since December 12 would be published that day, and new mainnet packages passing GPAS would publish automatically starting December 15. It also says builds without GNOT were not selected for the next review and are not prize-eligible.[2] These statements describe package publication and screening separately; GPAS does not establish contest selection or GNOT allocation.

No mainnet deployment is recorded. The owner conditionally authorized deployment after the same testnet deployer receives GNOT on `gnoland-1`; at 2026-12-14 19:09:59 UTC the public RPC returned an empty balance response for that address. No mainnet transaction was signed or broadcast. Mainnet is a hard entry gate, with a permanent realm path and storage deposit plus gas. Simulate both exact packages and confirm the total cost is covered by the wallet balance before broadcasting.

The owner approved an MIT-licensed clean source publication, and the public repository was verified from a signed-out clone on December 14; see the [publication record](PUBLICATION.md). The owner-shot approved/hosted final video, personal eligibility/current form/terms and actual submission remain open. Mainnet deployment is conditionally authorized after the same testnet deployer receives GNOT on `gnoland-1`; the funding condition is unmet. Whether this build received support or remains eligible for the second batch is unverified. The current [submission checklist](../build/SUBMISSION.md) states actual publication status; no entry confirmation or screening result is claimed.

## Sources

[1] https://dorahacks.io/hackathon/gnome-tavern/detail#update-mainnet-deployment-required (full-page read December 14, 2026, 00:26 UTC)
[2] https://www.teapaw.org/_gnoland (public archive of the @_gnoland December 14, 2026 12:00 UTC status update; recheck the original official channel before relying on eligibility)
[3] https://gpas.onyx.testnets.gno.land/ (Onyx package-status page; fresh STANDBY path passes read December 14, 2026)
