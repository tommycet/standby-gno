# Release credits and license gate

STANDBY's application source and documentation use the owner-approved MIT [LICENSE](../../LICENSE). Clean-source publication was approved on December 12, 2026, as recorded in [the publication record](PUBLICATION.md); remote publication/access is not yet verified. This application license does not relicense upstream Gno or other dependencies. Third-party notices below apply to their named works and retain their separate terms and obligations.

## Browser and tool dependencies

Exact versions, tarball integrity and package provenance are in [package-lock.json](../../package-lock.json), not floating latest tags. The installed release uses React and React DOM 19.3.1, Tailwind CSS 4.3.5, Vite 8.4.1 and TypeScript 7.0.2. Playwright 1.65.2 is test tooling, not a runtime browser dependency. The release source contains no vendored npm installation; `npm ci` obtains the locked packages and their own notices.

The bundled React/React DOM and generated Tailwind style notices are retained in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt). These are copied from the installed locked packages, not an inferred license choice. Official sources: [React](https://github.com/facebook/react), [Tailwind](https://github.com/tailwindlabs/tailwindcss), [Vite](https://github.com/vitejs/vite), [TypeScript](https://github.com/microsoft/TypeScript), [Playwright](https://github.com/microsoft/playwright). Package-specific/transitive notices remain available in the installed packages; no claim that all dependencies share one license is made.

The browser names local system font fallbacks; no IBM Plex font files are distributed. The film caption renderer uses DejaVu Sans. Its upstream Bitstream/DejaVu notice is included in the same third-party notice file; no font binary is bundled.

## Gno runtime

**Built on [Gno.land](https://gno.land/).** The exact compatibility pin is [296f29ac3a70e2110bdc84c0975aa43625b31132](https://github.com/gnolang/gno/tree/296f29ac3a70e2110bdc84c0975aa43625b31132), as selected by [the install script](../../scripts/toolchain.mjs). The saved [Onyx status response](../../research/build/runtime/onyx-status.json) is dated evidence, not a claim about today's live node. Runtime binaries, toolchain checkout, module cache and key homes are not part of this source export.

The pinned upstream [license](https://github.com/gnolang/gno/blob/296f29ac3a70e2110bdc84c0975aa43625b31132/LICENSE.md) has GNO-specific terms and a strong-attribution section. [The verbatim copyright/attribution excerpt](GNO-LICENSE-NOTICE.txt) preserves that text, including its upstream version wording. It is not an MIT dependency. The owner must confirm applicable terms, attribution and any downstream source/notice obligations before publication or hosting; this note is not a legal clearance. Installing a separate runtime does not select the application license.

## Engineering workflow attribution

The build used [Matt Pocock's skills](https://github.com/mattpocock/skills) as development guidance, pinned in the historical source record at [b2fb44151ea2afdfc7a15b5928eff495285e2dc4](https://github.com/mattpocock/skills/commit/b2fb44151ea2afdfc7a15b5928eff495285e2dc4). The selected [source provenance](../../research/build/skills/mattpocock/PROVENANCE.json) and [upstream MIT notice](../../research/build/skills/mattpocock/LICENSE) are retained. Installed Superpowers and local workflow tooling were also used during development. Their installation directories, host settings, private plans and run databases are deliberately not distributed. Tool use does not imply endorsement, independent review certification or a security audit.

## Evidence and media scope

The source retains decimal integer raw evidence, signed public transactions, exact result indices, public deployment source hashes and the edited film's source-window manifest. Wallet addresses, transaction signatures and block hashes in that archive are public chain evidence, not private signing material. The film is an edited recovered run, not a fresh uninterrupted execution; original capture media and checkpoints are retained where selected by the export allowlist. No payment is repeated by exporting or checking the release.

## Frontend reference research

Current HTML and rendered desktop/mobile screenshots from [Morpho](https://morpho.org/) and [Spark](https://spark.finance/) informed hierarchy, spacing and clear finance explanations. Aave HTML was inspected, but its captured hero did not render, so no visual conclusions depend on that empty area. Euler returned a security-check page and was excluded. No third-party logos, proprietary fonts, statistics, artwork or source code were copied. STANDBY's release rails and brand mark are original local markup. [Design notes](DESIGN.md).

[Motion accessibility](https://motion.dev/docs/react-accessibility), [reduced motion](https://motion.dev/docs/react-use-reduced-motion) and [animation](https://motion.dev/docs/react-animation) guided a short manually triggered transform/opacity transition. The implementation uses CSS, not the Motion library, and honors the operating system's reduced-motion setting.
The source defines a “Built on Gno.land” anchor linking to https://gno.land. This records the implemented credit, not verification of the licensor-designated Attribution Notice under the [pinned Gno license](https://github.com/gnolang/gno/blob/296f29ac3a70e2110bdc84c0975aa43625b31132/LICENSE.md). The [public Gno license page](https://gno.land/license) names gno.land in its Version 4 attribution clause; the exact URL/text designation applicable to the pinned Gno revision remains unverified after a bounded primary-source check. License applicability, rendered prominence, promotional and downstream coverage, and source/notice obligations remain open for owner review.
