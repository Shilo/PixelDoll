# Windows NSIS installer qualification

## Interactive upgrade and uninstall

Windows x64, 2026-11-29. A disposable current-user fixture upgraded from the prior Tauri installer at 0.1.0 to the PixelDoll template at 0.1.1. The original install folder contained a space.

| Exercise | Observed result |
| --- | --- |
| Interactive upgrade | Setup without `/UPDATE` preselected **Update in place and keep MCP connections**. **Uninstall first and disconnect MCP** was available as a separate choice. Accepting the default skipped the directory picker, replaced both binaries in the registered folder, and preserved the consent marker, owned client config, ownership journal, original backup, and manual entry byte-for-byte. The installed sidecar listed 25 tools and a free `pixeldoll_overview` call cold-launched the upgraded GUI and returned successfully. |
| Command-line upgrades | Passive `/P /NS` and silent `/S /NS /UPDATE /D=<same path>` each upgraded the fixture at its registered path and preserved the same MCP files. Normal silent uninstall cleared consent and removed the owned registration after each upgrade. |
| Locked sidecar | With an exclusive file handle on the sidecar, silent `/UPDATE` and normal silent uninstall returned exit code 1. The installed version, registry metadata, consent, and registration remained intact. |
| Missing GUI | Removing the fixture GUI caused interactive uninstall to show same-folder reinstall instructions and stop. Silent uninstall returned exit code 1. Both attempts preserved consent, owned and manual registrations, the sidecar, and installer metadata. The fixture restored its GUI before continuing. |
| Interactive delete-data uninstall | The **Delete app data (keep MCP recovery backups)** checkbox started unchecked. Selecting it removed synthetic data in the test identifier’s roaming and local app-data directories and removed the fixture’s registry metadata. Uninstall cleared consent, restored the original owned client config bytes, and retained the inactive journal, first original backup, synthetic interrupted-write backup, and manual entry. |

The Windows package uses the [Tauri CLI 2.12.6 NSIS template](https://github.com/tauri-apps/tauri/blob/9319e539f34237035cb4693bed9246660bc0a926/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi). When upgrading Tauri, compare the upstream template against `desktop/src-tauri/windows/installer.nsi` and reapply the PixelDoll changes before qualifying the installer again.

### What delete app data retains

Normal uninstall disables MCP and removes registrations that PixelDoll owns. The checkbox removes the bundle’s app-data directories under `%APPDATA%` and `%LOCALAPPDATA%`. In the production layout, the inactive ownership records and first original config backups (`*.original`) stay under `%LOCALAPPDATA%\PixelDoll MCP\registration\registration-v1`. Interrupted Windows writes can also leave a displaced config file in a `.pixeldoll-recovery-*` directory beside the affected client config. These recovery files and any manually configured MCP entries stay in place.

### Reproduce

1. Use a fresh ignored fixture folder with a unique `productName` and `bundle.publisher`. Use the baseline 0.1.0 setup and build 0.1.1 as described below. Inspect the generated scripts and verify the payloads and registry paths before running them.
2. Install 0.1.0 with `/S /NS /D=<absolute fixture install path>`, seed the synthetic registration and consent under `PIXELDOLL_DESKTOP_TEST_ROOT`, and launch 0.1.1 with `/NS`. Check the selected maintenance option, advance without changing it, and leave **Run** and **Create desktop shortcut** unchecked on the finish page. Compare the seeded bytes and cold-launch through the installed sidecar.
3. Temporarily move the GUI binary aside and verify that uninstall stops and shows the repair message. Restore the binary. With vacant test-only app-data targets, seed one disposable file in each and uninstall with the delete-data checkbox selected. Compare the recovered client config and retained backups. The harness used `_?=<fixture install path>` to keep the uninstall window in the launched process and removed the fixture uninstaller afterward.

The generated script, outputs, and harness are in ignored `work/desktop-mcp/installer-upgrade-c74e/`. Window actions were scoped to the launched fixture PID and product window. The fixture used installed WebView2 and synthetic client configs. No production installer, real AI client, or shortcut was exercised. Downgrades, WiX migrations, and different display scaling remain unverified.

An independent fixture compiled the revised template and hook with NSIS 3.13. Interactive `/NS /UPDATE` skipped the maintenance choices and destination picker, kept the registered path and synthetic MCP entry, and exited 0. A control run without `/UPDATE` showed both maintenance choices. With **Delete app data** selected and a disposable roaming file held open exclusively, uninstall displayed the retained folder path and returned a nonzero code. The locked file stayed byte-for-byte intact. The unlocked local data, binaries, and owned registration were removed.

The uninstall-first path now distinguishes successful removal with retained data from cancellation. In the final NSIS 3.13 fixture, the old uninstaller displayed the retained-folder warning, removed the owned MCP registration and old payloads, and returned 4. The upgrade continued and installed 0.1.1 with exit code 0. Direct uninstall also returned 4 after warning. Both paths preserved the locked file's exact bytes and removed unlocked app data.

## Owner-verified Windows file workflows

On December 2, 2026 (Pacific time), the owner tested the installed Windows x64 desktop app from the local `PixelDoll_0.1.0_x64-setup.exe` built at 20:32, before `d6da8e868`. Both manual checks passed.

| Exercise | Observed result |
| --- | --- |
| MCP confirmed Save As | Saved to a real folder, saved again to the same filename, and selected **Yes** in **Confirm Save As**. The overwrite completed. |
| Project folder | Linked a real folder through the WebView2 permission prompt and confirmed files were written. Used **Quit** from the tray, relaunched, and reconnected the link. Edited an exported file outside PixelDoll, then selected **Update now**. PixelDoll reported a conflict and kept the external edit. |

## Prior silent qualification

A prior disposable current-user fixture passed a silent install, a 0.1.0 to 0.1.1 update, and a normal silent uninstall using the NSIS hooks.

| Exercise | Observed result |
| --- | --- |
| Install | The GUI, sidecar, and uninstaller appeared at the explicit fixture path containing a space. The fixture's Add or Remove Programs and publisher keys pointed there. |
| Locked sidecar | An exclusive Windows file handle on the installed sidecar made both update and uninstall return exit code 1. Installed files, installer metadata, consent, and the owned registration remained in place. |
| In-place update | `/UPDATE` replaced the GUI with 0.1.1 and preserved the consent marker, owned client config, journal, backup, and manual entry byte-for-byte. Before and after the update, the installed sidecar listed 25 tools and a free `pixeldoll_overview` call started the closed installed GUI and returned successfully. |
| Normal uninstall | The uninstall hook cleared consent and removed the owned Claude Code entry, restoring the fixture config's original bytes. The unowned entry, recovery backup, and WebView2 profile remained. The binaries, uninstaller, and Add or Remove Programs entry were removed. Tauri retained the publisher install-location key with the delete-data option unset. The fixture cleanup removed that key and its empty parent. |

### Reproduce

1. Build from `desktop/` with `npm run build:isolated -- --bundles nsis --config <absolute fixture override>` using the pinned desktop toolchain. In the override, keep `identifier: "dev.shilogic.pixeldoll.test"`, set a unique `productName` and `bundle.publisher`, and set `bundle.active: true`. Set `bundle.windows.webviewInstallMode` to `{"type":"skip","silent":null}`. The null removes the inherited bootstrapper setting during the config merge. Build once at 0.1.0 and again with `version: "0.1.1"`.
2. Inspect both generated scripts under `desktop/target/shell-isolated/release/nsis/x64/` before executing anything. The tested scripts embedded the isolated GUI and sidecar and included the repository's `windows/installer.nsh`. The lock checks and Restart Manager used full paths under `$INSTDIR`. The unregister hook executed only `$INSTDIR\pixeldoll.exe`. Publisher, uninstall registry, and shortcut names resolved to the unique fixture names. The AppUserModelID resolved to the test identifier, so the run used exclusive access to that identifier.
3. Set `PIXELDOLL_DESKTOP_TEST_ROOT` to a fresh absolute directory under ignored `work/desktop-mcp/`. Install to a child of that root with `/S /NS /D=<absolute install path>`, keeping `/D` last. Seed a synthetic client config and its matching ownership record under that root. Exercise the locked and unlocked `/S /NS /UPDATE /D=<same path>` cases, then unlock and run the installed `uninstall.exe /S`. The run retained both generated scripts, fixture overrides, helper, and logs under `work/desktop-mcp/installer-qualification-a9d2/`.

The prior run used installed WebView2 and disposable client config files. Shortcut creation was suppressed with `/NS` because the machine's Desktop folder is synced by OneDrive. The prior Tauri template defaulted to uninstalling the old version first during an interactive upgrade, which invoked normal registration cleanup.

## Locked AI app configuration

On December 3, an isolated current-user Windows NSIS install owned a synthetic Claude Code entry. With the config file held open exclusively, silent uninstall returned 0, revoked AI access, removed both binaries, and left the locked config byte-for-byte intact. This exercised the nonfatal cleanup path. The visible warning in interactive uninstall was reviewed in the NSIS script.
