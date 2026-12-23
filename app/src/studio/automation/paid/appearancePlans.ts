// Edited copies of the base body or an item (Studio's "Make copy with new look"): one quote for every request it needs,
// reviewed before it is saved as a new character or item. Studio's own appearance-edit code quotes, sends, reads, saves and discards.
import { t } from 'whisper-i18n/svelte';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import type { ImageReference } from '../../../lib/image/reference.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import { live, type JobRec } from '../../../lib/pixellab/queue.ts';
import { requestTier } from '../../../lib/pixellab/plans.ts';
import * as db from '../../../lib/store/db.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import {
	discardAppearance,
	generateAppearance,
	loadAppearance,
	quoteAppearance,
	readAppearance,
	saveAppearance,
	type AppearanceAttempt
} from '../../appearanceEdit.ts';
import {
	appearanceCaption,
	appearanceCopyViews,
	appearancePrompt,
	appearancePromptLimit,
	type AppearanceChoice,
	type AppearanceSource,
	type AppearanceTarget
} from '../../appearanceSource.ts';
import { appearanceReceipts } from '../../appearanceStatus.ts';
import { stateModels } from '../../creationSettings.ts';
import { refreshProjects, syncStoredProject } from '../../state.svelte.ts';
import type { StateGenerationModel } from '../../stateGenerationPlan.ts';
import { ready } from '../activity.ts';
import { AgentError, checkAbort, type Json, type ToolHandler } from '../contract.ts';
import { planEvidence, type SheetCell } from '../evidence.ts';
import type { Outcome } from './ledger.ts';
import { modelChoice, modelSelection, retryArgs } from './modelGuidance.ts';
import { characterTarget, referenceFromZip, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;
const CHOICES: readonly AppearanceChoice[] = ['underwear', 'bare', 'custom'];
/** Studio's appearance reference picker fits images within this size. */
const REFERENCE_FIT = { width: 512, height: 512 };

const target = (args: Args): AppearanceTarget => ({
	projectId: text(args.characterId),
	...(text(args.itemId) && { itemId: text(args.itemId) }),
	...(text(args.sourceClipId) && { clip: text(args.sourceClipId) })
});

/** Studio's refusals as agent errors: none of them depends on the model. */
function agentError(error: unknown): never {
	if (!(error instanceof LocalizedError)) throw error;
	const key = error.translation.key;
	throw new AgentError(
		error.message,
		key === 'appearance.unavailable'
			? 'unsupported'
			: key === 'stateGeneration.connect'
				? 'needs_user'
				: 'busy'
	);
}

async function load(args: Args) {
	try {
		return await loadAppearance(target(args));
	} catch (error) {
		agentError(error);
	}
}

type Priced =
	| { model: StateGenerationModel; plan: NonNullable<Awaited<ReturnType<typeof quoteAppearance>>> }
	| { model: StateGenerationModel; reason: string };

async function price(
	source: AppearanceSource,
	model: StateGenerationModel,
	reference?: ImageReference
): Promise<Priced> {
	const name = modelChoice('look', model).model;
	if (reference && model !== 'pro')
		return { model, reason: `${name} takes no reference image here; Pro does.` };
	try {
		const plan = await quoteAppearance(source, model, reference);
		if (!plan) return { model, reason: `${name} cannot edit these views at their current size.` };
		// One approval reserves every request. An edit that stops early can still be kept, with the original art in the
		// directions it did not draw (accept_appearance_edit acceptPartial), as in Studio.
		return { model, plan };
	} catch (error) {
		if (!(error instanceof LocalizedError)) throw error;
		return { model, reason: `${name}: ${error.message}` };
	}
}

/** edit_appearance: price or start one edited copy of the body (itemId omitted) or a saved item. */
export async function appearancePlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const { id: characterId, rec } = await characterTarget(args);
	const { source, attempt } = await load(args);
	if (attempt)
		throw new AgentError(
			'An edited copy already waits for review here. Use review_appearance_edit, then accept_appearance_edit or delete_result.',
			'busy'
		);
	if (!source)
		throw new AgentError(
			'This has no artwork Studio can edit: choose the body or a saved, accepted item drawn for this body.',
			'unsupported'
		);
	const sourceClipId = text(args.sourceClipId);
	if (sourceClipId && source.clip !== sourceClipId)
		throw rec.manifest.rig.animations.some(({ id }) => id === sourceClipId)
			? new AgentError(
					`${sourceClipId} has no ${source.item ? 'frames of this item' : 'body view in every drawn direction'} to edit. Choose another Move or State, or omit sourceClipId.`,
					'invalid'
				)
			: new AgentError(`No Move or State "${sourceClipId}" on this character.`, 'not_found');
	const item = !!source.item;
	const choice = CHOICES.find(
		(option) => option === (args.choice ?? (item ? 'custom' : 'underwear'))
	);
	if (!choice) throw new AgentError(`Choose an edit: ${CHOICES.join(', ')}.`);
	const custom = text(args.prompt);
	if (choice === 'custom' ? !custom : custom || args.referenceZip !== undefined)
		throw new AgentError(
			choice === 'custom'
				? 'Describe the change in prompt.'
				: 'prompt and referenceZip are only for choice custom.'
		);
	const model = args.model === undefined ? 'pro' : args.model;
	const chosen = stateModels.find((option) => option === model);
	if (!chosen) throw new AgentError(`Choose a model: ${stateModels.join(', ')}.`);
	const limit = appearancePromptLimit(chosen, item);
	if (custom.length > limit)
		throw new AgentError(
			`${modelChoice('look', chosen).model} takes up to ${limit} characters of prompt.`
		);
	const reference =
		args.referenceZip === undefined
			? undefined
			: await referenceFromZip(args.referenceZip, REFERENCE_FIT, undefined, signal);
	const instructions = appearancePrompt(choice, custom, item);
	const dryRun = args.dryRun === true;
	const priced: Priced[] = [];
	for (const option of stateModels)
		if (option === chosen || dryRun) priced.push(await price(source, option, reference));
	checkAbort(signal);
	const picked = priced.find((entry) => entry.model === chosen)!;
	const modelOptions = dryRun
		? priced.map((entry) => ({
				...modelChoice('look', entry.model),
				default: entry.model === 'pro',
				eligible: 'plan' in entry,
				...('plan' in entry
					? {
							generations: entry.plan.cost.maxGenerations,
							minGenerations: entry.plan.cost.minGenerations,
							retry: retryArgs(args, { model: entry.model })
						}
					: { ineligibleReason: entry.reason })
			}))
		: undefined;
	const fit = {
		job: `an edited copy of ${item ? 'the item' : 'the body'}`,
		clipId: source.clip,
		directions: source.views.map(({ direction }) => direction),
		cell: { width: source.size.width, height: source.size.height }
	};
	const defaultSource = args.model === undefined ? 'appearance' : 'explicit';
	if (!('plan' in picked)) {
		const correction = {
			text: 'Retry as a dry run with Pro.',
			model: 'pro',
			retry: retryArgs(args, { model: 'pro' })
		};
		return {
			blocked: { model: chosen, eligible: false, reason: picked.reason, correction },
			modelOptions,
			modelSelection: modelSelection({
				eligible: false,
				steps: [],
				defaultSource,
				fit,
				reason: picked.reason,
				correction
			})
		};
	}
	const { plan } = picked;
	const itemId = source.item?.id;
	return {
		modelOptions,
		modelSelection: modelSelection({
			eligible: true,
			steps: [
				{
					model: modelChoice('look', chosen).model,
					role:
						plan.batches.length > 1
							? `Edits every drawn facing of the source frame in ${plan.batches.length} requests; the budget reserves them all and keeps only what is charged.`
							: 'Edits every drawn facing of the source frame in one request.'
				}
			],
			defaultSource,
			fit
		}),
		plan: {
			kind: 'appearance',
			characterId,
			name: source.name,
			purpose: message('desktop.generationPurpose.appearance', {
				character: rec.manifest.name,
				name: source.name
			}),
			maximum: plan.cost.maxGenerations,
			checks: 0,
			tier: requestTier({ method: 'POST', endpoint: plan.endpoint, params: null }),
			price: {
				...(itemId && { itemId }),
				choice,
				model: chosen,
				endpoint: plan.endpoint,
				directions: plan.batches.flatMap(({ facingIds }) => [...facingIds]),
				requests: plan.batches.length,
				minGenerations: plan.cost.minGenerations,
				generations: plan.cost.maxGenerations,
				priceKind: plan.cost.kind,
				...(reference && { reference: true })
			},
			binding: { characterId, itemId, instructions, sourceVersion: source.version, plan },
			async start({ receipt, setTarget }) {
				// Studio checks the source and price again before it sends; the attempt carries this activity as its scope.
				await generateAppearance(
					target(args),
					source,
					plan,
					chosen,
					choice,
					instructions,
					appearanceCaption(choice, custom),
					async (attempt) => {
						void syncStoredProject(characterId);
						await setTarget(attempt.id);
					},
					reference,
					receipt.activityId
				);
			}
		}
	};
}

/** A paid edit's outcome from Studio's saved attempt and its copy. Undefined leaves it to the shared rules (lost, running,
 *  stopped before an attempt was saved). */
export async function appearanceOutcome(
	record: StoredProject | null | undefined,
	activityId: string,
	attemptId: string | undefined,
	jobs: readonly JobRec[],
	running: boolean
): Promise<Outcome | undefined> {
	const attempt = Object.values(record?.appearanceEdits ?? {}).find(
		({ scope }) => scope === activityId
	);
	if (attempt) {
		if (running || jobs.some(live)) return 'running';
		return appearanceReceipts(attempt, jobs).some(
			({ record }) => record.state === 'done' && record.jobs.some(({ results }) => results.length)
		)
			? 'review'
			: 'failed';
	}
	if (!attemptId || !record || running) return undefined;
	if (record.manifest.items.some(({ id }) => id === attemptId)) return 'saved';
	const copy = await db.get<StoredProject>('projects', `rig-${attemptId}`);
	return copy?.creationSpec === `appearance:${attemptId}` ? 'saved' : 'discarded';
}

/** This connection's paid attempt for the body or item. */
async function ownAttempt(args: Args, session?: string) {
	const { source, attempt } = await load(args);
	if (!attempt)
		throw new AgentError(
			'No edited copy waits for review here. Check get_activity: a saved copy is a new character or item.',
			'not_found'
		);
	if (!attempt.scope)
		throw new AgentError(
			'This edit was started in Studio. Ask the user to review it in Studio.',
			'unsupported'
		);
	const { requireDraftOwner } = await import('./index.ts');
	await requireDraftOwner(attempt.scope, session);
	return { source, attempt };
}

async function reviewOf(attempt: AppearanceAttempt, source: AppearanceSource | null) {
	const review = await readAppearance(attempt, source);
	if (review.running)
		throw new AgentError(
			'The edit is still being made. Follow get_activity until its outcome is review.',
			'not_ready'
		);
	return review;
}

/** Binds a keep to the exact views reviewed. */
const candidateIdOf = (attempt: AppearanceAttempt, views: { direction: string; hash: string }[]) =>
	sha256(
		stableStringify({
			id: attempt.id,
			views: views.map(({ direction, hash }) => [direction, hash])
		})
	);

const review_appearance_edit: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	const { source, attempt } = await ownAttempt(args, session);
	const review = await reviewOf(attempt, source);
	checkAbort(signal);
	const current = source?.version === attempt.sourceVersion ? source : null;
	const edited = new Set(review.views.map(({ direction }) => direction));
	const copy = current ? appearanceCopyViews(current, review.views) : review.views;
	const data: Record<string, Json> = {
		characterId: attempt.target.projectId,
		...(attempt.target.itemId && { itemId: attempt.target.itemId }),
		choice: attempt.choice,
		model: attempt.model,
		description: attempt.description,
		savesAs: attempt.target.itemId ? 'new item' : 'new character',
		editedDirections: [...edited],
		// An edit that stopped early or lost a view: keeping it needs acceptPartial.
		complete: review.complete,
		// Facings without a usable edit keep the original artwork in the copy.
		keptOriginalDirections: (current?.views ?? []).flatMap(({ direction }) =>
			edited.has(direction) ? [] : [direction]
		),
		sourceChanged: !current,
		canKeep: !!current && review.views.length > 0
	};
	if (!review.views.length)
		return {
			data: {
				...data,
				nextAction:
					'No usable view came back. Tell the user, then delete_result result appearance_edit.'
			}
		};
	data.candidateId = await candidateIdOf(attempt, review.views);
	const originals = new Map(current?.views.map(({ direction, image }) => [direction, image]));
	const rows = copy.map(({ direction, image }) => {
		const original = originals.get(direction) ?? null;
		const cells: SheetCell[] = [
			{ image: original, covered: !!original },
			{ image, covered: true }
		];
		return { label: direction, cells };
	});
	const requested = Number(args.scale ?? 4);
	const scale = Number.isInteger(requested) ? Math.min(16, Math.max(1, requested)) : 4;
	const [first] = copy;
	const sheets = planEvidence(
		[
			{
				label: 'Appearance review',
				kind: 'source',
				axes: { rows: 'direction', columns: 'image' },
				columns: ['original', 'edited'],
				rows
			}
		],
		{ w: first.image.w, h: first.image.h },
		scale
	);
	return {
		data: { ...data, evidence: sheets.map(({ meta }) => meta) },
		images: sheets.map(({ meta, spec }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page: spec
		}))
	};
};

const accept_or_delete_appearance_edit: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	const { source, attempt } = await ownAttempt(args, session);
	const { projectId: characterId, itemId } = attempt.target;
	if (args.decision === 'delete') {
		checkAbort(signal);
		await discardAppearance(attempt).catch(agentError);
		await syncStoredProject(characterId);
		return { data: { characterId, ...(itemId && { itemId }), outcome: 'discarded' } };
	}
	const review = await reviewOf(attempt, source);
	if (!review.views.length || (await candidateIdOf(attempt, review.views)) !== args.candidateId)
		throw new AgentError(
			'This edit changed or has no views to keep. Look at it again with review_appearance_edit first.',
			'busy'
		);
	if (!review.complete && args.acceptPartial !== true)
		throw new AgentError(
			'This edit is incomplete: the directions it did not draw keep the original art (review_appearance_edit keptOriginalDirections). Tell the user, then keep it with acceptPartial true, or delete it.',
			'invalid'
		);
	checkAbort(signal);
	const saved = await saveAppearance(attempt, review, t('appearance.editedSuffix')).catch(
		agentError
	);
	await syncStoredProject(characterId);
	await refreshProjects();
	return {
		data: {
			outcome: 'saved',
			...(itemId
				? { characterId, itemId: attempt.id, replaces: itemId }
				: { characterId: saved, sourceCharacterId: characterId })
		}
	};
};

export const appearanceTools: Record<string, ToolHandler> = {
	review_appearance_edit,
	accept_or_delete_appearance_edit
};
