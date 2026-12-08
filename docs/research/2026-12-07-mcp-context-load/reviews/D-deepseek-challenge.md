# D. Independent challenge: the leanest defensible PixelDoll MCP surface

**Scope:** read-only review of `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-87b7a577-bc80b7b3978ee7c3` on `feat/desktop-mcp` (catalog, handlers, Rust server, docs, 23 recorded agent runs). I did not run the app, tests, builds or servers, and made no PixelLab calls. I did not use other agents' conclusions; where a number matches an earlier review it is because I measured it the same way.

**Token math:** bytes / 4.4 for this catalog's JSON mix (bytes / 4 is the upper bound). Expect about plus or minus 10 percent.

---

## 0. Recommendation in one table

| Measure                                    |                Today |  Proposed | Change |
| ------------------------------------------ | -------------------: | --------: | -----: |
| Tools in `tools/list` on a default desktop |                  108 |    **20** |   -81% |
| `tools/list` tokens, default desktop       |               34,800 | **9,700** |   -72% |
| `tools/list` tokens, fully connected       |               41,300 |     9,700 |   -77% |
| Tools in the catalog (all reachable)       |                  136 |   **126** |    -7% |
| Steps spent polling generation             |     203 of 837 (24%) |  **0-30** |   -85% |
| Cache-read tokens spent polling            | 11.3M of 38.0M (30%) |    near 0 |   -30% |

The headline is not "merge 136 tools into 7". It is: **list 20, keep 126 reachable, and stop making the model wait.**

---

## 1. What I measured

### 1.1 The catalog

| Fact                                                                                  | Value                                                              |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Tools                                                                                 | 136                                                                |
| Serialized catalog                                                                    | 182,048 bytes, about 41,400 tokens                                 |
| Default desktop listing (no folder, Cloud Sync, GitHub or chat confirm)               | 108 tools, about 34,800 tokens                                     |
| Fully connected desktop                                                               | 135 tools, about 41,300 tokens                                     |
| `inputSchema` share                                                                   | 103,535 bytes, 57%                                                 |
| Description share                                                                     | 45,035 bytes, 25%                                                  |
| Annotations share (standard plus three non-standard keys)                             | about 15%                                                          |
| Non-standard annotation keys (`consequentialHint`, `untrustedContentHint`, `desktop`) | 12,737 bytes, about 2,900 tokens, ignored by every standard client |
| Largest tool                                                                          | `enhance_prompt`, 7,536 bytes, 1,697 tokens                        |
| Largest enum                                                                          | 21 values (`edit_slot.action`)                                     |
| Deepest schema                                                                        | 3 levels; most are 2                                               |
| Properties per tool                                                                   | mean 4.1, max 26 (`enhance_prompt`)                                |

Two facts matter for design: schemas are **flat and shallow** (no tool reaches depth 4), and enums are **small** (only two exceed 10 values). That is a healthy shape today. Any redesign that adds `action` dispatch changes both properties at once.

### 1.2 Usage across the 23 recorded runs

2,278 tool calls, 55 distinct tools, 187 turns.

| Rank | Tool                  | Calls | Share |
| ---: | --------------------- | ----: | ----: |
|    1 | `get_activity`        |   597 | 26.2% |
|    2 | `pose_equipment`      |   305 | 13.4% |
|    3 | `render_frames`       |   209 |  9.2% |
|    4 | `create_item`         |   206 |  9.0% |
|    5 | `request_budget`      |   120 |  5.3% |
|    6 | `inspect_character`   |   119 |  5.2% |
|    7 | `pixeldoll_overview`  |   105 |  4.6% |
|    8 | `add_move`            |    97 |  4.3% |
|    9 | `inspect_item`        |    95 |  4.2% |
|   10 | `setup_character_rig` |    46 |  2.0% |

The top 10 are 83% of all calls. **95 of 136 tools were never called in any recorded run**, and those 95 cost 28.5K tokens (63% of the catalog). Caveat: the scenarios are narrow, and the transcripts predate the current merge (they call `set_outfit`, `accept_move`, `dismiss_stopped_move`), so "uncalled" is evidence about scenario coverage, not proof of uselessness. The _shape_ of the distribution is still the strongest signal in this review.

### 1.3 The biggest measured waste is waiting, not choosing

| Fact                                                         | Value                    |
| ------------------------------------------------------------ | ------------------------ |
| `get_activity` steps that contain nothing but `get_activity` | 203 of 837 steps (24%)   |
| Cache-read tokens in those steps                             | 11.26M of 37.99M (29.6%) |
| `get_activity` calls that used `waitSeconds`                 | 572 of 598               |
| Consecutive `get_activity` calls                             | 275                      |

A quarter of every model turn in these runs existed only to ask "is it done yet". That is a bigger, more universal cost than tool-schema bloat: it hits Claude Code with tool search, Codex, Claude Desktop and OpenCode identically, and it grows with every generation.

### 1.4 Clients, from their own docs

| Client         | What it does                                                                                                                                                                                                                                            | Consequence                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code    | Tool search on by default; only names and instructions load at session start; honors per-tool `_meta["anthropic/alwaysLoad"]`; 4,096-char cap on instructions and upfront descriptions; per-tool permission rules; `readOnlyHint` calls run in parallel | A 136-tool server already costs it about names only. Upfront tools should be 3 to 5, not 20                                                             |
| Codex          | No tool search documented; reads `instructions` (first 512 chars must stand alone); `default_tools_approval_mode` `auto`/`prompt`/`writes`/`approve`; per-tool `approval_mode`; `enabled_tools`/`disabled_tools`; default `tool_timeout_sec` 60         | Pays the full list. Per-tool approval is a first-class feature we would break with a proxy-or-die design. A 50-second wait inside a call is unsafe here |
| VS Code        | 128 tools per request; `chat.copilot.chat.virtualTools.threshold` lets clients defer on demand                                                                                                                                                          | Fully connected PixelDoll (135) is over the limit today. The client, not the server, is where toolsets are appearing                                    |
| Claude Desktop | Full list, no deferral documented                                                                                                                                                                                                                       | 35K tokens every session                                                                                                                                |

The industry direction is clear: **clients are adding deferral and per-tool policy, not asking servers to collapse their APIs.** A server should give those clients good names, good descriptions and honest annotations, and should not re-implement search in a way that bypasses them.

---

## 2. The radical proposal (D1), stated fairly

**D1: seven workflow tools, action-dispatched, server-orchestrated.**

`pixeldoll.inspect(action)`, `.dress(action)`, `.animate(action)`, `.generate(action)`, `.review(action)`, `.organize(action)`, `.export(action)`, `.settings(action)` (eight, counting settings), each with a flat schema, an `action` enum covering that family, and server-side orchestration: a start waits for its outcome, chains the review step, poses what the new move needs, and returns the finished state plus the next action.

Measured cost of that shape, using the real union of properties:

| Family   | Tools merged | Tokens today | Tokens as one flat tool |
| -------- | -----------: | -----------: | ----------------------: |
| Generate |            8 |        7,259 |             about 2,300 |
| Dress    |            6 |        2,964 |             about 1,450 |
| Export   |            7 |        2,545 |               about 890 |
| Trash    |            8 |        1,571 |               about 450 |
| Review   |            5 |        1,195 |               about 350 |

So D1 lands around **7K tokens and 8 tools**, and if the server also waits and chains, it plausibly removes the 203 polling steps. On paper it is the best of the radical options: fewer tools, fewer bytes, fewer turns, and the recipes already encode the exact chains.

It should be considered seriously before being rejected.

---

## 3. Why I reject D1

### 3.1 Approval and annotations are per tool, and the spec says they must be

MCP annotations are hints a client uses to decide whether to ask. Codex exposes `tools.<tool>.approval_mode`; Claude Code builds permission rules per tool name and runs `readOnlyHint` tools in parallel. A single `organize` tool that can both save an outfit and permanently delete a character has **one** risk class. It must be advertised as destructive, so every call prompts, or the user allowlists it once and every later delete runs unapproved. Splitting by risk is the only correct answer, and it pushes D1 back to roughly 12-15 tools: read-only inspect, reversible changes, paid starts, permanent deletes, exports, settings. Most of D1's tool-count advantage disappears the moment safety is expressed.

This is not theoretical for PixelDoll, whose safety model is _"an agent never grants itself authority"_, with paid starts gated by `request_budget` and permanent deletion gated by `irreversible` approval. A mega-tool makes the client-facing half of that model unrepresentable while PixelDoll's internal half still works, which is the worst combination: the user sees one harmless-looking tool.

### 3.2 Large action enums and conditional fields are the hardest thing for models

ParamBench (arXiv 2608.03071) grades parameter difficulty by nesting depth, cross-parameter dependencies and values derived from earlier calls, and reports that even frontier models complete fewer than half of calls in one real domain. D1 manufactures exactly those three properties: a 15-25 value `action` enum, per-action required fields (JSON Schema `oneOf` that many clients render poorly), and fields that only make sense after another action.

Today's catalog is the opposite: max enum 21, max depth 3, and almost every field is independently meaningful. A model that picks the wrong _name_ gets an actionable error naming valid tools; a model that picks the right tool with the wrong _action_ gets a validation error inside a schema it must re-read to fix.

Anthropic's own guidance is 30-50 tools for selection accuracy. A 20-tool listing already sits inside that band. There is no accuracy prize for going to 8, and there is a measurable risk.

### 3.3 Discovery gets worse, not better

Claude Code's tool search matches **names and descriptions**. `pixeldoll_export` with `action: "original_generations"` is a worse search target than `export_original_generations`. D1 makes the catalog searchable by eight vague words and pushes the real vocabulary into a schema the search does not index. That is retrograde for the client that has already solved context cost.

### 3.4 Errors, debugging and tests

One handler with 20 branches, one error namespace, one place where a paid quote and a permanent delete share a code path. Today a failure says which tool failed and why. D1 makes the failure surface broader and the approval audit trail coarser. The Rust side, the evidence layer and the `next` hints all key on tool names; merging invalidates all of it.

### 3.5 The owner's naming rule

"Permanent deletion always says Delete; recoverable removal says Move to Trash." A tool named `pixeldoll_organize` with `action: "delete"` violates the rule in the one place it matters: the client's approval dialog and the user's transcript. The current catalog honors it (`trash_*` versus `delete_*`). Do not trade that away for 3K tokens.

### 3.6 The one thing D1 gets right

Server-side orchestration. Waiting inside the start, and chaining a deterministic free step, is genuinely better than making the model poll. Adopt that part without the mega-tools.

---

## 4. The other radical options, briefly

| Option                                                           | Verdict                       | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Single code-mode tool** (`pixeldoll_execute` running agent JS) | Reject                        | It would run model-authored code inside the Studio webview with full authority over the store, the paid queue and the library. Sandboxing it properly is a project of its own; Anthropic's own write-up says code execution needs a secure sandbox with resource limits. Only OpenCode offers code mode today; Claude Desktop, Codex, Cursor, VS Code and Windsurf do not, so an agent would still need a discoverable API on those clients. And one annotation cannot describe `run arbitrary code that may spend money` |
| **Search + call only** (2 tools total)                           | Reject as the only surface    | Forces two hops for `render_frames`, coalesces approval into one allowlist entry, loses read-only parallelism, and makes a search miss a silent capability loss. Anthropic's own guidance keeps 3-5 tools non-deferred for exactly this reason                                                                                                                                                                                                                                                                            |
| **Dynamic toolsets enabled per session**                         | Reject                        | The 2026-07-28 spec says `tools/list` **MUST NOT** vary per connection or as a side effect of other requests; it may only vary by authorization. A `pixeldoll_enable_toolset` tool would be non-compliant, and clients cache the list                                                                                                                                                                                                                                                                                     |
| **Client-name profiles**                                         | Keep, as a delivery mechanism | The broker already reports the client name; `anthropic/alwaysLoad` is a documented per-tool hint                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

## 5. What I recommend

### 5.1 Tier A: 17 tools always listed, 3 discovery tools

Chosen from measured call frequency and the two core workflows (dress, export), then trimmed to stay inside the 30-50 band with room for the user's own tools.

|   # | Tool                                             |          Tokens | Why it is listed            |
| --: | ------------------------------------------------ | --------------: | --------------------------- |
|   1 | `pixeldoll_overview`                             |             544 | state, budget, recipe index |
|   2 | `list_characters`                                |             172 | ids                         |
|   3 | `inspect_character`                              |             620 | ids, slots, moves, coverage |
|   4 | `inspect_item`                                   |             581 | review gate                 |
|   5 | `render_frames`                                  |             707 | free verification           |
|   6 | `get_activity`                                   |             226 | jobs, reviews, budget       |
|   7 | `open_character`                                 |             139 | editing target              |
|   8 | `create_character`                               |             943 | first run                   |
|   9 | `create_item`                                    |             767 | dress                       |
|  10 | `add_move`                                       |           1,348 | animate                     |
|  11 | `pose_equipment`                                 |             701 | animate                     |
|  12 | `wear_items`                                     |             265 | dress                       |
|  13 | `set_color`                                      |             328 | dress                       |
|  14 | `accept_draft`                                   |             262 | review                      |
|  15 | `accept_new_move`                                |             291 | review                      |
|  16 | `export_character`                               |             828 | finish                      |
|  17 | `request_budget`                                 |             289 | paid consent                |
|     | **17 core**                                      |       **8,600** |                             |
|  18 | `pixeldoll_tools` (find; read-only)              |       about 250 | name index, optional query  |
|  19 | `pixeldoll_read` (call a read-only tool by name) |       about 380 | keeps read-only annotation  |
|  20 | `pixeldoll_change` (call any other tool by name) |       about 450 | conservative annotation     |
|     | **20 listed**                                    | **about 9,700** |                             |

The three discovery tools exist only because Claude Desktop, Codex and older Cursor cannot defer. In compact mode they are the price of removing 25K tokens of rarely used schema.

### 5.2 Tier B: the other 106 tools, reachable

`pixeldoll_tools` with no query returns the **name index**: 126 names plus a 6-10 word label each, about 5K characters, 1.2K tokens, paged. No embeddings, no server-side search index, no retrieval miss. With a `query` it filters the same list; `detail: "schema"` for one named tool returns its input schema, about 300 tokens, once.

This is strictly better than pure semantic search: an index cannot miss a tool, and 126 short lines fit in a single response.

Two rules make it work:

1. **Hints must be executable.** `next` already emits tool plus args. When the next tool is not listed, emit `{ tool: "pixeldoll_change", args: { name: "export_move", arguments: { ... } } }`. The model copies one line instead of doing a two-hop lookup. This preserves the property that lets small models finish PixelDoll workflows.
2. **Availability is checked at call time.** `pixeldoll_change` validates the inner name against the transport catalog and returns the same `missingReason` text the current `unavailableTools` produces. This also removes the stale-list problem: the catalog no longer changes when folder access, Cloud Sync or GitHub is enabled, so `listChanged` matters far less.

### 5.3 For clients with native deferral

List all 126 names, mark `pixeldoll_overview` (and nothing else) with `_meta["anthropic/alwaysLoad"]: true`, leave the rest deferred. Upfront cost: names plus instructions, about 1.6K tokens. This is what Claude Code already nearly does; the server only needs to stop marking everything as must-load and to keep names searchable.

### 5.4 Non-tool changes, in impact order

|   # | Change                                                                                                                                                                                                                                                 | Evidence                                                                                                                                          | Effect                                                              |
| --: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
|   1 | **Let paid starts wait.** Add `waitSeconds` (max 20-25) to `create_character`, `create_item`, `add_move`, `pose_equipment`, `create_state`, `edit_appearance`, `setup_character_rig`, and return the settled outcome or `running` with the activity id | 203 steps and 11.3M cache-read tokens were pure polling; 572 of 598 polls used `waitSeconds`                                                      | Removes roughly a quarter of all turns and 30% of prompt processing |
|   2 | **Make `next` hints proxy-ready** when the named tool is unlisted                                                                                                                                                                                      | 105 `pixeldoll_overview` calls already work this way                                                                                              | Keeps small-model completion without listing everything             |
|   3 | **Remove `enhance_prompt`**                                                                                                                                                                                                                            | 7,536 bytes, 1,697 tokens, 4.2% of the catalog, duplicates the option sets of four create tools, and the calling model can rewrite its own prompt | -1,700 tokens, one less paid path                                   |
|   4 | **Merge the export family** into one `export` tool with `kind` (character, item, move, frames, direction version, original generations). All six are writes with the same risk class                                                                   | 2,545 tokens as six tools, about 890 as one; 1 of 10 export tools was ever called                                                                 | -1,650 tokens, 5 fewer choices                                      |
|   5 | **Drop the two prompt-suggestion tools** (`edit_or_delete_prompt_suggestions`, `reset_preferences_or_delete_suggestions`) or fold them into `set_preferences`                                                                                          | Both permanently delete inside a settings tool, breaking the Delete/Trash naming rule; 0 calls                                                    | -1,300 tokens, one naming violation gone                            |
|   6 | **Fold `copy_demo_character` into `open_character`** and **`make_frame_room` into the `add_move` warning path**                                                                                                                                        | 1 call each; both are one-step recipes the server can own                                                                                         | -400 tokens, fewer recipe steps                                     |
|   7 | **Strip the three non-standard annotation keys from the wire** (keep `desktop.timeout` in the broker payload, not in `tools/list`)                                                                                                                     | 12,737 bytes, about 2,900 tokens that standard clients ignore                                                                                     | -2,900 tokens                                                       |
|   8 | **Deduplicate repeated property text**                                                                                                                                                                                                                 | 196 duplicate property instances, about 13.5K bytes; `characterId` alone appears 89 times                                                         | -2,000 to -3,000 tokens                                             |
|   9 | **Reorder `instructions.md`** so the paid-work and never-resend rules are inside the first 512 characters                                                                                                                                              | Codex's documented requirement                                                                                                                    | Free; improves every Codex session                                  |

After 3-6 the catalog is **126 tools**; after 7-8 the full listing is about **36K tokens** instead of 41K, and the compact listing about **9.3K** instead of 9.7K.

### 5.5 What the 126 still cover

Nothing is lost. Cloud Sync, GitHub, project folders, backups, imports, Try On, States, Play, trash, settings and every export stay discoverable, and PixelDoll's own approvals keep gating paid, irreversible and cross-device actions exactly as today.

---

## 6. How to prove it, without guessing

Replay the 23 recorded journeys against the new surface and compare per scenario:

| Metric                                   | Today (measured) | Accept if                                     |
| ---------------------------------------- | ---------------- | --------------------------------------------- |
| Tool calls per successful scenario       | 99 mean          | not more than +10%                            |
| Model steps per scenario                 | 36 mean          | at least -20%                                 |
| Cache-read tokens per scenario           | 1.65M mean       | at least -25%                                 |
| `tools/list` tokens, default desktop     | 34,800           | 10,000 or less                                |
| Scenarios that pass every existing check | all pass         | all still pass                                |
| Discovery overhead                       | n/a              | at most 2 extra calls per scenario on average |

The polling change alone should move steps and tokens; if it does not, the wait is not being exercised and the instrumentation is wrong. Add a unit test that a paid start with `waitSeconds` returns a settled outcome without a second `get_activity`, and a catalog budget test that fails above 10K tokens for the compact profile and 150K bytes for the full catalog.

---

## 7. Risks and what I could not verify

- **Untested client behavior.** `anthropic/alwaysLoad` is documented for Claude Code; I did not verify it end to end in this build. Non-Anthropic clients ignore `_meta`, which is fine because compact mode does not rely on it.
- **Proxy approval loss is real.** Splitting read and change recovers most of it, but a user who allowlists `pixeldoll_change` has effectively allowlisted every write. Document that in Settings > AI apps, next to the existing spend limits, and keep `pixeldoll_change` annotated destructive so the default is a prompt.
- **The 23 runs are not a usage census.** They over-represent the happy path (create, dress, animate, export) and under-represent sync, trash, backups and settings. Do not delete a tool solely because these runs never called it; that is what the owner decision should cover.
- **`waitSeconds` versus client timeouts.** Codex defaults to 60 seconds per tool call and Claude Code backgrounds calls over two minutes. Cap the in-call wait at 25 seconds and let `get_activity` remain the fallback; never let a timed-out start be retried without the same `requestId`.
- **Merging exports touches evidence, delivery and the picker paths.** It is the only merge I would schedule, and it needs its own tests.

---

## Sources

- Anthropic, Tool search tool (30-50 tools, 55K-token multi-server baseline, 85% reduction, `defer_loading`, 4,096-character caps): https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
- Anthropic, Tool use with prompt caching (deferred tools stay out of the cached prefix; changing definitions invalidates the cache): https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching
- Anthropic Engineering, Code execution with MCP (150K to 2K tokens, search with detail levels, sandbox requirement): https://www.anthropic.com/engineering/code-execution-with-mcp
- MCP specification, Tools, 2026-07-28 (annotations untrusted; `tools/list` must not vary per connection or as a side effect of other requests; deterministic order): https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- Claude Code, Connect Claude Code to tools via MCP (tool search default, `anthropic/alwaysLoad`, description caps, 25K output limit, per-tool permission rules, `readOnlyHint` parallelism): https://code.claude.com/docs/en/mcp
- OpenAI, Codex MCP (instructions first 512 characters, approval modes, `enabled_tools`, default 60-second tool timeout, per-tool output limit): https://developers.openai.com/codex/mcp/
- VS Code, AI settings reference (128-tool threshold, virtual tools): https://code.visualstudio.com/docs/agents/reference/ai-settings
- RAG-MCP (13.62% to 43.13% selection accuracy, over 50% fewer prompt tokens): https://arxiv.org/abs/2505.03275
- ParamBench, Getting the Parameters Right (difficulty graded by nesting, cross-parameter dependency, derived values): https://arxiv.org/abs/2608.03071
