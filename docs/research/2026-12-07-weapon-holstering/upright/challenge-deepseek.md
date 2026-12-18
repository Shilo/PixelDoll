# Upright stowed look: challenge to phase 1

Date: 2026-12-08. Author: review sub-agent (DeepSeek). Scope: phase 1 review only. No PixelLab calls, tests, builds or
servers. I read `phase1.md`, `research-deepseek.md`, the images and JSON under `upright/live` and `upright/offline`, the
ledger, `app/src/lib/items/stow-generate.ts`, `app/src/lib/compose/stow.ts` and the stow UI path.

## Verdict

The core direction is right and the route should replace today's generation step. Keep the stored-cell model: one
Standing cell per drawn facing, pre-placed, move-only follow, today's depth table. My earlier "per-view pivot" worry does
not apply to this model; phase 1's rebuttal is correct.

Four things in phase 1 are not supported by its own evidence, or are understated:

1. **`generate-8-rotations-v3` does not give a thin item its azimuth views.** I measured the eight T6 sword frames: every
   frame is 8 to 9 px wide, 34 px long, one part. The model only re-shaded a frontal sword. The shield does rotate (widths
   27, 25, 10, 23, 27, 20, 9, 24 across the eight frames, two mirrored edges). So V3 is a view generator for solids, not
   for blades, bows or staffs. Phase 1's "the item faces away, facing F uses view F + 180" is plausible for the sequence it
   observed on the shield, but the edge claim is wrong for the item class that needs it most.
2. **The good side-view numbers in `composite.json` came from T4, not V3.** `scripts/composite.ts` sets `side:
"T4-sword-side-s7"` and `side: "T4-shield-side-s7"`; the V3 frames were never composited (phase 1 says so for the
   diagonals but not for the sides). The recommended pipeline as written would not reproduce those composites.
3. **"Needs no runtime, engine or export change" is not true.** The bake must place a whole item that can extend above the
   head, outside the rig cell and outside the held layer's 16 px pad (`padOf`). That means a stow layer with its own,
   larger, symmetric cell and pivot, placement and checks in that frame, and a larger `bakedFrame` for the character
   (exports and the Stage use it). None of that is large, but it is not zero and it changes stored cells.
4. **"Keep everything downstream" is understated.** `extractCell` is chroma against the body and cannot be reused as is;
   `stowChecks` runs in rig-cell space; `recheckStow` inverts the held frame; "Draw missing views" and `mergeStow` assume
   per-facing re-draws that the new one-master route makes economically pointless; provenance now spans two calls where
   only the second stores cells. Also the ledger quotes the V3 call at `cost_if_paid` 0.018 to 0.027 USD, which is about
   four to six Pro Flash generations' worth of dollars, not one sixth. The generation count is honest on a subscription
   quota; the dollar estimate is not.

I do not recommend a second user-facing route. Keep the old implementation in git and in the tests until the free
composites below pass, then replace it. If the new bake fails a facing, leave that facing missing as today; never fall
back to the holey art silently.

## Where the evidence is thin

- One seed per shape except the sword (7 and 11 agree), one item design per shape, three bodies (48, about 96 and 128
  px). The 72 generations mostly prove the master call; the load-bearing V3 step has two calls.
- Not tested at all: dagger, staff, spear, two-handed axe, any item longer than about 0.6 body height, 32 to 48 px
  characters with the new route, left-hand non-shield items, the joint-less demo rig, and two items stowed together.
- The 8-direction claim rests on the five drawn facings of body B with the flat view on diagonals. The V3 diagonals (and
  their mapping) are uncomposited.
- The public API was not compared with the local one; only the local proxy's cost reporting is known.
- The sample sizes are adequate for "the model can draw a whole upright item from a sidecar", which is the main claim.
  They are not adequate for "the placement rule and the view mapping generalize".

## Placement rule: keep the idea, fix the cases

The rule (top end 1 px outside the hand-side shoulder, 0.3 x length above it; profile views center the item column on the
back edge at the back joint row; mirror flips) is a good default for a one-handed blade. It has concrete failure cases:

- **Shields are special-cased in the spike but not in the design.** `composite.ts` centers the shield on the back
  (`b0.x - spr.w / 2`, `b0.y - spr.h / 2`), while phase 1 describes only the shoulder rule. The shield's "top end" is a
  rim, so the shoulder rule would move it off center. Keep an explicit centered branch for wide items, or the design will
  contradict the only good shield composite.
- **Long items.** The 0.3 x length offset grows with the item. A staff or spear of 1.0 to 1.2 body height would put its
  top 0.3 to 0.36 body above the shoulder (above the head) and its bottom 0.7 to 0.84 body below the shoulder (below the
  feet). No tested item exceeds about 0.6 body height, so this is unproven. Clamp the above-shoulder offset (for example
  `min(0.3 * L, 0.15 * bodyHeight)`), anchor over-long items at the back joint center, and always flag clipping.
- **Joint-less rigs.** The joint-less demo rig has no joints; the bake needs a shoulder at generation time, not only
  the runtime outline fallback. Define the bake fallback (top of the torso band on the hand side) and set `approximate`,
  or stowed looks cannot be generated on those rigs at all.
- **Two stowed items.** With whole art, the sword and shield overlap fully from behind. The composite never tested both.
  Decide the order explicitly (shield outside the sword, because its face points outward) and the offsets (sword on the
  main-hand shoulder, shield centered). Today's accidental order by layer z may put the sword through the shield face.
- **Off-hand side.** Only right-hand items (sword, axe, bow) and a centered left-hand shield were composited. The left
  shoulder and the mirrored sign were not exercised.
- **The pad.** Placement in rig-cell space clips items whose top leaves the cell (`finishStow`, `onFrame`,
  `recheckStow`). Use a stow-only pad grown symmetrically around the rig cell (the mirrored-row export requires it;
  `centeredMirrorFrame`), cap it, and flag what does not fit. Do not grow the held layer's canvas: that would change the
  held art, its pivot and its exports.
- **Axe orientation.** `T1-axe` was drawn head down ("handle end at the top, axe head at the bottom"). In `zoom-A2` the
  head sits at the hip and the bare haft above the shoulder; it reads as a tool on the belt. Carried axes usually hang
  head up at the shoulder. Head up is one more generation and a per-shape `{upright}` line, and it removes the head from
  the swinging hand's zone. I would change it; phase 1 chose the harder-reading orientation on one sample.

## The V3 step

- **Mapping.** The frame order is undocumented. The T6 shield already gives the sequence for a solid: full front, front
  3/4, one edge, back 3/4, back, other back 3/4, other edge, other front 3/4, and the two edges put the boss on opposite
  sides (measured). Write the mapping down once from these frames and test it, including which edge belongs to east and
  which to west. Do not assume "F + 180" without a labeled asymmetric item.
- **Thin items.** For blades and bows, V3 adds nothing over the master. That is acceptable only if the free composite of
  the actual V3 frames in profile shows the flat blade hidden behind the body and cape. The existing side composites
  cannot answer that because they used T4. If the plank shows, add the T4 edge call (5 generations, priced in
  generations, palette distance 14.6 on the sword) or accept the disclosed compromise; do not claim an edge V3 does not
  draw.
- **Graceful failure.** The master is itself a usable front view. If the V3 call fails, keep the master as the front and
  back cell for symmetric items and mark only the views that needed V3 missing. Today one failed call loses only its
  group; the new route as written loses everything when the second call fails.
- **Output size.** V3 accepts up to 256 px, but the output canvas behavior for a non-square or large master is
  undocumented, and the only samples were 64x64 inputs. Confirm with one master from the 128 px class (the 152x76
  nsword), otherwise a long item may be resampled or cropped.

## Palette, checks, UI, exports

- **Palette snap:** keep it; it is what makes exact-ramp recolor work. Note that the master invents the hidden grip's
  colors (axe 47 colors out vs 22, bow 34 vs 21) and the snap flattens them to the visible ramp. That is acceptable, but
  measure it after snap on the bow and axe, not only the mean before snap.
- **Sidecar scale bug for long items:** `stowReference` scales held art taller than the frame down to the frame
  (`stow-generate.ts` line 249). A spear on its padded canvas is taller than the body cell, so the master and the bake
  would be systematically short. Use the full held scale and size the master canvas to it, or the `length` check will
  flag every long item for the wrong reason.
- **Checks:**
  - Drop `side` (placement is computed) and `small` (the whole item is never a speck). Remove them from `StowCheck` and
    every locale.
  - Keep `detached` (it now catches master fragments and stray specks), `palette`.
  - Keep `length` and run it on every facing, not only the back views; widen nothing yet. Expect the master at about
    1.05 of the held art because the hidden grip is restored.
  - Add `frame` (item clipped by the pad), `flat` (a side view wider than, say, 0.8 of the front view; this is the check
    that would have caught the V3 sword) and, optionally, `axis` (master off vertical beyond about 8 degrees).
- **User-visible:**
  - Price: 7 generations for any rig, against about 11 today at 4 directions and 15 to 18 at 8. Good. Add the V3 call to
    `planStow` and show one Activity entry per call; the V3 call reports USD and has no quote endpoint (the ledger quote
    is 0), so it stays an estimate.
  - "Draw missing views": with one master per draw it is no longer cheaper, and mixing a second master's facings into a
    first look produces a stitched item. Remove the partial-draw button and `mergeStow`'s partial path, or store the
    master and views first. This is the main downstream behavior phase 1 missed.
  - Flags will be fewer, but the front view shows almost nothing (only the hilt at the shoulder in the composites). That
    is correct for a back item but is a visible change from today's diagonal over the cape. The section's per-facing
    previews disclose it; do not add a popup.
  - Redraw now redraws the item design, not only its placement. Same as today's Redraw with a new seed, so acceptable, but
    the copy should not promise "same item".
- **Exports and MCP:** no manifest shape change, and `layer.cell`/`pivot` already support a bigger stow canvas. But
  `bakedFrame` unions every item layer, so the stow layer's larger cell enlarges the exported frame and the Stage for
  every character that has the item, equipped or not. Keep the pad as small as the item allows and verify one export.
  MCP reads the same manifest, so no protocol change.
- **Provenance:** two calls, one set of cells. Give the master receipt the produced cells it actually contributed (or
  mark it an intermediate) so `mergeStow` and the Activity cost stay truthful.
- **Extraction:** a new item-only extraction is needed (opaque parts, largest plus near, tie-break by verticality or by
  the reference box). `extractCell`'s key and band logic does not apply. Phase 1's "keep extraction" is wrong.

## Ordering: agree

I agree with the order: free offline spikes first, then the master tests, then V3, then composites, then the decision. I
also agree with rejecting the packed-views camera call, the diagonal master, the character reference and the
row-bridged held art. I agree with "one route, not two" as a user-facing product decision; I disagree with using that to
skip the fallback and plumbing work above.

## Cheap tests worth running next (in order)

| #   | Test                                                                                                                             | Cost                |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | Composite the actual T6 sword and shield frames across all eight facings on body B, cape included; compare with the T4 side rows | free                |
| 2   | Place a 1.2-body staff, a 0.3-body dagger and a 32 px scaled sword/axe with the rule on the bench bodies; find the clamp and pad | free                |
| 3   | Stow a sword and a shield together on the back in all facings; check overlap, order and the front silhouettes                    | free                |
| 4   | Bake on the joint-less demo rig with the outline shoulder fallback; check `approximate` and no clipping                          | free                |
| 5   | V3 on the existing 152x76 nsword master: output canvas size, length retention, whether 128 px-class art survives                 | 1 gen (about $0.03) |
| 6   | V3 on one asymmetric axe with the head up (if head up is adopted): head side, edge mapping, mirrored facings                     | 1 gen (about $0.03) |
| 7   | T1 axe master with the head up, if the owner wants to see it before the change                                                   | 5 to 6 gens         |
| 8   | One end-to-end tiny run (32 to 48 px body): master + V3 + bake, because the smallest class is entirely untested                  | 6 to 7 gens         |

Tests 1 to 4 are free and should gate the implementation. Test 5 is the only one I would call mandatory before coding
the V3 step. Tests 7 and 8 can run during implementation on real items; if 32 px characters matter for launch, do 8
before calling the route done.

## Bottom line

Replace the generation step with the master plus V3, keep the stored-cell/placement-at-bake model and today's depth,
and build the stow-only pad, extraction, checks, provenance and partial-draw removal around it. Correct the V3 claim
(no edge for thin items; verify in profile before paying for T4), encode the view mapping from the T6 shield, fix the
shield-centered, long-item, joint-less and two-item cases, and switch the axe to head up. Spend the next generations on
V3 and the untested classes, not on more masters; the master call is the part phase 1 proved.
