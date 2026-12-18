# Upright stowed look: phase 2 (challenge settled, implemented)

Date: 2026-12-08. Branch `feat/stow-upright-look`. Input: [phase1.md](phase1.md) and the review
[challenge-deepseek.md](challenge-deepseek.md). Result: [design.md](design.md). Live Studio check:
[live-studio/README.md](live-studio/README.md). Scripts: `scripts/phase2.ts` (free bake sheets) and
`scripts/phase2-live.ts` (paid masters, ledger in `phase2/ledger.json`, numbers in `phase2/metrics.json`).

## Decisions on the challenge

| Challenge point                                      | Decision                                                                                                                                                                                                                                                                             | Evidence                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate-8-rotations-v3` does not rotate thin items | Agreed, and V3 is dropped entirely. Profile is a free edge view baked from the master; every other facing uses the master or its flip.                                                                                                                                               | The eight T6 sword frames are all 8 to 9 px wide (phase 1 data). `phase2/1-edge-views.png`: the edge view reads as a strap-on blade in profile on bodies A and B. |
| Good side numbers came from T4, not V3               | Moot: no paid side view at all.                                                                                                                                                                                                                                                      | `phase2/1-edge-views.png`, `phase2/1-sword-B-8dir.png`                                                                                                            |
| "No runtime or export change" is wrong               | Agreed. The stow layer has its own even pad that grows to the overhang (+4 px, capped at 256), a `frame` check for clipped pixels, and `ItemStow.outer` changes the depth, so the runtime types changed (`types.d.ts`; the bundles keep their hashes) and the revisions were bumped. | `phase2/2-staff-B.png` (overhang), stow.test.ts depth cases                                                                                                       |
| Downstream is not reusable as is                     | Agreed. New extraction (drop parts PixelLab left unchanged, keep the largest part and near parts), checks redone in rig space (`detached`, `length`, `palette`, `frame`), `side` and `small` removed, "Draw missing views" removed, `mergeStow` only marks old receipts `replaced`.  | stow-generate.test.ts, stow.test.ts                                                                                                                               |
| Shields must be centered                             | Agreed: a wide branch (mean row span at least 0.25 × height after review, so kite and tower shields pass) centers on the back joint and is drawn outside thin items (z 5 / 96).                                                                                                      | `phase2/1-shield-B-cloak.png`, `phase2/3-sword-shield-A-cape.png`, `phase2/3-sword-shield-B.png`                                                                  |
| Long items go above the head and below the knees     | Agreed: longer than 0.8 × body height leans with RotSprite toward the hand-side shoulder (at most 50 degrees), centered on the back joint. Short items cap the lift at 0.15 × body height.                                                                                           | `phase2/2-staff-A.png`, `phase2/2-staff-B.png`, `phase2/1-greatsword-B.png`, `phase2/2-dagger-A.png`                                                              |
| Joint-less rig                                       | Outline fallback (shoulders 0.33, back 0.43 of body height), marked approximate as before.                                                                                                                                                                                           | `phase2/4-jointless-sword-A.png`, `phase2/4-jointless-shield-B.png`                                                                                               |
| Left-hand items                                      | Mirrored shoulder rule.                                                                                                                                                                                                                                                              | `phase2/5-left-sword-A.png`, `phase2/5-left-axe-B.png`                                                                                                            |
| Axe head up                                          | Adopted, with explicit wording. The first prompt drew the head down (P1); naming "head at the top and its handle pointing down" fixed it (P3).                                                                                                                                       | `phase2/P1-axe-headup-walk.png` (head down), `phase2/P3-axe-headup-v2-walk.png` (head up)                                                                         |
| 32 px bodies untested                                | Tested once: the master call works at 64×32; the long-item lean triggers on the small body. Rough but readable.                                                                                                                                                                      | `phase2/P2-tiny32-sword-walk.png`, `phase2/2-tiny32-sword-axe.png`                                                                                                |
| Dollar estimate of V3                                | Moot: V3 dropped. The price is one Pro Flash call (5, 6 or 9 gens by canvas side).                                                                                                                                                                                                   | `phase2/ledger.json`                                                                                                                                              |
| No second user-facing route                          | Agreed. The old on-body route is replaced; a facing that cannot be baked is left missing (hidden when stowed) rather than falling back.                                                                                                                                              | stow-generate.ts                                                                                                                                                  |

## Spend

All on the local API (none on the public API).

| What                                                            | Gens         |
| --------------------------------------------------------------- | ------------ |
| Phase 2 masters P1, P2, P3 (Pro Flash, 5 each)                  | 15           |
| Live Studio: see [live-studio/README.md](live-studio/README.md) | listed there |

## Not settled

- The head-up axe rests on one sample (P3).
- The edge view is a simplification of a real side view; it reads well for blades and bows, less well for an axe head.

## After review (review-deepseek.md)

All eight findings were accepted and fixed. Free evidence (`scripts/phase2.ts`, numbers in `phase2/metrics.json`):

- **Lean rule** (finding 1): an item leans when, hung from the shoulder, its bottom end would pass 0.85 of the body's
  height in any facing (or it is longer than 0.8 of it). A leaning item is centered on the back joint at 30 degrees or
  more. Body A's 34 px sword (0.74 of the body) now crosses the back from beside the head to the far hip
  (`phase2/1-sword-A-cape.png`); body B's (0.57) still hangs (`phase2/1-sword-B-8dir.png`). A first try that leaned from
  the shoulder pushed the blade out past the body at about 47 degrees and was dropped.
- **Shields** (finding 3): wide by mean row span (at least 0.25 of the height). Every phase 1 and 2 sword, axe and bow
  master measures 0.09 to 0.19, the round shield 0.76, a synthetic 20 by 40 kite 0.34 (the widest-row rule the review
  proposed rejects it at 0.5). `phase2/3-sword-kite-B.png`: the kite centers on the back and hangs outside the sword.
- **Checks** (review test gap 7): the production `stowChecks` now runs on every composite facing; no facing of any case
  flags `detached`, `length` or `frame` (`facings.*.checks` in metrics.json).
- **Palette after the snap** (finding 9): mean snap error 11.4 (sword), 6.1 (axe), 6.7 (bow), 4.3 (shield), 7.1
  (greatsword), all under the flag at 20; colors before and after: axe 47 to 20, bow 34 to 19, shield 54 to 27
  (`snap` in metrics.json).
- Not added: an `axis` (tilt) check on the master.
