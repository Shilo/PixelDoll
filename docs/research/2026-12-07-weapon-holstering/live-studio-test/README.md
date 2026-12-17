# Stow: live Studio test, 2026-12-07

I ran a live end-to-end test of the stowed look ("Stow") on `npm run dev:agent` (localhost:5199, Agent mode), using the T3 preview browser. I made no app code changes.

## Budget

- Balance before: $21.0285 USD credits (Tier 3, subscription generations 0/10000 left, so every call was billed in USD).
- Balance after: $20.2120. Spent: **$0.8166**.
- Estimated generations: **about 60 of the 120 cap**. Nothing was resent.

| # | Paid action | Character | Estimate shown |
|---|---|---|---|
| 1 | Add stowed look: Steel longsword (two-handed) | Adventurer copy (4 directions, 64 px, no rig anchors) | ~6 gens |
| 2 | Add stowed look: Steel sword | Scout B (4 directions, 80 px, anchors) | ~6 gens |
| 3 | Add stowed look: Round wooden shield | Scout B | ~6 gens |
| 4 | Make copy for self: Steel sword (to get a fitted 8-direction held item) | Mount preview views (8 directions, 64 px) | ~20 gens |
| 5 | Make copy for self: Red cape ("Long red cloth cape") | Mount preview views | ~10 gens |
| 6 | Add stowed look: Steel sword (copy) | Mount preview views | ~12 gens (5 facings, 2 calls) |

Every 8-direction character in the library only had "unfitted" held items, which the stowed look correctly refuses. That is why actions 4 and 5 were needed.

## Results per step

| Step | Result | Notes |
|---|---|---|
| 1. 4-direction and 8-direction characters, held sword, off-hand shield, back cape | Pass | 4-direction: Adventurer copy (cape plus longsword) and Scout B (sword plus shield). 8-direction: Mount preview views (sword plus cape). |
| 2a. Estimate on the button, Add, "Drawing" state | Pass | The button shows "Add stowed look ~6 gens" (~12 for 8 directions). While it runs, item details read "Drawing the stowed look. Activity shows the requests." (01, 02). The Connect dialog also carried the price ("Connect · ~6 gens"). |
| 2b. Activity progress | Partly tested | The "Drawing" state and Undo entries appeared ("Undo Add stowed look to …"). I could not open the Activity sheet through automation; "View pending work…" opened an unrelated pending redraw on another character. |
| 2c. Per-facing result and flags | Pass | One tile per drawn facing. Flags appeared: Adventurer copy North "Length differs"; Scout B sword South "detached"; 8-direction North "length" and North-east "side, detached, length". The status reads "Needs a look" (03). |
| 2d. Draw missing views | Not tested | No facing failed outright in any run, so the button never appeared. |
| 2e. Edit image on one facing, Save, Undo | Pass | The North tile opens "Edit stowed look, facing North" in the image editor (06). After Save, the history shows "Undo Frame edit" and the look reads "Edited by you". Undo restored the original pixels (07). |
| 2f. Redraw price, Remove, Undo | Pass | Redraw is priced ~6 gens. Remove creates "Undo Remove stowed look from Steel longsword", and Undo restores the look and its flags. |
| 3a. Stow toggle by button and R | Pass | In Preview and Play, the toggle has `aria-pressed` and the tooltip "Stow (R)". |
| 3b. Touch cluster at phone size | Pass | At 844x390 with touch input, Stow is a 44 px button on the outer ring of the cluster next to Sprint and Mount. Tapping it toggles (11). |
| 3c. Hidden-items note and Draw | Pass | "Hidden while stowed: Violet wand" with a Draw button (12). Draw turns Stow off. |
| 3d. Attack unstows | Pass | Attack (the Attack button and E) turns Stow off in Top-down. |
| 3e. Walk and other moves follow the back joint | Pass on Scout B, **fail on Adventurer copy** | Scout B: the walk follows the back with no visible floating at 2x (08, 09, 10). Adventurer copy: see Bug 1. 8-direction: the character only has Standing. |
| 3f. Cape depth | Pass | The look sits under the cape in south, side and south-diagonal facings and over it in north and the north diagonals (04, 13). Export z overrides: 5 for S/SE/E/W/SW and 95 for N/NE/NW. |
| 3g. Both hands stowed | Pass | Scout B stows the sword and shield together. North shows the shield centered with the sword diagonally over it. |
| 3h. Item without a stowed look hides | Pass | An equipped Violet wand hides while stowed and the note names it (12). |
| 3i. Swap weapons while stowed | Pass | Swapping sword to wand to sword while stowed keeps Stow on, hides the wand, then shows the sword's stowed look again. |
| 3j. Dark and light | Pass | Play Top-down and Side-scroller were checked in dark (09, 10) and the touch cluster in light (11). Preview was checked in light only. |
| 4. Reload | Pass | After a reload, both of Scout B's looks are still saved (stow layer, flags, provenance) and the Stow toggle is back to off. |
| 5. Export (Godot, generic, Phaser) | Pass | Exports from both Scout B and the 8-direction character have no errors. Contents are listed below. I did not open the export in Godot (`GODOT_BIN` is unset). |
| 6. Visual quality | See below | |

**What the export contains (`exportFiles`, the same builder the Export sheet uses):**

- `layers/steel_sword@stowed/{standing,idle,walk}.png` and `layers/round_wooden_shield@stowed/...` for Scout B; `layers/steel_sword_3@stowed/standing.png` for the 8-direction character.
- Godot files `godot/<item>@stowed_main.tres`. The stow logic is also in `library.tres`, `Paperdoll.tscn` and `paperdoll.gd`.
- The Phaser runtime (`PaperdollContainer.js`, `types.d.ts`) handles `@stowed`.
- `manifest.json` items `<item>@stowed`: `variantOf` is the held item, `stowed: true`, the slot is the hand slot, and there is one layer `role: stow_back` that shares the held layer's 112 or 96 px canvas and pivot. No exported item has a raw `stow` field.
- Sheet rows: S/E/N for 4 directions and S/SE/E/NE/N for 8 directions (mirrors are flipped).
- README warnings carry the flags, for example "Steel sword: The stowed look needs a look facing north, north-east."

## Bugs

### Bug 1 (major): the stowed look shows only in Standing on characters without rig anchors, and nothing says so before the user pays

- **Steps:**
  1. Open "Adventurer copy" (4 directions, 64 px; its rig has no `anchors` and no move keypoints).
  2. Open item details for Steel longsword, then Stowed look, then Add (~6 gens).
  3. In Preview, turn on Stow and pick Walk or Cross punch.
- **Expected:** the sword stays on the back through every move. If the rig cannot place it, the user is told before paying, at the button.
- **Actual:** the look appears only in Standing. In Walk and Cross punch, in every facing, the sword is hidden, and the only message is "Hidden while stowed: Steel longsword" (05). `stowInfo` lists every Walk and Cross punch facing as hidden, because `jointPair(m,'back',…)` has no back joint there. Item details reports the look as drawn and gives no reason. The user paid for a look that only shows while standing still.
- **Suggested direction (not implemented):** check for a back joint in `stowOffer` and either refuse with a reason (as `unfitted` does) or show the limit next to the price. Item details could also list the moves where the look hides.

### Bug 2 (minor): Stow stays on after switching characters

Stow is module state and is not reset when another character opens, so the next character opens with its weapons hidden or on its back. Reload resets it, as the plan says. Opening a character probably should too.

### Out of scope: an item copy made for an 8-direction body included a gray mannequin

On "Mount preview views", "Make copy for self" on Steel sword (~20 gens) produced an item whose own layer contains the gray reference mannequin. Worn, it covers the character's body in every facing (13, top row). The review had warned "The item covers almost all of the body, so it could not be checked", and I chose Keep it to continue the stow test. This is an item-generation issue, not a stow issue. The stowed look drawn from this item is clean (13, bottom row).

### Not a bug: toast during the touch test

A synthetic touch `PointerEvent` (with a pointerId the browser did not know) triggered "Something went wrong…" once. Real taps on the cluster afterward raised no error, so I put it down to the synthetic event and did not count it.

## Visual quality per facing

**Adventurer copy, two-handed longsword, 64 px, with cape**

- South: the hilt peeks over the right shoulder. It is small but reads.
- East and West: the hilt shows behind the head, under the cape. Correct.
- North: the blade runs diagonally over the cape with the hilt at top right. It reads well, but the blade looks short (flagged "Length differs").
- North also has a few stray hilt pixels right of the helmet.

**Scout B, sword and shield, 80 px**

- South: the sword hilt is above the right shoulder and the shield is hidden behind the body. Good. The sword was flagged "detached", but at 1x it is not visible.
- East and West: the shield rim and hilt sit behind the back. Good.
- North: the shield is centered on the back with the sword diagonally over it. This is the best-looking facing.
- Walk: the look moves with the back and nothing floats at 2x.

**Mount preview views, 8 directions, sword, 64 px, with cape**

- S, SE, SW: the hilt is over the shoulder. Good.
- E and W: the hilt is behind the head. Good.
- N: the blade is diagonal over the cape. Good.
- NE and NW: the blade is over the cape. It reads, but it is shorter and slightly broken up (flagged side, detached and length). This is the weakest pair of facings.

Overall, the looks are on model and correctly layered, and they reach the quality bar on characters with anchors. They fall short on characters without anchors (Bug 1) and in the 8-direction north diagonals.

## Screenshots

- 01-a4-add-estimate.png: the price on the Add button
- 02-a4-drawing.png: the Drawing state
- 03-a4-result-tiles.png: per-facing tiles with flags
- 04-a4-standing-drawn-vs-stowed.png: Standing, drawn and stowed, S/E/N/W
- 05-a4-walk-hidden-note.png: Bug 1, hidden in Walk
- 06-a4-edit-image-north.png, 07-a4-edit-then-undo.png: Edit image, then Undo
- 08-b4-standing-and-walk-stowed.png: Scout B with both hands stowed, Standing and Walk
- 09-b4-topdown-walk-stowed-dark.png, 10-b4-sidescroller-west-stowed-dark.png: Play mode, dark
- 11-b4-touch-cluster-light.png: touch cluster, light, 844x390
- 12-b4-swap-to-wand-hidden-note.png: swapping to an item without a look, with the hidden note and Draw
- 13-e8-standing-drawn-vs-stowed.png: 8 directions, drawn (top) and stowed (bottom), S to SW
