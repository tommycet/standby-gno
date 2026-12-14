# Native receipt costs

A completed `Receipt.fee` is the known total native transaction cost in ugnot:
signed gas fee plus storage deposits minus refunds that were not withheld.
The configured `-gas-fee 100000ugnot` is not a substitute for that total.

The adapter accepts exactly one complete `TOTAL TX COST: <integer>ugnot` line.
The integer must be canonical and between `0` and `9223372036854775807`
(native int64 maximum); parsing preserves decimal precision, including values
above JavaScript's safe integer limit. This bound also applies to persisted CLI
fallbacks and recovered totals. Missing, malformed, duplicate or conflicting records leave
the submission's `fee` as `null`. Unsupported negative refunds or multiple
denominations also remain unknown rather than being approximated.

Known transaction hash, height, actor, operation and request are written to the
submission journal before receipt observation. If the RPC matches that hash to
its committed result but cost is unknown, the error reports the known committed
success or failure, identifies the transaction and says **do not resubmit the
payment**. No complete receipt is returned or appended, so this transaction
cannot supply an exact cost or net-wallet value through a receipt.

A rejecting native command's captured output is also retained in
`transactions/cli.log`. Exactly one canonical `TX HASH` and positive int64
`HEIGHT` line establish a known submission; duplicates, conflicts or malformed
identities leave only the inspectable output. The error retains the native
termination uncertainty and says not to resubmit. Confirm the original writer's
exit before reconciliation; this path never invokes a second signing command.

`receipt:reconcile` only reads already submitted transactions. It can recover a
missing total from the committed inputs described below, recording one receipt
without signing or rebroadcasting. The original submission keeps its nullable
CLI cost, preserving that source's provenance. Unverifiable inputs leave the
submission pending with its known hash, height and committed outcome.

The pinned native implementation's `PrintTxMetrics` and `GetStorageInfo` in
`gno.land/pkg/keyscli/root.go` calculate total cost from the signed transaction's
gas fee and typed storage deposit/unlock events, respecting withheld refunds.
`TOTAL TX COST` is printed only when storage events exist. Normal no-storage
successes and failures therefore need committed-source recovery. After matching
the submission's SHA-256 hash to the actual base64 signed bytes in `/block`, the
adapter uses the result at that same index in `/block_results`.
The requested height must be canonical and equal both returned heights. The
entire transaction and delivered-result arrays must have equal cardinality,
and the hash must identify exactly one index before its result is selected.

`server/native-cost.ts` restricts decoding to the pinned `tm2/pkg/std/std.proto`
Tx/Fee framing: Tx field 2 contains Fee; Fee field 1 is sint64 gas wanted and
field 2 is the amino Coin **string**, such as `100000ugnot`. Message and signature
contents remain opaque. No monetary substring search or synthetic JSON fee is
used. Native `amino.Unmarshal`/`Marshal` round-tripped all 21 archived public
application transactions byte-for-byte; native `GetStorageInfo` agreed with
their recovered totals in the earlier native reference validation. This release
retains the unchanged archives and 21-vector offline regression coverage; the
receipt boundary tests use mocked CLI/RPC transports and do not rerun Go.

Storage accounting accepts the exact `/tm.StorageDepositEvent` and
`/tm.StorageUnlockEvent` shapes from `gnovm/stdlibs/chain/emit_event.go` and its
amino registration. A true `refund_withheld` prevents subtraction; an omitted
flag defaults to false in native Go/amino. Explicit `Events: null` represents a
native nil event slice (confirmed with the pinned encoder and real failed
replay); an empty array also establishes no events. An absent `Events` property
does **not** establish zero storage cost or an empty transfer list, even when a
complete CLI total exists. Event lists, typed entries, bank transfer fields and
canonical bounded coins are validated before choosing a fee source; malformed
evidence leaves the whole receipt pending. Refund, withheld-refund, omitted-flag,
nil-list and empty-list controls were crosschecked with the native reference;
refund controls are synthetic, not archived chain execution.

The decoder caps signed bytes at 1 MiB and event count at 10,000; these are
adapter support bounds, not claims about consensus limits. It rejects duplicate
target fields, unsupported framing, malformed or noncanonical varints/lengths,
incomplete storage events, unknown storage-like types, other denominations and
negative net totals. Recovered amounts use exact bigint arithmetic with native
int64 bounds. A complete canonical CLI total remains compatible when independent
recovery is unavailable; a recoverable contradictory total leaves the receipt
pending for inspection. Missing both usable sources leaves it pending.

Receipt insertion acquires `transactions/receipts.jsonl.lock` with an exclusive
create, rechecks the hash under that lock, and atomically replaces the JSONL
with a synced temporary file. Concurrent callers and separate processes insert
one physical row per hash; only the inserting reconciliation returns that
receipt. Existing JSONL readers and persisted submissions remain compatible.
Lock acquisition waits at most 50 attempts separated by 20 ms. An uncertain or
crashed owner's lock is never stolen or cleared automatically. After confirming
the owner has exited, inspect the journal and any temporary file before manually
clearing its lock and rerunning reconciliation. Filesystem failures leave a
pending error, not permission to sign again. Atomic rename/exclusive-create
semantics on one local filesystem are required; power-loss durability and
network filesystems are not established by these tests. Replacement reads the
existing journal in memory, so it is intended for the current demo journal size.

This establishes hash-matched byte/result consistency through the configured
RPC transport. It does not authenticate consensus, reverify signatures or act
as a light client. Transfer amounts, gas limits and account balances cannot
replace signed fee and storage-event evidence. There is no runtime Go dependency.

Historical receipts and archives are preserved. This change does not
retroactively verify old numeric fees: an older guessed value cannot be
distinguished from a verified value by its number alone. Existing journals
require provenance review before using them as exact financial evidence.

Positive recovery tests read the unchanged public block/result archives and
`flow-evidence-onyx.json`, including reward height 1695976 at index 2, failed
replay 1696091 and principal collection 1695975 with storage deposits. Parser,
persistence and reconciliation tests use a synthetic CLI/RPC transport around
these real archived bytes. Malformed protobuf/event and refund controls are
explicitly synthetic. No fresh signing, execution, profitability or full release
readiness is established by these tests.
