# Handoff: review PixelDoll's MCP server for efficiency and full autonomy

For: Fable (independent reviewer). From: the coordinating agent on branch `feat/desktop-mcp` (PR #14), at commit `27d231e85`
or later. Date: 2026-12-08.

You are asked to review, challenge and propose concrete changes. Be adversarial: question every tool, every field in every
reply and every step an agent must take. Send your report straight to the coordinating session
(`a3fe60b4-918e-4b34-94cc-bcfbf45b4261`, see section 8), which will challenge your findings; challenge its answers in
turn until each one is settled, then it implements the valid ones.
Write findings, not edits, unless a finding is a one-line fix you can prove.

## 0. How to approach this review

- **Challenge everything.** Nothing in this branch, this handoff or the earlier reviews is settled. That includes the tool
  count, the tool boundaries, the always-loaded set, the server instructions, the overview tool, reply shapes, the paid
  contract's ergonomics and Phases 4 and 5. If the current design is the best option, say why with evidence; if not, say
  what is better.
- **Prove it live when needed.** Live AI client runs and paid PixelLab generations are approved for this review when
  only they can settle a question; section 7 has the rules.
- **Search online and research first, and cite it.** Finding current best practice is the most important part of this review. Before
  judging the design, research and cite (with links and dates):
  - MCP server design best practice: tool granularity, naming, descriptions, input schemas, output size, structured
    content, annotations, errors, pagination, `listChanged`, server instructions, resources and prompts.
  - **Grounding the agent** (in the AI sense: supplying it with the data and context it needs, not rules): how a server
    feeds the client the facts it needs to use the tools correctly (what the tools are for, which to call first, the
    current state of the user's characters, items and work in progress, what to do next), across a long session and after
    the client compacts or drops context, without flooding it.
  - **Progressive discovery** of both tools and instructions: deferred or searchable tool loading, always-loaded tools,
    tool groups or toolsets, dynamic tool lists, a small router tool that reveals the rest, instructions delivered in
    tool results or next-step hints instead of up front, and how each major client (Claude Code, Claude Desktop, Codex,
    Cursor, VS Code, OpenCode) handles them today.
  - **Context rot and cognitive load:** published evidence on how tool count, description length and reply size affect
    tool choice accuracy and task success, and at what point a large tool list starts to hurt.
  - Comparable large servers (for example GitHub, Playwright, Figma, Linear, Sentry, Cloudflare and Anthropic's own
    guidance on writing tools for agents) and what they learned.
  Weigh sources by quality and recency; say where the evidence is thin or conflicting.
- **The tension to resolve.** The server used to have about 150 tools, which felt like too many; it now has 136. The owner
  still wants complete, fully autonomous coverage, with none of the downsides of a large tool list: no context bloat, no
  confusion about which tool to use, no loss of grounding, no extra calls. Find the design that gets full autonomy with no
  real downside, whether that is fewer tools, smarter discovery, better grounding, or a mix. Cutting capability is not an
  acceptable answer.

## 1. What the owner wants (binding goals)

1. **Full autonomy.** An AI app (Claude Code, Codex, Cursor, VS Code, OpenCode, Claude Desktop, in-browser agents) must be
   able to do everything a person can do in PixelDoll Studio, with no trimming of capability
   ([parity record](../architecture/mcp-gaps.md)). The user should only have to act for things only a person may do:
   signing in, entering the PixelLab key, granting AI app access, granting folders, and approving spending or
   irreversible actions. Even those should be answerable inside the AI app, so opening PixelDoll's window is optional.
2. **Grounding the client with data.** The server must give the AI client the right data at the right time so it always
   knows what it is working with and how to proceed: the current state of the user's characters, items, outfits and
   work in progress, what each tool is for, what just happened and what to do next. An agent should never have to guess,
   act on stale state, or make extra calls just to find out where it stands. Grounding and efficiency go together: give
   exactly the data needed, no less and no more.
3. **Efficiency.** Minimize context rot and cognitive load for the agent: fewer tokens in the tool list, fewer tokens per
   reply, fewer calls per task, fewer polling loops, fewer dead ends and retries.
4. **Fewer, higher-level tools where it helps.** Combine tools whose split serves no agent, move multi-step chains to the
   server, remove tools with no purpose, but never reduce what an agent can do.
5. **Industry best practice.** Follow the MCP specification (2026-07-28 current, older revisions still served) and what
   current clients actually do with tool lists, server instructions, elicitation, `listChanged`, deferred tool loading
   and tool annotations.
6. **Safety stays.** Paid PixelLab work is real money: no spending without approval, never charge twice, never auto-resend a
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
10. **Grounding (context and data) over a long session.** Does the agent always have the context and state data it
    needs to use the server well: on first connect, after 50
    calls, after the client compacts its context, after `listChanged`, and in a client that loads tools lazily? Check what
    the server instructions, `pixeldoll_overview`, tool descriptions and next-step hints each carry, whether they repeat
    each other, and whether anything vital is reachable only from a document the agent may never load.
11. **Progressive discovery.** Is the right amount revealed at the right time, for tools and for instructions alike?
    Propose the best design for clients that defer tool loading and for clients that load everything up front.

## 7. How to verify claims cheaply

- Read the catalog and handlers; measure with Node (`JSON.stringify(tool).length`), or count tokens with any tokenizer.
- Unit tests: from `app/`, `npm test -- <filter>` (Node at `%LOCALAPPDATA%\PixelDoll\toolchains\node-v24.22.1-win-x64`).
- Transcripts of live runs (real tool calls and replies) are in `desktop/target/agent-journey/<timestamp>/` on the owner's
  machine; the review folder quotes many of them.
- **Live tests and paid PixelLab generations are approved for this review when a claim needs them.** Prefer evidence
  from code, measurements and stored transcripts first; when only a live run can settle a question (real call counts,
  reply sizes, whether an agent stays grounded, whether a paid chain works end to end), run it. Rules:
  - Live AI client runs use Haiku (`claude-haiku-5-5`) or DeepSeek 4.1 Flash Low through OpenCode, never GPT or Codex.
    Harness: from `desktop/`, `AGENT_JOURNEY_CLAUDE_MODEL=claude-haiku-5-5 AGENT_JOURNEY_MAX_PER_REQUEST=<n>
    AGENT_JOURNEY_MAX_TOTAL=<n> AGENT_JOURNEY_PLAN='claude:<scenario ids>' node test/agent-journey.mjs`; add
    `AGENT_JOURNEY_DEFER=1` to test deferred tool loading. Scenario ids: a, b, c, d, e, f, f2, g, h, i, k, l, m, z.
  - Caps are in generations. Set the smallest caps that answer the question, state the spend in the report, and never
    resend a paid request automatically.
  - Manual checks in the app use `npm run dev:agent` (port 5199, localhost only), which connects with the agent key from
    the repo-root `.env` by itself. Check `GET /balance` before and after.
  - The machine is shared: before any browser run, `powershell -NoProfile -File
    C:\Programming_Files\claude\claude-freeze-fix\tools\test-budget.ps1` prints the allowed workers (0 means wait). Run
    live journeys, `npm run test:mcp` and end-to-end tests one at a time, never together.
  - Desktop end to end (from `desktop/`, after `npm run build:isolated` and `cd ../app && npm run build:pages`): see
    `docs/architecture/desktop-mcp.md` and AGENTS.md "Commands" and "Testing".
- Never print, log, screenshot or commit a PixelLab key or `.env`. Never read PixelLab's own source code; use only public
  docs and real API responses.

## 8. How to deliver it and debate it

- **Send the report straight to the coordinating session**, not only to the owner. Its session (T3 Code thread) id is
  `a3fe60b4-918e-4b34-94cc-bcfbf45b4261`. Reach it with T3 Code's thread tools (`t3_thread_send` to that thread id) or,
  if your client lists it, `SendMessage` to that session (find its name with `ListAgents`). If neither works, tell the
  owner, who will relay it.
- Also save the report as `docs/research/2026-12-07-mcp-context-load/reviews/K-fable-review.md`. Commit only that file
  (Conventional Commits) on `feat/desktop-mcp` and push only that branch, never `main`. Do not revert, stash or commit
  anyone else's changes.
- **Then debate.** The coordinating session will challenge your findings. Challenge its answers in return: push back with
  evidence where it is wrong, concede where it is right, and keep going until each finding is settled as accepted,
  rejected or changed. Append the outcome of each finding to your report file (one line each) so the record stays in one
  place. Do not implement fixes yourself unless the coordinating session asks you to.

## 9. What to return

One Markdown report with:

1. A short verdict: are we following best practice, and what are the three biggest remaining wins?
2. A research summary: the best practices you found, each with its source link and date, and how PixelDoll measures up
   against each one.
3. A findings table: id, area, finding, evidence, impact (tokens, calls or risk), proposed change, confidence.
4. A per-tool table for all 136 tools: keep, merge into X, make an option of Y, move server side, or remove, with one line
   of reasoning.
5. Your recommended discovery and grounding design (what loads up front, what is revealed when, and where each piece of
   guidance lives), and a go or no-go on Phases 4 and 5 in light of it.
6. Anything in this handoff you believe is wrong.
