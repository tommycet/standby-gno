# Mainnet deployment procedure

## Current state · December 17, 2026

No mainnet transaction has been signed or broadcast. A read-only check on December 17, 2026 confirmed the RPC network as `gnoland-1` at height 2,339,887 with `catching_up: false`. The `bank/balances/<testnet-deployer>` query returned an empty value, so funding is not verified.

The host has a global `gnokey v1.8.1` binary built from the revision pinned for the Onyx testnet workflow. This checkout has no `.toolchains` directory, and `scripts/native.mjs` resolves only `.toolchains/bin/gnokey`; compatibility with the current mainnet release is unverified. The checkout also has no `.local/standby-onyx` wallet files, so availability of the same testnet private key is unconfirmed. There is no reviewed mainnet deployment command or exact mainnet cost simulation.

The Onyx deployment guard is intentional. `scripts/native.mjs` accepts only `local` and `onyx`; `scripts/onyx.mjs` rejects other networks. Do not change those guards or reuse their fee settings to reach mainnet.

## Package inputs

The canonical package paths are `gno.land/r/standby_source` and `gno.land/r/standby`. Current deployable payloads total 15,294 bytes, excluding tests: 3,751 bytes for `standby_source` and 11,543 bytes for `standby`.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `chain/standby_source/gnomod.toml` | 49 | `ce5047fed1eb95ac8eeb384840b5737ee5fdfbcfb5d9454dfea7c6e9d43e14a1` |
| `chain/standby_source/source.gno` | 3,702 | `b5505c82e604305775390c20ae59fba0e249b3b6b1c54186ea6cb14c51b4ff65` |
| `chain/standby/gnomod.toml` | 42 | `7f1b3fd1f0a755dcd238747468ca22033b216bc969f57614f98125b4b112671d` |
| `chain/standby/standby.gno` | 11,501 | `a1a665c61960885d55af38d3f216d901e71a0dbb61e79110e5db729ac892f475` |

These hashes identify the current source files, not a mainnet-ready staged package. The namespace and module paths must be finalized before generating the exact deployment manifest and hashes. Any source change requires recomputing this table and rerunning the applicable checks.

## Required one-time deployment sequence

1. Confirm that the wallet holding the deployer key has enough `gnoland-1` GNOT for both package storage deposits, transaction fees, and follow-up state checks. Keep the private key outside Git and the public build artifacts.
2. Install and pin the Gno toolchain for the target mainnet release. Record its version and verify the mainnet RPC reports the expected chain ID before preparing transactions.
3. Stage the exact package directories at the two canonical paths. Record all input and staged-file hashes; preserve a signed, backed-up copy of the final manifest.
4. Run the official `gnokey maketx addpkg ... -simulate only` simulation for each exact package. Record gas wanted, gas used, gas fee, storage deposit, and total required balance. Proceed only when simulation succeeds and the verified wallet balance covers the full total with a follow-up margin. See the [gnokey reference](https://docs.gno.land/resources/gnokey/) for the current command flags and storage-cost output.
5. Submit `standby_source` once. Save its transaction hash and wait for a committed result; verify its public realm state and package path before continuing.
6. Submit `standby` once. Save its transaction hash and verify the exchange state, source reference, and package path against the staged manifest.
7. Check both realm pages and chain progress from independent read-only requests. Add the verified mainnet links and paths to the top of the BUIDL entry, attach the product README and final demo, and save the submission receipt.

Never replay a transaction with an unknown result until its hash and chain state have been checked. The deployment paths are permanent. The Onyx script parameters (`1,000,000 ugnot` fee, `200,000,000` gas wanted, and `25,000,000 ugnot` max deposit) are testnet settings; they are not a mainnet quote.

## Release decision

The repository is not ready to broadcast. The immediate blockers are a verified funded deployer key, a pinned toolchain matched to the mainnet release, a reviewed mainnet command path, and successful per-package cost simulations. Once those are complete, the sequence above supports the requested single deployment.
