# STANDBY judge kit

## Product in one sentence

STANDBY lets holders reassign principal collection rights between locked Gno deposits with exact holder approval, while each deposit keeps its release date and any funded reward stays with its original depositor.

## Live wallet demo

Open /app to show current Onyx state and connect a judge-controlled Adena wallet. Adena must be set to Onyx testnet (onyx-1), and the wallet needs test GNOT from the [Gno Faucet Hub](https://faucet.gno.land/) for the principal and transaction fee. The judge can create a deposit with Originate and see it appear in the public realm. After its chosen release time, the same wallet can collect principal; the original beneficiary can withdraw the reward separately.

This interface currently supports deposits and eligible claims. It does not expose Propose, Authorize, or Execute. Those exchange mechanics appear in the separate recorded archive and use team-controlled signers.

## Recorded five-minute walkthrough

Open /judge to show the archived exchange. It reads pinned Onyx testnet receipts and cannot connect a wallet or send a transaction. The archive is clearly marked as read-only and team-controlled.

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | Product overview and agreement | “A holder can trade collection rights in a locked deposit. The source’s maturity stays fixed, and the reward beneficiary stays with the depositor who funded it.” |
| 0:45 | **Agreement** | Show the proposed split, separately funded compensation, application fee, and the holders’ recorded approvals. The named accounts are team-controlled demo accounts. |
| 1:30 | **Rights changed** | Show the committed exchange receipt and updated positions. Point out that the exchange changes collection rights without redeeming the source or editing its maturity. |
| 2:15 | **Fee control** | Compare the refused altered-fee call with the accepted original-fee control on the same proof batch. The refusal still incurs a native chain fee. |
| 3:00 | **Principal paid** | Show the post-maturity collection receipt, the source-tagged reserve, and the remaining source status. Explain that principal collection is a separate step after maturity. |
| 3:45 | **Original reward** | Show the original depositor at zero principal, then the funded reward withdrawal and recovered receipt. The replay attempt is refused, so recovery does not pay twice. |
| 4:30 | **Recorded cash costs and remaining rights**; **Inspect the recorded evidence and trust boundary** | Show native fees, transfers, cash deltas, outstanding principal and funded reward liabilities. Open the JSON downloads and explain what their hashes prove. |

Use the checkpoint controls if a judge asks to revisit a step. Expand each receipt to show its transaction hash, method and arguments, attached payment, native fee, and transfers.

## Questions a judge may ask

**Does this prove a profitable market?** No. It demonstrates the recorded mechanics. The fixture was prefunded and team-controlled, and its native costs exceed the small gross payouts. It does not establish demand, independent consent, adoption, or positive returns.

**Is this a live transaction?** No. This is read-only playback of an archived Onyx testnet run. The recorded dates have passed; the walkthrough cannot sign or replay the exchange.

**What does evidence verification establish?** The page checks both retained JSON files against source-pinned SHA-256 values before parsing them. That binds playback to this publisher archive; it is not an independent consensus proof, a fresh RPC read, or a third-party audit.

**Can any issuer or yield source use it?** The demonstrated pair is authored for the included source and exchange realms, native ugnot, whole-source collection, and prefunded integer rewards. It does not show arbitrary issuer support, a marketplace integration, or external adoption.

**Is mainnet deployed?** No. The repository’s release notes document the outstanding funding and mainnet-tooling gates. Do not present the archived testnet record as a mainnet deployment.

## Materials

- [Product and setup overview](../../README.md)
- [Recorded demo and scene notes](DEMO.md)
- [Judge briefing and technical Q&A](BRIEFING.md)
- [Evidence and verification limits](VERIFICATION.md)
- [Submission checklist and event requirements](SUBMISSION.md)
- [Mainnet deployment readiness](../release/MAINNET-DEPLOYMENT.md)
- [Cash cost assumptions](../release/ECONOMICS.md)
- [90-second submission film](../media/standby-judge-film.mp4) and [timed captions](../media/standby-judge-film.vtt)
- [Earlier 62-second archive](../../research/final-qa/standby-captioned-demo.mp4)
- The walkthrough itself has download links for the [recorded flow](/evidence/flow-evidence-onyx.json) and [archived verification](/evidence/verification.json).

## If the demo link is unavailable

Run the production build locally from the project root:

```sh
npm ci
npm run build
npm exec -- vite preview --host 127.0.0.1 --port 4173
```

Open the local address for the overview, then /app for the wallet demo or /judge for recorded proof.
