# Framework challenge

| Shell | Payload | Installer | First / repeat launch | Idle private memory |
| --- | ---: | ---: | ---: | ---: |
| Tauri 2.12.7 | 14.2 MiB | 7.4 MiB NSIS | 629 / 383, 358 ms | 291.8 MiB |
| Electron 45.5.0 | 366.5 MiB unpacked | Unmeasured | 735 / 282, 300 ms | 281.0 MiB |
| Wails 3.1.0 | 21.1 MiB | Unmeasured | 469 / 378, 330 ms | 322.3 MiB |

These were historical visible Studio launches on one Windows 11 machine. Later Wails and Electron runs reached 10–14 seconds without an isolated cause. Tauri leads on measured footprint. Electron gives a consistent Chromium runtime and an explicit control for background timers and animations. Wails shares the system-webview constraint and has no documented throttling advantage. [PixelDoll Windows study](../../2026-11-25-desktop-shell/README.md) · [Electron BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window) · [Wails window options](https://v3.wails.io/features/windows/options/)

Windows GUI executables can use inherited standard handles when the parent supplies them. A dedicated console entry still makes lifecycle simpler. Each host owns one stdio process while the GUI single-instance plugin controls one app. Tauri's `backgroundThrottling` override is unavailable on Windows and Linux. Probe the hidden webview with real tool work and mocked job polling. Avoid undocumented WebView2 flags in a release. [Windows standard handles](https://learn.microsoft.com/windows/console/getstdhandle) · [Tauri companion binaries](https://v2.tauri.app/develop/sidecar/) · [Tauri config](https://v2.tauri.app/reference/config/#backgroundthrottling) · [WebView2 flags](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags)

Tauri's NSIS pre-uninstall hook can invoke cleanup before files are deleted. Test upgrades separately. Finder deletion and portable AppImage removal have no equivalent cleanup hook. Qualify actual macOS and Linux WebKit origins for canvas, IndexedDB, compression and image clipboard before shipping on those platforms. [Tauri installer](https://v2.tauri.app/distribute/windows-installer/) · [Tauri webview versions](https://v2.tauri.app/reference/webview-versions/)
