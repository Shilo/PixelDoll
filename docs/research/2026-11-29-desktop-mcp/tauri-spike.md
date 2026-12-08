# Spike A: Tauri and Rust stdio MCP

Windows experiment dated 2026-11-29. Source and local artifacts live in the ignored `work/desktop-mcp/tauri-spike/` directory. The experiment uses Tauri 2.12.7, Rust 1.100.0, and WebView2.

## Route

The console executable `pixeldoll-test-mcp.exe` advertises one free tool, `fixture_preview`, immediately over newline-delimited JSON-RPC. Its first tool call spawns the Windows GUI-subsystem sibling `pixeldoll-test-webview.exe` and gives it an isolated profile. Inherited anonymous stdin and stdout pipes carry private requests and replies. There is no listening endpoint or discovery address. The GUI uses Tauri IPC to wait for the embedded page, execute a fixed JavaScript call, and receive the reply from the expected window label and local origin.

The fixture generates a fresh UUID marker and draws a 96 × 64 PNG on a canvas. The launcher forwards the result as separate MCP text and `image/png` content blocks. Its diagnostics contain timings, process IDs, dimensions of the payload, and scheduler counters. CLI logs retain tool names, content types where reported, and the color and shape in the answer. They omit request prompts, image data, full model messages, session IDs, and credentials.

Each launcher owns its GUI child. On stdio EOF, the launcher closes the private request pipe and waits for the GUI to exit. This demonstrates one cold-launch session with a private channel. A production shared instance needs a different rendezvous and an explicit lifecycle decision. The spike uses a small JSON-RPC subset for this fixture and leaves SDK qualification open.

## Cold runs

The preflight found zero running spike launchers or GUI processes before each case. Each used a fresh WebView2 profile. Times are milliseconds from entry into the launcher process, the closest recorded point to its spawn. They exclude OS process creation before that entry. The first-result timestamp comes from immediately after the launcher flushes the MCP response. The CLI cases include model time before tool selection. The tool-call column starts at dispatch, immediately before GUI startup.

| Client | Protocol | Tools listed | Launcher entry to result | Tool call to result | Result |
| --- | --- | ---: | ---: | ---: | --- |
| Node 24.22.1 direct MCP | 2025-11-25 | 2 ms | 589 ms | 586 ms | Decoded 546-byte PNG and verified yellow and blue RGB samples. A second call returned a different webview UUID. |
| Claude Code 2.1.332 | 2025-11-25 | 7 ms | 3,516 ms | 942 ms | Tool result contained text and image. Model answered “yellow triangle” and reported a marker. Exit 0. |
| Codex CLI 0.172.0 | 2025-06-18 | 1 ms | 6,059 ms | 513 ms | Tool result contained text and image. Model answered “yellow triangle” and reported a marker. Exit 0. |

The prompt asked for the foreground color and shape without giving either answer. Text MCP content supplied the marker only. Both live CLI log summaries record marker presence by UUID pattern. The direct client additionally verifies the PNG dimensions and exact RGB values at three coordinates.

### Redacted excerpts

Claude Code, run `runs/claude-gkB69C/`

```jsonl
{"event":"init","server":"connected","tools":["mcp__pixeldoll_test__fixture_preview"]}
{"event":"tool_result","contentTypes":["text","image"]}
{"event":"result","isError":false,"foreground":"yellow triangle","markerReported":true}
{"event":"tool_result_flushed","launcherMs":3516,"details":{"base64Chars":728,"callMs":942}}
{"event":"launcher_eof","launcherMs":6201}
```

Codex, run `runs/codex-RztG2h/`

```jsonl
{"event":"item.completed","tool":"fixture_preview","status":"completed","contentTypes":["text","image"]}
{"event":"agent_message","foreground":"yellow triangle","markerReported":true}
{"event":"tool_result_flushed","launcherMs":6059,"details":{"base64Chars":728,"callMs":513}}
```

The launcher logged EOF in the direct and Claude runs. The Codex log ended after the result. The launcher and GUI had exited by the process check, and the exact Codex shutdown path remains unverified.

## Hidden scheduling

On the direct run at `runs/direct-xbKmaA/`, the native visibility query returned `false` on both responses. The page reported `document.visibilityState === "visible"`. The first sample at page age 47 ms recorded no callbacks. The second at 1,607 ms recorded 64 callbacks from a 25 ms interval and 95 animation frames. The second tool call took 2 ms. This qualifies short startup scheduling for this fixture on Windows WebView2. Long idle periods, sustained background work, PixelDoll's queue, and WebKit remain untested.

## Scope and ownership

- This Windows-only fixture tests cold stdio launch, actual webview work, image delivery, and short hidden scheduling. A shared app session, survival after host exit, interruption and reconnect, installer and updates, and larger images remain open for the challenge round.
- The ignored spike directory owns all Rust and fixture source, build artifacts, private Cargo cache, generated PNG, per-run configs, scratch profiles, and redacted logs. Temporary CLI working directories were outside the repo and removed after the commands.
- The earlier shared Cargo source cache was missing a crate example target and failed the initial build. A private cache seeded from the original compressed archives allowed a clean release build. The experiment left the shared target cache alone.
- Only this research note is outside the ignored spike directory in the worktree. The experiment made no application source or board edits, changed no client configuration, and made no PixelLab requests. The repository test suite was out of scope.

## Reproduce

Run from `work/desktop-mcp/tauri-spike/` in PowerShell. The toolchain and compressed registry cache come from the earlier Windows Tauri study. The spike keeps its Cargo home and build target separate. Copy the cached crate archives and index into `cargo-home/registry/` for the first build.

```powershell
$tools = Join-Path $env:TEMP 'pixeldoll-tauri-tools'
$env:CARGO_HOME = Join-Path $PWD 'cargo-home'
$env:RUSTUP_HOME = Join-Path $tools 'rustup'
$env:CARGO_NET_OFFLINE = 'true'
if (!(Test-Path "$env:CARGO_HOME/registry/cache")) {
    New-Item -ItemType Directory -Force "$env:CARGO_HOME/registry" | Out-Null
    Copy-Item "$tools/cargo/registry/cache","$tools/cargo/registry/index" "$env:CARGO_HOME/registry" -Recurse
}
& "$tools/cargo/bin/cargo.exe" build --release

$node = Join-Path $env:TEMP 'pixeldoll-toolchain-24.22.1-11.19.1/node_modules/node/bin/node.exe'
& $node smoke.mjs

$env:PIXELDOLL_CLAUDE_EXE = (Get-Command claude.exe).Source
& $node smoke.mjs claude

$codexPackage = Join-Path $env:APPDATA 'npm/node_modules/@openai/codex'
$env:PIXELDOLL_CODEX_EXE = (Get-ChildItem $codexPackage -Recurse -Filter codex.exe |
    Select-Object -First 1 -ExpandProperty FullName)
& $node smoke.mjs codex
```

The harness invokes `claude -p` and `codex exec` directly from individual temporary directories outside the repository. Claude gets per-run strict MCP configuration, restricted mode, empty settings sources, hook disabling, no built-in tools, the exact free tool allowlist, and no session persistence. Codex gets the command, arguments, and exact enabled tool via per-run overrides, with user configuration and rules skipped, an ephemeral session, read-only sandbox, and shell, web search, hooks, apps, and plugins disabled. The installed clients handle their own authentication.
