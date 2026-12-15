# PixelDoll desktop MCP research

Branch baseline: `31303519b8fee5a01bf6e5ed645d49a65b8cf3fd`.

## Product decisions

On 2026-11-29 the owner chose a separately installed desktop app with MCP built in, a local library, and client-triggered launch from a closed app. Pages and its installed PWA must stay unchanged. Tauri is preferred unless it fails a hard requirement. PixelLab credentials stay on the machine except for direct authentication to PixelLab. The test campaign uses no real paid generations. [Owner handoff](https://github.com/Shilo/PixelDoll/blob/12cacac7ee74ff94180ff805e20674de1a02006a/docs/handoff/desktop-mcp-team.md)

## Options and open questions

| Option | Evidence | What the spike needs to prove |
| --- | --- | --- |
| Tauri with native MCP and private IPC | 7.4 MiB Tauri NSIS installer in the historical Windows study. The real Studio worked at the packaged origin. The Rust SDK can handle protocol discovery independently of the webview. | Cold start, no console flash on normal launch, hidden job timers, multiple client sessions, and GUI lifetime after a client exits. |
| Electron with TypeScript MCP and private IPC | Repeat launches were faster in the historical sample. The unpacked build was 366.5 MiB. Chromium exposes documented hidden-window controls. | Cold start with independent stdio sessions and an isolated renderer, and whether the platform advantage is necessary. |
| Wails | Similar repeat-start measurements to Tauri and the same operating-system webview constraint. | No known advantage for the hidden/runtime issue under test. |

The MCP protocol could also live in TypeScript in the webview. Compare webview-ready discovery, request routing and restart behavior against native serialization. The same TypeScript registry and Studio queue remain authoritative in either case. [Frameworks](notes/frameworks.md) · [Protocol](notes/protocol.md) · [Security](notes/security.md)

## Web baseline

The production build and its distribution guard passed before changes with Node 24.22.1 and npm 11.19.1. The committed [baseline snapshot](web-baseline.json) contains raw and gzip sizes, SHA-256, startup references, and the complete service-worker inventory.

| Measure | Baseline |
| --- | ---: |
| Output files | 260 |
| Raw output bytes | 10,668,004 |
| PWA inventory entries | 183 |
| Required precache entries | 172 |
| HTML source and link references | 17 |

An unchanged second build had the same normalized file paths, exact raw size for each file, and required and optional PWA inventories. The build UUID changed content hashes through the import graph. Total gzip size differed by 34 bytes (6,479,638 and 6,479,604 bytes). Compare raw bytes and normalized inventories for growth, and report gzip against this measured variation.

The first implementation build preserved the inventory and increased startup asset size by 122 raw bytes because its mode guards ran after component compilation. The default Vite build strips the marked automation additions before compiling shared source. The comparison matches all 260 normalized paths and their individual raw sizes, 172 required and 11 optional PWA entries, and 17 startup references. It also verifies the SHA-256 of 170 files whose filenames match and which do not carry release metadata. Release-dependent chunks can have new content hashes. The web build guard rejects native bridge or agent tool catalog identifiers in emitted JavaScript. Run `node docs/research/2026-11-29-desktop-mcp/web-parity.mjs compare app/dist docs/research/2026-11-29-desktop-mcp/web-baseline.json` from the repository root after the normal web build.

The Pages baseline has no active WebMCP integration. The separately maintained feature at `3661262e5` is the browser automation baseline. Preserve that adapter in a feature-enabled build while keeping the default web graph free of both it and the desktop code. [WebMCP notes](notes/webmcp.md) · [Repository notes](notes/repository.md)

## Research notes

- [Earlier desktop session](notes/prior-session.md)
- [Board overlap](notes/board.md)
- [Client registration](notes/clients.md)

## Spike findings

Both Windows spikes routed an isolated free tool to a hidden webview from a fully closed app. Claude Code 2.1.332 and Codex CLI 0.172.0 interpreted the rendered PNG from each spike. Tauri's tool call-to-result time was 942 ms for Claude Code and 513 ms for Codex. Electron completed the Codex tool call in 165 ms and had one earlier 28.4 s startup outlier. These were small fixtures using separate app processes and profiles per launcher. They do not establish shared-instance behavior or hidden Studio job progress. [Tauri results](tauri-spike.md) · [Electron results](electron-spike.md)

The independent challenges reproduced multiple app instances and failed recovery on an established broken pipe. Both supported Unicode paths when the configured absolute path matched the launcher. A moved launcher invalidated its old command. The shared app needs a private rendezvous, independently owned client sessions, bounded startup, and automatic reconnect on a subsequent call. An in-flight paid call returns an error and keeps its receipt when its connection drops. [Tauri challenge](tauri-challenge.md) · [Electron challenge](electron-challenge.md)

## Decision

Use Tauri 2 with a bundled Rust stdio MCP executable and private OS IPC. Cold start and image delivery worked in the preferred shell and short hidden scheduling worked on WebView2. Electron's documented throttling control remains a fallback if a hidden Studio queue fails qualification. Its measured package footprint is larger and its spike still needed shared-instance and restart handling. Wails shares the system-webview constraints.

Use one Studio webview and one desktop profile per user, with a fixed Windows origin of `http://tauri.localhost`. Keep MCP session handling and transport in the installed companion process using the Rust SDK. Serve a stable catalog derived from the TypeScript registry. Run handlers in Studio, including its queue and library. Require PixelDoll approval, reserve the quoted cost, and keep durable receipts. Prefer bundled previews with bounded native PNG content and activity polling for longer tasks.

Use distinct build modes for desktop and browser automation. Keep the default Pages output and PWA inventory unchanged. Package Windows first and configure macOS and Linux builds with platform verification pending. The Windows installer must unregister only entries owned by the installed app.

## Implementation owners

| Workstream | Files |
| --- | --- |
| App shell and installer | `desktop/src-tauri/` |
| Native MCP and internal IPC | `desktop/mcp/` |
| Registration and uninstall cleanup logic | `desktop/registration/` |
| Registry and browser adapters | `app/src/studio/automation/`, except paid files |
| Paid tools and approval state | `app/src/studio/automation/paid/` and the narrowly scoped shared queue hooks |
| Connect and approval UI | `app/src/desktop/ui/` and `app/src/locales/desktop/` |
| Build variants and runtime wiring | `desktop/` root scripts and configs, `app/src/main.ts`, `app/src/studio/Studio.svelte`, and `app/src/desktop/` outside `ui/` |

[Connection sheet brief](connection-sheet.md)

## Windows verification

The hardened Windows x64 NSIS preview installer built on 2026-11-29. It is unsigned, 9,609,177 bytes, and available in this checkout at `desktop/src-tauri/target/release/bundle/nsis/PixelDoll_0.1.0_x64-setup.exe`. SHA-256 `7a437d01c3eb39a9efea54e7d0370db61dd96183d9a034ab659ea2332b444994` identifies this build.

A uniquely named installer fixture used the production NSIS hooks. Silent install, in-place update, and uninstall passed. The installed app cold-launched through MCP before and after the upgrade. An open sidecar blocked both update and uninstall. Upgrade preserved consent and registration. Uninstall removed the owned entry, left the manual entry and fixture library in place, and cleared consent. The test also removed its temporary registry keys and fixture profile. [Installer qualification](installer-qualification.md)

The isolated package-pair test passed cold catalog discovery, fixture registration and exact-byte disconnect, two concurrent SDK clients sharing one GUI and library, and PNG delivery. Both forced GUI exit and renderer reload interrupted a live request and the same client session recovered. Paid mocks covered denied and accepted budgets, an ambiguous POST, and a successful hidden Character V3 job. The hidden job submitted once, polled four times, downloaded eight views, saved a character, and recorded 3 generations. Replays submitted no duplicate POST and the run spent no live PixelLab generations. Seven native MCP tests, 24 registration fixture tests, and 3,995 app unit tests passed. The optional `webmcp` build compiled successfully. [Reproduction](../../../desktop/test/README.md)

The production companion returned the exact 25-tool catalog through an SDK client while the app was closed. The check took 424 ms on this workstation. `npm run check` passed. The full `npm run e2e -- --all` run recorded 494 passes and 11 timeouts. All 11 passed in the follow-up `npm run e2e -- api-peek character-creator studio --last-failed --workers=1`. Timing sensitivity is suspected.

### Live client matrix

The CLI trials began with PixelDoll fully closed and used scratch configurations. Cold-call trials allowed the free `render_frames` tool and used the bundled demo. Claude Code and Codex timings include model inference. These trials used the isolated build of the integrated app.

| Date | Client | Setup | Result and redacted log fields |
| --- | --- | --- | --- |
| 2026-11-29 | Claude Code 2.1.332 | `claude -p --strict-mcp-config --mcp-config <scratch-file>` | `code: 0`, `image: true`, `colors: [red]`, `guiAlive: true`, 23.1 s. |
| 2026-11-29 | Codex CLI 0.172.0 | `codex exec --ephemeral --ignore-user-config` with per-run `mcp_servers.pixeldoll_test` overrides and closed stdin | `code: 0`, `image: true`, `colors: [red]`, `guiAlive: false` after host exit, 17.6 s. Initial probes timed out before discovery with stdin left open. |
| 2026-11-29 | Codex Desktop bundled app-server 0.171.0-alpha.13.2 | A separate process with scratch configuration and `mcpServer/tool/call` | Cold tool call returned the 574 × 146 PNG, exit 0. Stderr included an unclassified `failed to connect` message. The Desktop UI and model turns were outside this trial. |
| 2026-11-29 | OpenCode 2.2.6 | `opencode run --standalone --format json --model loopback/vision-fixture`, temporary profile, `codemode: false` | `render_frames` ran once and passed its 574 × 146 PNG to a deterministic localhost provider as an `image_url`. Exit 0, 6.3 s. The public free-model probe errored before a tool call. |
| 2026-11-29 | Gemini CLI 0.52.0 | Temporary `GEMINI_CLI_HOME`, sole tool allowlist and deterministic loopback provider | Cold PNG call and a byte-identical `inlineData` image in the next provider request. Exit 0 on Node 24.20.0. Node 25 delivered the PNG before its process exited with status `0xC0000409`. |

### Hardening review

- Discovery keeps the GUI closed. The first tool call establishes a lease over the private OS connection. EOF or a new consent generation invalidates it. The renderer can revoke an abandoned prompt while another companion continues working. Studio rechecks the lease just before each paid POST. A broker-issued stale-lease response proves admission never happened and allows one reconnect. A timeout or lost reply does not. [MCP stdio lifecycle](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) · [Cancellation](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation) · [Bridge contract](../../../desktop/mcp/README.md)
- Paid recovery verifies the original arguments and its random UUID. Shared draft previews omit private receipt IDs. Clearing finished jobs preserves charge evidence in the receipt first. Equipment outcomes use matching job provenance, and item decisions require the inspected candidate. [Tool security](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations) · [User workflow](../../agent-integration.md)
- The connection sheet distinguishes configuration registration from local access. The current Windows uninstaller revokes access and warns if an owned entry cannot be safely removed, then completes. T3 and Devin Local have documented manual setup routes. The normal web build has no desktop idle polling or automation preload. [Client settings](../../agent-integration.md) · [Windows installer qualification](installer-qualification.md)

The updated isolated Windows integration test passed in 39.7 seconds, including abrupt companion termination during a pending budget while the other client remained usable. One earlier concurrent run timed out during cold start. The final run followed the Windows busy-pipe handling fix. The rebuilt pair passed real Claude Code and Codex CLI cold previews again (`image: true`, `colors: [red]`, exit 0), in 10.7 and 9.2 seconds including model inference. A separate raw 2026-07-28 stdio client discovered all 25 tools and received `resultType: complete` with the 13,308-byte 574 × 146 PNG. The app check, 4,008 app unit tests, 12 native MCP tests and 27 registration tests passed.

The hardened pair also passed new cold runs in the Codex Desktop bundled app-server, Gemini CLI 0.52.0 on pinned Node 24.22.1, and OpenCode 2.2.6. Each returned the same PNG bytes. The app-server exited cleanly with no stderr diagnostic on the rerun. Gemini and OpenCode sent the image to deterministic localhost providers. The production companion listed all 25 tools in 154 ms without starting Studio.

The hardening browser run passed 324 of 505 cases. During that run, a hot update split Studio between `state.svelte.ts?t=1795982283891` and the unversioned URL imported by the tests. The latter saw a separate empty store. The final Vite change strips the automation graph from ordinary dev as well as production. The fresh run of `npm run e2e -- --all --last-failed --workers=3` passed all 181 affected cases. A fresh dev-server probe confirmed the ordinary entry and queue did not reference automation and Studio imported the canonical state module. The final production comparison matched every raw size and precache entry, and 170 byte-level checks passed. Gzip differed by 35 bytes in aggregate from the reference build with different release metadata and a different build UUID.

The disposable Windows fixture confirmed that the default interactive upgrade keeps the installed path, consent, and owned registrations. A cold call through the installed companion succeeded after the update. Passive and silent updates, the locked companion checks, the missing-GUI repair message, and the delete-data path passed. [Installer qualification](installer-qualification.md)

A new 35.6-second Windows integration run sent the normal window-close message after budget approval. Studio stayed hidden through submission and polling. The harness held the first poll, waited for the submitting companion to exit, then started a fresh MCP session. That session recovered the receipt from the completed mock job, saw the saved character, and replayed the request without a second POST. [Test harness](../../../desktop/test/README.md)

The next review added bounded character inspection, a distinct PNG encoding error, and fail-closed handling for damaged paid receipts. A loaded character with 320 items remained navigable over the MCP response cap. Corrupted receipts, including values accepted by IndexedDB that cannot be serialized to MCP JSON, preserved their duplicate-prevention keys and charge evidence. The full app check passed. The final unit run passed 4,015 cases, with four expected failures and two skips. One Studio persistence test failed on the earlier combined run and passed in isolation and on the final run. All 12 Windows MCP and 27 registration tests passed. The normal web and optional WebMCP builds passed. A new normal web comparison matched all 260 files and 10,668,004 raw bytes, 17 startup references, 172 required and 11 optional PWA entries, and the 170 stable SHA-256 entries. Aggregate gzip size varied by 53 bytes with new release metadata.

The rebuilt isolated Windows app passed the lifecycle integration test in 34.4 seconds. The raw MCP 2026-07-28 client discovered all 25 tools and received a complete 574 × 146 PNG. In separate closed-app runs, Claude Code 2.1.332 and Codex CLI 0.172.0 identified the demo's red garment from the PNG and exited successfully, in 9.6 and 13.9 seconds including inference. The Codex-launched GUI exited with its host. Both trials used strict scratch tool registration and spent no PixelLab generations.

The same build also passed separate cold runs through the Codex Desktop bundled app-server, Gemini CLI, and OpenCode. Each returned the same 13,308 PNG bytes. The Gemini and OpenCode runs sent the PNG to deterministic localhost inference fixtures and exited 0. The Codex run used its app-server RPC and did not open the desktop interface. OpenCode advertised `skill` despite the deny rule. The fixture made only the allowed rendering call.

### Linux smoke

An Ubuntu 24.04 x64 container built the isolated release executables from `b7b32ee54` with WebKitGTK 2.52.6, Node 24.22.1, and npm 11.19.1. All 11 native MCP tests and 25 registration tests passed. With container networking off and a private D-Bus session under Xvfb, the TypeScript SDK listed 25 tools while Studio was closed. A disabled call left it closed. After setting fixture consent, two overlapping cold calls reached one hidden Studio over a mode `0600` Unix socket in a mode `0700` directory. `inspect_character` and `render_frames` returned the demo and a valid 164 × 95 PNG. Portal, Bubblewrap, and media services reported container restrictions while rendering passed. The build used `npm run build:isolated -- --no-bundle`.

A separate Ubuntu 24.04 x64 container built the production Debian package from the same commit. Offline `dpkg -i` installed both binaries as executable siblings under `/usr/bin` and installed a desktop entry. The unprivileged SDK harness repeated the closed-app consent, concurrent cold launch, and 164 × 95 PNG checks against those installed paths. The 12,249,424-byte package was removed with the disposable container. Runtime dependencies were already installed in the container.

### December 2 integration review

The branch includes main through `220a749bb`, including its new export defaults, Try On flows, and credential-bound template registration. Review found that MCP needed to reconcile transient previews separately from saved equipment, return the exact destination and outcome when saving an outfit, and carry requester metadata per approval request. The tool changes preserve the shared Studio save path, report a competing prompt as busy, and pass cancellation to the ZIP download boundary. The connection sheet discloses the client settings edits and backups.

Character ZIPs now accept an `engine` option. The Windows SDK test used two concurrent clients to save and read the same outfit. It inspected the Godot ZIP signature and scene entry at the download boundary. It also exercised client labels, competing approvals, cold launch, renderer recovery, and one hidden mocked PixelLab generation without a duplicate POST. No live PixelLab generations ran. [Integration scenario](../../../desktop/test/README.md) · [Available and proposed tools](../../agent-integration.md#tool-coverage)

On the updated branch, Claude Code 2.1.332 used an isolated per-run MCP config and returned the demo PNG on a cold call. It identified red in the preview and exited 0 in 16.5 seconds. OpenCode 2.2.6 completed the same free call in 8.6 seconds in a disposable profile and delivered the 574 × 146 PNG to its loopback provider. A separate OpenCode Go DeepSeek 4.1 Flash low trial reported `Model unavailable` before calling the tool. T3 rejected a later hosted trial because its local subagent could not target the disposable project. The fixture project and its registration were removed.

The browser checked the Studio and Godot export sheet at desktop and phone widths. The opt-in browser adapter discovered 25 tools and returned PNG data through `window.pixeldoll`. The preview browser did not provide a native WebMCP discovery API.

Compared with main at `220a749bb`, the standard web build matched all 257 normalized file paths and their raw sizes, totaling 11,035,597 bytes. The startup references and precache matched, with 169 required and 11 optional entries. All 168 stable checksums matched. The branch added no code or assets to the default web preload or precache.

`npm run check`, 4,121 app unit tests, 12 native MCP tests, and 27 registration tests passed. Four app unit failures were expected and two cases were skipped. The final `npm run e2e -- --all --workers=4` passed all 516 tests in 15.4 minutes. Earlier edits during the browser run caused Vite to load a separate Studio state module and invalidated that run. The passing run kept the application source fixed. The final isolated Windows integration passed in 90.8 seconds.

Template registration is available in Studio. The current MCP move planner uses verified links where available and can quote standalone motion separately. Extending it to offer registration would need a combined quote and charge receipt under one explicit approval.

### Expanded desktop workflows

The branch includes main through `e097853a0`. The 46 MCP tools add direct PixelLab import and link, desktop ZIP selection, Try On previews and finishes, confirmed artifact and backup saves, and publishing to existing project folder links. Imports, review actions, and approved paid work use the existing Studio storage and generation paths. [Tool inventory](../../agent-integration.md#tool-coverage)

The final isolated Windows SDK scenario passed in 78.5 seconds. It verified a Godot ZIP, imported it through the desktop file input, and confirmed the saved library entry. The Share confirmation displayed the client's reported name and wrote a complete PNG through WebView2 to an origin-private test file. The existing lifecycle and mocked spending checks passed in the same run. [Test procedure](../../../desktop/test/README.md) · [Installed Windows file checks](installer-qualification.md#owner-verified-windows-file-workflows)

OpenCode 2.2.6 and Gemini CLI 0.52.0 each cold-launched the rebuilt app and sent the 574 × 146 PNG to their loopback providers. The Codex Desktop app-server returned the same 13,308 bytes through direct MCP RPC. All three clients exited successfully. Codex's Responses WebSocket probed the blocked test provider, while MCP discovery and rendering both succeeded.

The default web build matched main's 257 output paths and 11,052,648 raw bytes, the startup references, the 169 required and 11 optional precache entries, and all 168 stable checksums. The optional WebMCP build also compiled. Both Rust suites passed, with 13 MCP and 27 registration tests.

The production Windows NSIS build generated the x64 installer. Authenticode reports the local artifact as unsigned. The production companion advertised the 46 catalog entries over stdio without launching Studio. Installation of a browser-downloaded release candidate and its first-run prompts still need qualification.

The final app check passed. Vitest passed 4,192 tests, with four expected failures and two skips. All 519 browser cases passed across the full run and retries. The first run overlapped a Studio source edit that invalidated the dev server's module state. A fresh server passed 173 of the 177 affected cases. The remaining four passed without code changes at one worker.

### December 5 approved-folder ZIP verification

- Windows WebView2 passed both MCP fixtures with the save-time revocation fix and the Studio startup wait. The SDK imported the selected Steel helmet, verified its layer sheet in the Godot ZIP, confirmed the excluded Red cape had no layer sheets in the output, and recovered both receipts on a new connection. With the browser folder picker disabled, the fixture also read a ZIP through the native grant and verified removal through Settings.
- Debian 12 passed all seven native folder Rust tests, including Unix symlink rejection, in a disposable Linux container. A separate WebKitGTK 4.1 loopback fixture delivered a 66,060,402-byte ZIP as an `ArrayBuffer`, matched its SHA-256 digest, and rejected the same grant after removal. The transfer and checks took 797 ms in that run. This fixture used a preapproved folder.
- A follow-up Debian 12 fixture used the actual GTK folder chooser under X11 with no preseeded approval. After restarting the shell, the fixture found the same grant ID, verified the same ZIP over WebKitGTK, and revoked the grant. The restarted transfer and checks took 580 ms.
- A separate unsigned Debian 12 package smoke test built and installed the amd64 package, initialized the packaged MCP companion over stdio, verified that discovery required consent, and confirmed that uninstall removed both executables and the desktop entry. The test did not launch the packaged app or connect a real AI client.
- A follow-up installed the unsigned `PixelDoll_0.1.0_amd64.deb` from source `5988f07e3` in a disposable Debian 12.15 x64 container. The build used the exact tracked source with a temporary Git commit for the build metadata. The terminal run disconnected the container from the network. A raw JSON-RPC stdio probe verified discovery was blocked before consent, then used a test consent directory to start the installed GTK Studio in hidden mode under Xvfb. It reported 61 tools and rendered a 350 × 95 PNG. Discovery was blocked again after revocation.
- OpenCode 2.2.6 independently cold-started the installed Studio in hidden mode and ran `render_frames` once. Its deterministic localhost inference fixture received a 574 × 146 PNG. OpenCode advertised `skill` despite the fixture's deny rule and did not call it. The Linux CLI came from the official release archive, verified against its published SHA-256 before the run. Removing the Debian package removed both installed binaries and the desktop entry. The container's document portal failed to mount. [OpenCode 2.2.6 release](https://github.com/anomalyco/opencode/releases/tag/v2.2.6)
- macOS qualification is deferred indefinitely. Linux Wayland, network-backed folder access, and public-package qualification remain open.

### Merged desktop candidate

The local candidate at `5a73e3ccc` integrates main through `fa05e69b9`. Its Pages policy permits both Desktop IPC and the Cloud Sync token endpoint. The hosted Windows fixture verified offline startup, a hosted release update, and recovery in the same MCP session. The isolated WebView2 fixture quoted the missing south-facing Cross punch equipment for a copied character with a synthetic Standing design, returned the generation cap, and refused a mismatched quote without a provider request. That test seed was committed afterward in `58ae72041`. The backup scenario restored the previewed snapshot after the ZIP was replaced and refused a separate restore after the grant was revoked. Both Windows fixtures passed.

The candidate passed `npm run check` before the Windows build. Vitest reported 5,037 passed, four expected failures, and 12 skips. The earlier integration snapshot at `1237b0b73` passed 542 of 547 browser cases in its full run. The five failed cases passed on a one-worker rerun in the candidate checkout. The Windows runs used test isolation and mocked provider responses.

An unsigned test-isolated amd64 Debian package built from `5a73e3ccc` installed both executables under `/usr/bin` on Debian 12.15. Its SHA-256 was `32be94ee6d6afdeae7e09ad879c9c8f6d40521e505d236ee7e31a55484555287`. With zero container network attachments, the raw stdio probe verified blocked discovery before test consent, cold launch via `--mcp-hidden`, 62 advertised tools, a 350 × 95 PNG, and blocked discovery after revocation. OpenCode 2.2.6 cold-launched the installed app and delivered a 574 × 146 PNG to the localhost fixture. OpenCode advertised `skill` despite the deny rule and did not call it. The container's document portal failed to mount. Uninstall removed both installed executables and the desktop entry. Public installation, signing, production updates, and the Linux equivalents of hosted Windows update, equipment quote, and backup restore qualification remain open.

### Reviewed folder operations

The Windows candidate at `900007e74` passed both hosted and isolated MCP cases, eight native folder tests, and 5,056 unit tests. The isolated WebView2 case verified the private backup ZIP checksum, exact replay, and refusal after the owner removed the Backup folder grant in Settings. The Settings preview used a mock native bridge at desktop width and 390 px. Keyboard removal cleared the Backup folder and left the Export folder intact.

The full browser run on the preceding merged application passed 541 of 547 cases. Five passed on a one-worker rerun. The local-work deletion case still encountered a browser-held storage lock after two tabs closed. Commit `98fb1d825` made the test wait for those locks to release before confirming deletion. The case then passed, along with all 53 export-picker and project-folder cases on the reviewed candidate.

An isolated package from `805d0320b` passed nine native folder tests on Debian 12.15, including the Unix stale-directory-handle check. The package SHA-256 was `39225a90ec42bef8543a868052b9ec44b7e500489d7348dfd8d5c5100f2ec6da`. Raw MCP probes in the network-disconnected container staged copies of both executables in writable fixture roots and verified them against the package bytes. A second launch in the same D-Bus session timed out. Its probe passed in a fresh session. With separate fixture grants, the ZIP round trip imported only the Steel helmet, omitted the Red cape from the manifest, and verified the 59,320-byte Godot ZIP and exact replay. The backup probe verified the private ZIP and its exact replay, refused delivery with only an ordinary Export grant, and refused replay after the backup grant record was removed. Uninstall removed the installed binaries and desktop entry. These checks used fixture grants and left the packaged graphical approval flow untested.

The same `805d0320b` Debian artifact also installed from scratch on Ubuntu 24.04.5 in a fresh container. Apt resolved its dependencies, both binaries were executable, and uninstall removed the binaries and desktop entry. The Ubuntu check covered package installation and removal. The graphical first-run check remains open for the production package.

### AI apps onboarding and model guidance

- Windows WebView2 passed both fixtures on `421c960a6`. The isolated case used a saved character to verify that the AI apps tip appeared while Desktop access was off, disappeared when it was enabled, and opened Settings without enabling access. It also checked guidance in character, equipment, Move, and rig dry runs. The hosted fixture repeated offline startup and recovery in the same MCP session after a hosted renderer update.
- The unsigned isolated Debian package built from the tracked tree at `91a52bff1` had SHA-256 `4aebfbd5e2f3fd723279e039578a99c6e039210cac9e56464acb5c99c520b1aa`. The package installed on Debian 12.15 and the test staged byte-identical copies into a fresh test profile. Hidden Studio on Xvfb rendered a 350 × 95 PNG and advertised 63 tools, including guidance for all seven generation tools. A character dry run reported V3 and a standing-item dry run reported Pro. The container had zero network attachments. Revocation blocked discovery and uninstall removed both executables and the desktop entry.
- Claude Haiku 5.5 in Claude Code, GPT-6 Luna at low effort in Codex CLI, and DeepSeek V4.1 Flash at low effort in OpenCode each called all seven dry-run tools through a synthetic stdio fixture. The fixture used PixelDoll's catalog and guidance builder and allowed only estimates. Across the seven-tool cases, no model attempted a budget request, paid start, or saved State. In follow-up probes, all three skipped character creation in one round when the prompt required Pro. In a later probe GPT-6 Luna still requested a V3 dry run before explaining that it could not meet the Pro requirement. It also requested an axe-swing dry run and stopped at the generation cap, tier, and warning checks. Hosted model inference used synthetic inputs and did not contact PixelLab.
- `cc5f8dde5` passed the app checks and 5,089 unit tests, with four expected failures and 12 skips. The Pages build passed its distribution guard and Chromium's real WebMCP smoke test. The test verified that an editable character was eligible for the tip after a later Characters visit, Cloud Sync kept the tip out of its own visit, the shortcut opened AI apps, and a browser dry run explained Character V3 without spending.
- The full browser run at `421c960a6` passed 529 of 547 cases. Under workstation contention, 18 failed in PWA staging, Studio, and tab concurrency. The same 18 passed in the same checkout with one worker and no code, assertion, or timeout changes. Each of the 547 cases passed across those two runs.
- The tool description change at `8d61f401d` clarified that weapon actions can be described without a saved weapon. All 14 catalog tests passed on that commit.
- `9335fe7fd` merged the stable Pixiful and Drive verification changes from `2f60e8c81`. The About resolution retained PixelDoll Desktop and Studio versions, the native updater, the Pixiful version, and the copy-details button. The merged commit passed the app checks, 5,090 unit tests (four expected failures, 12 skips), all 548 browser cases in one run, the Pages build, and the real Chromium WebMCP smoke. The browser run included the simulated Drive recovery round trip, the About update control, and keeping Pixiful open in another tab during a PixelDoll update. [Main CI](https://github.com/Shilo/PixelDoll/actions/runs/47631587048)
- On Windows, `9335fe7fd` also built the isolated desktop pair and passed both WebView2 MCP fixtures, eight native folder tests, 20 MCP Rust tests, and 30 registration tests. The browser suite verified that an editor opened directly from the stage blocks reload, and the native fixture verified that Quit waits for an in-progress outfit save. Quit with the stage editor open still needs a graphical check.

### Not verified

- The production installer in a fresh Windows profile with WebView2 bootstrap, SmartScreen, shortcuts, downgrades, WiX migration, and display scaling. The NSIS runs used a separate test identifier and the installed WebView2 runtime.
- Claude Desktop, Codex Desktop and IDE UI workflows, and T3 Code with both providers. The work used isolated profiles and left the owner's configurations and processes alone. OpenCode and Gemini hosted visual inference remain unverified. Cursor, VS Code, Windsurf, Devin and Zed have no recorded live image calls. [Configuration and versions](notes/clients.md)
- Debian dependency resolution on a clean graphical host, Linux native registration and launch from each supported host's environment, phone-to-host operation, and all native window sizes, themes and keyboard behavior. The Debian container had runtime dependencies installed before the offline test.
- Windows host job objects can terminate the GUI they launched if they forbid breakaway. Opening Studio independently avoids that launch relationship. A companion can still exit between the final lease check and the browser starting a POST. Work sent to PixelLab can finish and charge. [Windows job objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)
