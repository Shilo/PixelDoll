# Stow: final challenge review (coverage and simplicity)

Reviewer: DeepSeek 4.1 Flash. Date: 2026-12-07. Read-only: no code edited, no tests, builds, servers or
PixelLab calls run. Sources read: `AGENTS.md`, `plan-v2.md`, `implementation-log.md`, `test-matrix.md`,
`live-studio-test/README.md`, the working-tree diff against `343f14b62` (86 modified tracked files plus the new stow
source and test files), and the stow unit and e2e tests.

Two parts:

1. Coverage: every case in `test-matrix.md` marked against the code and tests that exist in this checkout.
2. Simplicity: places where the diff is more complex than the MVP needs, with a simpler version.

Part 1 counts do not judge quality; a green test proves only what it asserts. The live Studio test
(`live-studio-test/README.md`) counts as coverage where it exercised the case on a real character, and is marked
"live" so the distinction from automated tests stays visible.

## 1. Coverage audit

### Legend and counts

- **Covered**: an automated unit or e2e test asserts the case's expected behavior, or the live test exercised it
  (marked "live").
- **Partial**: a test covers part of the expected behavior; the rest is unasserted.
- **Not covered**: nothing in this checkout exercises the case.
- **N/A**: the case is resolved as not applicable by a decision recorded in `test-matrix.md` or the implementation log.

| Bucket                                             |     Cases |
| -------------------------------------------------- | --------: |
| Covered by automated test                          |        74 |
| Covered by the live Studio test                    |        16 |
| N/A by recorded decision                           |         3 |
| Partial                                            |        32 |
| Not covered                                        |        45 |
| **Total**                                          |   **170** |

Covered 93 of 170 (74 automated, 16 live, 3 not applicable), partial 32, not covered 45. The largest holes are the store and backup walks, the MCP surface
(explicitly not built in this checkout), native Unity runtime behavior (written, never run), and mount, double submit
and mid-move toggle. The matrix also contradicts two of its own cases after the live-test fix (see gaps 1 and 6).

### Case-by-case

Evidence names the file and test title. `stow.test` = `app/test/unit/stow.test.ts`, `stow-runtime` =
`app/test/unit/stow-runtime.test.ts`, `stow-generate` = `app/test/unit/stow-generate.test.ts`, `follow` =
`app/test/unit/follow.test.ts`.

#### Core data (1 to 35)

| # | Status | Evidence |
|---|--------|----------|
| 1 | Not covered | No round-trip test for `Item.stow`; project load/backup tests do not mention stow. |
| 2 | Partial | `stow-generate` writes `<standing>/<dir>/0` and `stow.test` reads it; no assertion that no other cell is written. |
| 3 | Covered | stow.test "a held item with a stowed look gets an "@stowed" variant ..." |
| 4 | Covered | Same test: exact opaque pixels moved in every move and mirrored facing. |
| 5 | Covered | stow.test "drawn stowed frames win; a frame without joints places the whole facing by the body outline". |
| 6 | Not covered | The expected behavior (facing stays missing) was replaced by the outline fallback. The test asserts the new behavior, not the matrix's. |
| 7 | Covered | stow.test "exports bake the stowed variant ..." (east art deleted, east and west hide) plus stowView. |
| 8 | Covered | follow "the back joint uses tracked neck and hip anchors only when both cells have both". |
| 9 | Covered | Same test (keypoint fallback when one track is missing). |
| 10 | Partial | Math and mirror covered in follow "the back joint sits between the neck and the hip midpoint" and tracked test; the turn bone is never asserted. |
| 11 | Covered | stow.test "held slots get the target depth per facing in the view only ...". |
| 12 | Not covered | No test with a custom held category that carries saved `zOverrides`. |
| 13 | Covered | follow "the back slot, built in or copied, follows the back joint unless a category picks another". |
| 14 | Not covered | No assertion that a cape's drawn frames are byte-identical after the switch. |
| 15 | Covered | follow "a cape in the back slot moves with the back joint, not the neck". |
| 16 | Not covered | `follow-bench.ts` was not run in this checkout; no bench numbers recorded beyond plan-v2's summary. |
| 17 | Not covered | No fitted-projection stow case. |
| 18 | Partial | stow.test "an unfitted owner shows only its drawn stowed cells ..." and the demo-copy test cover stale/unfitted hiding; the refit path is unasserted. |
| 19 | Partial | stow.test "the shared art walk ... copies to another body drop them" asserts the drop; the copy notice text is not asserted. |
| 20 | N/A | No same-character duplicate exists (recorded in the matrix and implementation log). |
| 21 | Not covered | No copy-then-Undo test. |
| 22 | Not covered | No variation-from-stowed-item test. |
| 23 | Partial | Re-keying asserted in stow.test "exports bake ..."; the "moved off canvas becomes authored transparency" path is not asserted. |
| 24 | Not covered | No project-load test that loads a stow blob through `itemArtHashes`. |
| 25 | Not covered | No valid-archive import test; character-import only covers dropping a malformed look. |
| 26 | Not covered | No backup/restore test with a stowed look. |
| 27 | Covered | recently-deleted "a deleted move brings back the stowed look rows it trimmed, and only into the stowed look". |
| 28 | Not covered | No cloud-sync test with a stowed look. |
| 29 | Not covered | No GC test for stow blobs (relies on `blobReferences` being deep). |
| 30 | Not covered | No de-duplication test for a hash shared by `layers` and `stow.layer`. |
| 31 | Partial | Damaged looks are dropped (stow.test "damaged stowed looks make no variant and never throw", character-import); a missing blob blocking export is not asserted. |
| 32 | Covered | stow.test "exports bake ... and drop the saved field". |
| 33 | Partial | Validation of `stow_back` in `zOverrides` covered by export-validation's message; existing `fg`/`bg` behavior by older tests. |
| 34 | Covered | `docs/manifest-spec.md` updated (invariant and omissions); review-only case, no test expected. |
| 35 | Covered | stow.test validStow cases plus character-import "editable import leaves out a stowed look with an unknown target or no layer". |

#### Runtime and JavaScript adapters (36 to 59)

| # | Status | Evidence |
|---|--------|----------|
| 36 | Covered | stow-runtime "the JavaScript and GDevelop controllers stow on request ..." (`isStowed` false initially). |
| 37 | Covered | Same test: set true/false, drawn item changes. |
| 38 | Covered | Same test plus Godot native "Equipment and outfit changes keep the stowed flag". |
| 39 | Covered | stow-runtime "while stowed a held item shows its stowed look or nothing". |
| 40 | Covered | Same test (dagger without a look disappears). |
| 41 | Covered | Same test plus "Unstowing restores the hand art" (Godot). |
| 42 | Covered | Same test (`hair~hat`, hat unchanged). |
| 43 | Covered | Same test (tuck variant shown for a non-held slot while stowed). |
| 44 | Covered | stow-runtime "a stowed two-hander still hides the off hand". |
| 45 | Not covered | No case with `hides` and the stowed flag together. |
| 46 | Partial | `drawList` per-facing z asserted; "read once per item" is structural and unasserted. |
| 47 | Covered | stow-runtime "omission rows name the shown id, and the reduced outfit is remembered per stowed flag". |
| 48 | Covered | Same test; export-side omission asserted in stow.test and Godot. |
| 49 | Covered | stow-runtime "roles order equal draws bg, fg, then any other role". |
| 50 | Covered | `runtime-sync` (generic; stow changes are in the synchronized sources and digests). |
| 51 | Covered | stow-runtime JavaScript controller. |
| 52 | Covered | export-phaser "Phaser stows a held item on its own role node ..." and export-phaser-ae equivalent. |
| 53 | Covered | stow-runtime GDevelop controller (`setStowed` chaining, visible items). |
| 54 | Covered | Revisions and digests pinned in `export-folder.test.ts`; contract row in `javascript-runtime.md`. |
| 55 | Partial | Mirror source and flip covered by stow.test west; runtime mirrored draw while stowed is not asserted. |
| 56 | Not covered | No `setDirection` mid-move case while stowed. |
| 57 | Partial | Layered attack covered; a plain `playRole('attack')` on the JavaScript controller with the flag is not asserted (Godot covers the empty-hand swing). |
| 58 | Covered | stow-runtime "a layered attack while stowed keeps the weapon on the back" plus Godot native. |
| 59 | Not covered | No case where the stowed variant lacks an attack cell. |

#### Generation (60 to 83)

| # | Status | Evidence |
|---|--------|----------|
| 60 | Covered | stow-generate "the request is a Pro Flash text edit with no background". |
| 61 | Covered | stow-generate right-hand and left-hand wording tests. |
| 62 | Covered | stow-generate "a custom held category in the left hand stows by its hand side". |
| 63 | Covered | stow-generate packing and plan tests (at most three facings per call). |
| 64 | Covered (live) | Live test action 6: 8-direction character, two calls, 5 facings landed. |
| 65 | Covered | stow-generate "body %s costs %i generations, as live-tests-2 priced it". |
| 66 | Not covered | The stow e2e sets a test key, so no connection step runs; the price carried through `withKey` is untested. |
| 67 | Covered | stow-generate "generateStow sends each call once through the queue and builds the stowed look". |
| 68 | Covered | stow-generate palette snap and "colors far from the held palette flag palette, and still snap". |
| 69 | Covered | Same test. |
| 70 | Covered | stow-generate "the hilt on the wrong shoulder flags side" and "a left-hand placement skips the side check". |
| 71 | Covered | stow-generate "a detached speck is flagged and kept". |
| 72 | Covered | stow-generate small and length tests. |
| 73 | Covered | stow-generate "a failed call leaves its facings without cells; the other call still lands". |
| 74 | Covered | stow-generate "drawing only missing views sends just those facings ..."; the e2e path is not exercised. |
| 75 | Partial | `mergeStow` tested; Undo restoring the previous look is only shown live (step 2f covers Remove, not Redraw). |
| 76 | Covered | stow-generate failure tests and "an unchanged result is a failed facing". |
| 77 | Partial | Cancel after a call was queued is tested; cancel before any call is not. |
| 78 | Not covered | No test for two quick Add clicks and one paid request. This is a money risk, see gap 1. |
| 79 | Covered (live) | Live steps 1 and 6 drew on caped characters and reported no cape pixels. |
| 80 | Partial | The generator writes only `stow`; no explicit assertion that hand layers and provenance are unchanged. |
| 81 | Covered (live) | Live step 2a "Drawing" state, 2b Undo entries. |
| 82 | Covered | stow.test "the stowed look recolors with the item, moved frames included". |
| 83 | Covered (live) | Live "Visual quality per facing", 4-direction and 8-direction at 64 and 80 px. |

#### Studio UI and MCP (84 to 118)

| # | Status | Evidence |
|---|--------|----------|
| 84 | Partial | `holdsItem` unit case in stow.test; no e2e asserts the toggle is absent with no held item. |
| 85 | Covered | experience-parity "Stow: R and the buttons share one flag; Draw and a Play attack turn it off". |
| 86 | Not covered | No off-hand-only toggle case (unit or e2e). |
| 87 | Covered | Same experience-parity test (Preview to Play). |
| 88 | Covered | Same test (R in Preview and Play). |
| 89 | Covered | experience-parity "Stow sits in the touch action cluster and toggles by tap", plus `live-actions` geometry test. |
| 90 | Covered | Same experience-parity test (reload and another character both start drawn). |
| 91 | Covered | Same test (E turns it off). |
| 92 | N/A | Preview has no attack, by design. |
| 93 | Covered (live) | Live 3i swap while stowed; plus the e2e state transitions. |
| 94 | Covered | experience-parity test (demo sword hidden, note names it). |
| 95 | Covered | Same test (Draw turns the flag off). |
| 96 | Covered (live) | Live 3i. |
| 97 | Covered | studio "stowed look: a held item adds one for the estimate shown, then removes it". |
| 98 | Partial | Same test covers per-facing tiles, Redraw price and Remove; "Needs a look" is not asserted. |
| 99 | Not covered | No assertion for a missing facing in the item details preview. |
| 100 | Covered (live) | Live 2c flags and "Needs a look"; unit `stowChecks` covers the flag sources. |
| 101 | Not covered | No assertion that a non-held item hides the section (the `handSide` gate is untested in the pane). |
| 102 | Covered | studio e2e (opens the stowed layer, paints, saves, Undo restores). |
| 103 | Covered (live) | Live 2b Undo entry and 2f Remove/Undo; no automated Undo of Add. |
| 104 | Covered (live) | Live 2f Remove then Undo. |
| 105 | Covered | studio e2e Undo of a stowed facing edit. |
| 106 | Not covered | No case for an unrelated Undo while stowed. |
| 107 | Partial | `holdsItem` covers the toggle; flag survival across unequip is not asserted. |
| 108 | Not covered | No delete-then-Undo case while stowed. |
| 109 | Covered (live) | Live 3g both hands stowed, shield centered with sword over it. |
| 110 | Partial | stow.test asserts `stowHidden` and `hiddenItems` stay separate; thumbnails, cast and outfit tiles are not asserted. |
| 111 | Partial | Generation side of a custom held category is tested; its stowed view and depth are not. |
| 112 | N/A | Documented default (no badge); nothing to test. |
| 113 | Covered | `locales` test requires every locale to carry the English keys. |
| 114 | Not covered | MCP does not exist in this checkout (unmerged branch, per the implementation log). |
| 115 | Not covered | Same. |
| 116 | Not covered | Same. |
| 117 | Not covered | Same. |
| 118 | Not covered | Same. |

#### Export formats (119 to 132)

| # | Status | Evidence |
|---|--------|----------|
| 119 | Covered | stow.test "exports bake the stowed variant into ordinary cells and derived depth" (sheets, role, `variantOf`, `stowed`). |
| 120 | Covered | Same test (east omission row on the variant id) plus stow-runtime. |
| 121 | Partial | Hidden and baked notes asserted; the flagged-facing note is not. |
| 122 | Covered | stow.test "Aseprite keeps the stowed look as a hidden layer". |
| 123 | Not covered | `rpg-maker-export.test.ts` has no stow case and the note text is unasserted. |
| 124 | Covered | stow.test baked warning "Baked frames show it in hand ...". |
| 125 | Partial | Phaser, Phaser AE and GDevelop exports are tested; the JavaScript export's setter is covered by the shared controller test, not a JS export test. |
| 126 | Partial | Missing/invalid owner and non-held slot are rejected (stow.test orphan case); covers-on-a-variant rejection is not asserted. |
| 127 | Partial | Layered action sheets include the variant (stow-runtime, Godot); size growth is not asserted. |
| 128 | Not covered | No case exporting while Studio is stowed. |
| 129 | Not covered | An older character without a stowed variant is implicit, not tested. |
| 130 | Not covered | Forward compatibility (stow data, older bundle) is not run. The Godot manual check did the reverse (old data, new runtime). |
| 131 | Covered | Godot unit plus native run; Unity unit and JSON. |
| 132 | Not covered | The "not available in Godot and Unity yet" note is not asserted. |

#### Native ports (133 to 143)

| # | Status | Evidence |
|---|--------|----------|
| 133 | Covered | godot-export native cases (`_shown`, stowed look, hide without one, non-held unchanged). |
| 134 | Covered | godot-export native `set_stowed` / `is_stowed`, playback not restarted. |
| 135 | Covered | godot-export native node name and rank tie-order test. |
| 136 | Partial | Unity `Shown` source and JSON asserted; never run in Unity. |
| 137 | Partial | `SetStowed` / `IsStowed` source asserted; not run. |
| 138 | Partial | Unity importer node-per-role source asserted; not run. |
| 139 | Not covered | No Unity runtime omission case. |
| 140 | Partial | Godot native layered action passes; Unity only source-level. |
| 141 | Partial | Godot native has no explicit empty-hand attack case; Unity not run. |
| 142 | Covered | `export-folder.test.ts` godot 10, Unity 11 digests and ZIP golden. |
| 143 | Covered | Godot negative control (7 new checks fail with the rule disabled, per the log). |

#### Moves, facings, combinations and end-to-end (144 to 170)

| # | Status | Evidence |
|---|--------|----------|
| 144 | Partial | Walk is asserted; idle, run, attack and jump share the code path but are not asserted. |
| 145 | Covered | stow.test fills every move and facing, drawn cells win; follow's added-move tests. |
| 146 | Not covered | No State clip case. |
| 147 | Not covered | Contradicted: the outline fallback now places a look in a jointless State instead of hiding it. |
| 148 | Partial | `body` and `clipped` checks exist and are surfaced; jump is not asserted. |
| 149 | Covered | stow-runtime draws the back look while stowed; Godot native plays while stowed. |
| 150 | Covered | stow-runtime and Godot layered action cases. |
| 151 | Not covered | No mount plus stow case, though `mountLegs` was threaded. |
| 152 | Covered | 4-direction fixtures with mirrored west in stow.test. |
| 153 | Covered (live) | Live action 6 (8 directions). |
| 154 | Covered | stow.test west mirror; `docs/known-issues.md` records the mirror artifact. |
| 155 | Partial | North/south z asserted; diagonal z only via the live depth check. |
| 156 | Covered (live) | Live 3g. |
| 157 | Not covered | No dual-wield stow case. |
| 158 | Covered | stow-runtime two-hander case (off hand empty). |
| 159 | Covered (live) | Live 3g (shield centered from behind). |
| 160 | Not covered | No bow plus quiver case. |
| 161 | Covered (live) | Live 3f cape depth; unit z per facing. |
| 162 | Covered (live) | Live 3h (wand hides, note names it). |
| 163 | Not covered | No toggle during an attack. |
| 164 | Not covered | No toggle while walking, running or jumping. |
| 165 | Partial | Recolor of stowed pixels asserted; linked materials with stow are not. |
| 166 | Not covered | No variation or color-variant case. |
| 167 | Partial | Reload persistence in the studio e2e; offline reopen is a browser self-test that does not exist. |
| 168 | Not covered | No cloud-sync conflict case. |
| 169 | Not covered | No permanent-delete plus GC case (browser self-test). |
| 170 | Covered (live) | Live full workflow, export contents listed; no engine opened. |

### Top gaps, ranked

1. **Case 78, two quick Add clicks, is untested and is the only path that can spend money twice.** `drawStowedLook`
   checks `stowBusy` and then enters `withKey`, and `runs[key]` is only set inside the callback
   (`app/src/studio/stowLook.svelte.ts:36-64`). With a connection step, the second click starts a second purchase
   flow before the first callback runs. A unit test that calls `drawStowedLook` twice in one tick with a mocked
   `withKey` would settle it.
2. **Stow blobs on backup, import and cloud sync (cases 24 to 26, 28, 168, 169) are only covered indirectly through
   `itemArtHashes`.** A restore or a sync conflict that drops the paid stowed look is the worst user-visible failure,
   and no test walks an actual stored project through load, import, backup and remote apply.
3. **Forward compatibility (case 130, plus 123 and 132).** A character exported with stow, opened by an older bundle,
   is reasoned about in plan-v2 but never run; RPG Maker and the "native not available yet" notes are unasserted.
   This is the game-side half of the feature.
4. **Mid-motion toggles (cases 163 and 164) and off-hand only (86).** Toggling while walking or attacking is a
   frequent action; the e2e toggles only while standing and attacking separately, so a redraw that restarts the clip
   would not be caught. Off-hand-only stowing is a common shield case with no automated coverage.
5. **Riding while stowed (151) and fitted projections (17).** `mountLegs` and `dollPixels` were threaded with the flag
   but nothing asserts that the mount occlusion or a fitted body keeps the look on the back. Wrong pixels here are
   visible and shipped to games.

Honorable mentions: case 147 and case 6 now describe behavior the implementation deliberately changed (outline
placement), so the matrix and the acceptance contract disagree; case 12 (custom slot `zOverrides` not mutated) and
case 55 (runtime mirrored draw) are cheap to close.

## 2. Simplicity challenge

Owner direction: simple state, MVP. The core design (one saved layer, one view, one runtime rule) is simple and
should stay. The complexity is concentrated in the item-details flow and in two generators of derived facts.

### S1. Two unused pricing exports (YAGNI)

`app/src/lib/items/stow-generate.ts:332` (`stowEstimate`) and `:338` (`quoteStow`) have no caller in `app/src`.
`stowOffer` prices locally with `planStow(...).gens`, and the item buttons never quote PixelLab first (the
implementation log says `quoteStow` is kept only for an MCP branch that is not in this checkout). They exist with
tests but no product use.

Simpler: delete both. The MCP branch adds them with its caller when it lands. This removes an exported API, a
network-quoting helper and its test from the MVP.

### S2. The item details offer four actions and a second "unsaved" state

`app/src/studio/StowedLookSection.svelte:201-239` renders up to four buttons: Remove, Try saving again, Draw missing
views, Add/Redraw. Behind them sit `stowOffer`'s `missing` branch (`app/src/studio/stowOffer.ts:11-19, 50-52`),
`mergeStow` (`:71-98`), the session `unsaved` map and its retry (`app/src/studio/stowLook.svelte.ts:16-32, 104-143`),
and the "Draw missing views" locale keys in ten files. That is three mechanisms for one goal: do not lose paid art.

Simpler MVP: one paid button (Add, then Redraw) and Remove, plus the existing per-facing Edit image. Redraw keeps
undrawn facings automatically with `mergeStow` (already written); delete the separate "Draw missing views" button and
its estimate. On a failed save, keep the look in the `unsaved` map and show the existing warning with the primary
button reading "Save again"; delete the separate retry button and the duplicate notice. That is one state machine
instead of two paid paths plus a retry mode.

### S3. `stowReach` duplicates `stowView`'s loop to preview reachability

`app/src/lib/compose/stow.ts:118-156` walks every clip and facing with `placePairs` to predict `hidden` and
`approximate`, and `StowedLookSection.svelte:62-74, 192-197` turns that into two notices. `stowView` already computes
`hidden` and `approximate` checks for the same inputs (`:208-285`) and `stowInfo` exposes them.

Simpler: drop `stowReach`. Before paying, show one warning derived from a probe look built on a temporary project
tagged with the planned facings (or, if that is too costly for the pane, one sentence: "This character's rig has no
joints in {moves}, so the look would show only in Standing"). That keeps the paid disclosure that the live test asked
for, removes about forty duplicated lines, and removes the second "approximate" notice the user has to parse. The
same change lets the outline fallback stay stow-only (`follow.ts` extension to capes can ship later with its own
card), which is closer to the MVP scope.

### S4. Five flag checks where two change the user's next action (candidate, needs a decision)

`app/src/lib/items/stow-generate.ts:43-57` and `:580-628` implement `side`, `detached`, `small`, `length` and
`palette`, each with a threshold, a locale key and tests. The live test observed `side`, `detached` and `length`
flags on art that reads fine at 1x (Scout B south "detached" was invisible), and `small` is informational with no
action. Every flag leads to the same two actions: Redraw or Edit image.

Simpler: keep `side` (wrong shoulder) and `palette` (color identity), which describe a fix the user can judge, and
collapse `detached`, `small` and `length` into one "Needs a look" flag without per-reason text. This is a plan-level
decision because the owner approved the five checks; raise it rather than change it here.

### S5. Minor: the stow flag is threaded as a positional boolean through ten runtime signatures

`app/src/lib/runtime/paperdoll.js` adds `stowed` as a trailing parameter to `shownItems`, `drawList`,
`exportOutfit`, `exportedDraws`, `dollPixels`, `composeCell`, `prepareActionSet`, `composeLayeredAction`,
`canExportLayerAction` and `exportedActionDraws`, and `renderPresentation` repeats the pattern
(`app/src/studio/experience/presentation.ts:791-800`). The plan's reason (every existing caller keeps working) is
sound, and it is the smallest change today. It is also the shape that grows a second positional boolean next time.
Leave it for the MVP; if another draw option arrives, replace the trailing booleans with one options object at that
point, not now.

### What is not over-built

- The single saved `Item.stow` field outside `item.layers`, the derived `<item>@stowed` variant, and the one
  `shownItems` rule are the minimum that keeps completeness, omissions and follow untouched. Keep them.
- `STOW_TARGETS` as a table with one row is justified by owner decision 9 (waist later); it is data, not a new
  abstraction layer.
- The stow toggle as module view state with no persistence is exactly the simple state the owner asked for.
- The touch button's outer-ring geometry is a real collision constraint (44 px targets), not decoration.

## Verified and not verified

- Verified read-only: every case above against the tests and code in the working tree; the case counts were tallied
  from the table, not from a test run.
- Not verified: no test, check, build or e2e was run, and no PixelLab call was made. Coverage says a test exists and
  asserts the named behavior; it does not say the suite currently passes. The implementation log records
  `npm run check`, the full unit suite and most e2e as not run at the end of the last round.
