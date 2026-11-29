# Cloud Sync: full iteration handoff

Written 2026-11-29 for an autonomous agent team. Branch `feat/cloud-save`, worktree
`.claude/worktrees/pixeldoll-cloud-save-d586ed`, [PR #8](https://github.com/Shilo/PixelDoll/pull/8). The branch was
rebased onto `main` on 2026-11-29 (backup ref `backup/cloud-save-before-rebase-2026-11-29`).

You are the **Lead**. You own the outcome. This document tells you the goal, the constraints, what exists and where to
look. It deliberately does **not** give you a finished plan: you must form your own after a critical review, research
and brainstorming with your team. Treat every statement here, including the earlier plan, research and decisions, as a
claim to verify, not a fact.

---

## 0. Non-negotiable working rules

1. **Fully autonomous. There is no human.**
   - Never ask the owner a question, never wait for an answer, and never pause for approval.
   - When you face a decision, research it, debate it with your team, decide, record the decision and its reversal
     condition in [decisions.md](cloud-save/decisions.md), and keep going.
   - The only things you may leave for the owner are steps that physically need a person: registering apps in
     provider consoles, signing in with real accounts, deploying the Worker, testing on a real phone. Collect them in
     [owner-checklist.md](cloud-save/owner-checklist.md) with every value pre-filled.
2. **Commit regularly.**
   - Commit after every green step: each fix, each provider, each UI change, each docs update. A green step is one
     whose own checks pass.
   - Never let more than about an hour of work, or one logical change, sit uncommitted.
   - Use Conventional Commits (`feat(cloud-sync): …`, `fix(cloud-sync): …`, `test(…)`, `docs(…)`).
   - Commit only your own changes. Never revert, stash or commit work you did not make.
   - Never commit `.env`, tokens or anything secret.
   - Push to `origin feat/cloud-save` after green commits with a plain `git push`. **Never force-push, never push to
     `main`, never merge the PR.** If a plain push is refused, keep committing locally and note it in
     [status.md](cloud-save/status.md).
3. **No real services, no real money, no first-party hosting.**
   - Never create accounts, apps, OAuth clients or tokens. Never sign in anywhere. Never touch real cloud files. Never
     enter credentials.
   - Never spend PixelLab credits; this work needs no generations.
   - Test everything against fakes. Public, unauthenticated documentation pages are fine to read.
   - **The owner wants no legal responsibility for hosting user data.** Every file lives in the user's own account
     (Google Drive, Dropbox, GitHub, OneDrive and similar), going browser to provider directly.
   - The only server code allowed is the stateless token Worker (PLAN.md **D34**, `services/sync-token/`). It
     exchanges and refreshes OAuth tokens, holds client secrets, and stores and logs nothing. You may extend it to
     other providers under exactly those rules.
   - The PixelDoll-hosted server (proposed D35) is **parked**. Do not build it. See
     [collaboration research](../research/2026-11-23-collaboration-sync/README.md#owner-feedback-2026-11-23).
4. **Follow [AGENTS.md](../../AGENTS.md) in full**: tracking, testing, theme, localization, YAGNI/KISS/DRY, American
   English, no em dashes, surface errors, no backward-compatibility shims. Where this document and AGENTS.md disagree,
   AGENTS.md wins, except that this document is the owner's standing authorization for the scope in section 2.
5. **Machine etiquette**: the workstation is shared.
   - Run one end-to-end run at a time through `npm run e2e`.
   - In this worktree the spec name must be `e2e/cloud-save`, because the bare name matches the worktree path
     (decision 16).
   - Never run executables or servers that would raise a Windows Firewall prompt.
   - Keep servers on localhost.

## 1. The goal

**PixelDoll users never lose their work, and can use it on several devices and with collaborators, through cloud
services they already own.**

This is one of the most important features in the app.

- Today a library lives only in the browser's IndexedDB. Clearing site data, a browser profile reset, Safari's storage
  eviction or one mistake deletes everything.
- Cloud Sync is the safety net. It must be trustworthy, automatic after one sign-in, and actively but tastefully
  encouraged once someone has something worth losing.

Success means all of the following:

1. The existing Google Drive and Dropbox sync has been critically re-reviewed end to end on the rebased code, and
   every real issue is fixed and tested.
2. The providers that are worth it are implemented and tested against fakes, so the owner only has to register apps:
   - **GitHub**, including collaboration through a shared repo
   - **OneDrive**, if research confirms it is worth it
3. The feature has a clear name and a clear home in Settings and, where it helps, in the Export window.
4. Users are told the feature exists and are encouraged to connect at the right moment, including people whose
   libraries predate this version.
5. Docs, decisions, status, board cards and the owner checklist are current.
6. Everything is committed and pushed.

## 2. Scope the owner authorized

The owner's request (2026-11-29) authorizes these board cards. Per AGENTS.md "Starting", show each card, read its
Refs, move it to **Progress** before editing, and move it to **Done** only when it is complete and tested. Otherwise
leave `Left: …` as its last line.

| Card                                                                                                                            | Status now                           | What the owner asked                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Add cloud sync storage such as Google Drive](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=313269813)    | Progress, `Blocked: owner checklist` | The parent card. Keep the Blocked marker for the human steps; everything else is yours.                                                                                                                                         |
| [Rename Cloud Save to Cloud Sync](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099722)                | Later, `Needs decision`              | Decide the name yourselves. The owner leans to **Cloud Sync**: local storage is the primary copy, and collaboration is coming. The owner's own words use both "cloud save" and "cloud syncing". Remove the marker once decided. |
| [Encourage Cloud Sync after the first character](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298779) | Later                                | Section 6.                                                                                                                                                                                                                      |
| [Sync a team library through a GitHub repo](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099984)      | Later                                | GitHub collaboration.                                                                                                                                                                                                           |
| [Commit exports to a GitHub repo](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099855)                | Later                                | Export to GitHub as a destination.                                                                                                                                                                                              |
| [Add OneDrive to Cloud Sync](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298933)                     | Later                                | Only if research says it is worth it. Record the verdict either way.                                                                                                                                                            |
| [Tune sync timing to cut requests](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315125498)               | Later                                | Idle backoff and batched saves.                                                                                                                                                                                                 |

**Outside your scope:**

- [Offer an opt-in PixelDoll sync server](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315100132)
  (parked).
- [Brainstorm live collaboration on one project](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=313433344).
  You may add findings to its Refs, but do not build real-time co-editing.

Other providers ("support any major cloud service") are in scope **only after** research. Box, iCloud, pCloud,
Nextcloud/WebDAV and S3-compatible storage are candidates. iCloud was rejected earlier because CloudKit JS needs a paid
Apple developer account; re-verify that. Implement another provider only when it clearly earns its maintenance cost.
Otherwise record the verdict in decisions.md and add a Later card.

## 3. Your team

Run a real team, not a solo pass with a rubber stamp. Use the agent delegation tool available in your environment.

| Member                    | Model                              | Use it for                                                                                                                                                            |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Lead** (you)            | your own model                     | Plan, decide, integrate, own the board, docs and commits                                                                                                              |
| **Co-lead**               | **GPT Sol 6.2, medium effort**     | Independent critical review of the existing code; research and design proposals; implementing whole providers or UI pieces from a written brief; reviewing your diffs |
| **Challenger and tester** | **DeepSeek 4.1 Flash, low effort** | Fast adversarial passes; edge-case lists; test cases and fakes from a spec; checking each claim and each diff against the docs; re-running a single reproduction      |

**How to use them:**

- **Independent first.** For the critical review (section 4) and the design questions (sections 5 and 6), brief the
  Co-lead and the Challenger separately, without your conclusions. Compare the three views, then decide. Record real
  disagreements and how you settled them.
- **Brief them like peers.** Give each a goal, the files to read, what is already ruled out, the constraints in
  section 0, and the exact commands they may run. Per AGENTS.md "If another agent started you, run no checks…", name
  the exact commands or say "run nothing".
- **Writers never overlap.** Give each implementer separate files. You integrate.
- **Every non-trivial diff gets a review** by a team member who did not write it, before it is committed as done.
  Every bug fix gets a regression test that fails without the fix. Have the Challenger confirm that.
- **Sub-agents never touch the board** and never change card statuses. You do.

## 4. Phase A: orient and critically review what exists

Read, in this order:

1. [AGENTS.md](../../AGENTS.md); PLAN.md D1 and **D34**, which is the token endpoint (renumbered from D31 during the
   rebase, because main took D31 to D33).
2. The [original plan](2026-11-22-cloud-save-autonomous-plan.md).
3. [decisions.md](cloud-save/decisions.md) (1 to 18), [status.md](cloud-save/status.md) and the
   [owner checklist](cloud-save/owner-checklist.md).
4. [Architecture](../architecture/cloud-save.md), the [storage and sync research](../research/2026-11-22-storage-sync/README.md)
   and the [collaboration research](../research/2026-11-23-collaboration-sync/README.md) with its notes (`github.md`,
   `hosting.md`, `server-design.md`).
5. The code:
   - `app/src/lib/sync/`:
     - `core/engine.ts`, `core/merge.ts`, `core/store.ts`
     - `pixeldoll.ts`, `client.ts`, `connection.ts`, `config.ts`
     - `auth/`
     - `providers/`
   - `services/sync-token/`
   - `app/src/studio/CloudSaveSettings.svelte` and `cloudAttention.svelte.ts`
   - the hooks in `app/src/studio/state.svelte.ts`, `app/src/lib/store/db.ts` and `app/src/bootstrap.ts`
   - the tests in `app/test/unit/sync/` and `app/test/e2e/cloud-save.spec.ts`

Then run a **full critical review from start to finish**: correctness, data safety, security, privacy, performance,
UX, accessibility and localization. Assume there are bugs. Known risk areas to start from (not a complete list):

1. **The rebase crossed 927 main commits.** Main changed the library model a lot since 2026-11-22: states, mounts,
   appearance edits, palette repairs, the Recently deleted shape, the debug log, release news, tips and the Project
   folder export.
   - During the rebase, `pixeldoll.ts` was adapted:
     - `readWorkspaceSnapshot` lost an argument
     - `artworkRefs` now always includes Undo history
     - `LOCAL_FIELDS` now has `stateGenerations` and `appearanceEdits`, matching what backups strip
       (`app/src/lib/debug/bundle.ts` `BACKUP_STRIPPED`, `app/src/lib/store/backup.ts` `canonical`)
   - Verify that every new record field syncs or stays local correctly: `setupReceipt`, `restoredFrom`, `origin`,
     `managedStates`, states, mounts and anything else new.
   - Verify that `check()` accepts every valid current record and that the merge policy fits new array and object
     fields. Keyed arrays need ids.
   - Keep one source of truth for "device-local fields" instead of a third copy (DRY).
2. **CI after the rebase.** On CI run 46285493832, five failing end-to-end tests also failed on main at the same base
   commit (`1366347dc`): pwa busy update, item tile menus, and the Wardrobe scroll tests. The owner has others fixing
   main's CI. One failure is this branch's alone: `export-picker.spec.ts` "Settings search opens the shared Export
   settings from the Studio menu". It is likely caused by the Cloud section in Settings navigation or search. Reproduce
   it, fix it, and add the fix to the Settings tests.
3. **Rebase conflict resolutions to re-inspect**:
   - `GlobalActions.svelte`: main moved to a 6 px dot positioned beside the icon; the cloud dot now shares that rule.
   - `MoreMenu.svelte`: the attention dot sits next to main's `ReleaseNewsDot` and `KeyShortcut`. Should it reuse
     the release-news dot component?
   - `SettingsContent.svelte`: navigation groups, search and `revealSetting`. Is the Cloud section searchable and
     revealable like the others?
   - `state.svelte.ts` `libraryChangedHere`, which now carries main's reread error toast.
   - `dist-guard.mjs`, `version.ts` and `pages.yml`, where `services/**` was added to the shipped paths.
4. **Unverified against real providers** (status.md): Drive resumable uploads over 5 MB and their CORS, Dropbox
   content calls, the Worker on Cloudflare Free (the rate-limit binding), and the iOS Home Screen sign-in redirect.
   Build the fakes so they reproduce the documented behavior, including errors, quotas, pagination, eventual
   consistency of listings, 401 and refresh, 429 and 5xx. Cite the docs you modeled them on.
5. **Growth**: no revision pruning or pack compaction exists. Estimate growth for an active user over a year. Decide
   whether retention is needed now, and record the decision.
6. **Sync timing**: polling every 60 s while visible and syncing 3 s after each save (`client.ts`). See the
   [tuning card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315125498). Also consider a sync
   when the tab is hidden, and `navigator.storage.persist()`.
7. **Conflicts and recovery UX**: are conflicts, version history, Rebuild, "Delete cloud copy" and "Disconnect
   everywhere" understandable to a casual user? Are they reachable, and are they safe against mistakes?
8. **Startup cost**: the entry-chunk budget is +2 KB gzipped (decision 15). Re-measure after the rebase and after
   your changes. The dist guard must keep sync code out of startup chunks.
9. **Multi-tab and multi-device**: Web Locks, BroadcastChannel and the leader tab. Test with several tabs and
   simulated devices.

Write the review findings into a new `docs/handoff/cloud-save/review-2026-11-29.md`, with severity and evidence for
each. Fix the real ones in Phase D.

## 5. Phase B: research (online, cite everything)

Research before you design. Record sources, with dates, under `docs/research/2026-11-29-cloud-sync/`. Have the
Co-lead and the Challenger research different questions in parallel.

1. **Cloud save and sync best practices.** How respected local-first and game apps present and run sync:
   - Steam Cloud, Obsidian Sync, Apple iCloud Drive, Figma, Excalidraw, Notion offline, Aseprite, Krita, Procreate and
     iCloud-enabled games
   - status language, conflict handling, "last synced" display, trust signals, failure states and recovery
2. **Encouraging backups without nagging.**
   - Research on onboarding nudges, progressive disclosure and loss aversion.
   - When apps ask: after the first meaningful creation, after N items, or after time.
   - Banner versus tip versus modal, dismissal and snooze patterns, and how often reminders are acceptable.
   - Read [usability principles](../usability-principles.md) and [onboarding](../design/onboarding.md).
3. **Browser storage risk, with facts to quote in the UI**:
   - Safari/WebKit's 7-day eviction of script-writable storage for sites that are not installed, and how installed web
     apps differ
   - Chrome and Firefox eviction under storage pressure, and `navigator.storage.persist()` behavior per browser
   - what "Clear browsing data" removes
4. **GitHub.**
   - Start from `notes/github.md` and re-verify its open questions: whether user tokens are limited to the
     installation's repos, the 422 shape on non-fast-forward, whether git object creation counts against secondary
     limits, refresh-token rotation, nested tree swaps, and request size caps.
   - Decide between a GitHub App and an OAuth App.
   - Decide the repo layout (separate library repo versus a branch or folder) and how teams pick or create the repo.
5. **OneDrive** (Microsoft Graph, personal and work accounts):
   - SPA refresh tokens last 24 h. Does a confidential web client through the token Worker give long-lived refresh
     without a daily redirect?
   - App folder (`special/approot`) scopes
   - publisher verification for work accounts
   - CORS on Graph upload sessions
   - Verdict: build or defer.
6. **Other providers**: Box, iCloud (re-verify), pCloud, WebDAV/Nextcloud and S3-compatible storage. Give one line of
   verdict each.
7. **Collaboration through user-owned services**: re-verify shared Drive and Dropbox folders (Drive's `drive.file`
   with the Picker on teammates' files; Dropbox app folders). Decide whether any path other than GitHub is viable
   without restricted scopes.

## 6. Phase C: brainstorm and decide (record every decision)

Brainstorm with both team members independently first, then converge. For each item, write the options, the choice,
why, and what would reverse it.

1. **Name.** Cloud Sync, Cloud Save, or something else. Apply it everywhere at once: locale keys (rename the
   `cloudSave` namespace if the name changes), components, docs, the board, `CONNECTED_HINT` and other identifiers.
   The term has not shipped, so no migration is needed (AGENTS.md: no backward compatibility).
2. **Where it lives in Settings.**
   - Today it is a section in the group with Export, Library and Recently deleted.
   - Options: its own top group, part of Library, or a status line in More options or on the Characters screen.
   - It must be easy to find for a first-time user and calm once it is set up.
   - Follow the [game layout](../design/production-experience.md) and simplicity-first rules: minimal, quiet and
     immersive, not editor-like.
3. **The Export window.**
   - Add **Commit to GitHub** as a destination beside Download, keeping every format (see the collaboration research,
     "Export to GitHub").
   - Decide how it relates to main's **Project folder** export (`app/src/studio/ProjectFolder*.svelte`,
     `projectFolder.svelte.ts`).
   - Decide whether Export should also mention Cloud Sync as a backup, which is different from exporting to an engine,
     without confusing the two.
4. **The nudge.** This is the owner's explicit wish, so give it real thought:
   - **When.** Only once the person has something worth losing: the **first character of their own**. An editable
     copy of the demo counts as their own (see the tips rules). It must work **retroactively**: someone who already
     has characters from before this version qualifies on their next visit. Never for the demo alone, in workspace
     copies, or in agent/test modes.
   - **How strongly.**
     - The existing **tips system** (`app/src/studio/tips/`: `catalog.svelte.ts` checks requirements such as "a
       character of your own exists", and `tips.svelte.ts` stores done states) is subtle and already handles "show
       when", "done when", priority and Show tips again.
     - A stronger option is a banner, sheet or full-screen moment.
     - Decide from research and the stakes. Losing a library is severe and irreversible, but nagging erodes trust.
     - A plausible answer is layered: a tip at the first character, then a stronger but dismissible reminder later
       (for example after more work, or after N days unprotected). Prove or replace that with evidence.
   - **What it says.** Lead with the benefit and the real risk, in plain words ("Your characters are saved only in
     this browser…"). One primary action (connect) and an easy "not now". Respect the
     [cost and copy rules](../usability-principles.md).
   - **When it stops.** Once connected, never again. Re-show only when sync has been off or broken for a long time.
   - Localize every string in all 10 locales.
5. **GitHub collaboration model.**
   - How a team picks or creates the shared library repo.
   - What members without push access see.
   - How a personal library and a team library coexist. Today there is one active library per device; decide
     whether teams need a library switcher now, or whether "connect this device to the team repo" is enough for a
     first version.
   - Keep it small (YAGNI) but genuinely useful.
6. **Sync timing.** Pick the exact numbers (idle backoff, save debounce, hidden-tab flush) and justify them.

## 7. Phase D: implement

Order the work yourself. A sensible default is: review fixes first, then the name, timing, nudge and placement, then
GitHub (export, then team library), then OneDrive. Commit after each green step.

**Constraints for the implementation:**

- **Providers** implement the existing `Provider` interface (`app/src/lib/sync/providers/types.ts`) and reuse
  `http.ts` (`authorized`, retries, refresh on 401). New sign-in flows reuse `auth/`. Secrets live only in the
  Worker's environment, never in the client.
- **Worker**: new endpoints (for example `/github/exchange`, `/github/refresh`) keep the D34 rules: stateless, no
  logging of tokens, an origin check and rate limiting. Extend `worker.test.ts`.
- **Config**: new public IDs (GitHub App client ID, Microsoft client ID) go in `app/src/lib/sync/config.ts`, empty
  until the owner fills them. The UI must explain "not set up yet" exactly as it does for Google and Dropbox today.
  Update the CSP `connect-src` in `app/index.html` for each new origin.
- **Lazy loading**: provider and UI code loads only when needed. The startup bundle budget and the dist guard still
  hold. Add new provider markers to `SYNC_CODE` in `app/scripts/dist-guard.mjs`.
- **Engine changes** are allowed when the review justifies them. Keep the 300-seed fuzz and all scenario tests green,
  and add scenarios for anything new.
- **Export to GitHub**: reuse the existing export file builder (search for `exportFiles`). One commit replaces the
  chosen folder; a protected branch gets a pull request.
- **Theme**: `@shilo/bronze-ui` owns shared appearance (AGENTS.md "Theme"). Use Lucide icons through `icons.ts`.

## 8. Phase E: test everything without real services

Test at the cheapest level that proves it (AGENTS.md "Testing").

1. **Fakes**: add `app/test/unit/sync/fakes/github-fake.ts` (Git Data API: refs, blobs, trees, commits, the
   non-fast-forward 422, ETag and 304, rate-limit headers) and, if built, `onedrive-fake.ts` (Graph app folder,
   upload sessions, `@odata.nextLink` paging, throttling). Model them on the official docs and cite the pages in
   comments.
2. **Provider contract suite**: run every provider through `provider-contract.test.ts`.
3. **Engine scenarios**: two and three devices or teammates, offline then online, concurrent edits, deletes against
   edits, read-only members, a repo rewritten by Compact, and revoked access.
4. **Auth**: PKCE, state checks, cancellations, refresh failures and the Worker's endpoints (`worker.test.ts`).
5. **Nudge logic**: unit-test the conditions, including the retroactive case of a library created before this
   version, the demo only, a workspace copy, connected, dismissed and snoozed.
6. **End to end**: extend `app/test/e2e/cloud-save.spec.ts`, using route interception against the fakes as it does
   today:
   - connect each provider in Settings
   - a two-device round trip per provider
   - GitHub two-teammate sync
   - Commit to GitHub from the Export window
   - the nudge appearing after the first character and not before
   - disconnect

   One case per control; extend existing tests before adding new ones.

7. **Browser checks**: check the new UI by eye in the in-app browser on the dev server:
   - dark and light
   - phone (375 px) and desktop
   - keyboard focus and screen-reader names
   - every state: not set up, connected, syncing, error, conflict, offline and full

   Record what you checked.

8. **Full checks once, at the end**: `npm run check`, `npm test`, `npm run build` (which runs the dist guard), then
   `npm run e2e -- e2e/cloud-save` and the specs that cover what you touched:
   - the studio subsets named in AGENTS.md for More menu, Settings and Export
   - `export-picker` for the Export window
   - `experience-parity` if global actions changed

   This work touches components every screen uses (`GlobalActions`, `MoreMenu`), so run the full suite once with
   `npm run e2e -- --all`. In this worktree the `--all` run selects everything anyway (decision 16).

9. A failure you cannot explain: rerun that test alone once. If it passes, record a suspected flake.

## 9. Phase F: docs, board and handover

1. **Docs**:
   - [architecture/cloud-save.md](../architecture/cloud-save.md) (rename the file if the name changes)
   - [user-guide.md](../user-guide.md)
   - [known-issues.md](../known-issues.md)
   - `README.md` and `PRODUCT.md` (the "no backend" statements cite D34)
   - [privacy.html](../../app/public/privacy.html): add GitHub and OneDrive data handling
   - [docs/README.md](../README.md) index
2. **[decisions.md](cloud-save/decisions.md)**: continue from 19, one entry per decision, with evidence and a reversal
   condition.
3. **[status.md](cloud-save/status.md)**: keep it current throughout. It must always say the current phase, what is
   green, what is unverified, the next three actions and any open disagreements, so another agent could resume from
   it at any moment.
4. **[owner-checklist.md](cloud-save/owner-checklist.md)**: add pre-filled steps for every new provider (GitHub App
   registration: name, URLs, permissions, callback URLs, secrets into the Worker; Microsoft Entra app registration
   if OneDrive ships). Add real-provider and phone tests for them. Keep it copy-paste only: the owner should not have
   to decide anything.
5. **Board**: each card in section 2 is either Done, or Progress with an accurate `Left: …`. Keep the parent card's
   first line `Blocked: owner checklist`. List the cards you finished, the ones you left and why.
6. **Final commit and push.** Then stop. Your last status.md entry is the report.

## 10. Quality bar and mindset

- **Think critically.** Disagree with this document, the old plan or earlier decisions when evidence says so. Record
  why. The owner explicitly wants your own opinions and the best design, not compliance.
- **Data safety beats features.** No path may lose or silently overwrite user work: a delete never beats an edit, and
  eviction or "Delete local work" never propagates.
- **Simple for casual users.** One sign-in, then nothing to manage. Every screen size, dark by default, a light switch
  and Lucide icons.
- **Verify, don't assume.** Every claim gets a source or a test. Report what you verified, what failed and what you
  skipped. Never claim a check you did not run.
- **Commit early and often.** Small, green, conventional commits, pushed as you go.
