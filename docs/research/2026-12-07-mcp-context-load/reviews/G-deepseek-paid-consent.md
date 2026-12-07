# Paid consent without a mandatory price check: challenger review

Scope: read-only review of `feat/desktop-mcp` at `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-87b7a577-bc80b7b3978ee7c3`, Dec 7, 2026. No repository file was edited, no npm script, test, build, server, desktop app or PixelLab call was run. Measurements come from read-only scripts over `desktop/target/agent-journey` (kept beside this file). Prior reviews were skimmed only to identify variants I had to argue against; the conclusions below are my own.

## 1. What the code does today

Facts from the tree:

- A desktop budget is a `Grant` with a hard ceiling and a 15-minute life (`GRANT_DURATION_MS` in `app/src/studio/automation/paid/ledger.ts`), scoped to one AI app connection. A start reserves `plan.maximum` before dispatch and later refunds all but the actual charge (`reserveOrRefuse`, `reserve`, `settle` in `paid/index.ts` and `app/src/desktop/spending.ts`).
- `request_budget` asks the user for a ceiling and a one-sentence purpose; auto-approval can answer it silently up to the owner's daily limit (`desktop/src-tauri/src/spending.rs`). Host-answered and chat-answered approvals have separate, lower daily allowances.
- Every paid start currently requires `expectedQuote` (`paid/index.ts:1158`). The quote is a SHA-256 over `{kind, binding, price, maximum, tier}` (`paid/quote.ts`), so it binds the exact resolved plan, not just the price.
- `dryRun: true` prepares the plan, returns price, quote, warnings, model guidance and a server-made `requestId`. It is free and has no side effects.
- A start with no quote returns `status: "quote_required"`. A start whose quote no longer matches returns `status: "quote_changed"`. Both spend nothing.
- Warnings are a separate gate: a start with unaccepted warnings returns `status: "warnings_required"`, spends nothing, and needs `acceptWarnings: true` after the user agrees.
- Replay safety is the client's UUID v4 `requestId`, plus a fingerprint of kind and arguments. A repeated ID returns the original receipt; the same ID with different arguments is refused (`verifyReplay`). There is no auto-resend.
- The browser (WebMCP) path is different: no budget, one approval per call, every call capped (`spendingGrant` `singleUse`). It has an exact per-request human approval.
- Guidance still teaches the three-step ritual. `instructions.md` line 5, `overview.ts`, `next.ts`, `catalog.json` descriptions and `docs/agent-integration.md` all say dry run, then `request_budget`, then start with the quote.

The important observation for consent: on the desktop path, the dry-run quote is shown to the _agent_, not automatically to the human. The human's decision point is the budget prompt, which shows the total generations, the approximate USD and the agent-supplied purpose. The only human-facing exact-plan approval in the product is the browser single-use path. So "the exact-plan consent" being lost by this change is not an existing desktop guarantee; it is an agent-facing review step.

## 2. The case for keeping the mandatory preview

**Surprise charges.** Without a preview, a start can spend without the agent having just seen a number. The agent can still tell the user afterwards from the receipt, but a cautious flow ("this will cost 40, okay?") becomes an instruction rather than a structural guarantee.

**Spending the budget on the wrong thing.** The purpose field is free text and nothing binds it to plan kinds. A budget approved for "a red cape" can already pay for a move today, because budgets are multi-use. Removing the preview does not create that hole, but it removes the moment where the agent compares what it is about to do with what was approved.

**Price drift.** Concrete case: a 100-generation budget is approved; a Studio default (model, frame count, seed) changes; the same inputs now resolve to 40 instead of 10. Today the earlier dry-run quote fails the comparison and nothing is spent. With a quote-free start, 40 is charged because it fits the 100 cap. That is inside the user's ceiling, but it is four times what the agent last told them.

**Prompt injection steering spend.** An injected instruction can already ask for a start inside an approved budget; the dry run is not an injection gate because no human sits between dry run and start. The real gates are the cap, the 15-minute window, the connection lease, the key revision and the audit log. Still, every removal of a step reduces the chance that a model stops to look at the number.

**Loss of exact-plan binding.** `expectedQuote` binds the precise plan: kind, binding, price, maximum and tier. A price-only or budget-only check would let the plan change silently at the same price (different model, directions or frame count). If the owner values "the agent saw exactly this plan", only the hash provides it.

**A new class of accidental spend.** Today a model that invents a start call without a quote gets a harmless `quote_required`. After the change, the same call spends if a budget happens to be active. Models make argument mistakes; the budget bounds the damage but does not prevent it.

## 3. The cost of keeping it

Measured across the OpenCode journey transcripts (Claude transcripts in this format contain no tool parts, so they are excluded):

- 1,065 tool calls.
- 241 paid-interface calls: 147 dry runs and 94 real starts.
- 68 `request_budget` calls.
- The dry-run, budget, start ritual is 29.0% of all calls, matching the owner's "about a third".
- 47 of the 147 dry runs (32%) happened after a budget had already been approved. Those are the pure repeats the owner noticed.
- 90 starts happened after an approved budget, and 47 dry runs still happened after that same approval.
- Median dry-run result is 2,122 characters, versus 1,419 for a start and 608 for a budget reply. The 147 dry runs produced 341,583 characters, roughly 85k tokens at four characters per token, in a sample that is already context-stressed.

Beyond the counts:

- Each dry run is a full model turn with a large result. That is latency and context rot, and `modelGuidance` repeats a long explanation on every price check.
- The rules are repeated in ten paid tool descriptions, `instructions.md`, `overview.ts` recipes and the setup guide. Agents must reconcile "a budget covers later starts" with "every start needs a quote from its own dry run". Several transcripts show the agent re-pricing and then narrating "quotes updated, covered by the current budget", which is exactly the redundant work.
- The `requestId` currently comes from the dry run, which teaches agents that the dry run is mandatory even though the contract already allows any client-generated UUID v4.
- Agents that only want a price have no lightweight way to get one under an active budget without also risking the start. Today the dry run is that way; without it, a start would spend. That is a reason to _keep dryRun as an option_, not to keep it mandatory.

## 4. How other agent and spend-limited platforms handle this

| System                            | Pattern                                                                                                                                                                                                                                                                                                                                                                                                                        | What it implies here                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP tools and elicitation         | Servers SHOULD keep a human able to deny calls, but the protocol does not mandate per-call confirmation; elicitation is for input the server needs, and servers should not assume it succeeds ([tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools), [elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)).                                                    | A budget prompt is a valid human-in-the-loop control. A per-call preview is not required by MCP.                                                                                      |
| OpenAI Agents SDK                 | Approval policy can be a predicate or `always_approve`; approvals can be per call or sticky for a run/tool ([HITL](https://openai.github.io/openai-agents-python/human_in_the_loop/)).                                                                                                                                                                                                                                         | Policy-driven approval, not a fixed prompt on every call, is the norm. A budget is a policy decision made once.                                                                       |
| Claude Code                       | Permission modes (`default`, `acceptEdits`, `auto`, `bypassPermissions`) pre-approve classes of actions; deny rules still win, and some actions are never auto-approved ([modes](https://code.claude.com/docs/en/permission-modes)).                                                                                                                                                                                           | Pre-approved authority plus hard exceptions is accepted practice. Keep irreversible and account actions gated.                                                                        |
| Stripe manual capture             | Authorize a maximum, capture the actual amount later; partial capture releases the rest ([holds](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)).                                                                                                                                                                                                                                                          | This is already PixelDoll's model: reserve `maximum`, settle the actual charge.                                                                                                       |
| Stripe Issuing for agents         | Per-agent cards with per-authorization and interval spend limits; every purchase is checked by spending controls before authorization, with optional real-time approve/decline; single-use cards for one-off tasks ([agents](https://docs.stripe.com/issuing/agents), [controls](https://docs.stripe.com/issuing/controls/spending-controls), [real-time](https://docs.stripe.com/issuing/controls/real-time-authorizations)). | The closest analog. The cardholder approves a limit and a scope, not each transaction. Transactions are visible and auditable. No human is required per purchase inside the controls. |
| OAuth Rich Authorization Requests | Consent is a structured request with an amount and creditor; the resource server enforces the granted ceiling, and a request over it is rejected ([RFC 9396](https://www.rfc-editor.org/rfc/rfc9396)).                                                                                                                                                                                                                         | Consent to a ceiling that the server enforces is a recognized, secure pattern. Exact object comparison is explicitly not required.                                                    |
| Anthropic spend limits            | Monthly caps are enforced server-side and requests stop at the cap ([rate limits](https://platform.claude.com/docs/en/api/rate-limits), [workspaces](https://platform.claude.com/docs/en/manage-claude/workspaces)).                                                                                                                                                                                                           | Hard caps, not per-request previews, are the main protection.                                                                                                                         |
| AWS Budgets                       | Budgets are alerts by default; resources continue unless an action is configured, and data can lag ([budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)).                                                                                                                                                                                                                      | A cautionary contrast: notification without enforcement is weak. PixelDoll's reservation is stronger than a budget alert.                                                             |
| Stripe idempotency                | A client-generated key makes a POST safe to retry; different parameters with the same key are an error; after the window, reconcile rather than retry ([idempotency](https://docs.stripe.com/api/idempotent_requests)).                                                                                                                                                                                                        | Keep the UUID as the only idempotency anchor. Removing the quote must not weaken it.                                                                                                  |

The consistent industry pattern is: a human approves a ceiling or policy once, the server enforces that ceiling on every transaction, and exact per-transaction previews are a convenience, not the consent mechanism. PixelDoll already has the ceiling and the enforcement. The mandatory preview is the outlier.

## 5. Options considered

| Option                                                           | What changes                                                                                                                                                                                | Verdict                                                                                                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Status quo                                                    | Quote always required                                                                                                                                                                       | Safe but pays 147 dry runs and 85k tokens in the sample; contradicts "a budget covers later starts".                                                                        |
| B. Covered start, quote optional (recommended)                   | A start with no `expectedQuote` may proceed when an active budget covers `plan.maximum`; if a quote is supplied it is still enforced exactly. Receipt records the computed quote and price. | Smallest safe change. Removes the redundant step and keeps every existing gate.                                                                                             |
| C. B plus required `maxGenerations` cap                          | The agent states an expected ceiling; the server refuses if the plan exceeds it.                                                                                                            | Binds price but not plan, adds an argument to every paid schema, and an agent can set a high cap anyway. Useful only if price drift is observed. Do not add now.            |
| D. Start raises the budget prompt itself and resumes             | Folds `request_budget` into the start.                                                                                                                                                      | Saves another call but makes a spending prompt part of a retried tool call, complicates the receipt lifecycle and can start work after the agent's turn ends. Out of scope. |
| E. Start always spends under any budget, no quote and no preview | Fewest calls                                                                                                                                                                                | Rejected. The agent cannot report a price before the first budget, and price surprises become normal.                                                                       |

B is the design that removes the redundant step without changing the consent unit.

## 6. Recommended design

**Rule: a paid start is self-pricing. `expectedQuote` becomes optional context, not a prerequisite.**

Behavior:

1. `dryRun: true` is unchanged. It remains the way to get a price, model options and warnings without spending, and the recommended first step when no budget exists or when the user asks what something will cost.
2. A start with `expectedQuote` behaves exactly as today. A mismatch still returns `quote_changed` before any budget is touched. Clients that want exact-plan binding keep it.
3. A start without `expectedQuote`, on a desktop connection, is allowed to proceed only when all of these hold:
   - a client-supplied UUID v4 `requestId`;
   - a live grant for this connection, same key revision, same tab role, same connection;
   - `plan.maximum` fits the grant's remaining amount;
   - the automatic policy (if any) still verifies;
   - no unaccepted warnings;
   - the plan prepares successfully;
   - no unresolved identical start from this or another connection.
4. When it cannot proceed, it spends nothing and returns the precise existing refusal: `quote_required` (now with the computed `maxGenerations` and `quote` in the response, so the agent can request a budget and start in two more calls), `budget` errors with the needed and remaining amounts, `warnings_required`, `quote_changed`, or `budget_pending`.
5. The receipt records the quote, price, plan name, kind and target it computed at start. Activity and `get_activity` therefore show exactly what was bought, at what maximum.
6. The browser single-use path is unchanged: one human approval per call, per-call cap.

Why this is safe:

- It creates no new authority. A start still cannot raise a budget, extend its life, cross connections or bypass the daily limit. It only spends an approval the owner already gave, inside the amount they saw.
- The reservation is atomic and the charge cannot exceed `plan.maximum`, which cannot exceed the remaining grant. There is no path to spend more than the approved ceiling.
- The human decision point is unchanged and still shows the ceiling, the approximate USD and the purpose.
- Warnings, irreversible actions, sign-in, file access, control of other connections' work and permanent deletion all keep their existing gates.
- The quote remains available and enforced whenever supplied, so the exact-plan guarantee is preserved for clients that want it.

What the agent sees: a successful start returns `started: true` plus the receipt, including `maxGenerations`, `approxMaxUsd` and `quote`. The guidance should tell the agent to report that price to the user, and to use `dryRun` when it needs the price _before_ committing. This satisfies "show the estimate on the paid action" at the human decision point (the budget prompt) and keeps the agent honest after the fact.

## 7. When a fresh preview or approval is still required

| Situation                                                                                                       | Required                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No active budget, or the budget cannot cover `plan.maximum`                                                     | `request_budget` with the exact maximum, then a start; no spend before approval. `dryRun` recommended to price it first.                                                                 |
| A supplied `expectedQuote` no longer matches                                                                    | Nothing starts; show the new quote; start again with it.                                                                                                                                 |
| Unaccepted warnings                                                                                             | Nothing starts; the user reviews them; retry with `acceptWarnings: true`.                                                                                                                |
| Budget expired, replaced, revoked, connection or key changed, another tab took over, automatic policy ended     | New `request_budget`; nothing starts.                                                                                                                                                    |
| Browser/WebMCP session                                                                                          | One approval per generation, unchanged; no budget reuse.                                                                                                                                 |
| Sign-in, account, folder access, control of another connection's work, permanent deletion, irreversible actions | Existing PixelDoll approval, unchanged. Chat and host limits still apply.                                                                                                                |
| Stopped, failed or unknown paid work being retried                                                              | Review the receipt and evidence first (`review_paid_attempt`, `review_stopped_move`); a paid retry is a new start, and unknown outcomes are never resent. A budget does not bypass this. |
| Intent changed since the budget was approved (different character, different item, different move)              | Ask for a new budget. This is guidance, not a machine check, but it keeps the purpose field truthful.                                                                                    |

## 8. Implementation notes for whoever ships this

The change is small if kept to option B:

- `app/src/studio/automation/paid/index.ts`, `handler`: only compare `expectedQuote` when it is a non-empty string. Replace the unconditional `quote_required` branch with: no quote and no covering grant → return `quote_required` with `...price` (including `quote` and `maxGenerations`); no quote and a covering grant → continue to `spendingGrant` and `reserveOrRefuse`, which already produce the precise budget errors. Do not add a second coverage calculation beside `Grant`; reuse `budgetView`/`grant.view()` or a small helper built on them.
- Before starting without a quote, run the same `startedEarlier` duplicate check the dry run uses. Refuse to start while an identical request is in progress or has an `unknown` outcome, and point at its `activityId`. Allow intentional repeats of a finished request.
- Keep the requestId rule. Change the message at `paid/index.ts:1149` from "the UUID v4 its dry run returned" to "a fresh UUID v4 you generate, or the one its dry run returned".
- `next.ts` `paid()`: add the `quote_required`/covered branch so `next` never tells an agent to dry run when a budget already covers it, and never tells it to start without a quote when none does. Update the "covered" wording to say "start it directly with a fresh requestId; the receipt shows the price".
- Update the ten paid descriptions in `catalog.json`, `instructions.md` line 5 and 9, `overview.ts` recipes, and `docs/agent-integration.md`. State the rule once: a start prices itself; `dryRun` is for a price before committing and for model options; a budget that covers the work starts without a separate price check.
- Keep `request_budget` a distinct tool. It is the auditable consent record (`spending.rs` journal, host/chat limits) and should not be folded into a start in this change.

Proof if implemented: unit tests for the handler with (a) a covering budget and no quote starts and records the price; (b) no budget and no quote spends nothing and returns the quote; (c) a stale supplied quote still refuses; (d) warnings still refuse; (e) a duplicate in-progress start refuses; (f) single-use browser flow unchanged. One end-to-end pass of an existing paid workflow (for example `studio -g "paid"`, whichever existing case covers dry run, budget and start) is enough; this is not a cross-cutting UI change.

## 9. Residual risks and what I could not verify

- Price drift inside a large budget remains possible by design. If this shows up in real runs, the cheapest fix is not a mandatory dry run but remembering the last quote for the same fingerprint in the session and returning `quote_changed` once when it differs. I would wait for evidence before adding that state.
- Budget purpose drift is not machine-checkable. Activity should keep showing the client, plan name, kind and target so a person can spot it. A compromised or confused agent can still spend the ceiling on the wrong item, exactly as today.
- A host that auto-approves every tool call removes its own gate. PixelDoll's cap and audit are the backstop, which is the same trust model as Stripe Issuing agent cards.
- The transcript sample is OpenCode desktop runs from Dec 6-7; names predate recent renames, and Claude runs in this folder have no tool parts. The 29% share and 47 covered dry runs are evidence of cost, not a forecast.
- I did not run the app, tests, or any paid call, and did not validate host behavior for a start that spends without a prior preview. Before shipping, one manual agent run should confirm that the client reports the returned price and does not invent its own dry-run habit from the old descriptions.

## 10. Bottom line

Keep the budget as the consent unit and let a covered start spend without a separate quote. Deleting the mandatory preview is safe because the preview was never the human's consent step on desktop; the budget is. The change also preserves the exact-plan option for anyone who wants it, keeps every irreversible and account gate, and removes the 32% of dry runs that were pure repetition in the recorded runs. Do not add a `maxGenerations` argument or an inline budget prompt in the same change. Make the smallest edit, update the instructions so agents stop teaching themselves the old ritual, and measure the next agent runs for duplicate starts and price surprises.
