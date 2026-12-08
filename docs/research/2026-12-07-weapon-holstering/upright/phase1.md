# Upright stowed look: phase 1 research

Date: 2026-12-08. Branch `feat/stow-upright-look` (unmerged spike; no app code changed). Owner problem: the stowed look is
generated on the body, the body is keyed out, so the layer has body-shaped holes; moved along the back joint in other
moves, the holes show. Owner idea: generate the whole item alone, upright, once per facing, place it on the back joint
and let depth hide the part behind the body.

**Spent: 72 generations on the local API** (`localhost:18090`, `PIXELLAB_SECRET_DEV`; 15 calls, none resent, none
failed; ledger: [live/ledger.json](live/ledger.json)). The account reported 0 USD (subscription generations). The two
`generate-8-rotations-v3` calls report `cost_if_paid` 0.018 and 0.027 USD. The public API was not used.

## Recommendation (for the coordinator to challenge)

**Replace the current generation step; keep everything downstream.** The new route:

1. **Upright master** (Pro Flash `edit-image-pro-flash`, `method: text`, `no_background`): a two-panel canvas with the
   held item's Standing art on the left and an empty panel on the right; the prompt asks for the same item alone,
   whole (including the grip the hand hid), standing straight up, same length and colors. No body in the canvas.
   5 to 6 generations (canvas longest side up to 208 px).
2. **Views per facing** (`generate-8-rotations-v3` on the master, `no_background`): 8 camera views of the item,
   1 generation (about 0.02 to 0.03 USD). The item faces away from the character, so facing F uses the item's view
   F + 180 degrees (character north shows the item's front, character east shows an edge).
3. **Bake** per drawn facing, offline and free: palette snap to the held colors (as today), optional tilt by
   RotSprite (exact palette, so recolor stays exact), placement by a shoulder rule on the back joint, written into
   today's `stow.layer` Standing cell (padded canvas). Depth stays today's: z 5 under the body from the front and the
   sides, z 95 over it from behind.

Why replace, not add an alternative: it fixes the holes by construction, also fixes the old route's other faults
(wrong shoulder, sword left in hand, broken side views, cape redrawn; placement is now computed, not hoped for), costs
the same or less (6 to 7 generations for any direction count and body size, against 6 to 12 today), and needs no
runtime, engine or export change. Two routes would double the UI, tests and docs for no user benefit.

**Default tilt: upright (0 degrees)** for the MVP: exact pixels, no rotation artifacts, works for every shape (bows
and shields included). A 30 degree tilt reads as the classic diagonal back sword and RotSprite handles blades and
axes well, but thin bows get noisy; a per-item tilt is a later option, not MVP.

## Approaches

| #   | Approach                                                                                           | Spend   | Result                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| 0   | Today: Pro Flash on the chroma body with a held-art sidecar, body keyed out (baked cut)            | 6 to 12 | Holes show when moved (measured below)                                                                           |
| D   | No generation: rotate the held Standing pixels upright (RotSprite or lossless flips), place, depth | 0       | Rejected: held art carries the hand gap (floating pommel, cut axe handle, cut bow grip) and the held perspective |
| T1  | Isolated upright master from the held art (two panels)                                             | 5 to 6  | **Chosen.** Whole item, gap filled, upright, scale 0.94 to 1.08                                                  |
| T2  | One call, three panels: held art, front, edge                                                      | 6       | Failed: three front views, no edge view (DeepSeek's "packed views" idea, see below)                              |
| T3  | Whole character holding the item as reference, output the item only                                | 5       | Works but grows the item to 1.24x; no benefit over T1                                                            |
| T4  | Edge view from the master, separate Pro Flash call                                                 | 5       | Good (clean shield edge, thin sword); superseded by T6 at 1 generation                                           |
| T5  | Diagonal drawn by the model instead of rotated                                                     | 5 to 6  | Sword 1.21x too long, bow no better than RotSprite: rotate offline instead                                       |
| T6  | `generate-8-rotations-v3` on the master                                                            | 1       | **Chosen** for views: shield front, 3/4, edge and inside back; sword stays consistent                            |
| M   | Render-time masking by the body per frame                                                          | 0       | Not needed: z order already hides the covered part once the art is whole                                         |

## Offline spikes (free)

Script: [scripts/offline.ts](scripts/offline.ts) on bench body A (48 px in 64 px, S/E/N, walk and slash keypoints)
with the real held sword, axe and bow, plus the `a-cape` back item.

- **The current baked cut shows its holes.** Moving the live-tests-2 `FAs11` stowed look along the back joint, the cut
  edge is exposed (a stowed pixel whose body-covered neighbor is uncovered in that frame) in up to 22 px per frame in
  east walk (73 px over 9 frames) and 12 px in east slash; 4 px in south walk. North is over the body, so no cut.
  See [offline/current-FAs11-walk-slash.png](offline/current-FAs11-walk-slash.png) and the first row of
  [offline/zoom-sword.png](offline/zoom-sword.png) (east slash: a loose blade piece under the cape near the leg).
- **Held pixels are not whole.** [offline/probe-held.png](offline/probe-held.png),
  [offline/a-sword96-sources.png](offline/a-sword96-sources.png): the hand hides the grip, so the pommel floats 2 to
  3 px off (sword: 2 parts, bow: 3). Rotated upright, the gap stays; a row bridge fills only empty rows. In
  [offline/zoom-sword.png](offline/zoom-sword.png) the lossless flip (row 2) shows the floating pommel speck beside the
  head.
- **Placement matters more than the angle.** Centering the item on the back joint hides the hilt behind the head from
  the front and draws it over the head from behind. Rule that works: the top end goes just outside the hand-side
  shoulder keypoint (1 px outward) and 0.3 x item length above it; east and west put the item's center column on the
  body's back edge at the back joint row. Mirrored facings flip.

## Live results

Scripts: [scripts/live.ts](scripts/live.ts) (`plan` quotes, `run <ids>` pays once per id),
[scripts/analyze.ts](scripts/analyze.ts) (extraction and metrics, [live/metrics.json](live/metrics.json)),
[scripts/composite.ts](scripts/composite.ts) (walk and slash composites, [live/composite.json](live/composite.json)).
All Pro Flash calls: `method: "text"`, `no_background: true`, seed 7 unless named.

T1 prompt (the chosen wording; `{noun}` and `{upright}` per shape, held art left, empty panel right):

> Two panels. The left panel shows a {noun} as a character holds it; the hand may hide part of its grip or handle. In
> the empty right panel, draw that same {noun} alone and whole, including any part the hand hid, {upright}. Keep the
> same length in pixels, the same colors, outline and shading. Draw nothing else: no hand, no character, no strap, no
> shadow, no background. Leave the left panel unchanged.

`{upright}` for a sword: "standing straight up and down, hilt at the top, blade pointing down"; bow: "...both tips
vertical, string on the right side"; shield: "upright, its front face toward the viewer".

| Test                          | Canvas | Gens |          Parts | Length vs held | Off vertical | Palette distance |
| ----------------------------- | ------ | ---: | -------------: | -------------: | -----------: | ---------------: |
| T1 sword (A), seed 7          | 80x40  |    5 |              1 |           1.08 |          0.1 |             11.4 |
| T1 sword (A), seed 11         | 80x40  |    5 |              1 |           1.08 |          0.1 |              7.7 |
| T1 axe (A)                    | 72x36  |    5 |              1 |           1.08 |          4.6 |              6.1 |
| T1 bow (A)                    | 112x56 |    6 | 2 (1 px speck) |           0.94 |          0.1 |              6.7 |
| T1 shield (B)                 | 96x48  |    5 |              1 |           0.99 |          2.4 |              4.3 |
| T1 greatsword (B)             | 128x64 |    6 |              1 |           1.06 |          0.7 |              7.1 |
| T1 sword (N, 128 px class)    | 152x76 |    6 |              1 |           1.04 |          0.9 |              6.2 |
| T3 sword, character reference | 96x64  |    5 |              1 |           1.24 |          0.1 |             11.5 |
| T5 sword diagonal             | 80x40  |    5 |              1 |           1.21 |         (37) |             12.1 |

"Length vs held" compares with the held art, whose length excludes the hidden grip, so about 1.05 is exact.
Palette distance is the mean RGB distance to the nearest held color before snapping (today's route: 8 to 11).

Images:

- [live/round1-sheet.png](live/round1-sheet.png): inputs and outputs of T1 (all shapes), T2, T3. In every call the
  model erased the reference panel and drew one item in the middle; extraction keeps the largest part, so that is
  harmless, but the extractor must not assume the right panel.
- [live/round2-sheet.png](live/round2-sheet.png): T4 edge views and the 128 px sword (its blade edge is a little
  lumpy; snapped and usable).
- [live/T6-rot8-sheet.png](live/T6-rot8-sheet.png): `generate-8-rotations-v3` on the shield (front with boss, 3/4,
  edge, inside back without boss, ...) and the sword (near identical in every view, as a flat blade should be).
- [live/diagonal-and-side-compare.png](live/diagonal-and-side-compare.png): RotSprite 35 degrees vs nearest vs the
  model's diagonal (sword, bow); shield edge by generation vs a horizontal squash (the squash is an oval face, wrong).
- Composites on bodies, every walk and slash frame: [live/composite-sword-upright.png](live/composite-sword-upright.png),
  [live/composite-sword.png](live/composite-sword.png) (30 degrees),
  [live/composite-sword-35.png](live/composite-sword-35.png), [live/composite-axe-up.png](live/composite-axe-up.png),
  [live/composite-bow-up.png](live/composite-bow-up.png), [live/composite-shield.png](live/composite-shield.png)
  (body B, five drawn facings with diagonals), [live/composite-greatsword-up.png](live/composite-greatsword-up.png),
  [live/composite-nsword-up.png](live/composite-nsword-up.png).
- Zoomed rest and mid-walk per facing: [live/zoom-A2.png](live/zoom-A2.png) (rows: sword upright, sword 30, sword 35,
  axe upright, bow upright, bow 30), [live/zoom-shield.png](live/zoom-shield.png),
  [live/zoom-greatsword-up.png](live/zoom-greatsword-up.png).

What the composites show: no holes in any frame (the art is whole and the body hides what it covers); the hilt peeks
over the hand-side shoulder from the front, the whole item shows from behind, the edge view sits behind the back in
profile. The shield on body B reads well in all five drawn facings with the T4 edge view; with the flat view in profile
it pokes out 288 to 365 px (a plank), so side facings need the edge view. Upright vs 30 degrees is taste; 30 degrees
looks more like a classic back sword, upright is pixel exact.

## DeepSeek note ([research-deepseek.md](research-deepseek.md)): agreed and challenged

- Agreed: the holes come from generating on the body; whole items plus today's draw order fix them with no renderer
  work. Agreed: separate camera rotation (which face shows) from tilt (strap angle); in-plane rotation cannot make an
  edge view. The shield squash test confirms it.
- Challenged, packed views in one call (its option A): T2 asked for front and edge in one canvas and got three front
  views. Packing is not reliable for views; `generate-8-rotations-v3` (its option B) did the job for 1 generation.
- Challenged, a per-view pivot: not needed. Placement is computed from the baked sprite's own axis end and keypoints
  at bake time, and everything after that is today's move-only follow of one Standing cell, so there is no second
  pivot to drift.
- Agreed, "do not draw the master already slanted": T5 confirms (scale drift 1.21).

## Design detail

**Data model.** No required change: `ItemStow.layer` keeps one Standing cell per drawn facing in the held padded
canvas, now holding the whole item. Checks change: `side` is no longer needed (placement is computed); keep
`length`, `detached` and `palette`; `small` is moot. Two things to verify in implementation:

- The padded canvas (`padOf`) must fit the whole item where it sticks out (a bow above the head, a greatsword to the
  feet). Grow the pad to the baked extent or clip and flag.
- Optional, phase 2: also store the master and its views (`stow.views`, a few small blobs). Then Redraw placement,
  changing the tilt, refit to a new body and copying to another character become free re-bakes instead of the current
  "copy drops the stowed look".

**Runtime and engines.** None. Pixels are pre-placed and pre-rotated at bake time; the runtime never rotates. The
variant item `<item>@stowed`, the derived depth (5 / 95), the cape rules and every export (JS, Phaser, GDevelop,
Godot, Unity, Aseprite) keep working unchanged.

**Generation code** (`app/src/lib/items/stow-generate.ts`): replace the chroma-body canvas, packing and window logic
with the two-panel master call plus the rotation call; keep extraction, palette snap, provenance and the queue path.
Add the `generate-8-rotations-v3` request to `lib/pixellab` (characters already use V3 rotations).
`docs/known-issues.md` mirror line stays (a mirrored west flips the hand side).

**Cost** (button estimate): Pro Flash quote for the master canvas (5 or 6 generations) plus 1 rotation generation.
One master serves 4 and 8 directions alike.

## Not tested, and risks

- The live calls ran on the local API, not the public one; results should match but were not compared.
- One seed per shape except the sword (seeds 7 and 11 were consistent). Daggers (tiny), staffs and spears, and an
  asymmetric item through `generate-8-rotations-v3` (axe head side, bow string side) are untested.
- 8-direction composites used the five drawn facings of body B with the flat view on diagonals; the V3 three-quarter
  views were not composited yet.
- The model ignores "leave the left panel unchanged"; if it ever keeps the reference, extraction needs a tie break
  (the more vertical part, or the part outside the reference box).
- Placement rule constants (1 px out, 0.3 x length up, back edge column in profile) were tuned on three bodies; the
  joint-less demo rig ("approximate" outline placement) needs a fallback for the shoulder point.
- Today's checks run on the old route's numbers; thresholds for `length` (0.94 to 1.08 seen) need a pass.
