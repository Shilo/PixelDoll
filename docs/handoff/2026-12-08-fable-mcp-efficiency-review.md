# Handoff: review PixelDoll's MCP server for efficiency and full autonomy

For: Fable (independent reviewer). From: the coordinating agent on branch `feat/desktop-mcp` (PR #14), at commit `27d231e85`
or later. Date: 2026-12-08.

You are asked to review, challenge and propose concrete changes. Be adversarial: question every tool, every field in every
reply and every step an agent must take. The coordinating agent will challenge your findings, then implement the valid ones.
Write findings, not edits, unless a finding is a one-line fix you can prove.

## 1. What the owner wants (binding goals)

1. **Full autonomy.** An AI app (Claude Code, Codex, Cursor, VS Code, OpenCode, Claude Desktop, in-browser agents) must be
   able to do everything a person can do in PixelDoll Studio, with no trimming of capability
   ([parity record](../architecture/mcp-gaps.md)). The user should only have to act for things only a person may do:
   signing in, entering the PixelLab key, granting AI app access, granting folders, and approving spending or
   irreversible actions. Even those should be answerable inside the AI app, so opening PixelDoll's window is optional.
2. **Efficiency.** Minimize context rot and cognitive load for the agent: fewer tokens in the tool list, fewer tokens per
   reply, fewer calls per task, fewer polling loops, fewer dead ends and retries.
3. **Fewer, higher-level tools where it helps.** Combine tools whose split serves no agent, move multi-step chains to the
   server, remove tools with no purpose, but never reduce what an agent can do.
4. **Industry best practice.** Follow the MCP specification (2026-07-28 current, older revisions still served) and what
   current clients actually do with tool lists, server instructions, elicitation, `listChanged`, deferred tool loading
   and tool annotations.
5. **Safety stays.** Paid PixelLab work is real money: no spending without approval, never charge twice, never auto-resend a
   paid request. Permanent deletion always says "Delete"; recoverable removal says "Move to Trash". Deleting all local work
   stays out of MCP on purpose.

The owner's own words for this round are in
[00-owner-goals.md](../research/2026-12-07-mcp-context-load/reviews/00-owner-goals.md).

## 2. Product context in two paragraphs

PixelDoll ([AGENTS.md](../../AGENTS.md), [PRODUCT.md](../../PRODUCT.md)) is a client-side Svelte app for paper-doll
character sprites. PixelLab generates one composited image per call; PixelDoll turns that into a frozen base body (4 or 8
directions, several Moves) plus one transparent layer per item that lines up on every frame, then exports per-layer
spritesheets for game engines. Paid PixelLab work goes browser-direct with the user's own key.

The Desktop app (Tauri) embeds the hosted Studio and runs a local MCP server: `pixeldoll-mcp` (Rust, rmcp 3.12) is a stdio
companion each AI app launches; it talks over local IPC to a broker in the shell, which forwards calls to the Studio
renderer, where the tools run against the same state and Undo history the user sees. The web build also exposes the same
tools to in-browser agents (WebMCP) and an in-app assistant.

## 3. Where everything lives

| Area | Path |
|---|---|
| Tool catalog (names, titles, descriptions, input schemas, annotations, Desktop timeouts) | `app/src/studio/automation/catalog.json` |
| Which tools each transport lists, discovery gates (sync, GitHub, folders, chat mode) | `app/src/studio/automation/toolCatalog.ts` |
| Server instructions (sent at initialize, max 2,048 bytes, paid rules in the first 512) | `app/src/studio/automation/instructions.md` |
| `pixeldoll_overview` recipes and state summary | `app/src/studio/automation/overview.ts` |
| Next-step hints in replies | `app/src/studio/automation/next.ts` |
| Things only Studio does, and why | `app/src/studio/automation/studioOnly.ts`, `docs/architecture/mcp-gaps.md` |
| Tool handlers | `app/src/studio/automation/*Tools.ts`, `tools.ts` (dispatch, delivery defaults) |
| Paid contract: quotes, budgets, one-call start, receipts, duplicate guard | `app/src/studio/automation/paid/` |
| Approvals, answering in the AI app (elicitation forms, URL pages), notifications, chat confirm | `paid/approval.ts`, `paid/hostForms.ts`, `callContext.ts`, `interactions.ts`, `confirmRequest.ts`, `app/src/desktop/hostQuestions.ts`, `hostPages.ts`, `notifications.ts` |
| Progress and waiting | `app/src/studio/automation/activity.ts` (`get_activity`) |
| Image delivery (inline PNG vs files) | `imageDelivery.ts`, `delivery.ts`, `presentResult.ts` |
| MCP companion and broker (Rust) | `desktop/mcp/src/server.rs`, `broker.rs`, `ipc.rs` |
| Shell (spending caps, folders, loopback pages, notifications) | `desktop/src-tauri/src/` (`spending.rs`, `agent_folder.rs`, `loopback.rs`, `notify.rs`, `project_folder.rs`) |
| Contracts and conventions for agents | `docs/agent-integration.md` (see "Tool contract conventions") |
| Desktop architecture, consent, trust model | `docs/architecture/desktop-mcp.md` |
| Context-load research and the current plan | `docs/research/2026-12-07-mcp-context-load/` (`README.md`, `decision.md`, `reviews/A` to `J`) |
| Human-readable tool list (may be stale) | `docs/mcp-tools.html` (untracked, generated before Phases 1 to 3) |
| Tests | `app/test/unit/` (catalog budget, conventions, paid, approvals), `desktop/test/mcp.test.mjs` (native end to end), `desktop/test/agent-journey.mjs` (live AI clients) |

## 4. Current state (measured at `27d231e85`)

- **136 tools**, 12 paid. Catalog about **164 KB minified** (cap 256 KiB, budget test in unit tests).
- **Largest definitions (bytes):** `add_move` 4,992, `create_character` 3,698, `export_character` 3,568,
  `import_local_character` 2,962, `render_play_sequence` 2,884, `render_frames` 2,809, `create_item` 2,805,
  `create_state` 2,722, `edit_slot` 2,625, `pose_equipment` 2,568, `edit_frame_pixels` 2,412, `edit_appearance` 2,381.
- **Server instructions:** 1,969 bytes.
- **Always loaded** for clients that defer tool loading (`anthropic/alwaysLoad`, set in `desktop/mcp/src/broker.rs`):
  `pixeldoll_overview`, `list_characters`, `inspect_character`, `get_activity`, `render_frames`.
- **One `tools/list` page**, no pagination (Cursor reads only the first page). `listChanged` is declared and sent when
  settings change the list.
- **Replies are concise by default** with `detail: "full"` on heavy read tools (Phase 1). `get_activity` waits up to 50
  seconds and wakes only on outcomes (finished, saved, stopped, failed, needs approval), never on percentage progress.
- **Paid start in one call** (Phase 2): `expectedQuote` is optional; a start proceeds when an approved budget covers its
  maximum; otherwise the same call asks the user once and starts only if the plan still matches. Optional
  `maxGenerations`. `requestId` (UUID v4) replay protection unchanged.
- **Server-side chaining** (Phase 3): optional posing on named Moves priced into the item quote (starts only after the
  design is kept), batch posing with a `skipped` list, prerequisites priced into the parent quote, keep actions wait
  instead of failing busy, renders shrink to fit, one recovery path for stopped work.
- **Answering in the AI app:** MCP elicitation forms (2026-07-28 input_required/MRTR and legacy `elicitation/create`),
  URL mode for the one-time PixelLab key page and Cloud Sync sign-in on 127.0.0.1, system notifications for clients
  without forms, opt-in "confirm in chat" (10 generations per request, 30 per day), with native daily allowances.

### Live measurements (DeepSeek 4.1 Flash Low through OpenCode, 13 scenarios, all passing)

| | Before Phase 1 | After Phases 1 and 2 |
|---|---:|---:|
| Calls | 281 | 248 |
| Reply text the agent read | 991K characters | 482K |
| Model input tokens | 16.7M | 11.8M |

Gates from `decision.md` not yet met: `get_activity` is still about 23% of calls (target at most 12%); agents still often
dry run before a paid start although it is optional; the full character-to-export journey target is at most 45 calls and
3.5M input tokens (was 75 and 7.64M). Phase 3 has not had a live round yet.

## 5. Plan not yet approved by the owner (challenge it)

- **Phase 4, merges and renames:** about 95 tools from 136. Merge look-alike tools by family (for example per-type keep
  and discard tools into `keep_result` and `delete_result`), never mixing reads with writes, and keep Move to Trash,
  Restore and permanent Delete as separate tools. Every capability mapped (see review H's feature map).
- **Phase 5, Compact profile:** for clients that load every tool up front, about 21 main tools plus `pixeldoll_read` and
  `pixeldoll_change` that reach the rest, chosen Auto by client name with an Auto, Full or Compact override per AI app.

Decide whether each is worth it, whether the boundaries are right, and whether something simpler gets the same win.

## 6. What to review, concretely

Answer each with evidence (file and line, measured bytes or tokens, or a cited source), a verdict and a proposed change.

1. **Every tool's purpose.** For all 136: who calls it, in which workflow, and could it merge, move server side, become an
   option on another tool, or go. Flag tools no recipe or scenario ever needs. Flag splits that only mirror Studio's UI.
2. **Tool list cost.** Tokens for the full list and per tool. Description and schema bloat: repeated phrases, internal
   detail, enum lists, examples that belong in the overview. Whether the five always-loaded tools are the right five.
3. **Reply cost.** For the common tools (overview, inspect_character, list_characters, render_frames, get_activity,
   create_*, pose_equipment, export_character), what each concise reply contains that an agent never uses, and what it
   lacks that forces another call. Check image delivery: inline PNG size versus usefulness.
4. **Call count per workflow.** Walk the recipes in `overview.ts` and the scenarios in `desktop/test/agent-journey.mjs`.
   Count calls; find chains the server could do itself; find where agents poll; find where a dry run is still needed.
5. **Discovery.** Deferred loading, `alwaysLoad`, `listChanged`, one page versus pagination, server instructions and their
   placement, overview size. Compare with the 2026-07-28 spec and with what current clients do; cite sources.
6. **Autonomy gaps.** Anything an agent still cannot do, or must ask the user for when policy does not require it. Check
   `studioOnly.ts` and `mcp-gaps.md`.
7. **Safety regressions.** Any path to spend without approval, spend twice, resend a paid request, lose a receipt, or
   delete without "Delete" wording. Any approval an agent can answer for the user.
8. **Errors and recovery.** Are refusals short, coded and actionable (one next step)? Any error that sends agents in
   circles?
9. **Phases 4 and 5.** Go or no-go, with a better alternative if you see one.

## 7. How to verify claims cheaply

- Read the catalog and handlers; measure with Node (`JSON.stringify(tool).length`), or count tokens with any tokenizer.
- Unit tests: from `app/`, `npm test -- <filter>` (Node at `%LOCALAPPDATA%\PixelDoll\toolchains\node-v24.22.1-win-x64`).
- Transcripts of live runs (real tool calls and replies) are in `desktop/target/agent-journey/<timestamp>/` on the owner's
  machine; the review folder quotes many of them.
- Do not run paid PixelLab work, live journeys or the Desktop end-to-end tests without the owner's approval; they cost
  real credits or occupy the shared machine. Never print or commit a PixelLab key or `.env`. Never read PixelLab's own
  source code; use only public docs and real API responses.

## 8. What to return

One Markdown report with:

1. A short verdict: are we following best practice, and what are the three biggest remaining wins?
2. A findings table: id, area, finding, evidence, impact (tokens, calls or risk), proposed change, confidence.
3. A per-tool table for all 136 tools: keep, merge into X, make an option of Y, move server side, or remove, with one line
   of reasoning.
4. A go or no-go on Phases 4 and 5, with any redesign.
5. Anything in this handoff you believe is wrong.
