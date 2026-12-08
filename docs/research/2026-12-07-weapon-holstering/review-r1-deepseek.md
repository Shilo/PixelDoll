# Stow, round 1 review (DeepSeek)

Scope: uncommitted round 1 changes of Core data (`store/manifest.ts`, `store/artwork.ts`, `compose/follow.ts`,
`compose/stow.ts`, export wiring except `godot.ts` and `unity.ts`, `studio/experience/presentation.ts`,
`equipment/copy.ts`), Runtime (`runtime/paperdoll.js`, `runtime/colors.js`, `javascript.ts`, `phaser.ts`,
`phaser-ae.ts`, `gdevelop.ts`, `agent-docs.ts`) and Generation (`items/stow-generate.ts`). `godot.ts`, `unity.ts` and
the Svelte UI files were skipped as instructed. No tests, builds or servers were run; findings come from reading the diff,
the design docs and the test-matrix. The tree changed while this review ran (the UI round landed `presentation.ts` edits
and new Studio files), so line numbers are as of that snapshot.

## Findings

### 1. major - Adjust frame does not reframe or account for `stow.layer`

`app/src/lib/rig/reframe.ts:417` (`frameUses`) and `app/src/lib/rig/reframe.ts:713` (the per-item rewrite) use
`item.layers` directly.

Failure scenario: a held item has a stowed look; the user runs Adjust frame (size change or down shift). The rewrite
translates, crops and re-keys every layer and `dressed` reference, updates `rig.cell`, then `rehash` makes the item
current for the new body. `stow.layer` is untouched: its cells keep pointing at the old, untranslated images and its
`cell`/`pivot` stay at the old size. The stowed look now draws at the wrong scale and offset relative to the resized
body, and because `frameUses` also misses those hashes, `frameClips` never warns that the resize cuts the stowed art.
Regenerating is the only recovery, and the failure is silent.

Fix: use `itemArtLayers(item)` in `frameUses`, and in the reframe loop apply the same cell move plus `cell`/`pivot`
translation to `item.stow.layer` (crop and re-key its cells like a normal layer). The `layer.cell`/`pivot` adjustment
at `reframe.ts:714-715` must run for it too.

### 2. minor - `stowView` drops the "hidden while stowed" record for stale bodies and body gaps

`app/src/lib/compose/stow.ts:127`.

Failure scenario: an item's `baseHash` no longer matches the rig (stale item) or the body has a gap in a clip and
facing. `stowView` returns early with `continue` before the `hidden.push`, so `stowInfo.hidden` stays empty for that
clip. `export.ts:387` builds the "Hidden while stowed in <moves>" note only from `stowInfo.hidden`. The export therefore
ships a `@stowed` variant that is omitted in almost every clip (the variant only keeps its drawn Standing cells), and
the README says nothing about it. The same happens for a facing whose stowed Standing art is missing, which is recorded,
but the stale body case is not.

Fix: in the missing-cell branch, record `hidden` when `!follows` or when the body cells are missing, before
`continue`:

```ts
if (!follows || missingCells(m, body!, clip.id, dir, cells, read).length) {
	hidden.push({ clip: clip.id, direction: dir });
	continue;
}
```

### 3. minor - Export validation accepts a stowed variant whose owner is absent

`app/src/lib/export/generic.ts:118-126`.

Failure scenario: a hand-built or future edited export has `stowed: true`, `variantOf: "gone"` and an id
`gone@stowed`. The check only tests the id shape (`stowedId(it.variantOf)`), so it passes; `test-matrix.md` case 126
expects "a missing owner" to be rejected. Nothing in the shipped pipeline produces this today, so it is defensive only.

Fix: add `itemIds.has(it.variantOf)` (and, for parity with the manifest spec, that the owner's slot is `class: 'held'`)
to the `stowed` predicate. The reserved `@stowed` id (test-matrix open item 1) can be rejected in the same place by
checking stored item ids for `@stowed`.

### 4. minor - A stowed look with no valid cell still exports an empty variant

`app/src/lib/compose/stow.ts:94` and `:208`.

Failure scenario: all of an item's stow blobs are missing or unreadable (test-matrix case 31). `stowable` checks only
that `item.stow` exists, so `stowView` adds a `@stowed` variant whose layer has no valid cells. Every export then writes
the variant, transparent sheets for every clip and facing, and omission rows that name it everywhere, with no art to
justify any of it. Play still works (the variant is hidden by omissions), but the package grows for nothing and the
export README gains a confusing "hidden while stowed" note.

Fix: before adding a variant, require at least one valid cell in `stow.layer` (for example any `read(source, clip, dir,
0).valid` over the drawn facings, or a helper on `stow.layer.cells`), and skip the owner and its depth otherwise.

### 5. minor - Generation's `side` check runs for left-hand placements, against coordinator decision 4

`app/src/lib/items/stow-generate.ts:534-542`.

Failure scenario: an off-hand item, or a shield, generates with the left placement ("a shield sits centered on the
back"). The implementation applies `side` with a mirrored sign instead of skipping it, while the implementation log's
coordinator decision 4 says "a left-hand placement (centered shield, off-hand items) skips `side`". A centered shield
that peeks a little further than the tolerance on one side gets a false "Needs a look" entry, and the test matrix case
70 does not mention the left-hand exception, so the intent is recorded inconsistently across the three docs.

Fix: decide one behavior and make all three agree. If decision 4 stands, return no `side` check for
`src.hand === 'left'`; if the mirrored sign is preferred, update the log decision and the matrix case instead. Either
way the check stays flag-only.

### 6. minor - Generation hardcodes the `back` target instead of reading the item's target row

`app/src/lib/items/stow-generate.ts:343` (`STOW_TARGETS.back.placement`) and `:648-655`
(`target: 'back'` in `finishStow`).

Failure scenario: `ItemStow.target` exists precisely so a second target (waist, hip) is one data row plus art. When
that row lands, `stowPrompt` would still describe the back and `finishStow` would still write `target: 'back'` and the
back role, because neither reads the source item's `stow.target` (or a target passed through `StowSource`). The first
regeneration after adding the second target silently overwrites the target.

Fix: carry `target: StowTargetId` (from `item.stow?.target ?? 'back'`) in `StowSource` and use
`STOW_TARGETS[src.target]` in both places.

### 7. minor - Project load assumes a present `stow.layer` is an object

`app/src/lib/store/artwork.ts:27` (`itemArtLayers`) and `app/src/lib/store/project.ts:205`.

Failure scenario: a stored record with `stow` present but `layer` missing or not an object (a partial or future
write; the archive importer explicitly validates this shape at `store/import.ts:236`). `itemArtLayers` returns
`[...layers, undefined]`, and the load walk dereferences `l.cells`, throwing a TypeError instead of reporting the
artwork as damaged or missing. `artworkRefs` has the same assumption and runs in GC, backup and workspace scans.

Fix: make `itemArtLayers` skip a non-object `stow.layer` (and let `itemArtHashes`/`artworkRefs` see only well-formed
layers), or validate the shape in `loadProjectRecord` the way `manifestShape` does and report it through the existing
`damagedTrack` path.

### 8. minor - Test-matrix cases with no test in the round

The new specs (`stow.test.ts`, `stow-runtime.test.ts`, `stow-generate.test.ts`, `follow.test.ts` additions) cover the
core rule, the back joint, depth, mirroring, omissions, the comparator, layering, the adapters, export baking,
Aseprite, copies and the generation route well. These matrix cases are still uncovered at their cheapest level:

- Case 82 and 165, recolor of the stowed look: `runtime/colors.js:47` is the only recolor hook for `stow.layer` and no
  test recolors an item with a stowed look. A typo there (or in the layerImages fallback) would pass every existing
  test while stowed pixels keep their generated colors.
- Cases 24 to 29 and 168/169, store paths: project load, editable import, backup and restore, recently deleted restore,
  cloud sync and GC never exercise a stowed look, so the shared-hash-walk claim is only tested through
  `itemArtHashes`/`artworkRefs` in `stow.test.ts` (case 30 and 31, dedupe and missing blob, are also untested).
- Cases 17 and 18, body fitting and stale bodies: neither a fitted projection's own back joint nor the stale
  `baseHash` behavior has a test (finding 2 is exactly the gap in the stale branch).
- Cases 14 and 15, back slot switch: the follow tests prove the back slot follows the back joint, but not that a
  cape's already drawn frames are byte-identical after the switch.
- Cases 23, 33 and 126, export edges: `materializeStow`'s all-transparent becomes `null` path, a positive
  `zOverrides` `stow_back` case in `export-validation.test.ts` (only the error text was updated) and the missing-owner
  rejection (finding 3) have no assertion.
- Cases 56, 57 and 59, runtime edges: `setDirection` while stowed, a non-layered `playRole` while stowed, and a stowed
  variant without an attack cell in a layered action are not asserted.
- Cases 109/156 and 159 to 161, two stowed hands and back-slot depth: the equal-z slot order for main and off hand, the
  shield and the bow over quiver combinations are untested.
- Case 20 (duplicate on the same character) assumes a flow the app does not have; the log says so, but the matrix
  still lists it as an expected outcome. Update the case rather than the code.

Fix: add the missing cheap assertions, most importantly the recolor one (case 82) and the stale-body note (finding 2);
record the duplicate case as "no such action" in the matrix.

## Verified without a finding

- `shownItems` returns the `variantOf` plus `stowed: true` variant for `class: 'held'` slots, drops held items without
  one, leaves non-held slots and tuck variants on the old rule, and never reads the `@stowed` id text.
- Every runtime caller in this round threads the flag: `drawList`, `exportOutfit` (cache key
  `[clip, dir, stowed, items]`), `drawList`'s callers, `dollPixels`, `composeCell`, `prepareActionSet`,
  `composeLayeredAction` (key includes the flag), `canExportLayerAction`, `exportedDraws`, `exportedActionDraws`,
  plus the JavaScript, Phaser, Phaser AE and GDevelop controllers (each setter rechecks a running layered action, and
  the JavaScript and Phaser AE paths invalidate their draw caches). Phaser and GDevelop build their nodes from the
  roles present in the data, so `stow_back` gets a node.
- The back joint is `NECK + 0.35 * (hipMid - NECK)`, uses tracked anchors only when both parts exist in both cells,
  otherwise keypoints, never mixes, and mirrors with the facing; the turn bone is hip midpoint to NECK. `jointPair` is
  exported and `defaultFollowJoint` returns `back` for the built-in slot and back-profile custom slots while storing no
  derived value.
- `stowView` is memoized by project identity, returns the input unchanged when nothing stowable exists, adds depth only
  as derived `zOverrides` in the view, keeps the saved slots and items untouched, prefers drawn cells, treats a
  clip/facing all or nothing, and mirrors through `layerCell`. `materializeStow` re-keys with real `cellHash` values
  and drops the saved field.
- `withTuckVariants` keeps stowed variants but never uses them as covers; `projectExportIdentity` maps them to
  `<public owner>@stowed`; `validate` accepts the single `main` stow layer and stow roles in `zOverrides`; omissions are
  per shown id; Aseprite writes the variant hidden; baked and RPG Maker notes say the hand look is baked.
- Generation uses Pro Flash `edit-image-pro-flash`, `method: "text"`, `no_background: true` on the chroma Standing copy
  with the held art sidecar, packs at most three facings, never resends, keeps failed-call receipts, snaps to the held
  palette before saving, and checks only flag. `finishStow` saves even when every check fired.
- `copyShell` drops `stow` for cross-character copies and keeps it through `moveProject`/`retainItemMoves`, direction
  pruning and the recently-deleted trim.
