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

The production main webview grants `https://pixeldoll.app/*` access to the broker and renderer lifecycle (`desktop_build`, `desktop_next`, `desktop_reply`, `desktop_session_active`, `desktop_prepare_reload`, `desktop_close_listener`, `desktop_close_response`), Studio navigation (`desktop_show`, `desktop_take_ai_apps_request`), Cloud Sync sign-in handoff (`desktop_take_oauth_callback`), desktop AI settings (`desktop_enabled`, `desktop_set_enabled`, `desktop_clients`, `desktop_register_client`, `desktop_setup`, `desktop_spending`), approval notifications (`desktop_notify`), native updates (`desktop_native_update`, `desktop_authorize_update_restart`, `desktop_restart_to_update`), locale selection (`desktop_set_locale`), and event listen and unlisten. Native navigation allows the exact HTTPS origin and the bundled local recovery page. The renderer and shell select a shared ABI (currently ABI 2), and the broker binds each catalog to the page generation. The shell advertises optional features separately. Additive features keep existing call envelopes valid. Unsupported shell versions can still run Studio and see a desktop update notice in AI apps.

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

When an AI app declares MCP elicitation, PixelDoll asks its spending, control and irreversible-action approvals, and `request_folder_access`, in that app's own UI instead of only in the PixelDoll window. On protocol 2026-07-28 the companion replies `input_required` and the client retries with the answers (MRTR); on 2025-06-18 and 2025-11-25 it sends `elicitation/create` and resumes the call itself. The companion and broker speak IPC revision 5: a call carries `input` (the client's question modes, its reported name and, on a resume, the continuation and answers), and Studio may reply `{ inputRequired: { continuation, requests } }` with at most four flat forms. A client without elicitation, or one whose owner chose **Ask in PixelDoll instead**, keeps the window route unchanged. Sign-in questions stay in the window.

Every form is written by PixelDoll, starts with "PixelDoll:", quotes any AI-provided purpose as such, and has one required boolean that defaults to false, so a client that submits defaults approves nothing. Decline is a refusal; cancel closes the question without a refusal; an AI app that fails or lets the question expire falls back to the window, which shows the same prompt silently (without taking focus) the whole time as a second place to answer. A resume must repeat the original arguments.

Trust: an answer in the AI app is only as trustworthy as that app, which could submit it for the user. The broker therefore attests answers: it records each continuation it delivers, accepts a resume only for an open continuation of the same session, and lets native spending take each accepted answer once. A `host` spending approval needs that attestation and counts toward a separate daily allowance (**Daily limit for spending approved in AI apps**, default 200 gens; 0 keeps every spending approval in the window). Requests larger than the remaining allowance are asked only in the window, and the allowance can never turn on automatic approvals. The journal audits these approvals as `host` with the AI app's name. Continuations end with their connection. Shells advertise the `agent-elicitation` renderer feature; the folder-choice commands also accept a typed `path`, which Rust accepts only as an existing, local, absolute folder outside system and PixelDoll folders.

On 2025-06-18 and 2025-11-25 the question waits inside the client's call, so the companion also watches it: when the user answers in the PixelDoll window or a notification first, it withdraws the client's question with `notifications/cancelled` and returns the outcome; when the client cancels the call, the silent window prompt closes. On 2026-07-28 a settled call stays answerable for five minutes, so a late retry gets the outcome. Before `request_folder_access` the Windows companion calls `AllowSetForegroundWindow` for the GUI, so the native folder dialog comes to the front.

### Notifications and confirming in chat

For AI apps that cannot show forms, **Settings > AI apps** offers two more routes. Both are advertised by the `agent-answer-routes` renderer feature; a shell without it keeps the window route.

- **Notifications** (on by default): a spending, control or irreversible approval the AI app cannot show is also posted as a system notification (`tauri-plugin-notification`, the `desktop_notify` command and `allow-desktop-notify` capability) with Approve and Deny buttons. Rust remembers the last eight question notifications by random id, answers each once, and emits `pixeldoll-notification-answer` to the main window, which answers the open prompt like a window click (no host attestation, so the window's own rules apply). The model cannot press a notification. If it cannot post, the window asks with focus. Sign-ins and folder access stay in the window.
- **Confirm in chat** (off; per AI app): PixelDoll replies `outcome: needs_confirmation` with `ask` (the prompt's exact text) and `expiresAt`, and the agent shows `ask` to the user and calls `confirm_request` with `answer` and the user's words (`userReply`, kept in the audit). PixelDoll cannot tell that reply from the AI's own decision, so Settings says so plainly and the trust is bounded: `confirm_request` is listed only for that app; chat never covers sign-ins, keys, folder access, other connections' work, single-use budgets or permanent deletion; irreversible actions with a way back (Trash, disconnect, unlink, forget the key) are covered only when **Actions that can't be undone** allows them. Native spending records chat answers as `source: chat` and refuses them (`spending_chat_limit`) above 10 gens a request or 30 a day by default (0 turns chat spending off), and clears every app's chat setting when the PixelLab key changes. A chat approval posts a notification afterward. Turning chat on, and its limits, are set only in Studio. Questions chat cannot cover go to a notification or the window, and the reply's `stopAction` says why.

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
