# Submission film

The 90-second submission film opens with the product: STANDBY moves collection rights between locked Gno deposits while each source keeps its release date and original reward beneficiary. A labelled example and a capture of the current `/app` wallet interface follow. The capture includes a read-only Onyx state check; no wallet was connected and no transaction was sent for filming. The remaining scenes show archived consent, settlement, fee control, maturity, principal payment, reward withdrawal, and receipt recovery.

The edit is silent. It has no spoken narration or audio track. Timed explanatory captions are supplied as a [WebVTT sidecar](../media/standby-judge-film.vtt); the key labels are also visible in the film. Include both files when submitting or hosting the video.

The wallet interface was captured on December 17, 2026, using read-only browser requests to the public Onyx RPC. The later transaction footage documents the recovered December 7 Onyx testnet run. The opening product card and the example terms are summaries derived from the retained snapshots. All recorded demo signers share team control; reward funding is prefunded. Amounts are mGNOT (1 mGNOT = 0.001 GNOT), and native chain costs exceed the small fixture payouts. The film does not claim immediate redemption, positive net return, independent consent, outside demand, or third-party adoption.

## Rebuild and verify

From the project root, run python3 scripts/render-submission-film.py with FFmpeg, FFprobe, and Pillow installed. The renderer checks the source evidence, archived footage, and wallet capture hashes, writes the video and VTT files, and records capture and output hashes in docs/media/standby-film/manifest.json.

Run python3 scripts/render-submission-film.py --check-only to verify the source and output hashes, read-only capture metadata, the VTT cue count, the 90-second duration, 1920 by 1080 H.264 video, and complete MP4 decoding. The original 62-second archive at research/final-qa/standby-captioned-demo.mp4 is retained unchanged.

The film and caption file are local submission assets. They are not hosted or attached to an entry by this renderer.
