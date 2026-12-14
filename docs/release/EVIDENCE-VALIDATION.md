# Financial archive consistency

`node scripts/verify-evidence.mjs --self-test <flow-evidence.json>` checks the
authored paired source/exchange flow. Its original five negative controls remain
included in the 26 controls executed per archive. `scripts/analyze-economics.mjs`,
`buildObservedLedger` and `analyzeEconomics` share the financial consistency
boundary in `shared/flow-consistency.ts`.

Every top checkpoint and embedded financial state must retain the original
ID-keyed wrapper and source descriptors: identities, original beneficiary,
principal, release date, depositor and source reward. Collection can move only
forward. Complete unique bindings, principal conservation, tagged reserves,
reward credits, aggregate obligations and exact bank backing are checked in
each state. Depositor authority derives from the containing realm path; embedded
network or account metadata must agree with that authority.
Every source deposit must also have `reward === principal / 20n`, using integer
division, in every checkpoint and embedded state, before and after collection.
Changing an uncollected reward together with liability and the unused pool
cannot make a different reward schedule valid.

All copies of a receipt hash must describe the same transaction. Each receipt
list contains distinct hashes; identical cumulative copies across snapshots
are expected. Success must be boolean. Fees, positive heights, attached send
and transfer amounts must be canonical bounded unsigned decimal strings.
Failed receipts cannot contain final transfers. Top histories are cumulative,
snapshot heights cannot decrease, new receipts cannot predate the preceding
checkpoint, and every receipt must fit its containing snapshot. Different
transactions may share a block, including authorization/refusal/control calls.

The exact-fee comparison requires Mara's two `Execute` requests, the original
`Propose`, and exactly one grant from each participant. Funding equals both
compensations plus the accepted fee; the refused fee is one unit higher. The
prestate is anchored to the exchanged checkpoint and intervening receipts.
Refusal preserves source, rights and grants with fee-only wallet movement.
Successful control must derive the lawful principal transfers and one revision
increment on each affected deposit, consume grants, settle exactly the proposed
batch, preserve source, deliver exact compensation/application-fee transfers,
and reconcile wallets after native fees. Its complete financial result must
equal the challenged checkpoint. Later fee-proof copies must agree semantically.
Object keys and set-valued deposits, positions, batches, grants, transfers and
receipt histories may be reordered; request argument order remains significant.

The main settlement also requires the recorded proposal, one grant per named
participant, and the exact payer, realm, Execute arguments, accepted fee and
attached funding. Canonical positive amounts and their sums stay within the
authored bounds. Grants cannot precede the proposal or follow execution; distinct
transactions in the same block remain valid. Input positions must belong to the
proposed owners. The checker derives every changed position and revision,
consumes the grants, settles the batch and preserves all unrelated state.

Principal evidence requires exactly one boolean-successful claim by Mara for
the containing realm, method `ClaimPrincipal`, zero send, and the producer's
single argument `firstId,secondId`. A reward replay must be one later failed
Alice `ClaimReward` for the paid reward deposit, with `no funded reward credit`,
no transfers, fee-only wallet movement, and the exact terminal history.

Collection is derived from the challenged state. It consumes each requested
claimant position, collects the whole source principal plus its prefunded
principal/20 reward into the wrapper, and pays the claimant from that wrapper.
Source flags, liability and bank balances, wrapper reserve, paid principal,
revision and reward credit must equal that derived result. Every other holder
keeps the same residual position. Reward collection spends only the original
beneficiary's funded credit, preserves principal/source state and revisions, and
requires the exact wrapper-to-beneficiary transfer. Package-bank deltas across
all checkpoints must reconcile with new native edges, alongside wallet fees.
Both economics APIs and both CLIs share these reward and supplied-replay checks;
economics callers may omit replay, but a supplied replay must validate fully.

Source paths must be ordinary supported realms, paired as the wrapper path plus
the authored source suffix. Reward-funding and fixture-origination requests bind
that pair to its derived package-bank addresses, as do collection receipts. Both
main and proof Originate requests also match the exact canonical `[principal,
releaseAt]` arguments to their recorded deposit descriptors. A coherently changed
descriptor release cannot validate with a stale Originate request. Coordinated
valid namespace ports are supported; mutually agreeing labels alone cannot
replace the recorded request and custody endpoints.
Each bound main/proof origination must be at or after reward funding and at or
before its corresponding proposal. These comparisons use heights with equality
allowed; reordered receipt containers and same-block setup remain valid without
inventing an intra-block transaction order.

Recorded checkpoints and optional embedded network metadata bind `rpcUrl` and
`signerMode` to their containing identity, alongside chain, environment, realm,
source and accounts. A separately supplied terminal snapshot must share that
same identity, including RPC and signer labels. Single-checkpoint drift is invalid.
Identity values are compared exactly, with no URL or namespace normalization.
A consistently changed local RPC port or signer label remains valid consistency
evidence; that label does not authenticate a reachable RPC service, wallet use or
independent consent.

All recorded network block times, including embedded proof states and a supplied
terminal snapshot, must agree at equal heights and never decrease at increasing
heights. Comparisons preserve all accepted fractional digits (up to nine); timezone
offsets and zero-padded fractions representing the same instant are equivalent.
Recorded states are compared by height rather than object traversal order. A later
terminal observation may have an equal or later instant while retaining the same
state, balances and receipts; an observation's wall-clock capture time supplies no
substitute for its recorded block time.

Timing uses recorded checkpoint block times and receipt heights. A preceding
checkpoint supplies a lower bound for consent expiry; a following checkpoint
supplies an upper bound for principal collection. Releases at or after that
upper bound cannot support successful collection. A delayed snapshot may occur
after consent expiry even though the earlier execution was valid. These bounds
retain the existing integer-second deadline comparisons and cannot establish
exact transaction times between checkpoints. Same-height
proposal, grant and execution/control receipts need no fabricated transaction
index. The existing authored replay policy requires a height strictly later
than the successful reward; it is a recorded-flow constraint, not a claim that
the chain forbids distinct reward and replay calls in one block.

Run the focused regressions with:

```sh
node --test --test-concurrency=1 --test-reporter=tap tests/financial-evidence.test.ts tests/economics.test.ts tests/flow-transitions.test.ts
```

The chronology and separate-terminal controls are in
`tests/postfix-chronology.test.ts`, with the same optional third-archive selection.
They exercise both APIs and both existing CLIs. The verification CLI has no
separate-terminal argument, so its controls place a labeled supplemental terminal
observation in the supplied JSON; the economics CLI and APIs use their actual
terminal arguments.

With `STANDBY_FRESH_FLOW_EVIDENCE` unset, both bundled local/public historical
archives are required. Select an additional authentic archive explicitly:

```sh
STANDBY_FRESH_FLOW_EVIDENCE=./path/to/fresh-flow-evidence.json node --test --test-concurrency=1 --test-reporter=tap tests/financial-evidence.test.ts tests/economics.test.ts tests/flow-transitions.test.ts
```

The path may be absolute or relative to the command's working directory. Empty,
missing, non-file, malformed or contradictory selected inputs fail visibly.
The optional archive never replaces the two bundled archives. Each archive
contributes 116 financial tests: the original four positive controls and 110
negative clones, plus reward-formula coverage of every deposit/state and integer
division boundary controls. Thus the financial suite runs 232 tests by default
or 348 with the third archive;
the economics suite adds 26 tests. CLI self-controls total 52 or 78 separately.
Disposable clones use `node:os.tmpdir()` (honoring POSIX `TMPDIR`) and are removed
after invocation. An existing writable scratch directory may be selected.

The transition suite adds four-seam controls for each distinct input: the 12
parent residual families, the native wrong-main-Execute-fee case, and additional
reward/replay and coordinated-source cases. Authentic, reordered, two namespace
ports, same-block main/proof and delayed-snapshot controls remain positive.
Run these offline inside an isolated network namespace when reproducing the
bounded correction. CLI stdin tests use a real POSIX pipe; a Node spawn input
socket failing to open as /dev/stdin is an infrastructure error, not a rejection.
Batch5 adds 26 four-seam cases per archive: 19 negative clones and seven positive
controls covering both fixtures' three origins, compensated uncollected rewards,
top/embedded metadata, same-height setup and consistent metadata changes. Across
three inputs these are 228 negative and 84 positive interface decisions. The
financial state-level formula checks add 108 deposit/container checks per input
and six integer-division boundary controls per input; these are separate from
the four-seam decision count. Select the new regressions with
`--test-name-pattern='^b5/'` on the financial and transition test files.

Mutations are labeled offline copies, never new chain execution. Validation
establishes consistency of supplied evidence and its recorded transitions.
It does not authenticate signatures or consensus, prove live rollback or
independent wallet consent, or establish current public availability. Browser
archive byte pins remain a separate check. Hypothetical quotes, frozen-cost
sensitivities, fee-dominated outcomes and unknown all-cost profit remain distinct
from demonstrated demand, deadline fit or economic superiority.
