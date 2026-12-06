import { requireSlot } from '../../../lib/items/slots.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { live, queue } from '../../../lib/pixellab/queue.ts';
import { message } from '../../../lib/message.ts';
import { nameFrom } from '../../model.ts';
import { slotLabelMessage } from '../../slots.ts';
import { doc, openingProjectId } from '../../state.svelte.ts';
import {
	finishItemVariation,
	itemVariationBatches,
	itemVariationFinishQuote,
	itemVariationQuote,
	startItemVariations
} from '../../itemVariations.svelte.ts';
import { standingItemModels } from '../../../lib/items/items.ts';
import { AgentError } from '../contract.ts';
import { modelChoice } from './modelGuidance.ts';
import { changed, characterTarget, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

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
export async function variationPlan(args: Args): Promise<Planned> {
	const { id: characterId, rec } = await characterTarget(args);
	// Studio's quote and admission read the open character, so any other target must be opened by the user.
	if (doc.id !== characterId || openingProjectId()) throw changed();
	if (args.reference !== undefined)
		throw new AgentError('Reference images are not available to AI apps.', 'unsupported');
	const slot = text(args.slot);
	const prompt = text(args.prompt);
	if (!prompt) throw new AgentError('Describe the item first.');
	if (!slot || requireSlot(rec.manifest, slot).class === 'base')
		throw new AgentError('Choose a wardrobe category for the item.');
	const count = args.count === undefined ? 1 : args.count;
	if (typeof count !== 'number' || !Number.isInteger(count))
		throw new AgentError('Choose a whole number of variations.');
	const model = args.model === undefined ? 'automatic' : args.model;
	const chosen = standingItemModels.find((option) => option === model);
	if (!chosen) throw new AgentError('Choose a supported Try On model.');
	const quote = itemVariationQuote(slot, count, false, chosen);
	if (!quote) {
		const available =
			args.dryRun === true
				? standingItemModels.flatMap((option) => {
						const counts = itemVariationQuote(slot, 1, false, option)?.counts;
						return counts?.length ? [`${option}: ${counts.join(', ')}`] : [];
					})
				: [];
		throw new AgentError(
			'This category cannot be previewed with that count or model.' +
				(available.length ? ` Available models and look counts: ${available.join(' / ')}.` : ''),
			'unsupported'
		);
	}
	const name = text(args.name) || nameFrom(prompt);
	const batchId = crypto.randomUUID();
	const price = {
		slot,
		count,
		model: quote.model,
		endpoint: quote.endpoint,
		frame: quote.key,
		generations: quote.gens,
		minimumTier: quote.tier
	};
	return {
		...(args.dryRun === true && {
			modelOptions: standingItemModels.map((option) => {
				const trial = option === chosen ? quote : itemVariationQuote(slot, count, false, option);
				const supported = trial ?? itemVariationQuote(slot, 1, false, option);
				return {
					...modelChoice('itemStanding', option),
					default: option === 'automatic',
					counts: [...(supported?.counts ?? [])],
					fitsRequestedCount: !!trial,
					...(trial && { generations: trial.gens, minimumTier: trial.tier })
				};
			})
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
			targetId: batchId,
			maximum: quote.gens,
			tier: quote.tier,
			price,
			async start({ receipt }) {
				// The receipt already identifies the batch if the renderer exits during admission.
				const started = await startItemVariations(
					{ name, slot, prompt, count, model: quote.model },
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
	const { id: characterId, rec } = await characterTarget(args);
	if (doc.id !== characterId || openingProjectId()) throw changed();
	const batchId = text(args.batchId);
	const candidateId = text(args.candidateId);
	if (!batchId || !candidateId) throw new AgentError('Choose the try-on look to finish.');
	const batch = itemVariationBatches().find((entry) => entry.id === batchId);
	const candidate = batch?.candidates.find((entry) => entry.id === candidateId);
	if (!batch || !candidate)
		throw new AgentError(
			'That try-on look is not available. Call list_try_on_candidates.',
			'not_found'
		);
	if (candidate.phase !== 'preview')
		throw new AgentError(
			'Only a previewed look can be finished with a paid request.',
			'unsupported'
		);
	const offer = await itemVariationFinishQuote(batchId, candidateId);
	if (!offer)
		throw new AgentError('The finish cost is not available yet. Check get_activity.', 'busy');
	if (offer.gens <= 0)
		throw new AgentError('This look is free to keep. Use accept_try_on_candidate.', 'unsupported');
	const dryRun = args.dryRun === true;
	const quote = await sha256(stableStringify({ characterId, batchId, candidateId, offer }));
	if (!dryRun && args.expectedQuote !== quote) throw changed();
	return {
		plan: {
			kind: 'variationFinish',
			characterId,
			name: offer.name,
			purpose: message('desktop.generationPurpose.finishVariation', {
				character: rec.manifest.name,
				candidate: candidate.name,
				slot: slotLabelMessage(rec.manifest, batch.slot)
			}),
			targetId: candidateId,
			maximum: offer.gens,
			tier: offer.tier,
			price: {
				batchId,
				candidateId,
				quote,
				generations: offer.gens,
				frames: offer.frames,
				minimumTier: offer.tier
			},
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
