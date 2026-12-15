import type { Balance, Req } from './routes.ts';
import { LocalizedError } from '../message.ts';

// EDIT ACCOUNT LIMITS HERE. Agent entry point: AGENTS.md → PixelLab plan policy.
// These are maintained plan defaults, NOT numeric limits returned by /balance.
export const PLAN_JOB_LIMITS = {
	freeTrial: 1,
	tier1: 8,
	tier2: 10,
	tier3Plus: 20,
	unknown: 3
} as const;

/** Published monthly prices (USD) and generation allowances per tier, for cost estimates only; /balance reports neither.
 *  `low` is the discounted monthly price in the dated snapshot. See docs/pixellab-plans.md. */
export const PLAN_PRICES = {
	1: { low: 9, list: 12, generations: 2000 },
	2: { low: 22, list: 24, generations: 5000 },
	3: { low: 50, list: 50, generations: 10000 }
} as const;
export type PricedTier = keyof typeof PLAN_PRICES;

/** Free / Trial, unknown and unnumbered accounts are estimated at Tier 1 rates. */
export const pricedTier = (tier: number | null): PricedTier =>
	tier === 2 || tier === 3 ? tier : 1;

export interface Rate {
	tier: PricedTier;
	generations: number;
}

export function planRate(tier: number | null): Rate {
	const priced = pricedTier(tier);
	return { tier: priced, generations: PLAN_PRICES[priced].generations };
}

export const usdOf = (gens: number, rate: Rate, price: 'low' | 'list' = 'list') =>
	(gens * PLAN_PRICES[rate.tier][price]) / rate.generations;

/** Value of reported generation usage plus any separate charges billed in USD credits. */
export const spentUsd = (spent: { generations: number; usd: number }, rate: Rate) =>
	usdOf(spent.generations, rate) + spent.usd;

/** USD credits are billed per endpoint from PixelLab's catalog, not at a subscription's value per generation. This
 *  is the highest USD per generation among the dated catalog prices for routes PixelDoll calls (a 64 px V3 draw,
 *  $0.041 for 2 generations; Edit animation through 128 px is $0.008), so a credit quote never falls below the charge.
 *  Sources: docs/research/2026-11-22-cost-calculator/cost-model.md and docs/pixellab-plans.md. */
export const CREDIT_USD_PER_GENERATION = 0.0205;
/** Generations per uncached /estimate-skeleton joint check on a generation plan. */
export const EST = 0.1;
/** USD credits bill a joint check by itself, about 2.6 times its generation share at CREDIT_USD_PER_GENERATION: 146
 *  completed check receipts on a credit-paid account were $0.005066 to $0.005443 each. This ceiling sits above the
 *  highest, so a credit quote never falls below the charge. Source: docs/pixellab-plans.md. */
export const CREDIT_USD_PER_CHECK = 0.0055;

/** No subscription generations left but USD credits remain, so PixelLab charges the credits. */
export const paysWithCredits = (balance: Balance | null | undefined) =>
	!!balance?.subscription &&
	balance.subscription.generations <= 0 &&
	(balance.credits?.usd ?? 0) > 0;

/** USD credits for `gens` generations of which `checks` joint checks (EST each) are part, each at its own ceiling. */
export const creditUsd = (gens: number, checks = 0) =>
	Math.max(0, gens - checks * EST) * CREDIT_USD_PER_GENERATION + checks * CREDIT_USD_PER_CHECK;

/** Approximate USD for generations on this account, labeled with its price basis. The two bases are never mixed.
 *  `checks` counts the joint checks included in `gens`: a plan prices them as generations, credits at their own rate.
 *  An account whose plan is unknown gets no USD figure rather than a guessed plan rate. */
export function approxUsd(
	gens: number,
	balance: Balance | null | undefined,
	checks = 0
): { usd: number; basis: 'plan' | 'credits' } | null {
	if (paysWithCredits(balance)) return { usd: creditUsd(gens, checks), basis: 'credits' };
	const tier = accountTier(balance ?? null);
	return tier === null ? null : { usd: usdOf(gens, planRate(tier)), basis: 'plan' };
}

/** Generations a finished request's USD credit charge counts as, at the rates credit quotes use (the inverse of
 *  creditUsd), so a budget held in generations also settles work paid with credits. */
export const creditChargeGens = (usd: number, endpoint: string) =>
	endpoint === '/estimate-skeleton'
		? (usd / CREDIT_USD_PER_CHECK) * EST
		: usd / CREDIT_USD_PER_GENERATION;

export const INPAINT_TIER_ONE_SIDE = 256;

/** Local tier 0 means Free/Trial; it is not an API enum. Unknown/enterprise stays unknown. */
export function accountTier(balance: Balance | null): number | null {
	const subscription = balance?.subscription;
	if (!subscription) return null;
	const status = subscription.status?.toLowerCase(),
		plan = subscription.plan?.trim() ?? '';
	if (['trial', 'none', 'expired'].includes(status ?? '')) return 0;
	if (status !== 'active' && status !== 'enterprise') return null;
	const tier = /^tier\s+(\d+)\b/i.exec(plan);
	if (tier) return Number(tier[1]);
	if (/^(free(?:\s*\/\s*trial)?|free\s+trial|trial)(?:\b|$)/i.test(plan)) return 0;
	return null;
}

export const trialMayUseUsd = (balance: Balance | null): boolean =>
	accountTier(balance) === 0 && (balance?.credits?.usd ?? 0) > 0;

export const GENERATION_RECOMMENDATION = {
	tier: 1,
	reason:
		'Free/Trial generations may have daily limits and limited availability during high demand. Review the estimated cost before continuing.'
} as const;

export const PIXMINIMAX_MINIMUM_TIER = 1;
export const STANDING_ITEM_FLASH_MINIMUM_TIER = 1;

export const ENDPOINT_MINIMUM_TIERS: Readonly<Record<string, number>> = {
	'/animate-pixminimax': PIXMINIMAX_MINIMUM_TIER,
	'/edit-animation-v2': 1,
	'/transfer-outfit-v2': 1,
	'/inpaint-v3': 1
};

export function inpaintTier(width: number, height: number): number {
	return Math.max(width, height) > INPAINT_TIER_ONE_SIDE ? 2 : 1;
}

export interface TierNeed {
	required: number;
	recommended?: number;
}

export type TierDecision =
	{ kind: 'ok' } | { kind: 'required' | 'recommended'; current: number; tier: number };

export function tierDecision(balance: Balance | null, need: TierNeed): TierDecision {
	const current = accountTier(balance);
	if (current === null) return { kind: 'ok' };
	if (current < need.required) return { kind: 'required', current, tier: need.required };
	const recommended = Math.max(need.required, need.recommended ?? need.required);
	return current < recommended
		? { kind: 'recommended', current, tier: recommended }
		: { kind: 'ok' };
}

/** Only restrictions relevant to our current REST calls; see docs/pixellab-plans.md. */
export function requestTier(
	req: Pick<Req, 'method'> & {
		endpoint: string;
		params: unknown;
		minimumTier?: number;
		tag?: string;
	}
): number {
	if (req.method !== 'POST') return 0;
	let minimum = Math.max(req.minimumTier ?? 0, ENDPOINT_MINIMUM_TIERS[req.endpoint] ?? 0);
	const body = req.params as {
		inpainting_image?: { size?: { width?: number; height?: number } };
	} | null;
	if (req.endpoint === '/inpaint-v3') {
		const size = body?.inpainting_image?.size;
		minimum = Math.max(minimum, inpaintTier(size?.width ?? 0, size?.height ?? 0));
	}
	return minimum;
}

/** Whether the account's plan may explain a failed request: it needs a paid tier and the account is below it, or the
 *  account's tier is unknown. A Tier 3 account's timeout is not a plan issue. */
export function planMayExplain(
	balance: Balance | null,
	req: Parameters<typeof requestTier>[0]
): boolean {
	const needed = requestTier(req);
	return needed > 0 && (accountTier(balance) ?? -1) < needed;
}

export function workflowTier(requests: readonly Parameters<typeof requestTier>[0][]): number {
	return requests.reduce((minimum, request) => Math.max(minimum, requestTier(request)), 0);
}

export function planRestriction(
	balance: Balance | null,
	req: Parameters<typeof requestTier>[0]
): string | null {
	const decision = tierDecision(balance, { required: requestTier(req) });
	return decision.kind === 'required'
		? `Needs PixelLab Tier ${decision.tier} or higher. No request sent.`
		: null;
}

export function localizedPlanRestriction(raw: string): LocalizedError | undefined {
	const match = /^Needs PixelLab Tier (\d+) or higher\. No request sent\.$/.exec(raw);
	return match
		? new LocalizedError(raw, 'activity.planWait.tier', { tier: Number(match[1]) })
		: undefined;
}
