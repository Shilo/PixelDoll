# Desktop MCP bridge

The package, library, and console executable are named `pixeldoll-mcp`, `pixeldoll_mcp`, and `pixeldoll-mcp`, respectively.

```rust
use pixeldoll_mcp::{Broker, BridgeError, Call};

// Start on the GUI's Tokio runtime, after single-instance arbitration.
let broker = Broker::new()?; // Result<Broker, BridgeError>
let generation = 0; // Advance on main WebView navigation.
// The renderer supplies the current catalog as a serde_json::Value.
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

The console binary uses `pixeldoll_mcp::serve_stdio().await -> Result<(), BridgeError>`. Discovery requires consent and can start the GUI hidden. After the renderer registers its catalog, the companion fetches it from the broker. The broker clears the catalog on navigation. Ship both binaries with the same IPC protocol revision (currently 3).

## Transport and trust

- Windows rejects remote named-pipe connections and restricts the pipe DACL to the interactive logon SID. Both ends compare peer logon SIDs and the peer process image with the expected installed sibling. The Windows consent directory is `%LOCALAPPDATA%\PixelDoll MCP`, created with a per-user ACL.
- Unix uses a mode-0700 rendezvous directory, a mode-0600 socket, a listener lock and kernel peer credentials. Linux and macOS additionally verify the peer executable. The consent directory is `PixelDoll MCP` under the platform's local application data directory.
- An AI client authorizes itself by invoking the installed companion under the user's account. The installation and user account are the trust boundary. An arbitrary process with the same OS account can invoke that binary while access is enabled, and can modify user-owned files. Studio remains responsible for paid approvals, budget limits and receipts.
- The first tool call opens an authenticated lease for the companion, then each tool call uses its own connection. The broker admits up to eight leases and 16 ordinary calls. A stale lease can be renewed once after the broker proves the request never reached Studio. An ambiguous disconnect or timeout requires receipt recovery. Startup uses a 20-second connection deadline, ordinary calls a 120-second deadline, interactive file calls a five-minute deadline, and stdio writes a five-second deadline. File prompts wait up to 90 seconds for a choice within that deadline. The MCP client may set a shorter deadline. IPC frames allow 64 KiB for calls and 2 MiB for replies. [MCP stdio lifecycle](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- The GUI starts without inheriting the MCP console or stdio. On Windows the launcher requests job breakaway where allowed. If the host job forbids breakaway, a detached child can still be subject to the host's job lifetime. An independently opened GUI is outside that launch relationship. On Unix the GUI starts in its own session.
- Local diagnostics keep the last static bridge error in `last-error.log` under the private state directory once it exists. Request data, reply data, and process paths are excluded.

## Test isolation

Build both binaries with `test-isolation` (enable `pixeldoll-mcp/test-isolation` in the GUI crate) to require an existing absolute directory in `PIXELDOLL_DESKTOP_TEST_ROOT`. Consent and diagnostics live under its `mcp` subdirectory. The endpoint uses a root-derived test namespace separate from the production namespace. Production builds ignore this variable.
