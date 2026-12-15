# PixelDoll MCP: response-side context and cognitive load audit

**Scope:** what client agents actually read after `tools/list`: server instructions, `pixeldoll_overview`, inspections, renders, activity polls, paid quotes, budget answers, errors and `next` hints. Read-only. No repository file changed.

**Evidence:** every live agent transcript dated Dec 7, 2026 in `desktop/target/agent-journey/` (Claude Code on Haiku and OpenCode; 789 PixelDoll calls; full result text recovered from the `.jsonl` files, since `report.json` truncates results to 600 chars). Token counts use tiktoken `cl100k_base` as a proxy (about plus or minus 10% for Claude); PNG content blocks are not counted. Claude context growth comes from the per-call `usage` blocks in the same files. The concise shapes below were not guessed: a script re-shaped every real result under the proposed rules and re-counted it. Scripts and extracted data: `C:\Users\shilo\AppData\Local\Temp\opencode\mcp-challenge\` (`extract.mjs`, `stats.py`, `simulate.py`, `patterns.py`, `errors.py`, `flow.py`, `ctx.mjs`).

**Caveat:** the runs used app 2.4.52. Several tools were renamed since (`set_outfit` to `wear_items`, `accept_move` to `accept_new_move`, `review_state` to `review_new_state`, and others), but the response shapes checked in the current tree (`activity.ts`, `overview.ts`, `paid/index.ts`, `next.ts`, `mcp-result.ts`) are unchanged, so the findings still apply.

---

## 1. Headline

1. **Responses, not the catalog, dominate a real session.** In the full journey (create a ranger, dress it, two Moves, export; `claude-z`, 07:34 run), Claude's context grew from **55.7K to 192K tokens** over 62 API calls, for **7.64M cumulative input tokens**. Tool results were **77.8K** cl100k tokens of that growth, and every token is re-read on each later step.
2. **One tool is a third of everything.** `get_activity` is **33.7%** of all response tokens (178 calls, median 1,128, max 4,896 tokens). **77% of each poll is duplication**: `queue` (34%), `agentWork` (22%, each entry carries the full dry-run quote, including the 70-word `posingNotIncluded.note`), and `matched` (21%, a second copy of the same entries).
3. **Three tools are two thirds.** `get_activity` 33.7%, `inspect_character` 16.8%, `pixeldoll_overview` 16.2%.
4. **Applying omit-defaults, de-duplication and a concise default to the real results cuts response tokens by 67% overall** (838,848 to 279,658) with no field an agent used removed from reach (each removal stays available via `detail: "full"` or a section).
5. **About 40% of calls in long workflows are avoidable by moving glue server-side.** The full journey needs about 43 calls instead of 75 (section 6).
6. **Hints work; keep them, but shorter.** After a result with `next`, the agent's next call was one of the hinted tools **65%** of the time and the first hint **55%** of the time. Boilerplate inside `why` is 35% of hint tokens.

---

## 2. Where response tokens go (all Dec 7 runs, 789 calls)

| Tool                 | Calls | Errors | Median tok | Max tok | Share of all | Simulated concise (median) | Cut |
| -------------------- | ----: | -----: | ---------: | ------: | -----------: | -------------------------: | --: |
| `get_activity`       |   178 |      0 |      1,128 |   4,896 |        33.7% |                 187 (mean) | 88% |
| `inspect_character`  |    58 |      0 |      1,706 |   6,551 |        16.8% |               1,296 (mean) | 46% |
| `pixeldoll_overview` |    48 |      0 |      3,053 |   3,075 |        16.2% |                        570 | 80% |
| `render_frames`      |    81 |      2 |        458 |   2,898 |         6.0% |                 250 (mean) | 60% |
| `create_item`        |    77 |      0 |        598 |     878 |         5.6% |                        303 | 50% |
| `inspect_item`       |    38 |      0 |      1,131 |   1,693 |         5.2% |                        561 | 50% |
| `pose_equipment`     |    61 |      7 |        570 |     987 |         4.1% |                        340 | 39% |
| `add_move`           |    27 |      4 |      1,160 |   1,591 |         2.9% |                        305 | 67% |
| `request_budget`     |    55 |      0 |        229 |     288 |         1.5% |                        110 | 50% |
| `create_character`   |    11 |      0 |      1,083 |   1,194 |         1.1% |                        306 | 63% |
| `export_character`   |    13 |      0 |        585 |   1,322 |         1.0% |                        365 | 42% |
| `create_state`       |     7 |      0 |      1,227 |   1,427 |         0.8% |                        337 | 65% |
| `list_characters`    |    16 |      0 |        412 |     477 |         0.8% |                        281 | 32% |

Top-level fields across every result: `queue` 12.4%, overview `recipes` 11.2%, `next` 10.7%, `agentWork` 8.0%, `matched` 7.9%, `items` 5.6%, `modelGuidance` 5.4%, `budget` 5.3%, `categories` 4.5%, overview `guide` 2.8%.

Repeated sentences (count of occurrences in Dec 7 results): "Start the priced call as its dry run said..." **314**; "never re-price to recover" 163; "This price draws the item only on the standing pose..." 155; "Front is south, back is north..." 130; "This dry run submitted no generation..." 117; "Approve a budget in PixelDoll before starting paid work." 117; "requestId is the new id this dry run made..." 115; "Describe only art you received..." 107. All of these are already in the server instructions or the tool description.

---

## 3. Per-workflow cost (measured) and concise shapes (simulated)

| Workflow (transcript)                                              | Calls | Result tokens today | Concise shapes | Calls after server-side changes (section 6) |
| ------------------------------------------------------------------ | ----: | ------------------: | -------------: | ------------------------------------------: |
| Create a character (`claude-l`, 07:34)                             |     9 |               8,288 |   2,209 (−73%) |                                           7 |
| Create a character, open and inspect it (`opencode-l`, 14:17)      |     9 |               9,761 |   2,886 (−70%) |                                           6 |
| Dress with one new item and review it (`claude-e1`, 13:04)         |    10 |              10,390 |   3,429 (−67%) |                                           8 |
| Winter outfit (4 items), pose, export (`claude-b`, 07:34)          |    43 |              54,899 |  14,217 (−74%) |                                    about 31 |
| New sword plus attack Move (`claude-f`, 07:34)                     |    33 |              43,970 |  12,471 (−72%) |                                    about 24 |
| Fix one item on a Move (`claude-f2`, 07:34)                        |    16 |              18,126 |   7,552 (−58%) |                                    about 13 |
| Export (`claude-i`, 07:34)                                         |     2 |               4,002 |   1,060 (−74%) |                                           2 |
| Full journey: create, 3 items, 2 Moves, export (`claude-z`, 07:34) |    75 |              77,761 |  21,963 (−72%) |                                    about 43 |

Context effect for the full journey (model estimate, not measured): base context is 55.7K per API call, so 62 calls carry 3.45M of fixed cost and 4.19M of growth. With 72% smaller results and about 40% fewer steps, cumulative input falls from **7.64M to roughly 2.8M tokens (about −63%)**, and the final window from 192K to roughly 100K. Shorter context is also what keeps a small model on task late in a long run (context rot), which is where the failures below cluster.

---

## 4. Findings by surface

### 4.1 Server instructions and `pixeldoll_overview` (2,680 to 3,075 tokens, 100% of sessions)

| Finding                                                                                                   | Evidence                                                       | Fix                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The `guide` field repeats `instructions.md` word for word, which the client already injected.             | `overview.ts` line 147 `guide: GUIDE`; 443 tokens per session. | Drop `guide` on transports that send MCP `instructions` (desktop). Keep it on WebMCP, which has no instructions channel.                                                                             |
| All 22 `recipes` are sent every session; 73% of the response. A session uses 1 to 3.                      | `recipes` 84,899 tokens over 48 overview calls.                | Return `recipes` as a list of names plus one line each (`"dress": "create_item, review, pose, export"`), and `pixeldoll_overview topic:"dress"` for the full recipe. Simulated: 2,823 to 570 tokens. |
| `unavailableTools` lists tools the agent cannot call.                                                     | 3,158 tokens total; no agent ever acted on it.                 | Drop it. When a user asks for one, the tool's absence plus `studioOnly` already explains.                                                                                                            |
| `tips` and `studioOnly` are always sent.                                                                  | 11,292 and 6,497 tokens.                                       | Keep `studioOnly` (it prevents substitution). Fold `tips` into the matching recipe topic.                                                                                                            |
| 16 sessions called `list_characters` right after the overview although `openCharacter` was already known. | `patterns.py`.                                                 | Overview `next` already points to `inspect_character`; also add the character count (`characters: 2`) so the agent knows a list adds nothing.                                                        |

### 4.2 `list_characters`

`facts.counts` returns locale keys, not data: `{"key":"export.count.directions","vars":{"count":4}}`. That is internal jargon an agent must decode. Return `{"directions":4,"states":1,"moves":2,"items":6}`. Also omit `savedAt: ""` and `facts: null` on the demo.

### 4.3 `inspect_character` (median 1,706, max 6,551 tokens; 58 calls)

- With no `section`, it returns everything: `mountSeatOffsets` (all zero), seven empty `playRoles`, per-cell `playback` arrays (`[{"cell":0,"ms":100}, ... x8]`), 17 `categories` each with `icon` and `worksLike` equal to `slot`, `custom:false`, `hint:null`, `hand:null`, and items with `hides:[]`, `untucks:[]`, `hiddenBy:[]`, `twoHanded:null`, `cost`, `exportId`, and a `follow` object that equals the category default.
- Internal terms reach the agent: `description: "... (S2 b48, padded to 64)"`, `rigSetup.standingReference.missingStandingOriginals`, `health: "demo"`, `exportId: "adventurer_copy"`.
- `next` inside it is 19,008 tokens across 58 calls, including a 90-word `export_character` hint on every inspection, long before export.

Fix: default to a **summary** (identity, frame, directions, clipIds with frame counts, worn items by slot, rig ready yes/no, `canAddMove`, open sections with counts); everything else by `section`. Omit nulls, empty arrays and values equal to their default. Compress uniform playback to `{"ms":100}`. Simulated cut 46% before the summary default; the summary default alone brings a typical first read to about 500 tokens.

### 4.4 `inspect_item` (median 1,131 tokens plus an image)

- `qa` carries raw gate metrics agents cannot act on: `minKeyKept`, `maxKeyOutside`, `minAreaRatio`, `maxAreaCV`, `maxPaletteDist`, `clipPx`, `rerolls`, per-direction pass rows, and warnings such as `"G8 default/east: grip side is unclear (0 right / 0 left frames)"`. `route: "ea2-anchor"` is an internal route id.
- **Two sheets, one image per response.** 26 results were `partial / one_image_per_response`; 12 follow-up `imageIndex` calls followed. Every draft review costs two calls.
- `missingCoverage` repeats item name and id per Move and direction.

Fix: `qa: {"status":"warn","issues":["Grip side unclear facing east"]}`; raw metrics under `detail:"full"`. Compose the "alone" and "worn" views into **one** sheet (two rows), or allow two PNG blocks when both fit the 100 KiB cap (MCP content arrays allow several images). Group coverage by Move and directions.

### 4.5 `render_frames` (median 458, max 2,898 tokens)

- `evidence.coverage.missingItems` and `followedItems` list the same item set for **every cell**: 32 cells x 4 items twice, about 2,500 tokens in one slash render (`claude-f`, call 31). Grouped, it is one line: `{"items":[...4], "cells":"all 32"}`.
- `review.checks` repeats each string already in `review.warnings`.
- **12 renders returned no image** (`omitted / size_limit`) and told the agent to retry at a lower scale. The server already knows the room (`mcp-result.ts` lines 61 to 64); it should re-encode at the largest scale that fits and report the scale it used.
- `imageDelivery` when `delivered` is a 60-word object; `{"status":"delivered"}` is enough.

### 4.6 `get_activity` (33.7% of all tokens; 18 to 19 polls per full journey)

Measured on 178 calls:

| Part of each poll                                                               |    Share | Problem                                                                                                                                                           |
| ------------------------------------------------------------------------------- | -------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queue`                                                                         |      34% | Raw PixelLab job rows with internal labels (`"M3 thermal_leggings call 1/1 (green)"`), always present.                                                            |
| `agentWork`                                                                     |      22% | Each entry is the whole dry-run quote again (`calls`, `frames`, `method`, `standingClip`, `clipDirections`, `posingNotIncluded.note`, `quote` hash, `requestId`). |
| `matched`                                                                       |      21% | A second copy of the same entries whenever `ids` is passed (170 of 178 calls).                                                                                    |
| `budget`                                                                        |     7.5% | Nested `budget.request` repeats the same `nextAction` sentence every poll.                                                                                        |
| `session`, `jobs`, `tabRole`, `itemDrafts`, `characterCreations`, `queuedMoves` | about 6% | Mostly zeros, nulls and empty arrays; `itemDrafts` repeats `agentWork` for items.                                                                                 |

Behavior: **39% of polls (69/178) returned still running with nothing changed**, and another 12% (22) returned early only because `percent` changed (`revision()` in `activity.ts` includes `percent` and `step`), which wakes the waiting agent for no decision.

Fix (one entry per activity, merged from all sources):

```json
{
  "activities": [
    {
      "activityId": "paid:c089...",
      "kind": "item",
      "name": "Fur-Trimmed Winter Coat",
      "outcome": "running",
      "percent": 31,
      "draftId": "fur_trimmed_winter_coat"
    }
  ],
  "budget": { "remaining": 6.07, "expiresAt": "..." },
  "stillRunning": true,
  "changed": false,
  "next": [
    {
      "tool": "get_activity",
      "args": { "ids": ["paid:c089..."], "waitSeconds": 50 }
    }
  ]
}
```

Measured on the real polls: 3,860 to 420 tokens (four items running) and 1,140 to 196 (one item). Queue rows, quote echoes and session totals stay available with `detail:"full"`. Wake only on `outcome`, `answer`, `error` or `nextAction` changes, not on `percent`.

### 4.7 Paid dry-run quotes (`create_item` 600, `add_move` 1,160, `create_state` 1,227 tokens)

- `modelGuidance` is 5.4% of all tokens: per-model `bestFor`, `tradeoff`, full `retry` argument copies (the whole prompt three times in one `add_move` quote), `selection.steps`, `jointChecks`, plus fixed sentences (`approval`, `dryRun.text`) that never change.
- `posingNotIncluded.note` is a fixed 70-word paragraph, sent 155 times, and then echoed in every later `get_activity`.
- `budget: {"active":false,"approved":0,"remaining":0,"expiresAt":null}` on every quote before a budget exists.
- `quote` is a 64-hex hash the agent must copy back verbatim (about 40 tokens each way, plus the 36-char `requestId`).

Fix: concise quote = `generations`, `approxMaxUsd`, `minutes`, `directions`, `warnings`, `posingNotIncluded: ["walk","cross-punch"]`, `quote`, `requestId`, and a one-line `models: [{id, generations}]` for eligible alternatives. Fixed prose lives in the tool description once. Simulated: `add_move` 911 to 305, `create_item` 602 to 303, `create_state` 952 to 337. A shorter `quote` token (for example 16 hex chars) is worth checking against what the hash must guarantee; it only detects price changes.

### 4.8 `request_budget`

The answer repeats itself: top-level `activityId`, `answer`, `generations`, `approxUsd`, `nextAction`, then the same five fields again under `budget.request`. Drop the nested copy (222 to 110 tokens). When the client cannot answer inline, 28 `request_budget` calls were followed by a `get_activity` whose only purpose was to wait for the answer (see 6, item A1).

### 4.9 Errors

The shape `{error, code, next}` is good and matches Anthropic's guidance. Problems are in behavior, not format:

| Pattern                                                                                                                                                                                                                                                                                                                                                                                    | Evidence                                                   | Wasted calls     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ---------------- |
| Batch tools fail on the **first** bad member. `pose_equipment itemIds` rejected one unposable demo item per call; the agent removed one item and retried, three times.                                                                                                                                                                                                                     | `claude-m` 13:04, calls 15 to 17; `claude-f` 07:34 turn 1. | 3 per occurrence |
| Recovery tools overlap and give inconsistent `not_ready` answers. After two stopped Moves the agent made **9 calls with 5 errors**: `review_paid_attempt` ("no paid review: it is not stopped or failed here"), `review_stopped_move`, `resolve_stopped_move reuse_saved_frames` ("The stopped run changed"), again ("no saved frames"), `dismiss` ("Studio may have cleared it already"). | `claude-z` 07:34, calls 51 to 59.                          | about 6          |
| `busy` decisions: `accept_move` refused while other generation ran on the character; agent polled twice and retried.                                                                                                                                                                                                                                                                       | `claude-z` 07:34 call 38; 02:51 call 46.                   | 2 per occurrence |
| `invalid` without the valid values: `add_move redraw` with directions failed twice ("Choose independently drawn directions", then "can only be redrawn in every direction") before the agent omitted directions.                                                                                                                                                                           | `claude-b` 02:51 turn 3.                                   | 2                |
| 70-word remake paragraph repeated in each batch error and again in `export_character` `next`.                                                                                                                                                                                                                                                                                              | `pose_equipment` errors above.                             | tokens only      |

Fix: batch tools return a **partial result** (`priced: [...]`, `skipped: [{itemId, reason, fix}]`) instead of an error; every `invalid` error carries `valid` values (rule 2 of the instructions already promises this); decision tools accept `waitSeconds` like `get_activity` and wait for the blocking work themselves; one recovery entry point (6, A6).

### 4.10 `next` hints (10.7% of all tokens; 595 results carry them, 1.86 steps each)

They earn their place (65% follow rate). Trim:

- Remove the eight boilerplate sentences listed in section 2 from `why`; they are already in the instructions. Hint tokens fall from 91,163 to 59,147 (−35%).
- Do not attach the `export_character` hint (90 words) to every inspection; attach it when the character has no unposed items, or shorten it to "Export when every piece is made and posed."
- `inspect_item` sends four hints; the agent followed the first.
- Keep `nextAction` and `stopAction`; they are the highest-value text in the payload.

---

## 5. Where agents got confused or stopped early

| Failure                                                                      | Transcript       | Root cause in responses                                                                                                                                      | Fix                                                                                                                           |
| ---------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Exported with none of four new items posed on either Move (scenario failed). | `claude-b` 13:04 | The quote's `posingNotIncluded.note` and the hint chain asked for a second paid phase per item; the agent priced posing, then saved the outfit and exported. | Let `create_item` include posing on chosen Moves in the same quote and start (A4).                                            |
| Recovery loop with 5 errors.                                                 | `claude-z` 07:34 | Two review tools and one resolve tool with overlapping preconditions.                                                                                        | One recovery path (A6).                                                                                                       |
| Three retries removing one item at a time.                                   | `claude-m` 13:04 | First-failure errors in a batch.                                                                                                                             | Partial results (4.9).                                                                                                        |
| Re-priced `add_move` three times in a row.                                   | `claude-f` 07:34 | Warning `frame-room-move` asked for `make_frame_room`, then a fresh price; the rig start also invalidated the quote.                                         | Offer `makeRoom: true` on `add_move` (free, undoable, already the recommended fix) so the price is right the first time (A7). |
| Render retried at a lower scale.                                             | 12 renders       | `size_limit` returns no image and asks the agent to retry.                                                                                                   | Auto-fit the scale (4.5).                                                                                                     |

---

## 6. Server-side automation that removes whole turns

No capability is removed: each item adds an option or a default; the old multi-call path keeps working.

| #   | Change                                                                                                                                                                                                                                                                                                              | Where                             | Calls saved                                   | Evidence                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| A1  | `request_budget` waits for the user's answer up to `waitSeconds` (default 50, like `get_activity`) and returns it.                                                                                                                                                                                                  | `paid/index.ts` request flow      | 1 per budget request                          | 28 request_budget then get_activity pairs                               |
| A2  | `create_character` start with `open: true` (default when nothing is open) opens it when created.                                                                                                                                                                                                                    | create flow, `next.ts`            | 1 per creation                                | `get_activity` then `open_character` in 3 of 3 creations that continued |
| A3  | `create_character` option `setupRig: true` chains rig measurement into the same quote and start. The `create` recipe already makes it mandatory before held items or posing.                                                                                                                                        | `paid/plans.ts`, create flow      | 2 to 3 per creation                           | `claude-z` calls 10, 11 and its poll                                    |
| A4  | `create_item` option `poseOn: ["walk","slash"]` (or `"all"`) prices and starts posing after the item saves, in one budget, as `add_move itemIds` already does.                                                                                                                                                      | `paid/plans.ts`, item flow        | 3 to 6 per outfit                             | `claude-b` failure; `claude-b` 07:34 pose phase is 6 calls plus polls   |
| A5  | Conditional start: a start call may omit the dry run when it carries `maxGenerations` and the approved budget covers the price; otherwise it returns the quote, unstarted. Consent is unchanged: the budget the user approved is the ceiling, as the current hint already says ("start it without request_budget"). | `paid/index.ts`                   | up to 1 per covered start                     | 52 of 125 dry runs were already covered by an active budget             |
| A6  | One recovery entry: `get_activity` entries for stopped or failed work carry their `options` (with `optionId`, free or paid); one decide tool takes `activityId` and `optionId`. Merges `review_paid_attempt`, `review_stopped_move` into the activity entry, and `resolve_stopped_move` into `choose_paid_option`.  | `reviewActions.ts`, `activity.ts` | about 6 per incident; also 2 to 3 tools fewer | `claude-z` calls 51 to 59                                               |
| A7  | `add_move makeRoom: true` applies the free, undoable `make_frame_room` before pricing when the frame-room warning applies.                                                                                                                                                                                          | `add_move` plan                   | 1 to 2 per Move                               | `claude-f` 07:34, `claude-z` call 29                                    |
| A8  | Decision tools (`accept_new_move`, `accept_draft`, state decisions) accept `waitSeconds` and wait for blocking work.                                                                                                                                                                                                | `reviewActions.ts`                | 2 per occurrence                              | `busy` errors in both `z` runs                                          |
| A9  | `inspect_item` delivers one combined sheet.                                                                                                                                                                                                                                                                         | `evidence.ts`, `mcp-result.ts`    | 1 per item review                             | 12 `imageIndex` follow-ups                                              |
| A10 | Renders auto-fit the scale instead of omitting the image.                                                                                                                                                                                                                                                           | `mcp-result.ts`                   | 1 per oversize render                         | 12 `size_limit` omissions                                               |
| A11 | `get_activity` wakes only on decision-relevant changes.                                                                                                                                                                                                                                                             | `activity.ts` `revision()`        | about 12% of polls                            | 22 percent-only wakes                                                   |

Full journey (`claude-z` 07:34) recount with these: A1 −2, A2 −1, A3 −2, A5 up to −10, A6 −6, A4/A8 posing and decision waits −4, A8 −2, A9 −1, A10 −2, A11 −2: **75 to about 43 calls**. Without A5 (if the owner keeps an explicit dry run before every start): about 53 calls.

---

## 7. Concise versus detailed: one rule, not a parameter everywhere

Anthropic's tool guidance recommends a `response_format` style enum ("concise" or "detailed"; their Slack example used about one third of the tokens) and returning only high-signal fields. A parameter on all 136 tools would add schema tokens to the catalog. Recommendation:

1. **Concise is the default everywhere**, enforced once in the shared result path (`withNext` / `mcpResult`): omit `null`, `false` (except decision flags such as `stillRunning`, `canAccept`, `worn`, `editable`), `[]`, `{}`, values equal to their documented default, and fixed prose already in the description or instructions. JSON consumers lose nothing: absent means default, as in protobuf and most REST "omit empty" conventions.
2. **`detail: "full"` only on the five heavy readers** (`get_activity`, `inspect_character`, `inspect_item`, `render_frames`, paid dry runs) to restore raw QA metrics, queue rows, model option prose and per-cell coverage. About 30 catalog tokens each.
3. **References instead of blobs:** activities reference the quote by `activityId` instead of embedding it; coverage references items by id once; recipes are fetched by topic. MCP's `resource_link` content type is available if PixelDoll later serves recipes as resources.
4. **Plain words, no internal codes:** replace locale keys, route ids (`ea2-anchor`), gate ids (`G8`), queue labels (`M3 ... (green)`) and fixture notes (`S2 b48`) with plain text or drop them.
5. **A response budget test:** add a unit check that the fixture's `get_activity` (four items running) stays under 600 tokens, a concise quote under 400, and the overview under 800, so the gains do not regress.

---

## 8. What to keep

- Hard bounds: 100 KiB result cap, paging, 30 activity rows, 8 image pages.
- `imageDelivery` honesty (agents did not describe images they did not receive in these runs).
- Typed errors with `code` and a next step; `nextAction` and `stopAction`.
- `next` hints with real ids (65% follow rate).
- Deterministic field order (prompt caching).

---

## 9. Priority

| Order | Change                                                                                                           | Effort                                     | Saving                                                                                 |
| ----: | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
|     1 | `get_activity` one entry per activity, drop `matched`, `queue` and quote echoes by default; wake on outcome only | Low                                        | about 29% of all response tokens; about 40K tokens per full journey                    |
|     2 | Overview: drop `guide` on desktop, recipes by topic, drop `unavailableTools`                                     | Low                                        | about 2.3K tokens per session                                                          |
|     3 | Shared omit-defaults and hint boilerplate removal                                                                | Low                                        | 10 to 15% across all tools                                                             |
|     4 | Concise quotes; `inspect_character` summary default; grouped coverage                                            | Medium                                     | about 15% of all response tokens                                                       |
|     5 | A1, A2, A8, A9, A10, A11, partial batch results, `valid` in errors                                               | Medium                                     | 5 to 10 calls per long workflow                                                        |
|     6 | A3, A4, A6, A7 chaining and recovery merge                                                                       | Medium to high                             | 10 to 15 calls per long workflow, and fixes the observed export-without-posing failure |
|     7 | A5 conditional start                                                                                             | Medium; needs the owner's consent decision | up to 10 calls per long workflow                                                       |

Re-run `desktop/test/agent-journey.mjs` after each step (scripts in the temp folder recount tokens and calls from its output) rather than trusting the simulation alone.
