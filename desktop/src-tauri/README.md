# PixelDoll desktop shell

The shell opens hosted Studio at `https://pixeldoll.app/` and keeps every path on that exact origin inside the window. Windows keeps its WebView2 profile under `%LOCALAPPDATA%\dev.shilogic.pixeldoll\webview`. Version 1.0.0 used the app ID `app.pixeldoll.desktop`; the first launch after an update renames its data folders ([data_dirs.rs](src/data_dirs.rs)). Studio hosts AI apps settings. The native bundle contains a first-launch recovery page. The executable `pixeldoll-mcp` is bundled beside `pixeldoll` and launches the GUI with `--mcp-hidden`.

Closing the main window saves and quits when AI access is off and Studio is idle. While access is on, closing hides Studio in the tray so AI apps can still connect. Tray **Quit** waits for Studio to save, even when AI access is on. The tray also opens **Settings > AI apps** and can turn off access while Studio is offline. An MCP launch leaves an already running window in its current state.

## Studio commands

Use `window.__TAURI__.core.invoke` from the hosted Studio. Read the ABI and renderer generation through `desktop_build`. Supply them to each `desktop_next` poll and include the tool catalog on the first poll. Keep one outstanding poll. It returns `{ id, session, name, arguments }` or `null` after 20 seconds. Send the MCP result using `desktop_reply` with `{ id, value }`. Use `desktop_show` to restore Studio or pass `{ settings: true }` to open **Settings > AI apps** in Studio.

`desktop_clients` returns discovered and previously managed rows. `desktop_enabled` reads the persisted access choice, and `desktop_set_enabled` takes `{ enabled }`. Turning off access revokes active sessions and keeps app setup. `desktop_register_client` takes `{ clientId, add }` and edits the selected client’s configuration. Add also enables AI access. `desktop_setup` takes `{ clientId }` and returns the setup text. Remove leaves the global access switch unchanged.

## Isolated integration

Use the desktop build script's isolated mode for both binaries. It passes the `test-isolation` Cargo feature and `tauri.isolated.conf.json` to the shell. The alternate identifier keeps the test instance separate from the installed app. Stage the two unbundled executables as siblings strictly inside one existing, absolute disposable directory, and set `PIXELDOLL_DESKTOP_TEST_ROOT` to that directory in the GUI and companion environments. Run one isolated GUI instance at a time. It uses `webview` within the root on Windows and Linux and a separate WebKit data store on macOS. The companion uses `mcp` within the root and a root-derived IPC namespace. The registration fixture layout is documented in [the registration crate](../registration/README.md).

## Packages

Windows uses a current-user NSIS installer. A normal uninstall checks that the GUI is closed, invokes native registration cleanup while both executables still exist, and warns if any AI app setup remains. If access cannot be revoked, uninstall stops. The NSIS `/UPDATE` path retains registrations and consent. Choosing to uninstall an old copy in the interactive installer performs a normal uninstall. Removing the app data is a separate installer choice.

macOS is configured for app and DMG output with macOS 14 or later. Linux is configured for a Debian package so the launcher can use the installed executable's persistent absolute path. Both platforms remain unverified, including packaged IPC, client discovery, WebKit storage and background execution, and package removal.
