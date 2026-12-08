# Stow round 1: independent code review (Opus)

Scope: the uncommitted round 1 code for Core data, Runtime and Generation (see the brief in implementation-log.md).
Excluded: `godot.ts`, `unity.ts` and `.svelte` files. Line numbers are as of this review. Nothing in the repo was edited
except this file. Verification used one scratch Vitest file outside the repo (a copy of the `stow.test.ts` fixture);
everything else is from reading the code.

## Summary

No blocker found. The core path holds up: the variant is selected only by `variantOf` plus `stowed`, never doubles with
the hand art, recolor reaches moved stowed cells in the Studio order (verified), drawn cape frames are untouched by the
back joint switch (follow only fills missing cells), the role ordinal leaves every existing `bg`/`fg` order unchanged,
every new cache (`exportOutfit`, `composeLayeredAction`, JS `#frame`, Phaser AE `version`) is keyed by or cleared on the
flag, and the shared hash walk reaches load, import, backup, sync (`characterArtworkRefs`), trash recovery and GC.

Findings: 1 major (paid results can be thrown away), 7 minor.

## Findings

### 1. Major: `generateStow` throws away landed, paid calls

- Where: `app/src/lib/items/stow-generate.ts:690-724` (`generateStow`).
- Scenario: an 8-direction character makes two calls. (a) Call 1's result blob is missing from storage: the loop throws
  `itemRoute.errors.savedFrameMissing` and call 2's finished, paid art is never built or saved. (b) The user cancels
  after call 1 was enqueued: `throwIfAborted` throws before call 2, and call 1 keeps running and is billed
  (`queue.ts:1615`: "orchestration cancellation stops publication, never aborts a paid HTTP request") but its result
  is dropped. Because the seed is random per run (`newSeed`), a retry is a new paid request instead of reusing the
  stored record (the queue only dedupes identical seeded requests, `queue.ts:1589`).
- Fix: treat a missing blob as a failed call for its facings (keep the receipt, push no image), and settle every record
  that was already enqueued before rethrowing an abort, returning what landed. Alternatively return the seed and let
  the UI round reuse it on retry, so the queue hands back the stored records at no cost.
- Verified: by reading (`queue.ts` enqueue contract and the `generateStow` loop). Not run.

### 2. Minor: an unknown stow target named like an `Object.prototype` member crashes the view

- Where: `app/src/lib/compose/stow.ts:81` (`!!STOW_TARGETS[item.stow.target]`) and `:109`.
- Scenario: a saved or imported item with `stow.target: "constructor"` (or `toString`) passes `stowable`, then
  `jointPair` receives `undefined` as the joint and throws `TypeError: parts is not iterable`; every presentation build
  for that character fails (a bricked Studio view). `manifestShape` (`store/import.ts:236`) only checks that
  `stow.layer` is an object. A future target id like `waist` is handled correctly (undefined, skipped).
- Fix: `Object.hasOwn(STOW_TARGETS, item.stow.target)` in `stowable`, and reject a non-string target in `manifestShape`.
- Verified: yes, scratch test (`stowView(p)` throws `TypeError: parts is not iterable`).

### 3. Minor: the `side` check runs for left-hand items, against coordinator decision 4

- Where: `app/src/lib/items/stow-generate.ts:476-485` (`stowChecks`); enshrined by
  `test/unit/stow-generate.test.ts:390` ("the left hand expects the mirrored shoulders").
- Scenario: decision 4 in implementation-log.md says a left-hand placement (centered shield, off-hand items) skips
  `side`. The code checks it with mirrored shoulders. A narrow off-hand item drawn centered (which the left placement
  sentence invites for shields) can flag "Needs a look" although the result is what the prompt asked for. Flag only, so
  nothing blocks, but the UI will show a false warning.
- Fix: either skip `side` when `src.hand === 'left'` (decision 4) or amend decision 4 and the log; the code and the
  decision must agree.
- Verified: by reading the code and the test.

### 4. Minor: restoring a deleted move does not restore stow rows that deleting it trimmed

- Where: trimming now uses `itemArtLayers` (`rig/moves.ts:12`, `store/recently-deleted.ts:223`), but `restoreMove`
  (`rig/moves.ts:104-125`) and its `owns` test (`:70-77`) still walk `item.layers` only.
- Scenario: deleting a one-cell standing move that is a stowed look's source (or, later, any move with per-move stow
  frames) drops those stow cells; Undo through Recently deleted brings the move back but not the stow cells, so that
  facing hides while stowed for good. In the MVP this needs the stow's Standing move to be deletable, so it is latent,
  but plan-v2 decision 8 asks to leave room for per-move stow frames.
- Fix: in `restoreMove`, also restore `was.stow?.layer` rows into `item.stow?.layer` (match the stow layer to the stow
  layer, not by `id`, see finding 5) and count them in `owns`.
- Verified: by reading.

### 5. Minor: the stow layer reuses the id `main`, which id-keyed records cannot tell from the hand layer

- Where: `stow-generate.ts:660` (`id: 'main'`), `store/artwork.ts:49-50` (frame edits find layers by id in
  `item.layers`), item palette repairs, `export/recovery.ts` (uses a separate label, fine).
- Scenario: phase 1b adds Edit image per stowed facing. If it records `frameEdits` like other edits, the entry's layer id
  `main` resolves to the hand layer: history size checks, Undo of an edit and palette repair would read or write hand
  art. Nothing in round 1 writes such a record yet, so this is a trap for the UI round, not a live bug.
- Fix: give stow edits an explicit target (for example a `stow: true` marker on the edit) or a distinct layer id, before
  the Image Editor path lands.
- Verified: by reading; no UI code exists yet.

### 6. Minor: owners shown only as drawn (unfitted, or drawn for an earlier body) get no "Hidden while stowed" note

- Where: `app/src/lib/compose/stow.ts:127` (`if (!follows || ...) continue;` before `hidden.push`).
- Scenario: an item copied unfitted from another character loses `stow` (copyShell), but nothing stops the user from
  then generating a stowed look on it (`stowSource` does not refuse `unfitted`). That look shows in Standing only:
  export omissions hide it in every other move (correct), but `stowInfo().hidden` is empty, so the export notes and the
  future UI say nothing about why it vanishes while stowed. (Stale owners are left out of exports anyway.)
- Fix: when `!follows`, push `{ clip, direction }` to `hidden` for facings where the body is drawn and the stow layer has
  no drawn cell; or have `stowSource` refuse unfitted items with a clear message.
- Verified: by reading.

### 7. Minor: one damaged stow blob blocks the whole character export (test-matrix case 31)

- Where: `app/src/lib/export/build.ts:266` (every `itemArtHashes` hash must load or the export is blocked with "Some
  saved images are damaged") and `store/project.ts:186-191` (strict load unless `allowMissingImages`).
- Scenario: test-matrix case 31 expects a missing stow blob to leave the hand art working and only hide the stowed look.
  Today it behaves exactly like a damaged hand cell: the export is refused. Consistent, but stricter than the matrix and
  than AGENTS.md's "prefer a visible fallback" for an optional look.
- Fix: either accept it and update case 31, or skip stow hashes in the strict checks and drop an unreadable stow layer
  (with a note), so the item exports with the hand look and hides while stowed.
- Verified: by reading.

### 8. Minor: generation assumes a symmetric held canvas and a sidecar no taller than the frame

- Where: `stow-generate.ts:120-121` (`pad = frame.x - m.rig.pivot.x`), `:653` (`padImg(snapped, pad)`), `:266-269`
  (sidecar `ref.y` clamped to `h - ref.art.h`).
- Scenario: (a) a held layer whose `cell`/`pivot` is not the rig cell grown by the same pad on every side (imported or
  older art) gets a stow image whose size differs from `stow.layer.cell`; `artworkRefs` size checks then fail on backup
  restore or import. (b) Held art taller than the rig cell (a spear on a padded canvas) is clipped in the sidecar, which
  weakens identity and makes the `length` check compare against a longer item than the model was shown.
- Fix: (a) build the stored canvas from `layerFrame(rig, main)`: size `frame.w x frame.h`, offset
  `(frame.x - rig.pivot.x, frame.y - rig.pivot.y)`. (b) Scale nothing; instead refuse or shrink-pack (taller canvas up to
  256) when `ref.art.h > h`, or note it as a known weak spot.
- Verified: by reading; whether such held layers exist in real projects is not verified.

## Checked and fine (no finding)

- Recolor: `recolor` then `followView` then `stowView` gives moved stowed cells in the item's selected colors (scratch
  test with a material on the sword: moved walk cell shows only the recolored blade color).
- Back slot switch: `followView` fills only missing cells, so drawn cape frames are byte-identical; `jointPair` for
  single-part joints behaves as before.
- Runtime: `shownItems` never returns both owner and variant; hides, `settleHands` and tucks still read equipment;
  `compareDraws` keeps `bg` before `fg`; `exportOutfit` and `composeLayeredAction` keys include the flag; omission rows
  name the variant and Studio's `complete` matches them.
- Export: `materializeStow` strips `stow` from every item; `projectItemExportIds` skips variants so owner ids do not
  shift; variant materials resolve through `variantOf` in `recolor` and `paletteMap`; derived depth is exported with the
  slots; validation accepts only well formed stowed variants.
- Adapters: JavaScript, Phaser, Phaser AE and GDevelop thread the flag into every draw, omission and layering call and
  recheck a running layered action on toggle.
- Copies: `copyShell` drops `stow` before hashes are gathered, so cross-character copies carry no stow blobs.
