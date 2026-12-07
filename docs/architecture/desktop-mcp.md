# Desktop and MCP architecture

The Windows preview ships a Tauri 2 shell and a sibling `pixeldoll-mcp.exe` in a per-user NSIS installer. Studio loads from `https://pixeldoll.app/` and updates through the site's service worker. Track packaging and client qualification in the [desktop research record](../research/2026-11-29-desktop-mcp/README.md).

## Tool calls and local data

1. The AI client launches the installed companion over MCP stdio. With access enabled, discovery can start Studio in the background and waits up to 20 seconds for the current renderer to announce its tool catalog. The broker bounds the catalog to 256 KiB and replaces it on navigation. The companion reserves stdout for MCP protocol messages.
2. For tool calls, the companion checks local consent and connects to the desktop broker over private OS IPC. If Studio is closed, the companion requests a hidden launch and waits with a deadline. Tauri arbitrates a single app instance, so clients use one Studio webview and one desktop profile per user.
3. The broker uses an authenticated lease to track each active companion and routes bounded requests by session. On Windows it uses a logon-scoped named pipe, rejects remote connections, and checks the peer executable path. OS checks protect the GUI-to-companion link. The connection setting grants access to local clients that can run the companion under the same logon.
4. Studio validates arguments and runs the TypeScript handlers against the existing library and job queue. Activity polling can run alongside serialized Studio operations. Results include JSON with an `imageDelivery` status and, when it fits, an MCP PNG content block. Larger outputs belong in Studio's export workflow.

With ABI 2, the hosted catalog declares which tools need the AI app's display name and which need an interactive timeout. The broker keeps those annotations private and applies deadlines within its fixed limits.

The desktop library and remembered PixelLab key use the `https://pixeldoll.app` origin in the desktop webview profile. That profile is separate from the browser or installed PWA. PixelLab calls go directly from Studio to PixelLab.

### Cloud Sync sign-in

Provider sign-in opens in the system browser (RFC 8252 section 8.12). Desktop marks its sign-in `state` with `d.`. The provider returns to `https://pixeldoll.app/` in that browser, which lacks the PKCE verifier, so the page hands `state` and `code` (or `error`) to `pixeldoll://oauth` and never exchanges the code. The shell receives the link through `tauri-plugin-deep-link`. `tauri-plugin-single-instance` with its `deep-link` feature forwards a second launch to the running app, and a cold launch reads the link with `get_current`. Rust accepts only `pixeldoll://oauth` with a `d.` state and exactly one of `code` or `error`, keeps the last one, and emits `pixeldoll-oauth-callback` to the main webview. Studio takes it with `desktop_take_oauth_callback` and calls `completeSignIn` with the unchanged redirect `https://pixeldoll.app/`, so the D34 token endpoint and provider registrations stay as they are. A code without this profile's pending verifier for its state fails. Shells advertise the `oauth-deep-link` renderer feature; without it Studio refuses to start a sign-in and asks the user to update. The GitHub sign-in (team library and Export) stays off on Desktop because its return paths still expect a page reload.

Scheme registration per installer:

- **Windows (NSIS).** `plugins.deep-link.desktop.schemes` in `tauri.conf.json` feeds the `deep_link_protocols` block of `windows/installer.nsi`, which writes and removes `HKCU\Software\Classes\pixeldoll`.
- **macOS (app, dmg).** The bundler adds `CFBundleURLTypes` from the same setting; macOS delivers links to the bundled app through the deep-link open event, never to a development run. Not yet verified on a signed build.
- **Linux (deb).** The bundler adds `MimeType=x-scheme-handler/pixeldoll` to the `.desktop` file; `update-desktop-database` must run after install. Not yet verified.
- **Isolated test build.** It does not bundle, so it registers no scheme.

The production main webview grants `https://pixeldoll.app/*` access to the broker and renderer lifecycle (`desktop_build`, `desktop_next`, `desktop_reply`, `desktop_session_active`, `desktop_prepare_reload`, `desktop_close_listener`, `desktop_close_response`), Studio navigation (`desktop_show`, `desktop_take_ai_apps_request`), Cloud Sync sign-in handoff (`desktop_take_oauth_callback`), the one-time pages on 127.0.0.1 (`desktop_key_ticket`, `desktop_key_result`, `desktop_signin_ticket`, `desktop_ticket_close`, and the `pixeldoll-key-page` event), desktop AI settings (`desktop_enabled`, `desktop_set_enabled`, `desktop_clients`, `desktop_register_client`, `desktop_setup`, `desktop_spending`), native updates (`desktop_native_update`, `desktop_authorize_update_restart`, `desktop_restart_to_update`), locale selection (`desktop_set_locale`), and event listen and unlisten. Native navigation allows the exact HTTPS origin and the bundled local recovery page. The renderer and shell select a shared ABI (currently ABI 2), and the broker binds each catalog to the page generation. The shell advertises optional features separately. Additive features keep existing call envelopes valid. Unsupported shell versions can still run Studio and see a desktop update notice in AI apps.

Studio applies website releases through the PWA page reload. The broker fences new calls before the final save check. Calls already running can reply until navigation begins. During the gap, discovery and interrupted calls receive a retryable reload error. Paid calls may already have submitted work, so the error directs clients to Activity before retrying. The new page registers its catalog with the same shell and active MCP sessions.

Signed Windows and Apple Silicon builds show updater status in Studio. The **Restart to update** action asks the shell for a one-use authorization. Studio saves and fences the current renderer before the shell checks that companions have exited and hands off to the installer. When Studio can respond, closing the window with AI access off or choosing Quit asks Studio to save first. If it is busy or times out, the native dialog offers **Keep open** and **Quit anyway**. PixelDoll checks submitted PixelLab requests again on the next launch. If Studio never became ready to save, the app exits directly. With AI access on, window close keeps Studio available in the tray. When a saved Studio quits and the shell cannot apply a staged update, the next launch can try again. The companion's installation lease spans its stdio session. The updater takes the lease through executable replacement.

## Consent, spending, and recovery

**Settings → AI apps** runs in the main Studio window. The **AI apps** tray item opens that page, and **Turn off AI access** revokes access directly even when Studio is offline. Turning access off ends active sessions and remaining budgets and preserves client configuration. Add sets up the selected client and enables access. Rust resolves configuration targets, and Remove affects only that client's setup. Client setup management, revocation, and native updates remain available after a broker startup failure. [Registration contract](../../desktop/registration/README.md)

Paid tools quote the work first. Studio brings up approval, reserves the cost, and records the receipt before dispatch. Desktop rechecks the companion lease at each paid POST boundary. A closed lease revokes pending approvals and stops unsent work once detected. Already submitted jobs can finish and charge. Receipt recovery accepts the original activity ID or an exact request replay with its retained random v4 UUID. A transport error after dispatch is ambiguous and never triggers a resend. [MCP tool security](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations)

Desktop budgets are scoped to the requesting AI app's MCP connection. Chats that share one connection also share that budget. MCP gives PixelDoll no trusted chat identity within a connection.

### Automatic spending approvals

Automatic approvals start off. One device-wide policy covers the connected desktop AI apps. A user can turn it on in AI apps settings or opt in when approving a spending request in Studio. The first-use limit is 100 gens per local day. An explicit zero removes the daily limit. The current request still requires manual approval and can exceed that limit. Future requests above the available allowance return to the ordinary approval dialog.

Each automatic grant reserves its full maximum in the native journal before Studio can use it. Once a grant closes and its work settles, the journal returns unused capacity to the day that held the reservation. Ambiguous work retains its reserved amount, and an interrupted renderer leaves its outstanding reservations in the journal. Manual approvals add context in Activity without consuming the automatic allowance. Disabling the policy invalidates existing automatic grants. The paid queue still checks the credential revision and the native client lease before sending each request.

Lowering the daily limit affects new automatic approvals. Existing grants retain their approved ceiling until they expire. An open grant counts toward its reservation day, so up to two daily allowances can overlap around midnight within the 15-minute grant window. A paid request that has passed its final check and been handed to the queue for submission can still charge after approval is turned off.

Hosted Studio writes the policy from Settings or while answering a tracked, pending request. A device-salted credential fingerprint prevents an earlier account’s policy from carrying over when the key changes. The policy and Activity journal live outside the library, preferences, backups and tool catalog. The hosted Studio can change local consent, client setup and spending policy. A compromised deployment can use that same access, and those changes can survive a later healthy deployment. MCP tools, preferences and backup restoration have no access to these settings.

### Questions answered in the AI app

When an AI app declares MCP elicitation, PixelDoll asks its spending, control and irreversible-action approvals, `request_folder_access` and `request_project_folder` (link), in that app's own UI instead of only in the PixelDoll window. On protocol 2026-07-28 the companion replies `input_required` and the client retries with the answers (MRTR); on 2025-06-18 and 2025-11-25 it sends `elicitation/create` and resumes the call itself. The companion and broker speak IPC revision 4: a call carries `input` (the client's question modes, its reported name and, on a resume, the continuation and answers), and Studio may reply `{ inputRequired: { continuation, requests } }` with at most four flat forms. A client without elicitation, or one whose owner chose **Ask in PixelDoll instead**, keeps the window route unchanged. A client that declares URL mode also connects PixelLab and starts Cloud Sync sign-in through [one-time pages](#one-time-pages-on-127001); other clients keep those in the window.

Every form is written by PixelDoll, starts with "PixelDoll:", quotes any AI-provided purpose as such, and has one required boolean that defaults to false, so a client that submits defaults approves nothing. Decline is a refusal; cancel closes the question without a refusal; an AI app that fails or lets the question expire falls back to the window, which shows the same prompt silently (without taking focus) the whole time as a second place to answer. A resume must repeat the original arguments.

Trust: an answer in the AI app is only as trustworthy as that app, which could submit it for the user. The broker therefore attests answers: it records each continuation it delivers, accepts a resume only for an open continuation of the same session, and lets native spending take each accepted answer once. A `host` spending approval needs that attestation and counts toward a separate daily allowance (**Daily limit for spending approved in AI apps**, default 200 gens; 0 keeps every spending approval in the window). Requests larger than the remaining allowance are asked only in the window, and the allowance can never turn on automatic approvals. The journal audits these approvals as `host` with the AI app's name. Continuations end with their connection. Shells advertise the `agent-elicitation` renderer feature; the folder-choice commands also accept a typed `path`, which Rust accepts only as an existing, local, absolute folder outside system and PixelDoll folders. `pixeldoll_overview` reports `answers: "ai_app"` or `"pixeldoll"` for the connection, so the agent can tell the user where to answer.

### Native project folders

Shells that advertise `native-project-folder` grant project folders natively (`desktop/src-tauri/src/project_folder.rs`) instead of through the browser's File System Access handles. Studio's **Choose folder…** and `request_project_folder` then open the shell's folder dialog, which needs no click inside the webview, or accept a folder the user typed in the AI app's form, validated like `request_folder_access` and probed for writing. The grant (`project-folders.json` in PixelDoll's local data, one grant per folder by device and inode) survives restarts, so a native link never needs Reconnect; the link record stores `{ native: grantId, name }` instead of a handle, and older handle links keep working. The shell reads a file, stages new bytes beside it (`.pixeldoll-<uuid>.tmp`), and on commit replaces it with a rename only if its size and modified time still match, or creates it with a no-clobber hard link; a discard drops the staged copy. Paths are checked like the renderer's `pathParts`, opened through `cap-std` so they never leave the grant, and there is no delete. Commands, main window only: `desktop_choose_project_folder`, `desktop_project_folder_check`, `_read`, `_entry`, `_within`, `_stage`, `_commit` and `_discard`. Browsers keep the picker and its per-session permission.

### One-time pages on 127.0.0.1

Owner-approved on 2026-12-07. `loopback.rs` serves two pages so an AI app that declares URL-mode elicitation can finish a sign-in step without PixelDoll's window:

- **PixelLab key** (`connect_pixellab`). Studio asks `desktop_key_ticket` with the page wording in its language and gets `http://127.0.0.1:<port>/k/<ticket>`. The AI app shows PixelDoll's message (the requester's name and its quoted reason) and opens the page after the user agrees. The user pastes the key there; Rust emits `pixeldoll-key-page` `{ticket, key, remember}` only to the main webview, and only while it shows the hosted Studio origin. Studio checks it with the free `GET /balance` and installs it only if PixelLab accepts it (`replaceKey`, as Connect does), then reports `connected`, `rejected`, `unverified`, `changed` or `busy` with `desktop_key_result`. The page refreshes until then and offers another try after a failure. The tool returns `connected`, tier and `remembered`, never the key. `mode: replace` still refuses while paid work is queued or running, also when the key arrives, and Agent mode refuses before any page opens.
- **Cloud Sync launcher** (`connect_cloud_sync`). Studio builds the provider's PKCE sign-in URL with a `d.` state as before and asks `desktop_signin_ticket`, which accepts only the Google, GitHub or Dropbox consent page with exactly one `d.` state. `/s/<ticket>` redirects there once. The AI app's question carries the sign-in approval text naming the app, its purpose and that the user picks the account; the provider's consent page is the user's decision, and the sign-in returns through `pixeldoll://oauth` as usual, without bringing the window forward.

Each page bundles its own rules: the listener binds `127.0.0.1` on an ephemeral port only while a ticket lives; a ticket is 256 random bits, one page, and lives 10 minutes (a minute after its call ends or the key connects, so the page can say how it ended); at most eight tickets and eight connections. Every request must name exactly `127.0.0.1:<port>` as `Host` (no DNS rebinding). A key arrives only by a form POST whose `Origin` is exactly that address, whose `Sec-Fetch-Site`, when sent, is `same-origin`, and which carries the ticket's current one-use form token; five failed tries lock the ticket. Responses send `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`, and the pages use no script or external resource. Nothing logs a request or body; the key is held in zeroized buffers until it is handed to Studio. The companion forwards a URL question only for `http://127.0.0.1:<port>/k|s/<64 hex>`, so even a compromised renderer cannot send the user elsewhere through the AI app. Shells advertise the `agent-key-page` renderer feature; without it Studio drops URL mode from the call.

Residual risk, accepted: the page URL is a bearer ticket. Anyone who sees it while it lives, including a model that the AI app shows it to, could open the page and submit a different key, which would charge that account. `connect_pixellab` therefore refuses while a key is connected unless `mode: replace`, and a replacement refuses while paid work is queued or running.

### Private library backups

Private library backups use a separate, optional **Backup folder** grant in AI apps settings. The owner approves it with the native folder picker to allow unattended backups, and the existing per-save picker remains the default where supported. The `agent-backup-folder` renderer feature advertises the native commands within ABI 2. The shell stores the Backup grant and request receipts independently of intake and ordinary export. Choosing the same directory for both grants still requires two approvals. Backup writes are bound to the grant checked before archive construction, reopen the approved directory at publication, and share ZIP staging, verification, and no-overwrite publication with ordinary exports. Exact request replay verifies the first backup on disk and returns its recorded summary before reading the current library.

### Hosted tool results

A hosted Studio compromise could send misleading tool results to connected AI apps, which may have permission to run commands or edit files. Relevant paths include a malicious dependency, takeover of a GitHub account or the CI pipeline, and DNS or domain hijacking.

The lockfile pins the dependency tree, and CI checks the Pages build and tests the native command boundary. The shell limits the remote bridge to the exact PixelDoll HTTPS origin in the main webview. The broker accepts one reply of up to 2 MiB for each outstanding call delivered to the current page and invalidates delivered calls on navigation. AI apps receive results only for calls they made. These controls limit where replies can come from and where they go. The contents of a reply remain untrusted.

## Build modes

| Mode        | Output and entry points                                                                                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default web | One Pages build serves desktop, browser, and PWA. Desktop detects the native bridge before loading its optional chunks, which stay out of ordinary browser startup and precache. |
| `desktop`   | `desktop/dist-isolated/`, an offline renderer for the native test harness.                                                                                                       |
| `webmcp`    | `desktop/dist-webmcp/`, an optional browser build with WebMCP and `window.pixeldoll` adapters for the same Studio operations.                                                    |

### Build the Windows installer

Use the repository's Node and npm versions, plus the Rust MSVC toolchain, Microsoft C++ Build Tools, and WebView2. [Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/#windows)

From the repository root in PowerShell:

```powershell
Set-Location app
npm ci
Set-Location ../desktop
npm ci
npm run build
```

The desktop script stages the offline recovery page, compiles the companion for the Rust target, and invokes the Tauri bundler. Use the installer printed by the bundler and the companion installed by that package for qualification. [Desktop build script](../../desktop/scripts/build.mjs)

Set the repository variable `PIXELDOLL_OLDEST_WINDOWS_RELEASE` to the first public Windows x64 installer release tag. From then on, Pages CI verifies that published installer's GitHub SHA-256 digest, installs it on a clean runner, and checks MCP discovery and `pixeldoll_overview` against the candidate Pages build before deployment. Advance the tag when retiring older packages. Before the first release, Pages deploys without an installer check. [Pages workflow](../../.github/workflows/pages.yml)

For proposed public packages, release scheduling, signing and download discovery, see [Desktop distribution](desktop-distribution.md).

### Checks before merging or releasing

1. Update the feature branch from main. Require **CI and Pages** and **Windows desktop MCP** to pass for the same PR head. Check that ordinary browsers skip Desktop asset requests and that Desktop works offline after the shared service worker has cached its assets. [Windows workflow](../../.github/workflows/desktop.yml)
2. Install the candidate Windows package in a disposable user profile. With Studio closed, launch it from one clean client session, list characters, and render a demo frame. Connect a second client, close the first, and confirm the second still works. Upgrade in place, confirm **Turn off AI access** ends sessions, and verify that **Remove setup** and uninstall remove owned registrations while preserving manual configuration and library data.
3. Verify each client and platform named in release materials using its actual setup route. If a trial needs a subscription, a device, or a sign-in, record which verification it blocks. Treat provider availability and app defects as separate results. Verify the SHA-256 checksum, first-open prompts and installer bootstrap on the package intended for distribution.

### Build on macOS or Linux

Use the platform's native Rust target with the same `npm ci` and `npm run build` steps. The macOS build produces an ad hoc-signed app bundle and disk image by default. Copy the app into `/Applications` or `~/Applications` and open it from there before registering AI clients. The registration uses an absolute companion path, which must survive ejecting the disk image. The Linux build produces a Debian package. See the qualification record before using either package. [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/) · [Desktop qualification](../research/2026-11-29-desktop-mcp/README.md#not-verified)

On Linux, the client process needs access to the active graphical session to start Studio. If the client filters environment variables, pass the session's `DISPLAY` or `WAYLAND_DISPLAY` and, when set, `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS` to the companion using the client's MCP configuration. Pass the same `XDG_DATA_HOME` value that Studio uses if it differs from the default. These values depend on the session. [XDG base directories](https://specifications.freedesktop.org/basedir/)
