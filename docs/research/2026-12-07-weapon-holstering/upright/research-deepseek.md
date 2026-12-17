# Upright item masters for the stowed look: research

Date: 2026-12-08. Author: research sub-agent (DeepSeek). Scope: the owner's idea to generate a whole
item by itself (upright or slightly slanted), place and rotate it on the back joint, and let the body
occlude it at render time, instead of drawing the item behind the body per facing and extracting the
leftovers. No PixelLab calls were made and no code was changed.

Read with: [../intent.md](../intent.md), [../plan-v2.md](../plan-v2.md),
[../live-tests-2/README.md](../live-tests-2/README.md),
[../../games/games_paperdolling_survey.md](../../games/games_paperdolling_survey.md).

## Short answer

The depth half of the idea is already how PixelDoll draws: the stowed layer is one z under the body
from front and side and over it from behind ([plan-v2.md](../plan-v2.md), "Depth per facing"). The bug
is not depth, it is that the sprite was generated with the body in the picture, so the model drew only
the parts that show and the extracted layer has body-shaped holes. Moving that layer a few pixels along
the back joint slides the holes off the body.

Every mature paper-doll pipeline in the survey avoids exactly this: items are authored as **whole,
uncut shapes** and the renderer does the occlusion with a draw order
([games_paperdolling_survey.md](../../games/games_paperdolling_survey.md); LPC ships a weapon twice,
zPos 140 in front and zPos 9 as `universal_behind`, in
[weapon_sword_longsword.json](https://raw.githubusercontent.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator/eb4f93ebd3aa9b3abe7c75488cc5fd997d09372e/sheet_definitions/weapons/sword/weapon_sword_longsword.json)).
So the owner's direction is the industry default, with two corrections:

1. **Occlusion comes free only if the item art is complete.** Generate the item alone, never on the
   chroma body. That alone removes the holes and needs zero new renderer work.
2. **Separate the two rotations.** "Rotate it on the back" mixes a camera rotation (which face of the
   item the facing shows) and an in-plane tilt (the strap angle). A single sprite cannot do the first
   with an in-plane rotate, and pixel art cannot do arbitrary angles at runtime. See "Rotation".

The cheapest robust design is therefore: **2 to 3 isolated views per item (flat face, edge, optionally
oblique), plus a small per-facing tilt table, pre-baked at pack time, drawn behind the body.** Front and
back facings share the flat view, side facings share the edge view, and mirrored facings flip. That is
one Pro Flash call at roughly today's cost, with no holes by construction.

## What the sources say

### Draw order does the masking; masks are for other jobs

Engines composite strictly by order, so a full sprite behind a full body is occluded correctly with no
mask at all. Godot resolves `CanvasLayers > z_index > Y sort > tree order`
([r/godot](https://www.reddit.com/r/godot/comments/uhztyx/how_to_solve_the_problem_of_sprite_rendering_order/)),
and a Godot Y-sort guide shows the same layer model
([mogita, Godot 2D wall occlusion](https://mogita.com/godot-2d-wall-occlusion.html)). The only reason to
add a mask is a reveal or X-ray effect, and Unity's `SpriteMask` needs a sorting range or it clips
unrelated actors
([Unity Sprite Masks](https://docs.unity.cn/Manual/class-SpriteMask.html),
[FrameSprite on mask sorting](https://www.framesprite.com/guides/unity-sprite-mask-sorting-range-isolation)).
PixelDoll needs none of that: one full layer, one z per facing, done.

This matters for the proposal: "draw the item fully, body occludes it" is not extra work, it is the
cheapest possible path, and it is what the current z table already assumes.

### Why the current art has holes, and why that is a design trap

The current route prompts the model on the chroma-keyed body ("only the hilt and crossguard peeks out
above the right shoulder"), so the model draws only visible parts, and `extractCell` keeps only those
([live-tests-2/README.md](../live-tests-2/README.md), recommended route and Q6). The survey already
noted that PixelDoll's diff extraction produces layers "already occluded against the body", which
removes ordering problems but makes the layer non-movable. Stow is the first feature that moves a layer
after it was cut, so it is the first feature to hit the trap. Nothing is wrong with the model; the input
is the constraint.

### Rotation: what survives, what does not

- Arbitrary angles destroy pixel art: nearest neighbor breaks slopes into uneven stairs, interpolation
  invents colors. Only multiples of 90 are exact
  ([SpriteLab](https://spritelab.dev/tools/rotate-flip),
  [gamedev.stackexchange](https://gamedev.stackexchange.com/questions/135091/how-can-i-rotate-pixel-art-sprites-without-the-aesthetics-getting-ruined)).
- Pixel-art-aware resamplers reduce but do not remove the damage: RotSprite upscales 8x with Scale2x,
  rotates with nearest, then picks the best shrink offset
  ([Wikipedia](https://en.wikipedia.org/wiki/Pixel-art_scaling_algorithms),
  [rotsprite-webgl](https://github.com/adnanlah/rotsprite-webgl)); cleanEdge prioritizes lines and
  edges and is the current best for rotations
  ([torcado, cleanEdge](https://torcado.com/cleanEdge),
  [Clean Rotate for Aseprite](https://astropulse.itch.io/clean-rotate-for-aseprite)).
- Aseprite itself treats 45 as a manual job: rotate with RotSprite, then touch up, "pixels aren't meant
  to be rotated at 45 degrees"
  ([Aseprite community](https://community.aseprite.org/t/is-there-a-way-to-easily-rotate-objects-and-sprites-without-having-to-remake-them/7997),
  [Aseprite docs](https://aseprite.org/docs/rotate)).
- Rotating at runtime is the worst option: engines blur or jitter off-grid samples, and pixel-art
  guidance is explicit that angles other than 90 must be pre-rendered frames
  ([pixel-art skill validations](https://skillselion.com/skills/omer-metin/skills-for-antigravity/pixel-art),
  [Godot y-sort/z thread](https://www.reddit.com/r/godot/comments/uhztyx/how_to_solve_the_problem_of_sprite_rendering_order/)).

Consequence: rotate once, at pack time, with cleanEdge or RotSprite, and store the rotated cell. The
runtime and every engine export then blit finished pixels, which matches PixelDoll's frame-based model
and the "engines only read ordinary cells" rule in plan v2. "Rotate it on the back joint in the engine"
should become "pre-bake the tilt per facing, then place at the joint".

### Perspective: the part the idea underestimates

There are two independent angles:

| Rotation | What it changes                        | Can one sprite do it? | How                                                                          |
| -------- | -------------------------------------- | --------------------- | ---------------------------------------------------------------------------- |
| Azimuth  | Which face of the item the camera sees | No, never in-plane    | Needs a second drawing (edge view) or a model-run camera rotation            |
| Tilt     | The strap angle on the back            | Yes, approximately    | In-plane rotate of the flat or edge sprite, per facing, baked with cleanEdge |

For an item lying flat against the back plane, the azimuth behavior is simple and in PixelDoll's favor:
front and back both show the flat face, the side shows a thin edge, and the diagonals show the flat face
foreshortened. That is exactly what the live tests observed (north is a full diagonal, east is a thin
vertical line that sometimes breaks, south is hilt only). Therefore:

- **Sword, greatsword, staff, spear, dagger:** flat plus edge covers 4 directions; add one oblique view
  for 8 directions, or squash the flat view horizontally by about 0.7 for the diagonals (test it, cheap
  and free). Staffs and spears are nearly rotation invariant and the easiest case.
- **Bow:** same topology as a sword (flat curve, edge line), but thin and the weakest item today: east
  comes back empty or broken ([live-tests-2](../live-tests-2/README.md), Q3, Q4). An isolated item view
  is likely better than the on-body route because nothing cuts it, but expect the edge view to need a
  10 to 15 degree tilt to stay 4 to 6 px wide.
- **Shield:** cannot be produced by rotating one master. Front is a disc, side is an edge, back is a
  disc, so it needs per-facing art (3 views) or the 8-rotation model. It is also the item that should
  arguably stay on the arm; if it stows, generate it as a separate 3-view set.
- **Torch, lantern:** keep in hand (already deferred).

### Image models: what is already proven, and what changes

The proven identity route is Pro Flash `edit-image-pro-flash`, `method: "text"`, `no_background: true`,
with the held item pasted as a sidecar panel in the same canvas
([live-tests-2](../live-tests-2/README.md), Q1). It beat `reference_image` (shoulder flips, palette
distance 19 to 28 vs 8 to 13), `edit-images-v2` (redraws the body, 3x cost) and Pixen (unreliable across
seeds, sometimes flips the body). `reference_image` is not a scale trick here: the sidecar already is.

What changes is only the subject: **do not put the body in the canvas.** Ask for the item alone in 2 to
3 views on the chroma background. Failure modes of the on-body prompt (wrong shoulder, sword left in
hand, broken east view caused by body overlap) mostly disappear because there is no body to overlap.

Other endpoints, for the record (parameters from
[`pixellab-openapi-v2.json`](../../pixellab/pixellab-openapi-v2.json)):

| Endpoint                    | Use here                                                                    | Cost (approx)                              | Notes                                                                                     |
| --------------------------- | --------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `edit-image-pro-flash`      | Prompt 2 to 3 isolated views with a held-art sidecar. Canvas never resizes. | 6 gens ($0.028) at 128 to 208 px, 9 at 256 | Proven identity; keep at most 3 views per call                                            |
| `generate-8-rotations-v3`   | One reference frame in, 8 camera azimuths out, `no_background` supported    | about $0.034 at 64 to 128 px               | Cheapest model-aware camera rotation; already the v3 path used for characters (see below) |
| `create-8-direction-object` | `reference_image` = the item, 8 views in one charge                         | $0.095 up to 84 px                         | Same job as above, older Pro pipeline, 3x price                                           |
| `generate-8-rotations-v2`   | Pro 8 views from text, style or rotate                                      | $0.095 to $0.185                           | Prompt-following, expensive                                                               |
| `rotate`                    | Derive one view (for example flat to edge) at 16 to 128 px                  | about $0.011 at 64 px                      | Cheapest single-view fix, sizes are discrete                                              |
| `inpaint-v3`                | Fill only the body-shaped hole in an existing stowed layer (white mask)     | Pro Flash rung, 5 to 9 gens                | Keeps current placement; still a cut sprite, only patched                                 |
| `create-image-pixen`        | Cheapest item-only draw, `no_background`                                    | about 1 gen per call                       | Best identity on one seed, not trustworthy without review and retry                       |
| `transfer-outfit-v2`        | Put an isolated item onto character frames                                  | about 3x Pro Flash                         | Best side view, middling identity in round 2                                              |

PixelDoll already relies on "Pro Flash draws the south view, then V3 rotates it into 8" for characters
([`app/src/lib/pixellab/routes.ts`](../../../../app/src/lib/pixellab/routes.ts), `CreateCharacterProFlash`),
so the V3 rotation idea is not new machinery, it is the same trick applied to one item sprite. The item
route would need a `generate-8-rotations-v3` request added to `routes.ts` (small, one POST type).

## Ranked options

Ranked by expected quality per dollar, with the cheapest test that could kill each one.

### A. Item-only packed views, pre-baked tilt (recommended)

One Pro Flash text call on a chroma canvas with the held art as a sidecar panel; ask for 2 or 3 views of
the same item (flat face, edge, oblique), full and uncut. Extract with `extractCell`, snap to the held
palette, store 2 to 3 cells, assign per facing (S/N flat, E/W edge, diagonals oblique or squashed flat),
apply a per-facing tilt from a small table, draw behind the body (over it from behind).

- Cost: 6 gens about $0.028 at 4 directions, 9 gens about $0.041 at 8 directions and 128 px. Same as
  today's route, but reusable for every move and every facing, and no holes.
- Wins: keeps the proven identity route; removes the cut by construction; no new depth or mask work; the
  asset becomes body-independent (only length is tied to the body).
- Risks: the model may draw an inventory icon (straight, centered, no perspective) unless the prompt says
  otherwise; thin edge views break at small sizes; the tilt table must be authored or derived.
- Free test first: compose the existing held sword art behind the body at the back joint in S/E/N with
  a hand-applied tilt and look at how much shows in profile. If a flat sprite reads badly in profile,
  option A needs a dedicated edge view (it already has one) and option C is weak.

### B. Item-only one master, V3 camera rotation

Generate one upright master (Prompt 2 below, about $0.028) or reuse the held art, then
`generate-8-rotations-v3` for 8 isolated azimuths (about $0.034), then apply the tilt per facing and
compose as A.

- Cost: about $0.06 total, one or two calls, independent of body size and direction count.
- Wins: real camera rotation per facing (correct edge and oblique silhouettes, no guessing), one master
  to keep consistent; no prompt can break a shoulder because no body is involved.
- Risks: V3 rotation on a very thin object may invent or drop pixels (PixelLab documents this endpoint
  for characters and objects; a 2 to 4 px blade edge is untested); the result is still per-facing,
  so the tilt table and pivot table are needed; one extra endpoint to wire.
- Test: run it once on the bench sword, compare 8 views against the held art with the existing
  `shapeIoU`, `length` and palette metrics from `live-tests-2`. Cheap enough to try on two shapes
  (sword, shield).

### C. One master plus offline cleanEdge/RotSprite

One generation for the upright master, then rotate it in the browser at pack time for each facing.

- Cost: about $0.028 once per item, zero per facing.
- Wins: cheapest by far; deterministic; the tilt and the edge approximation are the same operation; works
  offline and can be unit tested.
- Risks: in-plane rotation cannot create the edge view, so a flat master shows as a plank in profile
  wherever it sticks out behind the back; 30 to 45 degree tilts on a long blade produce 1 to 2 px
  stair-steps that need manual cleanup or cleanEdge. Fine for staffs, spears and small daggers, weak for
  swords, wrong for shields and bows.
- Test: free, run it on the held sword art now and composite the result behind the body in all facings
  before spending anything.

### D. Keep the on-body route and inpaint the holes

Generate as today, then `inpaint-v3` with a mask over the body region to invent the hidden parts, or run
the prompt twice and union the results.

- Cost: plus 5 to 9 gens per call, and per facing, so roughly double today's price.
- Wins: keeps the model's excellent placement and scale from round 2 (best live result was 128 px on
  body N); no new placement table.
- Risks: inpainted pixels are guesses and can disagree between facings (different guard, different
  length); the palette snap still applies; the art stays body-specific and cannot be reused; more
  failure surface for the same hole problem if the mask is imperfect.
- Verdict: fallback only, if A and B both fail the visual check.

### E. Keep today's route and bound the motion

Do not follow the back joint for stowed items, or clamp the offset to 2 px, so the holes never move off
the body.

- Cost: zero.
- Wins: ships the current art with no generation risk.
- Risks: it is the exact regression plan v2 was written to avoid (a frozen item through leans and jumps,
  pushback 4), and it contradicts the intent that one stowed look attaches to the back joint for every
  move. Acceptable only as an interim, and only if disclosed.
- Verdict: not a solution to the owner's problem, listed so it is explicitly rejected.

## Challenge: where the idea is right, and where it is not enough

**Right:** generate the item alone. The holes exist only because the body was in the input. Isolating
the item also removes the "sword left in the hand", "wrong shoulder" and "cape redrawn" failures in one
stroke, and makes the stowed asset reusable across moves and bodies.

**Right:** draw it behind the body. That is already the plan and needs no masking.

**Not enough: "once overall" plus a runtime rotate.** A single sprite rotated in-plane cannot produce the
edge-on profile, and rotating pixel art at arbitrary angles at runtime is not acceptable quality in any
engine. The minimum viable set is a flat view and an edge view, with the tilt baked in.

**Not enough: "slightly slanted" as the master.** If the master is drawn already at the back angle, the
azimuth is still missing and the tilt then differs per facing, so the master is wrong for at least two
facings. Generate upright or at the canonical flat pose and do the tilt per facing.

**Not enough: the pivot.** Two views generated separately will not share a pivot. Store a per-item,
per-view origin (grip or scabbard mouth) and put the back joint there; otherwise the item jumps when the
facing changes and wobbles when the joint moves. This is a data-model addition the current plan does not
have (`stow.layer` assumes one cell per facing with the body's padding, `padOf`).

**Not enough: the body silhouette.** With the item behind the body, what the player sees is the part that
sticks out past the silhouette. A short body and a long sword show a lot; a broad cape shows almost
nothing. Placement must be checked per body size (the existing `small`, `detached`, `length` checks
catch part of this) and copied stowed looks must be re-placed, not just re-padded. The current MVP drops
the stowed look on copy, which is consistent with this.

**Mirroring.** Mirrored facings flip a diagonal item, so a hilt over the right shoulder in east goes over
the left in west, as plan v2 already accepts. With whole-item art the mirror is even safer than today
because there are no holes to mirror. Still a known-issue entry.

**Two items.** Whole-item art makes ordering matter more: two uncut sprites overlap in full. Keep the
fixed order from round 2 (off hand under main hand) and the existing per-facing z.

**Art-direction cost.** Rotating a long straight blade by 30 to 40 degrees is the best case for
cleanEdge (lines stay lines) and the worst case for naive rotation (uneven stairs). Budget one manual
touch-up pass per item or accept 1 px jaggies at 48 to 64 px. Shields and bows need real per-facing art
regardless.

**Failure modes to watch in the live test**

1. Inventory-icon look: item drawn straight and centered, no worn perspective. Fix in the prompt ("this
   is gear worn on a back, not an inventory icon").
2. Edge view too thin: 2 px blade that breaks. Draw it at a 10 to 15 degree tilt, or use V3 rotation.
3. Scale drift between views: lengths differing by more than 20 percent. Use the existing `length` gate.
4. Pivot drift: the item slides between facings. Check the grip point against the back joint per view.
5. Flat plank in profile: the flat sprite sticking out behind the back. Check the visible-pixel count in
   profile against today's layer; if it grows by more than about 20 percent, the edge view is mandatory.
6. Palette drift: snap to the held palette, as today, then recheck.
7. Content filter: "against the back" was refused once for the bow; the accepted wording removed it.
   Avoid weapon-on-body phrasing in item-only prompts entirely.

## Concrete prompts

Both use the proven sidecar trick: the held item is pasted as the last panel, and the output keeps the
input canvas.

### Prompt 1: item-only views (option A)

Canvas: three 64 px chroma-green panels plus a fourth panel with the cropped held art. Pro Flash
`method: "text"`, `no_background: true`, seed 7, 11, 23.

> The first three panels are plain bright green background panels. The last panel (far right) shows a
> sword. Draw that exact sword three times, once in each of the first three panels, with nothing else in
> the panel. Copy its shape, parts, colors, length and pixel size exactly; do not design a different one
> and do not add a scabbard, strap, hand or character.
>
> Panel 1: the sword standing upright, flat face toward the viewer, tip down, hilt at the top.
> Panel 2: the same sword turned ninety degrees around its long axis, so the viewer sees the narrow
> edge of the blade: a thin upright line of the same length with the same guard and pommel.
> Panel 3: the same sword seen from three-quarters, flat face partly toward the viewer, upright.
>
> All three are the same object at the same scale. Center each one in its panel with a little empty
> green margin on every side. These are pieces of equipment to be worn on a character's back, not
> inventory icons, but draw only the item. The bright green is a chroma key: keep it out of the item,
> keep the background flat and pure, and preserve a transparent background.

### Prompt 2: one upright master (options B and C)

Canvas: one chroma panel plus the held art panel (do not use `reference_image`; round 2 showed it
drifts identity and flipped a shoulder).

> Draw the sword from the last panel alone, standing perfectly upright on a plain bright green
> background, flat face toward the viewer, tip down, hilt at the top. Copy its shape, parts, colors,
> length and pixel size exactly; do not redesign it. No hand, no character, no scabbard, no strap. One
> object, centered, with empty green margin on every side. This is gear, not an inventory icon, but show
> only the item. The bright green is a chroma key: keep it out of the item and keep the background flat
> and pure.

Guardrails that matter, learned from round 2: at most three subject panels per call (five lost placement
for thin items); avoid the words "against the back" and "strapped" (content filter and body confusion);
always state "same object, same scale, same length" because separate views drift; and keep
`no_background: true` plus the chroma key rather than relying on alpha alone.

## Pipeline to test live

Ordered so each step is cheap and can stop the next.

1. **Free, offline: silhouette test.** Take the bench held sword (and bow, shield), rotate it upright and
   to the per-facing tilt with cleanEdge or RotSprite at pack time, place it at the back joint behind the
   body, and composite S/E/N and the diagonals at 48, 60 and 128 px. Look at visible pixels, plank
   effect, pivot drift. This alone answers whether the tilt approximation is acceptable and costs
   nothing. It also gives the tilt table.
2. **Option A, one item, one call, 3 seeds.** Sword at 64 px, 3 views plus sidecar, 6 gens per call (18
   total, about $0.08). Score: identity (palette distance and palette coverage as in round 2), length
   within 80 to 120 percent of the held art, and a visual check that the edge view is at least 3 px
   wide.
3. **Same call for a shield and a bow** to learn which shapes survive isolation (2 calls, about $0.06).
   Shield should confirm it needs dedicated views; bow tells whether the weak east view improves.
4. **Option B, sword and shield.** `generate-8-rotations-v3` from the master (about $0.07 for both),
   then the same scoring. Compare its edge and oblique views against Prompt 1's.
5. **Composite and follow.** Run the production composition and follow bench (free) with the new
   sprites at the back joint, including a cape and a lean (slash) frame. Pass bar: no holes in any frame,
   visible-pixel count in profile within about 20 percent of today's layer, hilt side correct in every
   facing, and drift no worse than the 1 px already measured.
6. **Only then** decide the route and write the plan change: `stow.layer` holds 2 to 3 view cells plus a
   per-facing tilt and pivot table instead of one cell per facing; generation becomes item-only; depth
   stays as it is.

Pass bars: no holes anywhere; identity palette distance under about 16 after snap; length within 20
percent; hilt side correct per facing; no more than 1 to 2 px pivot drift between views. Fail any of
these and fall back to option D or E with disclosure, never to a quality gate that blocks use (intent).

## Open questions

1. Does a flat sprite behind the body read acceptably in profile at 48 to 60 px, or is a dedicated edge
   view always required? Answered by step 1 for free.
2. How does PixelLab's V3 rotation treat a thin item (2 to 4 px edge)? Untested for items; one call
   answers it.
3. Is one oblique view enough for the diagonals at 8 directions, or does the flat view squashed
   horizontally look better? Compare in step 5.
4. Should the tilt be authored per item class (one-handed, two-handed, bow, shield) or derived from
   shoulder and hip anchors? Deriving it from the same NECK and hip points the back joint uses is
   attractive (no new authoring, follows body fitting), but the strap angle is not the torso axis; test
   the derived angle against hand-placed angles on the bench bodies.
5. Do stowed looks generated item-only still need the body at all for scale, or is the held art's pixel
   length sufficient? The held art is already at the body's scale, so probably yes; confirm with the
   `length` check.
