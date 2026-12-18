// The paid review Studio shows a stopped or failed paid attempt (New character, GenCard, MoveSheet): what it bought and
// every way on, priced from the request cache. AI apps read it (review_paid_attempt) and choose from it
// (choose_paid_option): a free way on just runs; a paid one is a new start under the normal quote, budget and requestId.
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { message, type Message } from '../../../lib/message.ts';
import type { PaidReview } from '../../../lib/pixellab/paid-results.ts';
import { queue } from '../../../lib/pixellab/queue.ts';
import { loadProject } from '../../../lib/store/project.ts';
import {
	createMinimumTier,
	moveStartChanged,
	reviewCreateResults,
	reviewMoveRecovery,
	reviewMoveResults,
	type CreateSpec,
	type MoveSpec
} from '../../create.ts';
import { draftPaidReview } from '../../draftPaidReview.ts';
import { itemRoute } from '../../itemRoute.ts';
import { estimate } from '../../movePricing.ts';
import {
	acceptGen,
	continueStoppedMove,
	createRetrySpec,
	creates,
	discardCreate,
	gens,
	matchMoveBodyColors,
	moveInProgress,
	moving,
	paidItemCompletion,
	readGenReview,
	rerollDraft,
	retryDraft,
	retryMoveMeasurements,
	settlingGen,
	startCreate,
	store,
	type Gen
} from '../../state.svelte.ts';
import { ready } from '../activity.ts';
import { AgentError, checkAbort, type Json, type ToolResult } from '../contract.ts';
import { deliveryOf } from '../delivery.ts';
import { planEvidence, type SheetCell } from '../evidence.ts';
import { jobError } from '../jobError.ts';
import type { StoredReceipt } from './ledger.ts';
import { changed, type Planned } from './plans.ts';

type Args = Record<string, unknown>;
type Start = Parameters<Extract<Planned, { plan: unknown }>['plan']['start']>[0];

/** One way on. `run` gets the new paid activity for a paid choice; a free one runs under the attempt's own scope, where
 *  the queue refuses any request, so it can only reuse what was paid for. */
interface Choice {
	id: string;
	label: Message | string;
	detail?: Message | string;
	generations: number;
	paid: boolean;
	primary?: boolean;
	tier: number;
	characterId: string;
	name: string;
	targetId?: string;
	run: (start?: Start) => Promise<void>;
}
interface Attempt {
	characterId: string;
	name: string;
	review?: PaidReview;
	choices: Choice[];
}

const text = (value: Message | string) => displayNestedMessage(value);
const NOT_STOPPED =
	'This work has no paid review: it is not stopped or failed here. Check get_activity for its outcome.';

/** The stopped creation behind a receipt, as New character reviews it. */
async function createAttempt(receipt: StoredReceipt): Promise<Attempt> {
	const run = creates.find(({ spec }) => spec.activityScope === receipt.activityId);
	if (!run || run.running || !run.error) throw new AgentError(NOT_STOPPED, 'not_ready');
	const spec = JSON.parse(JSON.stringify(run.spec)) as CreateSpec;
	const review = await reviewCreateResults(spec);
	const attemptId = run.id;
	const stopped = () =>
		creates.some((entry) => entry.id === attemptId && entry.error && !entry.running);
	const begin = async (next: CreateSpec) => {
		if (!stopped()) throw changed();
		await startCreate(next, false, attemptId);
	};
	const choice = (id: string, label: Message, next: CreateSpec, gens: number, paid: boolean) => ({
		id,
		label,
		generations: gens,
		paid,
		tier: paid ? createMinimumTier(next) : 0,
		characterId: next.projectId ?? receipt.characterId,
		name: next.name,
		run: (start?: Start) =>
			begin(start ? { ...next, activityScope: start.receipt.activityId } : next)
	});
	const retry = { ...createRetrySpec(spec), projectId: `rig-${crypto.randomUUID()}` };
	const { maxGens } = estimate(retry);
	return {
		characterId: receipt.characterId,
		name: spec.name,
		review,
		choices: [
			...(review?.options ?? []).map((option) => ({
				...choice(option.id, option.label, option.spec, option.gens, option.paid),
				detail: option.detail,
				primary: option.primary
			})),
			// Generate again: a new seed and a new character id, priced as a new character.
			choice('retry', message('common.generateAgain'), retry, maxGens, true)
		]
	};
}

/** The stopped item draft behind a receipt, as GenCard reviews it. */
async function itemAttempt(receipt: StoredReceipt): Promise<Attempt> {
	const g = gens.find(
		({ draft }) =>
			draft.rigId === receipt.characterId &&
			(draft.activityScope === receipt.activityId || draft.spec.id === receipt.targetId)
	);
	if (!g || g.phase === 'running' || g.draft.acceptedAt || settlingGen(g.draft.spec.id))
		throw new AgentError(NOT_STOPPED, 'not_ready');
	const id = g.draft.spec.id;
	if (!store.results[id]) await readGenReview(g);
	const result = store.results[id];
	const ctx = await loadProject(g.draft.rigId);
	const draft = JSON.parse(JSON.stringify(g.draft)) as Gen['draft'];
	const review = draftPaidReview(draft, result, ctx.rec.manifest.rig, queue.snapshot().jobs, false);
	const key = result?.retryKey;
	const retry = itemRoute.plan(ctx.rec.manifest.rig, ctx, {
		...JSON.parse(JSON.stringify(g.input)),
		...(key ? { key } : {})
	});
	const finish = async (start: Start | undefined, draftId: string) => {
		if (start && draftId !== start.receipt.targetId) await start.setTarget(draftId);
		await paidItemCompletion(draftId);
	};
	const base = { characterId: g.draft.rigId, name: g.draft.spec.name, targetId: id };
	return {
		characterId: g.draft.rigId,
		name: g.draft.spec.name,
		...(review && { review }),
		choices: [
			...(review?.options ?? []).map((option): Choice => ({
				...base,
				id: option.id,
				label: option.label,
				detail: option.detail,
				generations: option.gens,
				paid: option.paid,
				primary: option.primary,
				tier: option.paid ? review!.tier : 0,
				run:
					option.id === 'reroll-calls'
						? async (start) => {
								const outcome = await rerollDraft(
									g,
									review!.calls,
									option.gens,
									start?.receipt.activityId ?? g.draft.activityScope
								);
								if (outcome === 'priceChanged') throw changed();
								if (outcome === 'busy')
									throw new AgentError('This draft is busy. Check get_activity.', 'busy');
								await finish(start, id);
							}
						: async () => {
								if (
									!(await acceptGen(
										g,
										false,
										option.id === 'keep-available' ? 'available' : 'finished',
										true
									))
								)
									throw new AgentError('The draft could not be saved. Check get_activity.', 'busy');
							}
			})),
			{
				...base,
				id: 'retry',
				label: message('common.generateAgain'),
				generations: retry.gens,
				paid: true,
				tier: retry.minimumTier,
				async run(start) {
					const draftId = await retryDraft(
						g,
						retry.gens,
						key
					)(start!.receipt.activityId, start!.revision);
					if (typeof draftId !== 'string') throw changed();
					await finish(start, draftId);
				}
			}
		]
	};
}

/** The stopped Move or equipment run behind a receipt, as MoveSheet reviews it. */
async function moveAttempt(receipt: StoredReceipt): Promise<Attempt> {
	const { activityId, characterId } = receipt;
	const stillStopped = () =>
		moving.spec?.activityScope === activityId &&
		moving.projectId === characterId &&
		!!moving.error &&
		!moving.done;
	if (!stillStopped() || moveInProgress() || moving.repairReview)
		throw new AgentError(NOT_STOPPED, 'not_ready');
	const spec = JSON.parse(JSON.stringify(moving.spec)) as MoveSpec;
	const startChanged = moveStartChanged(moving.error);
	const [paid, { recovery, colorRepair }] = await Promise.all([
		reviewMoveResults(characterId, spec),
		reviewMoveRecovery(characterId, spec)
	]);
	const review = paid && {
		...paid,
		options: startChanged ? paid.options.filter((option) => !option.paid) : paid.options
	};
	const base = { characterId, name: spec.id };
	const scoped = (start?: Start) => start?.receipt.activityId ?? activityId;
	const recoveryChoice = (
		id: string,
		label: Message,
		plan: { gens: number; equipment?: { gens: number; tier: number } },
		run: (scope: string) => Promise<void>
	): Choice => {
		const generations = +(plan.gens + (plan.equipment?.gens ?? 0)).toFixed(2);
		return {
			...base,
			id,
			label,
			generations,
			paid: generations > 0,
			tier: plan.equipment?.tier ?? 0,
			run: (start) => run(scoped(start))
		};
	};
	return {
		characterId,
		name: spec.id,
		...(review && { review }),
		choices: [
			...(review?.options ?? []).map((option): Choice => ({
				...base,
				id: option.id,
				label: option.label,
				detail: option.detail,
				generations: option.gens,
				paid: option.paid,
				primary: option.primary,
				tier: 0,
				run: (start) =>
					continueStoppedMove(
						characterId,
						{ ...option.spec, activityScope: scoped(start) },
						stillStopped,
						option.change,
						option.reviewed
					)
			})),
			...(recovery && !startChanged
				? [
						recoveryChoice(
							'retry-checks',
							message(recovery.checks ? 'moveSheet.retryChecks' : 'moveSheet.reuseCached'),
							recovery,
							(scope) => retryMoveMeasurements(characterId, spec, recovery, scope)
						)
					]
				: []),
			...(colorRepair && !startChanged
				? [
						recoveryChoice('match-colors', message('moveSheet.matchColors'), colorRepair, (scope) =>
							matchMoveBodyColors(characterId, spec, colorRepair, scope)
						)
					]
				: [])
		]
	};
}

async function attemptOf(receipt: StoredReceipt): Promise<Attempt> {
	if (queue.role === 'follower')
		throw new AgentError('Another PixelDoll tab runs generation jobs. Use that window.', 'busy');
	switch (receipt.kind) {
		case 'character':
			return createAttempt(receipt);
		case 'item':
			return itemAttempt(receipt);
		case 'move':
		case 'equipment':
			return moveAttempt(receipt);
		default:
			throw new AgentError(
				'This kind of work has no paid review here. Check get_activity for its next step.',
				'unsupported'
			);
	}
}

const DOWNLOAD = 'download';
const choiceView = (choice: Choice) => ({
	id: choice.id,
	label: text(choice.label),
	...(choice.detail && { detail: text(choice.detail) }),
	generations: choice.generations,
	paid: choice.paid,
	...(choice.primary && { primary: true })
});

/** Contact sheets of the frames each view returned, as Studio's review shows them. */
function viewImages(review: PaidReview) {
	const rows = review.views
		.filter((view) => view.frames.length)
		.map((view) => ({
			label: text(view.label),
			cells: view.frames.slice(0, 8).map(({ img }): SheetCell => ({ image: img, covered: true }))
		}));
	if (!rows.length) return [];
	const frames = review.views.flatMap((view) => view.frames.map(({ img }) => img));
	const columns = Math.max(...rows.map((row) => row.cells.length));
	return planEvidence(
		[
			{
				label: 'Paid results',
				kind: 'frames',
				axes: { rows: 'view', columns: 'frame' },
				columns: Array.from({ length: columns }, (_, index) => String(index)),
				rows
			}
		],
		{ w: Math.max(...frames.map(({ w }) => w)), h: Math.max(...frames.map(({ h }) => h)) },
		3
	);
}

export async function reviewPaidAttempt(receipt: StoredReceipt, signal: AbortSignal) {
	await ready(signal);
	const attempt = await attemptOf(receipt);
	checkAbort(signal);
	const { review } = attempt;
	const sheets = review ? viewImages(review) : [];
	return {
		data: {
			activityId: receipt.activityId,
			characterId: attempt.characterId,
			kind: receipt.kind,
			spent: review?.spent ?? receipt.reportedGenerations ?? null,
			...(review?.spentUnknown && { spentUnknown: true }),
			views: (review?.views ?? []).map((view) => ({
				label: text(view.label),
				state: view.state,
				frames: view.frames.length,
				notes: view.notes.map(text)
			})),
			options: [
				...attempt.choices.map(choiceView),
				...(review?.recordIds.length
					? [
							{
								id: DOWNLOAD,
								label: text(message('paidReview.download')),
								generations: 0,
								paid: false
							}
						]
					: [])
			],
			...(sheets.length && { evidence: sheets.map(({ meta }) => meta) })
		} as Json,
		images: sheets.map(({ meta, spec }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page: spec
		}))
	};
}

async function findChoice(receipt: StoredReceipt, optionId: unknown) {
	const attempt = await attemptOf(receipt);
	const choice = attempt.choices.find(({ id }) => id === optionId);
	if (!choice)
		throw new AgentError(
			`No option "${String(optionId)}" now. Options: ${[...attempt.choices.map(({ id }) => id), ...(attempt.review?.recordIds.length ? [DOWNLOAD] : [])].join(', ') || 'none'}. Read them again with review_paid_attempt.`,
			'not_found',
			[
				{
					tool: 'review_paid_attempt',
					why: 'See the current options.',
					args: { activityId: receipt.activityId }
				}
			]
		);
	return { attempt, choice };
}

/** The plan a paid choice starts under the shared paid contract. The quote binds the option to what the review was read
 *  from (its records and views), not to fresh seeds a re-roll draws again at start. */
export async function paidChoicePlan(receipt: StoredReceipt, args: Args): Promise<Planned> {
	await ready(AbortSignal.timeout(30_000));
	const { attempt, choice } = await findChoice(receipt, args.optionId);
	if (!choice.paid)
		throw new AgentError('This option is free: omit dryRun and requestId to run it.');
	const review = attempt.review;
	// A Move or equipment continuation saves into the receipt's own target and items, which its outcome is read from.
	const continued = receipt.kind === 'move' || receipt.kind === 'equipment';
	const targetId = choice.targetId ?? (continued ? receipt.targetId : undefined);
	return {
		plan: {
			kind: receipt.kind,
			characterId: choice.characterId,
			name: choice.name,
			purpose: message('desktop.generationPurpose.paidOption', {
				name: choice.name,
				option: text(choice.label)
			}),
			...(targetId && { targetId }),
			...(receipt.moveId && { moveId: receipt.moveId }),
			maximum: choice.generations,
			checks: 0,
			tier: choice.tier,
			price: {
				optionId: choice.id,
				fromActivityId: receipt.activityId,
				generations: choice.generations,
				...(receipt.price.directions !== undefined && { directions: receipt.price.directions }),
				...(continued && receipt.price.items !== undefined && { items: receipt.price.items })
			},
			binding: {
				activityId: receipt.activityId,
				optionId: choice.id,
				records: [...(review?.recordIds ?? [])].sort(),
				views: review?.views.map(({ state, frames }) => [state, frames.length]) ?? []
			},
			start: (start) => choice.run(start)
		}
	};
}

/** How long a free choice may answer with its own result before it continues in the background. */
const FREE_GRACE_MS = 2_000;
/** Whether work finished within the grace period. A failure within it is the call's refusal; a later one is reported by
 *  the receipt, since Studio finishes the work in the background. */
export async function settlesSoon(work: Promise<unknown>) {
	work.catch(() => console.warn('PixelDoll could not finish a free recovery choice.'));
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work.then(() => true),
			new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), FREE_GRACE_MS)))
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** A free way on runs now under the attempt's own receipt, which reports its outcome. */
export async function runFreeChoice(receipt: StoredReceipt, args: Args, signal: AbortSignal) {
	await ready(signal);
	const { attempt, choice } = await findChoice(receipt, args.optionId);
	if (choice.paid)
		throw new AgentError(
			`This option costs up to ${choice.generations} generations: start with a fresh UUID v4 requestId or preview with dryRun.`,
			'invalid',
			[
				{
					tool: 'choose_paid_option',
					why: 'Only if the user wants to buy this option. Add a fresh UUID v4 requestId.',
					args: {
						activityId: receipt.activityId,
						optionId: choice.id,
						maxGenerations: choice.generations
					}
				}
			]
		);
	checkAbort(signal);
	const finished = await settlesSoon(choice.run());
	return {
		data: {
			activityId: receipt.activityId,
			characterId: attempt.characterId,
			optionId: choice.id,
			started: true,
			generations: 0,
			...(finished && { finished: true }),
			nextAction:
				'This reuses what was already paid for and sends no request. Follow get_activity with this activityId until its outcome settles.'
		}
	};
}

/** The paid results as PixelLab returned them, in a ZIP the user saves. */
export async function downloadPaidChoice(
	receipt: StoredReceipt,
	args: Args,
	signal: AbortSignal,
	clientName?: string
) {
	await ready(signal);
	const { review, name } = await attemptOf(receipt);
	if (!review?.recordIds.length)
		throw new AgentError('This attempt has no paid results to save.', 'not_found');
	const label = `${name} ${receipt.kind}`;
	const { paidResultsArchive, downloadPaidResults } = await import('../../download.svelte.ts');
	if (args.delivery !== 'picker') {
		await downloadPaidResults(review.recordIds, label);
		return { data: { activityId: receipt.activityId, ...deliveryOf('started') } };
	}
	const { saveArtifact, savePicker } = await import('../../../desktop/artifactSave.ts');
	const picker = savePicker();
	const { bytes, filename } = await paidResultsArchive(review.recordIds, label);
	checkAbort(signal);
	const saved = await saveArtifact(picker, { bytes, filename, kind: 'zip' }, signal, clientName);
	return { data: { activityId: receipt.activityId, ...saved, ...deliveryOf('verified') } };
}

/** Discard Studio's failed creation behind this receipt: its draft goes, and the paid receipt stays in get_activity. */
export async function discardFailedCreate(
	receipt: StoredReceipt,
	signal: AbortSignal
): Promise<ToolResult> {
	await ready(signal);
	if (receipt.kind !== 'character')
		throw new AgentError('This activityId is not a character creation.', 'not_found');
	const run = creates.find(({ spec }) => spec.activityScope === receipt.activityId);
	if (!run) return { data: { activityId: receipt.activityId, discarded: true, repeated: true } };
	if (run.running || !run.error)
		throw new AgentError(
			'Only a failed creation can be discarded. Follow get_activity until it settles.',
			'not_ready'
		);
	checkAbort(signal);
	if (!(await discardCreate(run.id)))
		throw new AgentError(
			`The creation was not discarded. ${jobError(run.error) ?? ''} Check get_activity.`.trim(),
			'busy'
		);
	return { data: { activityId: receipt.activityId, discarded: true } };
}
