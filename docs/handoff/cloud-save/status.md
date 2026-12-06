# Cloud Sync iteration status

Updated 2026-12-06.

## Current phase

Cloud Sync supports personal Google Drive and Dropbox libraries, private GitHub team libraries, and standalone GitHub exports.
PixelDoll 2.1.12 enabled Google Drive and GitHub on the public site. PixelDoll 2.1.13 added Safari sign-in recovery. PixelDoll 2.1.14 added an opt-in Dropbox pilot. The public site now shows Dropbox using development access while Dropbox reviews the production application. PixelDoll 2.1.15 reopens the Cloud Sync database after an unexpected browser close. The app uses the verified Google OAuth branding, and all three providers passed authenticated smoke tests on the deployed site.

The [owner checklist](owner-checklist.md) tracks the completed rollout and remaining provider checks. Physical verification on Safari and installed iOS is deferred on the linked Later card. The sections below record earlier verification on `feat/cloud-save` and [PR #8](https://github.com/Shilo/PixelDoll/pull/8).

## Cloud recovery release on 2026-12-06

PixelDoll 2.1.23 added **Settings → Trash → Recover from cloud**. On the deployed site, a disposable Dropbox character recovered a deleted item, a deleted State and the full character after its local Trash entry was removed. All three recoveries reached a second browser profile. A local library backup skipped an identical character, rejected a corrupt ZIP and restored changed content as a separate copy. The original test character remained intact. [Pages deployment](https://github.com/Shilo/PixelDoll/actions/runs/47625614377)

A GitHub team writer also recovered a whole character after clearing its local Trash entry. GitHub received the restored character in a commit to an isolated folder in the private test repository. Google Drive passed authenticated backup and sync checks on the deployed site before this release. A later authenticated adapter test used the deployed token Worker and an isolated folder in real Google Drive. It restored a deleted item while preserving a newer character name, recovered a synced character deletion on a clean device, verified the artwork, and synced the result to a second device. The disposable folder was moved to Drive Trash. The deployed Drive recovery UI in Edge passed a later check described below.

The Drive browser regression completes the same full-character round trip with a simulated provider. It observes the deletion on a second profile, recovers the character from a clean profile, and waits for it to return to the second profile while preserving that profile's existing character. [Browser check](https://github.com/Shilo/PixelDoll/actions/runs/47630357214/job/146021288178)

## Production recovery qualification on 2026-12-06

The public build from `52170089b` passed selective Drive recovery across two Edge profiles. A copied test character’s deleted cape propagated to the second profile. Restoring it from Cloud Sync kept the newer character name and restored the item on both profiles. All 62 checked cape artwork blobs decoded to matching pixels.

After the test character was moved to Trash, a disposable Edge profile was cleared and reauthorized with the spare Drive account. It recovered the five live pilot characters, then restored the earlier version of the deleted character from cloud history. The other profile received that version with all ten equipment items and matching artwork. The test character was moved back to Trash on both profiles.

All 27 Chromium, Firefox and mixed-browser Cloud Sync tests passed with simulated providers. The Windows WebKit IndexedDB artwork probe passed. The Drive recovery and Dropbox generation cases still failed on Windows WebKit after a rerun. All 13 Linux WebKit cases passed, including the two flows that failed in Windows WebKit. The Linux production build passed the distribution guard. Safari and installed iOS still need physical-device qualification. [Windows WebKit follow-up](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=330855099)

Google Drive sign-in returned to the installed Android web app and restored all five pilot characters. The app recovered the earlier deleted-character version. The first upload stayed in progress past the desktop wait, and reloading Android kept the recovered character and resumed its publication. Desktop Edge received the restore, put the test character back in Trash, and Android received that deletion.

Dropbox sign-in returned to the installed Chrome web app on the Android 36 emulator. The app restored the pilot character. A rename from Android reached desktop Edge, and restoring the original name in Edge synced back to Android.

GitHub sign-in on installed Android passed after a new authorization and two-factor approval. The export picker listed the private pilot repository and loaded all three branches, including main. The test ended before submitting an export.

The Dropbox App Console still showed “Awaiting review pending app eligibility.” All four authentication Worker routes accepted production-origin preflight requests.

## Artwork verification performance follow-up

Windows WebKit traces found a gap of about 19 seconds between the Dropbox pack listing and the first artwork upload. The fake CDN and cloud requests returned in milliseconds. Bounded artwork reads cut that gap to about four seconds in a comparable run. Sync and version history verify artwork against its pixel hash in bounded batches. Concurrent readers share one ZIP download. The unit regression checks both the verification limit and the single ZIP read. A second regression covers a synced rename arriving while Studio is opening the character. Studio discards the older read so the open character and its library summary show the saved name.

All 13 Cloud Sync cases passed on Windows WebKit across the full run and targeted reruns. The release commit `22ba00433` passed all 13 in one Linux WebKit run. Browser fixtures now wait for published device heads, completion of a GitHub sync before simulating removal of its files, and completion of Customize loading after a cold reload. The 14 Firefox and mixed-browser cases also passed across the suite and one isolated retry. The retry used a longer overall budget for the five-profile backup scenario after its first run reached the final import at the 90-second test deadline. All 16 Chromium CI shards passed. [Pages deployment](https://github.com/Shilo/PixelDoll/actions/runs/47654368102)

The deployed build synced the Drive and Dropbox pilot libraries in foreground Edge. The installed Android app used its existing GitHub sign-in to read the private pilot repository and its main branch. These checks used live provider responses.

## Production candidate verification on 2026-12-05

Tested `309f00b07` with Node 24.22.1 and the Pixiful revision that deployment CI resolved, `9c062e316`.
Type checking, formatting, locale consistency and the distribution guard passed. The full unit run passed 4,742 tests across 329 files, with four expected failures and 12 skips.

The provider-enabled Chromium run finished with 531 passes and 15 failures. The failures exposed browser test setup that assumed the backup tip was dismissed or GitHub was disabled, and a layered GitHub export whose paced writes reached the test's receipt deadline. The remaining failures were an animation timing assertion and two multi-tab workspace startup timeouts.

The single-worker rerun passed 12 of the 15 cases, including the layered GitHub export and all three unchanged timing and startup cases. The three remaining failures shared a character test setup hook that supplied a stale tip list on each navigation. All three passed against `f841390a4`, which replaces the hook's list with the shared tip catalog. Each of the 546 cases passed across the full run and focused reruns.

The provider-enabled candidate then passed all 13 Firefox and mixed Chromium-to-Firefox Cloud Sync tests. The matrix exercised artwork persistence, restore, simultaneous edits, offline recovery, tab handoff, remote deletion, and simulated phone generation with separate profiles. The browser automation used provider and PixelLab fixtures. T3 also verified the real onboarding tip, Settings buttons, and character menu against the same build at desktop and phone widths.

## Main integration on 2026-12-02

The merge brought in main's shared outfit equipment, paid Try on preservation during rig setup, and portable export
layout. The Trash conflict was resolved by carrying main's outfit-only items and materials into the branch's lazy
recovery module. GitHub publishes the engine files and a matching README. An editable copy stays in the ZIP if selected.

Credential-free requests from `https://pixeldoll.app` passed preflight on GitHub GraphQL, Drive resumable creation,
and Dropbox's RPC and content endpoints. In the preview browser, GitHub returned a public slash-named branch,
exposed its ETag, and returned `304` for a conditional read. The branch has no configured provider IDs, Worker URL,
or disposable provider refresh tokens. The token Worker ran in local Cloudflare workerd with its rate-limit binding.
Allowed origins passed preflight, disallowed origins were refused, oversized bodies returned `413`, and the limiter
returned `429` without any upstream call. The owner checklist still covers authenticated writes, Drive resume headers,
the deployed Worker and installed-phone callbacks.

## Main integration on 2026-12-01

Merged main at `aa1930359` into `feat/cloud-save`. Kept main's startup and tab handoff, atomic Trash procedures,
Shop recovery, direction versions, and verified PixelLab linking. Cloud Sync retains its startup boundary, atomic per-draft
writes, and revision recovery. Shared direction versions carry artwork. Try on batches and Trash references stay local,
and a pending local move review defers an incoming PixelLab relink.
Local verification passed `npm run check`, 4,293 unit tests (four expected failures and 12 skips), and the 14-case
browser run covering Cloud Sync, direction editing, PixelLab import, Share acceptance, and Trash. The browser build
passed the distribution guard. Verification used fake provider and PixelLab responses.


## Latest hardening

- The browser lock and IndexedDB fixes protect newer connections and avoid writing stale sync metadata after a failed read.
- Drive verifies resumable upload receipts and reads across roots created during concurrent first connections. Dropbox honors long throttles and checks uncertain writes. GitHub retries retain confirmed uploads for the current batch.
- Version restore keeps the displaced save and artwork available before publication. Backup repair verifies item objects. Cloud revival recovers local drafts, and outfit saves preserve concurrent hide-rule updates.
- An empty Characters library offers recovery. Writers can rebuild a missing GitHub team library after confirming the repository.
- The [owner checklist](owner-checklist.md) covers deployed OAuth and CORS, interrupted Drive uploads, GitHub GraphQL and branch rules, spare Dropbox accounts, and installed phones.

### Latest local verification

- `npm run check` passed type checking, formatting, and all ten locale consistency checks. The full unit run passed
  4,202 tests across 292 files, with four expected failures and 12 skips.
- The 13-case browser run passed against fakes. It included all eight Cloud Sync cases, GitHub writer rebuild and reader
  recovery, deleting local work, an outfit save across reload, two Trash cases, and a draft reload without resubmission.
  The extended two-device case then passed with the version restore confirmation and importing a downloaded folder in a fresh profile.
- The production build and dist guard passed. The largest bootstrap chunk is 530,798 bytes gzip with the workstation
  compressor, 1,568 bytes above the paired main baseline (529,230 bytes), within the 2 KB budget. Local checks used Node 25.
  GitHub Actions runs the project-pinned Node 24.22.1.

### Branch CI follow-up

All 18 PR checks passed on the final application and test revision, `d37e5043e`, including all 16 browser shards.

[Shard 13 on `1e0254f10`](https://github.com/Shilo/PixelDoll/actions/runs/46311933313/job/141500059376) passed 31 cases
and failed the busy PWA update test. Its setup clicked a new Equipped picker and expected a Wardrobe toggle's
pressed state. The branch took the matching locator correction from main's `e775c158e`. The focused test,
including its keyboard assertions, passed locally with the production build and dist guard.

Main's README rewrite overlapped the branch's earlier Cloud Sync paragraph. The branch now uses main's published
README. The sign-in helper and its storage policy remain documented in the [Cloud Sync architecture](../../architecture/cloud-sync.md)
and [D34](../../../PLAN.md).

[Shard 16 on `40205f993`](https://github.com/Shilo/PixelDoll/actions/runs/46312700605/job/141502493962)
failed both Share draft acceptance cases because their test hook expected IndexedDB completion to be registered after
the draft write. The hook now pauses the existing completion handler after the atomic draft update commits. Both
manual and automatic acceptance cases passed locally with their original preview, export, and native sharing assertions.

[Shard 6 on `362df756d`](https://github.com/Shilo/PixelDoll/actions/runs/46313702122/job/141505639723)
failed the desktop and phone Wardrobe load cases because the tests expected Head at the top. The remaining
Studio test corrections from main's `e775c158e` account for Equipped above Head. The two load cases, the
keyboard menu case, and the sticky-header case passed locally.

## Re-audit

- Reproduced and fixed Drive create duplication and stale folder IDs, Dropbox deletion races and lost upload receipts,
  durable merge recovery, cloud rollback repair, and conflict actions based on stale bodies.
- GitHub tabs share a refreshed token. Publishing retains the reviewed destination and uses an exact-head branch update.
  Repository visibility is checked near publication and controlled independently by GitHub.
- Existing tabs join after a sign-in elsewhere. Remote deletions wait for open character views and saved unload snapshots.
  Read-only Settings keeps local edits and reports library checks. Team conflict and restore actions require write access.
- The build verifies the configured Worker origin in the CSP. Offline check cases covered both an allowed origin and a
  missing origin. The token Worker maps provider failures to an uncached CORS response.

### Re-audit verification

- On application head `12e8524b8`, `npm run check` passed Svelte, TypeScript, formatting, and all ten locales.
- The largest bootstrap chunk measured 531,183 bytes gzip, up 1,953 bytes from the paired main baseline at
  `1366347dc` (529,230 bytes). It remains within the 2 KB startup budget.
- The final `npm test -- sync --maxWorkers=2` passed 217 tests with 10 provider-specific skips, including the Worker,
  GitHub publish guards, provider recovery, auth, and the engine's 300-seed convergence test.
- The full local unit run initially passed 4,174 tests, with four expected failures, 12 skips, and two failures.
  The rebuild test caught a read-only restriction applied to the low-level engine. Moving the restriction to Settings
  actions preserved local history access, and the final sync suite passed. The unrelated move-classification timeout
  passed in isolation.
- The first browser run passed the seven Cloud Sync cases at that snapshot. Nineteen Export cases hit a duplicate
  Studio module during development edits: a Vite trace contains both the bare and timestamped module URLs.
  The stable-tree workstation rerun passed all eight Cloud Sync cases in 2.4 minutes with the production build
  and dist guard. The full Export browser coverage passed in the audited CI matrix.
- [Branch CI on `12e8524b8`](https://github.com/Shilo/PixelDoll/actions/runs/46304455938) passed build and all 290 unit
  files. No Cloud Sync browser test failed. The new [remote-delete scenario](https://github.com/Shilo/PixelDoll/actions/runs/46304455938/job/141476602591)
  and the [read-only repository scenario](https://github.com/Shilo/PixelDoll/actions/runs/46304455938/job/141476602686)
  passed. The PR check rollup reports the [item-tile keyboard failure](https://github.com/Shilo/PixelDoll/actions/runs/46304448715/job/141476494680)
  already recorded on the branch's main baseline.
- [CI on the audited code and updated privacy page at `7dcfc1425`](https://github.com/Shilo/PixelDoll/actions/runs/46305893181)
  passed the full unit and browser matrix. The PR rollup reported 18 passing checks and no failures.

## First iteration baseline

- The branch-only Settings search regression reproduced and passed after the Cloud Sync entry was included. The test also opens it by searching for Dropbox (`c100f96b1`).
- The Worker rejects oversized streamed payloads and disables caching. OAuth callback state is consumed once in IndexedDB (`d8f10e1c5`, `c9bf5485f`).
- Destination-scoped history uses provider account IDs. Device-local receipts stay out of Cloud Sync and backup files (`fa91ffe6d`, `00ae53ae5`).
- GitHub App authorization, rotating refresh, non-forced commits, and selected-repository access passed against fakes (`bb3425891`, `f244bc553`).
- Damaged characters retain their published heads while others proceed. Interrupted uploads use provider-confirmed offsets. Rebuild restores available cached history, and uncertain merges wait for their base (`4232d7d6c`, `c93a1c7d2`, `b42a04c3c`).
- The provider contract passed 67 tests with 10 provider-specific skips. The engine passed 46 tests, including 300 convergence seeds, before final UI integration.
- The focused browser suite passed Dropbox's two-device round trip, one-time sign-in state, stale deletion confirmation and disconnect. It also passed the phone-width tip, two GitHub teammates, export without editable source cells, and leader handoff. Drive's two-device round trip passed once the fake waited for the first character's published head. The original Settings search case passed again.
- The full unit run used two workers across 288 files and finished with 4,137 passing tests, four expected failures, and 12 skips.
- `npm run check` passed Svelte, TypeScript, formatting, and consistency checks across all ten locales. Production build and dist guard passed. The largest bootstrap chunk is 1,675 bytes gzip above the same main base (`1366347dc`, 529,230 bytes versus 530,905 bytes), within the 2 KB budget.
- Keyless in-app preview covered desktop dark and 375 px light Settings, unconfigured sign-in, the first-character tip, cloud-full and offline states. Fake browser tests covered connected and handoff behavior. A copy-success toast briefly overlaps the top of the tip on a narrow viewport and clears by itself.

## Full browser verification

The 512-case local run finished with 491 passes and 21 failures. All seven Cloud Sync cases passed. Five failures matched the rebased main CI failures below. Of the other 16 cases, 13 passed on a single-worker retest. Three Studio cases still failed on this workstation and passed in the branch CI run.

- Setup and move drafts after canceled connection. The test timed out waiting for the frame adjustment toast.
- Partial item repair after a later batch fails. The test timed out waiting for the partial repair notice.
- Paid repair review across reload. The test timed out clicking Use repaired frames.

## Branch CI

[CI on the final application change](https://github.com/Shilo/PixelDoll/actions/runs/46294611172) passed build and reported the same five upstream browser failures as [main at the rebased commit](https://github.com/Shilo/PixelDoll/actions/runs/46284643722). The failures are the PWA busy-update keyboard case, item tile menus, two Wardrobe load positions, and the Wardrobe sticky-header reveal case. The branch-only Settings search case from [the post-rebase run](https://github.com/Shilo/PixelDoll/actions/runs/46285493832) passed. The final application run reported no Cloud Sync failures.

## Roadmap

The completed cards cover [name](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099722), [tip](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298779), [timing](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315125498), [GitHub export](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099855), and [GitHub team libraries](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099984). [OneDrive](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298933) has its own workstream outside this PR. [Other storage destinations](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322479559) remain Later. The [parent](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=313269813) is in Progress for the owner checklist.

## Live verification

Spare-account sign-in and recovery, GitHub branch routing, and the deployed Worker results are in the [owner checklist](owner-checklist.md). The Google Drive and GitHub public-site checks and the bundled Windows installation checks are complete.

The current Cloud Sync matrix passed all 27 Chromium, Firefox and mixed-browser fixture cases. The deployed-origin Edge probe resumed a real 6 MiB Drive upload and downloaded the matching SHA-256 digest. Live endpoint preflights allowed the production origin for Drive resumable uploads, Dropbox content uploads and GitHub GraphQL.

## Remaining release steps

Live Dropbox sign-in, save, restore, and two-way sync passed in two independent browser profiles. The default Dropbox option is live under Dropbox’s development access limits and uses the same client ID as the pilot. All 16 CI browser shards passed. A public-site smoke test in a fresh profile verified the default button and an inline retry message after a simulated Dropbox refusal. When Dropbox grants production approval, repeat the live checks. Approval lifts Dropbox’s account limit without an app update.

## Open disagreements

The team replaced the one-time tip with the Cloud Sync reminder. Each profile still uses one active library. OneDrive remains deferred. Decisions and reversal conditions are recorded in the [decision log](decisions.md).
