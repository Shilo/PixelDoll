# Upright stowed look: review of dda207c45

Date: 2026-12-08. Author: review sub-agent (DeepSeek). Scope: commit `dda207c45` on `feat/stow-upright-look`
(base `e8b26fdce`). I read `AGENTS.md`, `intent.md`, `phase1.md`, `challenge-deepseek.md`, `phase2.md`,
`design.md`, `live-studio/README.md`, the phase 2 and live images, the phase 2 ledger and metrics, and the
changed code and tests. No tests, builds, servers, end-to-end runs or PixelLab calls were made and no code was
changed. This file is the only write.

## Verdict

The route is the right one and the commit is substantially better than the old on-body generation: one paid call,
a free per-facing bake, whole art with no body-shaped holes, a stow-only pad, real extraction, and the old route's
dead weight removed. The earlier challenge is addressed on almost every point, most of it with matching evidence.

I would not call it done yet. The most visible defect is the one the commit already admits: a very common item
(a sword 0.7 to 0.8 of body height) still hangs straight to the ankles. There are also two real classifier/layout
bugs and a set of doc and test gaps, listed below in rank order.

## Earlier challenge: point by point

| # | Point | Result | Evidence |
| - | ----- | ------ | -------- |
| 1 | V3 does not rotate thin items | Done: V3 dropped | `design.md:80`, no V3 in code, `phase2/1-edge-views.png` |
| 2 | Side numbers came from T4 | Moot: no paid side view at all | `design.md:38`, `phase2/1-edge-views.png` |
| 3 | No runtime or export change | Done: pad, `frame`, `ItemStow.outer`, depth, revision bumps | `manifest.ts:187,196`, `compose/stow.ts:58`, `stow.test.ts:427`, `export-folder.test.ts:58` |
| 4 | Downstream not reusable | Done: new extraction, checks, no partial draw | `stow-bake.ts:287`, `stow-generate.ts:338`, `stowOffer.ts:73` |
| 5 | Shields need a centered branch | Done for round shields, partial for tall ones (finding 3) | `stow-bake.ts:156,211`, `phase2/1-shield-B-cloak.png` |
| 6 | Long items, clamp, flag clipping | Done, with the threshold defect in finding 1 | `stow-bake.ts:202`, `stow-generate.ts:356`, `phase2/2-staff-A.png` |
| 7 | Joint-less rig fallback | Done; the view marks approximate | `stow-bake.ts:230`, `phase2/4-jointless-*.png`, `stow.test.ts:388` |
| 8 | Two stowed items, order and offsets | Done (shield outside a sword from behind) | `compose/stow.ts:58`, `phase2/3-sword-shield-B.png`, `stow.test.ts:435` |
| 9 | Off-hand items | Done, mirrored rule | `stow-bake.ts:255`, `phase2/5-left-*.png` |
| 10 | Stow-only pad, symmetric, capped, flagged | Done | `stow-generate.ts:421`, `stow.test` "an item that sticks out" |
| 11 | Axe head up | Done, prompt words fixed | `stow-bake.ts:391`, `phase2/P3-axe-headup-v2-walk.png` |
| 12 | V3 mapping, thin-item edge, failure, output size | Moot | V3 dropped |
| 13 | Keep palette snap, measure after snap on bow and axe | Snap kept, after-snap measurement still missing | `stow-generate.ts:234`; `live/metrics.json` is pre-snap only (finding 9) |
| 14 | Sidecar scale bug for long items | Done: full-scale art, canvas follows it | `stow-bake.ts:351`, `stow-generate.ts:195`, test at `stow-generate.test.ts:314` |
| 15 | Checks: drop `side`/`small`, keep `detached`/`palette`/`length`, add `frame`, `flat`, `axis` | Done except `flat` (moot with the edge view) and `axis` (not added) | `stow-generate.ts:53`, `StowedLookSection.svelte:54`; findings 8 and 10 |
| 16 | One entry per call, no V3 price | Done: one call, generic title | `stow-generate.ts:534`, `en.json:2408` |
| 17 | Remove "Draw missing views" | Done, with leftovers (finding 7) | `StowedLookSection.svelte:249`, locales, `stowOffer.ts:73` |
| 18 | Redraw replaces the item, copy should not promise "same item" | Done | `stowOffer.ts:73`, `StowedLookSection.svelte:4` |
| 19 | Exports/MCP, frame growth | Done and disclosed | `stow.test.ts:704`, `known-issues.md:319` |
| 20 | Provenance on the master | Done: `produced` is the cells actually saved | `stow-generate.ts:460,481` |
| 21 | New item-only extraction | Done, but the tie-break is weaker than proposed (finding 5) | `stow-bake.ts:287` |
| 22 | Cheap tests (staff, dagger, 32 px, two items, joint-less, axe) | Done except live 8-direction walk and bow on 8 directions | `phase2.md:17,21`, `live-studio/README.md:27` |

## Findings, highest first

### 1. High: the lean rule still lets a very common sword hang to the ankles

Where: `app/src/lib/items/stow-bake.ts:202-205` (`STOW_BAKE.long` 0.8 at line 22). Scenario: a steel sword 0.75 to
0.8 of body height, the most common held item, falls on the no-lean side, so its top sits at `shoulderY - up` and
its tip reaches about 0.95 of body height, at the ankles. This is the live Scout B case (`live-studio/README.md:47`)
and it is visible in `phase2/1-sword-A-cape.png` (34 px sword, 46 px body). Fix: decide the lean from the fitted
drop, not a share: lean when `top - up + length` passes the body's lowest foot row (from the tallest body's opaque
box), with `long` kept only as a floor. This is free to test: rebuild `phase2.ts` with the new rule and compare
`1-sword-A-cape` and `1-sword-B-8dir`. Keep the known issue until the rule ships.

### 2. Medium: a wide held item can leave no usable empty panel for the master call

Where: `app/src/lib/items/stow-bake.ts:351-364`. `left = ceil4(w0 + 4)` and `w = min(256, left + side)`, so when
`left + side > 256` the right panel is whatever is left over. A 200 px wide reference (a bow or spear drawn
horizontally, or a wide held canvas) leaves 52 px; a 250 px wide reference leaves 4 px. Scenario: the prompt asks
for the item in an empty right panel that is effectively absent, so the model either draws over the reference or
returns fragments; `masterParts` then has to guess. Fix: cap the reference side (for example at 40 percent of the
canvas) and scale the reference down, or stack the panels vertically for wide items; assert a minimum right panel
(for example half of `side`) and add a `masterLayout({w: 250, h: 20})` unit test.

### 3. Medium: tall shields are classified as thin items

Where: `app/src/lib/items/stow-bake.ts:156-157` (`width >= 0.6 * height`). Scenario: a kite, tower or heater
shield 20 wide by 40 tall (ratio 0.5) is treated like a sword: it hangs 1 px off the hand-side shoulder instead of
centering on the back, and it is not saved with `outer`, so a stowed sword draws over its face from behind. The
design states the 0.6 proxy (`design.md:47`) but the only shield evidence is a round 27x28 shield. Fix: classify by
the widest row against the height (`maxRowWidth >= 0.6 * height`), which a kite shield still passes, or add a
second signal; add a 20x40 unit case to `stow.test`/`stow-generate.test`.

### 4. Medium: a paid result of a different canvas size is thrown away

Where: `app/src/lib/items/stow-generate.ts:386`. Any 1 px difference in either dimension returns `undefined`, so
the look is missing in every facing and the paid call produced nothing. Scenario: PixelLab returns 220x216 for a
220x220 request (the capability is 4 px steps, and the old route also guarded size, but the new route has no second
call to salvage anything). Fix: accept any readable output, scale it by `plan.layout.w / out.w` (and the same for
height), then keep the existing length gate; only fail on an unreadable result.

### 5. Medium: extraction can keep a lightly repainted reference panel as the master

Where: `app/src/lib/items/stow-bake.ts:287-334`. Parts are dropped only when their pixels exactly match the input
(`kept < 0.8` filter at line 302). If the model keeps the left panel and touches it slightly (anti-aliasing, a
re-shade), the reference part survives, and because it is usually the largest part it can be chosen over the new
item. My earlier challenge asked for a tie-break by verticality or by the part outside the reference box; neither
is implemented. All phase 1 and phase 2 calls erased the panel, so this is a robustness gap, not a current
failure. Fix: prefer parts whose box lies mostly outside the reference art's box, or the most vertical part; add a
unit case where the input canvas comes back with the reference intact.

### 6. Low-Medium: `outer` depth is per slot in the view but per item in the image editor

Where: `app/src/lib/compose/stow.ts:253,376,389` (a slot is outer if any look in it is wide) versus
`app/src/lib/frames/unified-projection.ts:274` (this item is outer). Scenario: a custom held slot that holds both a
shield and a sword across outfits: the sword's stowed look gets z 5/96 in Preview and exports but z 6/95 in the
image editor, so layer order can differ from what Play shows. Fix: key the set by item id (or store the resolved
depth on the variant) so both paths read the same flag.

### 7. Low: documentation drift and dead ends from the removed features

- `docs/manifest-spec.md:549` still says a stowed look is `z 5` under the body. It is now 6 for thin items and 5
  only for `outer` wide items; the spec also does not mention `outer` on the `stow` type (`manifest-spec.md:253-258`,
  and `from` was already missing). This is the one stale external contract after the depth change.
- `phase2.md:14` says "the runtime types and bundles changed"; only `types.d.ts` changed (the phaser and javascript
  bundles keep their hashes in `export-folder-zip-golden.json`). The revision bumps are still the documented rule.
- `design.md:68` says `length` is not checked in profile, but an off-size master is flagged in every facing
  (`stow-generate.ts:452`). Pick one and say so; flagging all is defensible because the resize roughens pixels.
- The partial-look toast is unreachable: `bakeStow` returns a view for every drawn facing and `finishStow` only
  skips an empty sprite, so `missing` (`stow-generate.ts:434-446`) cannot happen for a look that exists. Its copy
  now tells the user to pay for a Redraw to fix a case that cannot occur (`stowLook.svelte.ts:118-125`).
- `BakedFacing.approximate` (`stow-bake.ts:49,268`) is set and tested but never stored or read; the user-visible
  approximate flag comes from `placePairs` at view time. Remove it or use it.
- `detachedPx` joins parts up to `gap + 1` = 3 px (`stow-generate.ts:296-322`), while the check comment says
  "more than 2 px" (`stow-generate.ts:54`). Off by one in the comment or the code.

### 8. Low: no minimum pad for joint follow on unpadded held art

Where: `app/src/lib/items/stow-generate.ts:65,421-425`. The pad floors at `heldPad` and otherwise grows only to the
bake overhang plus 4 px. Held items made through the S5 route have pad 16, so this is mostly disguised; an
imported or older held item with pad 0 and a look that fits gets a cell with only a 4 px margin. Scenario: a move
that lifts the back joint more than that cuts the tip; the follow check shows `clipped` in the details and exports,
but the bake's `frame` check cannot see it because it runs before follow. Fix: floor the stow pad at 4 to 6 px
regardless of the held pad, or disclose the limit.

### 9. Low: the palette was not measured after the snap, and no check watches the master's tilt

- The earlier challenge asked for the post-snap palette numbers on the bow and axe. The commit snaps and flags a
  mean above 20 (`stow-generate.ts:355`), and live shows no flag, but no measurement is recorded; `live/metrics.json`
  is pre-snap. A free comparison of `live/T1-bow-s7-item.png` with `live/T1-bow-s7-item-snapped.png` (and the axe,
  the biggest invention at 47 colors) would close it.
- `axis` (optional in the challenge) was not added. The bake assumes a vertical master; the phase 1 axe was 4.6
  degrees off and a worse seed would be baked as-is with no flag (`stow-generate.ts:338-367`). A PCA angle check on
  the master is free.

## Tests

Good: `stow-generate.test.ts` covers the bake per facing (sword, shield, long, joint-less, left hand), layout and
scale, extraction, snap, off-size, pad growth, checks, pricing, one queued call, cancel, and missing storage.
`stow.test.ts` covers depth, outer depth, mirrors, recheck, exports and the editor. The changed revisions have
goldens, and `runtime.test.ts` keeps `types.d.ts` and `sources.ts` in sync.

Gaps worth closing with the code changes above:

1. No test for `masterLayout` when the reference is wide (finding 2).
2. No test for a shield below the 0.6 ratio (finding 3).
3. No test that `finishStow` caps the pad and flags `frame` through the real path (only `stowChecks` is called with
   a synthetic `clipped`).
4. No export test that `outer` reaches the exported `zOverrides` as 5/96 (only `stowView` is tested).
5. No test for a padded, mirrored cell through export; the live/e2e checks are south and east only.
6. The studio end-to-end mock still simulates the old packed-window call: it paints vertical bands across the whole
   canvas, including the reference panel, and never erases the left panel (`app/test/e2e/studio.spec.ts:14738-14749`).
   It does not exercise the real two-panel result, the one-master-to-every-facing path, or the new checks. Update it
   to erase the left panel and draw one upright item in the right panel, and assert exactly one POST serves all
   facings.
7. `scripts/phase2.ts` bakes and composites but never runs `stowChecks`, so the free composites say nothing about the
   new checks. Add a per-case checks/clipped line to `phase2/metrics.json` (free).
8. No check results are recorded for this commit in `phase2.md` or the implementation log, unlike the earlier entry.
   Run the recorded set before merge. I ran none.

## Open concerns the commit lists

- 0.8 lean threshold: finding 1. Fix it before merge; it is the default sword.
- 32 px bodies: tested once (P2) and visibly rough (`phase2/2-tiny32-sword-axe.png`). Acceptable as a documented MVP
  limit; no new work needed beyond the known-issues line.
- 8-direction walk untested live: the bake and depth are covered offline, but a live walk is the only test of the
  queue, save and per-facing cells together. When the blocking review clears, one 8-direction character with a walk
  (about 6 gens for its look) closes it.
- Bow only on 4 directions: either stow an existing bow on the 8-direction character (about 6 gens) or keep it as a
  known limit.
- The head-up axe rests on one sample. A second axe master (5 gens) is the cheapest way to settle it.

## Cheap tests worth running next, in order

1. Free: re-bake `phase2.ts` with a fit-based lean rule and compare `1-sword-A-cape`, `1-sword-B-8dir`.
2. Free: add checks to `phase2.ts` and see whether any composite facing flags `detached`, `length`, `palette` or
   `frame`.
3. Free: the widest-row shield classifier, re-bake the shield cases plus a synthetic 20x40 kite shield.
4. Free: unit tests for the wide layout, a kept reference panel, the pad cap and `outer` in an export; fix findings
   2, 3, 4, 5, 6.
5. One live Studio pass on an 8-direction character with a walk (about 6 gens): the only live coverage of 8-direction
   walk and the save path.
6. One more axe master (5 gens) only if the head-up look is still in doubt.
