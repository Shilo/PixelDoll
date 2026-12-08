# Holstering live tests, round 2: item identity, consistency, eight directions, shapes, follow

Date: 2026-12-07 (UTC 2026-12-08). Owner-approved paid testing with any PixelLab model, soft cap 150 generations.
Round 1: [../live-tests/README.md](../live-tests/README.md).

**Spent: 150 generations by quote** (39 requests, 38 billed; one content-policy refusal was not billed), **0.8623 USD**
billed according to the jobs' own `billing_usage`. The subscription had 0 of 10,000 generations left, so every job was
billed in USD. Balance before: 11.5352 USD ([quotes.json](quotes.json)). Balance after: 9.6152 USD
([balance-after.json](balance-after.json)). The balance dropped by 1.92 USD because other sessions spent on the same
account at the same time. Use the per-job figures. No request was resent: every id was written to the ledger before its
POST. The bow request refused by the content filter was reworded once and sent as a new id (`FBs-bow2`).

Price notes from this run. Pro Flash bills about 0.0047 USD per quoted generation. `edit-image-pixen` reports seconds and
billed 0.006 to 0.010 USD per call (its docs say 1 generation). `edit-images-v2` and `transfer-outfit-v2` billed
0.080 to 0.081 USD per request at 64 px. I recorded them as 10 generations, but in USD they cost what about 17 Pro Flash
generations cost.

## Material and scripts

- **Body A:** `app/test/fixtures/bench/bodyA` (48 px body in a 64 px cell; south, east, north; walk and slash keypoints)
  with the real held `a-sword96` art (bench extraction).
- **Body B:** `bodyB`, eight directions with five drawn (south, south-east, east, north-east, north; the west side is
  mirrored). The body is 60 px tall in an 80 px cell, with walk keypoints. Back-slot art: the `b-cloak` cape.
- **Body N:** `bodyN`, 121 px tall in a 160 px cell (the 128 px class), south, east and north, with walk keypoints.
- **Held art for B and N:** these bodies have no held items, so I drew one per shape with a Pixen edit on the south chroma
  cell (`H-*`, 1 call each). The item was cut out with production `extractCell` and used as the item's reference art
  ([held-refs.png](held-refs.png)). It stands in for production held art, which would have its own per-facing
  Standing art.
- **Extraction:** production `extractCell` (green key, `back` band) on each facing's cell, then the Q7 "near" rule (keep
  the largest component plus components within 2 px).

Scripts (run from `app/` with `node --experimental-transform-types --no-warnings ../docs/research/2026-12-07-weapon-holstering/live-tests-2/<file>`):

- [lib.ts](lib.ts): bodies, packing, extraction, metrics. Paid calls go through `paid()`, which refuses any id the ledger
  has and enforces the cap. The key is read by round 1's [api.ts](../live-tests/api.ts) and never printed.
- [q1.ts](q1.ts): the Q1 routes U1 to U8, plus round 1's T1 and T2 re-scored with the same metrics.
- [stow.ts](stow.ts): Q2 to Q5 (`plan`, `run <group>`, `analyze <group>`).
- [offline.ts](offline.ts): Q5 composition, Q6 follow, Q7 snap and recolor. Free.
- [quotes.ts](quotes.ts), [heldsheet.ts](heldsheet.ts), [combine.ts](combine.ts).

Data files: [ledger.json](ledger.json) (every call, params without images), [q1-metrics.json](q1-metrics.json),
[stow-metrics.json](stow-metrics.json), [offline.json](offline.json).

### Metrics (per facing)

| Metric         | What it measures                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `palDist`      | Mean RGB distance from each stowed pixel to the nearest held-item color (0 = only held colors)                                                              |
| `palCover24`   | Share of the stowed layer's distinct colors within 24 of some held color                                                                                    |
| `shapeIoU`     | Best silhouette IoU of the held item turned (3 degree steps), mirrored and slid over the stowed layer. Meaningful only where most of the item shows (north) |
| `length`       | Length along the principal axis (px)                                                                                                                        |
| `topEndVsNeck` | Column of the item's top end minus NECK x. Correct for "hilt behind the right shoulder" is < 0 from the front and > 0 from behind                           |
| `keyKept`      | G2: the share of the body left untouched                                                                                                                    |

The held sword on body A is 30 to 35 px long and has 27 colors.

## Calls

| Id                                                    | Endpoint               | Input (all `no_background`)                                                                                                     | Size            | Quote |    USD |
| ----------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----: | -----: |
| U1                                                    | `edit-image-pro-flash` | `method: reference`, the held sword crop as `reference_image`, optimized wording, chroma A S/E/N packed (32 px windows), seed 7 | 96x64           |     5 | 0.0239 |
| U2                                                    | `edit-image-pro-flash` | text, "move": the held sword drawn in hand on the chroma body, S/E/N in full 64 px cells                                        | 192x64          |     6 | 0.0321 |
| U3                                                    | `edit-image-pro-flash` | text, sidecar: S/E/N windows plus a 4th panel showing the held sword                                                            | 128x64          |     6 | 0.0282 |
| U4                                                    | `edit-images-v2`       | `edit_with_reference`, three 64 px chroma cells, the held sword as reference, with a description                                | 3 x 64x64       |    10 | 0.0806 |
| U5                                                    | `edit-images-v2`       | `edit_with_text`, "move" (three 64 px cells with the sword in hand)                                                             | 3 x 64x64       |    10 | 0.0804 |
| U6a-c                                                 | `edit-image-pixen`     | "move", one 64 px cell per facing                                                                                               | 64x64           | 3 x 1 | 0.0223 |
| U7                                                    | `edit-image-pixen`     | "move", S/E/N packed in one image                                                                                               | 192x64          |     1 | 0.0076 |
| U8                                                    | `transfer-outfit-v2`   | reference = the held sword, frames = three chroma cells, `additional_instructions` with the placement                           | 3 x 64x64       |    10 | 0.0811 |
| PAm7, PAm11, PAm23 (x S/E/N)                          | `edit-image-pixen`     | "move", one cell per facing, improved front-view wording, seeds 7, 11, 23                                                       | 64x64           | 9 x 1 | 0.0737 |
| PAs7 (x S/E/N)                                        | `edit-image-pixen`     | sidecar: one cell per facing with the sword in a side panel                                                                     | 96x64           | 3 x 1 | 0.0216 |
| FAs7, FAs11, FAs23                                    | `edit-image-pro-flash` | sidecar (the recommended wording below), body A, seeds 7, 11, 23                                                                | 124x64          | 3 x 6 | 0.0839 |
| H-B-sword, greatsword, shield, bow, dagger; H-N-sword | `edit-image-pixen`     | held item drawn on the south chroma cell (reference art)                                                                        | 80x80, 160x160  | 6 x 1 | 0.0445 |
| FBs-sword, greatsword, shield, dagger                 | `edit-image-pro-flash` | sidecar, body B, 5 drawn facings packed (44 to 48 px windows)                                                                   | 240 to 256 x 80 | 4 x 9 | 0.1614 |
| FBs-bow                                               | `edit-image-pro-flash` | same for the bow: **refused by the content filter (code 5000), not billed**                                                     | 244x80          |   (9) |      0 |
| FBs-bow2                                              | `edit-image-pro-flash` | the bow reworded once ("string against the back" removed)                                                                       | 244x80          |     9 | 0.0405 |
| FNs-sword                                             | `edit-image-pro-flash` | sidecar, body N (128 px class), S/E/N in 64 px windows                                                                          | 252x160         |     9 | 0.0405 |
| FBc-sword                                             | `edit-image-pro-flash` | sidecar, body B with the `b-cloak` cape drawn in real colors on the chroma body, 5 facings                                      | 240x80          |     9 | 0.0401 |

Pro Flash edit quotes (`GET /pro-flash/cost`, [quotes.json](quotes.json)) go by the longest side: up to 96 px costs
5 generations, up to 208 px costs 6, and up to 256 px costs 9. For example, 64x64, 96x64 and 80x80 are 5; 128x64,
192x64, 200x80, 128x128, 160x160 and 208x160 are 6; 240x80, 256x80, 256x160 and 256x256 are 9. Inpaint uses the same
steps.

Sheets: `<id>-sheet.png` has these rows: input; raw output; extracted layer (production plus the near rule); composite
(behind the body from the front and side, over it from behind). Packed calls show the whole input and output in row 1.
Inputs: [A-inputs.png](A-inputs.png).

## Q1. Identity: which route keeps the held item?

Per-facing metrics are south / east / north. `topEndVsNeck` is south / north.

| Route                             | palDist              | palCover24             | shapeIoU N | Length N | Hilt S / N     | G2 keyKept       | Visual                                                                                      |
| --------------------------------- | -------------------- | ---------------------- | ---------: | -------: | -------------- | ---------------- | ------------------------------------------------------------------------------------------- |
| T1 Pro Flash text (round 1)       | 41.6 / 36.4 / 26.7   | 0.18 / 0.41 / 0.57     |       0.72 |     31.8 | ok / ok        | 0.99+            | generic sword with a different guard                                                        |
| T2 Pro Flash ref, naive (round 1) | 46.3 / 37.8 / 25.0   | 0.22 / 0.35 / 0.46     |       0.67 |     32.9 | ok / **wrong** | 0.98+            | shoulder flipped from behind                                                                |
| U1 Pro Flash ref, optimized       | 27.5 / 21.3 / 18.9   | 0.44 / 0.69 / 0.69     |       0.68 |     34.0 | ok / ok        | 0.99+            | closer, darker grip, still redrawn                                                          |
| U2 Pro Flash text, move           | 12.6 / 11.3 / 12.4   | 0.86 / 0.89 / 0.93     |       0.74 |     34.8 | ok / ok        | 0.99+            | good identity; east blade broken into pieces, 11 px left in the east hand                   |
| **U3 Pro Flash text, sidecar**    | **11.0 / 8.0 / 8.9** | **0.86 / 1.00 / 0.92** |   **0.75** |     34.6 | ok / ok        | 0.99+            | **closest within the gates**; east blade is a thin broken line                              |
| U4 edit-images-v2 ref             | 15.4 / 17.3 / 14.0   | 0.67 / 0.75 / 0.95     |       0.71 |     36.4 | ok / ok        | **0.13 to 0.72** | body shifted and redrawn: fails G2 and G3                                                   |
| U5 edit-images-v2 text, move      | 31.8 / 13.6 / 12.2   | 0.91 / 0.81 / 0.92     |       0.68 |     40.6 | **wrong** / ok | **0.02 to 0.58** | fails G2 and G3; the sword is left in the hand                                              |
| U6 Pixen move, per facing         | 8.1 / 6.9 / 7.1      | 0.89 / 0.95 / 1.00     |       0.77 |     35.8 | **wrong** / ok | 1.00             | best identity in this seed; the south sword is drawn across the chest on the wrong shoulder |
| U7 Pixen move, packed             | 6.3 / 6.2 / 7.1      | 0.91 / 0.91 / 0.83     |       0.68 |     40.0 | **wrong** / ok | 1.00             | east never moved (134 px left in the hand); south blade points up over the head             |
| U8 transfer-outfit-v2             | 17.6 / 10.7 / 13.6   | 0.78 / 0.92 / 0.88     |       0.78 |     35.7 | ok / ok        | 0.99+            | clean and consistent with a good side view, but a darker grip and guard; 0.081 USD          |

[Q1-identity-closeup.png](Q1-identity-closeup.png): each route's layers at 6x. Rows: held sword, T1, T2, U1 to U8;
columns south, east, north.

![Q1 close-up](Q1-identity-closeup.png)

![U3 Pro Flash sidecar](U3-sheet.png)

**Verdict.** Showing the held art **inside the edited image** beats the `reference_image` parameter. Pro Flash with the
held item drawn as a sidecar panel (U3) or in hand (U2) cut the palette distance from 27 to 42 (text only) and 19 to 28
(`reference_image`, optimized) down to 8 to 13. North shape IoU is 0.74 to 0.75, against the held art's own
best-possible fit. These routes kept the body intact and put the hilt on the right shoulder in every view. Sidecar is
better than move: it needs only one picture of the item rather than held art for every facing, and it leaves no residue
in the hand.

- The optimized `reference_image` prompt (U1) fixed round 1's shoulder flip but was clearly behind both in-image routes.
- `edit-images-v2` (U4, U5) redrew and shifted the body, so production extraction fails G2 and G3. It also costs about
  3 times as much. Rejected.
- `transfer-outfit-v2` (U8) was clean, consistent and had the best side view (a full vertical blade). Its identity was
  middling (darker grip and guard) and it cost 2.9 times a Pro Flash call. It is the runner-up if side views matter more
  than cost.
- Pixen had the best identity on its first seed (U6). Q2 shows it is unreliable.
- No route reuses exact held pixels: the share of stowed pixels in an exact held color was 0% on every layer (Q7).
  Stowed art is always a redraw.

## Q2. Consistency: shoulder and placement across facings; packed versus per facing; 3 seeds

Pro Flash sidecar, one packed call, seeds 7, 11 and 23 (FAs): [Q2-flash-sidecar-seeds.png](Q2-flash-sidecar-seeds.png)

| Seed | Hilt side S / E / N (vs NECK) | Length S / E / N   | palDist S / E / N  | shapeIoU N | G2 min |
| ---- | ----------------------------- | ------------------ | ------------------ | ---------: | -----: |
| 7    | -10.8 / -8.8 / +9.2           | 10.0 / 26.1 / 32.6 | 14.1 / 13.2 / 12.5 |       0.76 |  0.997 |
| 11   | -9.8 / -10.8 / +9.2           | 9.2 / 28.0 / 33.4  | 17.6 / 10.9 / 8.4  |       0.77 |  0.997 |
| 23   | -9.8 / -9.8 / +9.2            | 8.0 / 25.2 / 30.8  | 15.7 / 9.9 / 10.8  |       0.77 |  0.997 |

**9 of 9 cells** put the hilt behind the right shoulder (viewer left from the front, behind the neck in profile, viewer
right from behind). Hilt rows match within 2 px, north length within 2.6 px, and the guard and pommel look the same in
every seed and facing.

Pixen, one call per facing ("move", seeds 7, 11 and 23; [Q2-pixen-move-seeds.png](Q2-pixen-move-seeds.png)):

- The south hilt landed on the wrong shoulder in 2 of 3 seeds.
- Seeds 11 and 23 drew two swords plus a strap. Seed 23 left the held sword in the hand (141 px residue).
- Every east output added a bright key-green stick above the head. G3 reads it as `keyOutside` 0.085 to 0.131.
- Lengths ranged from 32 to 59 px.

Pixen sidecar ([PAs7-sheet.png](PAs7-sheet.png)) turned the south body around into a back view.

![Pixen move, three seeds](Q2-pixen-move-seeds.png)

**Verdict.** At three facings, **one packed call is far more consistent than one call per facing**: Pro Flash packed was
3 of 3 seeds, Pixen per facing 0 of 3 fully correct. The one packed sheet sees every view at once, while separate calls
choose a shoulder and a design independently. Packing has a limit, though (Q3): five views on one canvas lost the
per-view placement for thin items.

## Q3. Directions and size: eight directions at 60 px, and a 128 px body

Body B, eight directions, five drawn facings packed into one 240 to 256 x 80 call (9 generations); west-side facings are
mirrors. Sheets: [Q4-B-shapes.png](Q4-B-shapes.png) (rows of four per item: input, raw, layers, composites).

| Item (B)   | Hilt or top S / SE / E / NE / N           | Notes                                                                                                       |
| ---------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Sword      | -13 / -13 / empty / -12 / **-12 (wrong)** | One screen-space diagonal in every view. North and north-east are on the wrong shoulder. **East is empty.** |
| Greatsword | -14 / -12 / +6 / +10 / +12                | Correct in every view, including both diagonals.                                                            |
| Shield     | rim / empty / edge / center / center      | Correct concept for every view (see Q4).                                                                    |
| Bow        | -12 / -13 / empty / -13 / **-10 (wrong)** | Same failure as the sword. East is empty.                                                                   |

Diagonals behave like their neighbors when the call succeeds: south-east is a front view (mostly hidden behind the body),
north-east is a back view over the body. Mirroring gives the west side for free.

Body N (128 px class), S/E/N in one 252x160 call (9 generations), [FNs-sword-sheet.png](FNs-sword-sheet.png):

- **The best result of the round.** Correct shoulders, a clean 72 px blade from behind, and the hilt peeking above the
  shoulder from the front and behind the neck in profile.
- palDist 7.1 / 7.2 / 8.1, palCover 1.0, shapeIoU N 0.75, G2 at least 0.993.

![Body N, 128 px](FNs-sword-sheet.png)

**Cost scaling.** Price follows the canvas's longest side in steps of 5 / 6 / 9 generations, not the pixel count. A
four-direction item (three drawn facings) costs:

| Body cell | Canvas                      | Generations |         USD |
| --------- | --------------------------- | ----------: | ----------: |
| 64        | 128x64                      |           6 | about 0.028 |
| 80        | 3 x 48 + panel, at most 208 |           6 | about 0.028 |
| 160       | 3 x 64 + panel, 252         |           9 | about 0.041 |

An eight-direction item (five drawn facings) in one call is about 9 generations up to an 80 px cell. It does not fit in
256 px at 160 px cells (five 64 px windows are 320). **Verdict:** size works well, and larger bodies are cleaner. Packing
five views fails for thin items, so eight directions should be two calls: S/E/N, then SE/NE with the same sidecar. That
is 6 + 6 = 12 generations at 80 px cells, or 9 + 6 at 160. The split is **untested**.

## Q4. Item shapes

- **Two-handed greatsword:** the best shape. It is long enough to show in every view: hilt above the shoulder from the
  front, a near-vertical blade in profile, a full diagonal from behind. North length is 53 px. Its palette matches the
  held art (palDist 9 to 11).
- **Round shield:** excellent from behind. North and north-east are a near copy of the held shield (shapeIoU 0.88 and
  0.83, palDist 8.6 and 8.9, palCover 1.0). From the front only a few rim pixels show, as they should. In profile it is a
  thin edge, and the near rule dropped 57 of its 114 px (the edge broke into pieces more than 2 px apart).
- **Bow:** the first request was refused by the content filter (unbilled). The reworded request drew the same
  screen-space diagonal in every facing: the north shoulder is wrong and east is empty. Its palette is close (palDist
  12 to 19), but its length is 35 to 41 px against the held art's 48 px horizontal bow.
- **Sword:** see Q3 (body B fails in east, north-east and north). On bodies A and N with three facings per call it
  works (Q2, Q3).
- **Dagger at the hip** (probe, five facings, body B): drawn at the right hip in each view, but it is only 10 to 15 px
  and 2 to 4 components, which reads as specks at 60 px. The hip probe needs its own band and depth rule, and probably a
  larger body before it is worth shipping.

**Verdict.** Large items (greatsword, shield, and the sword at 128 px) work. Thin items on small bodies (a one-handed
sword or bow at 48 to 60 px) are fragile in profile and in multi-view packs. That matches round 1's weak east view.

## Q5. Two items, and the cape case

**Two items (offline):** the greatsword (main hand) and the shield (off hand), each generated separately, composed per
facing. See [Q5-two-items.png](Q5-two-items.png): rows are greatsword over shield, shield over greatsword, and sword over
shield.

- From the front and in profile they barely touch (0 to 20 px overlap).
- From behind they overlap by 124 px. "Blade over shield" reads as two stowed items. "Shield over blade" hides most of
  the blade but still shows the hilt above the shield, which is also plausible.
- **Verdict:** composition works with a fixed order. Draw the off-hand stowed item under the main-hand one, since the
  hilt must stay reachable.

![Two items](Q5-two-items.png)

**Cape (`FBc-sword`, live):** the `b-cloak` Standing art was drawn on the chroma body in its real colors. See
[FBc-sword-sheet.png](FBc-sword-sheet.png).

- The model drew the sword over the cape from behind, as asked, but redrew the cape's shading. Subtracting the input
  pixel by pixel left red fringes.
- Removing pixels within 32 RGB of the cape's palette (offline) recovers the sword, with a few red edge pixels left.
- From the front the sword crossed the chest (hidden once composited behind).
- The north-east and north blades came out pale and half-blended into the cape (palDist 17 to 19, against 7 to 14
  without a cape).

**Verdict:** a cape on the input degrades the result. Better (untested): keep the cape keyed too, as a second key color
or the body key, so the model sees the cape's silhouette but extraction stays exact. Alternatively generate the stowed
item without the cape and only order the layers: stowed item over cape from behind, cape over stowed item from the
front.

## Q6. Follow (offline): stowed Standing through walk with the derived back joint; capes NECK versus back

The back joint is 35% of the way from NECK to the hip midpoint. Moves are integers only, and the west side is mirrored.
Sheets: [Q6-follow-A-sword.png](Q6-follow-A-sword.png), [Q6-follow-B-greatsword.png](Q6-follow-B-greatsword.png)
(all eight directions), [Q6-follow-B-shield.png](Q6-follow-B-shield.png), [Q6-follow-N-sword.png](Q6-follow-N-sword.png).

| Item         | Offset range dx / dy | Back views: on-body contact kept (min) | Side views: mean change of the gap to the body's back edge |
| ------------ | -------------------- | -------------------------------------- | ---------------------------------------------------------- |
| A sword      | 0..1 / 1..4          | N 1.01 (0.96)                          | E 0.66 px                                                  |
| B greatsword | 0..2 / 0..1          | NE 0.94 (0.86), N 1.00 (0.91)          | SE 1.15, E 0.01, NE 0.99 px                                |
| B shield     | 0..2 / 0..1          | NE 0.94 (0.81), N 1.01 (1.00)          | E 0.51, NE 1.24 px                                         |
| N sword      | -1..3 / -2..1        | N 0.97 (0.84)                          | E 0.67 px                                                  |

The item stays on the back in every frame and facing. Drift from the back edge is about 1 px on average. A caveat from
the B south-east facing: the greatsword's tip peeks out below the far hip, and in a few frames the swinging hand passes
it, so it briefly reads like a held blade.

![Follow, body B greatsword, eight directions](Q6-follow-B-greatsword.png)

Back-slot capes, following the cape's own Standing art and scored against its real generated walk frames
(follow-bench style, move mode only):

| Cape             | NECK (today) IoU / mean error / worst | Back joint 0.35    | Hip midpoint       |
| ---------------- | ------------------------------------- | ------------------ | ------------------ |
| `a-cape` (A)     | 0.664 / 1.46 / 4.7                    | 0.656 / 1.55 / 4.7 | 0.668 / 1.49 / 5.5 |
| `b-cloak` (B)    | 0.805 / 1.09 / 2.7                    | 0.788 / 1.02 / 3.2 | 0.772 / 1.00 / 2.6 |
| `n-cloak128` (N) | 0.734 / 3.22 / 7.2                    | 0.733 / 3.15 / 6.9 | 0.725 / 2.92 / 6.9 |

[Q6-cape-joints.png](Q6-cape-joints.png): NECK then back joint, cape over the walk.

**Verdict.** Following the derived back joint holds a stowed item on the back through walk at every size and in eight
directions. For capes it makes no material difference: IoU within 0.02 and error within 0.25 px. Keep NECK for capes. A
stowed item may use either; the back joint is the better-defined anchor. These bench walks are stiff, with joints
moving 0 to 4 px, so a livelier move was not tested.

## Q7. Extraction quality, detached pieces, palette snap and recolor

- **Gates.** Every Pro Flash layer passed G2 (keyKept 0.962 to 1.000) and G3 (keyOutside at most 0.096; the B greatsword
  north is highest, from a few bright edge pixels). The edit-images-v2 routes failed them (Q1).
- **Detached pieces.** Small views often come back as 2 to 4 components: guard and pommel specks, a dotted blade in
  profile, and the shield edge. Results for the near rule (keep the main component plus any within 2 px):
  - It removed real specks: U1 south 7 px, FAs7 south 6 px, FBs-dagger north-east 22 px.
  - It kept dotted blades whose gaps are 2 px or less (round 1's T1 east tip).
  - It also **deleted real art** where the gap was wider: the shield's profile edge (57 of 114 px) and the B greatsword
    north-east (16 px).
  - **Verdict:** use it as a flag for review ("detached parts"), not a silent delete. Or allow a larger gap (3 to 4 px)
    only for small items.
- **Palette snap and recolor** (Q7 sheet; rows per layer: as drawn, snapped, recolor before snap, recolor after snap):
  - Before snap, 0% of the stowed pixels use an exact held color on every layer, so a material recolor of the held item
    would change **nothing** on the stowed art (recolor hit 0%).
  - Snapping each pixel to the nearest held color has a mean error of 7.8 to 16 RGB (max 22 to 38) and drops 19 colors
    to 15 to 17. It is visually indistinguishable at 1x and 3x.
  - After the snap the same exact color-to-color recolor maps 100% of the stowed pixels.
  - **Verdict:** snap stowed art to the held item's palette before saving. Recolor then follows the held item's
    materials exactly.

![Snap and recolor](Q7-snap-recolor.png)

## Recommended route

**Pro Flash `edit-image-pro-flash`, `method: "text"`, `no_background: true`, on the chroma-keyed body. Pack at most three
drawn facings per call (S, E, N; for eight directions a second call for SE and NE, untested). Add a sidecar panel at the
right holding the held item's Standing art (cropped south view).** After the call:

1. Extract each facing with production `extractCell` (green key).
2. Flag detached parts for review.
3. Snap the layer to the held item's palette.
4. Gate the hilt side (top end vs NECK: < 0 from the front, > 0 from behind).
5. Store one stowed Standing frame per facing; it follows the back joint in moves.
6. Depth: behind the body in S, SE and E; over it in NE and N.

Prompt (FAs, used on bodies A and N). `<item>` is the noun; `<place>` and `<hints>` are per shape (see `PLACE` and `HINT`
in [stow.ts](stow.ts)):

> The first three panels show the same pixel-art character facing the viewer, in side view facing right, and seen from
> behind. The last panel (far right) shows a sword. Draw that exact sword on the character in every character panel.
> Copy its shape, parts, colors and length exactly; do not design a different one. Put it on the back, strapped
> diagonally: hilt up behind the right shoulder, blade toward the left hip. Front view: it is behind the body, so only
> the hilt and crossguard peeks out above the right shoulder, on the viewer's left. Side view facing right: the top end
> sticks up behind the neck and the rest runs down along the back. Back view: all of it lies across the back, top end
> over the right shoulder on the viewer's right. It is the same sword in every view. Leave the last panel unchanged. The
> bright green mannequin color is a chroma key. Keep it out of the item and preserve every other pixel, the pose,
> outline, position and transparent background.

("peeks" after "hilt and crossguard" is a template agreement slip; it was sent as shown.) Avoid "against the back" for
bows: it was the only change between the refused and the accepted bow request.

Estimated cost per stowed item (Pro Flash quotes at about 0.0047 USD per generation):

| Body              | Directions         | Calls                             | Generations |                              USD |
| ----------------- | ------------------ | --------------------------------- | ----------: | -------------------------------: |
| 48 px (64 cell)   | 4 (S/E/N drawn)    | 1 x 128x64                        |           6 |                            0.028 |
| 64 px (80 cell)   | 4                  | 1, at most 208 wide               |           6 |                            0.028 |
| 128 px (160 cell) | 4                  | 1 x 252x160                       |           9 |                            0.041 |
| 48 to 64 px       | 8 (5 drawn)        | 2 (S/E/N + SE/NE), untested split |          12 |                            0.056 |
| 128 px            | 8                  | 2 (9 + 6)                         |          15 |                            0.070 |
| any               | 8, one packed call | 1 x up to 256x80                  |           9 | 0.041 (fails for thin items, Q3) |

## Still failing or unproven

- **Side views of thin items.** The east blade or bow comes out as a broken line or nothing (A east, B sword and bow
  east). Profile is still the weakest view; transfer-outfit-v2 drew the best profile but costs about 3 times as much.
- **Five facings in one call.** The sword and bow lost their per-view placement (wrong north shoulder). The split into
  two calls is untested.
- **Identity is close, not exact.** It is never pixel-identical, so the palette snap is required. The B and N "held"
  references were Pixen-made proxies, not production held art.
- **Cape on the input.** The model redraws the cape and blends the item into it. The keyed-cape variant is untested.
- **Dagger at the hip.** Too small at 60 px; it needs its own band and depth rule.
- **Near rule.** Deletes real parts of edge-on items; treat it as a flag, not a delete.
- **Evidence size.** n = 1 seed for body B, body N and the cape; 3 seeds only for body A. Body B items were one call
  each. Follow was tested on stiff bench walks only.
- **Pixen.** Cheapest and sometimes the best identity, but unreliable across seeds (wrong shoulder, duplicates, key-green
  artifacts, a flipped body). Not recommended without a review and retry loop.
