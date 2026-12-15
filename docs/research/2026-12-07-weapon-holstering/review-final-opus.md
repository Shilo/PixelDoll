# Stow: final review (Opus 5.5)

Date: 2026-12-07. Scope: the whole uncommitted diff plus untracked files under `app/` and `docs/`, against AGENTS.md,
[plan-v2.md](plan-v2.md), [implementation-log.md](implementation-log.md), [test-matrix.md](test-matrix.md) and
[live-studio-test/README.md](live-studio-test/README.md). Not run: `npm run check`, `npm test`, e2e, servers (the
coordinator runs them). One scratch test ran outside the repo (finding 1).

Counts: 1 major, 4 medium, 6 minor or nit. No em dashes, no stray `console.log`, no hardcoded user-facing strings found
in the new Studio code (the English texts in `LocalizedError` are the project's fallback pattern).

## Findings

### 1. Major: capes (and stowed looks) now show, shifted off the body, in jointless States where they used to hide

- Where: `app/src/lib/compose/follow.ts:593-600` (`placePairs(..., anchor === 'back' && mode === 'move')`) and
  `follow.ts:397-418`; the same fallback in `app/src/lib/compose/stow.ts:233-242`.
- Scenario: an existing character with a cape in the back slot and a State (or any move) whose frames have no joints
  (an older State without the priced joint fitting, `sources` absent). Before this change `jointPair` failed and the cape
  hid there (joint-follow rule 3, all or nothing). Now `placePairs` falls back to the body outline in every such clip. For a
  sitting, kneeling or lying State, the outline's top row moves by tens of pixels, so the cape is drawn far from the back,
  mostly clipped. It ships in every export (followed frames are baked). Head, hair and other non-back slots keep hiding,
  so only back-joint items change.
- Verified: yes. Scratch test (outside the repo) on `follow.test.ts`'s `character({ slot: 'back' })` plus a one-cell
  State `sleep` whose body is a 48 x 12 strip lying at y 48: the back item is `valid` in `sleep/south/0` and
  `sleep/east/0` with pixels starting at y 60 (moved 36 px down, art clipped at the canvas edge), and `followInfo` lists
  both cells; the same State with the item in `head` stays hidden. The `body` check only flags; nothing hides it.
- Fix: limit the outline fallback to the case it was built for. Either (a) only when the rig has no joints at all in
  that facing (no `rest`, no `sources`, no `anchors`: the demo copy), or (b) only for clips of kind `move` (never States),
  and/or (c) refuse an outline delta larger than a small share of the body height (for example 15%). Add the lying-State
  case to `follow.test.ts` as the regression test, and keep the demo-copy test passing.

### 2. Medium: a failed second call throws away the first, already sent and paid, call's result

- Where: `app/src/lib/items/stow-generate.ts:790-815` (`catch (error) { if (!o.signal?.aborted) throw error; break; }`).
- Scenario: an 8-direction character (two calls). Call 1 is queued and sent. `queue.enqueue` for call 2 throws, for
  example `reconnect()` because the token or key revision changed between the two enqueues (`bindSubmitCredential`,
  `app/src/lib/pixellab/queue.ts:1646-1666`), or "Queue disconnected". `generateStow` rethrows; `stowLook.svelte.ts`
  `draw` only toasts. Call 1's paid result is never collected, merged or saved, and `stow:<item>` scopes have no recovery
  path (items have drafts that keep receipts; stow does not). The user pays again to get those facings.
- Verified: in code (the throw path and the queue's throwing conditions); not reproduced at runtime.
- Fix: on a non-abort enqueue failure, stop sending further calls but fall through to the collection loop for the
  records already queued (as the cancel path does), return what landed with the error noted (for example
  `failed: true`), and let `draw` save the partial look and toast both the error and the missing facings.

### 3. Medium: AGENTS.md's model policy does not allow the route the feature uses

- Where: `AGENTS.md` (allowed models paragraph); `app/src/lib/items/stow-generate.ts` (Pro Flash on a packed,
  multi-facing canvas of held items with a sidecar panel).
- Scenario: AGENTS.md allows `edit-image-pro-flash` only "for text-only worn or rigid standing items on a single
  authored facing". Stow sends held items, up to three facings per canvas. plan-v2 ("Policy") and phase 1b required the
  line to be updated through `docs/agent-instructions.md`; the diff has no AGENTS.md change. The next agent reading
  AGENTS.md would treat the feature as a policy violation.
- Verified: yes (`git diff --stat` shows no AGENTS.md change; the text quoted above is current).
- Fix: add one sentence following `docs/agent-instructions.md`, for example "Also allow edit-image-pro-flash for held
  items' stowed looks on packed Standing facings (app/src/lib/items/stow-generate.ts)."

### 4. Medium: docs now contradict the code on where the look and capes hide

- Where: `docs/manifest-spec.md:534-535` (invariant 13: "Where a clip has no joints the variant has no cells and
  `export.omissions` lists it"); `docs/architecture/joint-follow.md:73` (rule 3: "if any missing cell lacks a joint,
  the whole facing stays hidden") and decision 9 (no mention of the outline fallback); plan-v2 "Why no per-frame logic"
  ("an old State ... is hidden").
- Scenario: since the live-test fix, the back joint falls back to the body outline (approximate) in every clip, for both
  stowed looks and back-slot items. A game developer or agent reading the spec expects omissions there and gets drawn
  (possibly misplaced, finding 1) frames.
- Verified: yes (code at `follow.ts:397-418`, `stow.ts:231-247`; doc lines above).
- Fix: after settling finding 1, describe the fallback once in joint-follow.md (rule 3 exception for the back joint,
  `approximate`, when it applies) and point invariant 13 at it.

### 5. Medium: accepted limits missing from docs/known-issues.md

- Where: `docs/known-issues.md` (no stow entry; `grep -i stow` finds nothing).
- Scenario: plan-v2 lists limits to record and the rounds accepted more: mirrored facings put the hilt over the other
  shoulder (west mirrors east); thin items in side views (broken blade, missing bow); 8-direction north diagonals weaker
  (live-studio-test); move-only looks do not tilt with the torso; outline-placed frames are approximate; Unity import of
  `@` paths and `NativePlayback.cs` `VerifyStow` never ran (no Editor); MCP tools (`create_stowed_look`,
  `remove_stowed_look`, `stowed` on `render_frames`/`inspect_character`) are not built because the catalog is on
  `feat/desktop-mcp` (the owner's memory requires full MCP parity); the cost of stowed looks is not in recorded costs
  (finding 6); copying to another character drops the look.
- Verified: yes.
- Fix: add one short entry per accepted limit; put MCP parity and Unity verification on the board as Later cards if
  they are not already there.

### 6. Minor: stowed-look spend is missing from recorded costs, and Redraw drops the previous receipts

- Where: `app/src/lib/store/generation.ts:84-125` (`charactersRecordedCost` reads only `item.provenance`);
  `app/src/studio/stowOffer.ts:71-97` (`mergeStow` returns `fresh` alone when nothing is kept).
- Scenario: Add and Redraw are paid, but the character's and item's recorded cost (Generation details, cost summaries)
  never count `item.stow.provenance`. A full Redraw replaces the look and its receipts, unlike item re-rolls, which keep
  replaced receipts with `replaced: true` (`app/src/lib/items/run.ts:2334`).
- Verified: in code.
- Fix: include `item.stow?.provenance` in `charactersRecordedCost` (and Generation details), and have Redraw keep the old
  receipts marked `replaced: true`.

### 7. Minor: an orphaned doc comment in stow.ts

- Where: `app/src/lib/compose/stow.ts:98-100`. The comment for `stowable` ("The held items that can show a stowed look
  ...") sits above `stowStanding`'s own comment, 60 lines away from `stowable` (line 158), so editors show the wrong text
  on `stowStanding`.
- Verified: yes. Fix: move it above `stowable`.

### 8. Minor: stale research index and plan status

- Where: `docs/README.md` (new line: "tests rigid and generated back art (15 generations) and proposes a gated plan; not
  approved") and `plan-v2.md:3-5` ("proposed, not approved ... Nothing in the app changed").
- Scenario: the feature is implemented with owner decisions; both lines now mislead readers of the docs index.
- Verified: yes. Fix: say the plan was built (point to implementation-log.md) and drop "not approved".

### 9. Nit: the back joint needs both hips, so a cape loses joints where the neck alone used to suffice

- Where: `app/src/lib/compose/follow.ts:155-200` (`blend` returns undefined when any part is missing).
- Scenario: a frame whose keypoints have NECK but no hip labels (or a tracked `neck` anchor without a tracked `hip`)
  placed a cape before; now the whole clip and facing goes to the outline fallback (or hides). Rare with skeleton-v3's 18
  labels, but it is a behavior change for back-slot items, not mentioned in joint-follow.md.
- Verified: in code. Fix: none required; one line in joint-follow.md decision 9.

### 10. Nit: `Item.stow` (project field) is not in manifest-spec's Item schema

- Where: `docs/manifest-spec.md:226-250`. The spec documents project-only fields such as `dressed`, and describes the
  export variant, but not the saved `stow: { target, layer (id "stow"), checks?, provenance }`, nor `Layer.id "stow"`.
- Verified: yes. Fix: add the field with "project only; exports turn it into invariant 13's variant".

### 11. Nit: files under app/ that should not be committed or kept

- Where: `app/.impeccable/config.json` (untracked, a design-hook ignore entry for `follow.ts`, created 2026-12-08T04:42Z)
  and `app/test-results/godot-export/` (ignored, but an output folder from the native Godot run, including
  `hsperfdata_shilo`).
- Scenario: AGENTS.md: add no logs or output folders to app/ (they slow `npm run check`); the config file would be
  committed by a broad `git add app`.
- Verified: yes. Fix: delete `app/test-results/godot-export/` after the coordinator's runs, and leave
  `app/.impeccable/config.json` out of the commit (or delete it).

## Checked and found consistent

- Non-back joint follow: `placePairs(..., false)` returns the joint pairs or undefined exactly as before; head, hand and
  hip items still hide where a frame lacks a joint (scratch test, and `follow.test.ts` "a held item still hides").
- Runtime contract: JavaScript, Phaser, Phaser AE, GDevelop, Godot and Unity all apply the same rule (held slot while
  stowed: the `variantOf` + `stowed: true` item, else nothing), thread the flag into omissions (cache keys include it),
  layering eligibility and action draws, recheck a running layered action, redraw without restarting playback, and
  keep the flag across equip and presets. Role tie order bg, fg, other matches `compareDraws` in Godot (tree rank and
  action order) and Unity (node order). Phaser node creation order ignores the third role, but Phaser sorts by the
  draw-list index, so the picture matches.
- Studio and export read the same `stowView(followView(...))`; depth overrides are derived per rig direction and never
  stored; `materializeStow` strips `stow` from every item, also when no variant is made.
- Paid flow: the estimate is on every paid button (Add, Redraw, Draw missing views), carried through `withKey` with
  `generationPurchase`, re-planned before sending (a changed price or art stops with "check the price again"), one run
  per item, no automatic resend; a failed save keeps the look for a free retry.
- R key ignores Ctrl, Meta and Alt (`WorldStage.svelte:613-624`), so browser shortcuts still work.
