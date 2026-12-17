# Stow: review round 2 (Opus 5.5)

Scope: the uncommitted Stow diff against [intent.md](intent.md). Read-only: no tests, builds, servers or PixelLab calls.
Findings already fixed or accepted in earlier reviews, the implementation log or docs/known-issues.md are not repeated.
Out of scope by brief: StowedLookSection's preview strip, the touch Stow button placement, and the section rename.

Ranked most severe first. Each was checked against the code.

## 1. Design (high): one missing facing hides the look in every move and every facing, and the copy says otherwise

`app/src/lib/compose/stow.ts:231-256`. A facing with no stowed art gets no `standing`, so it lands in `unplaced`, and
the clip-level all-or-nothing rule (added for the Cross punch walkthrough bug) then hides that clip in every facing.
Every moving clip has that facing, so every move except Standing hides the look everywhere.

Scenario: an 8-direction character, a paid draw where the north-west call returns nothing (a documented weak facing,
known-issues "north diagonals are weaker"). South, east, north and the rest are drawn and saved. In Play the sword now
vanishes in Walk, Run, Jump, Attack and every State, in all eight facings. Only Standing shows it.

- The toast says "Some views were not drawn: North-west. They stay hidden while stowed" (`en.json:781`): it promises
  only those views hide.
- Item details do not say it either. `stowOffer().reach` is `stowReach` for a hypothetical full draw
  (`stowOffer.ts`, `Object.fromEntries(facings.map(...))`), so the "While stowed, it shows only in {moves}" warning stays
  silent for the saved partial look.
- The only fix offered is paid (Draw missing views), and the intent says generation problems are "flagged, never gate
  use".

Fix: keep the clip-level rule for joint gaps, where the blinking hilt came from. For missing art, hide only that facing.
Better still, fill a missing facing from its mirror partner (east and west, north-east and north-west, south-east and
south-west), flipped and flagged `approximate`. Mirrored facings already work this way (known issue: "a mirrored west
facing mirrors east"). Then a partial draw stays usable in every move. Whichever rule ships, make `stowReach`, the toast
and the item details describe the saved look, not only a future full draw.

## 2. Design (Studio and export mismatch): `playRole('attack')` unstows in Studio Play but not in any engine export

Studio Play: `WorldStage.svelte:593-596` turns Stow off on every attack. Exports: the JavaScript, Phaser, Phaser AE and
GDevelop `playRole` (`javascript.ts:175`), Godot `play_role` (`godot.ts:426`) and Unity `PlayRole` (`unity.ts:392`) leave
`stowed` alone. Their docs say "attacks still play while stowed, empty handed".

The same docs present `playRole` as playing an action "the way PixelDoll's Play mode does" (`javascript.ts:422`).
intent.md says "Attack draws the weapon (unstows)". plan-v2 owner decision 5 says it is the game's choice; intent.md is
the later, condensed statement, and the two conflict.

Scenario: a developer ports Play mode with `playRole('attack', aim)` after `setStowed(true)`. The character swings empty
handed with the sword on its back. In Studio it drew the sword.

Fix: in the role API only, have attack roles (`attack`, `attackUp`, `attackDown`) call `setStowed(false)` first, in every
runtime. Keep `play` and `playAction` raw, as the game's choice. Update the README and agent-doc lines. Add one runtime
test per family. If the coordinator keeps decision 5, at least drop "the way PixelDoll's Play mode does" for attacks
while stowed.

## 3. Bug (medium): characters whose frame height is not a multiple of 4 (or is under 32 px) can never get a stowed look

`stow-generate.ts:254` throws `frameHeight` unless the frame height is 32 to 256 in 4 px steps. Character creation
accepts any whole frame from the automatic minimum to 256 (`characterConfig.ts:466`), and imported characters can have
any size.

Scenario: a 90 px custom frame, or an imported 30 px sprite. The section only says "Stowed looks need a frame height of
32 to 256 px in 4 px steps, not 90 px." No action helps short of rebuilding the character. That is a hard gate where the
intent says never to block.

Fix: pad the call canvas with transparent rows to `ceil4(max(h, 32))`, which is what `splitStow` and `extractCell`
cut back out, and price that padded size. Only frames over 256 px still need a stop.

## 4. Design (medium): a stowed look is never flagged as stale after the held item's art changes

Nothing compares the saved look with the held art it was drawn from. `stowArtVersion` is used only while a draw runs.
After the held item is redrawn (reviewed redraw, re-roll) or its Standing art is repainted in the Image Editor, the
item's own colors still recolor the look, but its shape and design can be the old item's.

Scenario: a sword stowed, then redrawn as a flaming sword. In Play and every export, the old plain sword sits on the
back. No chip, note or export warning appears.

Fix: save the hash of the sidecar reference art (`stowReference(src).art`) on `ItemStow` (for example `from`). When it no
longer matches, show "Drawn from earlier art" in the section state, with Redraw priced beside it, and add an export
note. It is free to compute and only flags, as the intent asks.

## 5. Bug (minor): direction edits leave stale `stow.checks`

`rig/directions.ts:644-656` prunes the stow layer's rows (`itemArtLayers`) but not `item.stow.checks`, which is keyed by
facing.

Scenario: a flagged north-west facing, then the user changes the rig to 4 directions. The section still shows "Needs a
look" (`StowedLookSection.svelte` `flagged` reads every key), but no tile is flagged. Every export adds "the stowed look
needs a look facing north-west" for a facing the character no longer has.

Fix: in the same loop, drop `stow.checks` entries for facings not in `keep` (and delete `checks` when it is empty). The
export note could also filter by `rig.directions`.

## 6. Bug (minor): "Try saving again" can revert stowed-look edits made while the look was drawing

`stowLook.svelte.ts:95-100` merges the new result with the `item.stow` read when the draw started. `retryStowedLook`
(`:131-138`) saves that merged look later, without the art check.

Scenario: Draw missing views (north-west) starts. Meanwhile the user repaints the south facing through the ordinary
Image Editor on the sword's Standing frame (`frameLayers` includes the stow layer there, and that path does not check
`stowBusy`), or presses Undo. The save refuses with `artChanged`. The note invites "Try saving again", which writes the
old south facing back over the edit. Undo can recover it, but nothing tells the user.

Fix: keep the raw `result.stow`, its `missing` and `dirs` in `Unsaved`, and run `mergeStow` against the current saved
`item.stow` at retry time.

## 7. UX (minor): "Draw" means two opposite things, and the stage note has no way to add a look

- The stage note's action `worldStage.notice.draw` ("Draw", `en.json:1224`) takes the weapon out, which is free.
- In item details, "Draw missing views", "Drawing" and the stow history labels mean a paid generation.

A casual user who sees "Hidden while stowed: Steel longsword [Draw]" can reasonably expect it to draw (generate) the
missing art. When the item has no look, the note also offers no route to the one thing that fixes it.

Fix: name the stage action for what it does, for example "Take out" or "Hold" (coordinate with the rename in progress).
When a hidden item has no stowed look, add a second action that opens its item details on the stowed-look section, where
the price shows.

## 8. Nit: any attack press unstows, even when nothing attacks

`WorldStage.svelte:594-596` calls `setStowed(false)` before `actions.hold`, so E, right-click or the stick turn Stow off
when there is no attack ("No attack set") or no frames in that facing. Fix: unstow only when an attack actually starts.

## 9. Nit: the save refusal is broader than its purpose

`stowArtVersion` (`stowOffer.ts:66`) hashes every layer's cells for every move. Posing the same item onto a new move, or
any non-Standing frame edit during the one to two minute draw, refuses the save (`artChanged`). It is recoverable for
free, but it is noise. Fix: version only the held Standing cells of the drawn facings plus the layer frame (cell, pivot),
which is what the sidecar and canvas read.

## 10. Nit: `mergeStow` drops earlier facings silently when the layer canvas differs

`stowOffer.ts:80`. When the held layer's `cell`, `pivot` or target differs from the saved look's, `same` is false and
Draw missing views saves only the new facings. The old, paid facings are marked `replaced`. A canvas change looks rare
today (`padOf` depends on slot, method and rig cell, not content, and reframe moves both), so this is plausible, not
reproduced. Fix: shift the old cells onto the new canvas, as `onFrame` places rig-cell art, instead of dropping them.

## 11. Nit: the stage's accessible description omits R

`liveViews.stageTopDown` and `stageSide` list F for mount but not R for Stow. Add "R stows" when `stowable`, or as a
static clause.

## Still open, not new

- MCP parity (memory rule: every app feature runnable via MCP). Known issue only; the log says no board card was added.
  Add one before merging.

## Checked and found consistent

- Runtime `shownItems` never picks the stowed variant as a tuck variant (zero covers), and old runtimes ignore it the
  same way. Omission rows, the cache key, the layered-action key and `canExportLayerAction` all carry the flag.
- Depth: `stow_back` overrides reach Godot `_z` and the Unity `Z` by role. The tie order (bg, fg, other) matches across
  JavaScript, Godot and Unity. The values match the intent: over the cape from behind, under it elsewhere.
- Export identity (`<public owner>@stowed`), materials owned through `variantOf`, `validate`, and the export notes per
  item.
- Import and load drop malformed looks with a warning. Backup, trash, reframe and move retention walk `itemArtLayers`.
- Paid flow: the estimate is on the button and carried through `withKey`, the price is checked again before sending,
  nothing is resent, and partial and canceled runs are saved.
- Body fitting carries items without moving pixels, so the stow layer stays consistent with the hand art.
