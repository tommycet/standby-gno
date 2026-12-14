# Owner-shot STANDBY recording handoff

STANDBY composes two authored Gno realms for native custody and exact three-party settlement: source dates stay fixed, and Alice retains her original reward after a principal holder collects her source.

The owner will shoot and approve the submission video. This development slice produces no video, GIF or audio. Existing films remain unchanged historical references, not an owner-approved final video. Public hosting and final submission remain separate owner actions.

## Choose the honest mode

Use the production read-only walkthrough for a reliable explanation of the complete December 7 Onyx archive. It never signs or calls the transaction API. Keep its recorded-mode and fixture disclosures visible. The fresh December 14 Onyx deployment separately shows the current candidate's exchange, matured principal claim and reward payment; its fee-proof batch expired before the continuation and was left untouched. If you combine the complete proof from the archive with the fresh-chain claim/reward segment, label the dates and realm identities at each cut; do not imply that they were one uninterrupted deployment. Do not replay completed writes. A fresh isolated local deployment is also suitable for continuous new signing, with local/demo labels kept visible and releases tied to committed chain time.

## Run the recordable walkthrough

In the reviewed source export, with Node 26.13 or newer:

```sh
npm ci
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173
```

Open the printed preview address. A chain, wallet, API key and live signer are not needed for this route. Use a laptop viewport for readable evidence, then show the responsive phone view if useful. Build first; do not record an older retained bundle. Leave browser video capture off. Use your own recording software.

## Click sequence and narration

1. Opening, within the first 30 seconds: “STANDBY composes two authored Gno realms for native custody and exact three-party settlement. Source dates stay fixed; Alice retains her original reward, payable after a principal holder collects her source.” Keep **Recorded Onyx testnet** and the recorded-mode disclosure visible. Explain that the source is authored and prefunded and all demo keys are under common control. This is a read-only archive, with no new signing.
2. The bargain: Mara had 100 later and needs 65 earlier. Alice and Bob accept a longer wait for separately funded compensation. Show 65 earlier / 35 later, Alice 40 later, Bob 25 later / 5 earlier. These are rights, not immediate cash. Select **See the recorded exchange**.
3. Exact consent: select **Next: exact consent**. Open the refused and successful receipts. The fee argument changed from 100 to 101 ugnot while attached payment stayed equal. The unchanged original fee succeeded on that same proof batch.
4. Actual principal, with costs immediately beside it: select **Next: principal paid**. Open the principal receipt. Show 65 mGNOT gross to Mara, Bob's tagged 5 mGNOT reserve, the separate native fee and the displayed net wallet change for that claim transaction. The archived source release had actually passed before collection. Keep the gross/fees/net scope visible; this fee-dominated tiny fixture demonstrates execution, not useful financing or all-cost profit.
5. Original reward, with its collection dependency and costs immediately beside it: select **Next: original reward**. Show Alice's zero original principal and paid 2 mGNOT reward alongside its native fee and net wallet change. A principal holder collected the source first; Alice could not trigger collection with zero principal. Both clients are team-authored. Keep the common-control and recorded-mode boundary explicit. Then visibly connect the same deposit to the separate rewards client using the handoff below; narration over this archive screen alone does not show that client.
6. Detailed recorded accounting, after the core walkthrough: scroll to the persistent **Recorded cash costs and remaining rights** disclosure and open it. First show Mara's main Execute + ClaimPrincipal only: 65000 ugnot received minus 417500 ugnot native fees and 1600 ugnot attached compensation/application funding = **-354100 ugnot (-354.1 mGNOT)**. Setup, proof and replay are outside that pair. Then show the cumulative ledger: 21 unique receipts across both fixtures, including setup and committed refusals, with 4,543,500 ugnot native fees. The two deployment fees, totaling 2,000,000 ugnot in the [economics record](ECONOMICS.md#archived-deployment-fee-supplement), are separate from that table. Keep the remaining 275,000 ugnot principal rights and reward liabilities visible; they are capital/obligations, not earnings. Account creation, external funding and unrecorded sponsor costs are missing; all-cost profit remains unknown. Do not present receipt cash deltas as completed lifecycle profit/loss.
7. Inspect proof: open the evidence/trust-boundary disclosure and show its downloads or the public realm links. Exact archive bytes are publisher identity, not fresh consensus verification. Current realm state is a separate observation.

The public walkthrough uses mGNOT: 1 mGNOT = 0.001 GNOT. Chain costs exceed the tiny public gross payouts. The source is authored and prefunded, all demo keys are under common control, and no demand, market yield, independent adoption or global novelty is claimed.

## Show the separate rewards client

All production preview routes, including `/rewards`, mount the read-only archive. The live rewards client is a development route at `http://127.0.0.1:5173/rewards` with its matching local adapter and chain. Changing the preview URL does not demonstrate that client.

For the owner cut, first inspect retained media for the exact view, deposit identity and payment sequence. The [retained local entitlement still](../../research/final-qa/local-browser/04-alice-independent-client.png) shows Alice, deposit-2 / source deposit-2, principal 0 GNOT and funded reward 2 GNOT. The [verification record](../build/VERIFICATION.md#verified-local-flow) states that the original local main recording does not record the separate reward context. The reward scene in `docs/media/standby-film/manifest.json` is a still; its caption alone does not establish fresh-session footage. Inspect the [film provenance](../media/standby-film/manifest.json) rather than assuming either historical film contains this sequence. In this handoff, no continuous fresh-session clip has been verified.

**OWNER step: capture/recording remains outstanding.** If suitable footage cannot be verified, record the sequence in a fresh isolated local deployment following the [local flow instructions](../../README.md#run-the-live-local-flow). Keep this local segment distinct from the December 7 Onyx archive. Do not replay any settled writes or use the completed public fixture to obtain footage. Reusing verified historical footage or stills requires their actual date, network and units on screen; do not fabricate a transition or depict a still as a newly recorded action.

1. In the exchange view, show the network, realm, source and Alice's original deposit ID before switching clients. Use the selected run's `main.firstId` (the retained examples use `deposit-2`), not her later allocation or a similarly numbered deposit from another run. A principal holder must have collected that source first. The fresh December 14 continuation used `deposit-2` on `gno.land/r/g1xlnaxp4le8tyzecpgjzpach7uy4h07uzkk2w7x/standby`; its source and exchange links appear in the [verification record](../build/VERIFICATION.md#fresh-december-14-onyx-deployment-and-continuation).
2. On camera, open a fresh browser context with no exchange cookies or browser storage, then open the development rewards URL for that same run. Show the same deposit and source ID, **Original reward beneficiary: Alice**, **Principal here: 0** and **Funded claimable reward**. Keep the network/realm identity visible across the cut. The retained local example has 2 GNOT; the historical Onyx example has 2 mGNOT. Do not join those different runs as one payment.
3. In verified retained material or the new local recording, show the corresponding **Reward paid** state and receipt. Match `request.args[0]` to that deposit, the actor and transfer recipient to Alice, and show the native fee and net wallet change beside the gross reward. Keep the collection dependency visible: zero-principal Alice cannot trigger source collection. Retain on-screen labels **Historical local**, **Historical Onyx** or **Fresh local**, as appropriate, plus **common control** and **same team / team-authored clients**. A fresh session does not establish an independent user.

The source reference is [tests/browser/winning-flow.spec.ts](../../tests/browser/winning-flow.spec.ts), which creates a fresh context, reads `reward-deposit-${main.firstId}`, checks `reward-principal` and `reward-credit`, and captures `04-alice-independent-client.png` before withdrawal and `06-alice-reward-paid.png` afterward. These test/capture names describe automated evidence, not an owner-approved film. The [fresh continuation snapshot](../../research/final-qa/flow-evidence-onyx-continuation.json) records the December 14 deployment's principal and reward receipts. The complete exact-fee refusal/control remains in the separate [December 7 archived flow](../../research/final-qa/flow-evidence-onyx.json). This handoff does not close the actual owner-video gate.

## Before delivering the video

Recheck the actual owner's form for its current duration, format and size rules; no official video duration cap has been verified here. Watch the whole recording at normal speed. Keep text and receipts readable. Label cuts across waits or recovered execution. Do not imply live signing when clicking the archive. Do not claim the old public later deposit remains time-locked today: its source dates have passed.

The owner supplies the final media file or hosted URL. Open the hosted video signed out and on a phone, and record its actual duration and access check. MIT clean-source publication is approved and complete; the public repository was verified from a signed-out clone. Final video approval/hosting, eligibility/contact/terms and final Submit remain owner tasks. No public video link or submission confirmation is invented by this handoff.
