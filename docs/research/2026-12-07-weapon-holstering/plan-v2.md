# Stow held items: plan v2

Status: implemented (MVP); see [implementation-log.md](implementation-log.md) for what was built and what changed from
this plan. Date: 2026-12-07. Replaces the "Proposed design" and "Phases" sections of the [v1 plan](README.md) within the
owner's decisions on v1 (listed below). Line numbers are as of commit 343f14b62.

Updated after [live-tests-2/](live-tests-2/README.md) (150 generations, 0.86 USD): the generation route, the back joint
for capes and the reference question are now settled by evidence (see "Generation route" and "Open questions").

## Owner decisions this plan builds on

1. Paid testing is approved and any PixelLab model may be used for this feature.
2. A held item with no stowed art is hidden while stowed.
3. A stowed item draws over the back slot (cape) when seen from behind.
4. A derived back joint (from NECK and the hip midpoint) is approved, for stowed items and for the back slot's joint
   follow.
5. Stowing is one plain toggle: on shows stowed art (or hides), off shows hand art. No per-frame special casing in the
   runtime. intent.md round 2 made attacking draw the weapon (`playRole` attack roles unstowed); round 5 reverted that:
   Stow is independent of combat, so no runtime call and no Studio Play attack changes it.
6. No quality gate blocks use; checks only flag. Users regenerate or fix art in the Image Editor.
7. Send the held item's art as a reference image (or use Pro instead of Pro Flash) for identity.
8. MVP art: one stowed Standing frame per facing, which attaches to the back joint and moves with it in every move
   (built in, move only). No per-move stow generation yet; leave room for it.
9. The stow target is modular and data driven (back now; waist, hip or leg later as data plus art).

## The idea in one paragraph

A held item may carry one extra art layer, its **stowed look**: one Standing cell per facing drawn on the back. It lives
in a new field on the item, outside `item.layers`, so every rule that reads an item's layers today (completeness,
coverage, omissions, joint follow, refit, copy) keeps working untouched. A pure view (like `followView`) turns that one
cell per facing into a full layer for every move by moving it with the derived back joint, and publishes it as a
variant item `<item>@stowed`. The runtime gets one flag: while stowed, a held slot draws its item's stowed variant, or
nothing if there is none. Studio Play and every export use that same variant and that same rule, so engines only read
ordinary cells and pick a different item id per slot.

## Why no per-frame logic is needed

The runtime decides once per equipped item, from two facts that do not change from frame to frame: is the doll stowed,
and does this item have a stowed look. It never looks at the move. That works because the stowed look exists for every
move and facing: it is one Standing drawing carried along by the back joint, so walk, run, jump, attack, States and
riding all have it. v1 needed a clip rule only because it tried to draw the weapon in hand during attacks; once
"attack while stowed" is the game's choice, nothing is left to decide per frame. If the game attacks while stowed, the
doll swings empty handed with the weapon on its back, which is exactly what the game asked for. A game that wants the
usual "attacking draws the weapon" calls `setStowed(false)` before the attack, one line in its own code, as Studio Play
does. Where a move has no joints to follow (an old State), the stowed variant is missing there and is hidden by the
same omission rule every item already has.

## Data model

### On the item (saved)

```ts
interface Item {
  // ...existing fields
  /** Held items: the look drawn instead of the hand art while the character is stowed. */
  stow?: ItemStow;
}
interface ItemStow {
  target: StowTargetId; // 'back' only, for now
  /** One layer; cells only in each drawn facing's Standing clip, cell 0. Padded canvas like held art (padOf). */
  layer: Layer;
  /** Facings whose checks flagged something, with the reasons. Shown as "Needs a look"; never blocks. */
  checks?: Partial<Record<DirectionName, StowCheck[]>>;
  provenance: Provenance[];
}
type StowCheck = "side" | "detached" | "small" | "length" | "palette";
```

- **Why a field and not more layers.** v1's blockers all came from stow layers sitting in `item.layers`:
  `missingCells` requires every layer of an item (`app/src/lib/runtime/paperdoll.js:606-622`), joint follow fills any
  missing layer with the hand joint (`app/src/lib/compose/follow.ts:476`), omissions are per item id, and about 40 files
  compare roles. A separate field is invisible to all of them by default; only new code reads it.
- **Cost of a field outside `layers`.** Loaders list image hashes by walking `item.layers` explicitly (for example
  `app/src/lib/store/project.ts:204`, `app/src/lib/store/import.ts:586`), so a stow cell would not load or import. Fix
  once: add a shared `itemArtHashes(item)` (layers, `dressed`, `stow.layer`) and use it at each walk (project load,
  import, backup, recently deleted, sync, artwork). Garbage collection already walks deeply (`blobReferences`,
  `app/src/lib/store/incompatible.ts:63`), so stow blobs are kept. This is the main hidden cost of the MVP; the
  implementer greps every `.layers` walk in `app/src/lib/store`, `lib/sync` and `lib/export` and lists them in the PR.
- **Coverage, drafts, review.** None. The stowed look is written whole when its generation lands (decision 6: nothing
  to approve before use). A facing whose generation failed simply has no cell, so that facing hides while stowed, by
  the ordinary omission rule. While a generation runs, the item details show it as generating (Activity lists the job).
- **Undo.** Generate, regenerate, remove and Image Editor edits are ordinary item edits on the Studio undo stack.
  Regenerate replaces the whole stowed look; Undo restores the previous one. No draft lifecycle (v1 had one).
- **Cloud sync and backups.** `stow` is item JSON plus blobs; it travels with the item once the hash walk above is
  shared.
- **Copies and variations.** Duplicating an item on the same character keeps the stowed look. Copying or refitting to
  another character drops it in the MVP (the copy hides while stowed) and the copy notice says so; moving it by the back
  joint between bodies is a later step. Item variations (new designs) start without one, because the design differs.
- **Recolor.** The generated pixels are snapped to the held item's palette before saving, so the item's material ramps
  recolor the stowed look exactly like the hand art (one recolor, both looks). The live tests measured a mean distance
  of 15 to 44 from the held palette, so snapping is real work; flag `palette` when the mean snap error is above a
  threshold set from live-tests-2, and let the user fix it in the Image Editor. Own ramps for the stowed look were
  rejected: they need a material mapping per layer and break "recolor the sword once".
- **Mirrors.** Drawn facings are generated; mirrored facings flip, as the character's do. A hilt over the right shoulder
  in east is over the left in west. Accepted and listed in `docs/known-issues.md`.
- **Body changes.** The stowed look follows the owner's body rules (`baseHash`): drawn for an earlier body, it is stale
  like the item. With body fitting, each fitted projection follows its own back joint, for free.
- **Slot fields.** None in the MVP. Held slots (class `held`, including custom held categories) can stow; the target
  defaults to `back`. A per-slot default target (`Slot.stowTarget`) is added only with the second target.

### The stow target table (code, not saved)

```ts
export const STOW_TARGETS = {
  back: {
    joint: "back", // derived, see "Back joint"
    role: "stow_back", // layer role in views and exports
    /** Prompt placement by hand side (handSide), so custom held categories work. */
    placement: {
      right:
        "strapped diagonally on the back, hilt or top end up behind the right shoulder",
      left: "strapped on the back, top end behind the left shoulder; a shield sits centered on the back",
    },
    /** Depth per facing, derived into slot zOverrides for `role` at view and export time. */
    depth: {
      over: ["north", "north-east", "north-west"],
      overZ: 95,
      underZ: 5,
    },
  },
} as const;
```

Adding `waist` later is one more row (joint `hip`, role `stow_waist`, its placement and depth) plus generated art. The
row also leaves room for a later `turn` option (follow mode) and for per-move drawn frames (below).

## Back joint

- **Definition.** `back = NECK + 0.35 * (hipMid - NECK)`, with `hipMid` the midpoint of LEFT HIP and RIGHT HIP (the
  fraction the live walk follow used). Same kind rule as today's `jointPair` (`follow.ts:129`): when patch-tracked
  `neck` and `hip` anchors exist in both cells use them, else observed keypoints, never mixed. Mirrored facings reflect
  their source as other joints do. Its turn bone (unused while move only) is the hip midpoint to NECK, as for `neck`.
- **It is derived, not stored.** It is not an `AnchorId`: generation, sharing, tracking (`PATCH_R`) and
  `ANCHOR_LABELS` stay as they are (joint-follow decision 4 kept that blast radius small). Follow gets a
  `FollowJoint = AnchorId | 'back'` and computes `back` from the two anchors. Custom categories' "Moves with" picker
  gains "Back".
- **Only the motion matters.** Follow is move only, so the art moves by `round(target) - round(source)` of the point;
  the point's exact place on the body never shows. The fraction only changes how much torso lean (attack, jump crouch,
  sitting States) carries into the item.
- **Back slot.** `followJoint` returns `back` for slots whose profile is `back` (built in and custom copies). Saved
  characters need no migration: followed pixels are never stored, so the change applies on next load. Drawn frames are
  never touched, so a cape dressed on every move looks exactly as before; only followed frames (moves added after the
  cape, States) move with the new point. Exports of those frames change on re-export.
- **Evidence before switching the back slot (free).** Rerun `scripts/follow-bench.ts` on the bench capes and cloaks
  (and any backpack or quiver case) with `neck` and with `back` at fractions 0.25, 0.35 and 0.5, walk and slash.
  Today's numbers for capes on `neck`: IoU 0.46 to 0.98, mean error 0.2 to 4.2 px, worst 9.6 px
  (`docs/architecture/joint-follow.md`). Switch if the mean error is no worse by more than 0.5 px and the worst no worse
  by more than 1 px; pick one fraction for both uses. If capes clearly lose, see Pushback 2.

## Composition (Studio and export share one view)

`stowView(project)`: pure, memoized by project identity, run after body fitting and `followView`. For every held item
with a stowed look:

1. Add a variant item `<item>@stowed` to the view's manifest: `variantOf: <item>`, `stowed: true`, the owner's slot and
   `materials`, one layer with the target's role (`stow_back`).
2. Fill that layer for every clip and facing by moving the Standing cell with the back joint, reusing `jointPair`,
   `followPixels` and `cachedPixels` (`follow.ts:187-223`): nearest neighbor exact copies, so recolor stays exact.
   Drawn cells win, so per-move stowed frames later need no new code: they are simply stored in `stow.layer` for that
   clip. All or nothing per clip and facing, as follow does: no joint in one frame keeps that facing missing.
3. Add the target's derived depth to each held slot in the view: `{ layer: 'stow_back', z, dir }` for every facing
   (95 over, 5 under). Never stored in saved slots (custom held categories copy saved overrides,
   `app/src/studio/slots.ts:515-561`), always derived, like `heldBgOverCape` (`app/src/lib/items/slots.ts:62-70`).
4. Reuse follow's `clipped` and `body` checks per followed frame; they feed "Needs a look", never hiding anything.

Studio Play builds its presentation through the view (as it does through `followView`,
`app/src/studio/experience/presentation.ts:169-174`) and passes the Experience's stowed flag to the runtime. Export
materializes the view (as `materializeFollow` does, `follow.ts:636`) after follow and before tuck variants, so sheets,
omissions, action layers and notes all see ordinary cells. Implementer note: Studio presentation has not seen variant
items before (tuck variants are export only); audit presentation code that iterates `m.items` (hidden-items notice,
thumbnails, cast) so `@stowed` variants are not counted as gear.

## Runtime

- **API, every engine:** `setStowed(on)` and `isStowed()` (Godot `set_stowed` / `is_stowed`, Unity `SetStowed` /
  `IsStowed`, GDevelop an action and a condition). Default off. `equip`, `play`, `playRole` and `playAction` are
  unchanged. Equipment changes never touch the flag.
- **The one rule,** in `shownItems` (`paperdoll.js:285-306`): when stowed and the item's slot is class `held`, return
  its `stowed: true` variant, or drop the item when it has none. Otherwise today's tuck variant rule (a stowed variant
  has no covers, so it never wins that rule). Hides, two-handed rules and `settleHands` read equipment, not shown
  items, so they are unchanged: a stowed two-hander still hides the off hand.
- **Callers take the flag:** `drawList`, `exportOutfit` (its cache key gains the flag), `prepareActionSet` and
  `canExportLayerAction` (DeepSeek F2 listed them). Omissions keep working: export already writes rows for variant ids
  (`playOmissions`, `app/src/lib/export/generic.ts:421-447`), and `exportOutfit` matches the shown id.
- **Layered actions while stowed:** the shown variant has cells for the attack clip, so the planner accepts it and the
  weapon stays on the back during the swing. The game's choice, documented next to the layering rule in
  `docs/architecture/javascript-runtime.md`.
- **Comparator:** give roles an ordinal (`bg` 0, `fg` 1, any other role 2) in `compareDraws` (`paperdoll.js:459-467`),
  Godot's order and tree rank (`godot.ts:100-101,613`) and Unity's sort, so the order stays total. A stowed variant
  and its owner never draw together, so this changes no picture; it removes an inconsistent comparator.

## Manifest shapes compared

| Shape                                                                        | Runtime and engines                                                                                                                                                                    | Verdict                                                                                                |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A. Stow layers on the owner item (role `stow_back` in `item.layers`)         | Every completeness, omission, follow, gear check and port must evaluate two layer sets; omissions cannot say "hand drawn, stow missing" because rows are per item; about 40 role sites | Rejected: v1's blockers, now in six engines                                                            |
| **B. Variant item `<item>@stowed` (`variantOf`, `stowed: true`), one layer** | `shownItems` / `Shown` / `_shown_in` gain one condition and a setter; omissions, completeness and sheets unchanged by id; depth via derived slot overrides on the new role             | **Chosen**: reuses the tuck variant precedent (manifest-spec invariant 11) and the per-slot draw nodes |
| C. A separate `export.stowed` table with its own sheets, outside items       | A new draw path in every engine: sheets, depth, recolor and omissions all duplicated                                                                                                   | Rejected                                                                                               |

Shape B's engine impact, the minimum for parity:

- JavaScript runtime and adapters (web, Phaser 3/4, Phaser AE, GDevelop): the rule and the setter.
- Godot: `_shown_in` (`godot.ts:899`) gains the rule, `set_stowed` / `is_stowed`, role ordinal. Nodes are already one
  per (slot, role) that any item uses (`godot.ts:53-75`), so a `main_hand_stow_back` node appears by itself; `_z`
  compares roles as strings (`godot.ts:874`), so derived overrides work as is.
- Unity: `Shown` (`unity.ts:776`) gains the rule, the setter and getter, role ordinal, and the node loop builds nodes for
  the roles present in the data instead of the fixed `{ "bg", "fg" }` (`unity.ts:1183`). `Z` compares roles as strings
  (`unity.ts:760-772`).
- `ZOverride.layer` widens from `'fg' | 'bg'` to a string (`manifest.ts:114-120`); manifest-spec gains `stowed` on
  variants and the role; runtime revision bump per engine, contract table row, native verifier cases and digests
  (`javascript-runtime.md:250-316`).
- Until a port has the rule, its doll simply never selects the variant (0 covers never wins), so an older or partial
  port shows the hand look, never two swords.
- No live API: Aseprite gets the stowed variant as extra layers, hidden by default. RPG Maker and baked outfits export
  the hand look; export notes say so. Notes also name stowed looks hidden in some moves (no joints there) and flagged
  facings.
- Size: one extra layer per item with a stowed look, over every clip and facing.

## Depth per facing (target `back`)

| Facing                   | Stowed z | Result                                                                                  |
| ------------------------ | -------: | --------------------------------------------------------------------------------------- |
| South, south-east, -west |        5 | Under the body (10); over cape bg (4); ties hair bg (5) and wins by slot order          |
| East, west               |        5 | Under the body and the near arm; under cape fg (90): see open question 3                |
| North, north-east, -west |       95 | Over the body and over the cape fg (90, decision 3); under hair fg (110) and head (130) |

- Main and off hand both stowed: equal z, so slot order puts main hand over off hand (no near-hand overrides exist for
  the stow role). A sword over a shield centered on the back, and a bow over a quiver (95 over 90), both read right.
- Dual wield: the placement sentence depends on hand side (right shoulder for the right hand, left for the left), so two
  swords cross instead of overlapping exactly.
- Two-handers: nothing new; `settleHands` already empties the other hand.
- The live tests showed the model draws only what is visible in front and side views (0 to 8 px on the body), so one
  layer with one z per facing is enough. A front diagonal split is added only if a test shows stow pixels on the body
  there.

## Studio UI (all strings localized)

- **Stow toggle.** One toggle in the Experience controls, shared by Preview and Play, shown only when a held item is
  equipped. Touch: a button beside the attack button in Play and in the preview controls; `aria-pressed`. Keyboard:
  **R** (free today, `WorldStage.svelte:600-634`, same key on QWERTY, AZERTY and QWERTZ, and the common "ready weapon"
  key). Z is rejected: it is "up" for AZERTY players. View state only: not saved, not undoable, not synced, not part of
  outfits or thumbnails.
- **Play policy.** Attacking (E or the attack button) never changes Stow: the attack plays with the held item put away
  (round 5; round 2 had it unstow). No timer. Preview mode never changes it either.
- **Equip while stowed.** The flag stays. An item without a stowed look is hidden; the existing hidden-items notice
  lists it as "Hidden while stowed" with a Draw action, so the user is never left wondering where it went.
- **Item details, held items: "Stowed look".** Without one: a short line ("Hidden while stowed") and **Add stowed look**
  with the estimate on the button, carried through any connection step. With one: a preview per facing, the "Needs a
  look" checks, **Regenerate** (priced), **Edit image** per facing (opens the Image Editor on that cell, as the recent
  context-menu action does), **Remove** (undoable).
- **MCP parity.** `create_stowed_look` (priced, through the budget flow, returns checks) and `remove_stowed_look`;
  `inspect_item` reports the stowed look and its checks; `render_frames` and `inspect_character` take `stowed: true`.
  Undo uses the existing tool.

## Generation route (chosen by live-tests-2)

- **Route:** Pro Flash `edit-image-pro-flash`, `method: "text"`, `no_background: true`, on the chroma copy of the
  character's Standing, with the held item's own art pasted as an extra panel on the right of the edited canvas
  ("sidecar"). The full prompt text is in [live-tests-2/README.md](live-tests-2/README.md).
- **Why:** the sidecar keeps identity best (palette distance 8 to 11 against 27 to 42 for text only and 19 to 28 for
  `reference_image`), and one packed call kept the hilt on the same shoulder in 9 of 9 cells over 3 seeds. Rejected:
  `reference_image` (worse identity, flipped shoulder in v1), edit-images-v2 (redraws the body, fails extraction, about
  3x the price), Pixen per facing (wrong shoulder, two swords, sword left in hand). transfer-outfit-v2 is the runner-up
  (best side view, middling identity, about 3x the price).
- **Packing:** at most three drawn facings per call. Five facings in one call failed for thin items (sword and bow got
  one diagonal everywhere). 8-direction characters use two calls (untested, verify in phase 1b).
- **Cost** (depends only on the canvas's longest side: up to 96 px 5 gens, up to 208 px 6, up to 256 px 9):

  | Body       | Directions    | Gens | USD (current billing) |
  | ---------- | ------------- | ---: | --------------------: |
  | 48 to 64px | 4             |    6 |                ~0.028 |
  | 128 px     | 4             |    9 |                ~0.041 |
  | 48 to 64px | 8 (two calls) |  ~12 |                ~0.056 |
  | 128 px     | 8 (two calls) |  ~15 |                ~0.070 |

- **After generation:** production `extractCell`, then palette snap to the held item's colors (mean error 8 to 16 RGB,
  visually identical, and recolor then reaches 100% of stowed pixels instead of 0%), then the flag-only checks below.
- Estimate shown on the button before sending; never resent automatically; a failed facing can be regenerated alone.
- Checks (flag only, per facing): `side` (top end on the expected shoulder relative to NECK, `live-tests/overlap.ts`),
  `detached` (parts more than 2 px from the largest component; flagged, never removed: the rule deleted 57 px of real
  shield edge in tests), `small` (front view under a minimum of visible pixels, scaled by body size: informational),
  `length` (main axis outside 80 to 120 percent of the held item's), `palette`.
- Known weak spots (flagged, users fix with Regenerate or the Image Editor): side views of thin items (broken blade or
  missing bow), a cape on the input (keep worn items keyed out of the input; untested), daggers at the hip are specks at
  60 px (relevant to a future waist target).
- Policy: AGENTS.md's model list must say this feature may use Pro Flash for held items on packed facings (decision 1).
  Edit it through `docs/agent-instructions.md` in phase 1.

## Phases

| Phase | Scope                                                                                                                                                                                                                         | Rough effort  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 0     | Done: route chosen and back joint benched (live-tests-2).                                                                                                                                                                     | 0.5 day       |
| 1a    | `Item.stow`, shared hash walk, back joint, `stowView`, runtime rule and flag in `paperdoll.js` and the JavaScript adapters, export bake, derived depth, Aseprite hidden layers, export notes, manifest-spec, back slot switch | 2 to 3 days   |
| 1b    | Studio toggle (R, touch), Play policy, hidden-items notice, item details (add, regenerate, Edit image, remove, checks), generation route with estimate, palette snap, MCP tools, AGENTS.md policy line, known-issues entry    | 3 to 4 days   |
| 2     | Godot and Unity: rule, setter and getter, Unity node roles, role ordinal, contract table, native verifiers, revision bumps, digests                                                                                           | 1.5 to 2 days |
| 3     | Later, on demand: waist or hip target (table row, `Slot.stowTarget`, a picker in item details), per-move stowed frames, a turn option, copying a stowed look across bodies                                                    | per target    |

Ship 1 and 2 in the same release if possible; if not, phase 1's export notes say "Stow is not available in Godot and
Unity exports yet", and those ports show the hand look.

### Tests (per AGENTS.md Testing)

- Unit, `follow.test.ts` / a new `stow.test.ts`: back joint from keypoints and from tracked anchors, mirrored facings;
  stowed layer filled for every clip by exact copies; drawn stow cells win; a missing joint keeps the facing missing;
  derived overrides per facing; back slot follows `back`.
- Unit, runtime: `shownItems` with the flag (variant chosen; held item without one dropped; non-held unchanged; tuck
  variants unaffected); `exportOutfit` cache keyed by the flag; omission rows on variant ids; layered action while
  stowed; comparator total order.
- Unit, export: variants baked for every clip, Aseprite layers hidden, notes, manifest digests; native verifiers for the
  Godot and Unity rule in phase 2 (runtime and engine exports run their unit tests, `javascript-runtime.md`).
- Unit, store: the shared hash walk loads, imports, backs up and syncs stow blobs; undo of add and remove.
- End to end, one case per control: studio `-g` for the item details stowed look (generation request mocked) and
  experience-parity for the toggle (R key and touch button, a Play attack keeps Stow on); api-peek for the request wiring.
- Offline: the phase 0 bench. Live: only what live-tests-2 and a final real-character check need.

## What we dropped from v1 and why

- **"When stowed: On back | Hide | Keep in hand" per item.** Decision 2: having stowed art decides; no setting.
- **"One rule picks one look per item per frame"** (attacks draw in hand, a "Draws weapons" switch per move, stow cells
  for non-attack clips only). Decision 5: stow cells exist for every clip and the runtime never looks at the move.
- **Hand and stow layer sets on one item.** Replaced by a field outside `item.layers` and a view-time variant, which
  avoids every per-set rewrite.
- **Phase 0 as a go/no-go qualification spike with a numeric pass bar.** Decision 6: the numbers become "Needs a look"
  flags; the paid tests choose a route instead of gating the feature.
- **"No reference image".** Reopened by decision 7; chosen on live-tests-2 numbers.
- **The Pro Flash policy question.** Settled by decision 1 (AGENTS.md now allows it).
- **"Derived back point for the stow set only".** Decision 4 extends it to the back slot.
- **A generic `stow` role and "hip deferred".** Replaced by a target table and a per-target role (`stow_back`), so the
  next target is data.
- **A draft lifecycle for stowed art.** Written on landing, with Undo, Regenerate and Remove.
- **Z as the key.** R.

## Pushback

1. **Hiding every held item without art will be the common case for a long time, and some items should never stow.**
   A torch, a lantern or a shield worn on the arm while the sword is stowed all vanish. That is acceptable for the MVP
   (WoW's Hide and GW2's "hide when stowed" are the same thing), but the target table makes the fix cheap later: a
   `hand` target meaning "keep drawing the hand art while stowed", a table row with no art. Recommend reserving it now
   in the docs, not building it.
2. **(Resolved by live-tests-2: capes tie, so the switch goes ahead.) The back slot switch should be evidence gated, not assumed.** Capes hang from the shoulders, so their top edge is
   anchored nearer the neck than the mid back; packs and quivers sit on the mid back. Follow is move only, so in walks
   the difference is about 1 px, but leans (attacks, jumps, sitting States) separate the two points. The phase 0 bench
   is free; if capes lose, use one fraction closer to the neck (0.25) for both rather than two back joints.
3. **(Resolved by live-tests-2: an in-image sidecar helps, the `reference_image` parameter hurts.) Reference images can hurt.** The only reference sample (T2) flipped the shoulder in north, and neither route
   copied the held colors. Palette snap gives color identity regardless of route. Use a reference only where
   live-tests-2 shows it beats text on shoulder consistency and identity, not because it is a reference.
4. **"Move only" freezes the item through leans and jumps.** A single Standing frame cannot tilt with the torso. The
   `body` check flags frames where it drifts off the back, and the table row has room for a later `turn` option; the
   MVP should not add it.
5. **East and west depth is not settled by decision 3.** Under the body (z 5) keeps the near arm over the item when it
   swings back, but a cape (fg 90) then covers the stowed item from the side, while from behind it is over the cape.
   That is a visible switch when turning. Decide on composites with a cape in phase 0 (open question 3).
6. **"Attack while stowed is the game's choice" puts an empty-handed swing one forgotten call away.** That is the
   owner's call and it keeps the runtime simple. The mitigation is documentation: the API docs and the agent docs in
   every export say "call setStowed(false) before attacking if your game draws weapons to attack", with the one-line
   example.

## Open questions

1. Resolved: Pro Flash with the held art as a sidecar panel, at most three facings per call (live-tests-2).
2. Resolved: capes score the same on NECK and on the back joint at 0.35 (IoU within 0.02, error within 0.25 px), which
   meets this plan's switch rule, so the back slot follows the back joint as the owner asked. Stowed items drift about
   1 px from the back edge in walks at 48, 60 and 128 px and 8 directions. Bench walks are stiff; livelier moves are
   untested.
3. East and west depth with a cape: recommended under the body and the cape (the hilt shows above the shoulder, the
   near arm swings over it, as a real cape would cover a back scabbard), switching to over the cape only from behind.
4. Copying a stowed look to another character: drop (MVP) or move by the back joint between bodies?
5. Should an item's Wardrobe tile show a small "has stowed look" mark? Default: no, it shows in item details only.
