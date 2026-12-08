# PixelDoll desktop registration

Depend on `pixeldoll-registration = { path = "../registration" }` (adjust the relative path as needed). Import `pixeldoll_registration::Registration`.

- `Registration::new(installed_launcher: PathBuf, state_directory: PathBuf) -> Registration` takes the stable absolute launcher path and a private per-user state directory dedicated to registration. Supply the same state path from the shell and uninstall mode. Adding setup requires the launcher. Cleanup also works after the launcher has been removed.
- `detect(&self) -> Vec<ClientRow>` is read-only. Each row has `id`, `name`, `status` (`ready | connected | manual | conflict | error`), `managed` for tracked setup, and optional `detailCode`. The `connected` value describes an exact owned config entry, without checking the live client.
- `add_client(id)` and `remove_client(id)` each return one outcome for the selected app. Adding requires an eligible detected target. Removing attempts every active ownership record for that app and reports a failure if any profile still needs attention. Call `detect()` afterward for the complete client list. Each outcome flattens the row and adds `changed` and `recoveryAvailable`.
- `unregister(&self) -> Result<(), &'static str>` cleans all active ownership records for uninstall, including clients and profiles no longer detected. It succeeds only when every outcome is Ready.
- `setup(&self, client_id: &str) -> Option<String>` returns a snippet to merge into the selected client's configuration. It changes no files. OpenCode has a separate snippet for each major version.
- `recovery(&self) -> Vec<RecoveryStatus>` reports known targets and their first pre-write backup paths (when an original file existed). Backups are for explicit recovery. Remove edits the current file.

Run the methods on a blocking thread. They perform synchronous filesystem I/O and launch no client programs. Treat detail codes as localization keys.

For shell fixture mode, call `.with_test_root(root: PathBuf)` on the result of `new`. This bypasses all profile and executable discovery outside that root. Fixture inputs are `root/home`, `root/appdata`, `root/localappdata`, `root/xdg/config` (Linux), `root/xdg/data` (Linux), and `root/bin` (the fixture PATH). The launcher and state directory must both be strictly under the absolute fixture root. Fixture directories and targets must have no symlink or reparse ancestors. Pass the dedicated `PIXELDOLL_DESKTOP_TEST_ROOT` value from the shell only when its fixture feature is active.

## Client selection

| Rows | Automatic target or Copy setup rule |
| --- | --- |
| Claude Code and Codex | The default user files `~/.claude.json` and `~/.codex/config.toml`. The latter is shared by Codex CLI, Desktop, and IDE. Environment overrides produce Copy setup so the user can choose the effective profile. |
| Claude Desktop | The single identified user profile. The library recognizes the standard roaming profile and Windows `Claude-3p`, packaged roaming, and `Claude-Data` candidates. Several candidates, or a package whose config has no known location, require the user to open its active config and use Copy setup. |
| T3 Code | Copy setup uses the native `mcpServers` format in the local environment's `<t3-home>/userdata/settings.json` on versions that support T3 environment MCP. The default environment path is `~/.t3/userdata/settings.json`. Default providers can also use the shared Claude Code and Codex user targets. Use the provider's effective profile when choosing a provider-specific snippet. |
| OpenCode | A single existing global `opencode.json` or `opencode.jsonc` with the v2 layout can be updated under `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`. A v1 file can survive an upgrade, so v1 and ambiguous layouts offer both versioned Copy setup snippets. |
| Cursor and Gemini CLI | `~/.cursor/mcp.json` and `~/.gemini/settings.json`. |
| VS Code | Copy setup provides the native Copilot format because file and executable discovery cannot identify the active Copilot host or harness. An unambiguous editor Local harness can still use its existing default-profile `mcp.json`. |
| Zed | Default `Zed/settings.json` under Windows roaming app data or `zed/settings.json` under the Unix config directory. |
| Windsurf / Devin Desktop | Automatic registration requires an installed legacy Windsurf client with its existing `~/.codeium/windsurf/mcp_config.json` and no Devin profile evidence. Devin Local Copy setup uses the documented `mcpServers` format. Merge it into the active user MCP config. Local 3.6 and later use `mcp_config.json` in `%APPDATA%/devin` on Windows and `~/.config/devin` on Unix. Older versions use the main `config.json`. |

Terminal output, subshells, and provider configuration commands are unnecessary for discovery. Discovery uses installation and profile signals. It cannot establish which settings a running host, remote provider, or custom workspace actually loaded.

Choose Copy setup based on the client version and the effective profile. The templates follow the published formats for [OpenCode v1](https://github.com/anomalyco/opencode/blob/v1.2.24/packages/web/src/content/docs/mcp-servers.mdx), [OpenCode v2](https://opencode.ai/docs/mcp-servers/), and [the native Copilot and editor Local harnesses](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).

The native T3 and Devin Local snippets use the installed companion's local executable path. [T3 Code environment settings](https://github.com/pingdotgg/t3code/blob/be0e8a5f1658/docs/user/tools.md) · [Devin Local MCP configuration](https://docs.devin.ai/cli/extensibility/mcp/configuration)

Backups and ownership journals live under `state_directory/registration-v1`. The journal records the exact value and the original byte insertion. An identical entry pasted by a user is still their entry. Remove deletes a tracked value from the latest config and leaves a valid empty config when PixelDoll originally created the file. A change to the value itself requires manual cleanup. An interrupted replacement is recognized only when its current bytes match one of the recorded transaction endpoints.

An initial backup failure can be retried against newer config bytes if the first backup never completed. Once made, that backup is kept for explicit recovery. Exact backups can include unrelated settings from the target file. PixelDoll does not read client authentication stores and sends Claude Code configs with known inline authentication fields to Copy setup. If an owned Claude Code entry is later found in a config with one of those fields, remove the `pixeldoll` entry in the client config and retry Disconnect or uninstall. PixelDoll can then clear its ownership record without writing that config.

PixelDoll serializes its own writers, stages the replacement beside the config, and rechecks the original bytes immediately before replacement. File creation uses a no-clobber operation. Windows holds ancestor directory handles that deny delete sharing and rechecks the target through a handle that denies in-place writes. Windows replacement still requires delete sharing, so an external rename can swap in a different file after the final check. Unix path and identity checks also leave a window before rename. These are best-effort checks, and neither platform provides compare-and-swap here.

On Windows, replacement of an existing config or ownership journal gives `ReplaceFileW` a backup path under a private `.pixeldoll-recovery-*` directory beside the target. If a failed replacement displaced the target, PixelDoll moves the actual displaced file back only while the destination is vacant. If a successful replacement displaced different bytes than PixelDoll reviewed, it reports an `interrupted_update` conflict and attempts one atomic restoration only if the active file still matches PixelDoll's staged bytes. A writer that renames the active file after the restoration check can still have its version displaced. PixelDoll preserves those bytes in a separate private recovery directory and leaves the first writer's restored version active. It makes no second restoration attempt.

Look beside the affected config or journal for retained files under `.pixeldoll-recovery-*/<original filename>`. These files are separate from the first backup reported by `recovery()`. Compare the retained files and the active file before recovering manually. [Windows replacement behavior](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)
