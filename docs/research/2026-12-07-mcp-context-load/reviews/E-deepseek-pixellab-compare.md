# PixelDoll vs PixelLab MCP: tool counts, capability mix and a defensible target

Read-only research. Checkout `feat/desktop-mcp` at the working tree of `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-87b7a577-bc80b7b3978ee7c3`. No repository files were changed and no PixelLab call, test, build or server was run. Counts come from the published PixelLab guide fetched on 2026-12-07, the PixelDoll catalog in `app/src/studio/automation/catalog.json`, and public repositories fetched the same day.

## Headline

- PixelLab's official MCP server documents **157 tools**, not 155. The marketing page says "over 120", so the public numbers are inconsistent, but the auto-generated tool guide is the exact list.
- PixelDoll has **136** tools. Per user-level capability that is **11.3**, PixelLab is **10.5**. PixelDoll is not unusually tool-heavy for what it covers; it is unusually **flat** and unusually heavy in lifecycle and app plumbing.
- PixelLab is bigger in **breadth** (tilesets, maps, rooms, music, fonts, sandbox, images, chat). PixelDoll spends its budget on **depth inside one workflow** (dress, animate, review, recover, sync, export) plus desktop state.
- The binding problem is not the 136th tool. It is that all 136 are visible at session start, against Anthropic's 30 to 50 guidance. Full autonomy does not require that.

## 1. PixelLab's official MCP server

### 1.1 What exists

| Item                 | Finding                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Transport            | Hosted HTTP at `https://api.pixellab.ai/mcp`, bearer API token. Nothing to install.                                                            |
| Server               | The November 2026 live probe identified PixelLab MCP Server 0.2.0.                                                                             |
| Tool count           | **157** unique tool entries in the tool guide (`#### \`name\`` headings), generated 2026-12-07 00:46 from FastMCP tool definitions.            |
| Marketing claim      | "Over 120 tools" on `/mcp`; "pretty much everything pixellab.ai can do"                                                                        |
| Previous measurement | Live `tools/list` returned **107** tools on 2026-11-06, so the surface grew by about 47% in a month.                                           |
| Grouping             | Flat. One `tools/list`. No toolsets, profiles, regions, meta-tools or progressive discovery documented; the only scoping is the URL and token. |
| Documentation        | A 248 KB assistant guide (up from 199,718 bytes on 2026-11-07), plus seven MCP resources with engine recipes.                                  |

Sources: <https://api.pixellab.ai/mcp/docs>, <https://www.pixellab.ai/mcp>, <https://github.com/pixellab-code/pixellab-mcp>, and the local prior probes in `docs/research/deep-paperdoll-provider-2026-11-06.md` and `docs/research/pixellab/pixellab_current_capabilities_2026-10.md`.

The local Motion Lab is a development-only **client** of this server (`app/src/ui/motion-lab/mcp.ts`); it does not add or wrap PixelLab tools.

### 1.2 How the 157 split by capability

| Capability                                   | Tools | Examples                                                                                                                                                        |
| -------------------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loose images, editing and conversion         |    28 | `create_image_pro_flash`, `inpaint_image`, `edit_image`, `image_to_pixelart`, `reduce_colors`, `animate_image`, `animate_with_skeleton_v3`, `estimate_skeleton` |
| Objects and props                            |    19 | `create_8_direction_object`, `animate_object`, `create_object_state`, `expand_object_to_8_directions`, map-object place/move/remove                             |
| Tilesets (top-down, sidescroller, isometric) |    12 | `create_topdown_tileset`, `create_sidescroller_tileset`, `create_isometric_tile`, each with get/list/delete                                                     |
| Music and sound effects                      |    13 | `create_music`, `make_music_loop`, `create_sound_effect`, rename/list/delete                                                                                    |
| Sandbox / Game Builder                       |    12 | `sandbox_create_session`, `sandbox_bash`, `sandbox_write`, `sandbox_playtest`, `sandbox_deploy_worker`                                                          |
| Characters and animation                     |     9 | `create_character`, `create_character_state`, `animate_character`, `get_character`, `character_equipment`                                                       |
| Maps                                         |     9 | `create_map`, `edit_map`, `view_map`, `place_map_tiles`, `inpaint_map`                                                                                          |
| Projects and library admin                   |    11 | `add_to_project`, `manage_project`, `rename_asset`, `manage_state`, `export_asset`, `mirror_animation`                                                          |
| UI and fonts                                 |     8 | `create_ui_asset`, `create_ui_states`, `create_font`                                                                                                            |
| Portrait and talking characters              |     7 | `create_portrait_character`, `create_vocal_animation`, `create_talking_gif`, `get_lip_sync`                                                                     |
| Tiles Pro and building kits                  |     7 | `create_tiles_pro`, `create_path_tiles`, `create_building_kit`                                                                                                  |
| Chat and agents                              |     6 | `chat_send_message`, `agent_list`, `agent_talk`                                                                                                                 |
| Rooms                                        |     5 | `create_room`, `cut_out_room_furniture`                                                                                                                         |
| Workbench and save                           |     3 | `pixelart_workbench`, `vfx_workbench`, `save_to_asset`                                                                                                          |
| Jobs, help, account                          |     8 | `list_jobs`, `wait_for_jobs`, `cancel_job`, `search_help`, `get_balance`, `get_upload_url`                                                                      |

**157 / 15 capability groups = 10.5 tools per capability.**

### 1.3 Response style and agent guidance

| Area          | Behavior                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Async work    | Every creation tool returns a job or asset ID at once; the matching `get_*` polls status. `wait_for_jobs` blocks up to about 240 s, `list_jobs` and `cancel_job` manage the queue.                                                                                                                                                                                 |
| Images        | `get_character` returns rotation URLs, a preview by default (`include_preview: true`), and download routes for a ZIP of all states or a spritesheet ZIP with layout JSON. Inputs accept base64, but the guide tells agents to prefer URLs because "clients truncate long base64". Inline pixels are available through `pixelart_workbench(argv=["inspect", ...])`. |
| Sizes         | The guide alone is 248 KB. A prior live test found an inline PNG truncated at 40,020 base64 characters (`docs/research/tools/pixellab_pip/...`).                                                                                                                                                                                                                   |
| Cost          | Descriptions carry explicit generation bands per size and per mode, and failed jobs are free. `get_pro_flash_capabilities`, the first custom-skeleton call and `character_equipment(estimate=true)` quote before spending.                                                                                                                                         |
| Guidance      | "You never have to name a tool", queue animations immediately after character creation, use `search_help` instead of guessing, report problems with `agent_feedback`, and read the Godot/Unity/Python resources. It does not ask for approval, budgets or confirmation; the token is the only gate.                                                                |
| Consolidation | One `character_equipment` tool covers show, make, wear, take off, remove, rename, recolour, fit hair, dress animation and take apart via an `action` enum. But list/get/delete quartets exist per asset type, and the sandbox alone is 12 tools.                                                                                                                   |

PixelLab is therefore **not** a model of leanness. It is a broad product exposed flat, with one good mega-tool and several per-type CRUD families.

## 2. PixelDoll by capability

### 2.1 Where the 136 go

| Capability                | Tools | What they cover                                                                                                                 |
| ------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------- |
| Orient and browse         |     7 | overview, list, inspect character/item, render frames/play, set view                                                            |
| Create and build          |    10 | create body, reference picker, rig, enhance, demo copy, State create/continue/capture, body edit, joint fit                     |
| Dress and wardrobe        |    24 | item create, wear/outfit/color, layer rules, slots, handedness, follow, seat, play role, item edit/repair, Try On, shared items |
| Moves and animation       |     2 | add/redraw Move, pose equipment                                                                                                 |
| Review and accept         |    14 | per-type review/accept/delete for State, move, item draft, item fix, appearance edit, plus stopped-work review                  |
| Organize and edit frames  |    20 | 8 Trash tools, identity, undo/redo, frame resize, directions, frame import/replace/restore, pixel read/write, joints            |
| Export, import and share  |    13 | character/item/move/frame exports, local ZIP import, import plan, media share, PixelLab library import/link                     |
| Sync, publish and backup  |    22 | Cloud Sync (9), project folder (6), GitHub/team (3), backups (4)                                                                |
| Run, spend and recover    |    11 | activity, tab handoff, budget, in-chat confirm, cancel, control, retry/review, queue resume                                     |
| App, account and settings |    13 | account status, cost estimate, preferences (4), Studio open, release notes, update, key connect/disconnect, problem report      |

**136 / 12 capability groups = 11.3 tools per capability.**

### 2.2 The real outlier: lifecycle and plumbing

About **42 of 136 (31%)** tools do not create or change art at all. They exist because the object has states, the app has a queue, the user has a library, or the desktop shell owns folder access.

| Reason the tool exists           | Tools | Names                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | ----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-object Trash and recovery    |     8 | `list_trash`, 4 trash verbs, `restore_character_from_trash`, `restore_asset_from_trash`, `delete_trash_entry`                                                                                                                                                                                                 |
| Per-object review and acceptance |    14 | `review_new_state`, `accept_new_state`, `delete_new_state`, `accept_draft`, `delete_draft`, `cancel_draft`, `accept_new_move`, `delete_new_move`, `review_item_fix`, `accept_or_delete_item_fix`, `review_appearance_edit`, `accept_or_delete_appearance_edit`, `review_stopped_move`, `resolve_stopped_move` |
| Queue, spend and approvals       |    11 | `get_activity`, `delete_finished_activity`, `request_budget`, `confirm_request`, `cancel_operation`, `request_operation_control`, `review_paid_attempt`, `choose_paid_option`, `delete_failed_character`, `resume_queue`, `request_tab_handoff`                                                               |
| Studio UI state                  |     3 | `open_character`, `open_studio`, `set_view`                                                                                                                                                                                                                                                                   |
| Desktop folders and shell        |     2 | `request_folder_access`, `request_project_folder`                                                                                                                                                                                                                                                             |
| Preferences and app maintenance  |     4 | `get_preferences`, `set_preferences`, `reset_preferences_or_delete_suggestions`, `edit_or_delete_prompt_suggestions`                                                                                                                                                                                          |

Many are justified: paid work, deletion and folder access need consent, and Studio offers those states. But each is a separate top-level verb an agent must discriminate, and most of the review/trash families differ only by object type. That is the cheapest place to merge, because the user-level outcome ("review this result", "remove this thing") is identical.

### 2.3 Why PixelLab can be leaner here

PixelLab has no local library, no drafts, no Trash, no budgets, no approvals, no folders, no sync and no Studio state. Its lifecycle is generic: one `get_*`, one `list_*`, one `delete_*` per asset type. It also keeps all state server-side, so it never needs tab handoff, queue resume or a renderer view.

That explains most of the count gap per capability. It does not explain why PixelDoll exposes all of it at once.

## 3. Other large servers and their tools-per-capability ratios

| Server               | Total tools | User-facing capabilities |                                       Tools/capability | Discovery mechanism                                                                                                                                      |
| -------------------- | ----------: | -----------------------: | -----------------------------------------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub MCP Server    |        ~101 |              24 toolsets |                ~4.2 total; ~9 in the 5-toolset default | Static toolsets by CLI flag, env, header or URL; **dynamic toolsets** expose only `enable_toolset`, `list_available_toolsets`, `get_toolset_tools` first |
| Supabase MCP         |         ~38 |        10 feature groups |                                                   ~3.8 | URL `features=` groups, project scoping, `read_only`; groups on by default except Storage                                                                |
| Playwright MCP       |          72 |                 1 domain | 24 in the default core, 72 with all 7 capability packs | Opt-in `--caps` packs (vision, devtools, storage, network, pdf, testing, config)                                                                         |
| Cloudflare Code Mode |           2 |  1 API, 2,500+ endpoints |                                                      2 | `search()` over the OpenAPI spec, then `execute()` in a sandbox; about 1,000 tokens fixed                                                                |
| PixelLab             |         157 |                       15 |                                                   10.5 | None; flat list and a 248 KB guide                                                                                                                       |
| PixelDoll            |         136 |                       12 |                                                   11.3 | None; flat list, one overview and next-step hints                                                                                                        |

Sources: <https://github.com/github/github-mcp-server> (README and `docs/server-configuration.md`), <https://supabase.com/mcp>, <https://github.com/microsoft/playwright-mcp>, <https://blog.cloudflare.com/code-mode-mcp/>.

The pattern across the leaner servers is consistent: **separate the catalog from the session**. Either ship a small default group and let the agent enable more, or expose search/execute meta-tools and keep the catalog out of context. PixelDoll and PixelLab are the two in this sample that put everything in the prompt.

Two cautions:

1. Supabase and GitHub are not generation products. Their operations are mostly independent CRUD, which consolidates cleanly. PixelDoll's creation tools carry large option sets, and merging them without pruning fields can cost more than it saves. Prior measurement: `enhance_prompt` alone is 7.6 KB because it copies other tools' enums.
2. Cloudflare's 2-tool model requires a code sandbox in the client or server. PixelDoll cannot assume that, so its equivalent is toolsets plus a small set of discovery tools, not a single `execute`.

## 4. Target counts under the owner's goals

Binding goals: keep every feature and full autonomy, optimize only context and cognitive load, show only high-level tools first, let high-level tools run several former operations server-side, and let results name the next call.

### 4.1 Targets

| Surface                        | Target |                                    Range | Rationale                                                                                                                                                     |
| ------------------------------ | -----: | ---------------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First session, default visible | **14** |                             **10 to 16** | Under Anthropic's 30 to 50 comfort zone with room for a second server; about 7 to 8K tokens versus 41K today; enough to complete a first character end to end |
| First session, hard ceiling    |     20 |                                 16 to 24 | Above this the agent starts confusing verbs; 20 tools is the measured PixelDoll core subset at 10.8K tokens                                                   |
| Steady state after discovery   |     30 |                                 24 to 40 | One or two toolsets enabled plus discovery tools                                                                                                              |
| Full surface, all capabilities | **85** |                             **75 to 95** | About 6 to 8 tools per capability, matching GitHub's default density and 25 to 45% below today, without dropping features                                     |
| Absolute ceiling               |    100 | 100 to 120 only if no merges are allowed | VS Code's 128-tool cap leaves no headroom above about 120 for other servers                                                                                   |
| Full surface, discovery tools  | 2 to 3 |                                   2 to 3 | `list_capabilities`/`search_tools` plus `enable_toolset`; results return names, one-line purposes and the next call, not full schemas                         |

If the owner rejects consolidation and wants all 136 definitions preserved, the count can stay at 136. In that case the requirement becomes: **never expose more than 16 at session start**, and publish 4 to 6 toolsets plus 2 discovery tools. The count is a proxy; the load-bearing number is tools visible before the task starts.

### 4.2 What the first 14 should be

A coherent first-session set that still covers the whole product through server-side chains and `next` hints:

1. `pixeldoll_overview` (guide plus discovery)
2. `list_characters`
3. `inspect_character` (absorbs `inspect_item` by kind)
4. `render_frames` (absorbs render play)
5. `create_character` (absorbs enhance, reference, rig as options or steps)
6. `open_character` (or fold into inspect)
7. `dress` (one verb over wear item/outfit/color/edit slot, with an action)
8. `add_move` (absorbs pose equipment)
9. `review_result` (one verb over State, Move, draft, item fix, appearance edit)
10. `organize` (one verb over trash, restore, identity, undo)
11. `export_character` (absorbs item/move/frame exports)
12. `get_activity` (absorbs paused queue and failed work)
13. `request_budget` (absorbs confirm, estimate costs)
14. `get_account_status` (absorbs connection state and settings summary)

Everything else becomes a toolset reached through `list_capabilities`: Sync, Publish/folders, Import/share, Frame editing, Backups, Preferences, App maintenance.

### 4.3 Merges with the best return

| Merge                 | From |                                                              To | Saves |
| --------------------- | ---: | --------------------------------------------------------------: | ----: |
| Review by result kind |   14 | 2 (`review_result`, `decide_result`) plus `review_stopped_move` |   ~11 |
| Trash by kind         |    8 |                  3 (`list_trash`, `trash`, `restore_or_delete`) |    ~5 |
| Per-object export     |    5 |                                                   1 with `kind` |    ~4 |
| Per-object import     |    4 |                               2 (`plan_import`, `apply_import`) |    ~2 |
| Preferences           |    4 |                               2 (get, set/reset with an action) |    ~2 |
| Studio view and open  |    3 |                                  1 `open_character` with `view` |    ~2 |
| Item layer settings   |    5 |                                    1 `edit_item` with an action |    ~4 |

These are behavior-preserving at the user level and match what `character_equipment` already does in PixelLab with its 11-value action.

### 4.4 Answer to the owner's question

"Why does PixelDoll need nearly as many tools as PixelLab?" It does not need to **show** as many. PixelDoll's total is proportionate to its capability count, but its exposure is flat, and a third of the catalog is lifecycle, safety and desktop plumbing rather than art. PixelLab has the same flat-exposure problem with a larger and broader catalog. The defensible position is 14 visible tools, 85 total definitions, and every former operation reachable within one or two hops.

## Open questions this research could not settle

- A live PixelLab `tools/list` was not run (out of scope), so 157 is the published guide count, not a fresh wire measurement. The guide is auto-generated from deployed definitions, but gated or undocumented tools could shift it by a few.
- PixelLab's wire schema sizes were not measured. Only its 248 KB prose guide was, so the comparison of total context cost is a floor, not an exact figure.
- No PixelDoll code was changed, so the target counts are a design recommendation, not a measured result of a refactor.
