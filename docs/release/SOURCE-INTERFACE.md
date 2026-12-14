# STANDBY source interface and namespace port

This is an exercised port of the **authored template**, not external issuer adoption, an arbitrary source plug-in, or BUBBLE support. Production protocol semantics are unchanged. The reference modules are `gno.land/r/standby_source` and `gno.land/r/standby`; see [the implementation contract](../build/CONTRACT.md) and [native source](../../chain/standby_source/source.gno).

## Coupled identity, imports and authority

A namespace change is one coordinated port:

| Surface | Required coupling |
| --- | --- |
| Both `gnomod.toml` module paths | Match the two new realm paths. Package names remain `standby_source` and `standby`. |
| Exchange source import and `sourcePath` | Import calls the same realm that receives forwarded principal. A changed import alone does not change the funding destination. |
| Source `sourcePath` | Public source identity and `Render` bank-address read must identify the actual source realm. |
| Source `exchangePath` | `Create` checks the immediate caller's package path **and** its derived package address. `Collect` checks the stored depositor address and that exchange path. An unrelated realm or wallet cannot substitute its authority. |
| Exchange `realmPath`; native test imports, funding and caller paths | Bank snapshots, issued test funds and simulated caller realms must move with the modules. |

The verifier replaces only the exact quoted original paths in disposable production, module and test files. It does not change package names, financial logic, release times, consent rules, beneficiary assignment or rates. Native mutation controls demonstrate failures for a stale import, source or exchange bank identity, caller authority, principal destination and test-bank path; this is not a strings-only compatibility check.

## Required source behavior

Gno's automatic `cur realm` argument is shown explicitly:

| Function | Existing contract |
| --- | --- |
| `FundRewards(cur realm, amount int64)` | Direct wallet only; exactly that positive bounded amount of native `ugnot` attached and actually bank-backed. Increases the separate reward pool. |
| `Create(cur realm, id string, principal, releaseAt int64)` | Exact exchange caller; unique bounded ID, positive bounded principal and future release. Principal must already have arrived at the source. Existing liabilities and the unreserved pool remain bank-backed. Reserves integer `principal/20` from the prefunded pool or refuses. |
| `Collect(cur realm, id string) int64` | Recorded exchange depositor only, once, strictly **after** release. Sends the **whole principal plus reserved reward** to that depositor and returns the reward. No partial source collection or early redemption. |
| `Render("state") string` | Public JSON: `schemaVersion`, source identity, actual bank balance, pool, liability and per-deposit depositor/principal/release/reward/collection state. Monetary values and timestamps are decimal strings. |

The reward is a prefunded demonstration fixture, not earned market yield. Exchange collection independently requires the returned reward to equal integer `principal/20` and the observed native bank delta to equal principal plus reward. A source with variable yield, fees deducted from redemption, another asset, partial collection or different caller rules is **not compatible without a reviewed code port and new evidence**.

## Reward liveness is not beneficiary collection authority

`ClaimPrincipal` requires unpaid principal rights in every requested source ID before collecting anything. Collection credits the immutable original beneficiary's reward and retains other holders' principal as source-tagged reserves. `ClaimReward` only pays an already funded, nonzero exchange credit; it does not collect the source.

After selling all her early principal rights, Alice cannot use `ClaimPrincipal` to initiate collection, even after maturity. Her source reward may be prefunded while her exchange credit is still unavailable. The native test checks both `no unpaid principal` and `no funded reward credit`, unchanged public snapshots and observed bank balances **before** Mara collects. After Mara's 65,000,000-ugnot principal payout, Alice receives her 2,000,000-ugnot reward once; Bob's 5,000,000-ugnot residual remains separately withdrawable. If no principal holder initiates collection, the zero-principal beneficiary remains dependent on that action. There is no added keeper or beneficiary-triggered collection route.

## Reproduce locally

Use the installed toolchain pinned by [toolchain.mjs](../../scripts/toolchain.mjs), revision `296f29ac3a70e2110bdc84c0975aa43625b31132`, and the repository's Node version. From the repository root:

```sh
npm run toolchain:install
npm run test:chain
# Or run only the namespace-port verification and its mutation controls:
npm run test:port
# Retain a standalone port's full native output:
node scripts/verify-source-port.mjs --namespace gno.land/r/standby_port_review
```

`npm test` selects the Node suites and requires only Node plus installed npm dependencies. Native port tests live in `tests/native/source-port.test.ts` and run explicitly through `test:port` (11 tests, including seven mutation controls); `test:chain` runs both original Gno suites and then this port suite. Missing native prerequisites fail visibly instead of skipping tests.

Defaults: `--root` is the current directory; `--toolchain` is `<root>/.toolchains` containing `bin/gno` and `gno-onyx`; `--scratch` is `TMPDIR` or the platform temporary directory. All accept explicit paths; no host location is embedded. Each CLI invocation retains a fresh `standby-source-port-*` directory with both packages, workspace, native output and `result.json`. A nonzero exit or `FAIL` is not compatibility evidence. Only the known original template module pair is accepted as input.

The executed native command is `gno test -C chain -v ./standby_source ./standby`, with that toolchain's checkout as `GNOROOT` and a fresh `GNOHOME`. These local VM tests do not deploy, sign, access keys, establish issuer willingness, prove public network availability or prove signed whole-transaction rollback. In particular, `revive` refusal checks and selected unchanged state/bank observations are **not rollback proof**.
