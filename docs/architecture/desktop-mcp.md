# Desktop and MCP architecture

The Windows preview bundles Tauri 2 Studio and a sibling `pixeldoll-mcp.exe` in a per-user NSIS installer. This page describes the branch design. Track packaging and client qualification in the [desktop research record](../research/2026-11-29-desktop-mcp/README.md).

## Tool calls and local data

1. The AI client launches the installed companion over MCP stdio. Rust `rmcp` serves a stable catalog sourced from the TypeScript automation registry's `catalog.json`. Discovery can run with Studio closed. The companion reserves stdout for MCP protocol messages.
2. For tool calls, the companion checks local consent and connects to the desktop broker over private OS IPC. If Studio is closed, the companion requests a hidden launch and waits with a deadline. Tauri arbitrates a single app instance, so clients use one Studio webview and one desktop profile per user.
3. The broker uses an authenticated lease to track each active companion and routes bounded requests by session. On Windows it uses a logon-scoped named pipe, rejects remote connections, and checks the peer executable path. OS checks protect the GUI-to-companion link. The connection setting grants access to local clients that can run the companion under the same logon.
4. Studio validates arguments and runs the TypeScript handlers against the existing library and job queue. Activity polling can run alongside serialized Studio operations. Results include JSON and, when it fits, an MCP PNG content block. Larger outputs belong in Studio's export workflow.

The desktop library and remembered PixelLab key use the desktop webview profile. Keep the Windows origin `http://tauri.localhost` stable so its IndexedDB and web storage stay reachable. PixelLab calls go directly from Studio to PixelLab. AI apps handle their own sign-in. The desktop integration exposes only local MCP stdio and OS IPC. [Desktop credential and IPC research](../research/2026-11-29-desktop-mcp/notes/security.md)

## Consent, spending, and recovery

**Connect AI apps** records local consent and uses `desktop/registration/` to write eligible user configs against the installed path. Registration targets the `pixeldoll` entry, backs up original files, and records ownership so Disconnect and the Windows uninstall hook can remove the entries they own. Ambiguous profiles use manual setup. Disconnect revokes local consent before removing entries. [Registration contract](../../desktop/registration/README.md)

Paid tools quote the work first. Studio brings up approval, reserves the cost, and records the receipt before dispatch. Desktop rechecks the companion lease at each paid POST boundary. A closed lease revokes pending approvals and stops unsent work once detected. Already submitted jobs can finish and charge. Receipt recovery accepts the original activity ID or an exact request replay with its retained random v4 UUID. A transport error after dispatch is ambiguous and never triggers a resend. [MCP tool security](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations)

## Build modes

| Mode | Output and entry points |
| --- | --- |
| Default web | Pages and PWA build. Desktop and browser automation entry points are excluded from its module graph and precache. |
| `desktop` | `desktop/dist/`, packaged by Tauri. `app/src/desktop/` loads for the Tauri runtime and dispatches to `app/src/studio/automation/` on demand. The web PWA worker is excluded. |
| `webmcp` | `desktop/dist-webmcp/`, an optional browser build with WebMCP and `window.pixeldoll` adapters for the same Studio operations. |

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

The desktop script builds the Studio frontend, compiles the companion for the Rust target, and invokes the Tauri NSIS bundler. Use the setup `.exe` path printed by the bundler. For MCP configuration, use the companion installed by that setup. [Desktop build script](../../desktop/scripts/build.mjs)

For proposed public packages, release scheduling, signing and download discovery, see [Desktop distribution](desktop-distribution.md).

### Checks before merging or releasing

1. Update the feature branch from main. Require **CI and Pages** and **Windows desktop MCP** to pass for the same PR head. Check that the normal web build still excludes desktop code and that the PWA precache is unchanged by desktop additions. [Windows workflow](../../.github/workflows/desktop.yml) · [Parity comparison](../research/2026-11-29-desktop-mcp/README.md#web-baseline)
2. Install the candidate Windows package in a disposable user profile. With Studio closed, launch it from one clean client session, list characters, and render a demo frame. Connect a second client, close the first, and confirm the second still works. Upgrade in place, then verify that Disconnect and uninstall remove owned registrations while preserving manual configuration and library data.
3. Verify each client and platform named in release materials using its actual setup route. If a trial needs a subscription, a device, or a sign-in, record which verification it blocks. Treat provider availability and app defects as separate results. Verify the SHA-256 checksum, first-open prompts and installer bootstrap on the package intended for distribution.

### Build on macOS or Linux

Use the platform's native Rust target with the same `npm ci` and `npm run build` steps. The macOS build produces an ad hoc-signed app bundle and disk image by default. Copy the app into `/Applications` or `~/Applications` and open it from there before registering AI clients. The registration uses an absolute companion path, which must survive ejecting the disk image. The Linux build produces a Debian package. See the qualification record before using either package. [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/) · [Desktop qualification](../research/2026-11-29-desktop-mcp/README.md#not-verified)

On Linux, the client process needs access to the active graphical session to start Studio. If the client filters environment variables, pass the session's `DISPLAY` or `WAYLAND_DISPLAY` and, when set, `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS` to the companion using the client's MCP configuration. Pass the same `XDG_DATA_HOME` value that Studio uses if it differs from the default. These values depend on the session. [XDG base directories](https://specifications.freedesktop.org/basedir/)
