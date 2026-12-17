# Stow, round 2 deep review (DeepSeek)

Read-only review of the uncommitted Stow feature against [intent.md](intent.md), the plan, the implementation log, and the earlier reviews. No files were edited except this report. No tests, builds, servers, end-to-end runs or PixelLab calls were made. Findings are ordered most severe first; the three areas another agent is currently changing (the Stowed look preview strip, touch Stow placement, and the section wording) are not reported.

## Findings

### 1. Bug: stowed frame edits make the whole item's edit history invalid on ZIP export and import

- Where: `app/src/lib/dress/item-palette.ts:155` (`LAYER_IDS = ['main', 'fg', 'bg']`), `:259` and `:250` (layer IDs and `newRows`), `app/src/lib/frames/fix.ts:322` and `:330` (a stow edit records layer ID `stow`), `app/src/lib/store/artwork.ts:61` (`frameHistoryRefs` skips the item when `validFrameEdits` fails), `app/src/lib/export/build.ts:277` and `app/src/lib/store/import.ts:610` (history artwork is read through that function).
- Scenario: draw a stowed look, open it in the Image Editor, paint and save. `applyPlan` records a normal undoable frame edit with `layers: [{ id: 'stow', ... }]`. From then on `validFrameEdits` returns false for that item, so `frameHistoryRefs` yields nothing for every frame edit on that item, including unrelated hand-layer edits. The editable ZIP omits the before images. On re-import, `pruneHistory` drops the stow frame and the user loses "Restore originals" for those edits, with only "Some edit history could not be kept" as a signal. Current artwork is not lost, but the feature's own Undo contract is.
- Fix: add `stow` to the frame-edit layer IDs and allow it in `newRows` (the record type already does), then add one round-trip test that saves a stow edit, exports the editable ZIP, imports it, and restores the original stow cell. Also check that a split held item can record `fg`, `bg` and `stow` in one frame (the current three-layer limit is still enough, but the validator should say so).

### 2. Design: one failed facing hides the stowed look in every facing of that move

- Where: `app/src/lib/compose/stow.ts:248-255` (when any facing of a clip cannot be placed, the whole clip is skipped and `hidden` gets every planned or unplaced facing), and the matching clip-level result in `stowReach` at `:135-155`.
- Scenario: a four-direction character generates a stowed sword in south, north and west; the east call returns nothing (the documented thin-item side view). The user paid for three usable facings, but every walking, running and attacking clip now has no stowed rows in any direction. The sword appears on the back only while Standing. `stowOffer` then reports "shows only in Standing" before or after the purchase, and the item details have no way to show the three good facings in motion.
- Why this contradicts the intent: [plan-v2.md](plan-v2.md:78) says "A facing whose generation failed simply has no cell, so that facing hides while stowed, by the ordinary omission rule", and its composition section says all-or-nothing "per clip and facing". The walkthrough fix changed this to all-or-nothing per clip to make `stowReach` and export notes agree. That is a workaround for the notes, not a requirement of the runtime: `exportOutfit` already works per clip and facing, and `renderPresentation` already drops a variant per view.
- Fix: keep the successful facings and hide only the failed facing, then make `stowReach` and the export notes name the affected facings instead of the whole move. If the owner prefers the stricter rule, the intent and plan should say so explicitly and the paid button should warn that one failed facing will hide the entire move, which is a large quality cliff for paid work.

### 3. Bug: a failed Redraw keeps the old facing but tells the user it is hidden

- Where: `app/src/studio/stowLook.svelte.ts:101` (`missing: result.missing`), `:117-123` (the partial toast), and `app/src/studio/stowOffer.ts:84-92` (`mergeStow` copies the previous rows for every listed missing facing).
- Scenario: a complete stowed look is redrawn. The model fails the east call. `mergeStow` restores the previous east art, so the saved look still shows from the east. The toast still says "Some views were not drawn: East. They stay hidden while stowed; Draw missing views to try again." There is no "Draw missing views" button because the cell now exists. The user is told to fix something that is already visible, and may pay for a full Redraw again.
- Fix: separate `keptPrevious` from `missingThisRun` in the result and use two messages: "Some views could not be redrawn; the earlier view was kept" versus "Some views have no art yet" for Add or a partial draw. Only offer "Draw missing views" for facings that have no saved cell.

### 4. Design: Stow can be toggled in try-on comparison, but the comparison always renders unstowed

- Where: `app/src/studio/experience/WorldStage.svelte:658` (R toggles whenever `stowable`), `app/src/studio/MoreMenu.svelte:181` (the Preview Stow row does not check the try-on state), and `WorldStage.svelte:1739-1794` (the try-on branch composes with `composeCell` and explicitly sets `stowHidden: []`). The normal Preview button is correctly hidden in the comparison branch, but R and More are not.
- Scenario: while trying on an item variation, pressing R or choosing Stow in More flips `experience.stowed` with no visible change, because the comparison always shows the hand look. Closing the comparison suddenly shows the character stowed or unstowed. This contradicts the accepted decision in the implementation log to reject a Stow toggle in try-on, and it is confusing for exactly the casual user the design targets.
- Fix: disable R and hide or disable the More row while `realFitting` or `mockFitting` is active, or pass `stowed` through the try-on composition if the comparison should reflect it. Keep the playback Stow button hidden as it is now.

### 5. Design/regression: optional stow art is still load-critical and export-critical

- Where: `app/src/lib/store/project.ts:200-219` (normal `loadProject` loads every item art layer, including `itemArtLayers`, and `add` throws when a blob cannot be decoded), `app/src/lib/export/build.ts:263` (every `itemArtHashes` hash must be includable or the whole export is blocked), and `app/src/lib/store/import.ts:245-251` (only a malformed stow shape is dropped).
- Scenario: a saved stow cell hash points at a missing or corrupt blob. The item's hand art, body and every other layer are intact, but the character now fails to open in Studio. An export from a project loaded with `allowMissingImages` also blocks entirely with "Some saved images are damaged." The intent and the implementation log say damaged stow art is optional and should be left out, never gate use; this path only covers malformed JSON, not missing blobs.
- Fix: when a stow layer's blob is unavailable, drop `item.stow` with the existing `stowDropped` warning and keep the character open, and exclude stow hashes from the export blocker so the editable ZIP and engine files can still be made. Add a load test with one missing stow blob and an intact hand layer.

### 6. Design: paid stow generation is offered on an item that no longer matches the body

- Where: `app/src/lib/items/stow-generate.ts:139-141` refuses `unfitted` but not `baseHash` mismatch, while `app/src/lib/compose/stow.ts:206` (`follows`) and `:133` make a stale owner show the look only in its drawn Standing cells.
- Scenario: a held item is stale after a body change. The Add button still offers the full paid estimate. The pre-pay warning says the look will show only in Standing, but the user can pay anyway; the result cannot be posed onto the current body and its export note only reports it hidden.
- Fix: add a stale stop to `stowOffer` and `stowSource` ("Regenerate or refit this item first") or make the Add button secondary with that explanation. This is a paid-work guidance issue, not a quality gate: the user keeps everything already made.

### 7. Nit: English generator errors can reach a user toast

- Where: `app/src/lib/items/stow-generate.ts:120-128` (the `StowError` texts), `app/src/studio/stowLook.svelte.ts:106-110` (the catch reports `errorMessage(error)`), and `app/src/studio/stowOffer.ts:54-61` (only the section path maps reasons to localized keys).
- Scenario: a face/art change between opening the offer and starting the paid run makes `stowSource` or `planStow` throw a `StowError` inside `draw`. The toast then shows English ("Only held items in a hand can be stowed", "Stowed looks need a frame height...") in every locale, contrary to the localization rule.
- Fix: have `StowError` carry its locale key, or map `StowStop` to `itemPane.stow.errors.*` in the `draw` catch as `stowOffer` already does.

## Checked and found consistent

- Runtime: `shownItems` selects the `stowed` variant for held slots or drops the item, while hides, two-handed rules, `settleHands` and omissions keep reading equipment; the comparator stays total; draw callers pass the flag.
- Export: stowed variants are materialized after joint follow and before derived clips and tuck variants; validation, omissions, depths, Aseprite hidden layers, GDevelop/Phaser/Phaser AE/Godot/Unity APIs, and the RPG Maker/RPG Maker XP baked-look notes are wired.
- Storage: `itemArtHashes` and `itemArtLayers` carry stow art through load, editable import, backup, cloud sync and recently deleted; add/remove are undoable item edits, and Image Editor stow edits target the `stow` layer.
- Depth: front and side under the body and cape, behind over both, with the documented north band; main hand over off hand by slot order.

Not checked: visual parity in a browser, mobile touch behavior, native Godot/Unity editors, and any full test suite or build. Per the brief, this review ran none of them.
