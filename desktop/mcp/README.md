# Desktop MCP bridge

The package, library, and console executable are named `pixeldoll-mcp`, `pixeldoll_mcp`, and `pixeldoll-mcp`, respectively.

```rust
use pixeldoll_mcp::{Broker, BridgeError, Call};

// Start on the GUI's Tokio runtime, after single-instance arbitration.
let broker = Broker::new()?; // Result<Broker, BridgeError>
let generation = 0; // Advance on main WebView navigation.
// The renderer supplies its registration as a serde_json::Value: { tools, instructions, profiles }.
broker.renderer_ready(generation, pixeldoll_mcp::RENDERER_ABI, Some(catalog))?;
let call = broker.next(generation).await; // Option<Call>
// Call has public String fields id, session, name and a serde_json::Value arguments field.
if let Some(call) = call {
    broker.reply(&call.id, result).await?; // result is a serde_json::Value
}
```

Wrap the broker in an `Arc` to share it across GUI commands. Keep one pending consumer of `next` to receive calls in queue order. `reply` accepts a complete MCP call result object with `content` and optional `isError`. Replies for requests that timed out or disconnected return `BridgeError::UnknownCall`. They can be discarded because the Studio job and receipt have their own lifetime.

The renderer should poll continuously and dispatch ordinary calls asynchronously. Broker control events carry `arguments: {}` and require no reply.

- `$cancel` carries the original call ID and session. Abort renderer work waiting to begin. A started paid job may still have an Activity entry and receipt.
- `$session.closed` carries a fresh ID and the closing session ID. The broker emits it when the authenticated lease closes, including abrupt process exit. Clear that session's grants and cancel its queued work.
- `$disconnected` revokes all grants after local access is disabled. Closing or re-enabling access invalidates the old consent generation.

`broker.set_enabled(enabled: bool) -> Result<(), BridgeError>` persists the explicit connection choice. Call it with `true` only after the owner opts in via the GUI. For Disconnect, call it with `false` before removing registration entries. The crate also exports `set_enabled(enabled: bool) -> Result<(), BridgeError>`, `is_enabled() -> Result<bool, BridgeError>`, and `state_directory() -> Result<PathBuf, BridgeError>` for native integration. Remove the file `enabled-v1` in that directory on uninstall. Consent survives ordinary app quit so an approved AI host can reopen the app. A missing marker means disabled.

The shell builds a GUI executable named `pixeldoll.exe` on Windows and `pixeldoll` elsewhere, installed as a sibling of the console executable. The companion invokes it directly with `--mcp-hidden`. The shell owns instance arbitration and decides how to handle a duplicate hidden launch without changing a visible window. Both binaries should run as the installing user.

The console binary uses `pixeldoll_mcp::serve_stdio().await -> Result<(), BridgeError>`. Discovery requires consent and can start the GUI hidden. After the renderer registers its catalog, the companion fetches it from the broker. The broker clears the catalog on navigation. Ship both binaries with the same IPC protocol revision (currently 7).

### Questions answered in the AI app (revision 5)

- For a client that declares MCP elicitation, the companion adds `input: { modes, resume? }` to the `Call`, read from that request's client capabilities. The broker fills in `input.client` with the client's sanitized self-reported name so Studio can apply that app's answer preference. Without the capability, `input` is absent and nothing changes.
- Studio may then reply `{ "inputRequired": { "continuation": "<uuid>", "requests": { "<key>": <elicitation/create params> } } }` instead of a result. The companion accepts it only on a call that carried `input`, with at most four questions in a mode the client declared.
- On protocol 2026-07-28 the companion returns it as an MRTR `input_required` result with the continuation as `requestState`. The client's retry becomes a new call with `input.resume = { continuation, answers }` built from `inputResponses`. On 2025-06-18 and 2025-11-25 the companion sends each question with `elicitation/create` (five-minute timeout) inside the open call, then makes the resume call itself. A failed or unreadable answer resumes as `cancel` with `reason: "unsupported"`, and a timeout as `cancel` with `reason: "timeout"`.
- Answers come only from these protocol fields, never from tool arguments. The broker refuses a resume for a continuation it did not deliver to the same session, or one already answered, and runs resumes under the five-minute interactive deadline.
- The broker remembers each continuation it delivered and whether the client answered `accept`, for 15 minutes and at most 16 per session, and forgets them when the session closes. `take_host_answer(session, continuation)` attests one accepted answer once, so native spending can require a real round trip before it counts an approval as answered in the AI app.
- On the legacy protocols the question stays open inside the client's call, so when Studio marks a reply `watch: true` the companion also sends a watch call (`input.watch = continuation`, same session and arguments). The broker accepts it only for a continuation it delivered to that session that is not yet answered, and runs it under the interactive deadline without marking the question answered. When the user answers in PixelDoll (window or notification) first, the watch replies with the call's next step and the companion sends `notifications/cancelled` for its `elicitation/create`. When the client's answer arrives first, the companion resumes and Studio replies `{ "superseded": true }` to the watch. When the client cancels the tool call, the watch is dropped, the broker cancels it in Studio, and the silent window prompt closes.
- `ListTools { client }` (revision 5) carries the client's sanitized name. The catalog marks chat-only tools with `annotations.desktop.chatConfirm`; the broker lists them (`confirm_request`) only to clients whose owner turned on **Let … confirm requests in chat**, a list the shell keeps in step with native spending (`set_chat_clients`).
- Profiles (revision 7): `ListTools` and `CatalogRevision` also carry `profile`, the companion's `--profile full|compact` launch argument, and every call's `input.profile` carries it to the broker. The broker resolves each AI app's profile as its owner's Settings choice (`set_profiles`), then the launch argument, then the registered profile table (the first `apps` entry the client's lowercased name contains, else its `default`), and writes the result into `input.profile` so Studio shapes its hints for the tools that app lists. Before a renderer registers, a compiled copy of the table applies. The catalog marks the profiles that list a tool with `annotations.desktop.list`: `both` for the core loop, `compact` for the proxies, and Full only when absent, so no profile lists a proxy beside the tools it reaches. It marks each proxy with `annotations.desktop.proxy`; a proxy call waits and names the client under the policy of the tool in its `tool` argument. Install snippets pass no `--profile`; it stays a manual override.
- Registration: on ABI 3 the renderer registers `{ tools, instructions, profiles }`; on ABI 2 it registers the bare tool array, which the broker takes as `{ tools }`. The accepted range, 2 through 3, is frozen. `tools` holds the definitions. `profiles` is `{ apps: [[name, "full"|"compact"], ...], default }`. So a newer site never empties an older binary's tool list, only invalid tools refuse a registration: the broker ignores unknown fields, skips table entries it cannot use (an unknown profile, a blank name or one over 80 characters, past the 32nd), and without a known `default` uses its compiled table and logs the error. `instructions` is the MCP server instructions text: the broker writes a valid copy (at most 2,048 bytes, no control characters but line breaks and tabs) to `instructions.md` in the private state directory, and removes it for an absent or invalid one. The broker writes it at registration and again when AI access is turned on. The companion's `initialize` reads only that file and falls back to a compiled one-line pointer to `pixeldoll_overview`, so a handshake never waits for Studio and the binary carries no text that can go stale.
- Before forwarding `request_folder_access`, the Windows companion calls `AllowSetForegroundWindow` for the authenticated GUI process, so the native folder dialog can come to the front.

## Transport and trust

- Windows rejects remote named-pipe connections and restricts the pipe DACL to the interactive logon SID. Both ends compare peer logon SIDs and the peer process image with the expected installed sibling. The Windows consent directory is `%LOCALAPPDATA%\PixelDoll MCP`, created with a per-user ACL.
- Unix uses a mode-0700 rendezvous directory, a mode-0600 socket, a listener lock and kernel peer credentials. Linux and macOS additionally verify the peer executable. The consent directory is `PixelDoll MCP` under the platform's local application data directory.
- An AI client authorizes itself by invoking the installed companion under the user's account. The installation and user account are the trust boundary. An arbitrary process with the same OS account can invoke that binary while access is enabled, and can modify user-owned files. Studio remains responsible for paid approvals, budget limits and receipts.
- The first tool call opens an authenticated lease for the companion, then each tool call uses its own connection. The broker admits up to eight leases and 16 ordinary calls. A stale lease can be renewed once after the broker proves the request never reached Studio. An ambiguous disconnect or timeout requires receipt recovery. Startup uses a 20-second connection deadline, ordinary calls a 120-second deadline, interactive file calls a five-minute deadline, and stdio writes a five-second deadline. File prompts wait up to 90 seconds for a choice within that deadline. The MCP client may set a shorter deadline. IPC frames allow 64 KiB for calls and 2 MiB for replies. [MCP stdio lifecycle](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- The GUI starts without inheriting the MCP console or stdio. On Windows the launcher requests job breakaway where allowed. If the host job forbids breakaway, a detached child can still be subject to the host's job lifetime. An independently opened GUI is outside that launch relationship. On Unix the GUI starts in its own session.
- Local diagnostics keep the last static bridge error in `last-error.log` under the private state directory once it exists. Request data, reply data, and process paths are excluded.

## Test isolation

Build both binaries with `test-isolation` (enable `pixeldoll-mcp/test-isolation` in the GUI crate) to require an existing absolute directory in `PIXELDOLL_DESKTOP_TEST_ROOT`. Consent and diagnostics live under its `mcp` subdirectory. The endpoint uses a root-derived test namespace separate from the production namespace. Production builds ignore this variable.
