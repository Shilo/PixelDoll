# Cloud Sync: owner checklist

These steps require a person with the provider accounts. Use the review and current test results in [status.md](status.md) when deciding whether to start the release. Attach no billing account or payment card. Keep every secret and test token out of chat, Git, screenshots and logs.

Set these fields in `app/src/lib/sync/config.ts` after provider setup.

| Field | Public value |
| --- | --- |
| `googleClientId` | Google Web client ID from step 8 |
| `dropboxAppKey` | Dropbox App key from step 13 |
| `githubClientId` | GitHub App client ID from GitHub App step 1 |
| `githubAppSlug` | `pixeldoll-cloud-sync-by-shilo` |
| `tokenEndpoint` | Worker URL from step 9, with no trailing slash |

Add the Worker URL's origin to `connect-src` in `app/index.html`. The Worker is the only place for Google and GitHub client secrets.

## Release A

**0. Merge the release A pull request** into main (the team's PR for `feat/cloud-save`). It ships:

- Cloud Sync, visible to everyone (Connect says sign-in is not set up yet until the values below are in)
- the privacy policy at https://pixeldoll.app/privacy.html, linked from the home page

Google's brand review needs both live, and the phone tests need the code on pixeldoll.app.

## Google (console.cloud.google.com, signed in with the account that will own the app)

**1. Create the project.**

- Project name: `PixelDoll`
- Attach no billing account.

**2. Enable the API.** APIs & Services › Library › **Google Drive API** › Enable.

**3. Branding** (Google Auth Platform › Branding):

| Field                           | Value                                                                     |
| ------------------------------- | ------------------------------------------------------------------------- |
| App name                        | `PixelDoll`                                                               |
| User support email              | your email                                                                |
| App logo                        | [google-logo-120.png](google-logo-120.png) (120 × 120, from the app icon) |
| Application home page           | `https://pixeldoll.app/`                                                  |
| Application privacy policy link | `https://pixeldoll.app/privacy.html`                                      |
| Authorized domains              | `pixeldoll.app`                                                           |
| Developer contact email         | your email                                                                |

**4. Verify the domain.** DNS now returns a Google site verification TXT record for `pixeldoll.app`. Check ownership in Search Console before adding or replacing any record. If the project owner is unverified, follow the steps below.

1. Open [Google Search Console](https://search.google.com/search-console) with the same Google account, add a **Domain** property `pixeldoll.app`.
2. Copy the `google-site-verification=…` TXT value it shows.
3. Porkbun › pixeldoll.app › DNS: add a record. Type `TXT`, Host empty (the root), Answer the copied value, TTL 600.
4. Back in Search Console, Verify (DNS can take a few minutes).

**5. Data Access** (Google Auth Platform › Data Access › Add or remove scopes): tick only

- `.../auth/drive.file` (See, edit, create and delete only the specific Google Drive files you use with this app)
- `openid` and `.../auth/userinfo.email` (shown as non-sensitive; the app displays the account email)

**6. Clients** (Google Auth Platform › Clients › Create client):

| Field                         | Value                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Application type              | Web application                                                                 |
| Name                          | `PixelDoll web`                                                                 |
| Authorized JavaScript origins | `https://pixeldoll.app` and `http://localhost:5199`                             |
| Authorized redirect URIs      | `https://pixeldoll.app/` and `http://localhost:5199/` (with the trailing slash) |

Keep the client secret window open for step 9; do not save it anywhere else.

**7. Audience** (Google Auth Platform › Audience):

1. User type: External.
2. **Publish app** (to Production). Testing mode signs everyone out after 7 days.
3. Branding › **Submit for verification** (about 2 to 3 business days; Google emails you).

**8. Hand over** the **Client ID** (public, ends in `.apps.googleusercontent.com`).

## Cloudflare (dash.cloudflare.com)

**9. Deploy the token endpoint.**

1. Create a free account (no card).
2. In `services/sync-token/wrangler.toml`, set `GOOGLE_CLIENT_ID` to the Client ID from step 8.
3. From `services/sync-token/` in a terminal:
   ```powershell
   npx wrangler@4 login
   ```
   ```powershell
   npx wrangler@4 deploy
   ```
   ```powershell
   npx wrangler@4 secret put GOOGLE_CLIENT_SECRET
   ```
   Paste the Google client secret (step 6) only at that prompt.
4. Hand over the `https://pixeldoll-sync-token.<your-subdomain>.workers.dev` URL printed by Wrangler. Confirm the rate-limit binding is active before enabling sign-in. The browser origin check and the binding serve different purposes. [Cloudflare rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Dropbox (www.dropbox.com/developers/apps)

**11. Create the app.** Create app › **Scoped access** › **App folder** › name `PixelDoll`.

**12. Configure it.**

- Settings › OAuth 2 › Redirect URIs: add `https://pixeldoll.app/` and `http://localhost:5199/`.
- Settings › OAuth 2 › **Allow public clients (Implicit Grant & PKCE)**: Allow.
- Permissions: tick `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write`, then Submit.
- In the Dropbox App Console, choose **Enable additional users** before testing with the spare account. [Dropbox production approval](https://www.dropbox.com/developers/reference/developer-guide#production-approval)

**13. Hand over** the **App key** (public).

**14. Dropbox development access and production approval.** Users can connect from Cloud Sync while Dropbox reviews
PixelDoll. Dropbox can stop accepting new connections until review is complete. If the provider returns a sign-in error,
PixelDoll shows a retry message in Cloud Sync settings. Use the Developer Console to track linked accounts and review status.

You can submit the application before the app reaches 50 linked users. Dropbox normally starts review at 50 and gives the app two weeks from that threshold to obtain approval before freezing new connections. Request early review if the rollout calls for it. [Dropbox production approval](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide#production-approval)

## GitHub App

Use [Developer settings → GitHub Apps → New GitHub App](https://github.com/settings/apps/new). Register it under the account that maintains PixelDoll.

| Field                                          | Value                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| GitHub App name                                | `PixelDoll Cloud Sync by Shilo`                                               |
| App slug in PixelDoll                          | `pixeldoll-cloud-sync-by-shilo`                                               |
| Homepage URL                                   | `https://pixeldoll.app/`                                                      |
| Callback URLs                                  | `https://pixeldoll.app/` and `http://localhost:5199/`                         |
| Expire user authorization tokens               | Enabled                                                                       |
| Request user authorization during installation | Off. PixelDoll opens sign-in separately.                                      |
| Device flow and webhook                        | Off                                                                           |
| Where can this GitHub App be installed?        | Any account                                                                   |
| Repository permissions                         | Contents: Read and write. Metadata: Read-only. Pull requests: Read and write. |
| Account and organization permissions           | None                                                                          |

1. Copy the public client ID into `githubClientId` in `app/src/lib/sync/config.ts` and `GITHUB_CLIENT_ID` in `services/sync-token/wrangler.toml`. Confirm the displayed slug matches `githubAppSlug` in the app config.
2. Generate one client secret in the GitHub App settings. From `services/sync-token/`, run `npx wrangler@4 secret put GITHUB_CLIENT_SECRET` and paste the secret only at the prompt. Run `npx wrangler@4 deploy` with both public client IDs configured. Set `tokenEndpoint` to the deployed Worker URL and add its origin to Pages `connect-src`. The production build checks that the origin is present. [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
3. Install [the PixelDoll GitHub App](https://github.com/apps/pixeldoll-cloud-sync-by-shilo/installations/new) with **Only select repositories**. Create a private initialized library test repository `pixeldoll-cloud-sync-test` (add a README) and a separate private export test repository `pixeldoll-export-test`. Select both. Keep a third test repository unselected.
4. For team writes, use direct fast-forward updates on the library repo's default branch. Add a second test account as collaborator. Test a read-only collaborator in an organization-owned test repo if available.
5. For protected exports, use a branch requiring pull requests in a test repo where branch protection is available. Cloud Sync must never publish to the protected branch directly.
6. Release the app update with **Manage connected apps** before updating a Worker previously serving the old Disconnect everywhere action. That older button depended on `/revoke`.

## Tests and release

### Pilot results and release gates

- [x] Register the Google Drive, Dropbox, and GitHub test apps, deploy the token Worker, and sign in with test accounts from the localhost pilot.
- [x] Google Drive: upload and restore characters in a second browser. Dropbox: upload a disposable character and restore it in a second browser.
- [x] GitHub: create a private team library in a custom folder, sync and restore a character across browsers, and sign back in after revoking the grant.
- [x] GitHub: join a private organization library as a Read collaborator and rename the imported copy locally. The branch stayed at `1f12df4`.
- [x] GitHub: publish exports to a private repo, including a direct export to `release/sprites` that left `main` unchanged.
- [x] GitHub: publish a public export, verify the visibility warning and confirm the neighboring README survived. Open a PR targeting protected `release/sprites` and verify the target head stayed unchanged. [Pilot PR](https://github.com/Shilocity/pixeldoll-cloud-sync-test2/pull/1)
- [x] Restore an earlier version in the live disposable GitHub writer profile. Renamed the test character, restored it, and verified its original name and saved status.
- [x] Reconnect a demo-only browser profile to the Dropbox pilot, verify that its saved character downloads, then rename and restore the character from cloud history. The restored character opened in Wardrobe at phone width.
- [x] Verify a missing GitHub library live with the GitHub App writer and read-only collaborator in separate browser profiles. Shilo's writer paused when the marker and then the whole folder were removed, preserved its character, and republished only after explicit rebuild. EverCrazey retained its local and downloaded characters when the folder disappeared and issued no write requests. Removed the disposable folder and verified the neighboring Git tree entries were unchanged. The browser fixture also covers the Settings controls for both roles.
- [x] Verify GitHub App repository isolation and conditional branch reads in the live pilot. The selected private pilot was visible, the unselected private desktop staging repository was absent, and an unchanged conditional branch read returned 304.
- [x] Verify live nested GitHub export and stale review rejection on a disposable branch. The sibling survived, the stale file was removed, inline UTF-8 with BOM and CRLF compared unchanged, and a stale review left the competing commit in place. [Pilot branch](https://github.com/Shilocity/pixeldoll-readonly-pilot/tree/pilot/export-tree-5d37536c)
- [x] Verify the live export review guard recognizes a custom team library with a deleted marker, including exports aimed above or below it. The disposable branch did not advance during those checks.
- [x] Verify live GitHub token refresh across two tabs. Both tabs used the refreshed grant and could read the pilot branch afterward.
- [x] Verify the GitHub adapter follows live branch pagination in the private pilot repository. The test requested one branch per page and matched the unpaginated result.
- [x] Verify the export size boundary on a disposable private branch. GitHub rejected a file just under the former 50 MiB limit. A 32 MiB export succeeded and the stored file's size and digest matched. The default branch stayed unchanged. [Pilot branch](https://github.com/Shilocity/pixeldoll-readonly-pilot/tree/pilot/near-export-cap-6194fecf)
- [x] Verify live pagination across repositories selected by the GitHub App. With Shilo signed in, one repository per page produced three responses and the same three repository IDs as the default listing.
- [x] Verify live GitHub sign-out across two tabs sharing the disposable browser profile. After signing out in Cloud Sync settings, the other tab lost the shared sign-in and its existing token source refused a repository request before contacting GitHub. Dropbox stayed connected.
- [x] Preserve game-facing Export IDs across sync, surface duplicates for explicit resolution, and protect GitHub export destinations and user files. Shipped with providers disabled in [PR #22](https://github.com/Shilo/PixelDoll/pull/22). [Design follow-up](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=328940181)
- [x] Confirm the PixelDoll Google Cloud project is on Standard Tier in the Google Workspace dashboard and inspect the Drive API quota page.
- [x] Verify live Drive upload and resume in the localhost Edge pilot. After a 256 KiB partial upload of a 6 MiB file, the browser read the session `Location` and the probe's `308` and `Range`, resumed at the returned offset, and downloaded a matching SHA-256 digest. Removed the synthetic file afterward.
- [x] Verify live simultaneous first connections in an isolated Drive namespace from the localhost Edge pilot. Two independent sync engines started in parallel and created two real roots. Both initial syncs succeeded, both reloaded engines converged, and a fresh engine restored both characters and all eight artwork blobs. Moved only the two synthetic roots to Drive Trash afterward.
- [x] Verify live Google Drive sync in regular Edge and Firefox with separate signed-in profiles. Import a synthetic character through the Edge UI and observe it in the phone-width Firefox UI. Rename the same character differently in both browsers while Edge's Drive requests are blocked. The Edge edit survived reload, both versions appeared in the conflict review, and choosing the Edge version converged in Firefox. Moving only the synthetic character to Trash on Edge also removed it from the Firefox library. The conflict took more than 45 seconds to appear after reconnecting in this run, and Trash propagation took 56 seconds.
- [x] Merge main at `ac76cb6d8` and run the local checks. Both previously failing Dropbox cross-tab tests passed in the 60-test Cloud Sync, Export Picker, and Project Folder run.
- [x] Recheck the branch after merging main at `6734905ce`. Type, localization, formatting, 4,688 unit tests, and all 51 Cloud Sync and Export Picker browser tests passed. Browser fixtures cover clean-context version restore, missing-library writer and reader behavior, resumed format selection, and layered GitHub exports.
- [x] Verify existing-library onboarding with independent browser storage and simulated providers. Drive and a phone-sized Dropbox browser kept both libraries' characters and synced them back. A GitHub read-only browser kept its own character without publishing. The concurrency regression also verifies that independent outfit edits survive on both devices.
- [x] Verify phone-width Dropbox authorization and offline reconnection with a simulated provider. An independently edited character with the same record ID is offered as a conflict, and Keep both restores both versions on both browsers.
- [x] Stress all three adapters against simulated services. Both devices read the same empty destination before publishing, then a fresh device recovered both libraries. A separate three-device test preserved simultaneous edits, new characters, and an offline save after restarting the provider adapter. Revocation at publication preserved work until reconnect.
- [x] Verify a live Dropbox save from a second phone-width tab appears in the already-open Studio tab, with both tabs sharing one browser profile. Restored the pilot character's original name afterward.
- [x] Recover split Google Drive folders in the provider simulator. Fresh and reloaded devices recover characters, artwork and prior versions across roots. Divergent copies of one device's heads are both read, and a published deletion stays deleted.
- [x] Confirm Release A is on main with providers disabled and that the live home page links to the privacy policy.
- [x] Release Google Drive and GitHub on the public site in PixelDoll 2.1.12. Dropbox remained disabled in that release. [Build and Pages deployment](https://github.com/Shilo/PixelDoll/actions/runs/47596598497)
- [x] Verify the deployed site shows Google Drive and GitHub sign-in. Browser requests to all four token routes reached the service and returned uncached errors for intentionally missing grants.
- [x] Verify the Safari sign-in recovery on the public site. A callback with no matching sign-in offered a retry and the existing GitHub team library stayed connected. [Deployment](https://github.com/Shilo/PixelDoll/actions/runs/47602938422)
- [x] Deploy the opt-in Dropbox pilot. The ordinary site offers Google Drive and GitHub. The invitation adds Dropbox, and the opt-in survives navigating back to the ordinary URL. CI passed all 16 browser shards. [Deployment](https://github.com/Shilo/PixelDoll/actions/runs/47603743113)
- [x] Show Dropbox without the pilot invitation while Dropbox development access is available. A fresh browser on the deployed site could start sign-in. A simulated Dropbox refusal returned to Cloud Sync with an inline retry message. [Deployment](https://github.com/Shilo/PixelDoll/actions/runs/47613816132)
- [x] Verify real Dropbox sign-in and sync on the deployed pilot with the spare test account. The pilot restored the test character with six items, uploaded a reversible rename, and retained the character and items after reopening.
- [x] Verify live Dropbox restore and sync in two separate T3 browser profiles signed in to the same spare test account. The clean Default profile restored the pilot character with six items. Its reversible rename reached Incognito, and restoring the original name in Incognito reached Default after reload. Both profiles retained all six items.
- [x] Verify deployed Google Drive sign-in and cold restore in a clean Edge profile. All five saved characters appeared alongside the demo. The existing profile refreshed its grant after updating. A reversible rename and its reversal synced from the clean profile to the existing profile. Both profiles held the same library and showed ten items on the pilot character.
- [x] Verify deployed GitHub sign-in as the pilot writer, join the private pilot team library, and recover the saved character with six items. A PNG + JSON export added 60 generated files and one ownership record on a disposable branch. The exported manifest reported `pixeldoll-sheets/4`, and the pilot default branch stayed unchanged. [Export commit](https://github.com/Shilo/pixeldoll-cloud-sync-test/commit/149a06456be37fd0fbf308e091b1e2572c3e3667)
  - After each provider callback, verify the account, cloud status, and at least one expected character with its items in a clean test profile. Confirm the character is still present after reopening the profile. Check IndexedDB directly if Settings covers the character list.
- [x] Publish the Google OAuth app. The live Audience page shows External and In production. The Verification Center says scope verification is not required because the app requests no sensitive or restricted scopes.
- [x] Finish Google branding verification. Published the verified branding and confirmed the console says it is being shown to users.
- [x] Confirm Dropbox is a scoped App Folder app with additional users enabled and both redirect URIs registered. Saved the existing PixelDoll icons, publisher, description, website, and privacy policy in Dropbox Branding.
- [x] Submit the Dropbox production application and request early review. Included a view-only screenshot of the live integration with the test account address redacted. The App Console says Awaiting review pending app eligibility.
- [ ] Obtain Dropbox production approval. Dropbox normally reviews at 50 linked users. Track that threshold and the two-week approval window while users connect through development access. [Dropbox production approval](https://www.dropbox.com/developers/reference/developer-guide#production-approval)
- [x] Verify the deployed token Worker on all four routes, `/exchange`, `/refresh`, `/github/exchange` and `/github/refresh`. All 16 checks passed for production-origin preflight, untrusted-origin rejection, unsupported methods and uncached errors for missing grants. These checks used no account or OAuth code.
- [x] Build an isolated provider-enabled candidate with the public client IDs and Worker CSP origin. The local web build showed all three provider connection buttons and GitHub export. In a separate browser page with the native bridge injected before startup, all three connection buttons and GitHub export were unavailable. The separate installed app check below also passed.
- [x] Verify the real GitHub App callback and token exchange with `https://pixeldoll.app/` as both the app origin and registered redirect. An isolated Edge profile served the candidate build locally at that origin, signed in as the read-only collaborator, and listed the selected private pilot repository. The public-site checks above also passed.
- [x] Verify the real Google callback, Worker exchange and refresh, and Drive restore at `https://pixeldoll.app/` with the provider-enabled candidate served locally at that origin. The spare library appeared and the app showed that it had saved to the cloud. The original cold restore made 357 successful Drive reads and the 90-second UI assertion timed out. The public-site checks above also passed.
- [x] Verify the real Dropbox callback, direct PKCE token exchange and refresh, and character restore at `https://pixeldoll.app/` with the provider-enabled candidate served locally at that origin. The callback tab needed a reload because the browser initially served public build assets after the cross-origin redirect. The harness saw 19 successful file responses and the saved status, and a separate read-only check in a reopened browser confirmed that the Dropbox pilot character and its items were persisted in IndexedDB. The public-site checks above also passed.
- [x] Measure the Drive item lookup improvement with two clean in-memory devices reading the same real spare library. Both restored five characters and 1,727 artwork blobs without a Drive write. Prefetching the first page of item IDs reduced reads from 354 to 195, including eliminating all 155 item name lookups in that run. The measured time was 29 seconds with prefetching and 36 seconds without it.
- [x] Merge main through `bb48d27ae` into the local release candidate. Type, localization, formatting, 4,739 unit tests, and all 56 Cloud Sync and Export Picker browser tests passed on Node 24.22.1.
- [x] Verify the provider-enabled candidate in an isolated Windows desktop shell using the real WebView2 runtime and Tauri bridge. Regular export opened. All three provider connection buttons and Commit to GitHub were absent. The installed user's application and library stayed untouched.
- [x] Run the full browser suite against the provider-enabled candidate with the dependency revision that deployment CI resolves. All 546 Chromium cases passed across the full run and focused reruns, as did 13 Firefox and mixed-browser Cloud Sync cases. [Test results](status.md#production-candidate-verification-on-2026-12-05)
- [x] Verify the installed Windows PixelDoll 0.1.0 app in an isolated WebView2 profile. Its bundled app opened local Export and hid cloud provider sign-in and GitHub publishing. The installed app stayed on its bundled origin.
- [x] Rerun the current Chromium, Firefox and mixed-browser Cloud Sync matrix after rollout. All 27 cases passed with provider fixtures.
- [x] Repeat the live Drive resumable upload from the deployed origin with the spare test profile. Edge read the upload session `Location` and the 308 probe `Range`, resumed a 6 MiB file, and verified the downloaded SHA-256 digest. The synthetic file was moved to Trash.
- Safari and installed iOS are support targets. Physical-device verification remains open because no Mac or iOS device is available. [Later card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=330218841)
- [x] Obtain owner sign-off and roll out Google Drive and GitHub. Show Dropbox using development access while production approval is pending.

#### Remaining production qualification

- [x] Verify the deployed Google Drive recovery UI in Edge. Recovered a deleted item and whole character in the spare Drive account. Both profiles decoded identical pixels from all 62 verified item artwork blobs.
- [x] Clear PixelDoll site data in a disposable Edge profile. Sign in and restore all five live Drive pilot characters. Recover an earlier version of the deleted test character and verify its ten equipment items and artwork on the other profile.
- [ ] Repeat Dropbox sign-in, sync, and recovery with a fresh account after production approval. The App Console still showed “Awaiting review pending app eligibility” on December 6, 2026.
- [x] Test Dropbox sign-in return and bidirectional sync between the installed web app on the Android 36 emulator and Edge on desktop.
- [x] Verify Google Drive sign-in, clean restore, and a deleted-character recovery between the installed Android emulator app and desktop Edge. Publication resumed after reloading Android.
- [x] Verify GitHub sign-in on the installed Android emulator app. The two-factor retry returned to PixelDoll, and the export picker listed the private pilot repository and loaded its main branch. Physical Android hardware has not been tested.
- [ ] Qualify Safari and installed iOS when Apple hardware is available. This check is deferred. Windows and Linux WebKit are tracked separately.

#### Multi-device release test matrix

For each run, record the commit, provider, browser engine and whether the devices had separate storage. Use disposable
accounts and libraries for live tests. Verify the actual library contents and artwork on a fresh device after writers
settle. A successful sync status alone does not prove recovery.

| Scenario | Required result | Automated coverage and remaining live checks |
| --- | --- | --- |
| First sign-in and existing libraries | The demo stays separate. Both devices keep their own characters and recover the other's characters and artwork. | Provider contract and browser suites cover fresh and existing libraries. Live pilots cover independent Drive, Dropbox and private GitHub profiles. The post-deploy smoke tests are recorded above. |
| Simultaneous work | Independent edits merge. Conflicting versions stay available. Deletions cannot erase a concurrent edit or resurrect a deleted character. | Engine convergence, provider contracts, live Drive conflicts in Edge and Firefox, and browser fixtures for two-tab handoff and phone generation while a desktop edit syncs. |
| Interrupted sync | Offline edits and artwork survive reload. Reconnect resumes publication without duplicate characters. A rejected write leaves the prior cloud version usable. | Engine, provider and browser fixtures, plus successful real 6 MiB Drive upload and resume checks on localhost and the public origin. The deployed browser read Location and Range, resumed at the reported offset, and downloaded a matching SHA-256 digest. |
| Recovery | A fresh device restores current and prior versions. Lost cloud folders require confirmation before rebuilding. A read-only member keeps local edits and cannot publish. | Engine and browser fixtures, a real Dropbox version restore, and a real private GitHub missing-library test with a writer and reader. |
| Browser and device behavior | Tabs coordinate without stale writes. Phone sign-in returns to a usable app and a subsequent save reaches the desktop. | Run `npm run e2e -- --config=playwright.cloud-sync.config.ts` for Chromium, Firefox and WebKit. Use T3 for visual checks at desktop and phone widths and a physical phone for installed-web-app callbacks. |
| Drive delayed search | Fresh and reloaded devices recover both libraries, artwork and history when duplicate root or child folders become visible. | Deterministic Drive fake and a live race in an isolated Drive namespace. Two real roots converged and a fresh device restored both characters. |
| Release controls | Public sign-in works at the production origin. Private GitHub repository access remains restricted. The desktop shell signs in through the system browser and takes the result back through `pixeldoll://oauth`, and a shell without that feature hides provider sign-in. | The local candidate passed real production-origin OAuth callbacks, GitHub isolation, and Windows WebView2 gating. Google Drive and GitHub passed live verification. The live Dropbox pilot passed in two profiles. Dropbox production approval remains open. |

On Windows, Playwright WebKit fails the standalone IndexedDB artwork Blob probe in an ephemeral context. The same
probe passes in a persistent profile. The WebKit browser tests therefore give each simulated device its own temporary
persistent profile. The mocked Drive upload lets Playwright capture the same multipart bytes in memory when WebKit
would omit a Blob from the intercepted request. Recheck native artwork persistence, generation, uploads, and restore
on Safari and the installed iOS web app before counting those devices as covered.

The persistent Windows WebKit runs passed the private GitHub team-library and export flows and the two-tab no-lock
guard. The standalone artwork probe passed after reload in a persistent profile, including a 256 KiB Blob. The
Dropbox multi-device and generation flows still timed out, including a browser artwork read error. Drive initial
sign-in succeeded, but the character upload progress test still timed out. Chromium completed the same Drive round
trip.

The Safari sign-in recovery regression passes on Chromium and Windows WebKit at phone width. A callback arriving
without its pending sign-in shows retry guidance, sends no authorization-code request, and leaves an existing
connection able to sync. The normal phone sign-in and GitHub export also passed on Windows WebKit. The deployed
source exhibited artwork read errors in the Windows WebKit comparison. Physical Apple device verification is
tracked separately.

In the live T3 Dropbox pilot, unequipping an item on a phone-width tab persisted and appeared on desktop after reload.
The desktop wardrobe already open in the same profile kept its original preview until reload. The item was re-equipped
after the test.

Publishing checks for missing item objects and cached parent revisions before advancing a character's cloud version.
It reconstructs a missing artwork index from a verified archive. Provider regression tests delete those files and
verify a new device can restore the updated character and its history after the edit publishes. Idle sync still does
not audit every cloud file. Older history requires at least one surviving copy.

Cloud Sync pauses on browsers without Web Locks. A two-tab browser regression verifies both tabs keep local work
and neither publishes, even when both retry at once. Downloaded-copy import and disconnect stay available.

The engine now repairs its own unreadable heads file using the existing recovery path. A regression test corrupts that
file, runs the owner once, then verifies the character on a fresh device.

The simulated phone generation test holds the PixelLab response while a second profile publishes a rename. It checks
that the generated character reaches the desktop's existing session when it returns to the foreground, and that the
rename reaches the phone. The browser matrix includes a Chromium desktop with a Firefox phone-width context. The
provider and generation responses are fixtures, so this spends no credits.

**15. Test accounts.** Use a spare Google account and a spare Dropbox account, never your own. After the team has put the values from steps 8, 9 and 13 in the app, from `app/` with nothing running on port 5199:

```powershell
node scripts/sync-test-token.mjs google
```

```powershell
node scripts/sync-test-token.mjs dropbox
```

Each prints a sign-in URL: open it in a private window, sign in with the spare account, then paste the address the browser lands on (an error page at localhost:5199 is expected). The token goes into the repo-root `.env`, never on screen.

**16. Phones** (on https://pixeldoll.app, after the app build includes the public sign-in values):

1. Install PixelDoll to the Home Screen on an iPhone (Share › Add to Home Screen), and on Android if available.
2. In the installed app: Settings › Cloud Sync › Connect Google Drive, sign in with the spare account. Note whether you came back to the installed app or ended up in Safari.
3. Make a copy of the demo character on the desktop (connected to the same account). Bring the phone app to the foreground to check immediately, or wait for its next foreground sync.
4. Rename it on the phone; check the desktop.
5. Repeat 2 to 4 with Dropbox (disconnect Google first). Verify that the deployed browser can exchange and refresh a token using `https://api.dropboxapi.com/oauth2/token`.
6. Write what failed in `docs/handoff/cloud-save/phone-test.md`, or tell the team.

**17. Verify GitHub on desktop and phone.** Connect GitHub from Settings › Cloud Sync. Confirm the unselected private repository stays absent. Join the same library on two browsers, copy the demo into one, and rename it on the other. Try read-only access, revoke the grant under GitHub Settings → Applications → Authorized GitHub Apps, and reconnect. Export a sprite to a folder containing only test files. Confirm a neighboring file survives, the protected target offers a pull request, and its branch does not advance. Add a branch named `release/sprites` and verify direct export, then require pull requests there and verify an export PR names it as the base. Confirm cross-origin access to GitHub and the Worker. Check the `POST /graphql` preflight and that the app's user grant can update a branch with `updateRefs`. Confirm a concurrent branch move rejects the stale ref update, and that repository rules requiring a pull request offer that action. Check private-repository pagination, conditional branch reads, and an export near the supported size cap. Verify that two tabs continue after a refresh and both stop using a grant after signing out. Keep real sign-in activity confined to the test repositories.

**18. Owner release.** Review any fix rounds and the final release. Never test against a production library before the test repos pass.

## Before the final release

- [x] Verify simultaneous first sync in disposable Drive destinations, Windows desktop gating, and missing GitHub library behavior for writers and readers. See the pilot results above.
- [x] Confirm Google Drive Standard Tier and inspect the project quota dashboard. Keep the project on Standard Tier. Google lists Standard Tier as free and gives April 1, 2027 as the Scaled Tier billing start date. [Drive API quotas](https://developers.google.com/workspace/drive/api/guides/quotas)
- [x] Verify a resumable Drive upload over 5 MiB from the deployed origin in the disposable Drive account. Confirm the browser reads the session `Location` and resume `Range` headers and recovers the exact bytes. [Drive resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads#resume-upload)
