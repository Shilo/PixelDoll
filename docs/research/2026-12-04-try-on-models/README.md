# Try on looks with Pro and Pro Flash

December 4, 2026. Before this change, **New looks** (Try on) in Studio offered Pro and Pro Flash for one look only, and only Inpaint V3 for several. A one-look Try on is the same as **New item**, so the question was whether either Pro model can draw several looks in one paid request. About $1.20 of production PixelLab calls says yes, within limits.

[live.mjs](live.mjs) produced every row below. It uses the 64 px S2 adventurer (east) and the 80 px rider (east), packs chroma-keyed mannequins the same way the app does, extracts each cell with the app's color key, and runs the app's item checks (alignment, key kept and outside, stray pixels, grip). A ledger stops any case from being sent twice. Outputs went to `%TEMP%/pixeldoll-try-on-models-2026-12-04` and are not committed.

## Results

| Case                            | Endpoint                   | Cells and canvas                | Pass | Warn | Fail | Notes                                                                                            |
| ------------------------------- | -------------------------- | ------------------------------- | ---: | ---: | ---: | ------------------------------------------------------------------------------------------------ |
| Inpaint V3, named hats          | `/inpaint-v3`              | 2×2 at 64 px                    |    4 |    0 |    0 | Control                                                                                          |
| Inpaint V3, named hats          | `/inpaint-v3`              | 3×3 at 80 px (240 px)           |    9 |    0 |    0 | Owner's rig size                                                                                 |
| Inpaint V3, generic hats        | `/inpaint-v3`              | 3×3 at 64 px                    |    9 |    0 |    0 | App's generic design lines                                                                       |
| Inpaint V3, swords              | `/inpaint-v3`              | 2×1 at 64 px                    |    0 |    2 |    0 | Warning only: the harness body has no grip rig                                                   |
| Pro Flash edit, named hats      | `/edit-image-pro-flash`    | 2×2 at 64 px, two seeds         |    8 |    0 |    0 |                                                                                                  |
| Pro Flash edit, generic hats    | `/edit-image-pro-flash`    | 3×3 at 64 px (192 px)           |    9 |    0 |    0 | Largest passing sheet                                                                            |
| Pro Flash edit, named hats      | `/edit-image-pro-flash`    | 2×2 at 80 px (160 px)           |    2 |    0 |    2 | Hats look right; two cells changed about 3% of the mannequin (a review flag, not a dropped look) |
| Pro Flash edit, named hats      | `/edit-image-pro-flash`    | 3×3 at 80 px (240 px)           |    5 |    0 |    4 | 1 px drift and key outside the item                                                              |
| Pro Flash edit, named hats      | `/edit-image-pro-flash`    | 4×4 at 64 px (256 px)           |   11 |    0 |    5 | 1 px drift, repainted body pixels, two cells drew hair instead of a hat                          |
| Pro Flash edit, swords          | `/edit-image-pro-flash`    | 2×1 and 2×2 at 64 px            |    0 |    6 |    0 | Grip unchecked (no rig); body pixels changed outside the item, which extraction removes          |
| Pro Flash inpaint               | `/inpaint-image-pro-flash` | 2×2 hats, 2×1 swords, 3×3 at 80 |    4 |    2 |    9 | Every 80 px cell failed; one-off comparison, removed from the harness                            |
| Pro edit, named hats            | `/edit-animation-v2`       | 4 frames at 64 px               |    4 |    0 |    0 | Per-frame lines; "separate design options, not an animation"                                     |
| Pro edit, named hats            | `/edit-animation-v2`       | 9 frames at 80 px               |    9 |    0 |    0 | Frame cap at 80 px                                                                               |
| Pro edit, generic hats          | `/edit-animation-v2`       | 6 frames at 64 px               |    6 |    0 |    0 | Designs were similar to each other                                                               |
| Pro edit, swords (two wordings) | `/edit-animation-v2`       | 2 and 4 frames at 64 px         |    0 |   10 |    0 | Grip unchecked (no rig)                                                                          |

Pass, warn and fail come from the app's item checks. A warning here is the missing grip rig on the harness body, not a drawing fault.

## Decisions

- **Every model makes several looks; one look is New item's job.** Every route makes 3 or more looks for the same or a lower price per look than a single one. Looks saved before this change, including single Pro and Pro Flash looks, still open and back up.
- **Pro Flash** packs looks on one native sheet of at most 192 px, the largest that passed (240 and 256 px drifted). The quote prices the sheet by its longest side, as the [December 1 live quotes](../2026-12-01-low-direction-items/README.md) did for 128×64 and 160×80 canvases. It has no mask, so it uses `/edit-image-pro-flash` with text only, and it stays limited to characters drawn in one direction, to worn and rigid gear (as in New item) and to requests without a picture. At 80 px, the owner's rig size, a 160 px sheet still flagged 2 of 4 looks for review, so Pro Flash is a cheaper alternative there, not an equal one.
- **Pro** sends one `/edit-animation-v2` request with a mannequin frame per look (after the reference frame, if any) and one numbered line per frame. The earlier multi-frame route was dropped in November because repeated frames had no per-frame instructions. The new wording fixes that, but looks can still resemble each other, and the picker says so.
- **Both stop at 9 looks**, the most any live case covered, even where the canvas or the 16-frame cap allows more.
- **Choose for me stays on Inpaint V3**, or Pro where no Inpaint V3 count fits the frame or the plan (Tier 1 above 128 px). It passed every tested look at both sizes. Pro Flash would save only a few generations at 64 px.
- **No generate-image route.** Try on never had one, and `generate-image-v2` and `create-image-pro-flash` draw without the body, so their output cannot be fitted.

## Long requests

December 17, 2026. A live browser run used PixelDoll's request builders and queue. The first south-facing
S2 walk frame was resized to 48 px and imported as Standing on a 64 px canvas. The back slot used a long
category hint and a 590-character description of a green and purple travel cloak. Pro and Inpaint used
a simple two-tone cloak reference with a gold clasp. Every request used seed 742197 and the shorter wording.

| Route | Description length | Result | Reported usage |
| --- | ---: | --- | ---: |
| Pro | 1,871 | Reference plus 8 looks | 10 gens |
| Pro Flash | 1,913 | 9 looks on one 192 px sheet | $0.033825 |
| Inpaint V3 | 1,919 | Reference plus 3 looks on one 128 px sheet | $0.080239 |

All 20 looks produced distinct nonempty equipment layers within their batches and passed the app's checks.
Some Pro looks showed very little fabric beside the body. Inspect the silhouettes before keeping them.
This checks one front-facing cape at one size. It does not establish grip quality or repeatability.

The same session imported one live Gallery image through the character ZIP reader. A separate 64 px V3
mountain goat request with `template_id: lion` and seed 578231 returned eight distinct views for $0.022655.
These are the units on the individual receipts. No registration, joint checks or animation were purchased.

## Not tested

- Held items on a Pro Flash sheet or in a multi-frame Pro edit with a real grip rig. Pro Flash is not offered for held gear until this passes; Pro is, and the app's grip check flags a bad grip on real characters for review.
- Pro Flash sheets of cells other than 64 and 80 px, and Pro edits above 9 frames.
- Other reference designs, body sizes and combinations of long prompts and category hints.
