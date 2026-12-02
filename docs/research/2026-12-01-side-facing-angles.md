# Side-scroller facing angles

New character offers Side profile, Slight turn, and Three-quarter for one or two horizontal facings with the Side camera. A profile is the default. The Size guide shows the selected side and angle with the same pixel grid, head and floor rows, and body and frame measurements. With a mirrored pair the guide uses the drawn side. This lets the user compare the silhouette before paying.

## Artwork and cost

| Choice | Standing artwork | Additional generation cost |
| --- | --- | ---: |
| Side profile | East and west from the eight-view draw | 0 |
| Slight turn, approximately 22.5° | An intermediate sprite from a four-frame PixMiniMax clip from east to southeast or west to southwest | 1 per independently drawn facing at the tested canvas sizes |
| Three-quarter | Southeast and southwest from the same eight-view draw | 0 |

The movement and export keys remain east and west. Three-quarter uses the corresponding diagonal when a model requests a named art direction. Slight turn starts standalone motion from the frozen intermediate art. The original compass views are separately retained for editable export and PixelLab registration. An existing slight-turn mirror requires its own generated art before it can be made independent.

The PixMiniMax prompt describes a continuous, 45-degree arc around a standing figurine with fixed pose, palette, elevation, scale, and feet. The adjacent sprites serve as first and last frames. Four requested frames yield five including the input echo. PixelDoll tries the middle frame first. It checks a neighboring interior frame if the middle fails the silhouette, placement, or near-duplicate checks. PixelLab supplies no measured yaw, so the value is approximate. The prompt follows H3's first-to-last guidance within PixelLab's single motion-description field. [MiniMax H3 prompt guide](https://github.com/MiniMax-AI/MiniMax-H3/blob/main/.agents/skills/h3-prompt-writing/references/base-en.txt), [PixelLab API docs](https://api.pixellab.ai/v2/docs)

## Live observations

- A 96 px exploratory sample produced a full, plausible 16-frame PixMiniMax turntable anchored to the same south sprite at both ends. It cost two generations. The shorter, distinct-anchor clips cost one generation each and gave directly comparable profile and three-quarter endpoints. The local V3 turntable spike supplied the same-pose figurine wording and the distinct-anchor comparison.
- Ten production clips covered 48, 64, 80, 96, 112, and 128 px input canvases. The matrix included a mirrored pair, independent east and west, and a west-only character. The app recovered one 80 px west turn from a different frame in the already-paid clip at zero extra cost. Three-quarter used one draw per tested character at 64, 96, and 128 px.
- Three-quarter passed an east attack with a fitted leather cap and a managed walk with independently drawn east and west. Slight turn passed a mirrored idle and independently drawn attacks. The first held-club attack sample at 96 px had three frames with chroma retention failures and an east grip-side failure. The existing equipment review flagged the output.
- A two-facing slight-turn walk used the saved angled artwork for both sides even when the caller requested managed motion. The west walk reported 105 disconnected pixels for review. The original compass artwork survived joint fitting and an editable export/import round trip.
- The initial programmatic move probe used capitalized display names as clip IDs. The render jobs completed, then the rig rejected those IDs. The validation runs use lowercase IDs and all spend from the first probe counts toward the budget.

The live ledger reported 141.55 generations of the approved 500. All jobs had settled and reported their usage.

## Browser qualification

V3 passed all 15 combinations of the three angles and five horizontal direction selections: east only, west only, both independently drawn, west mirrored from east, and east mirrored from west. The requested body canvases were 48–96 px. Three-quarter saved the exact diagonal art under the logical east or west key. Both mirror polarities composed as exact horizontal flips. Slight turns retained the original profile separately and sent one PixMiniMax request per independent side.

Standard and Pro Flash also produced usable Slight turns at a requested 64 px body size. Standard returned a 96 px input canvas for its turn. Pro produced a Three-quarter pair with east mirrored from west. Advanced continues to select the base model and its usual size and reference rules. The Slight turn is the separate call that needs PixelLab Tier 1. [PixelLab endpoint catalog](https://www.pixellab.ai/pixellab-api#animate-with-text-pixminimax)

I compared the saved sprites with their input views in the browser and replayed the eight returned turn clips against the stricter frame selection. All eight retained a usable middle frame. Those samples illustrate that profile and angle vary with the character design. No endpoint supplies a measured yaw. Nintendo’s original Super Mario Bros. art is a traditional profile reference, and Celeste’s player renderer flips the same sprite horizontally. Neither establishes a 22.5° genre convention. [Nintendo manual](https://www.nintendo.co.jp/clv/manuals/en/pdf/CLV-P-NAAAE.pdf) · [Celeste renderer](https://github.com/NoelFB/Celeste/blob/master/Source/Player/Player.cs)

The 18-case browser matrix cost 58 generations. Two additional creator runs cost three and four generations. The 96 px west-source pair exported and reopened with identical active pixels, the same mirrored east view, and its original west profile. An older development tab resumed the first follow-up mid-run and saved profile artwork. The final code recovered the angled pair from the existing receipts at zero cost and marks angled drafts so older tabs cannot resume them automatically.

The browser qualification cost 65 generations. Including the earlier animation and equipment tests, live usage totaled 206.55 of the approved 500 generations.

The selector fit at 375 px in light and dark themes. Live Side-scroller playback selected west on Left and east on Right for the 96 px mirrored pair. Phaser 3.90 native Canvas and WebGL export checks passed.

## AI Model follow-up

V3, Pro, Pro Flash, and Standard each used their own base drawing endpoint. We tested both angles with one facing at 64 px and with independently drawn east and west facings at 96 px. Three-quarter passed all eight cases and reused the diagonal artwork. Both mirror directions produced exact pixel flips for all four models and both angles in 16 cached checks.

Slight turn passed seven of eight cases on the first attempt. The 96 px Pro Flash pair returned visible streaks in the west clip, which PixelDoll rejected. Retrying west alone succeeded for one generation and reused the paid east result. A fresh Pro Flash pair passed on the first attempt. Slight turn remains approximate, and individual views can need a retry. These results support keeping the current prompt and recovery flow. This follow-up used 67 generations.
