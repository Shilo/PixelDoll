# Challenge: holstering plan (final review)

Independent review of [README.md](README.md) (the plan), checked against the source at commit 343f14b62 and the
evidence in this folder. Review only: no app file changed, no tests, builds or servers run, no PixelLab credits spent.

Severities: **blocker** (the design does not work as written), **major** (material rework, cost or a visible failure),
**minor** (worth fixing, not decisive).

## Summary

The research is good and the verdict (spend only on a qualification spike first) is right, but the core design claim,
"extra layer roles on the same item, in-hand layers untouched, `canLayerAction` unchanged", is false against today's
code. Three rules treat an item's layers as one unit: completeness (`missingCells`), joint follow (fills any missing
layer) and export omissions. With stow layers that only have peaceful cells, the sword vanishes from every attack, or
follow paints the stowed art onto the swinging hand. Both are fixable with one idea: a per-item **layer set** (hand or
stow) that every one of those rules evaluates separately, and stow cells baked for every non-attack clip instead of
only four moves. The plan should also say plainly that phase 1 already changes the shared runtime (Play mode composes
through it), so it is not "Studio only".

## Findings

### 1. Completeness treats all layers as one, so attacks lose the weapon. **Blocker.**

`missingCells` requires **every** layer of an item to have every cell (`app/src/lib/runtime/paperdoll.js:606-622`:
`!item.layers.every(...)`). Stow layers that exist only for Standing, idle, walk and run make the item incomplete in
every attack clip, so:

- Play mode hides it for the whole clip and facing (`itemComplete` in
  `app/src/studio/experience/presentation.ts:253,358`).
- Export lists it in `export.omissions` for every attack (`playOmissions`, `app/src/lib/export/generic.ts:421-447`),
  and `exportOutfit` then removes it from the outfit in every engine (`paperdoll.js:504-538`), stowed or not.
- The layered-action planner drops it from the action (`actionGearComplete` and `prepareActionSet`,
  `paperdoll.js:1088-1124`), so `canLayerAction` is **not** unchanged.

The plan's "attacks draw in hand" therefore produces the exact empty-handed swing it tries to avoid, and breaks the
unstowed character too.

Fix: make completeness per layer set. `missingCells(..., set)` checks the hand layers (`fg`, `bg`) or the stow layers,
never both. Omissions, `itemComplete`, `actionGearComplete` and the follow gap test use the hand set exactly as today;
the resolver uses "stow set complete for this clip, facing and all its cells" as its condition. No stow omissions are
needed, because an incomplete stow set falls back to hand.

### 2. Joint follow fills the stow layers in attack clips with the hand joint. **Blocker.**

Follow fills, per frame, only the layers that lack art: "only the layers missing this frame follow"
(`app/src/lib/compose/follow.ts:476`). It moves them with the slot's joint (`hand_r`/`hand_l`, turn on by default for
held slots, `follow.ts:42-53`). With stow layers present, every attack frame gets a followed stow cell that rides and
turns with the swinging hand. Then the resolver sees stow cells for the attack, picks the stow look, and draws the
sheathed sword flying beside the hand. The plan's own rule ("attack clips without stow cells draw in hand") never
fires, because follow guarantees there are no such clips.

The plan also says stow layers follow "a derived back point". Follow has one joint per slot, and per-item or per-layer
joint overrides were explicitly rejected (`docs/architecture/joint-follow.md:19-20,32`).

Fix: give follow a second, separate pass for the stow set with its own joint (the derived back point, move only, no
turn) and an explicit clip filter; never let the hand pass touch stow layers. Record the back point as a new
derived follow target in `joint-follow.md` (it is a new joint in effect, so it needs an owner decision against decision
4).

### 3. "Stow cells only for Standing, idle, walk and run" makes the weapon pop into the hand. **Major.**

Every other non-attack clip (jump, custom moves such as sit, dance or cast, States, the rider's clip on a mount) has no
stow cells, so a stowed character's sword jumps into the hand for that clip and back afterwards. Jump in side mode
(Space) does this on every hop. Riding, the most natural stowed case, draws it in hand. This is a visible flicker of the
same kind commit 9565b1031 removed for follow.

Fix: invert the clip rule. Bake stow cells for **every** clip except the ones the manifest already maps to attack roles
(`attack`, `attackUp`, `attackDown` in `export.roles`, `app/src/lib/store/manifest.ts:348`), plus a per-move "draws
weapons" switch defaulting from that role for custom moves and States. Engines keep the plan's simple rule ("has stow
cells for this clip and facing"), because the decision is baked into which cells exist.

### 4. Every engine port assumes exactly two roles. **Major.**

The plan says only the manifest and `setStowed` change. The role is hard-coded in at least these places:

- Unity builds renderer nodes from the fixed list `{ "bg", "fg" }` (`app/src/lib/export/unity.ts:1183-1188`), so
  stow layers get no node and never draw; `RenderStack` finds the layer by role per node (`unity.ts:679`).
- Godot orders ties by `slot_order * 4 + int(role != "bg") * 2 + part` (`app/src/lib/export/godot.ts:613`) and the
  tree rank by `slot * 2 + (role === 'bg' ? 0 : 1)` (`godot.ts:100-101`): four roles collide.
- `compareDraws` returns 1 for both `(stow_bg, stow_fg)` and `(stow_fg, stow_bg)` (`paperdoll.js:465`), an
  inconsistent comparator on equal z and slot.
- Follow picks the held fg/bg pair by `findIndex(role)` (`follow.ts:418-419`), refit and copy branch on role
  (`app/src/lib/equipment/refit.ts:336`, `app/src/lib/equipment/copy.ts:421`), and `ZOverride.layer` is typed
  `'fg' | 'bg'` (`manifest.ts:114-120`). About 40 files compare roles.

None of this is hard, but it is a manifest schema change touching every port, refit, copy and import, not "extra
layers without touching the in-hand layers". Price phase 2 like layered actions, not like `setDirection`.

Fix: list these sites in the plan; use one ordinal per role (`bg 0, fg 1, stow 2`) wherever order is derived.

### 5. Two stow roles are probably one more than needed. **Major (simplicity).**

The live test shows the model draws only what is visible: in south and east the stow layer has 0 to 8 px on the body
and composites identically behind or over it (`live-tests/README.md`, Q4); only north lies over the body. The body
and clothing are below z 80, so no split can put the arm over the blade in north anyway. One `stow` layer with a
per-facing depth (behind the body in front and side views, over it in back views) covers every case the evidence
shows, and halves the new roles, sheets and nodes. The plan's fg/bg pair answers DeepSeek F4 in theory, but nobody
has an extraction rule that would produce the split from a single generated image.

Fix: start with one `stow` role and per-facing `zOverrides` on `layer: 'stow'`. Make phase 0 measure "stow pixels on
the body" per diagonal; add a split (by the Standing body mask, as held items already split) only if a front diagonal
needs it.

### 6. Depth table: workable, but fragile and missing for saved slots. **Minor.**

Over the cape in north is sensible: under a cape fg (z 90) the weapon is invisible from both sides, and a sword
strapped over a cloak is the common look. The resulting order is: south and side views z 4 (ties with cape bg z 4 and
wins by slot order, `app/src/lib/items/slots.ts:84,98-99`, under long hair bg z 5, `slots.ts:92`); north z 95 (over
cape fg 90, under hair fg 110 and head 130). That depends on tie-breaks; write it as an explicit table. Slot
`zOverrides` are stored per character and copied into custom categories (`app/src/studio/slots.ts:515-561`), so saved
characters and custom held categories will not have stow overrides. Derive them from one function (like
`heldBgOverCape`, `slots.ts:64-70`) at load and export instead of storing them.

### 7. Packed-sheet cost does not scale to supported body sizes. **Major.**

Body sizes are 48, 64, 96 and 128 px (`app/src/studio/characterConfig.ts:13`). `edit-image-pro-flash` takes native
sizes only, custom widths up to 256 are beta (`docs/research/pixellab/pixellab_current_capabilities_2026-10.md:59,95`).
Five generated facings of a 96 or 128 px body cannot share one canvas, and the live test already shrank the bow by a
third in 32 px windows. The plan's "about 5 generations; larger bodies quote more" hides that larger and 8-direction
bodies need several calls, which loses the cross-facing consistency that was the reason to pack. Phase 0 must test the
split-call case, not only a 64 px body.

### 8. Policy: the conflict is wider than "packed sheet". **Major.**

AGENTS.md allows `edit-image-pro-flash` "for text-only **worn or rigid** standing items on a single authored facing"
(`AGENTS.md:10`). Held slots are class `held` (`slots.ts:98-99`), so stowed art for a held item is outside the wording
twice: class and packed facings. Owner decision 2 should name both.

### 9. The pass bar is partly unmeasurable and misses the known failures. **Major.**

"Same shoulder in every facing" and "no detached pieces" are measurable (the overlap and component scripts exist).
"Recognizably the held item" and "diagonal depth readable" are not. Missing entirely: south visibility (T1 south is 22
px, a hilt and a gold dot that reads as an antenna in `T1-walk-follow.png`), a lively walk (body A's back point moves 1
px), recolor of the snapped art, a shield, and the split-call case (finding 7).

Fix: numeric bar per item and facing: hilt side equal to the held grip side in 3 of 3 seeds; after the component rule,
one component (or parts within 2 px); main-axis length 80 to 120 percent of the held item's; visible pixels at least N
(propose 30 at 48 px, scaled by area) or the facing is flagged; after palette snap, a recolor of one material changes
the stow and hand layers identically; and one blind owner check per item ("which held item is this?") on a 1x and 3x
sheet. Diagonal readability: owner yes/no on composites at 1x, with stow pixels on the body counted (finding 5).

### 10. Extraction rules are plausible, with two cautions. **Minor.**

"Main component plus parts within 2 px" would have removed every detached fragment in the live tests (11 px east tip,
3 to 4 px specks) but also removes a legitimately separated hilt in south (T3 south is 15 + 4 px, both real). Prefer
"largest component plus parts within 2 px, others flagged" and keep the soft-gate rule: AGENTS.md and the usability
guide make quality gates soft (Keep, Accept as is), so the plan's "reject when visible size is under a minimum" must be
"flag", never discard paid output (`docs/usability-principles.md`, Failures and recovery). Palette snap to the held
item's colors is realistic (mean distance 15 to 44 today) and is what makes recolor exact, but a 27-color held palette
can band a redrawn guard; measure it in phase 0.

### 11. Phase 1 is not Studio-only. **Major.**

Play mode composes through the canonical runtime (`docs/architecture/javascript-runtime.md:57-60`), and findings 1 to
3 all live in `paperdoll.js` and `follow.ts`. Shipping the toggle in Studio before exports would also show a look users
cannot export, which contradicts "Play mode and every export use the same pixels" (`joint-follow.md:25-26`). Fix:
phase 1 = canonical runtime plus Studio plus JavaScript adapters; phase 2 = native ports, contract rows and parity. Or
ship both together.

### 12. Caches and state keys must include the stowed flag. **Minor.**

`composeLayeredAction` caches by clips and outfit only (`paperdoll.js:1192-1199`); `exportOutfit` caches per outfit
(`paperdoll.js:491-536`); Play presentation memoizes per item and clip. All need the flag (or the resolved set) in the
key. The plan does not say whether the flag persists in Studio: make it Experience view state, not saved with the
character, not undoable, not synced.

### 13. UI. **Minor.**

- Z is free today (Play keys: WASD and arrows, Space, 1 to 3, Esc, Backspace, Shift, F, E, comma, period;
  `app/src/studio/experience/WorldStage.svelte:600-634`). It is the AZERTY "up" key and sits next to nothing else used;
  acceptable, but say so.
- One control, not two: Preview and Play are modes of the same Experience, so one "Stow" toggle in its controls is one
  destination (usability guide: one visible action per job in a region). Show it only when a held item is equipped, and
  give touch layouts an on-screen button beside the attack button.
- Item details: "When stowed: On back | Hide | Keep in hand" fits; show "Hidden while stowed" with the priced Add back
  look action when there is no art (DeepSeek section 3). Estimate on the button, per the guide.
- MCP: besides the toggle, the setting and Add back look, `render_frames` and `inspect_item` need the stowed state so an
  AI can review the result (memory: full feature parity).

### 14. Missing scenarios. **Minor unless noted.**

- **8 directions:** untested in every spike; NE and NW are back views (over the body), SE and SW front views. Must be in
  phase 0 with real keypoints (no stored diagonal art with joints exists, `offline-spike/README.md`); creating such a
  body is not in the 40-generation estimate.
- **Mirrored west:** flips the hilt to the other shoulder (visible in `T1-walk-follow.png` row 4). Fine for symmetric
  items; disclose for one-sided straps.
- **Two-handers:** "a second item then hides" is moot: `settleHands` already removes the other hand item
  (`paperdoll.js:226-263`). The real conflict is with back-slot items.
- **Dual wield:** two independently generated stowed swords land on the same shoulder. The placement sentence must
  depend on the slot (main hand right shoulder, off hand left), or they overlap exactly.
- **Bow plus quiver, shield plus sword:** the plan's rules are fine; shield centered under the sword needs the off-hand
  placement sentence from the previous point.
- **Mounts:** with finding 3 fixed, riding shows the stowed look; the rider pass already keeps held items
  (`docs/architecture/mount-seating.md:18`).
- **Custom held categories:** need the derived stow depth (finding 6) and the slot-based placement sentence.
- **Variations and copies:** `create_item_variations` and copy or refit to another character must either carry stow
  layers (refit with the back point) or drop them and fall back to Hide; decide and disclose. Recolor by palette ramps
  works only after the snap (finding 10).
- **Coverage and review:** `item.coverage` is per item, not per layer, so stow cells in walk would count as reviewed
  because the hand walk was. Stow art needs its own review record.
- **Undo and drafts:** Add back look on an accepted item needs a draft lifecycle for just the stow set; Undo restores
  the previous stow set. Cloud sync carries it as item data.
- **Exports:** Aseprite gets stow layers as extra layers that must be hidden by default or the file shows two swords;
  RPG Maker and baked outfits need an explicit "stowed" bake choice or they ignore it (disclose). Size: one extra
  layer per stowable item over every non-attack clip; estimate it in phase 0 from the fixture.

### 15. Is there a cheaper path? **Answer to question 1.**

- A Play-only Hide or Keep in hand toggle without runtime change is not worth shipping: it previews something no export
  can reproduce, every engine can already skip the hand sheets, and the usability guide asks for a control only when a
  default cannot cover the task.
- DeepSeek's B1 (a stowed copy in a custom back category, game swaps slots) ships sooner and needs no runtime change,
  but it duplicates the item, breaks recolor linkage and violates the owner's slot constraint. Keep it rejected.
- Phase 0 is cheap in money (15 generations cost 0.07 USD; 40 to 60 cost about 0.20 to 0.30 USD). The real cost is
  phases 1 and 2. The owner should see that total before approving phase 0, so a pass does not become momentum.

## Verdict

Approve phase 0 only, as the plan says, but not as written: first fix the design (findings 1 to 5, which are free
offline work and change what phase 0 must prove), widen phase 0 to cover diagonals, a larger body, split calls,
recolor, shield and a lively walk, and give it a numeric bar. Do not approve phases 1 and 2 yet; their cost is closer
to layered actions than the plan suggests.

## Recommended plan edits

1. Replace "extra layers ... without touching the in-hand layers" with a **layer set** model: hand set (`fg`, `bg`)
   and stow set; `missingCells`, `itemComplete`, omissions, `actionGearComplete` and follow evaluate one set; state
   that `canLayerAction` gains the set (finding 1).
2. Start with **one** `stow` role with per-facing z; add a stow fg/bg split only if phase 0 shows on-body pixels in a
   front diagonal (finding 5).
3. Invert the clip rule: stow cells for every clip except attack roles and moves marked "draws weapons"; drop the
   "peaceful States later" item (finding 3).
4. Add a separate follow pass for the stow set (derived back point, move only, clip filter) and an owner decision on
   the derived joint versus joint-follow decision 4 (finding 2).
5. List the two-role assumptions in every port and the ordinal fix; reprice phase 2 near layered actions (finding 4).
6. Write the depth table explicitly and derive stow overrides at load and export, not in saved slots (finding 6).
7. Phase 1 = canonical runtime plus Studio plus JavaScript adapters; phase 2 = native ports (finding 11).
8. Owner decision 2: name both conflicts (held class and packed facings) (finding 8).
9. Phase 0: add an 8-direction body with stored keypoints and its cost, a 96 or 128 px body (split calls), a shield, a
   lively walk, recolor after snap and dual-wield placement; replace the pass bar with the numeric bar in finding 9;
   reprice (likely 50 to 70 generations).
10. Change "reject" to "flag" for size and shoulder checks; the component rule keeps parts within 2 px and flags the
    rest (finding 10).
11. One Stow toggle in the Experience controls (all modes), touch button, Z key; Experience view state, not saved;
    MCP `render_frames` and `inspect_item` take the stowed state (findings 12, 13).
12. Add the missing scenarios from finding 14 to Conflicts and rules: dual-wield placement by slot, two-handers moot,
    stow coverage, variations and copies, Aseprite layer visibility, RPG Maker and baked outfits disclosure.
13. Put the estimated total effort of phases 1 and 2 next to owner decision 1.
