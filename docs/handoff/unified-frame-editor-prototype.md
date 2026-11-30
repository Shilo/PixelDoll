# Unified Frame Editor continuation handoff

## Assignment for the next session

Continue the proof of one editor workspace for pixels, alignment, and joints. Coordinate two GPT-6.2 Sol medium subagents. Give them independent ownership for the editor package API and the PixelDoll adapter and save design, then integrate their findings in the coordinator. Keep implementation and review in separate briefs. Read the repository instructions in each checkout before edits.

Keep the image editor's original theme. Control layout and availability may change through supported editor APIs. The same editor stays visible while switching Pencil, Eraser, Move, and Joints. PixelDoll entry points should preselect the requested frame, layer and tool, and users can switch after opening.

## Checkouts and references

| Purpose | Location |
| --- | --- |
| PixelDoll prototype checkout | C:/Programming_Files/Shilocity/PixelLab/PixelDoll-frame-editor, branch prototype/unified-frame-editor |
| Earlier Studio experiment | Local archive/embedded-frame-editor at 8c1605003. The owner chose to keep it local. |
| Editor package | C:/Programming_Files/Shilocity/pixeldoll-image-editor, main at 847fe89 at handoff |
| Local package | C:/Programming_Files/Shilocity/pixeldoll-editor-847fe89/pixeldoll-editor-0.1.0.tgz, SHA-256 d92f795992d59a0e304f87cb2d409021b7123fbc295a45825dec3868c54c156a |

Avoid the other PixelDoll checkout. It belongs to the paper-doll import session. Use the local packed dependency until a public pinned GitHub release is available. The archived branch is evidence and a source of reusable storage and joint helpers. The destination UI should follow the prototype, with the real editor controls visible.

- [Frame Editor roadmap and delivery gates](../design/frame-editor/delivery-plan.md)
- [Frame Editor user model](../design/frame-editor/README.md)
- [Data and safety contract](../design/frame-editor/data-and-safety.md)
- [Editor host controller contract](../../../../pixeldoll-image-editor/docs/architecture/host-controller.md)
- [Frame Editor board](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=282482235)
- [Deferred theme task](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=323349344)

## The prototype

From PixelDoll's prototype checkout, run the dev server from app and open /editor-prototype.html. Use the same origin and tab to test a saved demo draft across reload. The native tool rail, Layers panel and filmstrip are the actual package at commit 847fe89. The prototype uses the bundled Adventurer's equipped body and gear on Walk and Cross punch, the full frame sets for the selected drawn facings, and a protected reference slot. Walk uses East. Cross punch uses a drawn facing with actual artwork because its East row is transparent. Its two joint markers are sample metadata. The context strip provides a view jump, tool entry simulation, range fields, a temporary Joints control, and Save demo draft.

Start on the sword at Walk frame 3. Enter 3 through 5 and use native Move to nudge the item left. Choose Cross punch and select Body in native Layers. Erase a visible pixel. Jump to Standing reference, select Joints, and drag a marker or nudge it with an arrow while the canvas is focused. Undo across the three operations in reverse order, then redo and Save. Inspect the exact changed source addresses and reload. Save uses sessionStorage for the disposable demo and stays entirely offline. Session history is shared while the workspace is open. Reload restores accepted demo changes and starts fresh Undo history.

Prototype sources are [HTML](../../app/editor-prototype.html) and [adapter](../../app/src/ui/unified-frame-editor-prototype.ts). The targeted browser case is in [studio.spec.ts](../../app/test/e2e/studio.spec.ts). From app, run:

    npm run e2e -- studio --workers=1 -g "native editor prototype shares range Move"

## Verified prototype result

The Chromium case passed. The package opened 15 document frames and nine native layer rows. Native Move nudged the sword across Walk frames 3 through 5. Native Layers selected Body in Cross punch, and the canvas erased one pixel. The Joints interaction nudged a sample marker on Standing. The same controller session undid and redid the edits in order. Ctrl+S saved only changed demo cels and joint metadata, and reload restored the exact stored payload. Native stepping from the last Walk frame entered Cross punch, and stepping from the last Cross punch frame entered Standing. Those two observations establish why a supported timeline API is needed before adapting the editor's own filmstrip.

The native toolbox and desktop layout were exercised in Chromium. Touch, representative large characters, mirrored interaction, repeated playback, theme adaptation and real Studio publication were outside this run. The editor package and its theme were unchanged.

## Decisions for the next slice

1. **Use the package's native editor chrome.** Prototype with the existing toolbox and timeline. Hide or disable unsupported standalone commands visibly through package capabilities. Surface host Save with the same dispatch as Ctrl/Cmd+S and one honest pending/error state. Add a discoverable host Joints tool in the native rail, integrated with built-in activation, gesture cancellation and keyboard focus. Use a named joint inspector with editable coordinates beside it.
2. **Create a generic timeline API in the image editor before adapting the filmstrip.** The current filmstrip, playback, stepping and onion skin use document order. A single document preserves chronological Undo across clips, but the linear strip treats unrelated moves and the Standing reference as adjacent animation frames. Let a host supply a visible sequence and independent playback occurrences referencing stable source frames, including repeated source cells and their individual durations. Expose the current target and a separate selected range for Move. Consider data hooks for truthful thumbnail and read-only context labels. PixelDoll supplies IDs and domain labels through the package's generic API. Compare native and customizable variants before replacing a panel. The fallback is a host-provided timeline in the same editor via supported API.
3. **Use a character draft with stable addresses.** Start with all editable layers and frames of the current move and facing, with other moves and directions reachable in the same workspace. Establish how changing a view preserves the chronological draft, pan/zoom and Undo. Do not use controller.load() at every view switch because it replaces history. Measure peak live allocation, history, capture and host image decoding on a large realistic character before committing to keeping all cels resident. The package counts a full projection buffer for each allocated cel and has a 512 MiB live ceiling.
4. **Separate canvas movement from compositing order.** Pencil and Eraser write only the active native cel. Move operates on visibly selected distinct cels and the pieces of a logical item. Integer deltas preserve the pivot and reject a clipping group atomically. Keep ordering changes protected until their semantics are designed. A linked mirror or repeated occurrence is a reference to the same actual edit, with the appropriate flip for a mirrored horizontal move. Prove that identical artwork in independent source cells stays independent.
5. **Keep PixelDoll's domain responsibilities in PixelDoll.** It resolves item pieces, held padding, mirror aliases, source palette, display composition, joint meaning and publication. Keep source artwork editable and canonical As worn available as a comparison. Treat animation observations, Standing calibration and desired poses as distinct targets. A joint drag updates metadata and performs no raster deformation, network request or generation.
6. **Prove storage last through the unified workflow.** Reuse existing revision checks and addressed writers where correct. Publish body, equipment, guides and the durable draft checkpoint in one verified host commit, acknowledge the editor token after success, and retain the draft on conflict. Exercise body and equipment on the same sample and verify reopening, exact ZIP recovery and untouched bytes. The current prototype saves only to the demo tab. Large-memory behavior, true alias playback, anim-frame joint persistence and cross-target Studio publication still need verification. The earlier demo exposed a legacy hash mismatch during body archive replay; reproduce that before relying on the archived writer for production.

## Acceptance

On an offline character, a new user can identify the active cel, the confirmed Move range, and protected context. The user can move a padded multipart item over three selected source cels, erase one pixel on another layer, switch moves and adjust a named joint, then undo the changes in chronological order and save once. Include a repeated playback occurrence, a derived mirror, and Standing outside playback in the next validation. Verify keyboard and touch controls on desktop and a short mobile viewport. App integration remains developer-only until this workflow is validated and the owner reviews it.
