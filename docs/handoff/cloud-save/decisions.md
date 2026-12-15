# Cloud Save decision log

One entry per decision: date, question, options, evidence, decision, dissent, reversal trigger. Plan: [../2026-11-22-cloud-save-autonomous-plan.md](../2026-11-22-cloud-save-autonomous-plan.md).

## 1. Team substitution (2026-11-22)

- **Question:** the plan names Codex Sol 6.2 (Co-lead) and DeepSeek V4.1 Flash (Challenger). Neither is reachable from this Claude Code session.
- **Decision:** Lead is Claude Opus 5.5. Independent verification and specialist work run as Claude sub-agents with narrow briefs (Sonnet for verification, Opus for adapters and auth). The Challenger role is a separate Claude reviewer that sees the code, not the Lead's conclusions.
- **Dissent:** none possible. **Reversal:** a session with Codex or DeepSeek access may rerun the reviews.

## 2. Section 4 claims (verified 2026-11-22 from primary docs)

| #   | Claim                                                                                        | Result                                                                                                                                                                                                                                                                                 | Consequence                                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Google browser apps get no refresh token; code exchange needs the secret                     | Confirmed (token model docs; samples always pass the secret; no Google-sanctioned secret-less Web-client path)                                                                                                                                                                         | Keep the D34 endpoint for /exchange and /refresh                                                                                                                           |
| 2   | drive.file sees app-created files from a second device; appProperties query; about.get email | appProperties query documented (private to the app); about.get allows drive.file but `emailAddress` "may not be present"; second-device visibility not stated in docs                                                                                                                  | Request `openid email` and read the email from the id_token. Second-device visibility goes on the owner phone/desktop test.                                                |
| 3   | prompt=consent per device; revoke; 7-day Testing; 6-month idle; 100-token cap                | prompt=consent confirmed; 7-day Testing expiry applies to drive.file; 6 months and 100 tokens (oldest silently invalidated) confirmed; **revoke removes the whole grant** and the revoke endpoint has **no CORS**                                                                      | "Disconnect this device" deletes local tokens only. "Disconnect everywhere" revokes through the endpoint's /revoke. invalid_grant means Reconnect.                         |
| 4   | Drive Range and resumable uploads from the browser                                           | Documented, but no CORS statement for Range or for reading the resumable `Location` header                                                                                                                                                                                             | No Range reads in v1 (decision 6). Multipart upload up to 5 MB; resumable above (packs stay ≤ 4 MB so resumable is not on the normal path). Real-browser check in Phase 9. |
| 5   | Drive quota units                                                                            | Confirmed: download 200, list 100, edit 50, 400M units/day threshold; "planned to incur charges ... later in 2026". Projects created on or after 2026-05-01 get the new quotas; no statement on a missing billing account                                                              | Keep request counts low (packs, one list per idle sync). Recheck billing terms before release (owner checklist).                                                           |
| 6   | Dropbox PKCE offline refresh without secret                                                  | Confirmed (Dropbox authorization guide example)                                                                                                                                                                                                                                        | No endpoint for Dropbox                                                                                                                                                    |
| 7   | Dropbox app folder, sessions, CORS                                                           | Upload sessions and scopes confirmed (files.metadata.read, files.content.read, files.content.write, account_info.read); docs recommend `arg`/`authorization` URL parameters to avoid preflights; revoke is per token                                                                   | Adapter follows the CORS guidance; Disconnect everywhere links to Dropbox's connected apps page                                                                            |
| 8   | Cloudflare Workers Free                                                                      | Confirmed: 100,000/day, 10 ms CPU, error 1027 over the limit, workers.dev needs no zone, `[[ratelimits]]` binding (Free availability not stated), observability on by default so it must be disabled explicitly                                                                        | wrangler.toml sets both; the owner's deploy confirms the binding                                                                                                           |
| 9   | iOS Home Screen full-page redirect                                                           | Unverifiable: forum reports of the callback landing in Safari as late as 2026                                                                                                                                                                                                          | Build the redirect; owner phone test decides; fallback "connect from Safari" noted in known issues                                                                         |
| 10  | Safari 7-day storage cap, Home Screen exemption                                              | Confirmed (WebKit blog)                                                                                                                                                                                                                                                                | Cloud Save is the recovery path; reconnect is quiet                                                                                                                        |
| a   | Unverified-app screen for drive.file only                                                    | Inference: the screen is tied to sensitive scopes; branding verification still needed                                                                                                                                                                                                  | Owner checklist keeps brand verification                                                                                                                                   |
| b   | RFC number                                                                                   | RFC 10017 (BCP 212, August 2026), section 6.2 token-mediating backend                                                                                                                                                                                                                  | Cite it in the privacy page and docs                                                                                                                                       |
| 11  | Repository facts                                                                             | Checked against 53c0a4d57: stores `projects`/`blobs`/`jobs`, delete fence by version, `pixeldoll-storage` presence lock, backup caps 64 MiB / 5,000 entries / 500 records, `askPersist()` ignores its result, pwa-worker serves the root for any navigation to `/` regardless of query | As in the research, plus decisions 3-5                                                                                                                                     |

## 3. Name (2026-11-22)

- **Options:** Cloud Save, Sync, Backup & Sync, Cloud Backup.
- **Evidence:** "Sync" says nothing about safety and collides with nothing in the glossary; "Backup" already names the manual ZIP (Library > Back up), so "Cloud Backup" and "Backup & Sync" would blur the two. "Cloud Save" is a known game term, short, and distinct from the ZIP backup.
- **Decision:** keep **Cloud Save**. **Reversal:** a translator or user reports confusion with "Save".

## 4. Tombstones reuse Recently deleted (2026-11-22)

- **Question:** the plan asks for a tombstone written on a user's character delete.
- **Evidence:** the only user character delete (`deleteCharacter` in db.ts, called from studio/state.svelte.ts) already writes a durable `recently-deleted:` entry of kind `character` with the `projectId`, in the same transaction. Eviction and Delete local work remove those entries too.
- **Decision:** a character missing locally is a delete to sync only while such an entry exists for it; any other absence (eviction, Delete local work, an archived old-format record) is "missing here" and the cloud copy is restored. No db.ts change.
- **Accepted limit:** deleting and then emptying Recently deleted before the next sync (both offline) brings the character back from the cloud. Known issue.
- **Reversal:** a second delete path appears that writes no Recently deleted entry.

## 5. Random item ids deferred (2026-11-22)

- **Question:** Phase 2 asks new items to get random ids.
- **Evidence:** existing slug ids stay permanent anyway, so the merge must handle two devices adding the same slug (it keeps both under a derived id). Random ids only lower how often that happens, and touch item creation, export ids and many tests. Item and outfit renames already keep their ids (rename edits `name`); only editing an outfit's export ID changes its id, which merges as remove plus add (at worst both kept).
- **Decision:** no id changes in v1. **Reversal:** keep-both item duplicates show up in real use.

## 6. Packs are downloaded whole, no Range reads (2026-11-22)

- **Evidence:** Range CORS is unverified on Drive; a pack is ≤ 4 MB and named by the SHA-256 of its bytes, so a whole download verifies the pack in one hash, then every cell is checked by its pixel hash (`cellHash`, the app's own key) before it is stored.
- **Decision:** whole-pack downloads only. **Reversal:** measured restores or incremental pulls download far more than they use.

## 7. Change detection at sync time (2026-11-22)

- **Decision:** the save path is untouched. A sync compares each character's synced body (stable JSON of the stripped record) with its base revision. **Reversal:** sync CPU for large libraries exceeds the Phase 8 budget.

## 8. What a revision body holds (2026-11-22)

- Studio characters only (`studioCharacter`: `rig-*` with origin `studio`), the same set the backup exports.
- Stripped (device-local or volatile): `creationSpec`, `moveRecovery`, `moveReviews`, `stateGeneration`, `savedAt`. `savedAt` is set locally when a remote revision is applied.
- `dress` (what the character wears now) syncs, with no conflict notes: side A wins.

## 9. Item-level merge policy (2026-11-22)

- Keyed arrays (arrays of objects with unique string `id`: items, slots, materials, presets, moves) merge per id, and each element is atomic: two different changes to one element are one conflict. Objects merge per key. Every other array is atomic.
- A merged manifest that fails validation falls back to side A whole, with side B whole in the conflict note.

## 10. PKCE state in IndexedDB (2026-11-22)

- **Question:** section 5 says IndexedDB keyed by state; Phase 5 says sessionStorage.
- **Decision:** IndexedDB (`pixeldoll-sync`), since on iOS the redirect may land in another browsing context that has no sessionStorage of the first. 10-minute life, read-and-delete before the exchange.

## 11. Order of work (2026-11-22)

- **Decision:** the engine, adapters, auth and UI come first. Phase 1's backup cap lift is its own outcome with its own board card, done after the Cloud Save core. `persist()` result recording and the quota error are small and done with Phase 2.
- **Reversal:** the owner reprioritizes.

## 12. A fifth provider method, destroy() (2026-11-22)

- **Decision:** "Delete cloud copy" needs one call to remove the root folder; listing and deleting thousands of files one by one would cost quota and time. `destroy()` is the only addition to list/get/put/del.

## 13. Same item id added on two devices is a conflict (2026-11-22)

- **Options:** the PoC kept both automatically under a derived id; or treat it as an ordinary conflict.
- **Evidence:** a derived copy shares the original's export id and material ids, so the merged manifest fails its own checks and the merge falls back to whole-record notes anyway. The app already has an item-copy helper (`copyShell`) that makes clean copies.
- **Decision:** a conflict like any other; "Keep both" in the conflict review makes the copy with `copyShell`. **Reversal:** users hit this often enough to want it automatic.

## 14. Challenger review, round 1 (2026-11-22)

Independent reviewer (code only, no Lead conclusions). Outcomes:

| Finding                                                                                                                       | Severity | Outcome                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A revision made just before the tab closed was never uploaded, while the heads file named it                                  | Critical | Fixed: revisions carry `up` once read from or written to the cloud; `make()` requeues one without it. Regression test fails without the fix.                                                                                                                                                                    |
| A device that stopped syncing made every idle sync list revision folders (1 + N requests)                                     | Major    | Fixed: heads already merged into the base are remembered per character and skipped. Regression test fails without the fix.                                                                                                                                                                                      |
| Resolve or Restore in a non-syncing tab raced the syncing tab's state                                                         | Major    | Fixed: every engine call runs under the Web Lock `pixeldoll-sync-state`.                                                                                                                                                                                                                                        |
| A trashed Drive folder was rebuilt silently after a reload                                                                    | Major    | Fixed: a device that wrote to this account before and finds the format marker gone reports `missing` and waits for Rebuild. Only a missing heads file with the marker present re-uploads by itself, after reading the file to rule out a lagging listing. Provider or account switches re-upload by themselves. |
| A remote delete hard-deleted locally and skipped Recently deleted; "Keep the other" on a whole-character delete did not stick | Major    | Fixed: a synced delete writes a Recently deleted entry in the same transaction, which also marks it as the user's delete.                                                                                                                                                                                       |
| The user's own saves during a long sync waited for the 60 s timer                                                             | Minor    | Fixed: only writes made by sync's own apply are ignored.                                                                                                                                                                                                                                                        |

UI review of the client (by the UI specialist): tabs not connected now listen for another tab's connect; import errors carry the engine's message instead of a status name; the version list marks the current version explicitly.

## 15. Startup bundle budget (2026-11-22)

- **Measured:** the entry chunk (`bootstrap-*.js`) is 403.23 KB gzipped against 401.15 KB on main at 53c0a4d57: +2.08 KB. The Cloud Save section's English copy accounts for about 1.2 KB of that, because the app always bundles English. The code part (startup check, Settings entry, attention dot, save trigger) is under the 2 KB budget. All sync code is in a separate `client-*.js` chunk (13 KB gzipped), plus `CloudSaveSettings-*.js` (4.9 KB gzipped). The dist guard fails a build whose startup chunks carry sync markers.
- **Decision:** accept. The 0.08 KB over the literal budget is copy, not code. **Reversal:** the owner wants copy counted, then move the section's strings into a lazily loaded catalog.

## 16. Spec name inside this worktree (2026-11-22)

`npm run e2e -- cloud-save` in a worktree whose path contains "cloud-save" selects every spec (Playwright matches the filter against the full path). Use `npm run e2e -- e2e/cloud-save` here; in other checkouts the short name works.

## 17. No Developer-mode gate (2026-11-22, owner)

- **Decision (owner):** Cloud Save is not put behind Developer mode; plan section 5 "Hidden until release" is withdrawn. Until the sign-in values are registered, Connect shows "This version of PixelDoll has no cloud sign-in set up yet."

## 18. Sharing a library is no longer a non-goal (2026-11-23, owner)

- **Decision (owner):** "sharing a library with another person" was a non-goal written by the planning session, never agreed by the owner. It is removed from the plan; collaboration is wanted later. Each collaborator paying PixelLab separately does not stand in the way of sharing artwork.
- **Follow-up:** brainstorming research (not a plan) on team sync through GitHub, Export to GitHub and an opt-in PixelDoll server (parked: the owner wants no legal duties from hosting user files) is in [docs/research/2026-11-23-collaboration-sync/](../../research/2026-11-23-collaboration-sync/README.md). v1 scope is unchanged.

## 19. Rename and placement (2026-11-29)

- **Options:** keep Cloud Save, use Cloud Sync, or fold it into Library.
- **Decision:** Cloud Sync is a searchable Settings page beside Library and Trash. It names bidirectional device and team syncing. Keep More's existing attention cue and use the Export window for publishing game assets.
- **Evidence and reversal:** Both reviewers agreed with the lead. Revisit placement if people with an existing library consistently look under Library first and miss the page. [Research](../../research/2026-11-29-cloud-sync/README.md)

## 20. First-character tip (2026-11-29)

Superseded by the Cloud Sync reminder. It offers Cloud Sync and a library backup download after a character is saved, and can be snoozed or turned off in the browser profile.

- **Options:** contextual tip with an action, recurring banner, or a modal.
- **Decision:** one actionable tip on the Characters screen once an own character exists. A saved demo copy and an existing library qualify. Respect dismissal and prior successful connection. Suppress it when there is no configured provider and in workspace copies and agent/test modes.
- **Dissent and reversal:** The challenger preferred a banner and one reminder. The lead and co-lead preferred the existing tip with a direct action and dismissal to keep the character screen operable. Consider a single reminder if users who dismiss the tip subsequently miss Cloud Sync when trying to recover. [Research](../../research/2026-11-29-cloud-sync/README.md)

## 21. Foreground sync timing (2026-11-29)

- **Options:** fixed minute polling, a five-minute idle cap with a short save debounce, or uniformly slow syncing.
- **Decision:** 60 seconds, 2 minutes, then 5 minutes while quiet. Reset on meaningful changes and check on foreground, online and manual retry. Debounce saves by 5 seconds with a 30-second maximum wait during continuous edits. On hide, attempt a flush of committed dirty work and hand off leadership.
- **Dissent and reversal:** The challenger would keep a 3-second debounce and ten minutes of active polling. The 5-second debounce preserves near-term backup and the maximum wait helps sustained editing. Revisit from fake-based request measurements or user reports of teammate latency. [Research](../../research/2026-11-29-cloud-sync/README.md)

## 22. GitHub App and destination boundaries (2026-11-29)

- **Decision:** use one GitHub App with repository selection, Contents write for publication, and Pull requests write for protected exports. Keep account grants separate from the active sync destination. Exports use the chosen subtree and explicit confirmation, and protected exports use an optional PR rather than touching the protected ref.
- **Team library:** use the default branch of a private dedicated repo. Confirm the target and that existing local characters may upload before enabling writes. Users who need simultaneous personal and team libraries can use separate browser profiles in this version. Treat read-only membership as an explicit local import or a pull-only connection. Keep history per destination. Prefer rollover into a new repo when compaction is necessary so an old clone retains its history.
- **Reversal:** Reassess a library switcher after real team use, and reassess API choice if fake and real measurements show that object uploads make ordinary exports impractical. [Research](../../research/2026-11-29-cloud-sync/README.md)

## 23. Worker purpose and revocation (2026-11-29)

- **Decision:** the Worker accepts exchange and refresh routes only. Use provider-managed connected-app settings to revoke access. The GitHub grant rotates under a cross-tab lock, and the Worker handles no library bytes.
- **Reversal:** Any change to the permitted Worker scope requires a new owner decision. An installed build with the older Disconnect everywhere button must update before the old Worker route is removed. [D34](../../../PLAN.md)

## 24. OneDrive and other storage (2026-11-29)

- **Decision:** defer OneDrive and the other optional providers. Prioritize reliable existing provider recovery and GitHub's distinct collaboration workflow.
- **Reversal:** Reopen OneDrive for personal accounts when there is demand and the fake-backed flow can be validated by the owner. Reopen work-account support when Microsoft documents and verifies least-privilege AppFolder access. [Research](../../research/2026-11-29-cloud-sync/README.md)

## 25. Retention and damaged backups (2026-11-29)

- **Options:** prune old revisions automatically, rewrite Git history explicitly, or preserve history and offer a fresh destination when needed.
- **Decision:** keep history. A missing or corrupt record stops publication of that character's new head and leaves valid characters free to sync. Delete cloud copy removes only recognized sync files. GitHub team libraries use a new private repository to start a smaller history.
- **Growth estimate:** at 20 changed items a day and 15 KB of metadata per item, a year adds approximately 110 MB of item data before artwork packs and Git overhead. New unique artwork dominates: 1 MB a day adds about 365 MB a year. These are planning scenarios rather than a measured user average.
- **Reversal:** revisit retention once measured reuse and growth show ordinary libraries approaching provider quotas or GitHub repository limits. Protect the current head and outstanding changes from every active device before any pruning. [Known issues](../../known-issues.md)

## 26. Export content and GitHub sign-in (2026-11-29)

- **Options:** send the full editable ZIP contents, publish the game files as a subtree, or send a single opaque archive.
- **Decision:** publish the game files and leave the editable character in Download ZIP. The demo export was still sending individual source images after 44 successful paced blob uploads. Keeping the editable copy local also avoids publishing excluded source material. The export review names the selected repository and folder, rechecks visibility before writing, and shows per-file progress.
- **Sign-in:** set up the GitHub grant in Cloud Sync Settings, then return to Export. Leave the grant available after disconnecting the library and offer Sign out of GitHub separately. This avoids persisting a prepared export across OAuth navigation and lets a personal backup coexist with GitHub exports.
- **Reversal:** revisit an opt-in editable export only if teams need to share source outside team sync and can review its contents before publishing. Revisit the sign-in handoff if the extra Settings visit prevents people from completing their first export. [GitHub research](../../research/2026-11-29-cloud-sync/README.md)

## 27. Keep detail translations off startup (2026-11-29)

- **Decision:** keep one English catalog for the translation tooling. Vite puts Cloud Sync and GitHub detail copy in the Settings and Export load path. The title and attention label remain available as soon as the app starts.
- **Reversal:** use a broader translation-loading policy if another feature needs the same split. The paired build at main merge-base `1366347dc` allows 2 KB over the main bootstrap measured with the same gzip tool. [Architecture](../../architecture/cloud-sync.md)

## 28. Re-audit of provider recovery and publication (2026-11-29)

- **Data safety:** Keep a checkpoint in the sync database before a merge overwrites the working copy. An interruption after the library transaction can otherwise lose the losing side of the merge. When a later local edit makes the checkpoint ambiguous, retain the proposed merge and reconcile the new work, which may produce an additional conflict. Republish cached dependencies when the provider rolls back the current device's published heads. An older revision with missing artwork can connect history while a complete successor publishes.
- **Resolution:** Build Keep both and item deletion from the current record inside the sync lock, and keep the library's conditional write. Present a deletion as the other choice regardless of revision ordering.
- **Provider recovery:** Reuse pre-generated Drive IDs within folder and multipart retry attempts, and clear stale folder mappings when a parent disappears. Confirm an ambiguous Dropbox session finish by content hash. Dropbox deletes a resolved file ID with its revision so a folder at the same path is never removed by the file delete. Browser request deadlines bound stalled network work. The Worker returns a readable, uncached error on upstream failure and never replays an uncertain grant request.
- **GitHub:** Store the current expiring access token with its rotating refresh token in the local IndexedDB grant. Other tabs reuse a newer token after a 401. A permission or protection change does not extend export approval to a new folder snapshot. Private team writes recheck eligibility before publication. Internal repositories have an enterprise-wide disclosure for exports.
- **Browser lifecycle:** An already-open tab observes the credential-free connection hint so it can join sync. Defer a remote deletion while a local view holds the character lock or an unload snapshot awaits recovery. This keeps edits available across tab switches and may delay a remote delete until all views close. Read-only team members keep local editing but leave conflict resolution and version restoration to team writers. The build checks that a configured Worker origin appears in the CSP.
- **Exact-head publish:** Use GraphQL `updateRefs` with the expected prior commit and `force: false`. Keep REST for building objects and separate PR branches. A preflight read plus a fast-forward REST update can undo a concurrent rewind, and a single GraphQL file mutation would change the upload and payload limits. Live verification of GraphQL CORS, App permissions, and ruleset responses remains on the owner checklist. [GitHub ref mutation](https://docs.github.com/en/graphql/reference/git#updaterefs)
- **Provider scope:** OneDrive stays deferred. Microsoft documents personal delegated AppFolder access as preview and gives conflicting work-account guidance. Keep the work-account scope narrow when revisiting. [Microsoft permissions](https://learn.microsoft.com/en-us/graph/permissions-reference#filesreadwriteappfolder) · [OneDrive developer scope guidance](https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/permissions_reference)

## 29. Preserve local edits and make recovery discoverable (2026-11-29)

- Version restore stages the displaced revision and its verified artwork until publication. The picker identifies the current version from the actual local document. A backup repair reads item objects before trusting them. Recovering a character from Trash keeps device-local receipts and paid drafts. Outfit saves apply only changed hide rules so another tab's update survives.
- An empty Characters library links to Cloud Sync where sign-in is configured. The first-character tip remains a separate setup nudge. A GitHub writer can rebuild after confirming the repository. A reader can retry or disconnect.
- Use one short lock for personal sign-in attempt registration. A callback takes the engine state lock only when it is ready to commit credentials. Team connection invalidates outstanding callbacks for both the team grant and the personal library slot. Obsolete callbacks surface a sign-in error.
- Drive reuses a generated file ID across one replacement upload session and verifies ambiguous completion against file metadata and SHA-256. Two simultaneous first connections may publish to separate roots while listings are incomplete. When the older root becomes visible, the adapter on the newer root pauses writes. Preserve both folders for recovery.
- Dropbox honors long Retry-After responses without sleeping under the sync lock and verifies ambiguous small overwrites by content hash. Throttling surfaces as a retryable error. GitHub retains per-batch upload confirmations by repository ID and evicts them when tree creation rejects stale references.
- The implementation remains limited to Drive, Dropbox, and GitHub for this PR. OneDrive has a separate roadmap track. Box, pCloud, WebDAV, and object storage remain on the [Later card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322479559).
