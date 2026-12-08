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
  left panel just wide enough for its art. An item too long for 256 px is shown scaled down and its master scaled back.
- **Price.** `proFlashImageGens` of the canvas's longest side: 5 gens up to 96 px, 6 up to 208, 9 above. It does not
  depend on the number of directions or moves. The estimate is shown on the button.
- **Extraction.** Parts PixelLab left unchanged from the input (the reference panel) are dropped; the largest part
  and parts within 4 px of it are kept; alpha is made binary.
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
- **Thin, short items** (swords, axes, daggers): the top end sits 1 px outside the hand-side shoulder and
  `min(0.3 × length, 0.15 × body height)` above it.
- **Wide items** (width at least 0.6 × height: shields): centered on the back joint, edge-on in profile.
- **Long items** (longer than 0.8 × body height: staffs, greatswords, long bows): leaned with RotSprite toward the
  hand-side shoulder until they fit (at most 50 degrees), centered on the back joint.
- **Joint-less rigs**: the body outline places the item (shoulders at 0.33 and the back at 0.43 of the body height
  below its top); the look is marked approximate, as before.

## Depth

The stowed layer is drawn under the body from the front and the sides and over it from behind (thin items: z 6 under,
95 over). A wide master is saved with `ItemStow.outer`, and its slot draws one step outside the others (z 5 under,
96 over), so a shield covers a sword from behind and sits behind it from the front.

## Frame

The stowed layer keeps the held layer's even pad, so it never enlarges the character's frame for an item that fits.
When the baked view sticks out of the rig cell, the pad grows to that overhang plus 4 px, capped at a 256 px canvas;
pixels cut off there are flagged `frame`.

## Checks (flag only, never block)

- `detached`: parts more than 2 px from the main part.
- `length`: outside 0.8 to 1.25 of the held length (not in profile, where the item is edge-on).
- `palette`: mean snap error above 20.
- `frame`: pixels cut off at the layer frame.

The old `side` and `small` checks are gone: placement is computed, so the shoulder is right by construction, and the
master is the item at its held size.

## What is gone

- The on-body chroma canvas, `splitStow`, the packed per-facing calls, the frame-height and width limits.
- "Draw missing views": one call draws every facing, so Redraw replaces the whole look. A redraw keeps earlier
  receipts, marked `replaced`, for the recorded cost.
- `generate-8-rotations-v3`: thin items gained nothing from it and the free edge view covers profile (phase2.md).
