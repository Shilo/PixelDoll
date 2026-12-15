# PixelDoll MCP context-load review

**Scope:** read-only review of `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-87b7a577-bc80b7b3978ee7c3` plus public documentation. No files in the repository were changed.

**Headline:** The concern is **real, but concentrated in specific clients**. PixelDoll's tool catalog costs about **41,000 tokens** up front (136 tools, 182 KB). Claude Code and current Cursor defer or lazily load MCP tools and are fine. Claude Desktop, Codex, OpenCode with `codemode:false`, and VS Code in fully connected setups pay the full cost or hit a hard cap today. The 256 KiB catalog ceiling will start rejecting catalog registration (and therefore `tools/list`) at roughly 195 tools at the current average size, and PixelDoll neither paginates `tools/list` nor emits `list_changed`. At the same time, PixelDoll's **response** discipline is unusually good: results are capped at 100 KiB, inspections paginate, and images are opt-in and capped. The main fixes should target the up-front catalog, not the handlers.

---

## Part 1: What the evidence says (2025 to 2026)

### 1.1 Tool count and selection accuracy

| Claim                                                                  | Evidence                                                                                                                                                                                         | Strength                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Selection accuracy degrades beyond **30 to 50** loaded tools           | Anthropic's tool search docs: "Claude's ability to pick the right tool degrades once you exceed 30-50 available tools." The same threshold is repeated in the Claude Agent SDK tool search page. | Primary vendor guidance, production-tested |
| 50 tools cost roughly 10K to 20K tokens                                | Claude Code tool search page: "50 tools can use 10-20K tokens." Anthropic's API page cites about 55K tokens for a typical multi-server setup before work starts.                                 | Primary vendor measurement                 |
| Retrieval roughly triples selection accuracy on a stress benchmark     | RAG-MCP (arXiv 2505.03275): **13.62% to 43.13%** selection accuracy, over 50% fewer prompt tokens. Small benchmark, single setup.                                                                | Preprint, directional only                 |
| Selection failure modes are wrong tool, wrong parameters, missed tools | Anthropic "Writing effective tools for agents": overlapping or vague tools distract agents; consolidating multi-step work and namespacing help.                                                  | Primary vendor guidance                    |

There is no universal "N tools is safe" number. The load-bearing figure is Anthropic's **30 to 50** guidance, and PixelDoll is roughly 3 to 4 times past it. PixelDoll partly compensates with strong namespacing, one entry point (`pixeldoll_overview`), next-step hints, and rich descriptions, but at 136 tools the model still has to discriminate among many similar verbs (`create_item`, `create_try_on_looks`, `import_local_character`, `setup_character_rig`, `create_character`).

### 1.2 What major clients actually do

| Client                        | Deferral / search                                                                                                                                                                                        | Documented count limit                                                                                                                                                                  | What 136 PixelDoll tools mean                                                                                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code**               | Tool search is **on by default** for MCP tools. Only tool names and server instructions load at session start; up to 5 matching definitions load on demand. `ENABLE_TOOL_SEARCH=false` loads everything. | "No fixed per-server tool cap"; 10,000 deferred tools supported. Tool descriptions and server instructions are cut at **4,096 chars** (16,384 for tools loaded through search).         | Fine by default. Without search (disabled, older model, some gateways) it pays about 42K tokens. PixelDoll's longest description is 1,095 chars and instructions are 2,023 bytes, so the cut never applies.                                       |
| **Claude Desktop**            | No deferral documented in the local MCP guide; Anthropic's engineering guidance still describes most clients loading all definitions up front.                                                           | No documented per-server cap.                                                                                                                                                           | Pays the full 42K tokens on every request. This is the clearest context-cost case.                                                                                                                                                                |
| **Codex CLI / desktop / IDE** | No tool search documented for MCP. It reads `instructions` and applies server-wide guidance.                                                                                                             | No per-server cap documented. Has `enabled_tools` and `disabled_tools` allow/deny lists and a per-tool `output_token_limit`.                                                            | Pays the full catalog. Codex recommends the **first 512 characters of `instructions` be self-contained**, which PixelDoll currently misses (paid-work rule starts around char 600).                                                               |
| **OpenCode**                  | **Code Mode is the default**: MCP tools are exposed through an `execute` sandbox, so their schemas are not all placed in the model's tool list. Setting `codemode:false` exposes them directly.          | No count cap. Docs warn MCP tools consume context and recommend enabling only what is needed.                                                                                           | Fine with Code Mode. PixelDoll's own install guide recommends `codemode:false` so images return directly, which opts the user into the full 42K-token list.                                                                                       |
| **Cursor**                    | Current Cursor loads MCP tool descriptions from files on demand ("dynamic context discovery", Jan 2026), reporting a **46.9%** reduction in total agent tokens on MCP-using runs.                        | Older builds had a practical **40-tool** cap (Cursor forum, secondary source); current docs describe on-demand loading instead.                                                         | Current builds are fine. Older 40-tool builds silently lose 96 PixelDoll tools.                                                                                                                                                                   |
| **VS Code / Copilot**         | Tool search exists for some models, but not reliably for BYOK/custom endpoint models.                                                                                                                    | **Hard 128 tools per request** for those paths; `chat.copilot.virtualTools.threshold` defaults to 128 and is the documented way to go beyond it. VS Code logs "sending 128 of N tools". | **Hard break for fully connected setups**: up to 135 tools are listed when folder, Cloud Sync, GitHub, and chat confirmation are all enabled (about 115 on a default desktop). Either way the cap is close, and fully connected users lose tools. |
| **T3 Code**                   | Uses provider configurations (Claude Code or Codex), so it inherits the row above.                                                                                                                       | Inherits.                                                                                                                                                                               | Claude Code route is fine; Codex route pays the full list.                                                                                                                                                                                        |

Sources: Claude Code MCP and env docs, Anthropic tool search docs, Codex MCP docs, OpenCode MCP docs, Cursor blog, VS Code AI settings and issue #347754, Claude Desktop local MCP guide.

### 1.3 MCP specification features that help

From the MCP tools spec (2026-07-28 revision, plus 2025-06-18 for the same core features):

- **`tools/list` pagination** (`cursor` / `nextCursor`). Legal and useful, but most clients concatenate every page before prompting, so pagination protects transport and catalog size, **not** model context.
- **`notifications/tools/list_changed`** with the `tools.listChanged` capability. Essential for PixelDoll because its catalog changes when folder access, Cloud Sync, GitHub, or chat confirmation is enabled. Pagination without `list_changed` still leaves clients with a stale list.
- **Server `instructions`**: the spec's server-wide guidance channel. Codex reads it; OpenCode injects it into the system prompt; Claude Code counts it against its 4,096-character cap.
- **`outputSchema` / `structuredContent`**: useful for typed clients, but adds schema bytes to every definition. PixelDoll's docs already defer this, correctly for now.
- **`annotations`** (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`): client approval UX, not a context reduction. Custom hints outside the spec are ignored by standard clients.
- **Deterministic tool order**: the 2026-07-28 spec recommends it for prompt-cache hits. PixelDoll already has it.

### 1.4 Patterns that reduce context without losing capability

| Pattern                                           | What it does                                                                                                                                                                 | Evidence                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Progressive discovery**                         | Keep the up-front set small; load tool definitions on demand.                                                                                                                | Anthropic tool search, Claude Code, Cursor dynamic context discovery            |
| **Meta-tools** (`search_tools`, then `call_tool`) | One or two tools stay listed; the rest are discoverable by query and callable by name. Anthropic suggests a `detail` parameter (name only, name + description, full schema). | Anthropic "Code execution with MCP", Nov 2025                                   |
| **Toolsets / profiles**                           | Ship a small default set per client or task, with an explicit way to unlock all.                                                                                             | Anthropic 30 to 50 guidance; VS Code virtual tools                              |
| **Consolidation**                                 | Fewer tools with an `action` or `kind` parameter when the operations are genuinely one workflow.                                                                             | Anthropic "Writing effective tools"                                             |
| **Bounded responses**                             | Pagination, summaries, references, images only on request.                                                                                                                   | Anthropic "Writing effective tools"; Claude Code's 25K-token default output cap |
| **Actionable but short errors**                   | A typed error plus one next step, not a transcript.                                                                                                                          | Anthropic tool guidance; PixelDoll already does this                            |

Two cautions from the evidence:

1. **Consolidation can increase size.** Merging N tools into one tool with the union of all fields usually produces a mega-schema that costs more than the tools it replaced. Consolidate behavior, then prune fields.
2. **Meta-tools move the cost, they do not remove it.** Search results and the chosen schema still enter context. The win is that only the relevant 3 to 5 schemas do.

---

## Part 2: PixelDoll as built today

### 2.1 Measurement setup

Measured on the working tree on Dec 7, 2026. The checkout is **mid-merge**: `git status` shows a `t3/mcp-enhance-prompt-tool` merge with staged catalog changes and unresolved conflicts in two docs. The catalog changed during the review; the current file is 136 tools and 182 KB, while HEAD is 136 tools and 176.8 KB. All numbers below are the **current working tree**, not a released commit. Token counts use `tiktoken` `cl100k_base`, a proxy for Claude's tokenizer; expect roughly plus or minus 10%, and treat bytes/4 as the upper bound.

### 2.2 `tools/list` cost

| Measure                                                                                            |       Bytes | Tokens (cl100k) |
| -------------------------------------------------------------------------------------------------- | ----------: | --------------: |
| Catalog JSON, minified (what Studio hands the broker)                                              |     182,225 |          40,743 |
| Approximate wire `tools/list` (rmcp shape, with `_meta`)                                           | **185,523** |      **41,857** |
| 20-tool core subset (overview, list/inspect, create/dress/animate/render/export, budget, activity) |      42,940 |          10,810 |
| Largest 15 tools combined                                                                          |      54,032 |          12,463 |

Breakdown of the wire payload:

| Part                                               |   Bytes | Tokens | Share |
| -------------------------------------------------- | ------: | -----: | ----: |
| `inputSchema` (560 properties, 4 average per tool) | 103,712 | 24,062 | 57.5% |
| `description`                                      |  45,482 |  9,237 | 22.1% |
| Standard `annotations`                             |   9,590 |  2,398 |  5.7% |
| Custom `_meta` hints (`pixeldoll.app/...`)         |  11,378 |  2,858 |  6.8% |
| Names and titles                                   |   6,525 |  1,269 |  3.0% |
| JSON structure and envelope                        |   8,836 |  2,033 |  4.9% |

Per tool: mean 308 tokens, median 234 tokens. Dropping `title` and the custom `_meta` hints alone saves **4,246 tokens (10.1%)** with no capability loss.

**Largest 15 definitions** (wire bytes, tokens, description bytes, schema bytes):

| Tool                     | Bytes | Tokens | Description | Schema |
| ------------------------ | ----: | -----: | ----------: | -----: |
| `enhance_prompt`         | 7,579 |  1,768 |         646 |  6,678 |
| `add_move`               | 5,985 |  1,374 |       1,095 |  4,649 |
| `create_character`       | 4,190 |  1,002 |         440 |  3,492 |
| `export_character`       | 3,624 |    811 |         779 |  2,587 |
| `create_state`           | 3,500 |    802 |         930 |  2,313 |
| `create_item`            | 3,414 |    770 |         634 |  2,532 |
| `render_frames`          | 3,150 |    703 |         683 |  2,215 |
| `pose_equipment`         | 3,123 |    717 |         832 |  2,038 |
| `import_local_character` | 3,036 |    727 |         526 |  2,235 |
| `render_play_sequence`   | 2,865 |    715 |         419 |  2,177 |
| `edit_appearance`        | 2,794 |    658 |         522 |  1,998 |
| `inspect_character`      | 2,764 |    589 |         662 |  1,842 |
| `create_try_on_looks`    | 2,751 |    634 |         561 |  1,927 |
| `edit_slot`              | 2,647 |    626 |         395 |  1,973 |
| `inspect_item`           | 2,594 |    565 |         489 |  1,846 |

`enhance_prompt` is the new outlier: one helper tool is **4.2% of the entire payload**, with a 6.7 KB schema because it copies the option sets of `create_character`, `create_item`, `add_move`, and `create_state`.

**Duplication:** 52 property descriptions appear in more than one tool, totaling **14,606 bytes (about 3,700 tokens)**. The worst are the paid-start boilerplate (`requestId`, 13 copies; `expectedQuote`, 13 copies) and `characterId` (89 copies, including 39 uses of the same "ID of the open character." sentence). Repeated whole sentences across tool descriptions add another 3,169 bytes, mostly the paid-run recipe and picker-delivery notes.

### 2.3 Server instructions and guide

| Item                                                                             |  Bytes | Tokens |
| -------------------------------------------------------------------------------- | -----: | -----: |
| `instructions.md` (sent as MCP `instructions`)                                   |  2,023 |    443 |
| `pixeldoll_overview` guide (same text, returned again)                           |  2,023 |    443 |
| `pixeldoll_overview` recipes block (all 22 recipes on a fully connected desktop) |  8,690 |  1,905 |
| Estimated full `pixeldoll_overview` response                                     | 11,864 |  2,555 |

The instructions fit Claude Code's 4,096-char cap with room to spare and the code enforces under 2,048 bytes. The guide is **duplicated** inside the first overview response, and the recipes block is **about 73% of that response**. The recipes are genuinely useful for small models, but they are paid for on every session in which the model follows the "call overview first" instruction.

Codex's guidance is that the first 512 characters of `instructions` should stand alone. PixelDoll's first 512 characters cover the overview, IDs, free renders, and directions; the **paid-work and requestId rules start around character 600**. Reordering costs nothing and improves every Codex session.

### 2.4 Response sizes and bounds

| Response                                         | Behavior                                     | Bound                                                                                                       |
| ------------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Any desktop MCP result                           | One serialized response, at most one PNG     | **100 KiB**; text-only results over the cap become a typed "ask for less" error                             |
| `render_frames`, `inspect_character images:true` | Contact sheets                               | **8 pages max**, **1,568 px** longest side, 24 MP work cap, one sheet per response, `nextImageIndex` paging |
| `inspect_character`                              | Sections, 50 rows, 4,096-char part splitting | **32 KiB** page budget                                                                                      |
| `list_characters`                                | Cursor paging, 50 per page                   | Measured shape: about 303 bytes / 90 tokens for one item                                                    |
| `get_activity`                                   | 30 entries, drafts capped                    | **30**                                                                                                      |
| `missingCoverage`                                | Gaps and followed coverage                   | **20** each                                                                                                 |
| `read_frame_pixels`                              | One frame layer as text                      | **4,096 pixels**                                                                                            |
| Bridge reply                                     | IPC frame                                    | 2 MiB (well above the 100 KiB result cap)                                                                   |

No unbounded frame dumps, logs, or catalogs are returned. The 100 KiB cap is enforced in `app/src/desktop/mcp-result.ts`, and image omission is reported honestly through `imageDelivery` with a smaller retry suggestion. This is better than most MCP servers.

One caveat: a text result just under 100 KiB exceeds Claude Code's 50,000-character threshold for saving output to a file. That is not a failure, and in practice the 32 KiB inspection budget keeps normal results well below it.

### 2.5 Next-step hints and result text

`withNext` appends at most **4** steps. The 62 `why` strings average **90 characters**, and a typical step including tool name and args is 100 to 200 bytes. Measured example: a one-item `list_characters` result with one next step is 303 bytes / 90 tokens. This is modest, roughly 150 to 400 tokens per call, and it is one of the reasons smaller models can complete PixelDoll workflows. It is not a primary source of bloat. The repeated boilerplate in `SEE_ART` and `REVIEW_ART` is the only easy trim, worth perhaps 100 to 200 tokens per call.

### 2.6 Are tools near-duplicates?

The working tree is already consolidating: the staged merge replaces `set_outfit`/`apply_outfit` with `wear_items`/`wear_outfit`, `trash_clip` with `trash_move_or_state`, `accept_move`/`discard_move` with `accept_new_move`/`delete_new_move`, `review_state`/`accept_state`/`discard_state` with `review_new_state`/`accept_new_state`/`delete_new_state`, and several `*_or_delete_*` pairs. This is the right direction for count, but the payload still grew from HEAD's 176.8 KB to 182.2 KB because the renamed, merged definitions are larger. That is the consolidation trap in practice.

Remaining obvious families:

- Trash and restore: `trash_character`, `trash_outfit`, `trash_wardrobe_item`, `trash_move_or_state`, `delete_trash_entry`, `restore_character_from_trash`, `restore_asset_from_trash`.
- Review decisions: `review_item_fix`/`accept_or_delete_item_fix`, `review_appearance_edit`/`accept_or_delete_appearance_edit`, `review_new_state`/`accept_new_state`/`delete_new_state`, and `accept_new_move`/`delete_new_move` after `render_frames` review.
- Exports: `export_character`, `export_item`, `export_move`, `export_frames`, `export_direction_version`, `export_original_generations`, `share_media`.
- Account/cloud maintenance: `manage_or_delete_cloud_copy`, `list_cloud_recovery`, `restore_from_cloud`, `manage_sync`, `resolve_sync_conflict`, `apply_sync_revision`.

Consolidating all of these could remove 10 to 15 tools, but if each merged tool keeps the union of properties, the token saving may be near zero or negative. Consolidate only with pruned, kind-specific schemas.

### 2.7 Transport and discovery facts that matter

- The Rust server returns **all tools in one `tools/list` response** and ignores the pagination cursor (`desktop/mcp/src/server.rs`).
- It declares only the tools capability and **never sends `notifications/tools_list_changed`**. A user who connects Cloud Sync or an export folder mid-session does not see the new tools until reconnect. This is a functional gap as well as a context one.
- The broker caps the renderer catalog at **256 KiB** (`desktop/mcp/src/ipc.rs`). At 182 KB, PixelDoll has about **80 KB of headroom**, roughly **59 more average-sized tools**, before `tools/list` fails with `TooLarge`. That is a hard failure, not a model-quality issue.
- The catalog is filtered per transport and by feature availability (`toolCatalog.ts`), which is good: clients never see tools that cannot work on their connection. But the filter is not per client beyond the chat-confirmation tool.
- The catalog is deterministic (catalog order), which is good for prompt caching.
- `docs/architecture/mcp-autonomy.md` says 115 tools, and the actual catalog is 136, so the docs have already drifted. It also explicitly sets the 256 KiB and 100 KiB caps and says to "measure complete schema cost in representative clients"; this review is that measurement.

---

## Part 3: Verdict and recommendations

### Verdict

**Real concern, concentrated by client.**

| Client                                                 | Verdict today                         | Why                                                                                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code / Copilot (BYOK or models without tool search) | **Breaks for fully connected setups** | Up to 135 tools are listed with folder, Cloud Sync, GitHub, and chat confirmation enabled, over the hard 128-per-request cap; tools are dropped or the request is rejected. A default desktop is around 115, just below the cap. |
| Claude Desktop                                         | **Real**                              | Full 42K tokens, 136 choices, no deferral documented.                                                                                                                                                                            |
| Codex CLI/desktop/IDE                                  | **Real**                              | Full catalog, no tool search documented, and the paid rules are outside the first 512 instruction characters.                                                                                                                    |
| OpenCode, `codemode:false`                             | **Real**                              | PixelDoll's own setup guide recommends this mode for images, which puts all 136 definitions in context.                                                                                                                          |
| OpenCode, Code Mode or Claude Code or current Cursor   | **Minor**                             | Names and instructions only, or file-based discovery. Accuracy still benefits from fewer choices.                                                                                                                                |
| Older Cursor (40-tool cap)                             | **Breaks**                            | Only the first 40 tools are usable.                                                                                                                                                                                              |

Separately, the 256 KiB catalog cap will become a **hard stop** at roughly 195 tools at the current average size. With `enhance_prompt` alone consuming 1.8K tokens and the merge enlarging definitions, that is a realistic near-term ceiling, not a theoretical one.

### Recommendations, ranked by impact versus effort

| #   | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Impact                                                                       | Effort        | Files                                                                                                                                                                                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Client-aware profiles plus two meta-tools.** Default to a 20 to 25 tool "core" profile for clients without tool search (Claude Desktop, Codex, VS Code, older Cursor) and keep the full list for Claude Code, current Cursor, and OpenCode Code Mode. Add `pixeldoll_search_tools` (query, `detail: name/summary/full`) and `pixeldoll_call_tool` (name, arguments) so every capability stays reachable from the core profile. Honor the client name the broker already reports; let the owner override per app in Settings > AI apps.                                                                                                                                                  | Very high: 10.8K tokens instead of 41.9K, and VS Code drops under 128 tools  | Medium        | `app/src/studio/automation/toolCatalog.ts`, `catalog.json` (2 meta tools), `tools.ts` (dispatch/validation), `overview.ts`, `instructions.md`, `desktop/mcp/src/broker.rs` (client name already available), Settings > AI apps UI, `docs/agent-integration.md`, `docs/architecture/mcp-autonomy.md` |
| 2   | **Fit the 256 KiB ceiling and make the tool list live.** Add `cursor`/`nextCursor` to `tools/list`, declare `listChanged`, and notify when the catalog changes (folder, sync, GitHub, chat confirmation). Keep each page under a fixed budget. This does not reduce model context by itself, but it prevents the hard `TooLarge` failure and stale tool lists.                                                                                                                                                                                                                                                                                                                            | High for reliability, medium for context                                     | Medium        | `desktop/mcp/src/server.rs`, `desktop/mcp/src/broker.rs`, `app/src/studio/automation/toolCatalog.ts`, desktop MCP tests                                                                                                                                                                             |
| 3   | **Cut 10 to 20% of catalog tokens without losing a tool.** Drop `title` and the custom `pixeldoll.app/...` `_meta` hints, or send only hints that are true and not already in standard annotations (saves 4,246 tokens). Replace the repeated paid-start `requestId` and `expectedQuote` descriptions with one short sentence plus a shared `$defs` entry or a single instructions paragraph. All 52 repeated property descriptions total 14,606 bytes, about 3,700 tokens; the paid-start pair alone is about 1,000. Shorten `enhance_prompt` by keeping `kind`, `prompt`, and a small shared set, and pointing to the create tool for kind-specific options (up to about 1,300 tokens). | High                                                                         | Low to medium | `app/src/studio/automation/catalog.json`, `instructions.md`, possibly a small catalog-lint script                                                                                                                                                                                                   |
| 4   | **Stop paying for the full recipe book on every overview.** Return a compact recipe index by default and the full recipe for a `topic` argument, or serve recipes as an MCP resource and fetch on demand. Do not repeat the guide when the client already received `instructions`.                                                                                                                                                                                                                                                                                                                                                                                                        | Medium: about 1,900 tokens per session                                       | Low           | `app/src/studio/automation/overview.ts`, `instructions.md`, possibly a new resource registration                                                                                                                                                                                                    |
| 5   | **Consolidate only with pruned schemas.** Continue the in-flight family merges, but require that each merged tool's schema is smaller than the sum of the tools it replaces. Avoid union mega-tools like `enhance_prompt`; split it by `kind` or keep it out of the default profile.                                                                                                                                                                                                                                                                                                                                                                                                      | Medium: 10 to 15 fewer tools, possibly 2K to 4K tokens if schemas are pruned | High          | `catalog.json`, `tools.ts`, handler files such as `trashTools.ts`, `stateTools.ts`, `tryOnTools.ts`, `reviewActions.ts`                                                                                                                                                                             |
| 6   | **Trim per-call hints a little.** Keep 2 next steps by default, and drop repeated `SEE_ART`/`REVIEW_ART` boilerplate once `imageDelivery` has been reported in the session. Keep the hints themselves; they are doing real work.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Low: 100 to 200 tokens per call                                              | Low           | `app/src/studio/automation/next.ts`                                                                                                                                                                                                                                                                 |
| 7   | **Reorder `instructions.md` for Codex.** Move the paid-work, dry run, `requestId`, and "never resend" rules into the first 512 characters, then IDs, directions, review, and export. Do not grow the file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Low, but free and improves every Codex session                               | Very low      | `app/src/studio/automation/instructions.md`                                                                                                                                                                                                                                                         |
| 8   | **Add a catalog budget check.** A test that fails when the renderer catalog exceeds, say, 200 KiB, or when the core profile exceeds 12K tokens, prevents silent regrowth. Record measured tokens per client profile in the docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Medium, preventive                                                           | Low           | `app/test/unit/automation-catalog.test.ts`, `desktop/mcp/src/broker.rs` tests, `docs/architecture/mcp-autonomy.md`                                                                                                                                                                                  |

Tradeoffs to accept for the profile and meta-tool approach:

- A client's per-tool allowlist, approval UI, and annotations can no longer distinguish the inner tools reached through `pixeldoll_call_tool`. PixelDoll's own approval, budget, and spend checks still run, and the inner call must be validated against the same catalog schema and annotations.
- `pixeldoll_search_tools` must return names and short summaries by default; returning full schemas for every match recreates the problem.
- Profiles add a settings surface. Default to "Auto" (Claude Code, current Cursor, and OpenCode Code Mode get full; others get core) and keep the override in Settings > AI apps, not in a config file.

### What PixelDoll already does well

- **Server instructions are tiny and enforced** at under 2,048 bytes, and fit Claude Code's 4,096-character limit with room to spare.
- **Responses are bounded by design**: 100 KiB result cap, 32 KiB inspection pages with row and part paging, 30 activity entries, 20 coverage rows, 8 image pages, 1,568 px sheets, one image per response.
- **Images are opt-in** and come with `imageDelivery` status, omission reasons, and a smaller retry. This is exactly the "images only on request" pattern.
- **Tool sets are filtered by transport and feature availability**, so a client never sees a tool that cannot work on its connection.
- **Annotations are present** for read-only, destructive, idempotent, and open-world behavior, which supports client approval UX.
- **Tool order is deterministic**, which helps prompt caching.
- **Errors are actionable** with a typed code and a next step.
- **The design docs already name the right constraints** (256 KiB catalog, 100 KiB result, deferred output schemas, "measure complete schema cost in representative clients"). The gap is execution and measurement, not intent.

### What not to do

- Do not add `outputSchema` or structured output now. It would add bytes to every definition for little client benefit.
- Do not delete capability to hit a number. Profiles plus `search_tools`/`call_tool` preserve every workflow.
- Do not consolidate by taking the union of fields. The current merge shows that this can grow the payload.
- Do not rely on `tools/list` pagination to reduce model context. It does not; clients aggregate pages.
- Do not use response truncation as the primary fix. Responses are already the strongest part of the design.

### Measurement limits

- Token counts use `cl100k_base` as a proxy, not Claude's tokenizer. Expect roughly plus or minus 10%; bytes/4 gives a similar upper bound.
- `pixeldoll_overview` and one-item `list_characters` sizes are reconstructed from the exact response-building code. `inspect_character` was not sampled live because it needs the running Studio app, which the brief excludes; its 32 KiB bound is measured from the code.
- The working tree is mid-merge and changed during the review. Re-measure after the merge lands; the structural conclusions will hold, the exact byte counts will move.
- Cursor's historical 40-tool cap is from forum and secondary reporting; the current on-demand behavior is from Cursor's own blog. VS Code's 128-tool cap is confirmed by both the settings reference and an open VS Code issue.

---

## Sources

Primary vendor and specification sources:

- Anthropic, Tool search tool: https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
- Anthropic, Claude Agent SDK tool search: https://code.claude.com/docs/en/agent-sdk/tool-search
- Claude Code, MCP: https://code.claude.com/docs/en/mcp
- Claude Code, environment variables (description caps, output caps): https://code.claude.com/docs/en/env-vars
- Anthropic Engineering, Code execution with MCP: https://www.anthropic.com/engineering/code-execution-with-mcp
- Anthropic Engineering, Writing effective tools for agents: https://www.anthropic.com/engineering/writing-tools-for-agents
- MCP specification, Tools (2026-07-28): https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- MCP specification, Tools (2025-06-18): https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- OpenAI, Codex MCP: https://developers.openai.com/codex/mcp/
- OpenCode, MCP servers: https://opencode.ai/docs/mcp-servers/
- Cursor, Dynamic context discovery: https://cursor.com/blog/dynamic-context-discovery
- VS Code, AI settings reference (`chat.copilot.virtualTools.threshold`): https://code.visualstudio.com/docs/agents/reference/ai-settings
- VS Code issue on the 128-tool cap: https://github.com/microsoft/vscode/issues/347754
- Claude Desktop local MCP guide: https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop

Secondary and research sources:

- RAG-MCP (arXiv 2505.03275): https://arxiv.org/abs/2505.03275
- Cursor forum thread on the 40-tool limit: https://forum.cursor.com/t/tools-limited-to-40-total/67976
