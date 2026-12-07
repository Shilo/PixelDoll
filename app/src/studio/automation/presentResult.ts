import type { Json, ToolResult } from './contract.ts';

type Row = Record<string, Json>;
const row = (value: Json | undefined): Row =>
	value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const pick = (source: Row, keys: string): Row =>
	Object.fromEntries(
		keys.split(' ').flatMap((key) => (source[key] == null ? [] : [[key, source[key]]]))
	);

function budgetSummary(budget: Json | undefined) {
	return pick(row(budget), 'active remaining expiresAt');
}

function activitySummary(data: Row): Row {
	const activities = Array.isArray(data.activities) ? data.activities : [];
	return {
		activities: activities.map((value) => {
			const entry = row(value);
			const summary = pick(
				entry,
				'id activityId kind name outcome state answer characterId itemId draftId moveId move stateId batchId candidateId targetId error result tool controlAction nextAction stopAction ' +
					'ownedByThisConnection reportedGenerations reportedUsd mayHaveUnknownCharge chargePending ' +
					'costUnknown generations usd approxUsd queuePosition heldBy stoppedState hasPendingJobs'
			);
			if (summary.id === summary.activityId) delete summary.id;
			if (summary.outcome === 'running' && typeof entry.percent === 'number')
				summary.percent = entry.percent;
			return summary;
		}),
		...(row(data.budget).active === true && { budget: budgetSummary(data.budget) }),
		...(data.paused === true && { paused: true }),
		...(data.tabRole === 'follower' && { tabRole: data.tabRole }),
		...pick(data, 'moveAdmission stillRunning changed next'),
		...(data.truncated === true && { truncated: true })
	};
}

function groupCoverage(entries: Json[]) {
	const groups = new Map<string, { items: Json[]; cells: Row[] }>();
	for (const entry of entries) {
		const { items, ...cell } = row(entry);
		if (!Array.isArray(items)) continue;
		const key = JSON.stringify(items);
		const group = groups.get(key) ?? { items, cells: [] };
		group.cells.push(cell);
		groups.set(key, group);
	}
	return [...groups.values()];
}

function renderSummary(data: Row): Row {
	const evidence = Array.isArray(data.evidence)
		? data.evidence.map((entry) => {
				const page = row(entry);
				const coverage = row(page.coverage);
				return {
					...page,
					...(page.coverage && {
						coverage: {
							...coverage,
							...(Array.isArray(coverage.missingItems) && {
								missingItems: groupCoverage(coverage.missingItems)
							}),
							...(Array.isArray(coverage.followedItems) && {
								followedItems: groupCoverage(coverage.followedItems)
							})
						}
					})
				};
			})
		: data.evidence;
	const review = row(data.review);
	const checks = Array.isArray(review.checks) ? review.checks : [];
	const warnings = Array.isArray(review.warnings) ? review.warnings : [];
	const warned = new Set(warnings.map((warning) => JSON.stringify(warning)));
	return {
		...data,
		...(evidence && { evidence }),
		...(checks.length && {
			review: { ...review, checks: checks.filter((check) => !warned.has(JSON.stringify(check))) }
		})
	};
}

function shortQuote(data: Row): Row {
	const {
		modelGuidance,
		posingNotIncluded,
		budget,
		calls: _calls,
		method: _method,
		clipDirections: _clipDirections,
		...quote
	} = data;
	const guidance = row(modelGuidance);
	const options = Array.isArray(guidance.options) ? guidance.options : [];
	const routes = Array.isArray(guidance.routes) ? guidance.routes : [];
	const models = options.map((option) =>
		pick(row(option), 'id model generations eligible frameCounts lookCounts reason correction')
	);
	return {
		...quote,
		...(row(budget).active === true && { budget: budgetSummary(budget) }),
		...(row(posingNotIncluded).moves && { posingNotIncluded: row(posingNotIncluded).moves }),
		...(models.length > 0 && { models }),
		...(routes.length > 0 && {
			routes: routes.map((route) => pick(row(route), 'model generations'))
		}),
		...pick(row(guidance.dryRun), 'remoteVerification')
	};
}

/** Keep the full handler result available to next-step selection and explicit detail reads. */
export function presentResult(
	name: string,
	input: Record<string, unknown>,
	quoteDetail: unknown,
	result: ToolResult
): ToolResult {
	const data = row(result.data);
	if (
		input.detail === 'full' ||
		!result.data ||
		typeof result.data !== 'object' ||
		Array.isArray(result.data)
	)
		return result;
	if (name === 'get_activity') return { ...result, data: activitySummary(data) };
	if (name === 'inspect_item') {
		const rendered = renderSummary(data);
		for (const key of ['missingCoverage', 'followedCoverage']) {
			const coverage = rendered[key];
			if (Array.isArray(coverage))
				rendered[key] = coverage.map((entry) => {
					const { itemId: _id, item: _item, ...gap } = row(entry);
					return gap;
				});
		}
		return { ...result, data: rendered };
	}
	if (name === 'render_frames' || name === 'inspect_character')
		return { ...result, data: renderSummary(data) };
	if (name === 'request_budget' && data.budget) {
		const { request: _request, ...budget } = row(data.budget);
		return { ...result, data: { ...data, budget } };
	}
	if (
		quoteDetail !== 'full' &&
		data.dryRun === true &&
		(typeof data.quote === 'string' || data.modelGuidance)
	)
		return { ...result, data: shortQuote(data) };
	return result;
}
