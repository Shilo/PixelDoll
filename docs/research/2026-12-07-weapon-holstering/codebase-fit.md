# Weapon holstering: codebase fit

Research only (2026-12-07). No app code changed, no generations spent. Companion material in this folder:
[offline spike](offline-spike/README.md), [games research](research-games-opus.md), [2D research](research-2d-deepseek.md).

"Holstering" here: a held item (sword, shield, bow) stays equipped in its slot but is drawn stowed on the back (or hip)
while the character is not fighting. Line numbers are as of commit 343f14b62.

## 1. What exists today

### Slots, joints and depth

- Held slots: `off_hand` z 140, bgZ 2, anchor `hand_l`; `main_hand` z 150, bgZ 1, anchor `hand_r`
  (`app/src/lib/items/slots.ts:98-99`). Both carry `heldBgOverCape()` overrides that lift the item's bg layer to z 5 in
  the south, south-east, east, west and south-west facings so a cape (`back`, z 90, bgZ 4, `slots.ts:84`) does not hide
  the hilt; from behind the cape stays over it (`slots.ts:62-70`).
- Depth per cell is `resolveZ(slot, layer, anim, dir, cell)`: a layer's z, replaced by the most specific matching
  `zOverride` (cell > anim > dir > any) (`app/src/lib/runtime/paperdoll.js:436-453`). Ties go by slot order, then bg
  before fg, then item id (`compareDraws`, `paperdoll.js:459-467`). `drawList` builds the sorted draws
  (`paperdoll.js:476-489`). `ZOverride` is `{ layer, z, dir?, anim?, cell? }` (`app/src/lib/store/manifest.ts:114-120`).
  There is no state-keyed override: depth can vary by facing, clip and cell only.
- Joints: seven anchors, each an average of PixelLab skeleton labels (`app/src/lib/rig/skeleton.ts:26-34`): head, neck,
  hand_r, hand_l, hip, foot_r, foot_l. No chest, spine or back point. Joint follow deliberately did not add any (owner
  decision 4, `docs/architecture/joint-follow.md:19-20`). The 18 raw keypoints (NECK, both SHOULDER and HIP labels)
  are stored per cell and readable through `keypointsAt` (`app/src/lib/equipment/refit.ts`), so a back point can be
  derived (the spike uses 35% from NECK to the hip midpoint) without a new stored joint.
- Held art lives on a padded canvas: `padOf` gives 16 px per side on the held skeleton route
  (`app/src/lib/items/items.ts:479-485`), so a stowed blade above the shoulder or below the hip still fits the layer.

### Joint follow (the closest mechanism)

- `followView(project)` (`app/src/lib/compose/follow.ts:291`) is a pure, memoized project view that fills an item's
  missing cells with its Standing cell moved (and for held slots turned) with the slot joint. Source: the item's own
  `standing` clip or the character's (`follow.ts:449`). Transform: `followPixels`, nearest neighbor, exact quarter turns
  (`follow.ts:172-220`). Defaults: held slots `turn` (`follow.ts:42-53`).
- Play mode builds its presentation through `followView` (`app/src/studio/experience/presentation.ts:169-174`); exports
  run `materializeFollow` and bake real cells (`app/src/lib/export/export.ts:232`, `follow.ts:636`). Engines are
  unchanged and read ordinary sheet cells (`joint-follow.md:31-33,120`). Rejected there: transforming in each engine,
  because Godot and Unity are native ports and GPU rotation breaks pixel and palette parity.
- Joint follow only fills gaps. It never replaces drawn cells, never changes depth (a followed item keeps its slot depth,
  `joint-follow.md:166`), and keys its pixels by item, layer, Standing, facing and transform.

### Runtime state and equipment resolution

- Equipment is `{ slot: itemId }`. `equipped`, `hiddenSlots`, `shownItems` and `drawList` resolve what draws
  (`paperdoll.js:110-489`). `shownItems` swaps an item for an export-only variant (`variantOf` plus `under`/`underAll`)
  when its required covers are worn (`paperdoll.js:288-313`). Native ports have the same rule: Godot `_shown_in`
  (`app/src/lib/export/godot.ts:899`), Unity `Shown` (`app/src/lib/export/unity.ts:776`). This "draw a baked variant
  instead of the item" mechanism (manifest-spec invariant 11, `docs/manifest-spec.md:514-520`) is the precedent a stowed
  variant would reuse.
- Gaps: `missingCells` and `itemComplete` (`paperdoll.js:594-631`); exports list hidden gear per clip and facing in
  `export.omissions`, consumed by `exportOutfit` (`paperdoll.js:504-538`) and by Godot and Unity
  (`godot.ts:720-729`, `unity.ts:643`).
- Two-handed and hand conflicts: `twoHanded`, `settleHands`, `handHides` (`paperdoll.js:167-264`). Exported
  controllers resolve visibility without unequipping (`docs/architecture/javascript-runtime.md:204-207`).
- Playback state: one active clip, facing and clock per doll; `play`, `setDirection`, `playRole`
  (`app/src/lib/runtime/facing.js:246`, roles `idle | walk | run | attack | jump | attackUp | attackDown`,
  `manifest.ts:361`), and `playAction` with optional layered actions (`paperdoll.js:1186-1306`,
  `javascript-runtime.md:231-248`). There is no character-level mode flag of any kind today (no combat, no mounted flag
  in the portable runtime; mounting is the host's two-doll composition, `javascript-runtime.md:95-101`).
- The cross-engine contract table (`javascript-runtime.md:175-190`) lists every public operation across six live
  controllers (JavaScript, Phaser 3/4, Phaser AE, GDevelop, Godot, Unity). A new operation needs a row there, native
  GDScript and C# implementations, native verifiers, a runtime revision bump per engine and digests in
  `export-folder.test.ts` (`javascript-runtime.md:250-316`).

### States, moves, variants, recolor

- A State (Pose) is an ordinary one-cell clip (`docs/research/2026-11-18-pixeldoll-states/README.md:28`). It is not a
  runtime mode; it is a clip a host plays. A "sheathed idle" could be authored as a State, but that bakes nothing about
  the item.
- Recolor is exact palette swapping on stored pixels (`colors.js`); any stowed art must be exact copies of source
  pixels (rigid nearest neighbor or drawn) to keep material ramps working. The spike's transforms satisfy that.

## 2. Where holster state would live

Recommended split, following the joint-follow pattern ("compute once in JS, bake for engines"):

| Concern                            | Home                                                                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the character stowed right now? | Runtime controller state, per doll: `setStowed(bool)` (or per hand, see below). Not in the outfit, not in the manifest. Studio Play mode toggles it. |
| Can this item stow, and where?     | Per item authoring data (`Item.stow?: 'back' \| 'hip' \| 'hide'`), defaulted per slot like `Item.follow` (`manifest.ts:156`).                        |
| The stowed pixels                  | Export-only baked variant item, `"<item>@stowed"` with `variantOf: <item>`, one layer set covering every clip and facing, like tuck variants.        |
| Depth of the stowed layers         | The variant's own layer z and `zOverrides` per facing (south behind body, north over it), resolved by the existing `resolveZ`.                       |
| Which variant draws                | `shownItems` gains one condition: stowed state on and a stowed variant exists. Godot `_shown_in` and Unity `Shown` gain the same.                    |

Per hand or per character: games use one per-character bit (draw or sheathe); WoW and GW2 add per-weapon or per-slot
placement choices (see [games research](research-games-opus.md)). A single `stowed` flag that applies to every
equipped item with stowed art is the simplest model that matches. Per-hand state only matters for "shield out, sword
away", which no reviewed game needs as a default; leave it out (YAGNI).

Swapping while stowed: equipment changes never restart animation and never change the stowed flag
(`javascript-runtime.md:203`). A newly equipped item draws stowed if it has stowed art; with none, it follows its
`stow` setting, whose fallback should be `hide` (the documented first-class option in WoW, GW2 and Skyrim). The item
never leaves its slot, so hides, hand conflicts and two-handed rules stay unchanged.

Combat interaction: `playAction`/`playRole('attack')` with a stowed weapon is the host's call (auto-draw on attack is
universal in games). The runtime should not auto-unstow, because it cannot know the game's rule; document it like the
layering rule at `javascript-runtime.md:242`. Play mode can auto-draw on Attack as UI policy.

## 3. Depth per facing

The stowed layer needs its own depth because a held item's front layer sits at z 150, above everything:

- South and the south diagonals: behind the body (z below 10, below the cape bg z 4 too, or the cape hides it; a cape and
  a back sword conflict exactly as quivers and capes already do).
- North and the north diagonals: over the body and over the cape bg; under hair bg is irrelevant from behind, but under a
  cape fg (z 90) is a real choice: a sword worn over a cape or under it. Default over.
- East and west: the item lies along the back edge. The body hides little of it; the near arm swings over it. One depth
  cannot express "near arm over, torso under", so the spike drew it behind the body.
- Diagonals: the stowed item crosses from near shoulder (over) to far hip (under). A per-facing z cannot split it; it
  would need an fg/bg split of the stowed art, which a drawn stowed variant (two layers, as held items have now) can
  carry and a rigid copy cannot compute reliably.

All of this fits the existing data: the variant item's layers carry `z`, the variant's slot overrides apply through
`resolveZ`, or the stowed layers get explicit per-direction `zOverrides`. No runtime depth change is needed.

## 4. Baking into exports

Options, cheapest for engines first:

1. **Stowed variant item (recommended data shape).** Export writes `"<item>@stowed"` with `variantOf`, one or two layers
   with cells for every exported clip and facing, and a marker (for example `stowed: true`) so `shownItems` picks it only
   when the doll's stowed flag is on. Sheets grow by one layer set per stowable item (the same order as tuck variants).
   `export.omissions` covers incomplete stowed art exactly as it covers any item.
2. Extra clips (`walk@stowed`): wrong axis. Stowing is about one item, not the body; it would multiply body clips per
   item combination.
3. Runtime transform in engines: rejected for the same reason joint follow rejected it (`joint-follow.md:32-33`).

The JavaScript side is one condition in `shownItems` plus a `setStowed` mutator on each JS adapter; native cost is
Godot `_shown_in` plus `set_stowed`, Unity `Shown` plus `SetStowed`, contract table rows, native verifier cases and a
runtime revision bump for every engine bundle (`javascript-runtime.md:309-316`). Rough size: comparable to the
`setDirection` addition, much smaller than layered actions. Aseprite, Generic and RPG Maker have no live API; they could
receive the stowed variant as a separate layer (Aseprite) or nothing.

## 5. Collisions with existing features

| Feature                                                                                       | Collision                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back slot (capes, quivers, packs)                                                             | Same space on the body. Cape bg z 4 and held bg overrides (`slots.ts:62-70,84`) already juggle this; a stowed sword must sort against a cape per facing. A quiver plus a back bow overlap by design.                                                                                                     |
| "Hidden in front views" for back-worn items (commit 673b5df7c, `app/src/studio/model.ts:440`) | Same idea for packs: a back item invisible from the front. A stowed small sword in south is nearly invisible anyway (spike); "hide stowed item in front views" may be the honest default.                                                                                                                |
| Joint follow                                                                                  | The stowed variant's frames can be filled the same way (Standing stowed cell moved with neck/hip per frame). Follow must treat the variant as its own item (today it skips variants, `follow.ts:428`).                                                                                                   |
| Layered actions                                                                               | An attack layered over a walk draws the weapon in hand; with stowed on, the host must unstow first or the action shows an empty-handed swing. `canLayerAction` gear checks would need to read the shown (stowed or not) item.                                                                            |
| Mounts                                                                                        | Mount masking keeps held items in the main rider pass (`docs/architecture/mount-seating.md:18`); a stowed item on the back is fine there. Riding is a natural stowed case.                                                                                                                               |
| States                                                                                        | A State is a clip, not a mode; stowed art needs cells for each State too, or follow fills them, or they hide.                                                                                                                                                                                            |
| Tuck variants and body cuts                                                                   | Variant selection already picks the variant with the most required covers (`paperdoll.js:298-310`). A stowed variant plus a tuck variant would need a combined variant (`<item>~<cover>@stowed`) or an ordering rule; export already refuses some multi-cover combinations (`manifest-spec.md:518-520`). |
| Recolor                                                                                       | Exact if stowed pixels are copies (rigid) or drawn with the same palette (generated stowed art must pass the same palette ramp checks as items).                                                                                                                                                         |
| Body fitting                                                                                  | `followView` runs after body fitting; a rigid stow would be recomputed per fitted body for free. Drawn stowed art would need fitting like any item.                                                                                                                                                      |
| Hand conflicts, two-handed                                                                    | Unchanged: the item stays in its slot, so `settleHands` and `handHides` keep working.                                                                                                                                                                                                                    |

## 6. Candidate approaches

| Approach                                                               | What                                                                                                                                                                             | Credits                                                                          | Quality (spike)                                                                                                                                                                             | Complexity                                                                                                             |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **A. Rigid stow from Standing (joint-follow style)**                   | Per facing, move and turn the Standing cell to a derived back point (NECK to hip), fixed stow angle, nearest neighbor; bake at export.                                           | 0                                                                                | North good; south hides a short sword (reads as stray pixels), fine for bows; east/west and diagonals wrong (three-quarter art turned upright, no foreshortening, no near/far depth split). | Medium: a second resolver beside `followView`, back-point helper, stow angle per facing, variant export, runtime flag. |
| **B. Drawn or generated stowed art per facing, all moves**             | Treat stowed as an extra item layer set (like a back-slot item) generated with the existing dress pipeline from a "sword sheathed on the back" prompt per facing and move.       | Same as dressing a back item on every move (roughly the item's full cost again). | Best: proper perspective and fg/bg split, same quality gates as any item.                                                                                                                   | High data and UI cost: a second art set per item, its own drafts, coverage, review, recolor checks.                    |
| **C. Generated stowed art for Standing only + joint follow for moves** | Generate one stowed Standing cell per facing (edit-animation-v2 or edit-image on a dressed Standing, priced and reviewed), then follow it with the neck/hip joint in every move. | One Standing dress per facing (small, like a Standing-only item).                | Good in all facings for Standing; moves inherit follow's back-slot result (cape IoU 0.46 to 0.98, `joint-follow.md:178`), and the stiff torso keeps it on the back.                         | Medium: reuses dressing and follow; needs the variant export and runtime flag.                                         |
| **D. Hide when stowed**                                                | The stowed flag hides held items (like `export.omissions`, but state-driven).                                                                                                    | 0                                                                                | Honest; common in games (WoW Hide, GW2 "hide when stowed", vanilla Skyrim).                                                                                                                 | Lowest: runtime flag plus one condition; no new art or export shape (the runtime can filter at draw time).             |

Recommended shape: ship D first as the per-item fallback and the runtime flag (it fixes "no stowed visuals" for free),
then C as the opt-in visual for items whose owners pay for it. A alone should not ship as a default: the spike shows it
fails side and diagonal views. A could be kept as an explicitly approximate preview for back views or for long items
(bows, staves, greatswords), labeled like joint follow's "approximate frames".

## 7. Open risks

- Diagonal facings were not tested offline (no stored diagonal art with joints).
- A shield was not tested (no colored stored shield). A shield on the back is a flat disc and may survive a rigid move
  better than a blade; worth one check when stored shield art exists.
- Body A's walk is stiff (back point moves 1 px); livelier walks may need turn or more motion.
- Variant combinatorics with tuck variants and body cuts need a rule before export.
- Generated stowed art (B, C) would need allowed models: edit-animation-v2 and edit-image-pro-flash are allowed for
  items; prompts and quality gates for "sheathed" art are unproven and paid.
