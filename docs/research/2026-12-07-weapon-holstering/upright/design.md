# Upright stowed look: final design

Date: 2026-12-08. Branch `feat/stow-upright-look`. Evidence: [phase1.md](phase1.md), [phase2.md](phase2.md),
[live-studio/README.md](live-studio/README.md). Code: `app/src/lib/items/stow-generate.ts` (request, result, checks) and
`app/src/lib/items/stow-bake.ts` (pure bake, shared with the research scripts).

## The problem it solves

The old route drew the stowed item on the body and keyed the body out, so the layer had body-shaped holes. Joint follow
moves the Standing look along the back joint in every other move, and the holes showed there. The new route never puts
a body in the canvas, so the stored art is the whole item.

## One call, one master

- **Request.** One Pro Flash text edit (`edit-image-pro-flash`, `method: text`, `no_background`) per draw. The canvas
  has two panels: the held item's Standing art (south when it has art) on the left, an empty panel on the right.
  The prompt (`masterPrompt`) asks for the same item alone, whole (with the grip the hand hid), standing straight up,
  same length, colors, outline and shading. It names the top end per kind: hilt up for a sword or dagger; head up,
  handle down for an axe, hammer, mace, spear or staff; a bow on one tip; a shield upright, face out.
- **Canvas.** Both panels are square while they fit (`2 × side ≤ 256`); a long item keeps a square right panel and a
  left panel just wide enough for its art. An item too long for 256 px, or held art too wide to leave the right panel
  its full side (a bow or spear held across), is shown scaled down and its master scaled back.
- **Price.** `proFlashImageGens` of the canvas's longest side: 5 gens up to 96 px, 6 up to 208, 9 above. It does not
  depend on the number of directions or moves. The estimate is shown on the button.
- **Extraction.** A result of another size than the canvas sent is scaled to it (never discarded). Parts PixelLab left
  unchanged from the input (the reference panel) are dropped, and so are parts mostly inside the reference art's box (a
  re-shaded reference panel). The largest part and parts within 4 px of it are kept; alpha is made binary.
- **Speck or part beside the reference.** What was drawn there is the master only with at least 0.6 of the held art's
  length and 0.5 of its opaque area (every stored whole item: at least 0.98 of both). Anything less would be enlarged into
  a block by the size correction, so it counts as nothing.
- **Nothing beside the reference.** PixelLab sometimes draws the item over the reference panel and leaves the right one
  empty (two of the four live looks on 2026-12-16, the longsword and the bow, and phase 1's greatsword). An item there is
  the master when it is upright, at least 0.9 of the held length, has no empty row (cut where the hand hid it), and either
  fills a gap the held art has or has another silhouette. A repainted or partly erased reference fails one of these.
  Failing that, a shield uses its held art: it is held whole and upright, facing the viewer, which is the view asked for
  (the live shield came back with nothing new at all). Any other item has no usable result, and the saved look stays.
- **Way up.** PixelLab sometimes ignores the top end too (the first live sword came back hilt down). `hiltUp` turns the
  master half way round only for a clear crossguard: one thin band at least 1.7 times the usual row, 0.64 to 0.9 of the way
  down, with a grip under it narrower than the blade. A wrong turn is worse than a missed one, and a wide end decides
  nothing: a head-down axe and a hilt-up cleaver have the same silhouette. Turning on any wide end wrongly turned 11 of
  42 synthetic shapes drawn the right way up (broad tips, butt caps, long dagger grips); this rule turned none, and
  catches 7 of the 8 stored upright swords when they are turned upside down.
- **Reload.** The request hash, canvas layout and held art versions are stored before the request is queued
  (`store/stow-runs.ts`). After a reload the look is built from the job ledger and saved; nothing is sent again.
- **Palette.** The master is snapped to the held item's colors, so its material ramps recolor it exactly.
- **Size.** A master outside 0.8 to 1.25 of the held length is resized (nearest neighbor) to 1.05 of it and flagged
  `length` in every facing.

## Bake per facing (free)

Every drawn facing gets one Standing cell from the same master, so the item has one size and angle all around.

| Facing                        | View                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| North, north-east, north-west | The master as drawn                                                    |
| South, south-east, south-west | The master flipped (its far side; the body hides most of it)           |
| East, west                    | Edge-on: each row keeps its outer pixels, `max(3, 0.12 × length)` wide |

Mirrored facings flip their source, as the character's do.

Placement (`STOW_BAKE` in stow-bake.ts):

- **Back joint**: 0.35 of the way from NECK to the hip midpoint (follow.ts `BACK_SHARE`).
- **Thin items that fit** (daggers, short swords, axes): the top end sits 1 px outside the hand-side shoulder and
  `min(0.3 × length, 0.15 × body height)` above it, as long as the bottom end stays above 0.85 of the body's height
  (below the knees) in every facing.
- **Wide items** (mean row span at least 0.25 × height: round, kite and tower shields; every measured sword, axe and
  bow master is 0.09 to 0.19): centered on the back joint, a little toward the back in diagonals (0.08 of its width). In
  profile the edge is 0.16 of its length, with round corners, and sits just outside the back, so a sword or bow stowed too does not cover it
  (2026-12-16 review; looks drawn before that need a Redraw).
- **Leaning items**: a thin item that would hang past that row, or is longer than 0.8 × body height (staffs,
  greatswords, long bows), leans with RotSprite toward the hand-side shoulder, centered on the back joint: at least 30
  degrees (the hilt beside the head, the tip toward the far hip, `phase2/1-sword-A-cape.png`), and as far as a long
  item needs to fit 0.8 × body height (at most 50 degrees). Leaning from the shoulder instead was tried and pushed the
  blade out past the body.
- **Joint-less rigs**: the body outline places the item (shoulders at 0.33 and the back at 0.43 of the body height
  below its top); the look is marked approximate, as before.

## Depth

The stowed layer is drawn under the body from the front and the sides and over it from behind (thin items: z 6 under,
95 over). A wide master is saved with `ItemStow.outer`: its stowed variant gets the role `stow_back_outer`, one step outside the
others (z 5 under, 96 over), so a shield covers a sword from behind and sits behind it from the front.

## Frame

The stowed layer keeps the held layer's even pad, so it never enlarges the character's frame for an item that fits.
The pad is at least the baked view's overhang past the rig cell plus 4 px (4 px when it fits, so joint follow has room
on an unpadded held item), capped at a 256 px canvas; pixels cut off there are flagged `frame`.

A slot has one depth, so a thin item in a slot that also holds a shield's look, worn or not, uses the shield's. It shows in
one case: a shield look in each hand slot, with a sword worn in the main hand and a shield in the off hand, draws the
sword over the shield from behind. Shields go in the off hand by default, so it is left as it is; a layer role of its own for
wide looks would fix it, at the cost of one more stow node in every export and its native parity checks.

## Why the master is not saved

Storing it would let a later placement change re-bake saved looks for free. Evaluated on 2026-12-16 and left out: a wide
or straight-hanging item's north cell already is the master pixel for pixel, so only leaning items would gain; it needs
a way to tell edited facings from baked ones, a button, an MCP path and one more image in every backup; and all that
saves one drawing of 5 to 9 gens per item, only if placement changes again. If it does, re-bake from the north cell
first.

## Checks (flag only, never block)

- `detached`: parts separated from the main part by a gap of more than 2 px.
- `length`: outside 0.8 to 1.25 of the held length (not in profile, where the item is edge-on). A master drawn
  off-size is resized and flagged in every facing, profile included, since the resize roughens its pixels.
- `palette`: mean snap error above 20.
- `frame`: pixels cut off at the layer frame.

The old `side` and `small` checks are gone: placement is computed, so the shoulder is right by construction, and the
master is the item at its held size.

## What is gone

- The on-body chroma canvas, `splitStow`, the packed per-facing calls, the frame-height and width limits.
- "Draw missing views": one call draws every facing, so Redraw replaces the whole look. A redraw keeps earlier
  receipts, marked `replaced`, for the recorded cost.
- `generate-8-rotations-v3`: thin items gained nothing from it and the free edge view covers profile (phase2.md).
