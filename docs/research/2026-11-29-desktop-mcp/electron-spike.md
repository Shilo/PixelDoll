# Electron MCP cold-start spike

Windows, 2026-11-29. Electron 45.5.0, Node 24.22.1, and TypeScript MCP SDK 1.32.2 used from JavaScript. Real Claude Code and Codex sessions each launched the fixture from a closed app, called its only free tool once, and identified the yellow rectangle in the top left and the blue background from the returned image. Both reported the renderer marker `pixeldoll-electron-renderer-v1`. The marker was the only text in the tool response, so the colors were absent from the prompt and text result.

| Cold run | Launcher to first tool result | Electron spawn to pipe ready | Hidden 50 ms timer / animation frame | After client exit |
| --- | ---: | ---: | ---: | --- |
| Claude Code 2.1.332, Sonnet | 1,021 ms | 128 ms | 62 ms / 0 ms | Launcher logged EOF. The hidden app logged another heartbeat 851 ms later. |
| Codex CLI 0.172.0 | 6,416 ms | 151 ms | 52 ms / 0 ms | Launcher logged no EOF. Its final app heartbeat was 1,817 ms after the result, and the process was absent at the later check. Survival was unverified. |
| MCP SDK client | 325 ms | 122 ms | 62 ms / 68 ms | Launcher logged EOF. The app logged another heartbeat 801 ms later. |

The launcher clock starts immediately before it spawns Electron, after Node module imports, and stops just before SDK response serialization. The CLI times include the client's delay before calling the tool. The Codex tool call itself took 165 ms. Frame measurements are rounded and a 0 ms value means the callback ran within the first millisecond. The browser window was invisible in all three runs. The loaded page reported `document.visibilityState === 'visible'` with initial painting enabled and background throttling disabled.

## Verified excerpts

The ignored logs are under `work/desktop-mcp/electron-spike/runs/`. Cold checks found no running copy of the spike's Electron executable or a `PixelDoll` process before either successful CLI invocation.

```text
claude-1795975795879
tool-result  elapsedMs=1021  pngBytes=374  marker=pixeldoll-electron-renderer-v1
stdout       Top-left rectangle: yellow (a golden yellow)
stdout       Rest of the image: blue (a medium royal blue)
stdin-eof    elapsedMs=2323
heartbeat    at=1795975855675  visible=false

codex-1795975795879
mcp_tool_call server=pixeldoll_test tool=render_fixture status=completed
tool-result   elapsedMs=6416  pngBytes=374  marker=pixeldoll-electron-renderer-v1
stdout        Top-left rectangle is yellow.
stdout        The rest of the image is blue.

sdk-1795975906310
Verified SDK stdio, canvas PNG and Electron heartbeat after EOF.
```

The direct SDK test checked the one-tool catalog, text and image block, PNG signature, 96 × 64 dimensions and the decoded first pixel `#ffd500ff`. It saved the 374-byte fixture PNG in the SDK run directory. The fixture paints the remainder `#004cdc`. No PixelLab calls or app test suites ran.

## Reproduction

Create a local `package.json` in the scratch directory and confirm `npm prefix` resolves there. Install `npm install -E electron@45.5.0 @modelcontextprotocol/sdk@1.32.2`. Run `node smoke.mjs` with Node 24.22.1. The smoke script resolves Electron's lazy binary install before timing, runs the SDK check, and creates fresh CLI run directories and the Claude MCP config. Use the scratch paths written to `runs/claude-run.txt` and `runs/codex-run.txt` as the CWD. Let each preceding Electron process exit before starting the next cold run.

- Claude used `claude -p --strict-mcp-config --mcp-config <run>/mcp.json --setting-sources '' --settings <run>/settings.json --no-session-persistence --permission-mode dontAsk --model sonnet --tools '' --allowedTools mcp__pixeldoll_test__render_fixture -- <prompt>`. The scratch settings file set `disableAllHooks`. This retained normal subscription authentication.
- Codex used `codex -a never exec --ignore-user-config --ignore-rules --ephemeral --skip-git-repo-check --sandbox read-only --disable shell_tool --json` with `-c` overrides for `mcp_servers.pixeldoll_test.command` (absolute Node path), `args` (absolute launcher and scratch run paths), `enabled_tools=["render_fixture"]`, and `tool_timeout_sec=60`.
- Both prompts asked for exactly one call, the marker and the colors in the returned PNG. Registration was invocation-scoped. No AI client configuration was edited or manually inspected, and authentication stayed with each CLI.

## Process ownership and limits

- Each CLI starts one Node MCP stdio process. It launches a detached Electron process with a per-run Chromium profile under scratch. The two processes communicate over a randomly named Windows pipe with a per-launch nonce and size/time bounds. The Electron main process owns a single hidden window and uses narrow preload IPC to request a canvas PNG from its renderer. The launcher sends a text block and an image block through stdio. The diagnostics contain timings and marker only.
- The fast starts had substantial outliers. An earlier Claude run exhausted its 10-second pipe wait despite an eventual ready event. One SDK run's pipe appeared 28,382 ms after the spawn log, after its then-15-second timeout. The final spike allows 45 seconds and logs app entry, Electron ready, and fixture load separately. The cause of the slow launches remains unverified.
- A run with `paintWhenInitiallyHidden: false` timed out waiting for the fixture's combined timer and animation-frame probe. The successful runs set `paintWhenInitiallyHidden: true` and `backgroundThrottling: false`, with `show: false`. Those settings proved a small canvas draw and one timer and animation-frame callback. Studio job scheduling and sustained minimized or tray behavior need separate coverage.
- The detached app has a 40-second idle deadline before the first call and 20 seconds from each accepted call. The Codex result proves image delivery through the CLI. Its missing EOF and stopped heartbeats leave shutdown behavior unresolved. Detached launch survived ordinary stdio EOF from Claude and the SDK.
- Each launcher currently owns its own app and profile. A production implementation would need a shared single-instance rendezvous and a tighter local boundary, including explicit Windows pipe ACLs and remote-client rejection. The nonce and random name are sufficient for this isolated free fixture experiment. Multi-client sharing, real Studio integration, paid tools, large PNGs, bundled size and non-Windows platforms remain unverified.

## Files

- Spike-owned scratch source: `work/desktop-mcp/electron-spike/{launcher.mjs,desktop.cjs,preload.cjs,fixture.html,fixture.js,smoke.mjs,package.json,package-lock.json}`. Dependencies, binary cache, profiles, PNG and evidence logs are in the same ignored tree. The tracked result is this file. No app source, board or commit changes.
- The first dependency install ran before the scratch manifest existed. npm selected the pre-existing project at `%USERPROFILE%` and changed `package.json`, `package-lock.json`, and `node_modules` (106 packages added, 11 removed, and 5 changed according to npm). The coordinator checked the home manifests, conventional backups, Git, and Windows previous-version availability. No pre-install copy was found. The home project remains in its post-install state. The second install verified the scratch prefix first.
