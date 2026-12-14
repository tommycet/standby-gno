# STANDBY claim ledger

This ledger distinguishes archived measurement, implemented behavior and unvalidated product hypotheses.

| Claim | Label | Evidence / recheck | Boundary |
| --- | --- | --- | --- |
| Mara receives 65 earlier and retains 35 later | MEASURED, archived signed fixture | npm run verify:evidence; flow-evidence.json / flow-evidence-onyx.json | GNOT locally, mGNOT publicly; not immediate cash or net profit |
| Alice accepts 40 later; Bob accepts 25 later and retains 5 earlier | MEASURED, archived fixture | Same evidence verifier and exchanged snapshots | Fixture agreement, not market demand |
| Compensation 0.90 / 0.60 and fee 0.10 are separately funded | MEASURED, archived fixture | Receipt attached funds and native transfers; evidence verifier | Chain costs are additional |
| Source release dates stay fixed | IMPLEMENTED and checked in archived fixture | Gno tests; beforeExchange/exchanged source state comparison | Authored source only, not an external issuer guarantee |
| Whole early collection pays Mara and retains Bob's tagged reserve | MEASURED, archived fixture | Paid snapshots, native receipt, source/exchange reconciliation | Full source collection and partial principal payout are different operations |
| Alice receives the original funded 2 reward with zero original principal | MEASURED, archived signed fixture | Rewarded snapshot and exact native transfer; evidence verifier | Original beneficiary policy and prefunded reward; withdrawal requires a principal holder's prior source collection |
| Changed fee refuses; same funds and original fee succeed on same batch | MEASURED, archived signed fixture | Fee proof before/refusal/control, arguments and receipts | The failed transaction still costs chain fees |
| Reward replay refuses | MEASURED, archived signed fixture | Replay snapshot and receipt | Exact recorded deposit and caller |
| Early principal claim refuses | MEASURED locally only | Local earlyGuard and native receipt | Not executed in public flow |
| Known committed transaction can reconcile without resubmitting | IMPLEMENTED | tests/receipts.test.ts; npm test | Exact known hash/height; unavailable evidence stays unknown |
| HTTP dependency failure returns one sanitized response and later recovers | IMPLEMENTED | tests/http-reliability.test.ts | Injected dependencies; not proof of current RPC uptime |
| Fresh HTTP data cannot authorize writes on a catching-up or stale chain | IMPLEMENTED | tests/chain-health.test.ts and tests/chain-health-application.test.ts | Fixed demo policy: 120-second block age, 30-second observation/future skew; not finality |
| Two public realms were deployed on Onyx | MEASURED, archived RPC evidence | public-deployment/verification.json and saved signed-byte/block results | Archived RPC matching, not independent consensus proof |
| Existing captioned film is 62 seconds, 1920 by 1080, video-only | MEASURED | ffprobe; video-edit/edit-manifest.json and matching SHA-256 | Edited recovered run, not uninterrupted execution |
| Clearer alternate film is 90 seconds and preserves the original | MEASURED | python3 scripts/render-submission-film.py --check-only; docs/media/standby-film/manifest.json | Labelled summaries and recovered-run captures; no human-watch or hosting claim |
| Recorded walkthrough accepts only the pinned archive bytes before presenting proof | IMPLEMENTED | apps/web/judge-release.test.ts; tests/browser/judge-bytes.spec.ts and judge-states.spec.ts | Publisher archive identity, not independent consensus or fresh public state; both files are hashed before decoding |
| Production walkthrough makes no live API or signing calls | IMPLEMENTED | tests/browser/judge.spec.ts and judge-states.spec.ts | Read-only static build; the separate loopback dev client still signs |
| Official deadline and rubric | SOURCED | docs/release/EVENT.md and its official event links | Recheck notices and authenticated form before submitting |
| Users will trade waiting time voluntarily | HYPOTHESIS | No independent behavior measured | Not demand, adoption or favorable pricing |
| Source is public; film and hackathon entry are not submitted | PARTLY VERIFIED | Public repository access checked from a signed-out clone; no hosted film URL or entry confirmation | Public source does not establish final media or submission |

## Tolerances and independent checks

Financial values are exact integer ugnot; no rounding tolerance is allowed in accounting. Display conversions are covered separately. The saved-evidence verifier shares neither the chain's storage nor its implementation, but it remains a project-authored checker. Its negative controls catch specified corruptions, not every possible fraud or bug. Archived block-byte matching is a separate observation from snapshot accounting.

Current local test totals belong to the final runner output, not the historical December 7 count. A passing suite does not establish commercial relevance, third-party audit coverage or submission readiness. Consumer-side proof presentation is a separate gate from source execution and must fail closed on invalid evidence.
