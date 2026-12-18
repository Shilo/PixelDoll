# PixelLab plan policy

Maintain endpoint restrictions and account concurrency in [`app/src/lib/pixellab/plans.ts`](../app/src/lib/pixellab/plans.ts). Components must not contain endpoint entitlement rules.

## Account concurrency

| Account                         | Jobs at once |
| ------------------------------- | -----------: |
| Free / Trial (local tier 0)     |            1 |
| Tier 1                          |            8 |
| Tier 2                          |           10 |
| Tier 3 and higher               |           20 |
| Unknown / unnumbered enterprise | 3 (fallback) |

`PLAN_JOB_LIMITS` contains maintained defaults requested on 2026-10-23, not limits returned by `/balance`. Balances are not entitlement or concurrency limits. Activity shows the effective automatic concurrency footnote. Existing shared backoff remains in effect.

`accountTier` parses complete numeric tiers, including future tiers. Trial, none and expired statuses override stale paid labels. Unrecognized and unnumbered enterprise accounts stay unknown, not Free. A successful unknown account response remains server-authoritative.

## Plan prices for cost estimates

`PLAN_PRICES` holds the published monthly prices and generation allowances the cost estimate divides to get USD per generation. The owner confirmed them on 2026-11-22 from the [PixelLab pricing page](https://www.pixellab.ai/); `/balance` reports neither. Free / Trial costs $0 (40 fast generations, then 5 slower ones a day, storing up to 20), so it has no rate; it, unknown and unnumbered accounts are estimated at Tier 1 rates. Accounts can report a different monthly total in `/balance`; the estimate still uses the published plan. USD credits are endpoint-specific and are added as PixelLab reported them.

Approximate USD before spending (MCP dry runs, `request_budget` and paid approvals) comes from `approxUsd` and carries `usdBasis`, because the two bases are never mixed:

- `credits`: the account has no subscription generations left and a positive USD credit balance (`paysWithCredits`). PixelLab then bills catalog USD per endpoint, so the figure uses `CREDIT_USD_PER_GENERATION`, $0.0205: the highest USD per generation among the dated catalog prices for routes PixelDoll calls (a 64 px V3 draw, $0.041 for 2 generations). It stays at or above the charge for cheaper routes such as Edit animation through 128 px ($0.08 per call, 10 generations). Prices: [cost model](research/2026-11-22-cost-calculator/cost-model.md#dollars-and-account-data).
  Joint checks (`/estimate-skeleton`, 0.1 generation each on a plan) are the exception: on credits they cost far more than 0.1 × $0.0205. A live run's 146 completed check receipts on a credit-paid account were billed $0.005066 to $0.005443 each (mean $0.005196), so quotes carry their check count and price each check at `CREDIT_USD_PER_CHECK`, $0.0055, a ceiling above the highest charge. A credit-paid start settles against its budget at the same rates (`creditChargeGens`), so a check counts as at most 0.1 generation and other work as its USD over $0.0205.
- `plan`: a known tier's subscription value per generation, as above.
- `unknown`: an unrecognized or unnumbered plan, or no balance yet. No USD figure is shown rather than a guessed plan rate.

Generation counts, budgets and quotes do not depend on the USD figure; the quote hash excludes it.

| Tier | List price | Lowest discounted price | Generations per month | USD per generation |
| ---- | ---------: | ----------------------: | --------------------: | -----------------: |
| 1    |        $12 |                      $9 |                 2,000 | $0.0045 to $0.0060 |
| 2    |        $24 |                     $22 |                 5,000 | $0.0044 to $0.0048 |
| 3    |        $50 |             no discount |                10,000 |            $0.0050 |

## Studio tier policy and public evidence

The [REST v2 Trial eligibility matrix](research/2026-11-29-free-tier-trial/tier-0-endpoints.md) records what is known for the public API. Its evidence column distinguishes publicly documented constraints and observed results.

`ENDPOINT_MINIMUM_TIERS` intentionally lists only supported operations that PixelDoll restricts. All paths below are POSTs under `/v2`.

| Endpoint                                                    | Minimum tier |
| ----------------------------------------------------------- | -----------: |
| `/edit-animation-v2`, including standing and anchored edits |            1 |
| `/animate-pixminimax`                                       |            1 |
| `/transfer-outfit-v2`                                       |            1 |
| `/inpaint-v3`, both sides at most 256 px                    |            1 |
| `/inpaint-v3`, either side over 256 px, up to 512 px        |            2 |

The [live Trial evidence](research/2026-11-29-free-tier-trial/live-tier-0.md) records completed samples for local Pro State, Pixen State, standalone PixMiniMax and standalone Animations V3. Earlier public-API tests observed Trial completion for V3 character creation, raw Skeleton V3 and a 48 px managed State. A result establishes access for the sampled inputs and account. The public [Pro editing tool page](https://www.pixellab.ai/docs/tools/edit-image-pro) and [PixMiniMax catalog entry](https://www.pixellab.ai/pixellab-api) list paid-tier requirements for their tools. Use the evidence matrix to distinguish the documented limits from REST behavior observed on Trial.

Tier 0 requests remain subject to balance, concurrency, Trial limits and availability. A generation estimate cannot predict whether PixelLab will use subscription generations or USD credits. Studio warns about possible USD use beside the main generation, setup, prompt enhancement, and paid review actions when a connected account's balance is still unknown or a verified Trial account has USD credits. If Connect would resume a pending Trial purchase with USD credits available, the user reviews the target and estimate and confirms after connecting. Account changes interrupt an open confirmation. After confirmation hands the purchase to the workflow, a later manual account change can still affect waiting requests under the [accepted queue credential limitation](shared-token-security.md).

PixelDoll leaves the priced and reviewed local Pro State and appearance edits, item sheets, and **Redraw item** available on Trial. Older queued item sheets and redraws retain their saved plan hold. To use the updated eligibility, stop work that is confirmed unsent and review a new estimate. An accepted or uncertain attempt never triggers a fallback request.

## Workflow preflight and notices

`requestTier` combines endpoint rules, actual inpaint dimensions and the workflow's declared minimum. Activity tags never grant or restrict access. `workflowTier` takes the maximum across mandatory requests. Item planning uses its actual grid layout; move repair layouts and item-creation layouts are deliberately different. Preflight must use the same geometry as submission, including padding and protected reference cells.

Standalone PixMiniMax requires Tier 1. Slight turn checks that tier before buying the base draw. A paid base draw can still supply free Three-quarter views if a turn stops. [PixelLab API catalog](https://www.pixellab.ai/pixellab-api#animate-with-text-pixminimax)

Compute the requirement before the first generation request, not after charging an allowed first step. Preserve it in queue metadata and recheck every actual request before transport. Optional grid repairs do not increase an otherwise eligible workflow's minimum. Their own explicit action is priced and checked separately. Do not change packing or quality gates merely to fit a lower tier.

Explicit Studio repair can divide one facing across Tier 1 canvases without resizing the target frames or standing reference. The quote includes every batch. Each request uses its own protected copy of the same reference. PixelDoll evaluates the assembled facing before saving, including palette drift between batches. Tier 2 can use a larger single canvas when it fits. If one full frame plus its reference cannot fit within 256 px per side, the action still needs Tier 2. Draft and imported frozen-grid workflows are separate from explicit repair.

Explicit repairs that pass hard quality checks save automatically. A complete candidate flagged by those checks is kept locally for comparison in Moves; it does not replace accepted artwork or enter exports until the user chooses **Use repaired frames**. **Keep current** leaves the old frames intact. Neither decision sends a repair request, and hiding the review leaves it available after reload. Previously queued work waits for the decision. Malformed or incomplete output cannot replace a facing. A new paid attempt is always a separate user action.

PixelDoll checks the plan before creating new equipment or extending it with a new anchored edit. A skeleton-only pose of existing artwork can follow a different workflow. See the [Trial account observations](research/2026-11-17-free-tier/README.md) for the tested requests.

**Redraw item** uses `/edit-images-v2`. It uses a single square sheet through 512 px at native resolution, with an estimated 10, 15, or 25 generations depending on the sheet size. The provider can redraw any part of the submitted sheet. PixelDoll extracts equipment only within the local stencil and keeps the original body. Grip, alignment, or silhouette can still change inside the stencil, so a complete usable redraw always goes to comparison before it can replace the current facing. If billed in dollars, the corresponding estimates are $0.080, $0.115, and $0.150. The actual charge may differ.

PixelDoll estimates Redraw and inpaint separately. Tier 2 live testing returned the quoted charges for an eight-frame 80 px worn item (240×240, 10 generations) and a padded 112 px held item (336×336, 15 generations) on both routes. Tier 1 behavior was exercised with offline fixtures. On Trial, a Redraw-shaped request completed live and debited USD; see the [live Trial evidence](research/2026-11-29-free-tier-trial/live-tier-0.md).

`TierNeed` and `tierDecision` are shared by UI and queue policy. Required takes precedence over recommended; recommendations never block or change queue requirements. A successful unknown account is not labeled Free or promised access. Missing or failed initial checks hold restricted queue requests until verification succeeds.

`TierNotice.svelte` reacts to account and numeric workflow requirements and contains no endpoint switches. Upgrade notices appear only when a known account tier is below the required or recommended tier. They use the same `NoticeLink.svelte` presentation as the affiliation notice: the entire surface opens PixelLab plans in a new tab, with keyboard access and Bronze hover, pressed and focus states. Checking and verification errors remain static informational notices, not upgrade links. Required notices persist and explain disabled controls. Recommendations explain a real limitation without another modal, setting or stored dismissal. The existing cost review remains the place to authorize spending. Free generation recommendations disclose trial limits rather than claiming that the same endpoint costs more on Free.

`withKey` takes a numeric minimum. Missing credentials open Connect. Known insufficient accounts stay in context, with an explicit tier explanation; Connect is not a subscription paywall. A canceled or blocked pending connection does not replay a spending action after upgrading. Local dressing, recoloring, export and imports remain available.

## Provider failures and spending safety

Restricted requests can be accepted as background jobs and then fail. HTTP 202 does not establish entitlement. A generic failed job or reported zero usage does not establish the cause. Keep authentication, credits, content refusal, capacity, network and unexplained failures distinct from known tier requirements.

PixelDoll uses local preflight rules to screen workflows before sending requests. Retain provider errors and durable Activity details when a deployment differs. Do not invent an upgrade requirement from generic error text, cache inferred denials, silently retry, or switch endpoints after a potentially paid attempt. Only say "No request sent" for a local pre-submit block. Missing usage is unknown, not zero.

Queue records with accepted job IDs continue polling after downgrade without resubmission. Queued restrictions can resume after a verified upgrade. Persisted historical workflow minima remain explicit restrictions until canceled; preview data receives no migration.

## Offline verification

Policy and workflow regression tests cover numeric tiers, recommendations, 256/257 px boundaries, mandatory later steps, activity-tag independence, anchored equipment, body-only motion, account verification and queue safety. The Free/Trial browser regression proves contextual equipment blocking without a POST; permitted prompt enhancement remains covered separately. All API responses in these tests are fixtures.

## Bounded live verification

On 2026-11-17, the owner authorized live calls after offline smoke checks. A Trial account with no USD credits successfully completed 48 px V3 character creation (2 generations) and a three-frame raw skeleton animation (2 generations). A single equipment edit reproduced HTTP 202 followed by a generic failed job, code 3006, with reported USD 0 and no observed generation-balance change. The generic failure is not an independently established tier-error signature.

The balance moved from 27 to 23. No paid request was resent. Inpainting was not live-submitted, and no Free equipment/grid fallback was qualified. These sampled calls establish access for those inputs, not exhaustive deployment parity or professional animation quality. Receipts, limits, screenshot timing and reproduction safety are recorded in [the live verification report](research/2026-11-17-free-tier/README.md).
