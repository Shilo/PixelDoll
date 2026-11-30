# Implement the unified Frame Editor in PixelDoll

## Assignment for the receiving session

Implement the actual integration in PixelDoll Studio. Use the embedded pixel editor as the editing workspace for **pixel drawing and erasing, moving body and equipment artwork across frames and layers, and editing skeleton joints**. The deliverable is a Studio workflow that opens and saves real local characters. The existing demo proves several editor behaviors and serves as a regression fixture.

Use two **GPT-6.2 Sol medium** subagents. Assign one the generic image editor API and packaged consumer checks. Assign the other the PixelDoll adapter and revision-checked save path. Give them distinct file ownership and use dedicated worktrees where needed. The coordinator owns Studio entry points, integration tests and the final integrated result. Use separate review briefs after implementation. Read each checkout's repository instructions before editing. Track the work on the existing Frame Editor card.

The owner wants the actual image editor visible throughout. Keep its original theme and use its canvas, tool rail, timeline and Layers panel. Tailor controls through supported APIs. PixelDoll should open on the requested frame, layer and tool based on where the user entered. Users can switch tools, layers, frames, moves and facings inside the same workspace.

## Checkouts and dependency

| Purpose | Location |
| --- | --- |
| PixelDoll continuation checkout | `C:/Programming_Files/Shilocity/PixelLab/PixelDoll-frame-editor`. The starting branch is `prototype/unified-frame-editor` at `3c163766f` before this handoff. Start a dedicated implementation branch from the handoff commit. |
| Earlier Studio experiment | Local branch `archive/embedded-frame-editor` at `8c1605003`. The owner chose to keep the archive local. Reuse helpers where they meet the unified integration contract. |
| Editor package | `C:/Programming_Files/Shilocity/pixeldoll-image-editor`. At this handoff, `main` is at `57e54e2` with work in progress in source, docs and screenshots. Coordinate with that session before package edits. Preserve its working tree and establish a clean implementation base. |
| Pinned local tarball | `C:/Programming_Files/Shilocity/pixeldoll-editor-847fe89/pixeldoll-editor-0.1.0.tgz`, editor commit `847fe89`, SHA-256 `d92f795992d59a0e304f87cb2d409021b7123fbc295a45825dec3868c54c156a`. This is the build the prototype actually consumes. |

Use the named frame-editor checkout. The separate `PixelDoll` checkout belongs to the paper-doll import session. The editor's newer working tree and the pinned tarball are different snapshots. Inspect the current API and coordinate any pending changes before selecting the source commit for a new pack. Verify the archive and hash against Studio's stock build guard. Keep the dependency local for development. The pinned public GitHub release asset is a separate release step when the owner publishes the package.

- [Frame Editor roadmap](../design/frame-editor/delivery-plan.md)
- [Frame Editor user model](../design/frame-editor/README.md)
- [Data and safety contract](../design/frame-editor/data-and-safety.md)
- [Editor host controller contract](../../../../pixeldoll-image-editor/docs/architecture/host-controller.md)
- [Frame Editor board card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=282482235)
- [Deferred theme task](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=323349344)

## Build the real integration

1. **Open the right place in Studio.** Wire the character, move and item entry points to one editor surface. **Edit frame** selects the relevant frame and layer with a pixel tool. **Adjust alignment** opens in Move. **Edit joints** opens in Joints with the intended animation frame or explicitly selected Standing reference. Focus returns to the invoking control when the user leaves. Use the native editor panels and allow free switching after entry.
2. **Extend the editor API before customizing the timeline.** Expose a host-supplied frame sequence and playback occurrences with stable source frame IDs and individual durations. Keep the active drawing frame distinct from the selected Move range. Scope the filmstrip, stepping, playback and onion skin to the active clip. Standing remains reachable as reference context outside animation playback. Support labels and thumbnails that communicate which artwork is writable and which views are linked. Reuse the native timeline with these hooks. Only consider replacing that panel through a supported API if a real workflow proves the native controls misleading. Keep the package generic.
3. **Integrate tools in the native rail.** Add a supported host tool entry and active state for Joints, with a named inspector, drag, numeric controls and keyboard nudges. Hide or disable inappropriate standalone open, export and structure actions through the editor interface. Route the visible Save and Ctrl/Cmd+S through the same host callback. Preserve gesture cancellation, keyboard focus and editor styling.
4. **Edit real pixels and move real layers.** Supply all relevant editable body and equipment layers and frames for the selected move and facing. Keep the rest of the character reachable in the same workspace. Pencil and Eraser write to the active source cel and respect its palette and native bounds. Move translates the chosen body or item artwork, including linked foreground/background pieces, over the visible selection of distinct source cells. Keep pivots fixed and reject a clipping batch atomically. Treat canvas translation and layer stacking or timeline reordering as separate operations. Derive mirrored coordinates and deduplicate repeated playback occurrences. Preserve independently addressed cells even when their image bytes match.
5. **Edit and persist skeleton joints.** Show joints on the same canvas while preserving the user's view and target when switching tools. Support real animation-frame observations and explicitly targeted Standing calibration. Preserve original measurements and pose provenance. A correction updates local metadata and leaves raster artwork intact. A desired pose remains separate from an accepted observation. The archived Standing adapter is a useful starting point, and its save behavior does not establish animation-frame editing.
6. **Persist the unified draft into the character.** Reuse checked frame and joint writers where their scope fits. Capture one committed revision and publish its addressed body, equipment and guide changes, associated fitting consequences, and owned draft checkpoint in one guarded operation. Acknowledge the capture token only once storage succeeds. Retain edits after conflicts and aborted saves. Keep one chronological Undo history across tool and context switches. A controller `load()` starts new history, so design the working set or API before using it for navigation. Measure peak memory with a large representative wardrobe. The pinned package uses full projection buffers for allocated cels and enforces a 512 MiB live ceiling.
7. **Dogfood the implemented Studio entry points.** Use a keyless offline fixture in an isolated workspace. Validate source RGBA, focus, save and re-entry, draft recovery, and ordinary and editable ZIPs. Include the prior body-hash archive failure in the checks before qualifying body publication. Keep paid PixelLab features and public release work separate.

## Prototype evidence and limits

The development-only [demo](../../app/editor-prototype.html) and its [adapter](../../app/src/ui/unified-frame-editor-prototype.ts) use the actual editor package. They open 15 frames and nine layer rows on the bundled Adventurer. The Chromium case moved a multipart sword across Walk frames 3 through 5, erased a body pixel on Cross punch, nudged a sample Standing joint, and verified shared Undo and Redo. Ctrl+S saved exact demo data to sessionStorage, which survived a reload in the same tab. Native frame stepping also crossed from Walk into Cross punch and then into Standing. This finding motivates the timeline API.

From `app`, rerun the [prototype browser case](../../app/test/e2e/studio.spec.ts) as a compatibility check:

```powershell
npm run e2e -- studio --workers=1 -g "native editor prototype shares range Move"
```

The demo uses one available drawn facing per clip and sample joint metadata. Its save covers the demo tab. Production Studio Save, linked mirror gestures, repeated playback, touch, and memory on large characters need their own integration evidence.

## Acceptance for the receiving session

From PixelDoll Studio, open the editor on a real local character. Move a padded multipart item across three selected frames, switch layers and erase one body pixel on a different frame, then switch to Joints and correct a named animation-frame joint. Visit Standing and another move, return, and undo and redo the edits in chronological order. Save once. Reopen and reload the character to verify that exact pixels and joint metadata persisted. Exercise both a linked mirror and a repeated playback cell. Force a failed save and confirm the draft remains available for retry. Verify frame and layer targeting, clipping refusal, untouched bytes, fitting disclosure, and accepted versus editable export. Check the normal entry points on desktop and a short touch viewport.

The completion report should identify the working Studio entry points and the test commands and results. Keep the rollout conditional on user review and the agreed release gates.
