# Integrate the existing image editor into PixelDoll Studio

## Assignment for the receiving session

Embed the existing `pixeldoll-image-editor` package, starting from the tested `dbab40c` tarball below. Use its canvas, tools, layers, timeline, and history as the Studio editing surface for **pixels, frames, layers and layer movement, and skeleton joints**. Adapt the controls through the package's host APIs. PixelDoll supplies the selected artwork, the Joints interaction, and direct Save back to the correct character, item, Move, State, or other supported asset. “Frame Editor” is the name of the existing board card for this work.

Use **GPT-6.2 Sol, medium reasoning effort** for every subagent. Use as many subagents as needed. Give implementation agents distinct file ownership and dedicated worktrees where needed. The coordinator owns the integration. Read each checkout's repository instructions before editing. Track the work on the existing Frame Editor card.

Keep the image editor's original theme and retain its real editor UI throughout. Tailor controls through supported APIs. Open on the asset, frame, layer and tool implied by the user's entry point. Users can switch among the relevant tools, layers, frames, moves and facings inside the same workspace. Aim for the same discoverability and control on desktop and mobile.

## Whole-team design review and testing

Everyone on the team, including the coordinator and implementation agents, must research, challenge, review and test the decisions they work on. Treat every design and implementation choice as open to scrutiny within the owner's stated requirements. That includes proposals in this handoff, the team's own ideas, and anything inherited from either archive.

1. **Research independently.** Examine the real Studio flows, the exact editor package API and how PixelDoll stores and saves each asset. Reproduce the relevant successes and failures of both archived attempts. Develop independent alternatives before converging, including simpler and substantially different approaches.
2. **Challenge each other directly.** Share the strongest case for each proposal and its strongest counterexample. Ask peers what would fail, what evidence would change their mind, and what they would try instead. The coordinator must respond to substantive objections and seek another review when an objection changes the proposal. Record the alternatives, evidence, tradeoffs and open disagreements in a short decision log.
3. **Test the decisions and the integrated workflow.** Turn objections into checks that could disprove the chosen approach. Exercise real desktop and touch workflows, the packaged editor in Studio, and save, retry, reload, recovery and export with offline fixtures. Have fresh reviewers attempt the tasks and verify the resulting saved artwork and metadata. Revisit decisions when the evidence contradicts them. Report what passed, failed or remains unverified.

## Checkouts and dependency

| Purpose | Location |
| --- | --- |
| PixelDoll continuation checkout | `C:/Programming_Files/Shilocity/PixelLab/PixelDoll-frame-editor`. Start a dedicated implementation branch from the handoff commit on `prototype/unified-frame-editor`. The demo implementation is at `3c163766f`. |
| Earlier Studio experiment | Local branch `archive/embedded-frame-editor` at `8c1605003`. The owner chose to keep the archive local. Reuse helpers where they meet the unified integration contract. |
| Editor package | `C:/Programming_Files/Shilocity/pixeldoll-image-editor`. The verified integration baseline is `dbab40cbe64523b9b3246c22a5ce543c8b97963d` on local branch `feat/host-clips-and-tools`. Recheck and establish a dedicated implementation worktree before editing the package. |
| Current local tarball | `C:/Programming_Files/Shilocity/pixeldoll-editor-dbab40c/pixeldoll-editor-0.1.0.tgz`, SHA-256 `efc488dcb8cdc9c7b6ab2c4a0aaaf1c1d576f609f047c35202f5d13a0c34846c`. Update the implementation checkout to this artifact or a requalified successor. The `96f7d8f` and earlier packs are superseded. |

Use the named frame-editor checkout. The main `PixelDoll` checkout is shared with other sessions. The editor source checkout and the pinned tarball are different snapshots. Inspect the current API and coordinate any pending changes before selecting the source commit for a new pack. Verify the archive and hash against Studio's stock build guard. Keep the dependency local for development. The pinned public GitHub release asset is a separate release step when the owner publishes the package.

- [Frame Editor roadmap](../design/frame-editor/delivery-plan.md)
- [Frame Editor user model](../design/frame-editor/README.md)
- [Data and safety contract](../design/frame-editor/data-and-safety.md)
- [Editor host controller contract](../../../../pixeldoll-image-editor/docs/architecture/host-controller.md)
- [Iteration 6 package changes and consumer test brief](../../../../pixeldoll-image-editor/docs/handoffs/iteration-6-branch-handoff.md)
- [Frame Editor board card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=282482235)
- [Deferred theme task](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=323349344)

### Packed consumer qualification

PixelDoll's unmodified distribution guard passed with `dbab40c` in a disposable checkout at `32729fef6`. The package results record the upstream fixes and test matrices. [Original package fixes](../../../../pixeldoll-editor-3539fb3/RESULTS.md) · [Escape fix and capture contract](../../../../pixeldoll-editor-943de09/RESULTS.md) · [ResizeObserver fix](../../../../pixeldoll-editor-96f7d8f/RESULTS.md) · [Scoped clips and native tools](../../../../pixeldoll-editor-dbab40c/RESULTS.md)

- **Respect piece bounds.** Keep an overhanging transform floating until the user repositions or cancels it. Placement and Save report `clipped` while it overhangs. Let the editor handle that boundary before capturing. Preserve atomic clipping refusal for whole-cel Move.
- **Give the work surface enough height.** Test full chrome at the final Studio panel sizes, including live resize and touch. The package can step the timeline back when the panel is short. Check discoverability and adequate space for actual editing in landscape.
- **Share the editor's Undo path.** Undo first cancels a live gesture without moving history. Handle the host gesture's `undo` cancellation and bind Joints commit to its begin-time token.
- **Use the shipped scoped clip and tool APIs.** Supply playback occurrences with `setClips`, switch with `setActiveClip`, and register Joints with `setHostTools`. Keep Standing outside clips. Scoped onion skin passed the consumer check. Leave it off by default and enable it on request for an active clip once its display is appropriate. [Host API and examples](../../../../pixeldoll-image-editor/docs/guides/embedding.md)
- **Route Save through the host session.** Use `setSaveControl`, subscribe to `save-requested`, and drive `setSaveState` around PixelDoll's durable write. Route a custom Save button through the same element Save entry so the overhang refusal still applies. `capture()` and `readCel()` read the committed state while a floating block stays live. Acknowledge only the captured revision that committed.
- **Preserve the embedded Escape boundary.** In the verified Studio flow, Escape dismisses the editor's menu and returns focus to its trigger. With the editor settled, Escape reaches the parent Studio sheet and returns focus to the Studio launcher.
- **Restore the actual launch context.** Carry a stable focus target and restore it after the parent renders. Keep visible selection and playback state in the launch intent.
- **Constrain memory before loading.** The bundled 64×64 fixture used 1.20 MiB for Walk east across all available layers and 4.64 MiB for the drawn directions and clips in the sample. The 960 MiB projection was refused as expected. Measure peak memory for a real padded wardrobe and keep clip and facing navigation inside the same chronological draft.

The `dbab40c` full-chrome Studio replay verified a nine-position Walk clip backed by eight source frames, editing from a repeated position, returning from Standing, Cross punch switching, scoped onion skin, and Joints through native desktop and compact controls. Nested Escape, native Save and retry, protected bounds and live joint Undo still passed with zero ResizeObserver errors. See `C:/Users/shilo/AppData/Local/Temp/pixeldoll-studio-dogfood-dbab40c-results.md` for the log. The test used a synthetic wrist on protected stored art and Chromium-emulated touch. Physical touch, Safari, screen readers and actual joint publication remain open.

Use the current package's accessible names and state fields in tests. The pack adds `setToolOptions`, `setOnionSkin`, the `onion-skin` event and `documentMenuItems`. The editor's own size gate now needs `npm run size -- --strict` when strict enforcement is intended. PixelDoll's stock distribution guard still applies.

## Earlier attempts are research

Both archives preserve implementation and UX experiments. Their layouts, entry points, control choices, data models and feature limits are open to challenge. Review the original evidence, reproduce the important successes and failures, and compare fresh alternatives against the current task. Reuse a component or pattern only when a present-day test supports it. Keep a short decision record with the alternatives rejected and the reason.

| Attempt | Demonstrated | Where it fell short |
| --- | --- | --- |
| Embedded editor on `archive/embedded-frame-editor` | The local editor package could edit native RGBA. Equipment drafts, mixed equipment and Standing edits with shared Undo, checked saves, fitting review and archive protection were exercised in narrower flows. | The host hid the editor chrome and rebuilt controls. Equipment focused on one item, move and facing, body opened one frame at a time, and Joints used a separate Standing context. Users could not move freely among body, gear, frames and joints. An older demo body hash also triggered artwork-only export after a body edit. Recheck save helpers on a cross-asset draft before reuse. |
| Standalone Standing editor on `archive/skeleton-joint-editor` | Linked-facing correction, named selection, drag and pixel nudges, atomic save, reload and Undo worked in the archived offline flow. The alternative placement designs were mockups with their own evidence. | Entry required a complete measured Standing pose. It covered Standing only and had separate UI. Blank presses could move the selected point, touch scrolling fought the canvas, and overlapping or filled markers made precision difficult. Pose provenance and behavior with incomplete or animation-frame data need separate review. |

Read the [archived Standing joint editor handoff](https://github.com/Shilo/PixelDoll/blob/b6b19c36086f5872dd720c30a75f33db0837cbdb/docs/handoff/standing-joint-editor.md) at `docs/handoff/standing-joint-editor.md` on `archive/skeleton-joint-editor`. It documents the implemented flow, competing concepts, verified behavior and unresolved gaps. Read the archived integration alongside the [milestone and constraints record](../design/frame-editor/delivery-plan.md). Use the old workflows as benchmarks to beat.

## One workspace with contextual entry points

Use the workspace for a quick pixel repair and for a series of changes across a character. Start with one write destination per session. A saved character is that destination for its body, equipment, Moves, saved States and joint metadata. Keep the active frame, layer and edit scope visible. Reveal tool-specific controls when selected, so a joint correction and a multi-frame Move can use the same canvas without occupying the screen at the same time.

| Where the user starts | What the editor opens |
| --- | --- |
| Character **View and edit** | The selected body artwork. **Edit standing joints** opens the named Standing reference in Joints when eligible. |
| Item **View and edit** | The item layer on the displayed Move, facing and frame. **Adjust alignment** starts in Move with that item selected, including its linked pieces. |
| Move or State **View and edit** | The displayed frame and its editable source. **Edit joints** starts on that frame when its observations are eligible. A single-frame State can omit playback controls. |
| **View frames** or an asset preview | Offer a direct edit action when the source and Save destination are clear. Capture the visible playback occurrence before pausing. For a composite with several writable layers, ask which target to edit. Restore the invoking preview's frame, playback and focus on return. |
| Imported, shared or generated artwork | For the initial integration, continue from the existing reviewed **Import and edit**, **Make editable copy**, or **Keep and edit** route where supported. Pre-acceptance editing needs its own draft adapter and review before publication. A preview may use recolored, composited, thumbnail or receipt-backed pixels, so resolve the underlying source independently. |

Start with details actions and contextual shortcuts in previews where people spot a problem. Reuse the existing preview controls slot or a shared action where it fits. Avoid making a new preview component a prerequisite for editing. Decorative thumbnails and input-selection previews can keep their current jobs. On touch, expose the action through visible controls or a labeled menu. Keep the target and Save reachable with secondary panels collapsed. Validate the proposed labels, placement and shortcuts in the real workflow before standardizing them. [Menus and details](../design/menus-and-details.md) · [Usability principles](../usability-principles.md)

### Reusable integration boundary

- **Studio launch.** Use one launcher that accepts a typed intent with stable owner and asset identity, the visible occurrence or explicit reference, optional layer and initial tool. The originating surface supplies return context. Preview code can report what was displayed. Studio resolves eligibility and the writable destination from the live record. A label, image hash or preview bitmap alone cannot identify that destination.
- **Asset preparation and writeback.** Start with a saved character adapter covering its owned assets. Resolve native cells, stable layer keys, geometry, linked sources and per-operation permissions. Supply the editor projection and translate captured edits back into the same owner's addressed writes. Add a separate adapter when a future asset has a different owner, draft or acceptance lifecycle. Allow it to use the same launch and editor contracts without rewriting unrelated previews. Keep the compositor, provenance and storage rules in PixelDoll.
- **Editor package.** Keep the native canvas, tools, navigation, history, Save and responsive layout. Extend the public host API to customize the native timeline, layers, tool rail and Save for the actual workflows. Let PixelDoll supply semantic labels, source mappings and permissions. Decide between native and replacement panels by testing targeting and playback comprehension with the native API first.

## Build the real integration

1. **Open the right place in Studio.** Build the shared launcher and wire Character, Item, Move and State details and selected previews. Prove exact source resolution and freely switchable tools after entry. Start from the existing accepted import path and carry the imported owner and selection straight into the editor. Treat a mapped artwork replacement as a draft operation with explicit destination and native bounds.
2. **Use the scoped native timeline.** Map each playback occurrence to a stable source frame ID and its duration. Store the active drawing occurrence separately from the selected Move range. The native strip handles the current occurrence. Studio still needs to present and resolve the Move range. Keep Standing outside playback, restore the clip and occurrence explicitly when returning, and display mirrored views through the PixelDoll compositor. Use labels to communicate which artwork is writable and which views are linked. Qualify the native timeline against the real workflow before considering a panel replacement through a supported API.
3. **Register Joints in the native rail.** Bind its button and shortcut through `setHostTools` and supply the joint interaction, named selection and precise keyboard and touch nudges. Verify fixed-structure permissions in the visible controls. Native New, Duplicate and Delete frame are still shown and refused under that policy. Route Save from the toolbar, menu and Ctrl/Cmd+S through the same host request, with visible pending and error states. Preserve gesture cancellation, keyboard focus and editor styling.
4. **Edit real pixels and move real layers.** Supply all relevant editable body and equipment layers and frames for the selected move and facing. Keep the rest of the character reachable in the same workspace. Pencil and Eraser write to the active source cel and respect its palette and native bounds. Move translates the chosen body or item artwork, including linked foreground/background pieces, over the visible selection of distinct source cells. Keep pivots fixed and reject a clipping batch atomically. Treat canvas translation and layer stacking or timeline reordering as separate operations. Derive mirrored coordinates and deduplicate repeated playback occurrences. Preserve independently addressed cells even when their image bytes match.
5. **Edit and persist skeleton joints.** Show joints on the same canvas while preserving the user's view and target when switching tools. Support real animation-frame observations and explicitly targeted Standing calibration. Preserve original measurements and pose provenance. A correction updates local metadata and leaves raster artwork intact. A desired pose remains separate from an accepted observation. The archived Standing adapter is a useful starting point, and its save behavior does not establish animation-frame editing.
6. **Persist the unified draft into the character.** Reuse checked frame and joint preparation where its scope fits. Capture one committed revision, prepare the final body, equipment, guide and fitting changes, then publish them with their blobs and exact owned draft checkpoint in one guarded operation. Recheck native artwork, geometry and mirror mapping, guide revisions, affected wardrobe membership, retained work and draft ownership in the live transaction. Preserve unrelated edits where the merge is explicit. Acknowledge only after the commit, identify a committed retry after a lost acknowledgment and keep edits made during Save dirty. Retain drafts after conflicts and aborts. Keep one chronological Undo history across tool and context changes. A controller `load()` starts new history, so design the working set or API before using it for navigation. Measure peak memory with a large representative wardrobe. The pinned package uses full projection buffers for allocated cels and enforces a 512 MiB live ceiling.
7. **Dogfood the implemented Studio entry points.** Use a keyless offline fixture in an isolated workspace. Validate source RGBA, focus, save and re-entry, draft recovery, and ordinary and editable ZIPs. Include the prior body-hash archive failure in the checks before qualifying body publication. Keep paid PixelLab features and public release work separate.

## Prototype evidence and limits

The development-only [demo](../../app/editor-prototype.html) and its [adapter](../../app/src/ui/unified-frame-editor-prototype.ts) use the actual editor package. They open 15 frames and nine layer rows on the bundled Adventurer. The Chromium case moved a multipart sword across Walk frames 3 through 5, erased a body pixel on Cross punch, nudged a sample Standing joint, and verified shared Undo and Redo. Ctrl+S saved exact demo data to sessionStorage, which survived a reload in the same tab. Native frame stepping also crossed from Walk into Cross punch and then into Standing. This finding motivates the timeline API.

From `app`, rerun the [prototype browser case](../../app/test/e2e/studio.spec.ts) as a compatibility check:

```powershell
npm run e2e -- studio --workers=1 -g "native editor prototype shares range Move"
```

The demo uses one available drawn facing per clip and sample joint metadata. Its save covers the demo tab. Production Studio Save, linked mirror gestures, repeated playback, touch, and memory on large characters need their own integration evidence.

The qualified package provides scoped playback, native host tools and host Save. Atomic Studio writeback across body, equipment and joints remains implementation work. Verify API availability in the exact package artifact selected for implementation. Multiple source snapshots advertise version `0.1.0`.

## Acceptance for the receiving session

From PixelDoll Studio, open the editor on a real local character. Move a padded multipart item across three selected frames, switch layers and erase one body pixel on a different frame, then switch to Joints and correct a named animation-frame joint. Visit Standing and another move, return, and undo and redo the edits in chronological order. Save once. Reopen and reload the character to verify that exact pixels and joint metadata persisted. Exercise both a linked mirror and a repeated playback cell. Force a failed save and confirm the draft remains available for retry. Verify frame and layer targeting, clipping refusal, untouched bytes, fitting disclosure, and accepted versus editable export. Check the normal entry points on desktop and a short touch viewport.

| Area | Pass condition |
| --- | --- |
| Discovery and return | Give users a stray pixel, drifting sword and misplaced wrist without naming tools. Compare details-only entry with contextual shortcuts. Check Character, Item, Move and State details and a playing preview. Before Save, users can identify the destination and exact scope. On return, playback and focus resume in the invoking surface. |
| Native controls | Test the packed editor from Studio and verify standalone behavior separately. Use playback `A → B → A` with distinct occurrence durations. Playback, stepping and onion skin respect the active clip. Range Move visits each source once, while Pencil writes only the active cel. |
| Import, Save and recovery | Review and import an asset, edit its actual source and reopen it from Studio. Verify copied or accepted candidates follow the existing review lifecycle. Inject cross-tab draft takeover, overlap, transaction abort and lost acknowledgment. Verify that the whole save lands once or the draft remains recoverable. |
| Skeleton writeback | Verify the corrected joint reaches its intended consumer in an offline fixture. Historical requested poses and provider observations retain their original values. Test named joint selection with overlapping landmarks and safe cancellation during touch placement. |
| Mobile and memory | Check real touch at narrow portrait and short landscape sizes, including approximately 320×568 and 844×390. Exercise pan, pinch and a canceled gesture with Save reachable. Repeat keyboard-only with focus return. Measure peak memory through load, context switch, playback and Save on a realistic large wardrobe. |

During design review, name the first downstream consumer of animation-frame corrections. Revisit pre-acceptance editing if the accepted import flow leaves a real gap. Validate both choices against the actual save and review lifecycle before extending it.

The completion report should identify the working Studio entry points and the test commands and results. Keep the rollout conditional on user review and the agreed release gates.
