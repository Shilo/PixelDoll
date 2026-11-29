# Windows NSIS installer qualification

Windows x64, 2026-11-29. A disposable current-user fixture passed a silent install, a 0.1.0 to 0.1.1 update, and a normal silent uninstall using the production NSIS hooks.

| Exercise | Observed result |
| --- | --- |
| Install | The GUI, sidecar, and uninstaller appeared at the explicit fixture path containing a space. The fixture's Add or Remove Programs and publisher keys pointed there. |
| Locked sidecar | An exclusive Windows file handle on the installed sidecar made both update and uninstall return exit code 1. Installed files, installer metadata, consent, and the owned registration remained in place. |
| In-place update | `/UPDATE` replaced the GUI with 0.1.1 and preserved the consent marker, owned client config, journal, backup, and manual entry byte-for-byte. Before and after the update, the installed sidecar listed 25 tools and a free `pixeldoll_overview` call started the closed installed GUI and returned successfully. |
| Normal uninstall | The uninstall hook cleared consent and removed the owned Claude Code entry, restoring the fixture config's original bytes. The unowned entry, recovery backup, and WebView2 profile remained. The binaries, uninstaller, and Add or Remove Programs entry were removed. Tauri retained the publisher install-location key with the delete-data option unset. The fixture cleanup removed that key and its empty parent. |

## Reproduce

1. Build from `desktop/` with `npm run build:isolated -- --bundles nsis --config <absolute fixture override>` using the pinned desktop toolchain. In the override, keep `identifier: "app.pixeldoll.desktop-test"`, set a unique `productName` and `bundle.publisher`, and set `bundle.active: true`. Set `bundle.windows.webviewInstallMode` to `{"type":"skip","silent":null}`. The null removes the inherited bootstrapper setting during the config merge. Build once at 0.1.0 and again with `version: "0.1.1"`.
2. Inspect both generated scripts under `desktop/target/shell-isolated/release/nsis/x64/` before executing anything. The tested scripts embedded the isolated GUI and sidecar and included the repository's `windows/installer.nsh`. The lock checks and Restart Manager used full paths under `$INSTDIR`. The unregister hook executed only `$INSTDIR\pixeldoll.exe`. Publisher, uninstall registry, and shortcut names resolved to the unique fixture names. The AppUserModelID resolved to the test identifier, so the run used exclusive access to that identifier.
3. Set `PIXELDOLL_DESKTOP_TEST_ROOT` to a fresh absolute directory under ignored `work/desktop-mcp/`. Install to a child of that root with `/S /NS /D=<absolute install path>`, keeping `/D` last. Seed a synthetic client config and its matching ownership record under that root. Exercise the locked and unlocked `/S /NS /UPDATE /D=<same path>` cases, then unlock and run the installed `uninstall.exe /S`. The run retained both generated scripts, fixture overrides, helper, and logs under `work/desktop-mcp/installer-qualification-a9d2/`.

The production installer was left unexecuted. The fixture used the installed WebView2 runtime and disposable client config files. No real AI client was launched or configured. Shortcut creation was suppressed with `/NS` because the machine's Desktop folder is synced by OneDrive. Interactive upgrade and delete-data paths remain unverified. The generated interactive upgrade page can explicitly uninstall the old version first, which invokes normal registration cleanup. Preservation was verified for the in-place `/UPDATE` path.
