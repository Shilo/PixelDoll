# MCP context and efficiency redesign: decision

Date: 2026-12-07. Decided by the coordinator from ten reviews (Opus 5.5 medium and DeepSeek 4.1 Flash Low), with Opus carrying the final weight where they disagree. The owner delegated every decision. Binding goals: no functionality regression, full autonomy, optimize only context size, context rot and cognitive load.

## Findings that drive the order

- Tool results, not the tool list, drive a real session: in the full journey, results were 78% of context growth and every later step re-reads them. `get_activity` polling alone is 22% to 27% of all calls and about a third of result tokens.
- The paid ritual (dry run, `request_budget`, start) is about a third of all calls. The dry run is not the human consent step on Desktop; the approved budget is.
- The live harness disables client tool deferral, so the recorded 41K-token catalog is the worst case. Claude Code, Claude Desktop, Codex, Cursor and VS Code now defer or group MCP tools for current models; clients without deferral still pay it in full.
- The MCP spec says `tools/list` must not vary per connection or as a side effect of another request, so tools are not unlocked by calling a topic tool. A list that changes because the user changed a setting is allowed with `listChanged`.
- GitHub removed its dynamic toolsets in May 2026. Search plus execute survives only as an escape hatch (Atlassian, Sentry).
- PixelLab's own MCP server has 157 flat tools. About 31% of PixelDoll's 136 tools are plumbing (Trash, review, queue, approvals) split per object type.

## Decisions

1. Responses first: concise by default everywhere, `detail: "full"` on the heavy read tools, an "absent means default" rule documented once, no repeated quote, queue or duplicate entries in `get_activity`, overview recipes by topic, no repeated guide.
2. Polling: `get_activity` waits until something settles and wakes only on outcomes, not progress. Waits are capped at 50 seconds (Codex times out tool calls at 60).
3. One-call paid start: `expectedQuote` becomes optional. A start without it proceeds when an active approved budget covers its maximum and every existing gate passes (key, connection, policy, duplicate check). An optional `maxGenerations` cap refuses with the new price when exceeded. Warnings still need the quote, and a quote, when sent, is enforced exactly. `requestId` replay protection is unchanged. When the budget does not cover a start, the same call raises one approval naming the work and its price (owner prompt text written by PixelDoll), then starts only if the plan still matches. `request_budget` stays for batch approval up front.
4. Server-side chaining instead of new workflow tools: pose every new item on every Move by default, partial success with a `skipped` list, prerequisites priced into the parent quote, accept tools wait instead of failing busy, renders shrink instead of dropping the image.
5. Merges by family and risk level, never mixing reads with writes or permanent deletes with anything else: target about 95 tools from 136, with every current capability mapped. `keep_result` and `delete_result` stay separate; `move_to_trash` and `restore_from_trash` stay separate from Delete. `enhance_prompt` stays, slimmed to about 450 tokens. No eight-tool action design, no code mode.
6. Discovery: one catalog, five hot tools marked always loaded for clients that defer, `listChanged` declared and sent on setting changes, one `tools/list` page. A Compact profile (about 21 tools plus `pixeldoll_read` and `pixeldoll_change`) for clients that do not defer, chosen Auto by client name with an Auto, Full or Compact override in Settings > AI apps. Server instructions keep the paid rules in the first 512 characters.
7. Measurement: live journeys run in two modes, upfront and deferring. Phase gates: result tokens per scenario down at least 50%, `get_activity` at most 12% of calls, about one call per paid start, the full journey at most 45 calls and 3.5M input tokens (from 75 and 7.64M), Compact `tools/list` at most 10K tokens, pass rate unchanged.

## Phases

1. Responses, polling, instructions, `listChanged`, always-loaded hints, slim `enhance_prompt`, catalog budget test.
2. One-call paid start.
3. Server-side chaining.
4. Merges and renames.
5. Compact profile and per-app override.

Sources: [the reviews](reviews/) (A to J, with the owner's goals in 00) and [README.md](README.md). The full-journey (H) feature map lists where each current tool's capability lives after the merges.
