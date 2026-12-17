# STANDBY judge briefing

## One sentence

STANDBY lets deposit holders reassign principal collection rights through exact multi-holder consent while keeping source maturity and funded reward ownership unchanged.

The application uses the owner-approved MIT license. Source publication was approved, and the public repository was verified from a signed-out clone.

## Speakable example

The recorded example has one holder exchange part of a later-dated deposit for earlier collection rights. Two holders approve the exact terms and receive separately funded compensation. One Gno transaction records the new rights without changing any source date. After maturity, principal is collected; a funded reward remains claimable by its original depositor even if collection rights moved.

The complete local example uses GNOT. Public Onyx execution uses mGNOT: 1 mGNOT = 0.001 GNOT. Public chain costs exceed these deliberately small gross payouts. This is execution proof, not profitable economics.

## What to show

1. Show the symmetric deal: Mara 65 earlier / 35 later; Alice 40 later; Bob 25 later / 5 earlier.
2. Show separately funded compensation 0.90 / 0.60 and application fee 0.10.
3. Show the changed-fee refusal and successful original-fee control on the same proof batch.
4. Show actual principal receipt at block 1695975 and the deposit-tagged 5 reserve.
5. Show Alice with zero original principal, the reward receipt at block 1695976, and refused replay.

Amounts above follow the selected local/public unit. Raw receipts use integer ugnot.

## Why Gno

The authored source and exchange compose through public realms with native custody. The exchange enforces direct-wallet participant grants, immutable exact terms, revision/expiry checks and maturity-gated collection. A second team-authored client reads the same authoritative rights. These are actual Gno calls, not a frontend ledger.

## Questions to expect

Why not Pendle or CoW; is this world-first? Their principal/yield and matching primitives are real prior art. The contribution shown here is an executed Gno composition: exact multi-holder grants, fixed source dates, tagged principal reserves and the original reward through another team-authored client. No world-first or platform-exclusivity claim is established. [Prior-art comparison](../release/PRIOR-ART.md) · [Execution record](VERIFICATION.md).

Has this demonstrated useful financing? No useful financing is demonstrated at the recorded scale. Mara's main Execute + Claim alone receives 65000 ugnot against 417500 native fees and 1600 attached funding: -354100 ugnot cash change. That pair excludes setup/proof/replay; the full 21-receipt ledger keeps fees and remaining rights separate, and all-cost profit is unknown. Show **Recorded cash costs** beside the walkthrough's initial action. [Economics and scope](../release/ECONOMICS.md) · [Owner recording sequence](../release/OWNER-RECORDING.md).

Does Mara get money immediately? No. Her new rights pay only after their original source releases.

Are Alice and Bob independent customers or a real offer? No. All named demo keys share the local adapter's control. Their willingness and compensation are fixtures. No willing non-team counterparties have been established; the recorded-terms evaluator returns `NO_MATCH / MISSING_WILLINGNESS`. A hypothetical `MATCH` is not an offer or independent consent. [Evaluator and ledger](../release/ECONOMICS.md) · [Demand evidence limits](../release/PUBLIC-EVIDENCE.md).

Does the second client prove adoption? No. It proves same-team reuse and independent browser-session discovery.

Can Alice trigger her reward at maturity herself? Not with zero principal. A principal holder must first collect that source. Alice may then withdraw its funded original reward without marketplace approval; `ClaimReward` cannot initiate collection. [Collection dependency](../release/SOURCE-INTERFACE.md#reward-liveness-is-not-beneficiary-collection-authority).

Does it support an arbitrary issuer, BUBBLE or market yield? No. This is an authored source/exchange pair coupled by exact import/caller identity, native ugnot, whole-source collection and prefunded integer `principal/20` rewards. A namespace port does not establish arbitrary issuer compatibility or external adoption. [Source interface and coupling](../release/SOURCE-INTERFACE.md).

Can the public run restart? No. It is completed archived execution; current source dates have passed. Reproduce new writes only in a fresh local deployment. The read-only walkthrough does not sign anything.

What remains before submission? Upstream Gno and dependency terms and notices still apply. The local 90-second film and timed captions are ready; they still need public hosting and attachment. Mainnet funding, a reviewed mainnet path, and exact package simulations are also outstanding. The owner must complete authenticated eligibility/team/contact fields and retain the actual entry confirmation.

## Team and project history
The owner provides team identity, eligibility, contact and project-history answers directly in the entry.
Codex and Hermes-assisted workflows researched, implemented, tested and reviewed the project. Separate agent reviews are simulated perspectives, not actual judges or a third-party security audit. The owner chose direction and retains all personal attestations and publication decisions.
