# PixelDoll desktop shell

The shell embeds the desktop Vite output in `desktop/dist`. It grants the desktop commands to the bundled local `main` webview. The desktop bundle gets its CSP from `tauri.conf.json`. Windows uses `http://tauri.localhost` and stores WebView2 data under `%LOCALAPPDATA%\app.pixeldoll.desktop\webview`. The executable `pixeldoll-mcp` is bundled beside `pixeldoll` and launches the GUI with `--mcp-hidden`.

Closing the main window hides it and leaves Studio available. Opening PixelDoll again or using its tray menu restores the same window. Use the tray Quit command to close it completely. An MCP launch leaves an already running window in its current state.

## Studio commands

Use `window.__TAURI__.core.invoke` from the bundled Studio. Keep one outstanding `desktop_next` poll. It returns `{ id, session, name, arguments }` or `null` after 20 seconds. Send a complete MCP tool result using `desktop_reply` with `{ id, value }`, where `value` contains `content` and optional `isError`. `desktop_show` restores and focuses Studio when user approval is needed.

`desktop_clients` returns the detected rows. `desktop_enabled` returns the persisted access choice as a boolean. `desktop_connect` and `desktop_disconnect` return registration outcome rows. `desktop_setup` takes `{ clientId }` and returns the setup text. Both Connect and requesting setup grant local MCP access, so call them only after the user's explicit choice. Disconnect revokes local access before cleaning up registration entries.

## Isolated integration

Use the desktop build script's isolated mode for both binaries. It passes the `test-isolation` Cargo feature and `tauri.isolated.conf.json` to the shell. The alternate identifier keeps the test instance separate from the installed app. Stage the two unbundled executables as siblings strictly inside one existing, absolute disposable directory, and set `PIXELDOLL_DESKTOP_TEST_ROOT` to that directory in the GUI and companion environments. Run one isolated GUI instance at a time. It uses `webview` within the root on Windows and Linux and a separate WebKit data store on macOS. The companion uses `mcp` within the root and a root-derived IPC namespace. The registration fixture layout is documented in [the registration crate](../registration/README.md).

## Packages

Windows uses a current-user NSIS installer. A normal uninstall checks that the GUI is closed, invokes native registration cleanup while both executables still exist, and stops if cleanup reports an error. The NSIS `/UPDATE` path retains registrations and consent. Choosing to uninstall an old copy in the interactive installer performs a normal uninstall. Removing the app data is a separate installer choice.

macOS is configured for app and DMG output with macOS 14 or later. Linux is configured for a Debian package so the launcher can use the installed executable's persistent absolute path. Both platforms remain unverified, including packaged IPC, client discovery, WebKit storage and background execution, and package removal.
