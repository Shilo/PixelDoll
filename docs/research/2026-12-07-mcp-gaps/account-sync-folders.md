# Gap A: account, credentials, Cloud Sync, folders and session control

Research at 0d500e5fe (worktree branch t3/mcp-account-automation, same commit as feat/desktop-mcp). Read-only. No servers, no paid calls, no PixelLab source.

## Verdict in one paragraph

The owner is mostly right. The real rule in the docs is narrower than "the user does it in Studio": **an agent cannot grant itself authority or handle the owner's secrets** (docs/architecture/mcp-autonomy.md:10, :184). That rule does not stop an agent from **asking** for a connection, as long as the user enters the secret or approves the grant inside PixelDoll. `request_budget` and `request_operation_control` already work that way. So does the in-app picker prompt (`requestFilePicker`, app/src/desktop/filePickerPrompt.ts:9, with `event.isTrusted` buttons in LocalImportDialog.svelte:50). Almost every item on the Studio-only account line can become an **agent-initiated, user-completed** tool that uses one of three existing patterns:

- the approval prompt (`askApproval` with `kind: 'control' | 'irreversible'`, app/src/studio/automation/paid/approval.ts:15, :62, :129)
- deferred interactions (`deferInteraction`, app/src/studio/automation/interactions.ts:57), which return an `activityId` after 2 seconds
- a trusted-click PixelDoll prompt for anything that needs a user gesture

Two things stay genuinely impossible:

- **Turning AI app access on.** The companion cannot reach Studio until access is on, so no tool exists yet to ask for it.
- **The agent ever seeing or typing the PixelLab token.**

Cloud Sync on Desktop is not blocked by a security rule. It is blocked by a **profile mismatch in the OAuth redirect**, and that is fixable without any server change.

---

## 1. Connecting PixelLab (the API token)

**Now.** `open_studio {screen:'pixellab'}` opens Settings > Account and returns "PixelDoll never takes a key or a permission from an AI app" (app/src/studio/automation/settingsTools.ts:450-464). Paid tools refuse with `needs_user` "Connect your PixelLab account in PixelDoll first" (paid/index.ts:185-186). `set_preferences` refuses credentials (settingsTools.ts:406).

**Claimed reason.** Security: agents must not supply the owner's provider credentials (mcp-autonomy.md:10). They must also not print or log tokens (AGENTS.md Rules; docs/shared-token-security.md:122 "Never put tokens in URLs, logs, or exports").

**Does it hold?** It holds only for the token **passing through the agent**. It does not hold for **the agent starting the connection**.

### Options

**(c) Token as a tool argument: reject.**

- The token would sit in the model context, the provider's transcript, client logs and, on Desktop, the broker's IPC request (desktop-mcp.md:9-10).
- That violates shared-token-security.md:122 and the AGENTS.md "never print, log" rule.
- It also violates the doc's own design rule: "Keep sensitive fields out of form elicitation" and "agent cannot ... supply the owner's provider credentials" (mcp-autonomy.md:10, :184).
- `pixeldoll_overview` and tool results are visible to the model, so nothing about MCP makes argument channels confidential.

**(b) MCP elicitation: form mode is forbidden for this.**

- The current spec (2025-11-25 and 2026-07-28) says servers MUST NOT use form-mode elicitation for sensitive information, explicitly passwords, API keys, access tokens and payment credentials. They must use **URL mode** instead. URL mode was introduced in 2025-11-25 for out-of-band interactions such as OAuth and payments, where the data never passes through the client.
- URL mode does not fit Desktop well. The token must land in the **desktop webview profile's** `localStorage['pixellabApiKey']` (desktop-mcp.md:14). A URL that the client opens goes to the **system browser profile**, which is a different storage (config.ts:4 comment). So URL mode could at most point at a page that says "switch to PixelDoll". It cannot deliver the key.
- The 2026-07-28 spec also reworked elicitation into multi-round-trip requests and removed the 2025-11-25 completion notification. That means extra protocol work in the Rust companion.
- I could not verify per-client support (Claude Code, Claude Desktop, OpenCode, Cursor, VS Code) from public docs in this pass. Treat it as unqualified.
- Verdict: possible later as a client-native nudge only. It is not the mechanism.

**(a) A PixelDoll-side secure field as a pending interaction: recommended.**

- PixelDoll already owns that field: ConnectSheet.svelte has a key input, a Remember checkbox (:441-447), replace mode (:40-44) and `use()`, which validates with free `GET /balance` before installing the key (:126-149, app.svelte.ts:100-117).
- The tool would mount or focus that sheet, bring the window forward (`desktop_show`, as filePickerPrompt.ts:34 already does) and wait under `deferInteraction`.
- The agent gets back only `{connected, tier, remembered}`, the same fields `get_account_status` already returns without the key (mcp-autonomy.md:123).
- The token never crosses MCP. This is functionally what URL-mode elicitation intends ("out-of-band"), with the right storage profile.

### Recommended tool: `connect_pixellab`

**Inputs**

- `reason` (string, shown to the user)
- `mode`: `connect | replace`, default `connect`

**Behavior**

- Refuse `connect` with `already_connected` when a valid key is installed.
- `replace` opens the sheet in replace mode (the existing `settingsNavigation.accountReplace` path).
- Run under `deferInteraction`, `timeout: 'interactive'` (toolCatalog.ts:76).
- The sheet shows the requesting AI app's cleaned name (`cleanClientName`, approval.ts:2), the reason, and a line such as "Claude will not see your key."

**Result**

- `{outcome: 'connected', tier, credits, remembered}`, or `needs_user` on cancel or timeout.
- Never the key. Never part of the key.

**Remember choice.** No agent parameter. Keep the checkbox the user's decision. Its default stays the current one (`replaceOnly && app.remembered`, ConnectSheet.svelte:48). Remembering writes to plaintext shared-origin storage, which is a consent decision under shared-token-security.md:91-93. YAGNI also argues against a hint flag.

**Replace.** Replacing is the documented accepted risk: waiting work can charge the new account (shared-token-security.md:136-141).

- The replace prompt must say so when Activity has unsent paid work.
- Better: the tool refuses `replace` with `busy` while this connection has queued paid work, and points to `get_activity` or `cancel_operation`.
- The credential-fingerprint spending policy already resets on a key change (desktop-mcp.md:38), so a replacement cannot inherit auto-approvals.

**Forget.** Add a separate `disconnect_pixellab` tool.

- Forgetting reduces authority, but it is consequential: it clears the saved key, broadcasts a Forget marker to other same-origin tabs (shared-token-security.md:107-110) and pauses queued work.
- Use `confirmIrreversible` (approval.ts:129) with a purpose such as "Sign out of PixelLab on this device (other PixelDoll tabs too)". Then call `forgetKey()` (app.svelte.ts:119).
- Result: `{connected:false}`.

### Transports

| Transport        | Fit                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| Desktop          | Ideal. Single webview profile, `desktop_show` brings it up.                                                        |
| In-app assistant | Same page. Trivial.                                                                                                |
| WebMCP           | Works, because the sheet is in the same tab. The user must be looking at that tab. Paid flows already assume this. |
| Workspace copy   | ConnectSheet already has a workspaceCopy branch (:136-148). Same tool.                                             |

**Stays impossible.** The agent supplying or reading the key, on any transport.

**Effort.** Small to medium, about 1 to 2 days.

- Tool handler plus catalog entry.
- A small change to ConnectSheet to accept an agent request banner and resolve a promise on success, cancel or close.
- Locale strings.
- Unit tests for the refusals, plus an e2e case under `auth` and studio `-g "Connect"`.

---

## 2. Cloud Sync: connect, disconnect, rebuild, delete cloud copy

**Now.**

- `get_sync_status`, `manage_sync`, `resolve_sync_conflict` and `apply_sync_revision` exist (cloudTools.ts:262-267).
- Connect, reconnect, disconnect, rebuild and delete are excluded by comment only: "Connecting, reconnecting, disconnecting, rebuilding and deleting the cloud copy stay with the user" (cloudTools.ts:2-3).
- `requireWritable` refuses with `open_studio cloud` (:53-71).
- STUDIO_ONLY line 4 (studioOnly.ts:18-20).

### 2a. Why Desktop disables provider sign-in

`app/src/lib/sync/config.ts:42-46` blanks all three client IDs when the Tauri bridge is present. The comment at :4 says: "The desktop shell opens sign-in in another browser profile, outside the initiating profile's storage."

The mechanism, traced:

1. `connect()` builds the URL with PKCE. It stores `pending:<state> {verifier}` in **IndexedDB `pixeldoll-sync` of the initiating profile** (auth.ts:105-123, client.ts:500-505), then calls `location.assign(url)`.
2. On Desktop, navigation to a non-Studio origin is denied and handed to `open_product_link` → `open::that_detached`, which opens the **system browser** (desktop/src-tauri/src/main.rs:361-371, :723-730). Opening the system browser therefore already works today.
3. The provider redirects to `redirectUri()` = `https://pixeldoll.app/` (config.ts:31) **in the system browser**.
4. That page's `finishSignIn` (client.ts:469-497) calls `completeSignIn`. `kv.take('pending:'+state)` finds nothing, because the verifier is in the webview profile. It raises `cloudSync.signInContextMissing` (auth.ts:166-170).

**Is this a real constraint?**

- It is a real bug in the current flow, but it is **not** a fundamental limit.
- It is not the D34 endpoint. The worker allows `redirect_uri` `https://pixeldoll.app/` and CORS origin `https://pixeldoll.app` (services/sync-token/worker.ts:12-14, :38-39). The Desktop webview _is_ that origin (desktop-mcp.md:3, :14), so the exchange POST from the webview is already allowed.
- It is not a WebView2 popup issue either. RFC 8252 says native apps should use the external browser anyway (§8.12, embedded user-agents), and Google blocks embedded webviews. That is why the system browser is correct (desktop-mcp.md:14 "Future Cloud Sync sign-in must open the system browser").

**Fix (RFC 8252 claimed-HTTPS plus forward, no new server, no new registered redirect URIs):**

1. On Desktop, `signInUrl` prefixes `state` with a marker such as `d.`. `state` is random and opaque to providers.
2. In the system browser, `finishSignIn` sees a `d.` state with no local pending entry. Instead of the error, it strips the callback from history (stripCallback, client.ts:472) and hands off to `pixeldoll://oauth?code=…&state=…`, showing "Return to PixelDoll". It never exchanges the code itself.
3. The shell registers the `pixeldoll` scheme with `tauri-plugin-deep-link`. `tauri-plugin-single-instance` is already installed (Cargo.toml:27, main.rs:78) and forwards the URL to the running instance on Windows and Linux. macOS uses the deep-link event.
4. Rust validates the URL shape and emits it only to the main webview (exact-origin capability, as in desktop-mcp.md:16). Studio then calls `completeSignIn(url, auth)` with the unchanged `redirect` `https://pixeldoll.app/`, so worker.ts:39 and the provider console registrations still match.

**Security.** An authorization code alone is useless without the PKCE verifier, which never leaves the webview profile (RFC 7636; RFC 8252 §8.1 covers private-use scheme interception and names PKCE as the mitigation). The existing `latest(scope)` and "isCurrent" supersession checks (auth.ts:173-191) still prevent a stale or replayed code.

**Rejected alternative: a loopback listener (RFC 8252 §7.3).** It needs new loopback redirect registrations. Google Web clients require exact ports, so it would need a new "Desktop" OAuth client plus a worker allowlist change. That costs more for no benefit.

**Effort.** Medium, about 3 to 5 days.

- Deep-link plugin and installer scheme registration (NSIS, macOS Info.plist, Linux .desktop).
- About 30 lines in client.ts and auth.ts.
- Remove config.ts:42-46.
- A desktop native test for the forwarded URL.
- One live sign-in qualification per provider (free).
- The GitHub App (used for team library and export) follows the same path.
- Update desktop-mcp.md:14 and the config.ts:4 comment.

### 2b. Agent-started OAuth

Yes, an agent can start OAuth, as long as the user clicks once to start it and finishes consent in the browser.

**Recommended tool: `connect_cloud_sync`**

**Inputs**

- `provider`: `google | dropbox`
- `reason`

**Flow**

1. `askApproval({kind:'control'})` with a new purpose, e.g. "Claude asks to connect Cloud Sync with Google Drive. You'll sign in in your browser."
2. The user clicks Continue in PixelDoll. That trusted click runs the existing `connectTo(kind)` (CloudSyncSettings.svelte:225-229), which clears the sign-in recovery state and calls `connect()`.
3. Return a deferred `activityId`.
4. On Desktop, completion arrives through the deep link, and `get_activity` and `get_sync_status` then report `connected`.

**Browser and WebMCP.** `connect()` is a **full-page navigation** (client.ts:505). It tears down the WebMCP registration and any in-flight call in that tab. So the tool returns `{outcome:'leaving', next: get_sync_status after the tab reloads}` before navigating. It must refuse with `busy` while unsaved edits or leader-tab paid work are in flight, the same guards a person faces. The in-app assistant has the same caveat.

**Why the user click is required.** The agent must never choose the account. The provider consent screen does that, so the agent cannot connect a library to an account the user did not pick.

**Team library (GitHub).** `connectTeamLibrary(repo, writes, folder, 'join'|'create')` (client.ts:510-576) has its own review step.

- Phase 2 tool `connect_team_library {repository, folder, expected}`: the agent proposes, then the existing GitHubTeamSetup review is shown in PixelDoll for the user to confirm.
- It needs a GitHub sign-in first, through the same deep-link fix.

**Effort.** Small once 2a lands, about 1 to 2 days. The team library is another 2 to 3 days.

### 2c. Disconnect, rebuild, delete cloud copy

Nothing blocks these technically. They are only excluded by the comment in cloudTools.ts:2-3.

| Tool                    | Underlying call                                    | Approval                                                                                 | Notes                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `disconnect_cloud_sync` | `disconnect()` (client.ts:582)                     | `confirmIrreversible`: "Stop syncing this device; the cloud copy and other devices stay" | Reconnecting needs OAuth again, so it deserves a prompt even though it is reversible.                                                                                                                                                                                                                                                             |
| `rebuild_cloud_copy`    | `rebuild()` (client.ts:628-629)                    | `confirmIrreversible`                                                                    | Only when `get_sync_status.state` is the missing-folder state and the device has characters, mirroring the UI gating (CloudSyncSettings.svelte:463-474). Re-check the target the way the dialog does (`targetChanged`, :700-704): bind to provider, email and repository captured before the prompt, and refuse with `not_ready` if they changed. |
| `delete_cloud_copy`     | `prepareCloudDeletion()` (client.ts:590), then run | `confirmIrreversible` naming the destination                                             | The **Studio prompt** shows the email. The tool result never does (cloudTools.ts:4). Not for `github` (UI excludes it, :633). Refuse when `locksRequired`.                                                                                                                                                                                        |

`confirmIrreversible` needs approval listeners (approval.ts:74), which every Studio transport mounts. It is already used for conflicts and revisions (cloudTools.ts:194, :243), so the same prompt UI, timeout, `needs_user` semantics and "do not retry on your own" rule apply.

**Effort.** Small, about 1 day for all three, plus locale purposes and unit tests.

**Other Cloud Sync gaps found in the sweep:**

- **Cloud recovery** (CloudRecovery.svelte, `openCloudRecovery`, client.ts:681): restoring deleted characters or parts, or saving a copy from the cloud. No tool exists. `apply_sync_revision` only covers earlier versions of existing characters. Suggest `list_cloud_recovery` and `restore_from_cloud {record, part?|copy}` with the irreversible prompt.
- **Import a downloaded cloud folder** (`importFolder`, client.ts:778; CloudSyncSettings.svelte:600-610): on Desktop this can read ZIPs from the approved intake folder, like `plan_import`. Free and local.
- **Reminders on/off**: already covered by `manage_sync`.

---

## 3. Linking a project folder and Reconnect

**Now.** `get_project_folder`, `plan`/`publish` and `manage_project_folder` (including `unlink` behind approval, folderTools.ts:390, :423) exist. Linking and Reconnect are user-only: `open_studio project-folder`, mcp-autonomy.md:156.

**Claimed reason.** A browser user gesture is required.

- `linkProjectFolder` calls `showDirectoryPicker` (projectFolder.svelte.ts:1346-1352).
- Reconnect calls `handle.requestPermission(RW)`, with the comment "Must run straight from a click" (:1510-1524).

**Does it hold?** It holds as a **gesture** requirement. It does not hold as a reason the agent cannot _request_ it.

- **Desktop.** The project folder still uses File System Access handles in WebView2, not the Tauri dialog, so the same gesture rule applies. The Tauri native picker can open without a gesture: `choose_folder` uses `window.dialog().file().pick_folder` (desktop/src-tauri/src/agent_export.rs:216-245, agent_import.rs:85-109). But project folders are stored as FS Access handles (`link.handle`), so switching them to native grants would be a large rewrite. That is not needed.
- **Both transports.** Use the PixelDoll prompt pattern that already exists. `requestFilePicker` mounts a dialog, `desktop_show`s it, and its primary button only acts on `event.isTrusted` (filePickerPrompt.ts:9-47, LocalImportDialog.svelte:44-53). That click supplies the transient activation that `showDirectoryPicker` and `requestPermission` need. It works in Desktop (WebView2) and in Chromium browsers. Firefox and Safari lack the API: `supportsFolderPublishing()` already gates it, so return `unsupported` there.

**Recommended tool: `request_project_folder`**

**Inputs**

- `characterId`
- `action`: `link | reconnect | change`
- `reason`
- for `reconnect` and `change`, the current `linkedAt`

**Flow**

1. A deferred interaction mounts the prompt: "Claude asks you to choose a project folder for Knight", with the button "Choose folder…".
2. The click calls `linkProjectFolder` or `reconnectProjectFolder(expected)` directly.

**Result.** `{linkedAt, folderName, matchingFiles…}`, as `get_project_folder` returns them. Never absolute paths, consistent with `get_account_status` (mcp-autonomy.md:123).

**Stays impossible.** The agent choosing the path itself. The user picks it, which is the actual grant.

**Effort.** Small to medium, about 1 to 2 days. It reuses `requestFilePicker` and the existing link and reconnect functions.

The same pattern covers **Reconnect** for the AI-apps intake folder in the browser-handle case (`agentFolder.ts:72` `reconnect: () => handle.requestPermission`). Today that returns "Ask the user to reconnect … in Settings > AI apps" (agentFolder.ts:94-100).

---

## 4. AI app access, export, intake and backup folders, and spending

### Turning on AI app access (`desktop_set_enabled`) and Add/Remove client setup

**Now.** User only (ConnectAiApps.svelte:136, :317).

**Does the reason hold?** Yes, and it is genuinely impossible, not just a policy.

- With access off, the companion refuses before reaching Studio: it "checks local consent and connects to the desktop broker" (desktop-mcp.md:8). No tool can run to ask.
- Registering _another_ client is the agent granting authority to a third party, which also fails the "cannot grant itself access" rule (mcp-autonomy.md:10).
- The browser equivalent, "Use AI with this browser tab" (AiAppsSetup.svelte:88), is likewise the precondition for WebMCP to exist.

**What can ship.**

- Self-revocation (`end_ai_access` or `disconnect_ai_app`), letting an agent drop its own lease. That is low value, and there is no clear user story. Skip it (YAGNI).
- Keep `open_studio ai-apps`.

### Export, intake and backup folder grants

**Now.** User picks them in Settings > AI apps (AgentFolderSettings.svelte:110-128). Tools return `needs_user` "Ask the user to choose the folder in Settings > AI apps" (agentFolder.ts:94-100).

**Does the reason hold?** Partly.

- The _grant_ must come from the user: desktop-mcp.md:42 says "The owner approves it with the native folder picker".
- But the _request_ can come from the agent. The native commands `desktop_choose_export_folder`, `desktop_choose_backup_folder` and `desktop_choose_import_folder` (agent_export.rs:211-219, agent_import.rs:83) open a native dialog **without a user gesture**. So on Desktop an agent call could open the picker directly.

**Do not let the call open the picker directly.** An OS folder dialog appearing unannounced, with no "who asked and why", is a clickjacking-style risk. The user may pick a sensitive folder thinking it is something else.

**Recommended tool: `request_folder_access`**

**Inputs**

- `kind`: `export | intake | backup`
- `reason`

**Flow**

1. A deferred interaction mounts a PixelDoll prompt naming the AI app, the kind ("read-only access to import ZIPs", "write new files"), and the reason.
2. The user clicks "Choose folder…", which invokes the native command.

**Result.** `{kind, granted:true, folderName}`, never paths. The existing revision and lease checks in Rust already handle stale grants (`EXPIRED`, agent_export.rs:236-240).

**Transports.** Desktop only. These grants are Desktop concepts. The browser handle intake (agentFolder.ts:76-85) can use the same trusted-click prompt.

**Effort.** Small, about 1 day.

### Spending

**Now.** `request_budget` already uses agent-initiated, user-approved spending (mcp-autonomy.md:57), and the user can opt into auto-approve while answering (desktop-mcp.md:32).

**Gap.** Changing the daily limit or turning auto-approve on or off outside a request (SpendingSettings.svelte:76). Raising either one is the agent expanding its own spending authority, which is forbidden by mcp-autonomy.md:184 and desktop-mcp.md:38 ("MCP tools … have no access to these settings").

**Recommendation.**

- Allow a _decrease_ or _turn off_ tool only, if ever needed (`limit_auto_approval`). That is a strict reduction of authority.
- Raising stays user-only, but it is already reachable from the `request_budget` approval prompt itself.
- No new tool is needed for parity. Document it as covered.

---

## 5. `request_tab_handoff` and the rest of the Settings sweep

### `request_tab_handoff`

**Now.** Deferred (mcp-autonomy.md:148, :162, :217).

- Paid tools refuse with `busy` "Another PixelDoll tab runs generation jobs. Use that window." (paid/index.ts:187-188).
- The same guard appears in itemFixReview.ts:133, reviewActions.ts:206 and wardrobeTools.ts:431, among others.

**Scope.** Browser transports only.

- Desktop has one webview per user under Tauri single-instance (desktop-mcp.md:8), so it never has a follower tab.
- WebMCP and the in-app assistant can run in a follower tab.

**Mechanism.** Leadership is negotiated by `queue.requestHandoff(want)` (lib/pixellab/queue.ts:1450-1455).

- An **idle** leader hands over at once.
- A busy leader keeps the jobs, and the UI waits through `follower()` (state.svelte.ts:812-833) with a 1.5-second grace period.

Taking over is not an authority expansion. The same account and the same queue run in another tab of the same profile. But it moves job driving away from a tab the user may be watching.

**Recommended tool: `request_tab_handoff`**

**Inputs.** None.

**Behavior**

1. Call `queue.requestHandoff(true)`.
2. Wait up to about 5 seconds for `queue.role === 'leader'`, then return `{role:'leader'}`.
3. If it is still a follower, return `{role:'follower', waiting:true}` with an `activityId` to follow. Activity already explains the wait.

No approval is needed. It mirrors what any click on a paid button in that tab already does automatically. Not offered on Desktop.

**Effort.** Small, about 0.5 to 1 day, plus a `concurrency` e2e case (AGENTS.md Testing names that spec).

### Other Settings controls with no tool

Sweep of SettingsContent.svelte sections (:120-410), PixelLabSettings, LibrarySettings, CloudSyncSettings, CloudRecovery, AboutSettings, AiAppsSetup and desktop/ui:

| Control                                     | Where                                                   | Tool today                                                | Recommendation                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forget key / "Reset PixelLab"               | PixelLabSettings.svelte:124, SettingsContent.svelte:684 | none                                                      | `disconnect_pixellab` (section 1)                                                                                                                                                                                                                                                                                                                 |
| Replace key                                 | PixelLabSettings.svelte:115-117                         | none                                                      | `connect_pixellab mode:replace`                                                                                                                                                                                                                                                                                                                   |
| Delete local work (all)                     | LibrarySettings.svelte:449, :487                        | none                                                      | Possible as `delete_local_work` behind `confirmIrreversible`, requiring a backup in the same flow as the UI. Lowest priority. Mention, don't build until asked.                                                                                                                                                                                   |
| Download original generations               | LibrarySettings.svelte:376-380                          | none                                                      | Desktop folder export tool (`export_original_generations`, `requestId` replay) like `export_item`. Small.                                                                                                                                                                                                                                         |
| Download archived data                      | LibrarySettings.svelte:430                              | partial (backupTools.ts:272 uses archives inside restore) | Include in the same export tool.                                                                                                                                                                                                                                                                                                                  |
| Debug details toggle                        | LibrarySettings.svelte:365                              | check `set_preferences` keys                              | If not in the allowed keys, add it. Harmless.                                                                                                                                                                                                                                                                                                     |
| Restart to update                           | AboutSettings.svelte:135                                | `get_account_status` only reports updates                 | `apply_update` behind a control approval. It is a one-use native authorization (desktop-mcp.md:20) and ends the agent's own session, so it is low value. Optional.                                                                                                                                                                                |
| Cloud recovery and import cloud folder      | CloudRecovery.svelte, CloudSyncSettings.svelte:600-610  | none                                                      | Section 2c                                                                                                                                                                                                                                                                                                                                        |
| GitHub team library connect, GitHub sign-in | GitHubTeamSettings.svelte                               | status only                                               | Section 2b, phase 2                                                                                                                                                                                                                                                                                                                               |
| **Publish export to GitHub** (commit or PR) | PublishGitHub.svelte, via ExportSheet.svelte:318        | none                                                      | Not an account control, but it is a whole export feature missing from MCP and absent from the STUDIO_ONLY list. Add it to STUDIO_ONLY now so `pixeldoll_overview` is honest. It depends on GitHub sign-in (section 2a). Then `plan_github_publish` / `publish_github` mirroring the folder plan/publish pattern, with the commit behind approval. |
| Developer mode                              | DeveloperSettings.svelte:25                             | refused by design                                         | Keep refused. Not product parity.                                                                                                                                                                                                                                                                                                                 |
| Theme, language, audio, panel and similar   | general sections                                        | `set_preferences`                                         | Covered                                                                                                                                                                                                                                                                                                                                           |
| Cost estimate, Activity, Trash              |                                                         | `estimate_costs`, `get_activity`, Trash tools             | Covered                                                                                                                                                                                                                                                                                                                                           |

---

## Proposed STUDIO_ONLY after this work

Only these should remain:

> Turning on AI app access and adding AI apps is done by the user in PixelDoll (open_studio ai-apps). AI apps never see or enter the PixelLab key, and the user chooses folders and Cloud Sync accounts in PixelDoll or their browser when a tool asks.

## Priority and effort summary

| #   | Item                                                                          | Pattern                                                           | Effort  | Depends on                      |
| --- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------- | ------------------------------- |
| 1   | `disconnect_cloud_sync`, `rebuild_cloud_copy`, `delete_cloud_copy`            | `confirmIrreversible`                                             | ~1 d    | none                            |
| 2   | `connect_pixellab`, `disconnect_pixellab`                                     | deferred interaction on ConnectSheet; irreversible approval       | 1-2 d   | none                            |
| 3   | `request_project_folder`, `request_folder_access`                             | trusted-click prompt (`requestFilePicker`) + deferred interaction | 2-3 d   | none                            |
| 4   | `request_tab_handoff`                                                         | none (queue handoff)                                              | 0.5-1 d | none                            |
| 5   | Desktop Cloud Sync sign-in fix (state marker + `pixeldoll://` forward)        | RFC 8252 + PKCE                                                   | 3-5 d   | installer scheme registration   |
| 6   | `connect_cloud_sync`                                                          | control approval + deferred interaction                           | 1-2 d   | 5 on Desktop; browser works now |
| 7   | Cloud recovery tools, import cloud folder, GitHub team library, GitHub export | mixed                                                             | 5-8 d   | 5                               |

All cost **zero PixelLab generations** to build and test. The `/balance` check is free.

## Open questions and assumptions

- **Assumption:** `confirmIrreversible`'s approval listeners exist on WebMCP and the in-app assistant. The conflict and revision tools already rely on that. Verify in the WebMCP catalog filter (toolCatalog.ts:127-140), which strips only `sessionControls`.
- **Unverified:**
  - Per-client support for elicitation form and URL modes (Claude Code, Claude Desktop, OpenCode). Qualify before adding any elicitation path.
  - Whether each provider tolerates a `state` prefix. Providers treat state as opaque, but confirm with one free sign-in per provider.
  - macOS and Linux deep-link registration through the existing installers.
- **Owner decision:** whether `delete_local_work` and `apply_update` are wanted at all. Both are low-frequency and self-destructive for the session. The "full parity" memory says don't trim tools, so I list them rather than drop them.

## Sources

- MCP elicitation, 2026-07-28: https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation (form mode MUST NOT carry passwords, API keys or tokens; URL mode for out-of-band)
- MCP elicitation, 2025-11-25 (URL mode introduced): https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation
- SEP-1036, URL mode elicitation: https://modelcontextprotocol.io/seps/1036-url-mode-elicitation-for-secure-out-of-band-intera
- Vercel, form vs URL mode: https://vercel.com/i/mcp-elicitation-form-vs-url-mode
- WorkOS, URL mode elicitation: https://workos.com/blog/mcp-url-mode-elicitation
- RFC 8252 (OAuth 2.0 for Native Apps): external user-agent, loopback / private-use scheme / claimed HTTPS redirects, PKCE as the interception mitigation (§7, §8.1, §8.12)
- RFC 7636 (PKCE)
