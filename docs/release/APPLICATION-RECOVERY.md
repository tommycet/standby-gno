# Application writer and setup recovery

Application writes keep local records under `<LOCAL>/application-recovery`. These
records describe the application's own attempts. They are not independent chain
proof, external signatures, or permission to resubmit a transaction. The recovery
tests use synthetic transactions and must never be presented as chain evidence.

Before each native call, the application exclusively creates and syncs
`writer.json`, including the exact actor, realm, method, args, send, and operation.
A returned receipt is synced to `settled-<writer-id>.json` before the application
removes its own unchanged marker. A returned unsuccessful receipt is a settled
outcome: an unrelated valid action remains possible. If the call throws or local
persistence fails, the marker holds subsequent queued requests and new
application instances. `failure-<writer-id>.json`, when writable, retains the
reason, native termination flag, child PID, transaction hash/height and native
output. It also retains `nativeOutputTruncated` as either `true` or `false` when
present, and the string `nativeIdentityOutput` view, including an empty string.
Missing fields remain absent. The optional action result `recovery` reports the
hold and available diagnostic metadata, including after restart reads the
failure record. Captured raw output may be incomplete; the identity view is
diagnostic text. Neither field authorizes release or parsing clipped raw data
as a complete receipt. An unsuccessful health guard precedes recovery writes.

No timeout, PID check, restart, lack of visible state change, or receipt journal
entry automatically clears a held writer. An already running application also
keeps the hold in memory. Malformed records and filesystem failures refuse
further calls. The application retains failed temporary writes.

An application instance that observes another instance's active writer marker
also retains this hold in memory. Even when the owner later settles normally
and removes its marker, including after a returned unsuccessful receipt, that
peer remains held until it is recreated. This is a conditional availability
limit (AR-02). Ordinary settlement does not automatically unlock an already held
peer; there are no automatic unlocks, PID heuristics or lock expiry. A recreated
instance still refuses if a marker or other unresolved condition remains.

## Interrupted setup

Fresh setup exclusively creates `setup-plan.json` with the original chain/RPC,
network, actor addresses, realm/source paths, initial observations and both
release windows. The application never replaces this plan. `setup.json` must
match its original plan and records each exact intent before signing, then its
receipt and attributable before/after state transition. `setup-active.json` is an
exclusive setup owner lease; only its original owner removes it on an ordinary
return. A crash leaves the lease held for inspection, irrespective of its PID.

Recovery runs only upon an explicit setup request. It checks the complete saved
history, distinct transaction identities, exact configured actor/request binding
within the local journal, and unique deposit or proposal identity. The observed
source path must equal the configured source path. Every source depositor must
equal the exchange realm's package address, derived with the existing ordinary
Gno realm address helper. These checks cover initial, saved, resumed and current
observations, including earlier checkpoints even if the newest state is valid.
Unsupported realm path forms are refused before funding. It compares realm and source
state with the last proven state. A returned call's unique settled audit can
restore a receipt if checkpoint publication failed. Receipt observation failure
inside `chain.call` throws and therefore still requires the writer inspection
below. The presence of a hash, submission or deposit alone is insufficient.

After validating all attempted steps, setup can perform only steps with no
recorded attempt, using the original windows and amounts. It never refunds,
re-funds, re-originates or resubmits an attempted call. Changed state, identity,
accounts, network, args, send, ambiguous observations, expired consent windows,
or a failed receipt stop recovery with a reason. Funded state without a checkpoint
is refused rather than adopted. A retained failed receipt blocks that setup; it
does not permanently block unrelated valid operations.

If all nine operations are already proven and current state is unchanged, an
explicit setup request can atomically recover `fixtures.json` without signing,
even after the original windows have expired. If live state has since changed,
the application refuses and requires manual inspection.

## Receipt attribution boundary (AR-04)

Recovery inherits the trusted native invocation and local journal assumption.
`observeCommitted` checks transaction bytes/results and cost but echoes actor,
operation and request from submission metadata; receipt matching alone does not
independently verify the committed message or signer. Recovery outputs establish
internal consistency, not chain authenticity proof. A reconciled receipt alone
does not establish the exact original request or owned writer exit. No new
consensus, signature verifier or runtime receipt parser is introduced here.

## Manual inspection of a held writer or setup owner

1. Quiesce application entrypoints. Retain the entire runtime directory, including
   `application-recovery`, `transactions/cli.log`, submissions, receipt history,
   checkpoints, failed temporary files and any fixtures. Do not delete or replace
   unknown runtime files.
2. Establish that the exact owned native writer and any setup owner have exited.
   Use independently retained process ownership/lifetime evidence; a numeric PID,
   a failed signal, a timeout or an absent process lookup is insufficient. If exit
   cannot be established, keep the hold. Do not signal an unverified/reused PID.
3. Establish the transaction's committed success or failure from the configured
   chain and exact original request: hash/height, signer address, chain ID,
   realm/source path, method, args, send and operation. Reconcile the submission,
   observed receipt and unique realm/source state transition. Where attribution
   is in doubt, independently inspect the committed message and signer before
   release; checking a receipt against the same submission metadata is
   insufficient. This transaction check cannot replace the separate owned
   writer exit evidence in step 2. Missing or
   ambiguous identity/outcome keeps the hold; do not rebroadcast to discover it.
4. Preserve an operator inspection record containing the evidence and conclusion.
   For a proven settled setup call whose checkpoint lacks a receipt, retain a
   `settled-<writer-id>.json` containing `{ schemaVersion: 1, id, request, receipt }`.
   Copy `id` and the complete `request` including `setupStep` from the held marker;
   `receipt` must be the fully verified normal receipt with hash, height, actor
   address, operation, boolean `ok`, fee, transfers and exact request. Never
   manufacture a receipt from visible deposits or a successful CLI exit alone.
5. Only after both owner exit and known outcome are established may the operator
   archive the exact inspected `writer.json` and any abandoned
   `setup-active.json` under unique retained names in the same runtime. Keep the
   failure and audit files. Restart the application to discard its in-memory
   hold. An explicit setup request then validates the records and either resumes
   proven never-attempted steps or republishes completed fixture metadata.

There is no automatic manual-resolution command or public unlock API. These
operator-owned local records are a trust boundary, not tamper-proof attestations.
If a call is proven not committed but its attempted intent has no settled outcome,
or a failed/expired setup needs another plan, this repair deliberately refuses
automatic continuation. Preserve the run for separately reviewed recovery; do
not erase its intent and retry.
