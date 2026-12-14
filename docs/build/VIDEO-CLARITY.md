# Clearer captioned film: local alternate

Official video requirement: show the working project. No official duration cap, audio requirement, specific host or file-size cap was verified in the December 10 event review. Public hosting stays owner-controlled.

This alternate keeps the original 62-second film unchanged. It uses larger explanatory text, a symmetric three-holder deal summary and a longer original-reward reveal. It is not a new transaction recording. It uses the actual December 7 recovered run, labelled summary cards and captured paid-state/receipt images; some final clip frames are held. It makes no latency claim. No narration or generated product screen is added.

## Beat sheet

| Beat | Seconds | On screen | Source |
| --- | --- | --- | --- |
| Need | 8 | Mara's changed date need; original Alice/Bob principal | beforeExchange snapshot |
| Exact bargain | 12 | All three resulting principal positions, separate compensation and application fee | exchanged snapshot and execute receipt |
| Consent | 8 | Actual archived consent clip beside large explanation | original consent source/window |
| Exchange | 8 | Actual archived exchange clip; rights change before payment | original exchange source/window |
| Refusal/control | 8 | Actual archived proof; same batch/funds, changed fee refused | feeProof and original proof clip |
| Maturity | 7 | Actual archived collection; real elapsed wait cut | original collection clip |
| Principal | 9 | Captured paid state; 65 gross, tagged 5, uncollected later 100 at recording | paid snapshot/native receipt |
| Reward | 12 | Zero original principal; funded 2 reward paid after principal-holder collection | rewarded snapshot and captured paid reward state |
| Receipt | 10 | Reward native receipt and read-only reconciliation | block 1695976 index 2 capture |
| Close | 8 | Surviving original right and limits | same actual recorded evidence |

Each scene visibly labels the archived testnet date, mGNOT conversion, prefunded/common-control fixture and gross-versus-net limitation. All public source dates have now passed.

## Reproduce and check

Run `python3 scripts/render-submission-film.py` from the project root with FFmpeg/FFprobe and Pillow. The generator verifies canonical source hashes and writes an input/output manifest. `--check-only` checks duration, dimensions, all input/output hashes, original-film preservation and full decoding. The actual render runs through the `standby-film-clarity-20261210` memdoor command workflow, not a model-authored film claim.

The generator produced a 90-second, ten-scene H.264 1920 by 1080 video-only alternate at `docs/media/standby-judge-film.mp4`. The actual memdoor run `standby-film-clarity-20261210-20261210-201522` completed its command gate. Parent reran `--check-only`: full decoding, duration/dimensions and all manifest hashes passed; original-film hash was unchanged. Full-resolution encoded-frame visual review remains a separate gate.

Acceptance was specified before generation: absent output failed its initial check. The script and this beat sheet do not claim public hosting, fresh execution or a human watch.
