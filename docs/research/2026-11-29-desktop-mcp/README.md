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

The production build and its distribution guard passed before changes with Node 24.22.1 and npm 11.19.1. The full snapshot is in the worktree at `work/desktop-mcp/web-before.json`. It contains raw and gzip sizes, SHA-256, startup references, and the complete service-worker inventory.

| Measure | Baseline |
| --- | ---: |
| Output files | 260 |
| Raw output bytes | 10,668,004 |
| PWA inventory entries | 183 |
| Required precache entries | 172 |
| HTML source and link references | 17 |

An unchanged second build had the same normalized file paths, exact raw size for each file, and required and optional PWA inventories. The build UUID changed content hashes through the import graph. Total gzip size differed by 34 bytes (6,479,638 and 6,479,604 bytes). Compare raw bytes and normalized inventories for growth, and report gzip against this measured variation.

The Pages baseline has no active WebMCP integration. The separately maintained feature at `3661262e5` is the browser automation baseline. Preserve that adapter in a feature-enabled build while keeping the default web graph free of both it and the desktop code. [WebMCP notes](notes/webmcp.md) · [Repository notes](notes/repository.md)

## Research notes

- [Earlier desktop session](notes/prior-session.md)
- [Board overlap](notes/board.md)
- [Client registration](notes/clients.md)

## Decision

Pending the competing cold-start spikes and their independent challenge.
