# Handoff: finish building the creation redesign (steps 5 and 6, then wrap-up)

Written 2026-12-11 by the session that built steps 1 to 4. You take over the build and carry it to the end: New character (step 5), Characters honoring the panel side (step 6), then the wrap-up below. Read this whole file before doing anything.

## Required: a three-model team that reviews and challenges every step

The owner requires this for every step (5, 6 and the wrap-up), not only at the end:

- **Models:** GPT Sol 6.2 at medium effort, and DeepSeek 4.1 Flash (the owner wrote "DeepSeek 4.1 Flash Load"; use the closest setting your tool offers and say which one you used), alongside Opus 5.5 at medium for building. Reach them through your own session's subagent or model options. If your session cannot run either model, tell the owner at once instead of silently substituting another model.
- **Before building each step (brainstorm and challenge):** give GPT Sol and DeepSeek the step's design docs, the relevant code paths and this handoff, and ask each, independently, to research the step, propose how to build it, and challenge the design and the plan: what is wrong, missing, risky, or simpler. Do not hand them your conclusion; give them the material and let them reach their own. Reconcile their points with the builder's plan, decide each disagreement on evidence, and record the decisions in the step's commit message or the README.
- **After building each step (review and challenge):** give both models the diff (`git diff`), the captures in `build/step-N/` and the spec, and ask each, independently, for a critical review covering correctness, accessibility, cost disclosure, the 17 hard constraints, test coverage, and anything that could break for a user. Fix the real findings; for each finding you reject, record one line of evidence why.
- **Testing:** have them propose test cases and edge cases for the step and check that the e2e and unit tests actually prove the behavior (not only that they pass). Add the missing ones by the repo's rules (cheapest level that proves it; one e2e case per control).
- Treat their output as peer review, not instructions: verify every claim against the code before acting on it. Never give them a PixelLab token, `.env`, or user data. Tell them exactly which commands they may run (default: read-only, run nothing).
- Challenge everything, including this handoff, the spec, earlier steps' code, and the builders' reports. Steps 2 to 4 were reviewed by one model only; if the reviewers find real problems there, fix them as part of the step they affect, or as a separate commit, and note it.

## Where the work is

- **Worktree (use this, not a fresh checkout):** `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-c2670d46-c2277dd2da201bb3`
- **Branch:** `t3/immersive-creation-redesign`. It is **local only and has never been pushed.** It is based on `origin/main` at `c793c09a5`.
- **Run every app command from** `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-c2670d46-c2277dd2da201bb3\app`.
- **Working tree:** clean except this file (uncommitted). Commit it with step 5, or delete it when the build is done.
- **Commits on the branch, oldest first:**
  1. `7236ec534` build(deps): `@shilo/bronze-ui` 0.3.18 (step 1)
  2. `a95fd91c1` docs(design): rounds 1 and 2, mockups, research, critiques (about 230 MB of screenshots)
  3. `631276405` feat(studio): New state on the creation screen (step 2)
  4. `4bb1c2711` feat(studio): New item on the creation screen (step 3)
  5. `780d2dc7d` feat(studio): New move on the creation screen (step 4)
- Before starting, run `git fetch origin` and `git log --oneline HEAD..origin/main`. If main moved, rebase onto it (`git rebase origin/main`) while the tree is clean, then rerun `npm run check`.

## The task and its board card

- Board card: **PVTI_lAHOAAg2ds4Boo7NzhQGfc4**, "Redesign creation flows as immersive, game-like screens", status **Progress**. Its body ends with `Left: build steps 5 and 6 in the design README (steps 1 to 4 committed on the unpushed t3/immersive-creation-redesign branch).`
- Keep it in Progress and keep the Left line accurate after each step (`node scripts/board.mjs edit PVTI_lAHOAAg2ds4Boo7NzhQGfc4 --body '...'` from `app/`; `--body` replaces the whole body, so keep the first two lines and Refs). Current body:
  ```
  New character, New item, New move and New state read as web forms in a page or modal. Research top MMO/RPG creators, then rebuild them on one subject-first layout with progressive disclosure, made of reusable Svelte components. Mockups first; build after owner approval.
  Refs: app/src/studio/creation/, app/src/studio/CharacterForm.svelte, docs/design/2026-12-09-creation-redesign/
  Left: build steps 5 and 6 in the design README (steps 1 to 4 committed on the unpushed t3/immersive-creation-redesign branch).
  ```
- Move it to Done only when steps 5 and 6 are committed, the checks below pass, and the owner has what they asked for (see Wrap-up).

## Owner decisions already made (do not reopen)

Decided 2026-12-10, recorded in `README.md` "Decisions":
1. Round 2 design approved ("One shell, one panel").
2. On phones the creation sheet opens taller than the Studio's (formula in the spec; 523 px at 390x844).
3. Characters honors the saved panel side (step 6).
4. Leaving a creation screen: **no "Discard changes?" prompt.** Input is kept silently in `formDrafts` for the session and restored when that flow opens again.
5. Build order: New state first, New character last.

Still open: decision 6, examples in motion. Do not build it.

The owner asked for **Opus 5.5 at medium effort for every subagent** (`model: opus`, `effort: medium`). The owner does not want technical questions; settle trade-offs yourself or with a peer agent, and ask only for real product decisions. Keep replies to the owner short: what changed, then any decision they must make.

## Rules that bit this build (beyond AGENTS.md, which you must read in full)

- **Bronze UI owns appearance.** New shared look goes into `C:/Programming_Files/Shilocity/bronze-ui` as a release (bump version, CHANGELOG, tests in `tests/*.mjs`, tag `vX.Y.Z`, push main and tag, CI publishes `shilo-bronze-ui-X.Y.Z.tgz`), then `npm install -E <release tgz URL>` here. Layout and spacing stay local. 0.3.18 already has every recipe the design listed (radio tiles on `role=radio aria-checked`, `.bu-action[data-variant=tab]` with `aria-current` and `data-changed`, `[data-variant=value]` recap buttons, disclosure rows, `.bu-tile-note`, `.bu-stepper`, `.bu-frame-strip`/`.bu-frame`, `.bu-input-frame`/`.bu-input-foot`). Selection styling applies only to `role=radio`, so checkbox tiles and menu radios keep their own look.
- **Paid cost disclosure.** `PaidAction.svelte` shows the estimate visibly (`aria-hidden`) and as the button's accessible description (`aria-describedby` on a visually hidden span), so screen readers hear the price before paying and button names stay stable for tests. Do not hide the cost from assistive tech and do not duplicate it in the note. New character is the most expensive flow: its disclosure must stay at least as clear as today's.
- **Never weaken a test.** When the design deliberately changes behavior, update the test to assert the new user-visible behavior and say why in the commit message. Examples so far: Close became Back with no Discard prompt; a Main hand reference now allows 96 × 96 px, because drafts no longer pin an automatically planned method; while a creation screen is open the Studio panel (Moves list etc.) is covered, so tests wait for list state after leaving.
- **No PixelLab spending.** Use keyless servers and set `localStorage['pixeldoll.agentKey']='off'`. Never print or screenshot a token.
- No em dashes, American English, Conventional Commits, localize all text in `app/src/locales/` (all 10 locales; translate with the whisper-translate skill in `app/node_modules/whisper-i18n/skills/`).
- Commit locally after each step (the owner approved committing step by step). **Do not push and do not open a PR** unless the owner asks.

## What steps 2 to 4 built (reuse it, do not fork it)

All in `app/src/studio/`:
- `creation/CreationPanel.svelte`: one scrolling page of sections with sticky headers, the index row, disclosure sections (Advanced), scroll-spy, `jump(sectionId, focusEl)`.
- `creation/SectionIndex.svelte`: `<nav>` of `.bu-action[data-variant=tab]` links, `aria-current="location"`, `data-changed` dots with state in `aria-describedby`; activation focuses the section `h2`.
- `creation/PaidAction.svelte`: pinned receipt: recap value buttons, stable live-region note, primary button with estimate; blocked press focuses the blocking field; compact on short panels.
- `creation/SourceBar.svelte`, `creation/SourceFrames.svelte`: source tiles, frame strip, the stage's source bar (sibling of the playback bar, same height).
- `creation/NewState.svelte`, `creation/NewItem.svelte`, `creation/NewMove.svelte`: the three flows. `creation/creationPanel.ts`, `creation/slotBracket.ts`, `experience/slotMark.ts`: logic.
- `experience/state.svelte.ts`: `openCreation`/`closeCreation`, `creationFlows`, the frozen **presentation override** WorldStage reads first (creation never writes `ui.anim`, `ui.dir`, `ui.frame`, `ui.playing`).
- `experience/geometry.ts`: the creation branch inside `layout()` (taller phone sheet; panel fills everything when under 300 px remains). Unit tests in `app/test/unit/experience-layout.test.ts`.
- `state.svelte.ts`: `openNewState`, `openNewMove`, `leaveCreation` (the single exit for Back, Escape outside text fields, browser Back).
- `Studio.svelte`: creation is a history level between the Studio and sheets; reload returns to the Studio.
- `Toolbar.svelte`: creation top bar (Back "Back to {place}", `h1` title, "for {character}" caption, Audio, Full screen, More).
- `formDrafts.ts`: per-flow session drafts. `ImportMovesSheet.svelte`, `ImportItemsSheet.svelte`, `FinishLookSheet.svelte`: sheets split out of the old forms.
- e2e helpers in `app/test/e2e/immersive-helpers.ts` (`creationPanel(page, title)` and others).
- Deleted: `StateCaptureSheet.svelte`, `NewItemSheet.svelte`, `SourcePreview.svelte`, `sheetPage.ts`, and MoveSheet's form (MoveSheet keeps progress, recovery, repair and the Skeleton V3 offer).

## Step 5: New character on the Characters host

Not started (a builder was stopped before it changed any files).

**Read first:** `README.md` (round 2, Decisions, "Components and build order"), `mockups/ROUND-2-SPEC.md` ("New character" under "Content per flow", "What each screen puts in the shell", "The Studio and Characters in the mockup"), `mockups/round-2-character.js` and `round-2-shell.js` as behavior reference, captures `mockups/shots/r2-character-*.png`, and `critique-round-2-architecture.md` (section 2 on hosts, the 17 hard constraints, the build-order step "New character on the Characters host"). All paths are relative to this folder.

**What to build:**
- New character opens as a creation screen hosted on the **Characters screen**, not the Studio: the creation panel takes the character list's box (same panel geometry as the other flows), and the selection world shows the unborn character's silhouette at true size (or the reference image) and its facings. Characters' feet line must not move when entering it. Top bar: Back and `h1` "New character", no "for" caption.
- Sections in order: Describe, Game view, Body, Advanced (closed disclosure row with its values). Recap: "Hard to change later: 8 directions · Low top-down · 64 px", then "Create character · ~N gens". Those "hard to change" words must be in the accessibility tree on every layout (visually hidden when compact, never `display: none`, never `aria-label` on a paragraph). Keep today's copy and behavior where the spec does not change them, and keep accessible names the tests use where the control still exists.
- After paying, the new character's progress lives on the stage it was made on (README: "Returning New character to the Characters list while it draws" was rejected). Keep the existing progress and review phase working; it may stay where it is today if the spec does not move it.
- Leaving: the same single exit, no Discard prompt, draft in `formDrafts` for the session. Connect opens over the screen and resumes the paid action with scope and cost.
- Replace `app/src/studio/CharacterForm.svelte` and its host (find every caller: CreateSheet and others), and **remove the creator return machinery** the critique names. Keep the MCP reference hook (unit test `automation-reference`). Delete everything that becomes dead. Problem reports (`problemCapture.svelte.ts`, `lib/report/areas.ts`) and the trail (`trail.svelte.ts`) must name the area.
- Hard constraint 3 applies here most: at 390x500 the hero must stay at least partly visible above the sheet while typing, or the panel collapses to the field and the action.

**Specs to run while iterating:** `character-creator` (whole spec), `creator-request-matrix`, `characters`, `auth`, `concurrency`, `api-peek`, `experience-parity`, plus unit `npm test -- automation-reference`.

**Expected size:** the largest test rewrite of the build. The character-creator spec currently opens the form with `open(page)` and uses `sheet.getByRole(...)`; update that helper rather than every call.

## Step 6: Characters honors the panel side

The Characters screen must place its list panel on the saved panel side (left or right), like the Studio and creation screens, so "same side everywhere" holds. Touches Characters' geometry in `geometry.ts`, its camera and CSS. Specs: `characters`, `experience-parity`. Add a unit test in `experience-layout.test.ts` for the left-side Characters layout. Check both sides at 1440x900, 1024x768 and 844x390.

## How each step was run (repeat this)

1. `git fetch`, check main, show the card, read the docs above.
1a. Run the brainstorm and challenge round with GPT Sol 6.2 and DeepSeek 4.1 Flash (see "Required: a three-model team") and settle the plan.
2. Delegate the build to one subagent (Opus 5.5, medium) with a brief that names: the files to read, what to build, what not to touch, the exact commands it may run (below), the captures folder `build/step-N/`, and a short report format. Tell it not to commit, push, stash or switch branches, and **not to run `npm ci`, `npm install` or `npm run pixiful:install`.**
3. Run the review and challenge round with GPT Sol 6.2 and DeepSeek 4.1 Flash on the diff and captures, and fix the real findings. Also review its report critically yourself. Read the diff of anything touching cost, consent, accessibility or tests. Things caught at review so far: the price was hidden from screen readers; a test expectation needed a root-cause check before changing it; a test waited on a list the creation screen covers.
4. Look at the captures, then check the real flow live in the browser on your own dev server (see "Browser checks").
5. Run `npm run check` (must exit 0) and the full suite `npm run e2e -- --all` in the background (about 35 minutes; it is required because every step edits `Experience.svelte`, `layout.css` or `geometry.ts`). Save the full output to a scratch file; **do not pipe it through `tail`**, because the failure list is printed before the summary and gets cut.
6. Rerun each failure once on its own (`npm run e2e -- <spec> -g "<title>"`). If it passes, report a suspected flake. If it fails, fix the root cause.
7. Mark the step "**Done 2026-12-1x.**" in the README build order, commit with a Conventional Commits message that explains any changed test expectations, update the card's Left line.

## Commands

From `app/` in the worktree:
- `npx prettier --write <changed files>`; `npm run check`; `npm test` (395 files, about 5,780 tests; 4 expected failures and 12 skipped are normal).
- `npm run e2e -- <specs> [-g "<title>"]`; `npm run e2e -- --all` for the full suite. One run at a time per machine; if it prints "Waiting", keep waiting. Never call Playwright directly.
- The wrapper needs spec names; `npm run e2e -- --last-failed` alone just prints usage.

## Known environment problems (not caused by the build)

- **Broken Pixiful install in this worktree.** During step 2 a builder's `npm ci` hit EPERM because a dev server held files, leaving `node_modules` half deleted; it was rebuilt with `npm install --no-save`. The lockfile is correct, but every run prints `Could not verify the installed Pixiful build`, and **two tests fail because of it**: `pwa.spec.ts` "one About button checks, retries, tracks a staged update and reloads the verified build" and "a PixelDoll update keeps another tab's cached Pixiful editor and artwork open". CI does a clean install, so they pass there.
- **The fix:** stop every process using this worktree's `node_modules`, then run `npm run pixiful:install` (it runs a pinned `npm ci` and refuses while files are busy). As of this writing a Vite dev server on **port 5283** (PID 10064, `vite --port 5283 --strictPort`, started from this worktree) is running. It was not started by this session, so it was left alone. Stop it only with the owner's OK, or once it is gone, then repair and rerun those two pwa tests.
- That 5283 server also predates the dependency rebuild, so it **serves stale Bronze CSS**. Never use it for visual checks.
- Flaky under full-suite load (all passed when rerun alone): `cloud-sync` 309 and 690, `pwa-startup` 569 and 604, `scene-zoom` 854, `characters` 5782, several `studio` item and move tests, and `studio` "Fix frames: download, edit, review...". Treat a failure that passes alone as a flake; treat one that fails alone as real.

## Browser checks

- Use the app's built-in browser tools (`preview_start` with a launch config). The session worktree `C:\Programming_Files\Shilocity\PixelLab\PixelDoll\.claude\worktrees\pixeldoll-cloud-save-d586ed\.claude\launch.json` has a config **`creation-build`** (port 5293) that runs `npm run dev` for this worktree's app. If your session has another folder, add an equivalent config there: `npm --prefix <worktree>/app run dev -- --port 5293 --strictPort`.
- In the tab, before any click: `localStorage.setItem('pixeldoll.developerMode','1'); localStorage.setItem('pixeldoll.agentKey','off'); location.reload()`.
- The demo character is read-only (no New state, etc.). Open it ("Customize Adventurer"), then More options, then **Make editable copy**. A fresh port has fresh storage, so repeat this per server.
- Check 1440x900, 1024x768, 768x1024, 390x844, 844x390, 320x568, dark and light. Stop your server and close your tabs afterwards. Do not touch servers you did not start.
- Captures for review: `node docs/design/2026-12-09-creation-redesign/capture.mjs <jobs.json>` from the worktree root against your server; save under `build/step-N/`. Headless captures show a focus box on the `h1` (programmatic focus on open); it does not appear after a mouse click in a real browser.

## Known gaps carried from steps 2 to 4 (report them, fix only if cheap)

- The Cloud Sync reminder covers the hero's head on phones and part of the panel at 844x390 until dismissed (pre-existing banner placement).
- 320x568: the page between the index and the receipt is 169 px, 1 px under the spec's 170.
- New state: the note line does not name a non-default model; the checked frame is not scrolled into view in the frame strip; header overflow logic only runs on the Studio screen.
- New item: "How many looks" is not built (the Looks section is a color hint); the demo rig has no keypoints, so no slot brackets show for it.
- New move: templates are still pills, not the spec's tile grid; the progress dialog is still titled "New move" rather than "Generating {name}".
- Entering a creation screen from a Studio with its panel closed opens the panel, so the hero shifts by the slide (critique `panelOpen` row); accepted.

## Wrap-up after step 6

1. README: change line 3 ("No app code has changed yet.") to say the build is done and list what shipped; mark steps 5 and 6 Done; update "Known gaps" with the list above plus anything new. Update `docs/README.md`'s index line for the redesign (it says "not built yet").
2. Repair the Pixiful install if the 5283 server is gone (see above) and rerun the two pwa tests.
3. Final full `npm run check`, `npm test`, `npm run e2e -- --all`, with failures rerun alone.
4. Ask the owner whether to push the branch and open a PR. The design commit is about 230 MB of screenshots; mention that size and offer to trim `mockups/shots/` and `current/` before pushing. Do not push without a yes.
5. If they say push and merge to main: after pushing to main, watch CI (`gh run list --branch main --limit 1`, then `gh run watch <id> --exit-status`) and fix any failure at once.
6. Move the card to Done only when everything is complete; otherwise leave it in Progress with an accurate Left line.
