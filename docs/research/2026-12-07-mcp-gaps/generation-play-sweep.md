# B: Generation gaps, Play, deferrals and the Studio action sweep

Commit 0d500e5fe (branch t3/mcp-studio-parity-research, same tree as feat/desktop-mcp). Read-only research. No edits, no servers, no paid calls. Paths are relative to `app/` unless they start with `docs/`, `desktop/` or `AGENTS.md`.

Verdict key: **Holds** means the reason is real and permanent. **Weak** means it is a design shortcut that can be engineered away. **Wrong** means the code contradicts it.

## Summary

| #   | Item                                             | Reason given                              | Verdict                     | Recommendation                                                                                                                                          | Effort                         |
| --- | ------------------------------------------------ | ----------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 1a  | States made in several requests                  | "One approval fences one request"         | Weak                        | Allow multi-batch `create_state`, add paid `continue_state`                                                                                             | M (3 to 5 days)                |
| 1b  | Edited copies made in several requests           | Same                                      | Weak                        | Allow multi-batch `edit_appearance`. No new tool; partial keep already exists in Studio                                                                 | S (1 to 2 days)                |
| 2   | Redraw in another body's imported Move           | None stated; "only Studio redraws (paid)" | Weak                        | `add_move` input `importedMotion {fileName, archiveSha256, clipId}`                                                                                     | S/M (2 to 3 days)              |
| 3   | Live Play control                                | "Only in Studio"                          | Partly holds                | Free `render_play_sequence` (scripted actions to sheet/GIF) plus `set_view mode` for presenting. Real-time joystick stays out                           | M (4 to 6 days)                |
| 4a  | Prompt enhancement                               | "Not an allowed PixelLab tool"            | Wrong                       | Studio already ships three enhancer endpoints at 0.05 generations. Owner decision: add enhancers to the AGENTS.md list, then ship paid `enhance_prompt` | S (1 to 2 days) after decision |
| 4b  | outputSchema and structured output               | Deferred                                  | Holds for now               | Keep deferred. Catalog size and client bugs make it net negative today; revisit per client                                                              | n/a (L later)                  |
| 4c  | State choice when importing a PixelLab character | Deferred                                  | Weak, and the gap is larger | `import_pixellab_character` gains `standingStateId`, `moveStateIds`, `poseStateIds` and equipment fetch                                                 | S/M (2 to 3 days)              |
| 4d  | Source Move for an item edit                     | Deferred                                  | Weak                        | `edit_appearance` gains `sourceClipId`                                                                                                                  | XS (half a day)                |
| 4e  | Several items from one stopped run               | Deferred                                  | Weak                        | `review_stopped_move` gains `itemId`, returns per-item coverage                                                                                         | S (1 day)                      |
| 4f  | `request_tab_handoff`                            | Deferred                                  | Weak, low value             | WebMCP-only tool that asks the lead tab to hand over the queue                                                                                          | S (1 to 2 days)                |
| 5   | Studio actions with no tool                      | n/a                                       | See section 5               | See section 5                                                                                                                                           | See section 5                  |

---

## 1. States and edited copies made over several requests

### What exists now

- `create_state` and `edit_appearance` price every model, then refuse any model whose plan needs more than one request batch. The reason string tells the agent to use another model or Studio.
  - States: `src/studio/automation/paid/statePlans.ts:91-98` ("One approval fences one request: a State split into several could be left half bought, and Studio buys the rest as a separately priced continuation.")
  - Edited copies: `src/studio/automation/paid/appearancePlans.ts:87-92`.
- The Studio runners enforce the same limit whenever an MCP `scope` is present: `src/studio/stateGeneration.ts:881` (`if (!plan || (prepared.scope && plan.batches.length !== 1)) throw changed();`) and `src/studio/appearanceEdit.ts:150-155`.
- The MCP State outcome mapping knows only `running`, `review` and `failed` for an attempt (`src/studio/automation/paid/stateOutcome.ts:25-31`). It has no `stopped` state with a remainder to buy.
- Studio supports multi-batch States end to end:
  - planning: `src/studio/stateGenerationPlan.ts:227-353`
  - continuation pricing and running: `quoteStateContinuation` and `continueState` at `src/studio/stateGeneration.ts:1059-1085`, with the remaining batches computed at `:973-1057`
  - the UI: `src/studio/StateReviewSheet.svelte:189-213`, with Check cost and Generate remaining
- Studio has no continuation for edited copies. An incomplete copy can still be kept: the directions that were not drawn keep their original art (`src/studio/AppearanceSheet.svelte:142-148`, `:502-505`). `complete` is computed at `src/studio/appearanceEdit.ts:270-272`.

### When multiple batches happen

From `planStateGeneration`:

- **Pixen and Pro Flash** pack facings onto sheets. Large cells fit fewer facings per sheet, so they split (`:254-302`).
- **edit-images-v2** handles cells of 128 px or less in one request up to `editFrameCap`. Above that, it packs one sheet up to 512 px. If the sheet does not fit, it falls back to `cells(1)`, which is one request per facing (`:329-352`).
- **edit-animation-v2 and transfer-outfit-v2** batch by `editFrameCap(side)`, which is smaller for larger sides (`:345-351`).

So larger characters with 8 directions often have no single-request model left. For those characters, an agent today cannot make a State or edited copy at all.

### Does the reason hold?

**Weak.** The paid framework already buys multi-request work under one approval and handles partial results:

- `Grant.reserve(maximum)` refunds everything except what was actually charged (`src/studio/automation/paid/ledger.ts:43-51`).
- `add_move` and `pose_equipment` each send many requests per start. Their stopped or partial runs are handled by `review_stopped_move`, `resolve_stopped_move`, `review_paid_attempt` and `choose_paid_option` (`docs/architecture/mcp-autonomy.md:172`).

"Half bought" is exactly the stopped-Move case, which already has a tool path. The State continuation logic is already isolated and lock-protected. It refuses a changed source, a changed parent or another account (`stateGeneration.ts:973-990`), and it never resends a batch that was claimed (`stateRecovery.ts:70-112`). None of this is Studio-only by nature.

### Recommended design

1. **`create_state` and `edit_appearance`:** drop the `requests !== 1` refusal and the matching `scope` check in the runners.
   - The dry-run quote names `requests: n` and per-batch facings.
   - The start reserves the full maximum, as Studio's single approval does.
2. **State receipt outcome `stopped`:**
   - Set it when `stateAttemptStatus` is `attention` and `stateContinuationBatches` has missing batches.
   - Report `keptViews`, `remainingViews` and `continuable: true`.
   - `review_state` already shows what was made. Make `accept_state` refuse an incomplete State, as Studio does, and point to `continue_state` or `discard_state`.
3. **New tool `continue_state` (Paid):**
   - Inputs: `characterId`, `stateId`, `dryRun`, `expectedQuote`, `requestId`.
   - The dry run calls `quoteStateContinuation` and returns `keptViews`, `remainingViews` and the cost.
   - The start calls `continueState(approved)` with the quote checked by `stableStringify`. The runner already does this check at `stateGeneration.ts:1073`.
   - Only the connection that started the State may continue it. Otherwise it goes through `request_operation_control`.
   - It needs the original PixelLab account (`continuationCredential`). If that account is missing, it returns `needs_user`.
   - Kind: reuse `'state'` with `continuation: true` on the receipt.
   - Transports: Desktop, WebMCP and in-app, like `create_state`.
4. **Edited copies:**
   - No continuation tool is needed. Studio has none, so parity is not to have one.
   - `review_appearance` should report `complete: false` with `keptOriginalDirections`.
   - `decide_appearance keep` should require `acceptPartial: true` when the copy is incomplete, so the agent explicitly accepts the original art in those directions.

### What stays impossible

- Continuing with a different PixelLab account. This is by design: the credential hash binds the account.
- Continuing after the source frame changed (`changed`).
- Resending a batch whose request may already have been charged.

### Effort

- States: M, 3 to 5 days. Plan and runner changes, the outcome mapping, the new tool, catalog and docs, unit tests on stored fixtures, and one mocked e2e.
- Edited copies: S, 1 to 2 days.

---

## 2. Redrawing a character in another body's imported Move (`plan_import` action `motion`)

### What exists now

- `plan_import` lists `motion` rows. `apply_import` refuses them with "Only Studio can redraw this character in its motion (paid)" (`src/studio/automation/assetImport.ts:133`, `:194-195`).
- In Studio, the Import pane's motion offer is an ordinary Add a move spec built from the imported row's poses:
  - `motionSpec` at `src/studio/ImportMovesPane.svelte:65-85`: `poses: row.poses`, `animation.model: 'skeleton-v3'`, `reviewBeforePublish: true`, `approvedDirs: genDirs(m)`
  - priced by `moveEstimate` and `moveMinimumTier` (`:86-118`)
  - queued with `queueMoves(projectId, [spec])` (`:120-158`)

### Does the reason hold?

**Weak.** It is the same paid pipeline `add_move` already fronts: the `movePlan` queue, review with `render_frames review`, then `accept_move` or `discard_move` (`src/studio/automation/paid/plans.ts:657+`). Nothing in it needs a person. The only extra inputs are the imported poses, and the free `plan_import` path already reads them from the approved folder with a checksum.

### Recommended design

- Extend `add_move` with an optional `importedMotion: { fileName, archiveSha256, clipId }`.
  - It cannot be combined with `action`, `prompt` or `redraw`.
  - It is Desktop only, because it reads the approved import folder. WebMCP and in-app hide the field or refuse with `unsupported`, as for `plan_import`.
  - The plan calls the same `motionSpec` logic. Extract that function from `ImportMovesPane.svelte` into a shared module such as `moveImporter.svelte.ts` so Studio and MCP share it.
  - The dry run returns gens, tier, warnings (`acceptWarnings`) and missing reference views as a refusal.
  - The start queues like any `add_move` start (`outcome: "queued"` when move work runs), and review is unchanged.
- `plan_import` motion rows should add `redrawWith: "add_move importedMotion"` and the estimated generations.
- A new tool is unnecessary. A separate `redraw_imported_move` would duplicate the add_move contract.

### What stays impossible

Nothing beyond the normal paid preconditions: tier, the rig set up, and standing views in every generated direction.

### Effort

S/M, 2 to 3 days.

---

## 3. Controlling Play live

### What exists now

- `render_frames` with `playRole` (one of idle, walk, run, jump, attack, attackUp, attackDown) and `mounted` shows which clip each facing plays.
- `set_play_role` and `set_mount_seat` change the saved Play setup.
- `set_preferences` covers `mount.show` and `mount.legs` (`src/studio/automation/settingsTools.ts:186-198`), plus theme and audio.
- `set_view` drives only Preview: `clipId`, `direction`, `frame` and `playing` (catalog `set_view`). It cannot switch to Top-down or Side-scroller (`WorldMode` at `src/studio/experience/state.svelte.ts:9`) and cannot set the scene zoom.
- `share_media` saves a PNG or a per-clip GIF. It cannot render a composed action sequence.
- Play logic is deterministic and time-stepped:
  - `LiveActions` (attack and jump timing) is stepped once per frame with elapsed time: "Input only asks; the scene steps this once per frame" (`src/studio/experience/liveActions.ts:1-2`).
  - Movement is integrated by `integrateMovement` and `travelSpeed` (`src/studio/experience/movement.ts:3-22`, `:104`).
  - Role resolution lives in `presentation.ts` (`resolveLive`, `advancePlayback`, `renderPresentation`).

### Does the reason hold?

**Partly.** Real-time joystick input means human-rate, sub-100 ms feedback on a visible canvas. That is not a meaningful agent workflow and is not testable over MCP, so keeping it out is justified.

What an agent does need is to check and show how the saved Play setup behaves:

- walk, then attack while moving
- jump timing
- attack direction sectors
- riding
- side-scroller versus top-down
- layering of the attack waist

`render_frames playRole` shows one role per sheet, not transitions. A scripted, deterministic render covers the real need without live input.

### Recommended design

1. **`render_play_sequence`** (free, read-only, every transport):
   - Inputs: `characterId`, `outfitId?`, `mode` (topdown or side), `mounted?`, `fps` (default 12, max 30) and `format` (sheet, or gif on Desktop).
   - `steps`: an array of at most 32 entries `{ action: idle|walk|run|jump|attack|attackUp|attackDown, direction | aim{x,y}, ms (1..5000) }`, with a total of at most 20 s.
   - It drives the same `LiveActions`, movement integration and `resolveLive` or `renderPresentation` as Experience, headless, with no input devices.
   - It returns labeled frames with `imageDelivery` paging, like `render_frames`, plus per-step resolved clips and fallbacks (`liveActionFallback` notices).
   - A GIF goes to the approved folder or a picker with `requestId` replay, like `share_media`.
   - Shared code: extract the per-frame step from `Experience.svelte` and `WorldStage.svelte` into a pure function, so both UI and tool use it. This is the bulk of the work, and it also removes a parity risk.
2. **`set_view`** gains `mode` (preview, topdown or side) and an optional `zoom`. This is for presenting to the user only and saves nothing. Optionally add a `playSequence` that runs the same script live on screen for a demo.
3. Leave real-time controls (joystick, keyboard, mouse aim, hover actions) out. Change `studioOnly.ts` to say exactly that: "Steering the character in real time is only in Studio; render_play_sequence shows any scripted sequence."

### What stays impossible

Interactive real-time steering. The latency and feedback loop are human-only. Also out: camera follow and pinch gestures, which are presentation only.

### Effort

M, 4 to 6 days. Most of it is extracting the per-frame step; the tool itself is about 1 day.

---

## 4. Deferred items

### 4a. Prompt enhancement

#### What exists now

Studio ships Enhance on every prompt field:

- `PromptField.svelte` calls `enhancePrompt` (`src/studio/promptEnhance.ts:110-136`).
- It uses three PixelLab endpoints (`src/lib/pixellab/routes.ts:292-296`):
  - `/enhance-character-v3-prompt` for new characters
  - `/enhance-pixen-prompt` for items
  - `/enhance-animation-v3-prompt` for Moves and States (`engine` v3, pixminimax or skeleton-v3)
- Request shapes are at `promptEnhance.ts:65-91`.
- Studio labels it as costing 0.05 generations (`src/studio/PromptField.svelte:92-93`).
- It is used in CharacterForm, NewItemSheet, ItemDrafts, MoveSheet, StateCaptureSheet and AppearanceSheet.

#### Does the reason hold?

**Wrong as stated.** `mcp-autonomy.md:150` and `:197` say enhancement is "not an allowed PixelLab tool". The AGENTS.md allowed list does not name the `enhance-*` endpoints. But the app already calls them in production, so the restriction is either an AGENTS.md omission or a Studio policy violation. Either way, it is not a reason specific to MCP.

They are prompt helpers, not image models. The OpenAPI descriptions (`docs/research/pixellab/pixellab-openapi-v2.json`) describe them as rewriting text for create-character-v3, create-image-pixen and the animate routes.

#### Recommendation

This is an owner decision. My recommendation: add "prompt enhancers (enhance-character-v3-prompt, enhance-pixen-prompt, enhance-animation-v3-prompt)" to the AGENTS.md allowed list, since Studio uses them. Then ship:

- **`enhance_prompt`** (Paid, 0.05 generations):
  - Inputs: `kind` (character, item, motion or pose), `text`, `characterId?`, `slot?`, `clipId?`, `frame?`, `frameCount?`, `dryRun`, `expectedQuote`, `requestId`.
  - It reuses `enhanceRequest` and `enhancePrompt`, including the never-retried single submission.
  - The output is text only.
  - Every transport. WebMCP needs per-request approval, as for other paid work.
- Value for an LLM agent is moderate. The agent can write prompts itself, but the enhancer encodes PixelLab-specific phrasing, such as never naming facing for v3. The point is parity, and the cost is low.
- If the owner keeps them disallowed, Studio must also drop Enhance for consistency, and the doc line should say "owner policy", not "not allowed".

#### Effort

S, 1 to 2 days after the decision.

### 4b. outputSchema and structured output

#### What exists now

- Results are text JSON plus at most one PNG (`src/desktop/mcp-result.ts:30-60`), within a 100 KiB cap.
- The Desktop server negotiates protocol versions up to LATEST (`desktop/mcp/src/server.rs:184-188`).
- The catalog is 175,655 bytes against the broker's 256 KiB catalog cap (`docs/architecture/mcp-autonomy.md:181`).

#### Spec

- MCP 2025-06-18 added `outputSchema` and `structuredContent`. A tool with `outputSchema` must return conforming `structuredContent` and should also serialize it into text content for older clients.
- 2026-07-28 (SEP-2106) allows full JSON Schema 2020-12 and non-object structured values.

#### Client reality (from public reports; not tested here)

- Claude Code dropped image blocks when `structuredContent` was present (reportedly fixed in v2.1.128). [issue mirror](https://claudeissues.com/issue/54737-bug-mcp-tool-results-image-content-blocks-dropped-when-structuredcontent-is-also)
- Cursor drops results whose data is only in `structuredContent`. [forum](https://forum.cursor.com/t/mcp-tool-results-containing-only-structuredcontent-are-silently-dropped/167346)
- Another Cursor report says it ignores `structuredContent`. [forum](https://forum.cursor.com/t/cursor-ingnores-structuredcontent-from-mcp-result/156072)
- The repo's own notes record a Codex report that mixed structured and image content can hide images (`docs/research/2026-11-29-desktop-mcp/notes/protocol.md:5`).
- Gemini CLI validates against `outputSchema` and errors on mismatch, which is a risk for loosely typed results.

#### Does the reason hold?

**Yes, for now.**

- Output schemas for 114 tools would likely push the catalog past the 256 KiB cap.
- Image-bearing tools risk losing their PNG in some clients.
- The model already gets identical JSON in text.

#### Recommendation

Keep it deferred, but turn it into an explicit qualification task:

- Declare `outputSchema` only on small, text-only, high-traffic tools (`get_activity`, `list_characters`, `get_account_status`, `estimate_costs`).
- Gate it per client name after testing each client in `docs/research/2026-11-29-desktop-mcp`.
- Never add it to tools that return images.

Effort: L if done for all tools. Start with S, about 1 day per client qualification.

### 4c. Choosing States when importing a PixelLab character

#### What exists now

`import_pixellab_character` calls `readCharacterZip(bytes, id, 'all', { exclude: [] })` with **no equipment callback** (`src/studio/automation/pixelLabTools.ts:126-145`).

Studio's Import sheet lets the person choose:

- the standing State (`stateId`)
- which States bring Moves (`moveStates`)
- which States import as poses (`excludedPoses`)

These are at `src/studio/ImportSheet.svelte:118-121`, `:532-606` and `:813-851`.

Studio also **fetches each State's PixelLab equipment with the account token** and layers it on (`ImportSheet.svelte:161-215`; the `readCharacterZip` signature with `equipment` is at `src/lib/store/import.ts:347-354`). So an MCP import of a PixelLab paper doll silently lacks its items. That is a larger parity gap than the State choice.

#### Does the reason hold?

**Weak.** These are plain parameters to the same function.

#### Recommendation

1. `list_pixellab_characters`, or a new free `inspect_pixellab_character`, returns the ZIP's States with `poseCompatible` and `movesCompatible`.
2. `import_pixellab_character` gains:
   - `standingStateId?`
   - `moveStateIds?` (default: the standing State only, as Studio does)
   - `poseStateIds?` (default: every compatible State)
   - `includeEquipment` (default true when connected; free GETs with the user's key)
3. Report the equipment loss per State as Studio does (`equipmentLoss`).
4. The tool stays free and works on every transport.

Effort: S/M, 2 to 3 days. Share the State-choice defaults with `ImportSheet` through a small pure helper.

### 4d. Choosing the source Move when editing an item

#### What exists now

- `AppearanceTarget` has `clip?` (`src/studio/appearanceSource.ts:26-30`).
- The source search prefers `target.clip` (`:112-116`).
- MCP's `target()` never passes it (`src/studio/automation/paid/appearancePlans.ts:44-47`).
- The `edit_appearance` inputs are `characterId, itemId, choice, prompt, referenceZip, model, dryRun, expectedQuote, requestId`.

#### Does the reason hold?

**Weak.** It is a one-field omission.

#### Recommendation

- Add `sourceClipId` (a Move or State id from `inspect_character`).
- The dry run reports the resolved source clip.
- Refuse with `invalid` when that clip lacks the item's views.

Effort: XS, half a day.

### 4e. Reviewing several items from one stopped run

#### What exists now

- `pose_equipment` can fit several items in one start (`itemIds`).
- The receipt reports `itemOutcomes` (`src/studio/automation/paid/index.ts:668-675`).
- `reviewStoppedEquipment` reviews only `receipt.targetId` (`index.ts:1986-2025`: `manifest.items.find((item) => item.id === targetId …)`). The other items' coverage and provenance counts are invisible.

#### Does the reason hold?

**Weak.**

#### Recommendation

- `review_stopped_move` takes `itemId?`, one of `receipt.price.items`.
- Without it, the review returns a compact per-item summary (saved, unverified and missing counts).
- `resolve_stopped_move reuse_saved_frames` already continues the whole run, so it needs no change.

Effort: S, about 1 day.

### 4f. `request_tab_handoff`

#### What exists now

- Paid preflight refuses in a follower tab with "Another PixelDoll tab runs generation jobs. Use that window." (`src/studio/automation/paid/index.ts:187-188`).
- Similar refusals are in `reviewActions.ts:206`, `wardrobeTools.ts:431` and `itemFixReview.ts:133`.
- Studio's `TabHandoff.svelte` and `withStateHandoff` (`src/studio/state.svelte.ts:820-870`) ask the lead tab to hand over with `queue.requestHandoff`.

#### Does the reason hold?

**Weak, but low value.**

- Desktop runs one webview, so it is never a follower.
- Only WebMCP and in-app sessions in a second browser tab hit this.

#### Recommendation

- Add `request_tab_handoff` (free, WebMCP and in-app only). It calls the same `queue.requestHandoff` and waits up to the Studio grace period.
- It returns `granted`, `waiting` or `refused`, and the agent retries the original call.
- Hide it on Desktop through `toolCatalog.ts` filtering.
- This overlaps account items owned by the other researcher. I am noting only the generation side here.

Effort: S, 1 to 2 days.

---

## 5. Sweep: Studio actions with no MCP tool

### Method

A parallel read-only sweep covered `app/src/studio/**/*.svelte`, the keyboard handlers (`Studio.svelte:481-560`, `experience/WorldStage.svelte:589-634`), the menus (MoreMenu, CharacterMenu, ClipMenu, ItemActions, ItemMenu, OutfitActions), Sheets and Settings panes. It mapped every action to `catalog.json` and the `set_preferences` key list (`src/studio/automation/settingsTools.ts:137-233`).

I re-checked these against the code myself:

- ActivitySheet Clear (`:65`, `:643`)
- CloudRecovery restore and Save copy (`:268`, `:292`)
- Export Commit to GitHub (`ExportSheet.svelte:847`)
- Move frame from device (`MoveSheet.svelte:2024`)
- the `general` reset that touches only the theme (`settingsTools.ts:435-437`)
- Delete all work (`LibrarySettings.svelte:449`)

The sweep agent did the rest.

### Already covered (no action needed)

- Theme (`general.theme`) and sounds (`audio.*`).
- Undo and Redo, including Ctrl+Z and Ctrl+Y.
- Outfits: apply, save, rename, trash and export.
- Recolor: swatch, hex and reset (`set_color`); random colors (`randomize_look`).
- Layer reorder (`adjust_item_layer_order`).
- Mirrored directions (`edit_character_directions`).
- Favorites (`edit_item favorite`).
- Rename of every kind (`edit_identity`).
- Categories (`edit_slot`).
- Trash and restore.
- Export options (`export_character` plus `export.*` preferences).
- Project folder actions.
- Cloud Sync: sync, conflicts and revisions.
- Frame, pixel and joint editing.
- Prompt suggestions: add and remove.
- Demo copy (`copy_demo_character`), which is the whole of "onboarding" besides tips.

### Asked about, but Studio has no such action (nothing to cover)

- Duplicating a character, item, outfit or Move
- Reordering outfits, items or Moves (only categories reorder)
- Sorting
- Custom ramp editing
- Flipping an item or frame
- Per-frame duration, fps or loop edits after creation (loop is set only at creation through `add_move loop`; play-once is `export.playOnce`)
- Regenerating or setting outfit thumbnails (they are drawn automatically, `OutfitThumb.svelte:20-27`)
- An undo history list or jump (`inspect_character` already exposes history step IDs)
- Rebinding keyboard shortcuts
- Named export presets
- Choosing between mounts (one test mount, `experience/mounts.ts:12`)
- A guided tour

### Gaps with a saved effect, or that an agent plausibly needs

| #   | Studio action                                                                                                                        | Where                                                                                            | Why missing, and does it hold?                                                                                                                       | Recommended tool                                                                                                                                                                                                                                                                                                | Effort                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| G1  | **State "Generate remaining views"**                                                                                                 | `StateReviewSheet.svelte:484`                                                                    | Section 1. Weak                                                                                                                                      | `continue_state`                                                                                                                                                                                                                                                                                                | (M, in item 1)                       |
| G2  | **Import "Use motion"**                                                                                                              | `ImportMovesPane.svelte:254`                                                                     | Section 2. Weak                                                                                                                                      | `add_move importedMotion`                                                                                                                                                                                                                                                                                       | (in item 2)                          |
| G3  | **Move start or end frame from a device image; copy start to end**                                                                   | `MoveSheet.svelte:2024`, `:2032`                                                                 | `add_move startFrom` takes only a saved clip. Weak: the same approved-folder PNG route as `referenceZip` exists                                      | `add_move` gains `startImage` and `endImage` (`{fileName}` in the approved folder, validated as in Studio) and `endFromStart: true`. Paid contract unchanged                                                                                                                                                    | S (1 to 2 days)                      |
| G4  | **Activity "Clear finished"**                                                                                                        | `ActivitySheet.svelte:65`, `:643`                                                                | Not considered. It deletes finished job records and their images, which are receipts and evidence. Weak as an omission, but consequential            | `clear_activity` (free; finished records only, never running, review or uncertain; returns counts). The user approves it in PixelDoll, like `delete_trash_entry`, because it removes payment evidence                                                                                                           | S (1 day)                            |
| G5  | **Problem reports other than a failed PixelLab request** (toast Report, about 50 ReportButton sites, the general "Report a problem") | `Toast.svelte:244`, `MoreMenu.svelte:360`, `settingsTools.ts:510-521`                            | `get_problem_report` takes only a queue job. Weak                                                                                                    | Extend `get_problem_report` to take `errorId`. Studio's ReportButton already builds a redacted report from an error, so give `AgentError` results an `errorId` and keep a short ring buffer of recent Studio errors. Add a no-id mode for a blank general report link. It is read-only; the user opens the link | S/M (2 days)                         |
| G6  | **Install an app update** (web PWA reload, Desktop check and restart)                                                                | `AboutSettings.svelte:135`, `PwaNotice.svelte:24`, `desktop/ui/DesktopUpdate.svelte:116`, `:122` | `get_account_status` only reads it. Partly holds: a restart kills the MCP session mid-call, and installing is an owner action (`mcp-autonomy.md:19`) | `manage_app_update` with actions `check` (free) and `install`. `install` refuses while paid work runs, asks the user in PixelDoll, and returns `restarting` before the session ends. Add release notes to `get_account_status` as `releaseNotes` (text, trimmed)                                                | S/M (2 to 3 days, Desktop shell IPC) |
| G7  | **Cloud Recovery: restore a deleted character or part, Save copy; import files from the cloud folder**                               | `CloudRecovery.svelte:268`, `:277`, `:292`, `CloudSyncSettings.svelte:600`, `:610`               | **Not listed in `studioOnly.ts` at all**, so agents get no explanation. Weak: it mirrors `apply_sync_revision`                                       | `restore_from_cloud` (`characterId` or `deletedId`, `mode` restore or copy). It reaches other devices, so the user approves it in PixelDoll as for `apply_sync_revision`. Account-researcher overlap                                                                                                            | M (2 to 3 days)                      |
| G8  | **Export "Commit to GitHub"**; GitHub sign-out and team library setup                                                                | `ExportSheet.svelte:847`, `PublishGitHub.svelte:409`, `GitHubTeamSettings.svelte:86`, `:95`      | Not listed in `studioOnly.ts`. Commit is a publish to a remote: an owner-authority action (`mcp-autonomy.md:18`)                                     | `publish_github` with `plan` and `commit`, plan-then-commit like the project folder tools. The user approves each commit in PixelDoll. Sign-in stays with the user (`open_studio`). Account-researcher overlap                                                                                                  | M (3 days)                           |
| G9  | **Cloud Sync disconnect, rebuild, delete cloud copy**                                                                                | `CloudSyncSettings.svelte:469`, `:622`, `:650`                                                   | Listed in `studioOnly.ts:19`. Holds for disconnect and delete as owner-held authority. Weak for rebuild, which is a repair                           | Account researcher. Suggest `manage_sync` action `rebuild`, approved by the user                                                                                                                                                                                                                                | -                                    |
| G10 | **Library "Delete all work"**, "Download original generations"                                                                       | `LibrarySettings.svelte:380`, `:449`                                                             | Delete all is a purge, so keeping it from agents holds. Download originals is weak                                                                   | `export_original_generations` (Desktop folder or picker, `requestId` replay). Never add delete-all                                                                                                                                                                                                              | S (1 day)                            |
| G11 | **Language**                                                                                                                         | `LanguagePicker.svelte:105`                                                                      | Deliberately refused (`settingsTools.ts:435`). Weak: it is the user's own setting, applied only "when the user asks", like theme                     | Add a `general.language` preference key                                                                                                                                                                                                                                                                         | XS                                   |
| G12 | **Panel side, panel auto-hide**                                                                                                      | `SettingsContent.svelte:718`, `LiveViewSettings.svelte:97`                                       | Panel side is deliberately refused (`settingsTools.ts:435`). Auto-hide was just not added                                                            | Add `general.panelSide` and `play.panelAutoHide` keys. `reset_preferences general` should then reset them                                                                                                                                                                                                       | XS                                   |
| G13 | **Tips: show again, dismiss**                                                                                                        | `tips/tips.svelte.ts:47`, `:64`, `MoreMenu.svelte:332`                                           | Not considered                                                                                                                                       | Add a `tips.reset` preference action                                                                                                                                                                                                                                                                            | XS                                   |
| G14 | **Prompt suggestions: edit text, reorder, restore one list**                                                                         | `PromptSuggestionsEditor.svelte:139`, `:153`, `:168`, `:239`                                     | Only add, remove and reset all exist                                                                                                                 | `set_preferences` gains `promptSuggestions.replace` (index and text) and `.move`; `reset_preferences` gains a `list` filter                                                                                                                                                                                     | S (1 day)                            |
| G15 | **Dismissing a failed setup that Studio or another connection started**                                                              | `ActivitySheet.svelte:701`                                                                       | `resolve_stopped_move` serves only its own connection. Holds by design; the `request_operation_control` path covers it                               | No new tool. Make sure the `get_activity` text names `request_operation_control` for these rows                                                                                                                                                                                                                 | XS                                   |
| G16 | **Continue in this tab (tab handoff)**                                                                                               | `TabHandoff.svelte:74`                                                                           | Section 4f                                                                                                                                           | `request_tab_handoff` (WebMCP and in-app)                                                                                                                                                                                                                                                                       | S                                    |
| G17 | **Favorites-only filter**                                                                                                            | `itemFavorites.svelte.ts:11`                                                                     | Saved per character, but a view filter. Holds (low value)                                                                                            | None. An agent filters from `inspect_character`                                                                                                                                                                                                                                                                 | -                                    |
| G18 | **Forget the PixelLab key**                                                                                                          | `ConnectSheet.svelte:330`, `:497`                                                                | Holds. Credentials are owner-held; AGENTS.md Rules forbid credential handling                                                                        | None                                                                                                                                                                                                                                                                                                            | -                                    |

### View controls an agent reasonably needs

These have no saved effect but are needed to show the user something:

- **Play modes** (Preview, Top-down, Side): `set_view mode`, from item 3.
- **All-directions grid** (`Stage.svelte:369`, the 0 key). `set_view` always turns it off (`settingsTools.ts:466-506`). Add `set_view allDirections: boolean`. XS.
- **Zoom** (`experience/ZoomControls.svelte`). Add `set_view zoom`. XS. Optional.
- **Copy PNG to clipboard and OS share** (`SharePopover.svelte:401`, `:411`). Low value for agents. `share_media` is Desktop only; WebMCP could get a browser-download route that reports `delivery: "started"`. S.

Everything else (search boxes, background, fullscreen, panel tabs, Help tooltips, external links) needs no tool.

### Corrections for `studioOnly.ts` and the docs

1. **Add lines** for Cloud Recovery and cloud-folder import (G7), Commit to GitHub (G8), app update install (G6), Activity Clear (G4) and Move frames from a device image (G3), until each ships. The file promises to list everything agents cannot do (`studioOnly.ts:1-2`).
2. **Fix `mcp-autonomy.md:150` and `:197`.** Prompt enhancement is used in Studio, so "not an allowed PixelLab tool" is inaccurate (4a).
3. **Change the Play line (`studioOnly.ts:15`)** to "steering in real time" once `render_play_sequence` ships.
4. **`import_pixellab_character` does not import PixelLab equipment.** This is not documented anywhere. Add a line now (4c).

## Effort rollup

All estimates are rough engineering days. Each includes catalog, docs, unit tests and the targeted e2e specs.

- **Generation (items 1, 2, 4c, 4d, 4e, G3):** about 10 to 15 days.
- **Play (item 3 plus the set_view additions):** about 5 to 7 days.
- **Housekeeping (G4, G5, G10 to G14, view keys):** about 6 to 8 days.
- **Owner or account surfaces (G6, G7, G8, 4f):** about 8 to 11 days. These need owner approval decisions and overlap the other researcher.
- **4a:** owner policy decision first, then 1 to 2 days.
- **4b:** stay deferred; qualify per client later.
