# Connect AI apps to PixelDoll

This guide describes the Windows desktop preview's setup. For recorded results by client and platform, see the [desktop research and verification notes](research/2026-11-29-desktop-mcp/README.md).

## Register the local MCP server

Install PixelDoll and open **Settings > Appearance > Connect AI apps**. Select **Connect** to enable access and register eligible clients. Use **Enable access and copy setup** when a client needs manual configuration. While access is on, programs running under your sign-in on this device can use the companion to read and edit the local library. AI apps may send tool results, including previews, to their providers. PixelLab spending requires a budget you approve in PixelDoll. Settings changes may take a new client session or a reload. [Desktop installation](user-guide.md#use-the-windows-desktop-app-with-ai-apps)

For manual setup, register a **stdio** server named `pixeldoll` in the configuration the client actually uses. Set its command to the absolute path of the installed `pixeldoll-mcp.exe`, alongside `pixeldoll.exe`, with an empty argument list. Pass the path as a single value. JSON strings require escaped backslashes, as in `"C:\\Path To\\PixelDoll\\pixeldoll-mcp.exe"`. Leave credentials out of the command and config.

In the examples below, replace `EXE` with that path. Merge the new entry into the existing configuration.

| Client | Manual setup |
| --- | --- |
| Claude Code | `claude mcp add --transport stdio --scope user pixeldoll -- "EXE"`. Start a new session and check `/mcp`. [Claude Code MCP](https://code.claude.com/docs/en/mcp) |
| Claude Desktop | Add `"pixeldoll": {"command":"EXE","args":[]}` under `mcpServers` in the active `claude_desktop_config.json`. Use the installed client's settings to identify the file, then fully quit and reopen Claude Desktop. [Claude Desktop local MCP](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| Codex CLI, desktop, and IDE | `codex mcp add pixeldoll -- "EXE"` writes `[mcp_servers.pixeldoll]` to the shared Codex config, normally `~/.codex/config.toml`. Use a fresh CLI invocation or reload MCP in the desktop app or IDE. [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) |
| T3 Code | In the native MCP settings, merge the copied `mcpServers.pixeldoll` entry into `<t3-home>/userdata/settings.json`, then start a fresh thread. The Claude Code and Codex provider configurations are also supported on the machine running each provider. Use one route for the thread. [T3 MCP configuration](https://github.com/pingdotgg/t3code/blob/be0e8a5f1658/docs/user/tools.md) |
| OpenCode | In the active `opencode.json` or `.jsonc`, add `"pixeldoll": {"type":"local","command":["EXE"],"codemode":false}` under `mcp.servers` for v2 so tools can return images directly. For v1, add `"pixeldoll": {"type":"local","command":["EXE"],"enabled":true}` under `mcp`. [OpenCode v2](https://opencode.ai/docs/mcp-servers/) · [OpenCode v1](https://github.com/anomalyco/opencode/blob/dev/services/site/src/docs/v1/content/mcp-servers.mdx) |

For Cursor, VS Code and Copilot, Gemini CLI, Windsurf, or Zed, use the setup offered by PixelDoll or consult the researched paths and config formats. For Devin Local 3.6 or later, merge the copied entry into `mcpServers` in `%APPDATA%\devin\mcp_config.json`. [Client registration reference](research/2026-11-29-desktop-mcp/notes/clients.md#registration-isolation-and-diagnostics) · [Devin Local MCP configuration](https://docs.devin.ai/cli/extensibility/mcp/configuration)

## Use the tools

Ask the client to call `pixeldoll_overview`, `list_characters`, then `render_frames` for a small preview. These operations use the local desktop library and need no PixelLab key. Continue listing with `nextCursor` if there are more characters. Use `imageIndex` to fetch another preview page with the same arguments. If a page is too large to return, request fewer frames or directions, or a smaller scale. For item review, inspect the draft and pass the returned `candidateId` with the review decision.

For a large character, `inspect_character` provides a `pagination` entry for each incomplete list. Use its section name and `nextOffset` to continue. If an individual entry is split, use `entry.nextPart` to retrieve its remaining JSON fragments in order before advancing to the next entry.

Ask `export_character` for an editable PNG + JSON ZIP, or pass an `engine` such as `godot`, `unity` or `phaser` for a target-specific ZIP. PixelDoll reports when it requests the download. Check the desktop download location for the archive. `recovery_started` means PixelDoll offered an artwork-only recovery ZIP.

For paid work, connect PixelLab in PixelDoll. Ask for a `dryRun` estimate, then have the AI app call `request_budget` with the proposed generations and purpose. Review the reason and cap in PixelDoll on the host. The AI app can check the approval with `get_activity`. When it starts approved work, keep the returned `activityId` and use `get_activity` to follow the job and receipt. PixelLab account charges are separate from your AI app subscription.

Have the client generate a random v4 UUID for `requestId` before any paid start and retain it with the exact tool arguments. If it loses its connection, it can call `get_activity` with the original activity ID, or repeat that exact request and UUID to recover the retained receipt. A paid request already sent can finish or charge. If neither recovery identifier is available, check **Activity** in PixelDoll before asking for new work. Follow-up requests with a different ID can start new paid work and need a current budget.

If PixelDoll reports a damaged receipt, check **Activity** for the original job and charge before asking for new work. PixelDoll retains the request key to prevent duplicate submission and keeps queue records when it cannot reconcile their charges.

If tools are missing, open a fresh client session and verify the active configuration and the absolute executable path. If the catalog appears but a call fails, check that the desktop connection is enabled. Open PixelDoll directly to check the installation, then try a free tool again. Inspect the client's MCP output if the problem persists. [Client diagnostics](research/2026-11-29-desktop-mcp/notes/clients.md#registration-isolation-and-diagnostics)

To remove access, select **Disconnect** in PixelDoll and remove manual entries from the clients where you added them. Reload the affected clients. [Uninstall and backup](user-guide.md#use-the-windows-desktop-app-with-ai-apps)

## Tool coverage

The tools cover library discovery, previews, dressing, ordinary draft and move review, text-based generation, and character ZIP downloads. The desktop library lives in IndexedDB in its own webview profile. A ZIP is a portable copy. A linked project receives generated assets through Studio's folder publisher.

| What you want to do | Available tools |
| --- | --- |
| Discover and inspect | `pixeldoll_overview`, `list_characters`, `inspect_character`, `inspect_item`, `render_frames` |
| Open or copy | `open_character`, `copy_demo_character` |
| Dress and recolor | `set_outfit`, `set_color`, `apply_outfit`, `save_outfit`, `undo`, `redo` |
| Approve and follow work | `request_budget`, `get_activity` |
| Generate | `create_character`, `create_item`, `add_move`, `pose_equipment` |
| Review | `accept_draft`, `discard_draft`, `cancel_draft`, `accept_move`, `discard_move` |
| Download ZIP | `export_character` |

| Workflow | Integration needed |
| --- | --- |
| Import and link | Reuse Studio's verified PixelLab import and link checks. For a local archive, let the user select one file and pass an opaque selection ID to the tool. Validate and preview the import before saving. |
| Try On | List compatible shared assets and generated candidates separately. Return fit warnings and image evidence. Bind adoption and any paid finishing step to the exact reviewed candidate. |
| Deliver assets | Add a confirmed save result for ZIP and Share media. For project folders, publish only to an existing user-granted link and return the publisher's conflict status. Keep linking and overwrite review in Studio. |
| Expand generation | Add reference images and rig setup first. Reuse Studio's eligibility and pricing for model choices, States, repairs, and variation workflows. |
| Library maintenance | Prioritize backup and restore preview. Keep credential setup, permission grants, and permanent deletion in Studio. |

## Use your phone through the desktop host

Test a free PixelDoll tool locally before setting up the phone. Keep the Windows host awake and online. PixelDoll and its library stay on the host. The phone connects to the AI app's host session, where the PixelDoll tool calls run. Review paid requests in PixelDoll on the host.

- **Claude Remote Control.** In an eligible local Claude Code session with PixelDoll configured, run `/remote-control`. Follow the session link or scan its QR code with the Claude mobile app. Continue in that local session. [Claude Remote Control](https://code.claude.com/docs/en/remote-control)
- **Codex mobile.** On the host, enable remote access in **Settings > Connections > Control this Mac or PC** in the ChatGPT desktop app, where available. Scan the QR code, complete pairing in ChatGPT on your phone, and select the host in Codex. Use a host thread with PixelDoll configured. [Codex Remote connections](https://learn.chatgpt.com/docs/remote-connections)

## Optional browser automation build

The `webmcp` Vite mode is for browser automation development. From `app/`, build it with `npx vite build --mode webmcp`. It targets `desktop/dist-webmcp/` and includes the WebMCP adapter and the `window.pixeldoll` script interface. WebMCP discovery requires a compatible browser. The default `pixeldoll.app` and PWA builds exclude these adapters. [Build modes](architecture/desktop-mcp.md#build-modes)
