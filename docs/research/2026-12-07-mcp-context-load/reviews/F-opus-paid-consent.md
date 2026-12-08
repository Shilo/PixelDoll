# F. Paid consent without a separate price check

Design sub-agent, read-only. Checkout `feat/desktop-mcp`, Dec 7, 2026. Nothing in the repository was edited or run. One measuring script was added beside this file (`paidF.js`, reads `calls/all.json`).

Sources read: `app/src/studio/automation/paid/` (`index.ts`, `ledger.ts`, `quote.ts`, `approval.ts`, `plans.ts`, `statePlans.ts`, `hostForms.ts`), `next.ts`, `instructions.md`, `callContext.ts`, `app/src/desktop/spending.ts`, `desktop/src-tauri/src/spending.rs`, `docs/agent-integration.md`, `docs/architecture/mcp-autonomy.md`, `docs/architecture/desktop-mcp.md`, AGENTS.md, and the earlier reviews A and C.

## 1. Recommendation in one paragraph

Let every paid tool start in **one call** when the agent states the most it expects to pay (`maxGenerations`) and supplies its own `requestId`. PixelDoll prices the exact work at that moment, refuses with the new price if it is above the agent's cap, and otherwise charges it against the connection's approved budget exactly as today. If the budget does not cover it, the same call **raises one approval for this start** (with the start's own name and price in the prompt, optionally a larger session budget), and the start runs by itself once the user approves, re-checked against the exact plan the user saw. `dryRun` stays as an optional free preview, `expectedQuote` stays as an optional strict mode (and is required to accept warnings), `request_budget` stays for up-front batch approval, and `requestId` replay protection is unchanged. No new authority is created: everything that can spend is still bounded by a budget the user approved or the owner's auto-approve policy. Expected effect: the paid ritual drops from about 1,000 of 2,947 recorded calls to about 450 to 500, and a typical "make one item" drops from 3 to 4 calls to 1 to 2.

## 2. Evidence from the recorded runs

213 recorded sessions, 2,947 PixelDoll calls (the same corpus as reviews A and C).

| Measure                                      | Count          | Note                                                                                                                                 |
| -------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Dry runs (all tools with `dryRun`)           | 467            | Almost all precede an identical paid start                                                                                           |
| Paid starts (`expectedQuote`)                | 380            |                                                                                                                                      |
| `request_budget`                             | 170            | 143 returned `pending` (answered outside the call, then a `get_activity` wait), 11 `allowed` in the call, 15 `dismissed`, 1 `denied` |
| Dry runs already covered by an active budget | 102 (22%)      | Budget `remaining` was at least the quote's `maxGenerations`, yet the agent still had to price                                       |
| Starts refused `quote_changed`               | 27 of 380 (7%) | Same price 15, lower 6, higher 5, unknown 1                                                                                          |
| Dry runs that carried warnings               | 23 (5%)        | Only these truly needed a look before paying                                                                                         |
| Paid ritual per session with paid work       | median 3 calls | 141 sessions                                                                                                                         |

What this says: the dry run almost never changed the agent's decision. Its two real jobs were catching warnings (5%) and catching price changes, and most `quote_changed` refusals (21 of 27) were for work that had not become more expensive. They came from free steps in between (rig setup, Make room, accepting a Move) that changed the plan's fingerprint, and each cost the agent two more calls.

## 3. What the three steps protect today, in plain words

Today an AI app does three things before PixelLab is paid: asks for the price (dry run), asks the user for money (budget), then starts with a copy of the price tag (`expectedQuote`) and a one-time ticket number (`requestId`).

| Risk                                                                                         | How today's flow guards it                                                                                                                                                                                                        | Does an approved budget already guard it?                                                            | In the new flow                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spending more than the user allowed**                                                      | The budget is the ceiling. Each start reserves its worst case and is refused if it does not fit.                                                                                                                                  | **Yes, fully.** The price check adds nothing here.                                                   | Unchanged: same reservation and refusal.                                                                                                                                                            |
| **Price drift** (the work got more expensive between the price check and the start)          | The price tag no longer matches, so the start is refused.                                                                                                                                                                         | **Mostly.** The budget still caps total spend, but within the budget a pricier start would go ahead. | The agent's `maxGenerations` cap refuses anything pricier than it expected and returns the new price.                                                                                               |
| **Plan changed** (a Studio default, the character's rig, frame or Moves changed; same price) | Refused, even at the same price.                                                                                                                                                                                                  | No, but the user never sees this check either; it only protects the agent's understanding.           | Runs with the current plan, as Studio's own button would, and the result echoes what was bought (model, directions, frames). Strict mode (`expectedQuote`) remains for agents that want it.         |
| **Wrong character, item or settings**                                                        | Not really guarded: the dry run checks the same arguments the agent then sends. It helps only if the agent reads the quote and notices.                                                                                           | Not applicable.                                                                                      | Same. The result names the target; the auto-raised prompt names it for the user.                                                                                                                    |
| **Warnings the user should agree to** (pose issues, frame room)                              | Dry run shows them; start needs `acceptWarnings` with the quote.                                                                                                                                                                  | No.                                                                                                  | Unchanged in substance: a start with warnings is refused with the warnings and a quote, and `acceptWarnings` must come with that `expectedQuote`, so warnings are never accepted unseen.            |
| **Double charging** (a lost reply makes the agent start again)                               | The `requestId` ticket: repeating it replays the receipt instead of buying again. A dry run of identical work also points at the earlier start.                                                                                   | No, budgets do not dedupe.                                                                           | `requestId` unchanged and still required. The "identical work already running" check moves from the dry run to the start, so it still runs when the dry run is skipped.                             |
| **Budget runs out or expires**                                                               | Start refused; agent must call `request_budget`, wait, start again.                                                                                                                                                               | It is the trigger.                                                                                   | The start asks once by itself, then runs when approved. A declined or dismissed ask never re-asks on its own.                                                                                       |
| **User awareness of cost**                                                                   | The user sees the price only in the budget prompt. Per-start prices reach the user only if the agent relays them; with a covered budget today's guide already says "tell the user the price and start it without request_budget". | Yes: the user approved the total.                                                                    | The user sees the price in every prompt (now with the start's own name and price, written by PixelDoll, not the AI), the agent gets the price in every start result, and Activity lists each start. |
| **Never auto-resending a paid request**                                                      | The server never retries a sent POST; unknown outcomes are not resent.                                                                                                                                                            | Not applicable.                                                                                      | Unchanged. A start that waits for approval is sent once, for the first time, after the user approves it; it is never a resend.                                                                      |

Bottom line: the money ceiling and the user's consent come from the budget, not from the price check. The price check protects the agent's picture of what it buys. The cap plus a descriptive start result covers that without a separate call.

## 4. The recommended flow

### 4.1 Call shape (all paid tools: `create_character`, `create_item`, `add_move`, `pose_equipment`, `setup_character_rig`, `create_state`, `continue_state`, `fit_state_joints`, `edit_appearance`, `create_try_on_looks`, `finish_try_on_look`, `choose_paid_option` paid options, `enhance_prompt`)

A start takes the tool's normal arguments plus:

- `requestId` (required, UUID v4 the client makes; a dry run still offers one).
- One of:
  - `maxGenerations` (number, two decimals): the most the agent will pay for this start. **New, the default path.**
  - `expectedQuote` (string from a dry run or a refusal): strict mode, today's behavior. If both are given, both must hold.
- `budgetGenerations` (optional number): if this start is not covered, ask for this much as the session budget instead of only this start's shortfall. Must be at least the start's price. Lets an agent planning several parts ask once, in the same call, without `request_budget`.
- `acceptWarnings: true` only together with `expectedQuote` (the warnings reply carries one).
- `dryRun: true` stays: free price, warnings, `modelGuidance`, nothing reserved.

A start with neither `maxGenerations` nor `expectedQuote` returns `status: "cap_required"` (replaces `quote_required`), unstarted, with the current price so the agent can tell the user and start with it.

### 4.2 Server order of checks (one call)

1. Replay: a known `requestId` returns its receipt (unchanged, before anything else).
2. Price the exact inputs now (`prepare`, `planQuote`).
3. Blocked or ineligible choice: return it, nothing reserved (unchanged).
4. `expectedQuote` given and different: `quote_changed` with the new price (unchanged).
5. Price above `maxGenerations`: `status: "price_above_cap"`, unstarted, with the price fields and a quote. The agent tells the user and starts again with a higher cap or the returned quote.
6. Unaccepted warnings: `warnings_required` with the warnings and a quote (unchanged).
7. Identical work by this connection already running, unknown, or finished in the last 30 minutes (today's `startedEarlier`, which only dry runs ran): `status: "already_started"` / `"already_finished"` with `existingActivityId`, nothing spent. Buying it again on purpose goes through `expectedQuote` (dry run or the returned quote), which skips this check as today.
8. A budget prompt for this connection is open: `budget_pending` with its `budgetActivityId` (unchanged). If that prompt was raised by this same `requestId`, return the waiting start instead.
9. Preflight (Studio ready, key, tier, leader tab).
10. Budget:
    - **Covered**: reserve the maximum and start, exactly as today. Result: receipt, `activityId`, `maxGenerations`, `approxMaxUsd`, `budget.remaining`, a one-line `bought` summary (target, model, directions, frames) and `KEEP_FOLLOWING`.
    - **Not covered, auto-raise allowed**: raise one approval (section 5), claim the `requestId` with a receipt in a waiting state, and return per the answer route (section 4.3).
    - **Not covered, auto-raise not allowed** (an earlier ask on this connection was declined, dismissed or timed out, or two refusals reached the existing limit): `code: "budget"` with `stopAction` "ask the user first", nothing asked. After the user agrees in chat, the agent may call `request_budget` (explicit, as today) or repeat the start with `budgetGenerations`.

### 4.3 What happens while the user decides

The waiting start reuses the Move-queue machinery that already exists (`queueStart`: a receipt that holds a reservation, re-prices at admission and ends `quote_changed` if the plan moved, `canceled` with nothing sent if the budget lapses or the page closes). "Waiting for approval" becomes one more reason to wait, next to "waiting behind a running Move".

| Where the user answers              | Agent sees                                                                                                                                                   | Calls                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Auto-approved by the owner's policy | The start runs in the same call.                                                                                                                             | 1                                               |
| AI app form (elicitation)           | The call stays open, as `request_budget` does today, and returns the running receipt or the refusal.                                                         | 1                                               |
| PixelDoll window or notification    | `outcome: "pending"`, `activityId` of the start, `askedIn`. `get_activity` shows the start becoming `running` (or `canceled` with the reason) once answered. | 2 (start, then the poll the agent makes anyway) |
| Chat confirmation                   | `outcome: "needs_confirmation"` with `ask` and `expiresAt`, unchanged. `confirm_request` returns the start's receipt once recorded.                          | 2                                               |

On approval, the server re-prices once more and starts only if the plan is exactly the one shown in the prompt (internal quote comparison, the same test a queued Move passes at its turn). Otherwise the start ends `quote_changed` with nothing sent, and the approved budget stays for the agent's next start.

## 5. What the user sees and approves

**Covered starts:** no prompt, as today when a dry run is covered. Consent is the budget the user already approved or the owner's auto-approve policy. The agent relays the price from the result; the guide keeps "tell the user the price" for every start.

**Auto-raised prompt (new content, same prompt and surfaces):**

- Title as today ("Approve spending for Claude").
- **This start, written by PixelDoll:** the plan's own `purpose` message (it already exists on every `Plan`, for example "Create item Fur Coat for Ranger"), then "up to 6 generations (about $0.06)". This is the estimate on the paid action, as AGENTS.md requires, and it names the target at the consequential action.
- If `budgetGenerations` is larger: "and up to 24 more generations for this AI app's next work in the next 15 minutes", with the carried part shown as today ("includes 3 left from the current budget").
- Daily auto-approve option, AI-app allowance and chat limits shown as today.

There is no AI-written purpose in an auto-raised prompt, which is a small safety gain over `request_budget` (whose purpose text the AI writes and PixelDoll can only quote).

**Activity:** each agent start appears with its AI app name, its estimate ("up to 6 gens") and, once settled, its charge. Activity already lists the jobs and reported charges; confirm during implementation that the AI app name and the start's estimate are on the row, and add them if not.

## 6. Auto-approve, daily limits and chat

- **Auto-approve** (owner-enabled, daily limit, default off): an auto-raise calls the same native `request` action. Within the daily limit it is recorded as `Auto` and the start runs in the same call. Over the limit it becomes a normal prompt. Nothing changes in `spending.rs` except that requests now arrive from a start instead of `request_budget`. Fragmentation is bounded: one approval per uncovered start, at most 4,096 journal entries a day already enforced; `budgetGenerations` lets agents keep it to one per batch.
- **AI-app allowance** (200 gens a day default): unchanged, checked against the prompt total; above it the prompt is PixelDoll-only (`windowOnly`).
- **Chat confirmation** (off by default, 10 gens a request and 30 a day): unchanged and still enforced natively when recording. An auto-raised budget is `chatRecordable` like a `request_budget` one; single-use browser approvals stay excluded.
- **Refusal limit:** auto-raised prompts count toward the existing "two refusals end spending for this connection" rule, and any decline, dismissal or timeout turns auto-raise off for the connection, so a looping agent cannot turn starts into repeated prompts.

## 7. Studio parity and other transports

- **Studio's own buttons** show the estimate on the button and spend on one click with the current settings. The new agent path matches that model more closely than today: one action, priced at the moment of the action, with current defaults, and the estimate shown where the user approves.
- **In-app assistant** sessions use the same handler and budgets (approval cards in the chat); the same flow applies.
- **Browser tool sessions** (WebMCP, console) already approve every start one at a time with its price. The start now asks directly with that price, so the dry run is optional there too; the per-call prompt is unchanged and `budgetGenerations` is ignored (no session budgets on that transport).
- **Agent mode** and the Enhance restrictions are unchanged.

## 8. Audit trail

Unchanged sources, two small additions:

- **Native journal** (`spending.rs`): one entry per approval (`auto`, `manual`, `host`, `chat` with the reported reply), with client, maximum and used. No change.
- **Studio receipts** (`studio-paid-receipts`): add `priced: "cap" | "quote"` and the `cap` when given, and `approvalId` when the start raised its own approval, so a receipt points to the approval that paid for it. The receipt already keeps `requestId`, price, kind, character, target, outcome, reported generations and uncertain charges.
- **Activity** keeps per-job charges; Settings > AI apps keeps the daily list.

## 9. Edge cases

| Case                                                                                                     | Handling                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Price rises between planning and start                                                                   | Above the cap: `price_above_cap` with the new price, nothing reserved. Within the cap and budget: starts, the result shows the real maximum.                                                                                                                                      |
| Price falls or only the plan fingerprint changed                                                         | Starts (21 of 27 recorded `quote_changed` refusals disappear). Strict agents use `expectedQuote`.                                                                                                                                                                                 |
| Studio default changed by the user mid-session (for example the model)                                   | The start uses the current default, like Studio's button, and `bought` names it. An agent that must pin a model passes it explicitly or uses `expectedQuote`.                                                                                                                     |
| Multi-request plans (States in several requests, `pose_equipment itemIds`, `add_move itemIds` follow-up) | One plan, one maximum covering every request, one reservation, settled to the reported charge, as today. The cap compares against that total. `continue_state` is its own plan and start.                                                                                         |
| Queued Move or pose start whose quote changed at its turn                                                | Unchanged: ends `quote_changed`, nothing sent, reservation returned. Relaxing this to "within the cap" is possible later but not recommended now (rare, and the character changed under it).                                                                                      |
| Budget expires before a start                                                                            | Auto-raise (if allowed) instead of the expiry error. Queued starts whose budget expires before their turn still end `canceled` with `budget_expired`.                                                                                                                             |
| Budget expires or is replaced while a start runs                                                         | Unchanged: running work keeps the reservation it was admitted on; revoking the connection stops unsent steps.                                                                                                                                                                     |
| Start arrives while this connection's budget prompt is open                                              | `budget_pending` with `budgetActivityId`; the same `requestId` that raised it returns the waiting start. Nothing is double-reserved because the open prompt holds the old remainder, as today.                                                                                    |
| Start from another AI app while a prompt is open                                                         | Budgets are per connection, so a covered start runs. An uncovered one cannot open a second prompt (PixelDoll shows one at a time): `busy` with a `next` wait, as `request_budget` does today.                                                                                     |
| Two AI apps "sharing" a budget                                                                           | They do not: budgets belong to one MCP connection. They share only the owner's daily auto-approve, AI-app and chat allowances, which native spending enforces across apps. Two chats on one connection share its budget (already documented; MCP gives no trusted chat identity). |
| Two uncovered starts in quick succession on one connection                                               | The first raises; the second gets `budget_pending`. Agents planning several parts pass `budgetGenerations` on the first, or use `estimate_costs` plus `request_budget`.                                                                                                           |
| Lost reply of a single-call start                                                                        | Repeat with the same `requestId`: replay, as today. Lost reply while waiting for approval: same, returns the waiting receipt.                                                                                                                                                     |
| Agent forgets its `requestId` and starts again with a new one                                            | The moved `startedEarlier` check returns `already_started` with `existingActivityId`, nothing spent.                                                                                                                                                                              |
| Agent reuses one `requestId` for different work                                                          | Refused, bound to other arguments (unchanged). Reusing it for identical work replays the old receipt, so a careless id can under-buy, never over-buy.                                                                                                                             |
| Warnings                                                                                                 | `warnings_required` with a quote; accepting needs `acceptWarnings` and that `expectedQuote`. Never accepted unseen.                                                                                                                                                               |
| Approval answered after the page reloads or the connection ends                                          | The waiting start ends `canceled` with nothing sent, like a queued start; the prompt closes with the connection.                                                                                                                                                                  |
| `cancel_operation` on a start waiting for approval                                                       | Cancels it with `providerRequestSent: false`; the prompt is withdrawn if it asked only for this start, otherwise it stays a plain budget request.                                                                                                                                 |
| Refunds                                                                                                  | Unchanged: reserve the maximum, settle to the reported charge, keep the maximum when the charge is unknown, return everything when nothing was sent. The start result reports the maximum; the actual charge arrives on the receipt via `get_activity`.                           |
| Key replaced or rejected                                                                                 | Unchanged: the grant is tied to the key revision; starts are refused and waiting starts end unsent.                                                                                                                                                                               |
| Agent sets `maxGenerations` absurdly high                                                                | Still bounded by the approved budget and the user's prompt; no new authority. The cap is a guard for the agent, not for the user.                                                                                                                                                 |
| Prompt injection telling the agent to spend                                                              | Same exposure as today: a covered budget already lets dry run plus start spend without asking. Auto-raised prompts are PixelDoll-written and show the target and price, which is better than an AI-written purpose.                                                               |

## 10. Alternatives considered

| Option                                                                | Why not chosen                                                                                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep the dry run mandatory                                            | Safe but costs a call on every start for a check the budget already enforces; 22% of dry runs were already covered and the guide already tells agents to skip `request_budget` then. |
| Cap-only start, no auto-raise (review C's A5)                         | Saves the dry run only when covered; uncovered starts still need `request_budget`, a wait and a restart. Good as phase 1 if the owner wants a smaller step.                          |
| Start with no cap at all, budget as the only limit                    | Simplest, but an agent expecting 6 gens could silently spend 40 on an 8-direction State. The cap costs one number and keeps the agent's expectation explicit.                        |
| Auto-raise without the deferred start (agent restarts after approval) | Avoids a "waiting for approval" state, but costs a call per raise and reuses nothing the queue does not already give. Kept as a fallback if the deferred start proves complex.       |
| Server-made `requestId` on the first start                            | A lost first reply would leave the agent with no id to replay, which is exactly the double-charge case. Client ids stay; a dry run still hands one out for weak clients.             |
| Fold `request_budget` into `budgetGenerations` and remove the tool    | Possible later; keep it for now for agents that want approval before any start (for example after `estimate_costs`). Decide after measuring.                                         |

## 11. Calls saved

**Typical journeys (paid calls only, excluding progress polls the agent makes either way):**

| Journey                                                                                       | Today                                   | New                                                      | Saved |
| --------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------- | ----- |
| One item, budget already active                                                               | 2 (dry run, start)                      | 1                                                        | 1     |
| One item, no budget, answered in the AI app form                                              | 3 (dry run, budget, start)              | 1                                                        | 2     |
| One item, no budget, answered in PixelDoll window                                             | 4 (dry run, budget, wait, start)        | 2 (start, poll)                                          | 2     |
| Eight starts (character, rig, four items, two Moves), one batch budget answered in the window | 18 (8 dry runs, budget, wait, 8 starts) | 9 (first start with `budgetGenerations`, poll, 7 starts) | 9     |
| Same, with one `quote_changed`                                                                | 20                                      | 9                                                        | 11    |
| One start with warnings                                                                       | 4                                       | 3 (start returns warnings and quote, start again)        | 1     |

**Across the recorded corpus:** the paid ritual is about 1,017 calls (467 dry runs, 380 starts, 170 budget requests) of 2,947. Estimated after the change: about 380 starts, about 23 warning restarts, about 5 above-cap restarts and about 60 to 90 approval polls, so roughly 450 to 500 calls, a saving of about 500 to 550 calls (17 to 19% of all calls), plus the 27 `quote_changed` retry pairs and the dry-run response tokens (600 to 1,200 tokens each, review C 4.7).

## 12. Implementation sketch (for the plan, not done)

- `paid/index.ts` `handler` and `enhancePromptTool`: accept `maxGenerations`; move `startedEarlier` to the cap path; add `price_above_cap`, `cap_required`, `already_finished`; require `expectedQuote` with `acceptWarnings`; on a budget shortfall call a shared `raiseFor(plan)` built from `ask` (reuse carry, hold, native `requestSpending`, refusal count), then hand the start to `queueStart` with an approval wait; add `bought` to the start result.
- `approval.ts` / `hostForms.ts` and locales: an optional `start` line (purpose message, generations, USD) in `Approval`, shown first in the window, form, notification and chat `ask`.
- `ledger.ts`: receipt fields `priced`, `cap`, `approvalId`; validator updates.
- `next.ts`, `instructions.md` items 5 and 9, catalog property descriptions (one short `maxGenerations` line, paid-start rule stated once), `modelGuidance` approval text, `docs/agent-integration.md` paid section, `docs/architecture/mcp-autonomy.md` paid starts, `docs/architecture/desktop-mcp.md` paragraph on quotes.
- No change to `spending.rs` or `spending.ts`.
- Tests: unit tests for each new status and for cap versus quote precedence, the moved duplicate check, auto-raise counting toward refusals and not re-asking after a refusal, the deferred start re-checking the plan on approval, cancel while waiting; extend the existing paid E2E wiring (studio `-g` paid/approval, auth) by one case for a single-call covered start and one for an auto-raised start answered in the window.

## 13. Decisions for the owner

1. Approve the cap-based single-call start (recommended) or keep the dry run mandatory.
2. Auto-raise with the deferred start (recommended), auto-raise with an agent restart, or no auto-raise (phase 1 only).
3. Add `budgetGenerations` to paid starts (recommended) or rely on `request_budget` for batches.
4. Keep `request_budget` as a tool for now (recommended) or fold it in after measuring.
