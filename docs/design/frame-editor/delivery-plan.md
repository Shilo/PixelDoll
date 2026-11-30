# Frame Editor delivery plan

Date: 2026-10-23. This is the agreed target and delivery sequence. The internal milestone below records implementation evidence. Its partial coverage leaves the phase checklists open.

## Outcome

A separate full-screen editor embedded in PixelDoll edits both body and equipment frames using Move, Draw, Erase and Joints. One recoverable draft spans targets, tools and frames. Save publishes reviewed local changes; Done returns to the same character/outfit context. Body editing is required for the first coherent local-editor release, with fitting safeguards rather than a permanent lock.

Read [product/UX](README.md), [data and safety](data-and-safety.md), [research/spikes](research-and-spikes.md) and [consensus](consensus.md) together. Their contracts control the tasks below. The earlier repair mock-up is reference evidence, not the implementation skeleton or a completed editor phase.


## Internal equipment milestone

The local development branch uses the verified `@pixeldoll/editor` tarball built from `847fe89`
(SHA-256 `d92f795992d59a0e304f87cb2d409021b7123fbc295a45825dec3868c54c156a`).
The package reference is a workstation file path. When the editor is available publicly, replace it
with the pinned GitHub release tarball and regenerate the npm lockfile with its integrity hash.

For the internal flow, enable Developer mode on the dev server. In an accepted item's **Quality**
section, **Edit frame** opens the preview's stored cell for the selected move and facing. Use the
**Fix frames** grid to choose a different starting cell or to exchange PNGs. Switch between editable
frames of that move and facing in one canvas with one Undo history. Move applies to every stored
piece in the active frame. Pencil and Eraser apply
to the selected piece, and Pencil uses exact RGB from the item's source art. **As worn** reuses the
canonical compositor. Existing body-cut masks and missing or stale equipment remain outside this slice.

Edits autosave to separate, per-session IndexedDB drafts. Reopening the same item and source facing
offers explicit restoration. Restoring creates one Undo step for the recovered pixels. The original
gesture history lives in the open editor. Drafts have a limit of eight sessions and 64 MiB of native
RGBA per item, move, and source facing.

Save compares the addressed cells and their linked mirrors, geometry, coverage, and cut masks with
fresh storage. It preserves unrelated frame edits, refuses overlapping edits, and uses the existing
atomic Fix frames item writer and Studio history. An edit that lands while Save prepares that history
can still trigger a retryable conflict at the transaction boundary. The accepted pixels, their
blobs, and the exact owned recovery draft checkpoint are written in one transaction. An aborted
transaction leaves the draft available for retry. The successful save returns to the originating
item or grid.

Character ZIP includes available frame-edit originals in its editable copy. Import verifies those
images and reports any history it had to drop. Engine sheets continue to use the accepted artwork.

This verifies one equipment item per session. The release checklist remains open for cross-target
drafts and atomic publication, portable draft recovery, body fitting, and durable joint edits.

### Standing-joint integration boundary

The developer-only preview uses the equipment editor's existing canvas and Undo history. **Edit
standing joints** opens a complete measured reference on the drawn facing, with its artwork
protected. A mirrored view resolves to its drawn source. The Studio test checks marker drag, named
nudging, chronological Undo, and raster byte equality. Returning restores the equipment view and
tool. Save to character publishes joint-only or mixed edits from the same committed canvas
snapshot. The device draft is consumed in the same transaction. Studio Undo and Redo restore
the saved pixels and joints together.

The checked standing writer and editable ZIP v2 support are implemented separately. ZIP v2 carries
accepted standing heads with exact artwork and measurement bindings, validates them on read, and
assigns the new local project ID on import. The internal mixed writer publishes equipment pixels,
the standing correction, and the owned editor checkpoint in one transaction. The preview stores
pending joint edits with equipment pixels on the device and restores them as one Undo step. Library
backup validates standing heads and rebinds valid revisions on conflict copies. Add Move, new
equipment Build, and existing equipment fitting check the approved binding at dispatch. Studio
quotes existing equipment fits from the saved project and asks for a fresh review when the binding
or remaining work changes. Guided Riding and the separate State joint-fit review bind the
calibration used for their decisions and refuse publication when that input changes.

### Body fitting integration boundary

The offline body planner stages one existing non-Standing source cell and its baked mirrors. It
rechecks affected gear, art, and guide inputs against fresh project data, and preserves the earlier
body images in frame history. Virtual mirrors contribute fitting impacts even when there is no
stored mirror row to write. The planner reports prior fit state for each affected item and cell.

The staged revision now carries fitting evidence against the accepted body, exact equipment
artwork and logical source cells. Linked mirrors receive their own display scopes. Later edits
keep earlier pending scopes and refresh the review when the same cell changes again. Preview
and engine projections are tested offline. Preview removes pending gear before hides, tuck and
cuts, and keeps valid unaffected cuts. The engine projection excludes whole unresolved items
and dependent variants while preserving the surviving outfit colors. The Export dialog includes
the stored original PNGs in its editable ZIP.

The internal body writer publishes the fitting record, body history, native PNGs and an optional
owned draft checkpoint in one checked write. It removes stale stored skeletons and attachments
and records image-bound guide denials while preserving provider measurements and requested
poses. Selected-frame Move starts, State capture, and equipment pose and grid fitting respect
those denials at the points where they consume guides. Stored queue reviews recheck the inputs
before dispatch.

In a keyless Developer-mode workspace copy, open **Fix frames**, choose **Body** and a move,
then select a drawn frame that uses artwork separate from Standing. The shared canvas offers
Move, Pencil with source colors, and Eraser. **Save to character** publishes directly to the copy
and records one Studio Undo step. Pending body edits live in the open canvas. Normal saved
characters still need durable body drafts, fitting review, and proof continuity across later
artwork changes before this entry can be enabled there.

In the same workspace copy, affected wardrobe items show **Needs fitting review**. Open the item's
**Quality** section and choose **Review fitting** to inspect the exact body and equipment pixels for
one displayed cell. Mark that cell **Reviewed compatible** to restore it to preview. A linked view
has its own review. Studio Undo reverses the confirmation, and a new edit to the reviewed cell
requires a new confirmation. Game export includes the item after its last pending cell is resolved.

Studio preview uses the fitting projection on the active and mounted characters. A moving attack
uses the ordinary action pose on ticks when the lower and upper cells have different resolved
equipment; compatible ticks keep layering. Export keeps the review in the editable copy. A Move
ZIP preserves the full editable character and scopes its game files to the selected move and
required references. Offline State capture carries fitting history when it can verify the clip
append. Item and Outfit ZIPs verify the source history before narrowing that evidence to the
exported items. Their artwork remains limited to the selected scope.

## Planning completion checklist

- [x] User scope captured: separate embedded tool, body/items, per-frame alignment, drawing/erasing, joints and saving; no implementation in this task.
- [x] Existing “Evaluate pixel editing scope” chat consulted through a proposal/challenge round.
- [x] Independent editor challenger consulted; prior audit findings checked against current safeguards.
- [x] Primary sources, alternatives, data risks and bounded spike agenda documented.
- [x] Final same-package agreement recorded from both reviewers; see consensus record.
- [x] Documentation links/format and planning-only commit scope checked; implementation excluded.

The agreement records and documentation checks support the completed planning boxes. They do not mean the implementation checkboxes below have started. The coordinator performs the scoped documentation commit after these checks.

## Dependencies and release order

```mermaid
flowchart TD
  A[Offline UX and contract spikes] --> B[Revision, history and archive foundation]
  B --> C[Full-screen shell and frame selection]
  C --> D[Body and item local pixel tools]
  D --> E[Joint correction and reviewed body save]
  E --> F[Coherent local-editor release]
  F --> G[Mapped external replacement and qualified power tools]
  F --> H[Explicit AI pose candidates after quality spike]
```

Foundational work may be developed behind an internal gate. An equipment-only intermediate build is not the promised complete editor. Avoid exposing body operations before the history/fitting/export contracts are integrated.

## E0 — Resolve and prototype the risky contracts offline

- [ ] Execute S1–S5 as isolated experiments with stored/synthetic frames: unified tasks, coordinates/mirrors, draft/archive/conflicts, body fitting and source palettes/overlap.
- [ ] Record observed results separately from assumptions; set a measured performance budget and bounded history limits.
- [ ] Verify current source seams before coding, because the checkout is evolving. Preserve existing structural guards, atomic `saveItem`, replacement-move invalidation, palette-repair records and candidate stamps.
- [ ] Refine editor labels/layout from task failures. Keep one document/session rather than adding a second novice wizard.

Exit: no unresolved contract blocker for body editing, source roles, conflict-safe Save or portable recovery. Failed optional custom-color/IK/mask experiments can defer those enhancements, not the core body/item requirement.

## E1 — Revision and save foundation

Proposed owners: small `app/src/lib/editor/` pure operation/domain module and existing storage/import/export modules. Exact files should follow current closest patterns at implementation time. Do not create a generic command framework, second queue or backend.

- [ ] Stable cell addresses, source-cell resolution, declared read/write sets, project/session draft IDs and expected input stamps.
- [ ] Copy-on-write pixel edits, image hashing/caching and bounded editor-session history, reconciled with existing narrow color-repair history.
- [ ] Recovery draft autosave separate from accepted data; checkpoint Save; Undo after Save creates a new dirty draft.
- [ ] Multi-target atomic publication through existing IndexedDB primitives; idempotent acknowledgment and meaningful overlap/dependency conflict detection.
- [ ] All publishing writers honor editor-sensitive revisions. Preserve unrelated nonoverlapping outfit/item work; late paid output remains a candidate if stale.
- [ ] Original/history/candidate reachability and loading; atomic history trimming and GC.
- [ ] Versioned editable-project envelope/migration, full accepted editable recovery and explicitly filtered engine projection, plus optional draft recovery export. Validate limits, no dangling references and old/new reader behavior.

Exit: body+item+metadata synthetic changes survive Undo/reload/ZIP/GC, and no target can be silently overwritten by another tab/job. No UI feature can bypass this publication path.

## E2 — One embedded screen and stable selection

Proposed owner: `app/src/studio/editor/`, sharing current sprite/composition primitives and app styling. Routing/navigation remains app-owned; do not create a separate site or iframe editor.

- [ ] Full-screen editor state/entry/exit integrated with the current Studio experience. Production currently renders Studio for non-dev routes; implement screen/history handling deliberately rather than relying on a hash that production ignores.
- [ ] Entry context from character/item/frame/issue; restore character/outfit/clip/facing/presentation/focus on exit. Unaccepted result entry visibly owns a candidate, and editor Save cannot bypass its original Keep/finish guards.
- [ ] Target list, body/item selection, visibility/solo, Parts disclosure, actual-cell filmstrip and visible scope; source/as-worn comparison.
- [ ] Shared canvas with exact palette rendering, integer physical-pixel scaling, pan/zoom, 1× check, grid/onion skins and draft playback with edits paused.
- [ ] Save/Done/draft state, dirty Back handling and targeted impact review. Use current app controls/tokens; no GlassKit, duplicate theme or new drawing dependency.
- [ ] Keyboard ownership, gesture cancellation, accessible target/joint lists and responsive sheets. Clear held world movement on entry; editor shortcuts cannot trigger gameplay.

Exit: users can select and inspect any valid body/item frame through one session without target ambiguity or lost return context. Missing skeleton data does not disable the canvas.

## E3 — Local tools on body and equipment

- [ ] Move selected item/body artwork, integer nudges/numeric input, known metadata translation and original comparison.
- [ ] Whole character/all wardrobe alternatives: stamped membership, complete pieces, source/mirror vector preview, one pending transform, and rejection of any member's clipping.
- [ ] Single-pixel Draw/Erase, source-role color selection and picker, existing fixed source shades and B15 region-aware body writes.
- [ ] Minimal rectangular selection for bounded move/edit; explicit single-frame painting scope. General cross-pose stamping remains deferred.
- [ ] Restore from actual retained sources only. Logical fg/bg pieces move coherently; front/back transfer ships only after its union/composition tests pass.
- [ ] Clear reset/cancel and one-gesture Undo; untouched cells and palette roles remain byte-identical.

Exit: body-only drift, sword shift, stray pixel, missing contour and source-color repair can be performed in one draft. Core source-palette limits are disclosed; arbitrary custom RGB is not silently approximated.

## E4 — Joints, fitting review and coherent local release

- [ ] Detected/corrected/desired/reference/attachment records remain distinct. Direct joint list/drag/numeric/keyboard editing is available without raster deformation.
- [ ] Manually rescue incomplete estimates from retained artwork and re-enable only eligible generation; no re-generation of successful art needed.
- [ ] Body diffs create truthful fitting/reference/observation impacts. Review affected gear against the final draft, repair it, mark Reviewed compatible, or preserve Needs fitting review.
- [ ] Conservative first export: unresolved affected items are excluded as whole items with explicit review, not silently accepted or discarded. Full editable recovery retains them. Ordinary preview suppresses affected unreviewed cells with an actionable note; explicit editor WIP comparison retains access, and unaffected frames remain available.
- [ ] Metadata-only correction preserves image bytes; known translations transform or invalidate dependent guides explicitly. No free operation issues PixelLab requests.
- [ ] Current QA, historical generation QA and human decisions remain separate. Structural failures are non-overridable.
- [ ] Full acceptance matrix below passes on the actual integrated snapshot and the required pinned toolchain. Fresh visual task evidence qualifies what has been tested.

Exit: release the coherent local Frame Editor, including Body. Publish accurate docs and limits; do not claim IK, general animation authoring, arbitrary RGB or paid single-frame repair if not qualified.

## E5 — Qualified power and external finishing

- [ ] Mapped PNG replace/export package with fixed geometry, stable target mapping, expected source stamps, source palette/ownership validation and diff review.
- [ ] Explicit range transforms, pose copy and occurrence-only cell duplication only after complete coverage/mirror semantics are validated.
- [ ] New fixed/custom colors or new material roles after the palette-ownership spike; no global ramp rebuild.
- [ ] Optional per-pair outfit masks only with complete compositor/runtime/export semantics.
- [ ] Optional finer per-cell export of partially reviewed items only with an audited portable coverage contract.

These extend the same editor. They do not add another document engine or turn project recovery into an unsafe sheet-edit hack.

## E6 — Explicit paid candidates within the same editor

- [ ] Run the separately scoped S6 quality experiment, rechecking current permitted REST contracts, tier and actual estimate/budget first.
- [ ] Desired pose drafting can exist free before generation is enabled. Optional two-bone IK assists only desired pose authoring.
- [ ] Request preview separates submitted poses/billing from approved replacement frames and identifies reference/target stamps.
- [ ] Candidate comparison preserves accepted body/items and neighbors; selection/publication is explicit and Undoable locally.
- [ ] Unknown/lost paid responses reconcile existing job IDs; no automatic resend, charge on dragging or completion-time auto-apply.

If single-frame pose replacement produces poor seams/identity, offer honest full-clip candidates and keep deterministic local fixes. This is a quality limit, not permission to claim old frozen-neighbor legacy endpoints are available.

## Acceptance matrix

| Scenario | Required result |
| --- | --- |
| Shift a sword by one pixel | Only selected item/source cells change; body/pivot/other items remain exact. |
| Repair a body contour and item grip in one session | Both stay in one draft/history; reviewed Save publishes together and identifies other affected gear. |
| Move Body alone | Gear does not move silently; effective guides transform/invalidate, fitting review is explicit. |
| Move Whole character | All stamped compatible alternatives/pieces transform once, even hidden; any edge loss or late member change prevents partial save. |
| Edit source/mirrored view | Linked vector reflection is visible; independent view materializes complete rows; no double transform. |
| Paint one of two deduplicated cells | Other addressed cell stays exact. Repeated logical occurrences disclose their linkage. |
| Correct a wrist with no complete estimate | No raster/paid call changes; original measurement retained; valid manually reviewed metadata can rescue readiness. |
| Draft a different pose | Old art remains; no charge until explicit Generate; desired versus detected values remain distinct. |
| Paint a recolored shirt or outline | Correct source role/B15 identity retained; other ramps/variants/items unchanged. |
| Move fg/bg item or transfer a pixel | Defined visible union and occlusion result preserved; no slot-wide ordering surprise. |
| Inspect tucked hair | Source art stays independent of outfit mask; no permanent deletion to fit one hat. |
| Save, then Undo | Accepted project remains saved; Undo creates a dirty draft requiring Save to publish reversal. |
| Edit unaccepted result or shared fitted copy | Candidate Save cannot bypass Keep/finish; local copy changes cannot mutate immutable library snapshots or other characters. |
| Quota failure, reload or aborted save | No false Saved status; accepted revision intact; draft/recovery remains available. |
| Another tab/job changes target | Meaningful conflict preserves both results; no stale whole-item overwrite. |
| Editable export/import and GC | Current/original/required history and observations survive with identical hashes; unsupported versions fail clearly. |
| Engine export with unreviewed body-dependent gear | Clear whole-item exclusion; no silent stale output, fabricated pass or forced paid refit. |
| Keyboard/touch/320 px/landscape | Target/scope/Save usable; drawing versus navigation unambiguous; no physical-phone claim. |
| Large wardrobe drag | One pending transform, no encode/hash per pointer event; measured responsiveness meets the budget defined by the spike. |

Use stored shield, helmet and cape failures plus valid tiny disconnected detail. Verify current engine targets when their semantics change; do not substitute JSON validation for a native engine execution claim. Existing Unit/Playwright/toolchain commands remain authoritative; documentation-only work does not require rerunning unrelated suites.

## Current task exclusions

No application UI/code/schema implementation, dependency installation, PixelLab spend, credential access, production build/deploy, release or unrelated code commit. The only current deliverable is the reviewed research/planning package and its scoped documentation commit.
