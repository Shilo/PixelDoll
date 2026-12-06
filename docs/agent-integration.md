# Connect AI apps to PixelDoll

This guide describes setup for PixelDoll Desktop on Windows, macOS, and Linux, plus browser assistants through WebMCP. For recorded results by client and platform, see the [desktop research and verification notes](research/2026-11-29-desktop-mcp/README.md).

For the complete current tool catalog and the proposed tools for zero-click workflows, see [MCP autonomy](architecture/mcp-autonomy.md).

## Register the local MCP server

Install PixelDoll and open **Settings > AI apps**. Select **Add** beside the app you want to set up, or choose **Set up** for manual instructions and turn on **Allow AI apps to access PixelDoll**. Restart the client. While access is on, programs running under your sign-in can use the companion to read and edit the local library. AI providers may receive tool results. Approve PixelLab spending in Studio or turn on **Auto-approve future requests** to approve future desktop requests up to your chosen daily limit. [Desktop installation](user-guide.md#use-pixeldoll-desktop-with-ai-apps)

For manual setup, register a **stdio** server named `pixeldoll` in the configuration the client actually uses. Copy the installed companion's absolute path from **Set up** and use an empty argument list. Pass the path as a single value and leave credentials out of the command and config. Windows paths in JSON require escaped backslashes.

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

To start from an image on desktop, check whether `create_character` lists `referenceZip`. Put a ZIP containing a single front-facing `reference.png` in the **Approved folder**. Use a PNG up to 256 × 256 px and 8 MB. Pass the ZIP filename and its SHA-256 as `referenceZip: { "fileName": "knight.zip", "archiveSha256": "<64 lowercase hexadecimal characters>" }`. Run with `dryRun: true` first. PixelDoll fits the image to the character frame, which is 80 px at the default body size. The quote shows the prepared dimensions and any resizing. Use the same checksum for the approved start. PixelDoll checks it against the ZIP again before preparing the paid request.

To choose and review the image yourself, ask the assistant to use `prepare_character_reference`. In Studio, choose the image, review the thumbnail, name, and estimate, and choose **Create** when ready.

For a large character, `inspect_character` provides a `pagination` entry for each incomplete list. Use its section name and `nextOffset` to continue. If an individual entry is split, use `entry.nextPart` to retrieve its remaining JSON fragments in order before advancing to the next entry.

To save a frame as a State, open the editable character and call `capture_state` with its ID, a saved Move or State ID, the zero-based index into `inspect_character`’s `playback` array, and a new State name. To render that pose first, pass the playback entry’s `cell` to `render_frames`. Capture uses the saved body artwork, selects the new State in Studio, and costs no PixelLab generations. The result includes the saved State ID and source cell. If a reply is lost, retry with the same name and inspect any matching State before choosing another name.

To start a Move from a saved pose, pass `startFrom` with the source `clip` ID and a `cell` from its reported playback to `add_move`. For a State with one cell, use `0`. For Standing, omit `startFrom`. Run a dry run first and pass its `quote` as `expectedQuote` when starting the approved work. If the source changes, run a fresh dry run and review the new quote.

Use `edit_identity` to change a saved name or Export ID on the open character. Pass `itemId` for an item, or `clipId` for a Move or State. With both omitted, the edit applies to the character. The result reports the effective name and Export ID. An edit with `changed: false` adds no undo step. Check `warnings` for character Export IDs already used in the library.

Inspect the open character and read `history.undo` or `history.redo` for the next step and its label. Pass that `stepId` as `expectedStepId` to `undo` or `redo` so a newer edit cannot change what the call applies. When `history.busy` is true, wait for the current step to finish saving. Inspect the history again after any step change or renderer reload.

Use `set_item_handedness` to set `twoHanded` on a saved held Wardrobe item. Copy the demo first if you want to edit its items. The result reports the confirmed setting, whether it was saved, and items unequipped from the visible outfit. If another character opens before confirmation, the setting is returned as `null`. Repeating the same setting adds no history step. Read `twoHanded` under `inspect_character.items` for the current setting.

Use `set_item_follow` with the open saved character's `characterId`, an accepted and fitted Wardrobe `itemId`, and a `mode`. Use `category` to inherit the category's behavior, `off` to hide the item where coverage is missing, `move` to follow its joint position, or `turn` to also follow the joint's angle. Choosing the category default also clears the override. Read `follow` in `inspect_character.items` and `inspect_item` for the effective `mode`, `categoryDefault`, `joint`, and `override` of an editable follow rule. A `null` override inherits the category default. When the whole `follow` field is `null`, the item has no editable rule. The edit reports `changed` and confirms `saved` against the stored setting. If the character switches before confirmation, `follow` is `null`. Repeating the same setting adds no history step.

Call `adjust_item_layer_order` with a saved item, clip and facing to see the overlapping layers that Studio can move it past. Repeat the same context with `step: "forward"` or `step: "backward"` and the returned `revision` as `expectedRevision`. The edit applies to the item's category. Pass `onlyFacing: true` when the edit should apply only in the selected facing. The result names the playback frame and facing where the change is visible. For an edit across all facings, that facing can differ from the one you requested. Use the open character's history to undo it.

Use `list_trash` to find a recoverable entry. Follow `nextOffset` for more entries. For an entry with kind `character`, pass its Trash entry ID as `trashId` to `restore_character_from_trash`. Use the returned `characterId` to open the restored character. If the reply is lost and the entry disappears from Trash, check `list_characters`. When the previous ID was occupied, the restored copy has a new name and ID.

Use `trash_character` with a saved character ID to move that character and its drafts to Trash. Save the returned `trashId` for restoration. When Cloud Sync is connected, use Studio to move the character to Trash and review the synced deletion there. If local Trash is full, restore an entry before trying again.

For a Wardrobe item, Move, State, or saved outfit, use `restore_asset_from_trash` with the entry's `trashId` and its `projectId` as `characterId`. A State appears under kind `move`. Restore the character first if it is also in Trash, then look up the asset entry again. Restoring an outfit reconciles it with the current Wardrobe, so inspect it afterward if items or palettes have since changed.

To move one saved Wardrobe item to Trash, open its character and call `trash_wardrobe_item` with its `characterId` and `itemId` from `inspect_character`. Use the returned `trashId` with `restore_asset_from_trash` to recover it. This requires space in local Trash and Cloud Sync disconnected. Review an item with dependent variants in Studio.

Use `trash_clip` to move one saved Move or State to Trash. Pass the open `characterId` and the ID from `moves` in `inspect_character` as `clipId`. The library must have Cloud Sync disconnected and space in local Trash. Standing and poses required by Wardrobe items are protected. Use the returned `trashId` to restore the clip.

Use `trash_outfit` with the open `characterId` and a saved `outfitId` from `inspect_character`. This removes the saved outfit while keeping the character's current look. The library must have Cloud Sync disconnected and space in local Trash. Recover it with `restore_asset_from_trash`.

Use `set_play_role` with the open character, a Play mode action, and a saved Move or State ID. Pass an empty `clipId` to restore Automatic for that action. Check `saved` in the result. The `playRoles` section of `inspect_character` shows the same playable candidates and facings that feed engine exports. Candidates with `derivedFrom` are generated fallbacks. Use a saved ID from `moves` when selecting a clip.

Read `mountSeatOffsets` in `inspect_character` for the open character's facings and any additional saved offsets carried into engine exports. Use `set_mount_seat` with whole-pixel offsets for one facing. Positive values move the seat right and down. Set `x` and `y` to zero to restore Automatic.

For saved rig readiness, read `inspect_character.rigSetup`. `hasMeasuredRig` means Studio recognizes sufficient saved poses to reconnect the rig without measuring it again. `hasRegistration` reports whether a registration is saved. `standingReference` identifies the default standing clip when Studio can resolve one, and `rigReferences` lists candidate clips for directions that lack saved standing originals. `moves[].unposedDirections` marks views Studio saved without poses for later repair. Bundled demos return `rigSetup: null`.

For paid rig setup, open the saved character and call `setup_character_rig` with `dryRun: true`. When Studio needs a standing reference, choose `standingClipId` from `inspect_character` section `rigReferences`. Supply `appearance` if there is no usable saved description. Review the quote and its warnings, obtain spending approval, then start with the same inputs plus `expectedQuote` and a fresh UUID v4 `requestId`. Follow the receipt with `get_activity`. After a lost response, repeat the exact request and ID to recover the receipt. A stopped setup can be reviewed in Studio, where resuming it requires fresh approval.

Ask `export_character` for an editable PNG + JSON ZIP, or pass an `engine` such as `godot`, `unity` or `phaser` for a target-specific ZIP. Pass a saved `outfitId` from `inspect_character` to export just that look without changing what the character is wearing. PixelDoll reports when it requests the download. Check the desktop download location for the archive. `recovery_started` means PixelDoll offered an artwork-only recovery ZIP.

Pass `options` to choose the contents of one ZIP. Set `includeEditable: false` to omit the editable PixelDoll project, `dressedCharacterSheets: true` to include composited looks, or `mirroredFrames: true` to pack a separate sheet row for each mirrored facing. Omit `mirroredFrames` to use Settings > Export. Set `directionStrips: true` for horizontal strips in PNG + JSON exports. When you specify `engine: "generic"` and omit `directionStrips`, the export uses Settings > Export. Omit both fields for PNG + JSON without strips. RPG Maker packages use their own facing layout and omit the separate dressed sheets. These choices leave Studio preferences intact. Include the same options when recovering a folder export by request ID. A `recovery_saved` or `recovery_started` result contains source artwork for recovery.

On desktop with a supported save picker, pass `delivery: "picker"` to confirm a ZIP save to a file the user selects. `share_media` uses the same save flow for a transparent PNG or animated GIF. A confirmed save reports the filename and byte count after the file write closes.

For a game folder the user already linked in Studio, call `get_project_folder` for the open character. On a supported connection, pass the same `characterId` and exact `linkedAt` to `plan_project_folder_publish` when listed. The read-only preview uses the last saved outfit, current Play choices, and export settings. It returns counts by file action and up to 50 relative paths, with conflicts first. `unsaved` means Studio still has edits to save. `reconnect` means the owner needs to grant access again in Studio.

On Desktop MCP and in the Studio assistant, safe previews with `ready` or `unchanged` return a `planId`. WebMCP and the developer console return the preview only. When the user wants to publish, call `publish_project_folder` from the same session with that ID and the same `characterId` and `linkedAt`. The plan expires after five minutes and is consumed when accepted for a publish attempt. Publish verifies the saved inputs, the folder link and access, and the disk and ownership plan before writing the files with the previewed export time. Use a fresh preview on `stale_plan` or after canceling an accepted attempt. The user reviews conflicts and approves any replacements in **Settings > Export > Project folder**.

When `export_character` lists `delivery: "folder"`, the owner can choose an **Export folder** in **Settings > AI apps**. Folder delivery writes and reads back a ZIP of up to 64 MiB, then returns the filename, byte count, and SHA-256. If the name is already in use, PixelDoll adds a number and returns the name it used. The folder's filesystem must support hard links for publishing without overwrites. Removing access prevents exports that have yet to start writing.

When folder export also lists `requestId`, pass a fresh UUID v4 with an explicit `characterId`. PixelDoll includes the ID in the filename. If the reply is lost, repeat the same arguments and ID under the same folder grant to verify the existing ZIP and recover its receipt with `replayed: true`. If the ZIP was removed, changed, or interrupted before publication, check the folder before starting a new export with a fresh ID.

`import_local_character` imports one character ZIP and returns its new library ID. If **Settings > AI apps** offers **Approved folder**, the owner can choose a folder and the agent can pass a ZIP's `fileName` from that folder without a picker while permission is active. If permission expires, use **Reconnect folder**. Removing access waits for an import already saving and prevents later imports from using that grant.

On desktop builds that use the native folder chooser for intake, choose the folder again if it becomes unavailable. Native intake reads ZIPs directly inside the approved folder. It leaves the files in place and keeps its approval separate from the export folder.

Call `inspect_local_character_zip` to get the checksum and Wardrobe item IDs. Pass `nextItemOffset` as `itemOffset` to inspect more items. To import just some items, pass the checksum as `archiveSha256` and their IDs as `itemIds` to `import_local_character`. Use an empty list for a body-only import.

For a PixelLab ZIP with a State list, inspection also reports State names and compatibility against the returned standing State. Pass your preferred `standingStateId` to another inspection if you want to change the standing artwork. Then pass the returned `archiveSha256` and a `selection` with `standingStateId`, `moveStateIds`, and `poseStateIds` to `import_local_character`. Include the standing State's ID in `moveStateIds` to bring in its own Moves. Folder imports report the saved clips and items and any import warnings. Omitting `fileName` opens the existing picker.

For a folder import, pass a fresh UUID v4 as `requestId` with `fileName` and `archiveSha256`. If the reply is lost, repeat the same arguments, including the order of any lists, to recover the original character ID and review. The reply includes `replayed: true` when it recovers a completed import. Use a fresh ID for another intentional copy. Without a request ID, each call imports another copy.

`list_pixellab_characters` browses the connected account. `import_pixellab_character` creates a local entry from a PixelLab ID or creator link, and `link_pixellab_character` verifies a match against a saved character before linking. These tools do not generate artwork.

For shared wardrobe items, page through `list_shared_items`, call `preview_shared_item`, and check the worn result with `render_frames`. Use `keep_shared_item` for the same candidate, with the fit acknowledgment if needed. For generated Try On looks, price the preview with `create_item_variations`, inspect the results, then price and finish the chosen candidate with `finish_item_variation`. Use `accept_try_on_candidate` to keep a completed result without another charge.

To restore a library backup, call `preview_library_backup` and review the proposed additions. If the tool lists `fileName`, pass the name of a backup ZIP directly in the **Approved folder**. The preview includes `archiveSha256` for the bytes it reviewed. Omit `fileName` to choose the ZIP in the picker.

Give `restore_library_backup` the returned plan ID within five minutes in the same client session. It adds characters from the preview without overwriting existing characters. If you remove, replace, or lose access to the approved folder before saving, reconnect or choose the folder and preview again.

Where the save picker is supported, call `export_library_backup` with no arguments to ask the user to confirm a save. For unattended backups, the owner chooses a **Backup folder** in **Settings → AI apps**. That choice lets connected AI apps save the full private library, including archived data, to that folder without a prompt each time. It requires its own approval, including when the owner chooses the same location as another approved folder.

If discovery lists folder delivery, call `export_library_backup` with `delivery: "folder"` and a fresh UUID v4 `requestId`. PixelDoll saves a new ZIP up to 64 MiB and returns its filename, size, SHA-256, character count, and whether any data was omitted. Repeat the same arguments to verify and recover the first saved backup, even if the library has changed. A verified retry returns `replayed: true`. Use a fresh ID for a new snapshot. If access was removed or the saved file is missing or changed, check the folder and its approval before starting a new backup.

For paid work, connect PixelLab in PixelDoll. Ask for a `dryRun` estimate, then have the AI app call `request_budget` with the proposed generations and purpose. Review the reason and cap in PixelDoll on the host. The AI app can check the approval with `get_activity`. When it starts approved work, keep the returned `activityId` and use `get_activity` to follow the job and receipt. PixelLab account charges are separate from your AI app subscription.

The seven generation tools return `modelGuidance` with their dry-run data. It explains the PixelLab route for this job and its tradeoffs. `add_move` lists model frame counts for the current canvas and source. `create_item_variations` lists the models and counts the request can use, with prices for the requested count where available. Frame counts describe model limits, and a dry run still validates the complete request. Keep the resolved default unless a different model fits the user's intent. Price any change before requesting approval, and retain the new `expectedQuote` where the tool requires it. Use Studio for paid State or Look generation. `capture_state` saves an existing frame locally for free.

A desktop budget belongs to the requesting AI app's MCP connection. If the app uses one connection for several chats, those chats share the budget. MCP gives PixelDoll no trusted chat identity within that connection.

For `pose_equipment`, call with `dryRun: true` to review Studio's offer for the saved item and Move. The estimate uses current saved coverage and excludes verified batches Studio can keep. Review the priced directions, methods, minimum tier, unposed views, and warnings. For a new paid start, use the same inputs with the returned `expectedQuote`, a fresh UUID v4 `requestId`, and spending approval. Pass `acceptWarnings: true` if you accept the pose warnings in that quote. If the quote is stale, run a fresh dry run and review the new offer. Use `get_activity` to follow the receipt.

Have the client generate a random v4 UUID for `requestId` before any paid start and retain it with the exact tool arguments. If it loses its connection, it can call `get_activity` with the original activity ID, or repeat that exact request and UUID to recover the retained receipt. A paid request already sent can finish or charge. If neither recovery identifier is available, check **Activity** in PixelDoll before asking for new work. Follow-up requests with a different ID can start new paid work and need a current budget.

Use `cancel_operation` with the Activity ID from the same connection. Before the first provider request, a confirmed cancellation returns `canceled: true` and `providerRequestSent: false`. If the operation already relied on cached provider work and has sent no request of its own, `cancel_operation` refuses the stop. Once a request has started, `remainingSubmissionsStopped: true` and `providerRequestSent: true` confirm a saved stop of further submissions. Submitted jobs can still finish and charge, and their results remain available. A manual budget keeps its debit after submission. Automatic approval settles against known usage and uses the operation's estimate when usage is uncertain.

If PixelDoll blocks further requests but cannot confirm the saved stop during the call, it makes another attempt when the operation finishes in the same Studio session. Check `get_activity` or replay the original paid request with its exact arguments and request ID to recover a saved stop. A previously sent request queued for retry can still appear queued after a confirmed stop. Its further submissions are blocked.

When `get_activity` shows a stopped Move or equipment run, its details indicate whether the latest attempt ended after saving partial results, jobs are still pending, Studio is waiting for a repair decision, or a charge remains uncertain. A `null` job or charge status means the available records do not establish that status. Follow `nextAction` before starting another paid attempt.

The connection that started a stopped Move can call `review_stopped_move` with its `characterId` and `activityId` once its jobs have settled. The summary lists eligible cached body frames, quality warnings, and any remaining joint checks. Pass a listed `direction` to see the frames and follow `nextFrameOffset` for more. If the returned `reviewId` changes between pages, start the review again. Pass the reviewed ID to `keep_stopped_move` to save only the eligible body frames without another provider request. A body replacement clears fitted equipment on the affected facings. The original charge information stays on the receipt. Repeat the same review ID and operation on that connection to recover a confirmed save. If the operation saved a different review, the tool returns `already_saved`. Use Studio to run any remaining joint checks.

The same connection can review a settled `pose_equipment` receipt in the `stopped`, `failed`, or `unknown` state. `savedCoverage` gives current counts for each facing priced on that receipt, or for a single priced `direction` if supplied. Omit `frameOffset` for equipment. Verified frames have a current provenance link to a job from this receipt. Saved frames with unverified origin may include work from this run if the queue records were pruned. Missing frames lack recorded coverage or saved layer cells. `inconsistentLayerRows` means all frame indices have coverage and layer cells but a layer row still differs from the Move's frame count. A `null` coverage means the saved target or facing is unavailable. Use `inspect_item` with the returned `characterId`, `itemId`, and `moveId` (as `move`) to see the item, or `render_frames` to see it in an outfit. The review reads saved coverage and charge evidence. Use Studio to review recovery options before approving any additional generation.

`retainedCompletedPosts` counts retained POST records in state `done` for the entire equipment activity, even when `direction` narrows `savedCoverage`. `withSavedItemProvenance` counts records that match provenance still on the exact target item, including replaced sources. `withoutMatchingSavedItemProvenance` counts the rest, including when the target item is unavailable. Use these counts only to compare retained records with saved item provenance. Pixel coverage, output validity, recoverability, exact price, and spending approval require separate evidence. Queue cleanup can reduce the counts.

A new MCP connection, such as a client restart, does not own work an earlier connection started, so `cancel_operation`, `review_stopped_move`, `keep_stopped_move`, and `dismiss_stopped_move` refuse it. `get_activity` with that `activityId` shows `ownedByThisConnection: false`. Call `request_operation_control` with its `activityId` and `characterId` to ask the user in PixelDoll to move that one operation to the current connection. The call waits for the answer. Approval grants no budget and sends no provider request. The earlier budget stays expired, and the receipt keeps its charge history and request ID replay. Keeping cached frames is free. Buying the unfinished work is a new paid start that needs `request_budget` and a new `requestId`.

The connection that started a stopped Move or equipment run can call `dismiss_stopped_move` with its `characterId` and `activityId` once its jobs have settled. Dismissal keeps saved results and the paid receipt. Original cached equipment results may disappear after dismissal. It refuses while a repair decision or another queued Move is waiting. Repeat the same dismissal on that connection to recover a confirmed result.

After dismissing a stopped equipment run, a new `pose_equipment` start creates a separate purchase using a fresh quote of the saved state, a fresh request ID, and current spending approval. Review the earlier receipt before approving it. Earlier uncertain charges can still apply, and PixelLab can charge the new request for work whose results were never saved or could not be verified. An exact replay with the original arguments and ID returns the earlier receipt.

For tools that accept an omitted `requestId`, PixelDoll deduplicates identical arguments across connections. Review the original receipt in **Activity**, then supply a new random v4 UUID if you intend to buy the same work again.

If PixelDoll reports a damaged receipt, check **Activity** for the original job and charge before asking for new work. PixelDoll retains the request key to prevent duplicate submission and keeps queue records when it cannot reconcile their charges.

Tools that draw sheets report `imageDelivery` in the first result block. Desktop MCP returns at most the first PNG within its 100 KiB result cap. `delivered` means every sheet arrived, `partial` means some did, and `nextImageIndex` names the next page to request with otherwise identical arguments. `omitted` with reason `size_limit` includes a `retry` request for the same target with a lower `scale`, fewer `frames`, or fewer `directions`. A matching `candidateId` on `accept_move` or `accept_draft` confirms the candidate and PixelDoll's automated checks, not a visual review. Report that you saw the art only after a sheet was delivered.

Export results report `delivery`. `verified` means PixelDoll confirmed a picker or approved-folder write and returns its `filename` and `sizeBytes`, plus `sha256` for folder writes. `started` means a browser download only began, so tell the user to check their downloads instead of reporting a saved file. `package: "recovery"` marks a ZIP with recovered artwork only.

If tools are missing, open a fresh client session and verify the active configuration and the absolute executable path. If the catalog appears but a call fails, check that the desktop connection is enabled. Open PixelDoll directly to check the installation, then try a free tool again. Inspect the client's MCP output if the problem persists. [Client diagnostics](research/2026-11-29-desktop-mcp/notes/clients.md#registration-isolation-and-diagnostics)

To stop all access immediately, turn off **Allow AI apps to access PixelDoll**. This ends current sessions and preserves setup. To clean up a client’s configuration, choose **Remove** for that app or delete an entry you added manually, then restart that client. [Uninstall and backup](user-guide.md#use-pixeldoll-desktop-with-ai-apps)

## Tool coverage

The desktop library lives in IndexedDB in its own webview profile. The optional remembered PixelLab key is in localStorage. ZIPs are portable copies. A linked project receives generated assets through Studio's folder publisher. Edits to published files are checked for conflicts on the next publish. To bring external artwork into your library, import it.

| What you want to do | Available tools |
| --- | --- |
| Discover and inspect | `pixeldoll_overview`, `list_characters`, `inspect_character`, `inspect_item`, `render_frames` |
| Open or copy | `open_character`, `copy_demo_character` |
| Dress and recolor | `set_outfit`, `set_color`, `set_item_handedness`, `set_item_follow`, `adjust_item_layer_order`, `apply_outfit`, `save_outfit`, `undo`, `redo` |
| Approve and follow work | `request_budget`, `get_activity`, `cancel_operation`, `request_operation_control`, `review_stopped_move`, `keep_stopped_move`, `dismiss_stopped_move` |
| Generate | `prepare_character_reference`, `create_character`, `setup_character_rig`, `create_item`, `add_move`, `pose_equipment` |
| Play mode | `set_play_role`, `set_mount_seat` |
| Organize and recover saved work | `edit_identity`, `list_trash`, `trash_character`, `trash_wardrobe_item`, `trash_clip`, `trash_outfit`, `restore_character_from_trash`, `restore_asset_from_trash` |
| Review | `accept_draft`, `discard_draft`, `cancel_draft`, `accept_move`, `discard_move` |
| Import and link | `inspect_local_character_zip`, `import_local_character`, `list_pixellab_characters`, `import_pixellab_character`, `link_pixellab_character` |
| Transfer items, Moves, and States | `export_item`, `export_move`, `import_assets_from_zip` |
| Share wardrobe items | `list_shared_items`, `preview_shared_item`, `keep_shared_item` |
| Generate and review Try On looks | `create_item_variations`, `list_try_on_candidates`, `inspect_try_on_candidate`, `finish_item_variation`, `accept_try_on_candidate` |
| Save or publish | `export_character`, `share_media`, `get_project_folder`, `plan_project_folder_publish`, `publish_project_folder` |
| Back up and restore | `export_library_backup`, `preview_library_backup`, `restore_library_backup` |

| Workflow | Integration needed |
| --- | --- |
| Import full outfits and customize directions | Use Studio to import an outfit ZIP or choose character directions and mirrors during import. |
| Expand generation | Use Studio for outfit references, paid States, and artwork repairs. |
| Organize the library and wardrobe | Use Studio to change item layer rules and to move or restore categories and Try On drafts or batches. |
| Stop and recover generation | `cancel_operation` stops unsent requests in the connection's paid operation. `cancel_draft` stops a running item draft. `dismiss_stopped_move` clears a stopped Move or equipment run after its jobs settle. Use Studio for remaining cancellation and recovery actions. |
| Manage account, storage, and permissions | Use Studio for credential setup, folder linking, conflict decisions, archived data, and permanent deletion. |

## Use your phone through the desktop host

Test a free PixelDoll tool locally before setting up the phone. Keep the Windows host awake and online. PixelDoll and its library stay on the host. The phone connects to the AI app's host session, where the PixelDoll tool calls run. Review paid requests in PixelDoll on the host.

- **Claude Remote Control.** In an eligible local Claude Code session with PixelDoll configured, run `/remote-control`. Follow the session link or scan its QR code with the Claude mobile app. Continue in that local session. [Claude Remote Control](https://code.claude.com/docs/en/remote-control)
- **Codex mobile.** On the host, enable remote access in **Settings > Connections > Control this Mac or PC** in the ChatGPT desktop app, where available. Scan the QR code, complete pairing in ChatGPT on your phone, and select the host in Codex. Use a host thread with PixelDoll configured. [Codex Remote connections](https://learn.chatgpt.com/docs/remote-connections)

## Use AI with a browser tab

Browser AI tools use the Chrome WebMCP developer preview. On a compatible Chrome build, enable **WebMCP for testing** at `chrome://flags/#enable-webmcp-testing` and relaunch Chrome. Open PixelDoll, go to **Settings > AI apps**, and turn on **Use AI with this browser tab**. Point a compatible client, such as Chrome’s example agentic extension, at that tab and try “Show me the demo character from the back.” Keep the tab open while it works. [Chrome WebMCP setup and example client](https://developer.chrome.com/docs/ai/webmcp)

The tools use this browser’s library. Approve each generation request in PixelDoll. Each approval applies only to the request shown. Turning off access or leaving the page revokes permission to send work that is still queued. A reload keeps tool access in the same tab, and a separate tab has its own setting. The first online opt-in caches the optional tools for offline use in that release. Automatic spending approval is part of desktop AI apps settings.

WebMCP preview tools return metadata to the browser assistant, with `imageDelivery.status: "omitted"` and reason `text_only_transport`. Open Studio to view the image. The current WebMCP API serializes tool results as text and has no standard way to deliver a PNG to the model. [WebMCP specification](https://webmachinelearning.github.io/webmcp/) · [Multimodal tool results proposal](https://github.com/webmachinelearning/webmcp/issues/86)

For development, `npx vite build --mode webmcp` creates `desktop/dist-webmcp/` and adds a separate `window.pixeldoll` console API. The console API has no spending grant. [Build modes](architecture/desktop-mcp.md#build-modes)

## In-app assistant groundwork

The future **Ask PixelDoll** interface can open one direct Studio tool session per chat. It can list and preview the demo without a PixelLab key. Generation uses the existing queue and approval dialog. Closing a chat cancels its pending approval and revokes its authority to send more paid requests. Submitted requests can finish, and a retained request ID and matching arguments can recover a receipt without resending.

Before offering chat in Settings, qualify a model provider's sign-in, browser and phone support, and pricing. Explain which prompts and previews reach the provider, how its chat charges work, and that PixelLab generation charges separately. Keep provider credentials out of tool input, results, and Library backups.
