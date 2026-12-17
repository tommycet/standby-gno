# STANDBY demonstration

The submission film is a 90-second, silent edit with timed WebVTT captions. It starts with the product and a current capture of the live wallet interface with a read-only Onyx state check, then shows a labelled example and archived Onyx testnet footage of consent, settlement, fee control, maturity, principal collection, reward withdrawal, and receipt recovery. No wallet was connected and no transaction was sent for the new capture; the transaction footage is from the recovered December 7, 2026 run.

STANDBY reallocates collection rights through exact holder approvals. Each source keeps its release date, and a funded reward remains with its original depositor. The recorded accounts and fixtures are team-controlled; amounts are small and prefunded. Native chain costs exceed the example payouts, so the film makes no profit claim.

## What the recording shows

1. **Product and terms.** A later-dated deposit exchanges collection rights for earlier-dated principal. The labelled example shows the agreed principal split, separately funded compensation, and application fee.
2. **Consent and settlement.** Holders authorize the exact agreement. The exchange changes collection rights without redeeming a source or changing its release date.
3. **Fee control.** An altered application fee is refused; the accepted fee succeeds on the same proof batch. Both calls attach the same payment, and the refusal still incurs a chain fee.
4. **Maturity and principal.** Collection occurs after the recorded source maturity. The receipt distinguishes principal, prefunded rewards, and the tagged reserve. The later source remains uncollected at the snapshot shown.
5. **Original reward.** A principal holder collects the source first. The original reward depositor then withdraws the funded reward through the second team-authored client, despite having no remaining principal.
6. **Receipt recovery.** The recorded reward payment is reconciled from its native receipt without sending a second payment.

The film uses mGNOT (1 mGNOT = 0.001 GNOT). It does not imply instant redemption, independent consent, outside demand, third-party adoption, or positive net returns. Its archived chain dates have passed; the public execution cannot be replayed. The separate `/judge` view is read-only and displays retained receipts without a wallet or signer.

## Files and checks

- [Five-minute judge script and Q&A](JUDGE-KIT.md)
- [Submission film](../media/standby-judge-film.mp4)
- [Timed captions](../media/standby-judge-film.vtt)
- [Render procedure and verification](VIDEO-CLARITY.md)
- [Execution verification](VERIFICATION.md)
- [Product contract](CONTRACT.md)
- [Read-only browser walkthrough and evidence boundary](../release/JUDGE.md) — `/judge` in development; the production build opens this view by default.

To regenerate the film, install FFmpeg, FFprobe, and Pillow, then run `python3 scripts/render-submission-film.py` from the repository root. The wallet capture source and its read-only capture record are `docs/media/standby-film/wallet-demo.png` and `wallet-demo-capture.json`; refresh both together when recapturing. Run `python3 scripts/render-submission-film.py --check-only` to verify source hashes, output hashes, capture metadata, caption cues, duration, video format, and full decoding. The original 62-second archive remains at `research/final-qa/standby-captioned-demo.mp4`.

The video and caption files are local submission assets. They still need public hosting and attachment to the BUIDL entry.

## Earlier archive

[Earlier 62-second public-run archive](../../research/final-qa/standby-captioned-demo.mp4): video-only, 1920×1080 H.264. It records actual consent, exchange, fee-control, collection and reward footage with captured paid-state and receipt images. It is retained as historical evidence; the current submission film and captions are listed above.
