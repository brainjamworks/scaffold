# Core browser component matrix

Run from `packages/core` after the workspace build. Use the Playwright versions installed by the workspace lockfile.

```sh
vp exec playwright install chromium firefox webkit
vp exec tsc --noEmit -p browser-matrix/tsconfig.json
SCAFFOLD_REQUIRE_BROWSER_MATRIX=1 vp test run --config browser-matrix/vite.config.ts --retry=0
```

CI runs the matrix once on the second Core browser shard. The complete run requires all four fixtures on every engine, with at least 15 passing cases per engine and no skips. For focused local runs, omit the environment variable and pass the fixture name. The ordinary Chromium projects keep their existing discovery. The [matrix configuration](./vite.config.ts) launches three headless browser engines with touch enabled and a preference for reduced motion. Each test mounts components locally. Keep assets local and wait for the relevant fonts to load before measuring text.

| Fixture                               | Observable contract                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Navigation](./navigation.matrix.tsx) | Keyboard focus, disabled controls, pointer activation and copying a Flashcards block between editors. The test captures the native copy payload and relays it through a synthetic paste event. The destination receives a fresh block identity.                                                      |
| [Overlays](./overlay.matrix.tsx)      | Light and dark dialogs, sheet, menu and popover at 320 × 540 CSS pixels with 32 px root text. Check roles, names, descriptions, focus, dismissal, viewport bounds and hit targets.                                                                                                                   |
| [Appearance](./appearance.matrix.tsx) | Compare computed App and Course colours, control sizes, local typefaces and motion against explicit expectations at 900 × 480 CSS pixels. Include the scaled editorial Course theme. Check hidden controls and reduced motion on the viewport, elements and pseudo-elements against unlayered rules. |
| [Touch](./touch.matrix.tsx)           | At 320 × 480 CSS pixels, Playwright taps the named Switch twice. Require two touch pointer events, one change per tap, and matching accessible checked states. A single tap on Move up must reorder the second Sequencing item and report its new position.                                          |

## Reviewing a visible change

For a changed visual expectation, record the previous and proposed values, the fixture, the browser engine and the reason for the change. Compare the affected light and dark views at the same dimensions with the same font assets. Have an independent reviewer inspect the difference and record their decision before accepting the new expectation. Keep the existing comparison while investigating an unexplained difference.

These checks compare selected rendered properties and interactions. They cannot establish pixel parity everywhere, physical device behaviour, operating-system clipboard integration, browser zoom or screen-reader speech. Record manual assistive-technology results separately with the device, browser, assistive technology and interaction tested.
