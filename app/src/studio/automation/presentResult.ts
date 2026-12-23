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

// Outcome and Activity identity already cover these Studio display fields.
const ACTIVITY_DISPLAY_FIELDS = new Set([
	'phase',
	'running',
	'done',
	'started',
	'startedAt',
	'percent'
]);

function activitySummary(data: Row): Row {
	const activities = Array.isArray(data.activities) ? data.activities : [];
	let moreDetail = false;
	const summaries = activities.map((value) => {
		const entry = row(value);
		const summary = pick(
			entry,
			'id activityId kind name label outcome state answer characterId itemId draftId moveId move stateId batchId candidateId targetId error result tool controlAction nextAction stopAction ' +
				'maxGenerations approxMaxUsd approvalAnswer enhancedText usedFor ownedByThisConnection reportedGenerations reportedUsd mayHaveUnknownCharge chargePending receiptSaved ' +
				'costUnknown generations usd approxUsd usdBasis carried position queuePosition heldBy stoppedState stateControl hasPendingJobs ' +
				'chargeNote itemOutcomes skipped facingGates keptReviewId stopReason canceledBeforeSubmit ' +
				'remainingSubmissionsStopped dismissedStoppedMove holdsCharacter slot worn partialResultSaved repairReviewPending'
		);
		moreDetail ||= Object.entries(entry).some(
			([key, value]) =>
				value != null &&
				!Object.hasOwn(summary, key) &&
				!ACTIVITY_DISPLAY_FIELDS.has(key) &&
				(!Array.isArray(value) || value.length > 0)
		);
		// Null explicitly means the state of the outstanding requests is unknown.
		if (entry.hasPendingJobs === null) summary.hasPendingJobs = null;
		if (entry.returnedText || entry.shortenedText)
			summary.nextAction =
				'PixelLab charged for this reply. Read this activity ID with detail full for the saved text. Do not resend with a new requestId.';
		if (summary.id === summary.activityId) delete summary.id;
		if (summary.outcome === 'running' && typeof entry.percent === 'number')
			summary.percent = entry.percent;
		return summary;
	});
	return {
		activities: summaries,
		...(moreDetail
			? { moreDetail: 'Use detail full for quotes, draft prompts and recovery diagnostics.' }
			: {}),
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

function shortQuote(data: Row, input: Record<string, unknown>): Row {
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
	const models = options.map((entry) => {
		const option = row(entry);
		const retryWith = Object.fromEntries(
			Object.entries(row(option.retry)).filter(
				([key, value]) => key !== 'dryRun' && JSON.stringify(input[key]) !== JSON.stringify(value)
			)
		);
		return {
			...pick(
				option,
				'id model default generations approxMaxUsd usdBasis minimumTier eligible frameCounts counts ineligibleReason'
			),
			...(Object.keys(retryWith).length && { retryWith })
		};
	});
	return {
		...quote,
		...(row(budget).active === true && { budget: budgetSummary(budget) }),
		...(row(posingNotIncluded).moves && { posingNotIncluded: row(posingNotIncluded).moves }),
		...(models.length > 0 && { models }),
		...(routes.length > 0 && {
			routes: routes.map((route) => pick(row(route), 'model generations'))
		}),
		...pick(row(guidance.dryRun), 'remoteVerification'),
		...pick(guidance, 'resolvedModel studioOnly')
	};
}

/** Empty or null fields whose presence says something: nothing changed, an unknown state, a slot that became empty, a
 *  role reset, a view that fits, or a list tool's own list, which empty is the answer. */
const MEANINGFUL_EMPTY = new Set([
	'changed',
	'hasPendingJobs',
	'from',
	'to',
	'openCharacter',
	'clipId',
	'zoom',
	'characters',
	'entries',
	'deleted',
	'versions',
	'repositories',
	'candidates'
]);
/** False or zero only where it is the field's default, since elsewhere false or 0 is a real answer (a failed check, frame 0). */
const DEFAULT_FALSY = new Set(['favorite', 'frameEdits']);
/** Hints carry the arguments to send, where an empty list is a real value, and in a slot map null means emptied. */
const VERBATIM = new Set(['next', 'args', 'outfit', 'worn']);

/** Absent means default: drop empty lists, empty objects, nulls and default flags so replies carry only what differs. */
export function withoutDefaults(value: Json): Json {
	if (Array.isArray(value)) return value.map(withoutDefaults);
	if (!value || typeof value !== 'object') return value;
	const kept: Row = {};
	for (const [key, field] of Object.entries(value)) {
		if (VERBATIM.has(key)) {
			kept[key] = field;
			continue;
		}
		const shown = withoutDefaults(field);
		const empty =
			shown === null ||
			(Array.isArray(shown) && !shown.length) ||
			(typeof shown === 'object' && !Array.isArray(shown) && !Object.keys(shown).length);
		if (empty && !MEANINGFUL_EMPTY.has(key)) continue;
		if ((shown === false || shown === 0) && DEFAULT_FALSY.has(key)) continue;
		kept[key] = shown;
	}
	return kept;
}

/** Keep the full handler result available to next-step selection and explicit detail reads. */
export function presentResult(
	name: string,
	input: Record<string, unknown>,
	quoteDetail: unknown,
	result: ToolResult
): ToolResult {
	// A later image page repeats nothing the first page said: its image and the evidence list to label it.
	if (typeof input.imageIndex === 'number' && input.imageIndex > 0 && result.images?.length)
		return { ...result, data: withoutDefaults(pick(renderSummary(row(result.data)), 'evidence')) };
	const shown = summarize(name, input, quoteDetail, result);
	return input.detail === 'full' || shown.data === undefined
		? shown
		: { ...shown, data: withoutDefaults(shown.data) };
}

function summarize(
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
	// A wait on known work that saw no change repeats nothing the caller already has.
	if (
		name === 'get_activity' &&
		Array.isArray(input.ids) &&
		input.ids.length &&
		input.waitSeconds !== 0 &&
		data.changed === false &&
		data.stillRunning === true
	)
		return {
			...result,
			data: { changed: false, stillRunning: true, nextAction: 'Same call again to keep waiting.' }
		};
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
		return { ...result, data: shortQuote(data, input) };
	return result;
}
