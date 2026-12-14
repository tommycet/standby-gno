# Frontend design and measured checks

## Research and direction

The December 11 redesign inspected current rendered HTML and desktop/mobile screenshots from Morpho and Spark. It borrows editorial hierarchy, restrained light grounds, hairline rules, clear next actions and explanatory finance graphics. References are https://morpho.org/ and https://spark.finance/. Aave HTML was also inspected; its hero was blank in the captured viewport and was not treated as a rendered design reference. Euler returned a security-check page and was excluded. These observations do not claim any project's launch date, financial results or endorsement.

STANDBY uses its own light off-white/mint palette, forest text, a single teal action, system-font stack, original brand mark and release-rights rails. The diagram distinguishes principal rights from immediate cash. Displayed amounts wait for accepted archive bytes. Third-party logos, fonts, artwork, statistics and source code were not copied.

## Interaction and motion

The first action selects recorded evidence. It does not sign, pay or query a live financial API. Recorded/common-control/prefunded/gross-cost qualifications remain beside it. Receipt details and raw evidence use native disclosures. Keyboard skip navigation focuses the main landmark; checkpoint selection focuses the new heading. Header links have 44px targets.

A short transform/opacity transition explains a manually selected checkpoint. Reduced motion disables it. There are no animated financial figures, autoplay progress, hidden-at-rest required content, new videos or GIFs. Motion's documentation informed the approach, but native CSS was sufficient; no Motion dependency was added:

- https://motion.dev/docs/react-accessibility
- https://motion.dev/docs/react-use-reduced-motion
- https://motion.dev/docs/react-animation

## Measured production checks

December 12 priced-bargain revision, initial recorded-action bottom positions in Chromium: 706.39px at 320x800, 712.05px at 390x844, 890.80px at 768x1024, 775.36px at 1440x1000. The complete priced bargain and action fit each initial viewport. Amounts and the 57-minute archived fixture interval derive from the validated evidence, not a proposed production term. All five recorded checkpoints were checked at those four widths without horizontal overflow. The automated axe WCAG A/AA selection reported no violations in those 20 rendered combinations. Its remaining incomplete contrast items were decorative arrow glyphs; this is not a complete accessibility certification or a substitute for human assistive-technology testing.

The overview images linked from the README are current production viewport captures. They can be reproduced from the production build using `tests/browser/judge-layout.spec.ts`; its screenshots are emitted into the Playwright test output directory. The complete browser suite also checks evidence rejection/retry, keyboard, reduced motion and absence of production signing calls. The current engineering record is [verification](../build/VERIFICATION.md). Screenshots do not independently prove custody, transfer execution, market usefulness or third-party adoption.


The priced-bargain revision adds gross/native-cost/net-wallet-change rows beside payouts and an archive-derived accepted/refused fee comparison. It preserves the principal-holder collection dependency, common-control signer boundary and failed-evidence gating. `tests/browser/judge-economics.spec.ts` exercises those surfaces. Screenshots and DOM bounds are rendered checks, not proof of independent consent or viable economics.
The recorded walkthrough and live exchange/rewards clients include a visible active Gno.land attribution link in the footer. Live authorization controls expose revocation for each participant's own unspent demo grant. All named accounts remain under the same server's control. In the recorded fee checkpoint, accepted application fee, attached payment and native transaction cost are separately labeled with archive-derived mGNOT and raw ugnot values.
