# Large MCP servers, progressive discovery, and what PixelDoll should do

Research sub-agent report for the PixelDoll MCP challenge.
Checkout: `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-87b7a577-bc80b7b3978ee7c3`, branch `feat/desktop-mcp`, read only.
Measured 2026-12-07. Online sources listed at the end; primary vendor and specification sources preferred.

---

## 0. Headline

Three things changed since the internal review of 2026-12-07 (`docs/research/2026-12-07-mcp-context-load/README.md`), and they change the recommendation:

1. **Server-side progressive discovery is being abandoned by the largest server owners.** GitHub removed `--dynamic-toolsets` and its three meta-tools in PR #2512 (merged 2026-05-20), saying the concern now belongs "up to the client and model API level." A server that invents its own search layer is now behind the standard, not ahead of it.
2. **Deferral is now a model-API feature, not a client hack.** Anthropic's `defer_loading` and OpenAI's `tool_search` both mean the client can hold the full catalog without paying for it in context. OpenAI's Agents API defers MCP tools automatically. The right move is to make the catalog _deferrable and well-grouped_, not to hide it.
3. **The remaining production pattern is not meta-tools, it is coarser verbs plus workflow tools.** AWS collapsed 15,000+ API operations into about ten tools. Atlassian ships 220+ tools but exposes a "few primary tools" plus discovery. Linear merged `create_issue` and `update_issue` into one `save_issue`. Anthropic's own guidance is `schedule_event` instead of `list_users` + `list_events` + `create_event`.

For PixelDoll the evidence supports a three-part answer, in this order of impact:

| Priority | Change                                                              | Effect on listed context                                                                                        |
| -------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1        | A 24 tool **primary tier** plus client-native deferral for the rest | 41.1K tokens to 11.9K for a capped client; 41.1K to names and a short server instruction for a deferring client |
| 2        | Six to eight **workflow tools** that replace 5 to 12 call chains    | Fewer calls, fewer inference passes, less context rot per task                                                  |
| 3        | **Schema and response trimming** with no capability loss            | About 5.7K tokens from the full catalog, about two thirds of a large response                                   |

Nothing in this report requires deleting a capability. The current 136 tools can become about 115 definitions after the merges in §6, of which most clients see 24.

---

## 1. How large production servers actually handle many tools

| Server                | Tools                                             | Mechanism                                                                                                                                                                                                       | What it proves                                                                                |
| --------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **GitHub**            | ~35 in the default toolset, more in `all`         | `--toolsets` / `X-MCP-Toolsets` header; a distinct URL per toolset; `/readonly` suffix. **Dynamic toolsets removed.**                                                                                           | Static, declarative grouping survives. Server-side discovery was tried and withdrawn.         |
| **Atlassian Rovo v2** | 220+                                              | "Exposes a small set of the most-used tools and lets the client discover the rest on demand." Tools marked **Primary**. `?tools=all` override for gateways. Permission groups (`read_jira`, `write_jira`, ...). | At 220 tools the industry standard is primary + discover + execute, with a flat escape hatch. |
| **AWS MCP Server**    | ~10                                               | 15,000+ operations behind `aws___call_aws`; agent-written Python in a sandbox via `aws___run_script`; knowledge split into skills                                                                               | Coarsest verbs win at scale, and code execution is used instead of more tools.                |
| **Sentry**            | 9 to 25 depending on surface                      | `search_issues`, `search_events`, `get_sentry_resource`, `update_issue`, plus `search_sentry_tools` / `execute_sentry_tool` as a two-step escape hatch                                                          | A meta-tool pair is used as an _escape hatch beside_ normal tools, not as the only door.      |
| **Stripe**            | 9 hosted, 31 gateway, granular local              | Hosted covers ~150 API methods with 9 generic tools; the local `@stripe/mcp` enables per-resource tools via `--tools`                                                                                           | One server, three surfaces by client. Same lesson as PixelDoll's transports.                  |
| **Notion**            | ~13 in the Claude directory, 60+ in the reference | `notion-search` + `notion-fetch` as the spine, then create/update/comment tools                                                                                                                                 | A curated client directory listing is far smaller than the reference.                         |
| **Linear**            | ~20                                               | Merged `create_issue` + `update_issue` into `save_issue` (Feb 2026)                                                                                                                                             | Verb consolidation by _intent_, not by resource, reduced decision errors.                     |
| **Playwright MCP**    | ~10 core, +8 capability groups                    | `--caps vision,pdf,devtools,config,network,storage,testing`; core automation always on; `webmcp` on unless `--no-webmcp`                                                                                        | Capability flags add tools only when the user asks. WebMCP page tools are opt-out.            |
| **Cloudflare**        | any                                               | Code Mode: one tool that runs TypeScript in an isolate; MCP tools become a typed API                                                                                                                            | Best token economics, highest implementation and security cost.                               |

### 1.1 GitHub: the most important negative result

GitHub's dynamic toolset mode started the server with three meta-tools (`list_available_toolsets`, `get_toolset_tools`, `enable_toolset`) and let the model turn groups on.

The removal PR says it was "local-only, never offered by the remote server," carried "real complexity," and the maintainers' public reasoning is blunt:

> "New paradigms of progressive tool discovery are emerging that hoist this concern up to the client and model API level: Anthropic's Tool Search Tool, OpenAI's equivalent, Code Mode patterns, MCP CLIs, and potentially skills-over-MCP if/when that lands in the spec. This avenue of individual server-specific progressive discovery of MCP tools feels increasingly outdated."

They kept `--toolsets`, which is a _configuration_ choice made by the human at install time, and not a runtime negotiation with the model.

**Implication for PixelDoll:** build the meta-tools if and only if a supported client cannot defer. Do not build them as the primary design, and do not build them as a replacement for a properly grouped catalog.

Sources: `https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md`, `https://github.com/github/github-mcp-server/pull/2512`, `https://github.com/github/github-mcp-server/issues/275`.

### 1.2 Atlassian: the closest peer to PixelDoll's problem

Atlassian's own README states the model:

> "Rather than sending every tool definition to the AI client at connection time, the Atlassian MCP Server exposes a small set of the most-used tools and lets the client discover the rest on demand. Tools marked **Primary** are visible directly to agents. This has two benefits: your client's context stays free for the task at hand instead of being filled with tool definitions; and new tools become available without the client needing to reconnect."

Three details worth copying:

- **An explicit flat escape hatch.** `https://mcp.atlassian.com/v2/mcp?tools=all` is documented for gateways that "need every tool available up front." PixelDoll's equivalent is needed for proxies, and it is also the honest fallback.
- **Permission groups are the vocabulary.** `read_jira`, `write_jira`, `search_jira`, `delete_jira`, `manage_jira`, with `delete_jira` and `manage_jira` **disabled by default** and requiring an admin. PixelDoll's current feature gates (folder, sync, GitHub, chat confirm) already follow this idea; the gap is that the groups have no external name or override.
- **AGENTS.md hints to cut discovery calls.** Their documented tip is to pin `cloudId`, project key, space id, and `maxResults` in the project's `AGENTS.md` "to reduce discovery tool calls, save time and tokens." PixelDoll's `instructions.md` plays this role and could carry the same kind of pinned defaults (see §7).

Source: `https://github.com/atlassian/atlassian-mcp-server/blob/main/README.md`.

### 1.3 AWS: coarsest verbs plus server-side execution

The AWS MCP Server exposes names such as `aws___call_aws`, `aws___run_script`, `aws___list_regions`, `aws___retrieve_skill` (from AWS's own user guide), rather than one tool per API. Independent write-ups describe the surface as roughly ten tools standing in front of 15,000+ operations, with `aws___run_script` executing agent-written Python in a sandbox for multi-step work.

AWS also documents a selection-accuracy hazard that PixelDoll shares: it asks users to remove the older AWS API and Knowledge servers "to avoid tool conflicts that can confuse AI agents and reduce performance," because their doc tools share names.

**Implication:** coarsening verbs is legitimate and standard, and overlapping names are a measurable harm. PixelDoll's overlapping verbs (`edit_item` / `edit_slot`, `adjust_frame` / `make_frame_room`, `restore_item_views` / `restore_frames`, `export_frames` / `export_move`) are the same hazard at smaller scale.

Sources: `https://docs.aws.amazon.com/agent-toolkit/latest/userguide/mcp-ug.pdf`, `https://mcp.directory/blog/aws-mcp-server-complete-guide-2026` (secondary), `https://hysenlabs.com/projects/aws-agent-toolkit-for-aws` (secondary).

### 1.4 Sentry: meta-tools as an escape hatch, not the door

A live capture of the running Sentry server (2026-08-03) shows nine tools in four shapes: find (`find_organizations`, `find_projects`), search (`search_events`, `search_issues`), read one (`get_sentry_resource`), act (`update_issue`, `analyze_issue_with_seer`), and "a two-step escape hatch for everything else: `search_sentry_tools` to look up an operation, `execute_sentry_tool` to run it."

That is the compromise worth noting: the escape hatch exists so the main list can stay at nine, but agents still get real per-operation tools for the common path, with real annotations and real per-tool approvals.

Source: `https://getroutines.ai/mcp/sentry` (live capture; secondary), `https://www.speakeasy.com/use-cases/mcp-governance/catalog/sentry` (22 tools list).

### 1.5 Stripe and Notion: one server, several surfaces

Stripe ships 9 generic tools on the hosted surface that cover about 150 API methods, and a granular local toolkit where `--tools=customers.create,paymentLinks.create` selects exactly what loads. Stripe also puts documentation search _inside_ the surface (`search_stripe_documentation`), so the agent can resolve uncertainty without guessing at schema.

Notion's reference lists 60+ tools, while the Claude directory exposes about 13. Whatever the exact curation mechanism, the observed product behavior is that a client-facing listing is much smaller than the server's full reference.

**Implication:** "how many tools" is not one number per server. It is one number per (server, client) pair, and PixelDoll already has the plumbing for that in `toolCatalog.ts`.

Sources: `https://hub.docker.com/mcp/server/stripe` (tool list), `https://growthmethod.com/stripe-mcp-server` (secondary), `https://www.scalekit.com/blog/notion-mcp-vs-api` (secondary).

### 1.6 Playwright MCP: capability flags, and a warning about MCP itself

Playwright MCP keeps ~10 core automation tools always on and gates the rest behind `--caps`:

| Flag       | Adds                                                      |
| ---------- | --------------------------------------------------------- |
| `vision`   | coordinate-based clicking and screenshots                 |
| `pdf`      | PDF generation                                            |
| `devtools` | DevTools / tracing                                        |
| `config`   | configuration tools                                       |
| `network`  | network inspection                                        |
| `storage`  | storage state tools                                       |
| `testing`  | assertion tools                                           |
| `webmcp`   | page-registered WebMCP tools (opt out with `--no-webmcp`) |

Its README also carries a candid claim from the maintainers:

> "Modern coding agents increasingly favor CLI-based workflows exposed as SKILLs over MCP because CLI invocations are more token-efficient: they avoid loading large tool schemas and verbose accessibility trees into the model context."

That is a first-party warning that an MCP surface competes with a skill/CLI surface on token efficiency. PixelDoll is a GUI app, so MCP is the right primitive, but the warning argues for keeping the schema small and putting _procedure_ into instructions and recipes rather than into tool descriptions.

Source: `https://github.com/microsoft/playwright-mcp`.

### 1.7 Cloudflare Code Mode

One tool runs model-written TypeScript in a V8 isolate with no network access; MCP tools appear as a typed API generated from their schemas; only `console.log` output returns to the model. Cloudflare's argument is that models are better at writing code than at emitting tool-call tokens, because they have seen far more real code.

Costs, stated plainly by Cloudflare and by Anthropic: you need a sandbox, per-call authorization must still be enforced by the broker, cross-server data flow becomes an exfiltration surface, and the model can write code that loops forever.

Secondary analysis puts the reported gain at roughly 1.17M tokens to ~1,000 for a large multi-server task.

Sources: `https://blog.cloudflare.com/code-mode/`, `https://www.anthropic.com/engineering/code-execution-with-mcp`.

---

## 2. What the protocol now specifies

The current revision is **2026-07-28**. Relevant text, quoted or paraphrased from the specification page:

| Topic                                    | Specification position                                                                                                                                               | Consequence for PixelDoll                                                                                                            |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Tool list stability**                  | `tools/list` "MUST NOT vary per-connection or as a side effect of other requests on the connection. The set MAY vary by the authorization presented on the request." | Feature gating by local permission is legal if framed as authorization. Gating that changes _during_ a session needs `list_changed`. |
| **Deterministic order**                  | Servers "SHOULD return tools in a deterministic order... improves LLM prompt cache hit rates."                                                                       | Already done. Keep it.                                                                                                               |
| **Caching**                              | `tools/list` results carry `ttlMs` and `cacheScope`; treat a cached list as stale once `list_changed` arrives.                                                       | New, unused, cheap to adopt.                                                                                                         |
| **Pagination**                           | `cursor` / `nextCursor`.                                                                                                                                             | Legal, but does not reduce model context; clients aggregate pages. Use it for the 256 KiB ceiling, not for context.                  |
| **`list_changed`**                       | Now delivered over `subscriptions/listen` with `toolsListChanged: true`, then `notifications/tools/list_changed`.                                                    | PixelDoll never sends it. This is a functional gap: enabling Cloud Sync mid-session does not reveal new tools.                       |
| **Tool names**                           | 1 to 128 chars; `A-Z a-z 0-9 _ - .` only; unique per server; clients should prefix colliding names.                                                                  | `accept_or_delete_appearance_edit` is 32 chars and encodes two intents. Legal, poor.                                                 |
| **`outputSchema` / `structuredContent`** | Optional; if provided, results MUST conform and clients SHOULD validate.                                                                                             | PixelDoll's docs already defer this because clients drop images or whole results. Revisit per client.                                |
| **Errors**                               | Protocol errors for malformed requests; tool execution errors with `isError: true` and "actionable feedback that language models can use to self-correct."           | Already good.                                                                                                                        |
| **Stateful tools**                       | No protocol session; servers should return an explicit handle and accept it as an argument, with documented lifetime and expiry errors.                              | PixelDoll uses ids this way (`characterId`, `activityId`, `candidateId`). Document lifetimes in descriptions.                        |
| **`title`**                              | Optional, "for display purposes."                                                                                                                                    | Costs 761 tokens across 136 tools. Drop it.                                                                                          |
| **`icons`**                              | Optional.                                                                                                                                                            | Not applicable.                                                                                                                      |
| **`x-mcp-header`**                       | Mirrors a primitive parameter into an HTTP header.                                                                                                                   | Irrelevant for stdio; harmless to ignore.                                                                                            |

**There is no namespace, group, or tag primitive in the spec.** Two competing proposals are open: SEP-1292 (hierarchical URIs for tools and resources, with URI-prefix filtering on every list method) and issue #1300 (groups plus tags). The MCP roadmap for the current period lists "progressive discovery: Clients learn a server's tools and resources as they need them instead of ingesting the full catalog up front" as an active work item, and the maintainers' August 2026 roadmap post says the effort is "in its opening phase" with "no named SEP and no mechanism in the text yet."

So: do not wait for a namespace standard. Use name prefixes (already done) and client-side grouping.

Sources: `https://modelcontextprotocol.io/specification/2026-07-28/server/tools`, `https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1292`, `https://modelcontextprotocol.io/development/roadmap`.

### 2.1 The spec's own client best-practices page is the blueprint

`modelcontextprotocol.org/docs/2026-07-28/develop/clients/client-best-practices` is the closest thing to an official answer, and it is written for hosts, not servers. Its content maps directly onto PixelDoll's decision:

- **Threshold, not a fixed number.** "Implement a threshold as a percentage of the context window. For example, 1%-5%. Load tool definitions. Once the threshold is reached, switch to progressive discovery." Claude Code's `ENABLE_TOOL_SEARCH=auto` implements exactly this at 10%.
- **Three layers.** Catalog (`search_tools` returns names plus one-line descriptions), Inspect (`get_tool_details` returns one full schema), Execute.
- **Detail levels.** "Let the model choose between name-only, name-and-description, or full-schema responses."
- **Group by server.** "Present tools organized by their source server so the model can reason about related capabilities."
- **Prompt caching is the trap.** This is the most important paragraph for PixelDoll:

> "Most providers cache the prompt prefix, including the `tools` array. Adding or removing tool definitions mid-conversation invalidates that cache, and the resulting miss can cost more tokens than the definitions you removed. To preserve caching: append newly discovered definitions after the cache breakpoint rather than re-sorting the `tools` array, **or route every call through a single stable `call_tool({name, args})` meta-tool so the array never changes.**"

That is the strongest argument in the literature _for_ a `call_tool` meta-tool, and it only applies to clients that mutate the array. Claude Code appends discovered tool definitions and explicitly preserves caching; OpenAI injects loaded tools "at the end of the context window" for the same reason. So the caching argument for `call_tool` mostly evaporates on modern clients, and is strongest exactly where `call_tool` is already needed (clients with a hard 100/128 cap).

---

## 3. What the model vendors now offer

### 3.1 Anthropic

**Tool search tool** (`tool_search_tool_regex_20251119`, `tool_search_tool_bm25_20251119`):

| Fact             | Value                                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Trigger guidance | "10 or more tools"; "definitions consuming more than 10K tokens"; "200+ tools" across servers                                           |
| Mechanism        | Send every definition; set `defer_loading: true`; the API searches names, descriptions, argument names, argument descriptions           |
| Default results  | 5 tool references per search, model can raise `limit`                                                                                   |
| Ceiling          | 10,000 deferred tools per request                                                                                                       |
| Accuracy claim   | Degrades past "30 to 50 available tools"                                                                                                |
| Measured gain    | Typical multi-server setup ~55K tokens → over 85% reduction; Opus 4 49% to 74% and Opus 4.5 79.5% to 88.1% on MCP evals                 |
| Caching          | Deferred tools are excluded from the system-prompt prefix, so caching is preserved                                                      |
| Constraint       | A deferred tool cannot also carry `cache_control`; at least one tool must stay non-deferred; keep the 3 to 5 hottest tools non-deferred |
| MCP form         | `mcp_toolset` with `default_config.defer_loading` per server, plus per-tool `configs`                                                   |

**Programmatic tool calling**: tools opt in with `allowed_callers: ["code_execution_20250825"]`; the model writes Python; only `stdout` returns. Measured: 43,588 to 27,297 tokens (37% fewer) on complex research tasks; internal knowledge retrieval 25.6% to 28.5%; GIA 46.5% to 51.2%.

**Tool use examples**: `input_examples` on a definition. Measured 72% to 90% accuracy on complex parameter handling. Costs tokens, so it belongs only on tools with genuinely ambiguous inputs.

Sources: `https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool`, `https://www.anthropic.com/engineering/advanced-tool-use`.

### 3.2 OpenAI

`tool_search` in the Responses API, "only `gpt-5.4` and later models," plus the Agents API.

| Fact                 | Value                                                                                                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mechanism            | Add `{"type":"tool_search"}`; mark functions `defer_loading: true`, or defer a namespace or MCP server                                                                                                                            |
| Namespaces           | Recommended over individual functions: "Models have primarily been trained to search these surfaces." "Aim to keep each namespace to fewer than 10 functions."                                                                    |
| What stays visible   | For a namespace or MCP server, only the name and description. For an individual deferred function, "the model still sees the function name and description, so in practice tool search is mostly deferring the parameter schema." |
| Caching              | "All tools are loaded at the end of the model's context window... allows the model's cache to be preserved."                                                                                                                      |
| MCP                  | "The runtime defers MCP tools and adds tool search when searchable deferred tools are available" (Agents API). No per-server config needed.                                                                                       |
| Client-executed mode | `execution: "client"` returns a `tool_search_call`, you answer with `tool_search_output`; lets discovery depend on project or tenant state                                                                                        |

The "fewer than 10 functions per namespace" and "keep each namespace description high-level" guidance is the most directly actionable number in this report for grouping PixelDoll's tools.

Source: `https://developers.openai.com/api/docs/guides/tools-tool-search.md`.

### 3.3 Codex

Codex reads `instructions` and, per OpenAI's docs, "Keep the first 512 characters self-contained so the most important guidance is available when Codex is deciding how to use the server."

Its MCP config exposes the levers that matter for a large catalog:

| Lever                              | Effect                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| `enabled_tools` / `disabled_tools` | Per-server allow and deny lists, deny applied last                            |
| `default_tools_approval_mode`      | `auto`, `prompt`, `writes`, `approve`                                         |
| `tools.<tool>.approval_mode`       | Per-tool override                                                             |
| `tools.<tool>.output_token_limit`  | Per-tool output budget, before the 20% serialization allowance                |
| `startup_readiness = "catalog"`    | A cached tool catalog satisfies readiness; calls still need a live connection |
| `features.mcp_lazy_stdio_startup`  | Start an optional stdio server on first tool call                             |

The Codex MCP page does **not** document tool search for MCP servers. But `startup_readiness = "catalog"` and a cached catalog show that Codex is already caching the list, and the OpenAI API-level `tool_search` is available to any harness on gpt-5.4+. Treat "Codex pays the full catalog" as true today but not architectural.

Source: `https://developers.openai.com/codex/mcp/`.

---

## 4. Client support matrix, today

Confidence: H = vendor primary doc, M = secondary or inferred, L = anecdotal.

| Client                        | Deferral for MCP today                                                                                                                                                                                     | Hard count                                                                                        | What it reads                                                                                                                              | Confidence                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| **Claude Code**               | **On by default.** "Only tool names and server instructions load at session start." Modes: unset/`true` (all deferred), `auto` / `auto:N` (defer past a % of context, default 10%), `false` (all upfront). | None. "The practical limit is your context window budget."                                        | `instructions`; per-tool `_meta["anthropic/alwaysLoad"]`; per-server `alwaysLoad`; `list_changed` on the v2 runtime                        | H                          |
| **Claude Desktop**            | Nothing documented in the local MCP guide. Directory connectors appear curated (Notion ~13 tools vs 60+ reference).                                                                                        | None documented                                                                                   | `instructions`, elicitation forms, URL-mode links                                                                                          | M                          |
| **Codex CLI / Desktop / IDE** | No MCP tool search documented; cached catalog exists (`startup_readiness = "catalog"`). OpenAI API `tool_search` reaches gpt-5.4+ harnesses.                                                               | None; `enabled_tools` + `output_token_limit` per tool                                             | `instructions` (first 512 chars critical), per-tool approval modes                                                                         | H for config, M for search |
| **OpenCode**                  | **Code Mode default**: tools are grouped as `tools.<server>.<tool>` in a sandbox, so schemas do not all enter the tool list. `codemode: false` opts out.                                                   | None                                                                                              | `instructions` injected into the system prompt; resources via `list_mcp_resources` / `read_mcp_resource`; `_meta["ai.opencode/sessionID"]` | H                          |
| **Cursor**                    | Per-server **folders on disk**; only a small static summary plus tool names. Measured 46.9% fewer total agent tokens on MCP-using runs.                                                                    | None documented now; older builds sent the first 40                                               | Tool names, then files                                                                                                                     | H                          |
| **VS Code / Copilot**         | Tool search for some models; virtual tools group large sets when `github.copilot.chat.virtualTools.threshold` is crossed (default 128)                                                                     | **128 per request** for everything else; error text `Cannot have more than 128 tools per request` | `instructions`; `#` tool picking; per-server tool toggles                                                                                  | H                          |
| **Windsurf / Devin**          | No search. Cascade: 100 active tools, extras silently dropped, `disabledTools` per server. Devin Local: no cap documented as of 2026-11-06.                                                                | 100 (Cascade), none (Devin Local)                                                                 | `instructions`                                                                                                                             | M                          |
| **T3 Code**                   | Inherits Claude Code or Codex                                                                                                                                                                              | Inherits                                                                                          | Inherits                                                                                                                                   | H from harness             |

Two consequences:

- **A 41K token catalog is now cheap for three of the eight clients and expensive for five.** The five are exactly the ones with hard caps: VS Code 128, Windsurf Cascade 100 (until Cascade was removed in September 2026), older Cursor 40. A 24 tool primary tier plus a meta-tool path solves all five with one mechanism.
- **Cursor's design note is a direct argument against a flat search index.** "We considered a tool search approach, but that would scatter tools across a flat index. Instead, we create one folder per server, keeping each server's tools logically grouped... so it can understand them as a cohesive unit." PixelDoll's name prefixes and next-step hints should therefore reinforce _groups_, not just individual tools.

---

## 5. Meta-tools: what the measurements say

| Pattern                                 | Evidence                                                                                                                                                      | Read                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Search-and-load vs flat list            | Anthropic: 79.5% to 88.1% (Opus 4.5), 49% to 74% (Opus 4)                                                                                                     | Search-and-load wins on accuracy, not only tokens                                                     |
| Retrieval failure dominates             | RAG-MCP: 13.62% to 43.13% selection accuracy; LiveMCPBench: retrieval errors cause roughly half of all failures at 70-server scale                            | The bottleneck is _finding_ the tool, so catalog quality beats catalog count                          |
| Retrieval-only metric, not task success | Stacklok tested 2,792 tools on Sonnet 4.5: their optimizer 94% selection accuracy vs Anthropic Tool Search 34%, with retrieval hit 98% vs 48%                 | Vendor benchmark on a retrieval metric; the direction is credible, the magnitude is not transferable  |
| Tool count is a controlled variable     | LongFuncEval: 7% to 85% degradation as in-context tool count grows; MCP-Bench (ICLR 2026) reports tool-selection and parameter-accuracy as separate scores    | Two independent metrics; PixelDoll's next-step hints mostly protect parameter accuracy, not selection |
| Coarse verb + generic invoke            | AWS `aws___call_aws`; Stripe 9 generic tools over ~150 methods; one closed-platform study reports 88% vs 64% task success for search+invoke over per-endpoint | Coarse verbs win on _task success_, but at the cost of per-tool approvals and per-tool annotations    |
| Code mode                               | Cloudflare ~1.17M to ~1,000 tokens; Anthropic 150K to 2K for a file-tree variant                                                                              | Best numbers in the field, highest engineering and security cost                                      |

### 5.1 Why a search meta-tool is risky for PixelDoll specifically

PixelDoll's paid tools carry consent semantics. A `pixeldoll_call_tool` wrapper creates three problems the literature does not solve:

1. **Approval granularity disappears.** A client can only allow or deny the tools it sees. Everything behind `call_tool` inherits one approval. PixelDoll's own budget, `request_budget`, `expectedQuote`, and irreversible-approval checks still run, so money is protected, but the user's client-side "always allow `render_frames`" cannot exist.
2. **Client-side schema validation disappears.** Today a client validates `create_character` before sending it. Through `call_tool`, the arguments are an opaque object. PixelDoll's own `validate()` in `contract.ts` covers it, which is why this is survivable, but the failure moves later and costs a round trip.
3. **Search quality becomes a product surface.** Cursor's choice shows the alternative: grouping by server and letting `rg` and `jq` do the retrieval.

### 5.2 Where a meta-tool is clearly correct

For a client with no deferral and a hard 100/128 cap, there are only three options: drop capability, show a subset with no way to reach the rest, or add a way to reach the rest. Only the third preserves autonomy. That is a correctness argument, not a token argument, and it should drive the design.

---

## 6. Workflow tools versus CRUD tools

Anthropic's guidance is explicit and matches the production evidence:

> "Instead of implementing a `list_users`, `list_events`, and `create_event` tools, consider implementing a `schedule_event` tool which finds availability and schedules an event... Instead of `get_customer_by_id`, `list_transactions`, and `list_notes`, implement a `get_customer_context` tool... Make sure each tool you build has a clear, distinct purpose... reduce the context that would have otherwise been consumed by intermediate outputs."

Three independent signals say the same thing:

- **Linear** merged `create_issue` + `update_issue` into `save_issue`, because "an agent isn't sure if an issue already exists" and the distinction caused errors.
- **AWS** turned 15,000 operations into about ten verbs.
- **Anthropic's own tool-building loop** treats redundant tool calls in transcripts as the signal to consolidate.

But the counter-evidence is equally clear, and PixelDoll has already been burned by it:

- **Consolidation can inflate.** The internal review measured the in-flight merge _growing_ the payload from 176.8 KB to 182.2 KB because each merged tool kept the union of fields. `enhance_prompt` is the pathological case: 26 properties, 6,675 bytes of schema, 1,768 tokens, 4.2% of the whole catalog, because it copies the option sets of four other tools.

So the rule has to be sharper than "merge tools":

> **Merge behavior when N calls always happen in the same order with the same intermediate decisions. Never merge schemas. If two tools share a field, put the field in one place.**

Under that rule:

| Candidate                                                                                                                     | Verdict                                                                                                                   | Why                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `create → rig → dress → pose → review`                                                                                        | **Merge into a workflow tool**, keep the parts                                                                            | Same order every time; 5 to 12 calls in the measured transcripts; `get_activity` alone is 22% of all calls |
| `trash_character`, `trash_outfit`, `trash_wardrobe_item`, `trash_move_or_state`                                               | **Merge by `kind`** into one `trash`                                                                                      | Identical outcome, identical recovery path; 4 of the 8 trash tools, about 800 tokens                       |
| `restore_character_from_trash`, `restore_asset_from_trash`                                                                    | **Merge** into one `restore`                                                                                              | Same                                                                                                       |
| `accept_or_delete_item_fix`, `accept_or_delete_appearance_edit`, `review_new_state` / `accept_new_state` / `delete_new_state` | **Merge into `finish_review`** with `keep` or `delete`                                                                    | Every review ends in one binary decision; 16 tools, 4,454 tokens today                                     |
| `export_item`, `export_move`, `export_frames`, `export_direction_version`, `export_original_generations`                      | **Merge into `export_part`** by `kind`, keep `export_character`                                                           | Same delivery machinery; 8 export tools, 2,875 tokens                                                      |
| `enhance_prompt`                                                                                                              | **Split or shrink.** Keep `text`, `name`, `kind`, and a small shared option set; point to `create_character` for the rest | 1,768 tokens for one helper                                                                                |
| `edit_item` / `edit_slot`                                                                                                     | Keep separate, but rename to reflect the object (`edit_item_rules`, `edit_category`)                                      | Different objects; the names are the problem                                                               |
| `adjust_frame` / `make_frame_room`                                                                                            | **Merge** into `resize_frame` with `mode: grow \| trim \| move`                                                           | Two names for one Studio control                                                                           |
| `restore_item_views` / `restore_frames` / `match_colors` / `accept_item_issues`                                               | **Merge into `fix_item`** with `kind`                                                                                     | Four free repairs with the same shape                                                                      |
| `capture_state`                                                                                                               | **Fold into `create_state`** as `fromFrame`                                                                               | It copies a frame, it does not create                                                                      |

---

## 7. Response design for low cognitive load

PixelDoll is already better than most servers here, so the recommendations are refinements, not a rebuild.

### 7.1 What is already right, keep it

- 100 KiB result cap with a typed "ask for less" error.
- 32 KiB inspection pages, 50 rows, 4,096-char part splitting.
- Images opt-in, one PNG per response, 8 pages, `nextImageIndex`.
- `imageDelivery.status` with `delivered` / `partial` / `omitted` and a `retry` that is one argument smaller. This is a genuinely rare pattern: the result states what the model actually has, and forbids describing art it did not receive.
- Typed error codes plus one next step.
- `next` hints capped at 4.

### 7.2 What to add

**A `responseFormat` enum** on `inspect_character`, `inspect_item`, `list_characters`, `render_frames`, and `get_activity`. Anthropic's documented pattern is `concise` vs `detailed`, and their measured example is 206 tokens vs 72 tokens, about one third. For PixelDoll `concise` would drop: palette keys, per-frame playback arrays, repeated `outfit` maps, and provenance fields, keeping ids, names, outcomes, and the one blocking fact. Default `concise`, and let agents ask for `detailed`.

This is also the honest answer to the "minimal context" goal: the same content at one third the tokens, chosen by the caller who knows what it is doing.

**Two next steps, not four.** The internal review measured 150 to 400 tokens per call of hints. Keep the first two; they carry most of the value. Drop repeated `SEE_ART` / `REVIEW_ART` boilerplate after `imageDelivery` has already been reported once in a session.

**References over payloads.** Already done for ids. Extend it once: `inspect_character` currently returns categories, colors, items, and palettes in one call. Split evidence from state (`inspect_character` returns state plus a section index; `inspect_character section colors` returns colors). The `section` enum already exists; make the default smaller.

**Pin defaults in instructions, not in schemas.** The Atlassian AGENTS.md trick: reachable facts that never change per session (direction words, standing pose rule, a cap on list sizes) belong in `instructions.md`, where they cost ~440 tokens once, not in 89 copies of `characterId` descriptions.

### 7.3 Error design, one concrete improvement

When `assertToolSupported` fails with `not_found`, the message is `No tool "X". Use tool discovery for the list.` On a client with tool search that is unhelpful: the model just searched and failed. Better:

```
No tool "X". Closest matches: create_item, create_state. If you meant one of
them, call it. Otherwise call pixeldoll_search_tools with what you are trying
to do.
```

That directly targets the dominant failure mode the benchmarks report (retrieval selecting the wrong tool among similar names) at the exact moment it happens.

---

## 8. Naming: Delete versus Move to Trash

The owner's rule is a compatibility promise to the user, and three names in the current catalog break it.

| Current name                                                                                               | Behavior                                    | Problem                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delete_trash_entry`                                                                                       | Permanent, requires approval                | Correct. Keep.                                                                                                                                                               |
| `delete_draft`, `delete_new_move`, `delete_new_state`, `delete_failed_character`                           | Permanent                                   | Correct names. `delete_failed_character`'s description says "Studio labels this action Discard," which is a user-facing mismatch worth flagging, not fixing here.            |
| `cancel_draft`, `cancel_operation`                                                                         | Stops work, keeps the record                | Correct.                                                                                                                                                                     |
| `trash_character`, `trash_outfit`, `trash_wardrobe_item`, `trash_move_or_state`                            | Recoverable                                 | Correct.                                                                                                                                                                     |
| `accept_or_delete_item_fix`, `accept_or_delete_appearance_edit`, `reset_preferences_or_delete_suggestions` | Two different permanence levels in one name | **Wrong.** An agent reading the name cannot tell which branch is destructive. Split into `keep_*` and `delete_*`, and let `destructiveHint` be true only on the delete half. |

The annotation side already exists (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) but the MCP spec warns that clients "MUST consider tool annotations to be untrusted unless they come from trusted servers." So the **name and description must carry the permanence, not the annotation alone.** Concretely: every recoverable tool's description should contain "recoverable" and name `list_trash`; every permanent tool's description should contain "permanently" and name what is lost. Most already do. The three `*_or_delete_*` tools do not.

---

## 9. PixelDoll as measured today

All numbers measured on this checkout with byte counts and a 4.43 bytes-per-token ratio calibrated against the prior review's wire measurement.

### 9.1 Catalog

| Measure                                                     | Value                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| Tools                                                       | 136                                                         |
| Minified catalog JSON                                       | 182,063 bytes                                               |
| Estimated wire `tools/list`                                 | ~41,100 tokens                                              |
| Average per tool                                            | 1,339 bytes, ~302 tokens                                    |
| `title` bytes                                               | 3,371 (~761 tokens)                                         |
| Custom `_meta` bytes                                        | 272 (~61 tokens, already trimmed since the prior review)    |
| `inputSchema` share                                         | ~57% (prior measurement, structure unchanged)               |
| Duplicate property descriptions                             | 11,584 bytes (~2,615 tokens)                                |
| `requestId` + `expectedQuote` + `acceptWarnings` + `dryRun` | 807 bytes × ~13 paid tools ≈ 10,500 bytes (~2,370 tokens)   |
| Largest tool                                                | `enhance_prompt`, 7,538 bytes, 26 properties, ~1,768 tokens |
| Description bytes: min / median / max                       | 64 / 283 / 1,091                                            |
| Tools with 0 / 1 / 2+ properties                            | 5 / 23 / 108                                                |

### 9.2 What agents actually call

From 214 JSONL transcripts across 36 journey directories (810 model steps, 939 tool calls, 49 distinct tools):

| Tool                               |   Calls |
| ---------------------------------- | ------: |
| `get_activity`                     |     211 |
| `render_frames`                    |      95 |
| `create_item`                      |      95 |
| `inspect_character`                |      78 |
| `pose_equipment`                   |      69 |
| `pixeldoll_overview`               |      62 |
| `request_budget`                   |      59 |
| `inspect_item`                     |      53 |
| `add_move`                         |      21 |
| `export_character`                 |      20 |
| `setup_character_rig`              |      17 |
| `list_characters`                  |      15 |
| `set_outfit`, `set_color`          | 14 each |
| `accept_move`                      |      14 |
| `save_outfit`, `list_shared_items` | 10 each |

**98 of 136 tools were never called in any transcript.** That is not proof they are useless: the journeys are three scenarios (`a`, `i`, `k`) plus repros, not a feature tour, and some tool names have since been renamed. What it does establish is which tools are _primary_, which is the only claim needed to build a primary tier.

Two facts worth noting for design:

- `get_activity` is called 211 times, more than any other tool, and 22% of all 939 calls. It is the polling loop. Any workflow tool that removes the need to poll `get_activity` is worth more than any schema trim.
- Token accounting from the runs: first-step input averaged 27,337 tokens (max 47,952) and cached steps averaged 48,058 cache-read tokens. So the catalog is being paid for, but on cached steps it is a cache read, which is why the runs stay cheap while still carrying the context.

### 9.3 What a tier would cost

| Tier                                                         | Tools |   Bytes | Tokens |
| ------------------------------------------------------------ | ----: | ------: | -----: |
| Full catalog                                                 |   136 | 182,063 | 41,100 |
| All 34 catalog tools whose names appear in transcripts       |    34 |  60,053 | 13,556 |
| The 24 tool primary tier proposed in §10.3                   |    24 |  52,585 | 11,870 |
| Same 24 without `title` and `_meta`                          |    24 |  51,896 | 11,715 |
| The 15 tool subset of that tier, without `title` and `_meta` |    15 |  34,096 |  7,697 |

The 24 tool tier lands at 11,870 tokens, within 10% of the internal review's independently measured 20 tool figure of 10,810, and it covers every workflow seen in the transcripts including the free pixel edit. Treat 11.9K as the number for a capped client.

---

## 10. Recommended architecture

The design below keeps every capability, is built only from mechanisms that exist in the 2026-07-28 spec or in shipped client features, and is ordered so each step is independently shippable.

### 10.1 Shape

```
Server instructions (~440 tokens, always)
  |  index of 8 groups, paid protocol, Delete vs Trash, ids
  v
Primary tier (24 tools, 11.9K tokens, ~10.6K after the §10.7 trim)
  |  marked _meta.anthropic/alwaysLoad = true, listed first
  v
Discoverable tier (~90 tools)
  |  listed for clients that defer (Claude Code, Cursor, Codex on gpt-5.4+,
  |  VS Code with a search model, OpenCode Code Mode)
  |  reachable via 3 meta-tools for clients that cannot defer
  v
Workflow tier (6 to 8 tools)
  |  server-side loops over the same handlers
  v
Resources and prompts (procedure and reference material, fetched not listed)
```

### 10.2 Tier 0: server instructions

Rewrite `instructions.md` in this order, within the current 2,048-byte budget and well inside Claude Code's 4,096-character cap:

1. **First 512 characters must stand alone** (Codex requirement): what PixelDoll is, the paid rule (dry run, quote, `requestId`, never resend), and "Delete is permanent, Trash is recoverable."
2. **Capability index.** One line per group with its tool count: "Characters (21), Dressing (26), Animation (21), Review (13), Export (10), Library (13), Cloud (16), Settings (16)." Then one sentence that depends on the connection: "Every other tool is available; call it by name" on Path A, or "Search `pixeldoll_search_tools` for anything not listed here" on Path B. `overview.ts` already builds text conditionally from `has()`, so this is the same pattern. See §10.8 for the measured counts.
3. Pinned facts: direction words, standing pose rule, `get_activity` polling rule, and a maximum `limit` for lists.

Do not repeat the guide inside `pixeldoll_overview`. Send it once as instructions, and give `pixeldoll_overview` a `topic` argument (`recipes`, `groups`, `paid`, `studioOnly`) that returns one block on request. That removes about 1,900 tokens from every session that follows the "call overview first" instruction.

### 10.3 Tier 1: the primary set

Twenty-four tools, chosen from measured usage plus the entry points a task cannot start without. This exact set measures **11,870 tokens**. Every included tool is either called in the transcripts or is the only way to start or finish a task the transcripts show.

| Group                              | Tools                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| **Orientation** (3)                | `pixeldoll_overview`, `list_characters`, `set_view`                             |
| **Inspection** (2)                 | `inspect_character`, `inspect_item`                                             |
| **Open and look** (2)              | `open_character`, `render_frames`                                               |
| **Generation** (5)                 | `create_character`, `create_item`, `add_move`, `pose_equipment`, `create_state` |
| **Editing** (1)                    | `edit_appearance`                                                               |
| **Review and decide** (3)          | `accept_draft`, `accept_new_move`, `review_item_fix`                            |
| **Rigging** (1)                    | `fit_state_joints`                                                              |
| **Dress and color** (2)            | `wear_items`, `set_color`                                                       |
| **Free pixel edit** (2)            | `read_frame_pixels`, `edit_frame_pixels`                                        |
| **Budget, progress, delivery** (3) | `request_budget`, `get_activity`, `export_character`                            |

That is 24. The six largest definitions in the set are `add_move` (5,938 bytes), `create_character` (4,148), `export_character` (3,643), `create_state` (3,462), `create_item` (3,376) and `render_frames` (3,112); together they are 45% of the tier. If a smaller tier is needed, dropping `create_state`, `edit_appearance`, `fit_state_joints`, `review_item_fix`, `read_frame_pixels`, `edit_frame_pixels`, `set_view`, `inspect_item` and `accept_draft` leaves 15 tools at 7,697 tokens.

Rules for membership: a tool is primary if (a) it appears in the measured call table, or (b) a task cannot start without it, or (c) it is the terminal step of the most common workflow. `pixeldoll_overview` is primary only because it is the documented entry point; make it cheap by moving the recipe book behind its `topic` argument (§10.2).

Mark each primary tool `_meta: { "anthropic/alwaysLoad": true }`. That is the one client-specific field that is safe to send to every client: unknown clients ignore unknown `_meta` keys, and Claude Code documents the behavior. For OpenAI, the equivalent is the namespace description, which is covered by 10.4.

### 10.4 Tier 2: discovery, two paths, one catalog

**Path A, preferred: let the client defer.** Send the full catalog in deterministic group order, with each group's tools contiguous and name-prefixed. This satisfies OpenAI's "namespace" recommendation at the only level MCP gives us: ordering plus prefixes plus a group description in the instructions. Do not invent a `pixeldoll_<group>_` prefix per tool: names would grow, and Cursor's per-server folders already group them anyway.

**Path B, fallback: three meta-tools, listed only where needed.**

| Tool                      | Arguments                                                                                        | Returns                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `pixeldoll_search_tools`  | `query`, `detail: names \| summaries \| schemas` (default `names`), `group`, `limit` (default 8) | Matching names and one-line descriptions. `schemas` only for an explicit request, max 3 tools |
| `pixeldoll_describe_tool` | `name`                                                                                           | One full definition, exactly as `tools/list` would carry it                                   |
| `pixeldoll_call_tool`     | `name`, `arguments`                                                                              | The inner tool's result, unchanged, including `imageDelivery` and `next`                      |

Selection between paths: read the client name the broker already has, plus a per-app override in Settings > AI apps with three choices (Auto, Full list, Primary only). Default Auto:

| Client                                                             | Path                                             |
| ------------------------------------------------------------------ | ------------------------------------------------ |
| Claude Code (`claude-code`, `claude`, T3 Code on the Claude route) | A                                                |
| Cursor                                                             | A                                                |
| Codex (`codex`, `codex-cli`, chatgpt desktop on the Codex host)    | A                                                |
| OpenCode                                                           | A                                                |
| VS Code / Copilot                                                  | B, unless the app reports a search-capable model |
| Windsurf / Devin                                                   | B                                                |
| Unknown client                                                     | B                                                |

Path B is a correctness fallback for caps, not a context optimization. Say so in the docs so nobody re-litigates it.

Implementation notes for Path B:

- `pixeldoll_call_tool` must run the same `assertToolSupported` validation, budget checks, approvals, and `waitsForUser` logic as a direct call. The handler layer already funnels through one place; do not bypass it.
- Return the inner result **unwrapped**, not nested under a `result` key, so `imageDelivery` and `next` stay at the top level.
- Inside `call_tool`, if a tool is not in the caller's allowed set (feature gate, transport), return the same `unsupported` error a direct call would.
- Do not list `pixeldoll_call_tool` on a connection that also lists the target tools; that would create two ways to spend money and double the approval surface.

### 10.5 Tier 3: workflow tools, the real automation win

Each of these replaces a call chain that appears in the transcripts. They take the same arguments as the pieces, run the same handlers, loop internally, and return one bounded result plus `next`. They do not replace the pieces.

| New tool            | Replaces                                                                                                                                 | Measured chain length                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `make_character`    | `create_character` → `open_character` → `setup_character_rig` → optional dress                                                           | 3 to 5 calls                                                          |
| `dress_character`   | for each named piece: `create_item` → `get_activity` poll → `inspect_item` → `accept_draft`; then `pose_equipment`; then `render_frames` | 8 to 20 calls per outfit; `get_activity` is 22% of all measured calls |
| `animate_character` | `add_move` → `render_frames review` → `accept_new_move` → `pose_equipment`                                                               | 4 to 8 calls                                                          |
| `fix_frames`        | `render_frames` → `pose_equipment fix\|redraw` per direction → `review_item_fix` → `accept_or_delete_item_fix`                           | 4 to 10 calls                                                         |
| `finish_review`     | any `accept_*` / `delete_*` pair, with the kind derived from the id                                                                      | 2 calls, 16 tools today                                               |
| `export_pack`       | `export_character` plus per-part exports                                                                                                 | 2 to 6 calls                                                          |

Design rules for these:

- **One quote, one budget request, one `requestId`.** The chain today repeats the paid-start protocol up to 20 times. Batching it is the single largest token and consent win available, because it turns 20 dry runs into one.
- **Progress through `get_activity`, not through the result.** Return `activityId` immediately and let the existing tool report progress, exactly as `create_state` already does.
- **Stop at the first review gate.** A workflow must not auto-accept art. Return the review sheet and stop, with `next` naming `finish_review`.
- **Bounded failure.** If part 3 of 5 fails, return what succeeded, what did not, and the `activityId` of the failure. Do not roll back; PixelDoll's Trash and Activity already make partial work recoverable.

If `dress_character` lands, it removes the `get_activity` polling loop from the common path, and that loop is 211 of 939 measured calls.

### 10.6 Tier 4: no sandbox, no code mode

Recommend explicitly against a Code-Mode-style executor in the Rust sidecar, for four reasons:

1. **The problem it solves barely exists here.** Code mode's measured win comes from (a) huge generic API surfaces and (b) intermediate results flowing through the model. PixelDoll's surface is a fixed 136 domain verbs, results are capped at 100 KiB, and results are ids rather than payloads. The largest realistic intermediate is a frame sheet, and that is a PNG the agent must look at anyway.
2. **The security surface is large and the benefit is not.** Cloudflare needed V8 isolates with no network. PixelDoll's sidecar would need a JS runtime, resource limits, per-call authorization from the sandbox, and a story for `request_folder_access` and approvals issued from inside generated code.
3. **It would break the consent model.** A generated script that calls `delete_trash_entry` cannot show the user PixelDoll's approval prompt in the middle of a script run without a broker-mediated pause, which is exactly the machinery the current design avoids.
4. **Workflow tools deliver most of the same win.** Anthropic's "code execution" win has two halves: loading fewer definitions, and keeping intermediate results out of context. Tier 1 and 2 handle the first. Tier 3 handles the second for the chains that matter, with ordinary reviewable code.

Revisit only if agents start asking for loops that PixelDoll cannot anticipate, which the transcripts do not show.

### 10.7 Protocol hygiene

| Change                                                                                       | Why                                                                     | Where                                                                  |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `cursor` / `nextCursor` on `tools/list`, page budget ~40 KiB                                 | Remove the 256 KiB `TooLarge` hard stop near 195 tools                  | `desktop/mcp/src/server.rs`                                            |
| `ttlMs` and `cacheScope` on the list                                                         | Spec 2026-07-28 caching; reduces repeated discovery                     | `desktop/mcp/src/server.rs`                                            |
| `listChanged: true` plus `subscriptions/listen`                                              | Feature gates change mid-session today with no notification             | `server.rs`, `broker.rs`                                               |
| Emit a change when folder, sync, GitHub, or chat confirmation flips                          | Functional bug, not just context                                        | `toolCatalog.ts` callers                                               |
| Drop `title` from every definition                                                           | 761 tokens, no capability loss, spec calls it display-only              | `catalog.json`                                                         |
| Collapse `dryRun` / `expectedQuote` / `requestId` / `acceptWarnings` into one `start` object | ~2,370 tokens; also makes the paid protocol one concept instead of four | `catalog.json`, `contract.ts`, handlers                                |
| Deduplicate the 11,584 bytes of repeated property descriptions via `$defs` + `$ref`          | ~2,615 tokens; spec supports `$ref` resolution                          | `catalog.json`                                                         |
| Add `responseFormat: concise \| detailed`                                                    | ~3x token reduction on the largest responses                            | `inspect_character`, `inspect_item`, `list_characters`, `get_activity` |
| Keep `outputSchema` out for now                                                              | Clients still drop images or whole results with `structuredContent`     | already documented in `mcp-gaps.md`                                    |

Combined effect on the full catalog: 41,100 to roughly 35,400 tokens, about 14%, with zero capability loss. Combined with Tier 1, a capped client goes from 41,100 to 11,870, then to roughly 10,600 once the shared paid-start object lands, because six of the 24 primary tools are paid.

### 10.8 Groups, named

Use these eight names in instructions, next-step hints, and the Settings override. Keep them stable: they are the only grouping vocabulary an agent sees.

| Group          | Tools | Contains                                                                                                                                                             |
| -------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Characters** |    21 | list, inspect, open, create, import, copy demo, rig, directions, identity, body fit, frame size                                                                      |
| **Dressing**   |    26 | items, drafts, slots, colors, outfits, layer order, handedness, follow, mount seat, shared fittings, Try On                                                          |
| **Animation**  |    21 | moves, states, posing, joints, `capture_state`, frame pixels, rig joints, play role                                                                                  |
| **Review**     |    13 | `pixeldoll_overview`, render, play sequence, `inspect_item`, accept and delete families, stopped work, retry, `resume_queue`, `set_view`                             |
| **Export**     |    10 | character, parts, frames, originals, share, replace frames, project folder publish                                                                                   |
| **Library**    |    13 | trash, restore, delete, undo and redo, backups                                                                                                                       |
| **Cloud**      |    16 | sync, conflicts, recovery, recovery import, team library, GitHub publish, project and export folders                                                                 |
| **Settings**   |    16 | preferences, suggestions, account, estimates, release notes, PixelLab connect, problem report, `confirm_request`, `request_budget`, `get_activity`, `enhance_prompt` |

These counts are measured from the current catalog and sum to 136, so the instructions can state them without drifting. Membership shifts when tools merge; regenerate the counts from `catalog.json` rather than hand-editing them.

---

## 11. Migration order

Each step is independently shippable and independently measurable.

| Step | Change                                                                                                              | Proves                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1    | Trim `title`, dedupe property descriptions, consolidate the paid-start fields                                       | 41,100 → ~35,400 tokens, all tests green                      |
| 2    | Reorder `instructions.md` for the 512-character rule, add the group index, stop duplicating the guide in `overview` | Codex sessions improve; ~1,900 tokens per session gone        |
| 3    | `list_changed` + pagination + `ttlMs`                                                                               | No stale catalogs; no `TooLarge`                              |
| 4    | Define the 24 tool primary tier and mark `alwaysLoad`                                                               | 41,100 → 11,870 for capped clients                            |
| 5    | Add the three meta-tools behind the Auto policy                                                                     | Capability preserved on VS Code and Windsurf                  |
| 6    | `finish_review`, `trash`, `restore`, `export_part`                                                                  | 136 → about 115 definitions, no capability lost               |
| 7    | `dress_character`, `animate_character`, `fix_frames`                                                                | `get_activity` calls per task drop; call counts per task drop |
| 8    | `responseFormat: concise`                                                                                           | Per-call response tokens drop about two thirds                |

Do steps 6 and 7 only after re-running the journey suite, because the transcripts are the only evidence of which chains are real, and they were recorded against a catalog that has since changed.

---

## 12. What this report does not establish

| Claim                                                        | Status                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `pixeldoll_overview` costs 2,555 tokens per session          | Carried over from the prior review's code reconstruction, not re-measured live              |
| Claude Desktop pays the full catalog                         | Inference from absent documentation; not measured on a current build                        |
| Codex pays the full catalog                                  | True for the documented MCP path today; OpenAI's API-level `tool_search` may reach it later |
| Notion's Claude directory listing is curated by Anthropic    | Observed difference (13 vs 60+), mechanism unverified                                       |
| Stacklok's 94% vs 34%                                        | Vendor benchmark on a retrieval metric, not task success                                    |
| The 98 uncalled tools are unnecessary                        | Not shown. Absence in three scenarios is not evidence of no purpose                         |
| `get_activity` dominance is caused by missing workflow tools | Plausible and consistent with the transcripts, but not isolated by an experiment            |

The one experiment worth running before step 7: replay the three journey scenarios against a build with `dress_character` and count calls and tokens. That is free, uses stored frames, and answers the workflow-tool question directly.

---

## 13. Sources

**Specification and standards**

- MCP specification, Tools (2026-07-28): https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- MCP client best practices (progressive discovery, code mode, prompt caching): https://modelcontextprotocol.org/docs/2026-07-28/develop/clients/client-best-practices
- MCP roadmap: https://modelcontextprotocol.io/development/roadmap
- SEP: namespaces using URIs (issue 1292): https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1292
- SEP-2636 tool manifests: https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2636
- Groups and tags proposal (issue 1300), referenced from SEP-1292

**Anthropic**

- Tool search tool: https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
- Advanced tool use (tool search, programmatic tool calling, tool use examples): https://www.anthropic.com/engineering/advanced-tool-use
- Code execution with MCP: https://www.anthropic.com/engineering/code-execution-with-mcp
- Writing effective tools for agents: https://www.anthropic.com/engineering/writing-tools-for-agents
- Claude Code, MCP (tool search defaults, `alwaysLoad`, description caps, `list_changed`): https://code.claude.com/docs/en/mcp

**OpenAI**

- Tool search in the Responses and Agents APIs: https://developers.openai.com/api/docs/guides/tools-tool-search.md
- Codex MCP: https://developers.openai.com/codex/mcp/

**Other clients**

- Cursor, dynamic context discovery: https://cursor.com/blog/dynamic-context-discovery
- OpenCode, MCP servers (Code Mode, names, instructions, resources): https://opencode.ai/docs/mcp-servers/
- VS Code AI settings (`chat.copilot.virtualTools.threshold`): https://code.visualstudio.com/docs/agents/reference/ai-settings
- Windsurf / Devin MCP limits: https://www.mcpbundles.com/blog/windsurf-mcp-tools

**Servers**

- GitHub MCP remote server (toolsets, headers, URLs): https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md
- GitHub MCP, removal of dynamic toolsets (PR 2512): https://github.com/github/github-mcp-server/pull/2512
- GitHub MCP, dynamic tool selection feedback (issue 275): https://github.com/github/github-mcp-server/issues/275
- Atlassian MCP server (primary tools, `tools=all`, permission groups): https://github.com/atlassian/atlassian-mcp-server/blob/main/README.md
- AWS Agent Toolkit user guide (tool names): https://docs.aws.amazon.com/agent-toolkit/latest/userguide/mcp-ug.pdf
- AWS MCP Server overview (secondary, ~10 tools / 15,000 operations): https://mcp.directory/blog/aws-mcp-server-complete-guide-2026
- Sentry MCP live tool list (secondary): https://getroutines.ai/mcp/sentry
- Stripe MCP tool list: https://hub.docker.com/mcp/server/stripe
- Notion MCP tool counts (secondary): https://www.scalekit.com/blog/notion-mcp-vs-api
- Linear MCP (secondary, `save_issue` merge): https://chatforest.com/reviews/linear-mcp-server
- Playwright MCP (`--caps`, CLI-vs-MCP note): https://github.com/microsoft/playwright-mcp
- Cloudflare Code Mode: https://blog.cloudflare.com/code-mode/

**Measurements and benchmarks**

- RAG-MCP (arXiv 2505.03275): https://arxiv.org/abs/2505.03275
- MCP-Bench, ICLR 2026 (tool selection and parameter accuracy as separate scores): https://proceedings.iclr.cc/paper_files/paper/2026/file/9e4b14eb6f16fe7b5818a8d633a0606a-Paper-Conference.pdf
- MCPToolBench++: https://www.alphaxiv.org/overview/2508.07575
- Stacklok MCP Optimizer vs Anthropic Tool Search (vendor benchmark): https://stacklok.com/blog/stackloks-mcp-optimizer-vs-anthropics-tool-search-tool-a-head-to-head-comparison
- Practitioner meta-analysis of architecture benchmarks, including LongFuncEval and LiveMCPBench citations: https://github.com/txn2/mcp-data-platform/issues/1027
- BM25 / TF-IDF / hybrid for MCP tool discovery: https://www.stackone.com/blog/mcp-tool-search-bm25-tfidf-hybrid

**Prior internal work**

- `docs/research/2026-12-07-mcp-context-load/README.md`
- `docs/architecture/desktop-mcp.md`, `mcp-autonomy.md`, `mcp-gaps.md`
- `app/src/studio/automation/{catalog.json,toolCatalog.ts,contract.ts,overview.ts,next.ts,imageDelivery.ts,instructions.md}`
- `desktop/target/agent-journey/*/` (214 JSONL transcripts, 36 runs, 939 tool calls)
