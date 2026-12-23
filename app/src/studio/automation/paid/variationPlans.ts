import { getKeyRevision } from '../../../lib/app.svelte.ts';
import { live, queue } from '../../../lib/pixellab/queue.ts';
import { message } from '../../../lib/message.ts';
import { recolor } from '../../../lib/dress/dress.ts';
import { itemNameFrom } from '../../model.ts';
import { categories, slotLabelMessage } from '../../slots.ts';
import { doc, openingProjectId } from '../../state.svelte.ts';
import {
	FINISH_SENT_BEFORE_BACKUP,
	finishItemVariation,
	itemVariationBatches,
	itemVariationChoices,
	itemVariationFinishQuote,
	pickItemVariation,
	previewScope,
	startItemVariations
} from '../../itemVariations.svelte.ts';
import { standingItemModels, type StandingItemModel } from '../../../lib/items/items.ts';
import { readReference } from '../../../lib/image/reference.ts';
import { AgentError, checkAbort, requireSlotIn, tryOnLook } from '../contract.ts';
import {
	modelChoice,
	modelSelection,
	retryArgs,
	tryOnModelChoice,
	variationSteps
} from './modelGuidance.ts';
import { changed, characterTarget, equipmentReference, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

function checkTarget(characterId: string, revision: number) {
	if (doc.id !== characterId || openingProjectId() || getKeyRevision() !== revision)
		throw changed();
}

/** Resolves once no request billed to this paid scope is live, so its approval outlives the send. Call it after the send
 *  was awaited: a scope that has no request by then never gets one, and waiting for it would hold the approval forever. */
function settled(scope: string) {
	return new Promise<void>((resolve) => {
		let stop = () => {};
		const check = () => {
			if (queue.snapshot().jobs.some((job) => job.activityScope === scope && live(job))) return;
			stop();
			resolve();
		};
		stop = queue.subscribe(check);
		check();
	});
}

/** Stage one of Try On: one priced preview request. Finishing a candidate is a separate, separately approved stage. */
export async function variationPlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const revision = getKeyRevision();
	const { id: characterId, rec, project } = await characterTarget(args);
	// Studio's quote and admission read the open character, so any other target must be opened by the user.
	checkTarget(characterId, revision);
	const slot = text(args.slot);
	const prompt = text(args.prompt);
	if (!prompt) throw new AgentError('Describe the item first.');
	requireSlotIn(
		slot,
		categories(rec.manifest).map(({ key }) => key)
	);
	// Studio's Try On form sizes a picked reference to the look's canvas.
	let reference: { base64: string; width: number; height: number } | undefined;
	let referenceSource: string | undefined;
	if (args.referenceZip !== undefined || args.referenceItem !== undefined) {
		const [sized] = itemVariationChoices(slot, true);
		if (!sized)
			throw new AgentError('This category cannot be previewed with a reference.', 'unsupported');
		const max = { width: sized.size.w, height: sized.size.h };
		const supplied = await equipmentReference(args, recolor(project, doc.variants), max, signal);
		const { base64, width, height } = await readReference(supplied!.file, max, false);
		referenceSource = supplied!.source;
		checkAbort(signal);
		checkTarget(characterId, revision);
		reference = { base64, width, height };
	}
	const hasReference = !!reference;
	const model = args.model === undefined ? 'automatic' : args.model;
	const chosen = standingItemModels.find((option) => option === model);
	if (!chosen) throw new AgentError('Choose a supported Try On model.');
	const choices = itemVariationChoices(slot, hasReference, chosen);
	// Without a count, the same default as Studio's slider.
	const count = args.count === undefined ? (pickItemVariation(choices)?.count ?? 1) : args.count;
	if (typeof count !== 'number' || !Number.isInteger(count))
		throw new AgentError('Choose a whole number of variations.');
	const quote = choices.find((choice) => choice.count === count);
	const dryRun = args.dryRun === true;
	const evaluated =
		dryRun || !quote
			? standingItemModels.map((option) => {
					const offered =
						option === chosen ? choices : itemVariationChoices(slot, hasReference, option);
					return {
						option,
						trial: offered.find((choice) => choice.count === count),
						counts: offered.map((choice) => choice.count)
					};
				})
			: [];
	const unsupported = (option: StandingItemModel, counts: number[]) => {
		const name = modelChoice('itemStanding', option).model;
		return counts.length
			? `${name} cannot draw ${count} ${count === 1 ? 'look' : 'looks'} here. It supports ${counts.join(', ')}.`
			: `${name} cannot preview this item on this character.`;
	};
	const fit = {
		job: `${count} Try On ${count === 1 ? 'look' : 'looks'} in the ${slot} category`,
		slot,
		count
	};
	const defaultSource = args.model === undefined ? 'automatic' : 'explicit';
	const modelOptions = dryRun
		? evaluated.map(({ option, trial, counts }) => ({
				...tryOnModelChoice(option),
				default: option === 'automatic',
				counts,
				eligible: !!trial,
				...(trial
					? {
							generations: trial.gens,
							minimumTier: trial.tier,
							retry: retryArgs(args, { model: option, count })
						}
					: { ineligibleReason: unsupported(option, counts) })
			}))
		: undefined;
	if (!quote) {
		const nearestCount = (counts: number[]) =>
			counts.reduce((best, next) =>
				Math.abs(next - count) < Math.abs(best - count) ? next : best
			);
		// Nearest first: another model that draws this count, then the closest count each model can draw.
		const nearest =
			evaluated.find(({ trial }) => trial) ??
			[
				...evaluated.filter(({ option }) => option === chosen),
				...evaluated.filter(({ option }) => option !== chosen)
			]
				.filter(({ counts }) => counts.length)
				.map(({ option, counts }) => ({ option, count: nearestCount(counts) }))[0];
		if (!nearest)
			throw new AgentError(
				'This category cannot be previewed with that count or model.',
				'unsupported'
			);
		const correctedCount = 'count' in nearest ? nearest.count : count;
		const reason = unsupported(
			chosen,
			evaluated.find(({ option }) => option === chosen)?.counts ?? []
		);
		const correction = {
			text: `${count === 1 ? 'For one item, use create_item. For several looks, retry' : 'Retry'} as a dry run with ${modelChoice('itemStanding', nearest.option).model} for ${correctedCount} ${correctedCount === 1 ? 'look' : 'looks'}.`,
			model: nearest.option,
			count: correctedCount,
			retry: retryArgs(args, { model: nearest.option, count: correctedCount })
		};
		return {
			blocked: { slot, count, model: chosen, eligible: false, reason, correction },
			modelOptions,
			modelSelection: modelSelection({
				eligible: false,
				steps: [],
				defaultSource,
				fit,
				reason,
				correction
			})
		};
	}
	const name = text(args.name) || itemNameFrom(prompt);
	const batchId = crypto.randomUUID();
	const price = {
		slot,
		count,
		model: quote.model,
		endpoint: quote.endpoint,
		frame: quote.key,
		generations: quote.gens,
		minimumTier: quote.tier,
		...(reference && {
			reference: { source: referenceSource!, width: reference.width, height: reference.height }
		})
	};
	return {
		modelOptions,
		modelSelection: modelSelection({
			eligible: true,
			steps: variationSteps(quote.endpoint),
			defaultSource,
			fit
		}),
		plan: {
			kind: 'variation',
			characterId,
			name,
			purpose: message('desktop.generationPurpose.variation', {
				character: rec.manifest.name,
				item: name,
				slot: slotLabelMessage(rec.manifest, slot)
			}),
			approvalDetails: previewScope(quote),
			targetId: batchId,
			maximum: quote.gens,
			checks: 0,
			tier: quote.tier,
			price,
			binding: { characterId, name, slot, prompt, count, quote, reference },
			async start({ receipt }) {
				// The receipt already identifies the batch if the renderer exits during admission.
				const started = await startItemVariations(
					{ name, slot, prompt, count, model: quote.model, reference },
					quote,
					undefined,
					undefined,
					{ activityScope: receipt.activityId, characterId, batchId }
				);
				if (!started) throw changed();
				await settled(receipt.activityId);
			}
		}
	};
}

/** Stage two of Try On: finish one previewed look. The approved quote is the exact one the Studio prices now. */
export async function finishPlan(args: Args): Promise<Planned> {
	const revision = getKeyRevision();
	const { id: characterId, rec } = await characterTarget(args);
	checkTarget(characterId, revision);
	const batchId = text(args.batchId);
	const candidateId = text(args.candidateId);
	if (!batchId || !candidateId) throw new AgentError('Choose the try-on look to finish.');
	const { batch, candidate } = tryOnLook(itemVariationBatches(), batchId, candidateId);
	if (candidate.phase !== 'preview')
		throw new AgentError(
			'Only a previewed look can be finished with a paid request.',
			'unsupported'
		);
	const offer = await itemVariationFinishQuote(batchId, candidateId);
	checkTarget(characterId, revision);
	if (!offer)
		throw new AgentError('The finish cost is not available yet. Check get_activity.', 'busy');
	if (offer.gens <= 0)
		throw new AgentError('This look is free to keep. Use accept_try_on_look.', 'unsupported');
	return {
		// A finish that may already be charged elsewhere starts only from its reviewed quote with the warning accepted.
		unacceptedWarnings: !!offer.sentBeforeBackup && args.acceptWarnings !== true,
		plan: {
			kind: 'variationFinish',
			characterId,
			name: offer.name,
			purpose: message('desktop.generationPurpose.finishVariation', {
				character: rec.manifest.name,
				candidate: candidate.name,
				slot: slotLabelMessage(rec.manifest, batch.slot)
			}),
			...(offer.sentBeforeBackup && {
				approvalDetails: [message('itemDrafts.finishSentBeforeBackup')]
			}),
			targetId: candidateId,
			maximum: offer.gens,
			checks: 0,
			tier: offer.tier,
			price: {
				batchId,
				candidateId,
				generations: offer.gens,
				frames: offer.frames,
				minimumTier: offer.tier,
				...(offer.sentBeforeBackup && { warnings: [FINISH_SENT_BEFORE_BACKUP] })
			},
			binding: { characterId, batchId, candidateId, offer },
			async start({ receipt }) {
				const finished = await finishItemVariation(batchId, candidateId, offer, undefined, {
					activityScope: receipt.activityId,
					characterId
				});
				if (!finished) throw changed();
				await settled(receipt.activityId);
			}
		}
	};
}
