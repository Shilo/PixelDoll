# Cloud Sync research, 2026-11-29

## Placement and language

Retroactive discovery belongs on Characters, where the library appears and
where losing browser data would be understood. A contextual tip can explain the
risk and open Settings. A first-run tour asks before there is a character to
protect, and a modal interrupts routine editing. Apple's TipKit uses eligibility
rules and contextual placement. PixelDoll already follows this pattern.
[Apple TipKit](https://developer.apple.com/documentation/tipkit) ·
[PixelDoll onboarding](../../design/onboarding.md)

Steam checks the user's cloud around session boundaries and exposes conflict
and upload failures. Obsidian combines a quiet status indicator with version
history and explicit conflict recovery. PixelDoll needs an honest last
completed sync, visible failures, and recovery where library settings live.
[Steam Cloud](https://partner.steamgames.com/doc/features/cloud) ·
[Steam Cloud conflicts](https://help.steampowered.com/en/faqs/view/68D2-35AB-09A9-7678) ·
[Obsidian Sync status](https://obsidian.md/help/sync/messages) ·
[Obsidian version history](https://obsidian.md/help/sync/version-history)

WebKit describes seven days of Safari use without interaction before its
script-writable storage cap can apply and exempts the installed home-screen
app's first-party origin from this cap. Browsers can also evict best-effort
storage under pressure. Storage persistence helps with automatic eviction,
while deleting site data can still remove the local library. The tip uses the
cross-browser clear-site-data risk and gives no countdown.
[WebKit tracking prevention](https://webkit.org/tracking-prevention/) ·
[WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) ·
[Storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

A visible client can poll less often when quiet. The transition to hidden is
often the last observable event on mobile. Give already committed local work
one best-effort sync on hide and leave it available for the next foreground
sync if the browser suspends the page.
[Chrome Page Lifecycle API](https://developer.chrome.com/docs/web-platform/page-lifecycle-api)

## GitHub

A GitHub App installation selects repositories and gives user access tokens the
intersection of the app's and user's permissions. A GitHub OAuth App's
repository scope is broader. The GitHub App uses S256 PKCE, expiring user tokens,
and a rotating refresh token. The D34 Worker exchanges and refreshes it. The
real selected-repository intersection remains on the owner checklist.
[GitHub App selection](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app) ·
[Acting on behalf of a user](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user) ·
[Token rotation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)

GitHub's REST Git Data API supplies trees, blobs and commits. Direct publication
uses GraphQL `updateRefs` with `beforeOid` and `force: false` to require the same
branch head used to build the commit. REST's fast-forward requirement can accept
a commit after a concurrent rewind to an ancestor. GraphQL's
`createCommitOnBranch` also checks the expected head, but would require sending
all changed file data together as base64. Re-read the ref and check the target
subtree or touched paths after a reported ref rejection. Walk nested trees
individually to avoid incomplete recursive results. GitHub documents REST CORS and
conditional reads, general content-creation limits of 80/minute and 500/hour,
and a 100 MiB file cap. Exact request-body limits and endpoint exemptions are
undocumented. Git history retains previous blobs, so a dedicated private repo
keeps routine project clones small. Four MiB of new artwork per day would
add about 1.4 GiB per year before metadata. Measure before offering destructive
retention. A new private repo can roll over a live library without overwriting
the old one.
[GraphQL ref updates](https://docs.github.com/en/graphql/reference/git#updaterefs) ·
[GraphQL authentication](https://docs.github.com/en/graphql/guides/forming-calls-with-graphql) ·
[Git refs](https://docs.github.com/en/rest/git/refs) ·
[Git trees](https://docs.github.com/en/rest/git/trees) ·
[REST CORS](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests) ·
[Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) ·
[Large files](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github)

## Other providers

| Provider             | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OneDrive             | Defer. A Web platform redirect and confidential token exchange can use the usual 90-day refresh window. Microsoft documents a 24-hour limit for a SPA redirect. Least-privilege scope documentation conflicts for work accounts, which also face tenant consent restrictions. Use personal accounts, simple uploads, and pre-authenticated download URLs when revisited. [Refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) · [App folder](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder) · [Scope notes](https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/permissions_reference) · [Download API](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content) · [Upload sessions](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession) · [Publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) |
| Box                  | Defer. Box requires OAuth app setup and uses single-use refresh tokens. A scoped, user-visible library folder needs more product validation. [Box security](https://developer.box.com/guides/security)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| iCloud               | Reject for this approach. CloudKit JS is a database API and container setup requires active Apple Developer Program membership. [CloudKit JS](https://developer.apple.com/documentation/cloudkitjs) · [CloudKit setup](https://developer.apple.com/documentation/cloudkit/enabling-cloudkit-in-your-app)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| pCloud               | Defer. The API requires region-aware routing and its OAuth documentation gives no app-folder scope suitable for this feature. [pCloud API](https://docs.pcloud.com/) · [OAuth](https://docs.pcloud.com/methods/oauth_2.0/)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Nextcloud and WebDAV | Defer. Each instance needs a browser-compatible origin and an app password or instance-specific sign-in. [Nextcloud WebDAV](https://docs.nextcloud.com/server/stable/developer_manual/client_apis/WebDAV/basic.html)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| S3-compatible        | Defer. Each bucket needs CORS and scoped credential setup, with extra browser complexity for signing and rotating credentials. [S3 browser configuration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3config-storagebrowser.html)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Drive's `drive.file` is scoped to specific app files and explicit Picker
grants. Its documentation gives no guarantee that another user's future
additions become available just because a folder was picked. Dropbox app
folders lack shared folder access. Neither works for a team library under
the current personal provider scopes.
[Drive authorization scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) ·
[Dropbox File Access Guide](https://developers.dropbox.com/dbx-file-access-guide)
