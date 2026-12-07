# Desktop MCP integration

Run on Windows with WebView2, Node 24.22.1, and the installed desktop package dependencies. Build both release executables with `test-isolation` using `npm run build:isolated` from `desktop/`. The GUI uses `src-tauri/tauri.isolated.conf.json`. Point the test at the resulting executables, which can be in different directories.

```powershell
$env:PIXELDOLL_DESKTOP_TEST_GUI = '<absolute path to isolated pixeldoll.exe>'
$env:PIXELDOLL_DESKTOP_TEST_MCP = '<absolute path to isolated pixeldoll-mcp.exe>'
$env:PIXELDOLL_DESKTOP_TEST_LIVE_DIST = '<absolute path to app/dist after npm run build:pages>'
npm run test:mcp
```

The harness stages the pair in a fresh directory under ignored `desktop/target/` and sets `PIXELDOLL_DESKTOP_TEST_ROOT` for its child processes. The fake Claude executable is only a detection fixture. Registration, consent, and the WebView2 profile stay in that directory, and the harness closes its SDK clients and stops processes by their staged executable paths. The isolated build passes the fixture's debugger and proxy ports through WebView2's environment options because elevated hosts ignore browser flag overrides from the environment. [WebView2 elevated-host behavior](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5645)

The hosted case serves the Pages artifact at the root of a private loopback origin with the production permission set. It checks first-launch offline recovery, Studio loading, one-step AI app setup, quiet access changes, and a cold MCP launch from the service worker cache without the server.

The isolated Studio case covers a closed-app catalog, consent and registration, two overlapping cold client calls, PNG rendering, shared Studio state, a saved character surviving restart, and same-session recovery after forced GUI termination and renderer reload during held PNG calls. It terminates one verified fixture companion while its budget prompt is pending and checks revocation without disrupting the surviving session. It also covers denied and accepted budgets and an ambiguous generation receipt replay with one mocked POST.

Questions answered outside the window run against both protocols. On 2026-07-28, which the SDK does not speak yet, `ModernClient` in `fixture.mjs` sends raw JSON-RPC and retries `input_required` results (MRTR); on 2025-11-25, the SDK client declares form elicitation. Each approves and declines budgets and clearing Activity in its own UI, including an answer slower than Studio's two-second grace, and checks the `host` spending audit. A replayed answer is refused, a declined budget sends no provider request, and a question answered in the window first is withdrawn with `notifications/cancelled`. An app set to **Ask in PixelDoll instead** is asked in the window. A chat-mode app confirms a budget within its limits with `confirm_request`, while one over 10 gens and a permanent deletion stay in the window. The hosted case connects a synthetic key through the one-time page on 127.0.0.1, because the shell hands keys only to the hosted origin, and checks that the key never appears in an MCP message. System notifications are turned off for these checks.

The fixture checks the Godot ZIP contents and sends that archive through the desktop import dialog using a WebView2 file selection. It verifies the new character in the library and checks that the previous character stays open. The Share test substitutes a file handle in the WebView2 profile's origin-private file system for the OS destination selection, then checks the PNG and byte count after the real write closes. Set `PIXELDOLL_DESKTOP_TEST_CAPTURE` to an absolute output directory to capture the two file prompts.

The success case sends the Windows close message to the fixture Studio window and checks that it stays hidden at submission, during each poll, and after saving. It holds the first poll while terminating the submitting companion. The mocked Character V3 job then processes and completes on the fourth poll. A separate session checks one submission, all eight result downloads, the saved character, the reported charge, and receipt replay. CDP attaches to the fixture's loopback WebView2 process and fulfills only the declared PixelLab routes. The WebView2 proxy rejects network traffic.

The test uses forced termination for the interrupted call. The OS save picker, tray Quit, real client apps, and macOS/Linux remain outside this suite.

Set AGENT_JOURNEY_DEFER=1 to enable Claude ToolSearch and permit OpenCode Code Mode. The journey report records per-scenario MCP call counts, estimated text result tokens and the shares attributable to get_activity. The estimate uses UTF-8 bytes divided by four and excludes images.
