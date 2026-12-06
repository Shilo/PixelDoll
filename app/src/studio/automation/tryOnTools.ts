// Try-on tools for the wardrobe's item-draft looks. They report what the Studio already shows as previews, the exact
// ids that finish or discard actions need, and the price each finish would start. Listing and inspecting never save, discard or
// send a request, and never trigger the Studio refresh that publishes and saves finished looks: those views are read as they
// are. Only accept_try_on_candidate changes anything: it keeps an already finished look with the Studio's own free save.
import { LocalizedError } from '../../lib/message.ts';
import {
	acceptItemVariation,
	itemVariationBatches,
	itemVariationFinishQuote,
	itemVariationReviewPoses
} from '../itemVariations.svelte.ts';
import { doc, openingProjectId, store } from '../state.svelte.ts';
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	noOpenCharacter,
	type Json,
	type ToolHandler
} from './contract.ts';
import { planEvidence } from './evidence.ts';

type Batch = ReturnType<typeof itemVariationBatches>[number];
type Candidate = Batch['candidates'][number];
/** What the priced finish of a candidate would cost now, or why it cannot start. */
type FinishReadiness =
	| { ready: true; generations: number; frames: number; minimumTier: number }
	| { ready: false; reason: string };

const CANDIDATE_LIMIT = 50;
const DEFAULT_LIMIT = 20;

/** The try-on list belongs to the character open in the Studio: what a person sees and can act on. Reading another character
 *  would describe looks that are not on screen. */
function openEditable(characterId: unknown) {
	const id = typeof characterId === 'string' ? characterId : '';
	if (!id) throw new AgentError('input.characterId must be the open character id.', 'invalid');
	if (id.startsWith('fixture:'))
		throw new AgentError('Copy the demo before reviewing try-on looks.', 'unsupported');
	if (id !== doc.id || openingProjectId())
		throw new AgentError(
			`"${id}" is not the open character ("${doc.id}"). Call open_character first, so the user sees the looks.`,
			'invalid'
		);
	if (doc.error || !store.project) throw noOpenCharacter();
	return id;
}

function textOf(args: Record<string, unknown>, key: string) {
	const value = args[key];
	if (typeof value !== 'string' || !value)
		throw new AgentError(`input.${key} must be a non-empty string.`, 'invalid');
	return value;
}

/** The candidate views the Studio already published. Refreshing them here could save a finished look, so a missing list is
 *  reported as still loading instead. */
function batchesFor(characterId: string) {
	const batches = itemVariationBatches();
	if (batches.length) return batches;
	const saved = store.exportRecord?.id === characterId ? store.exportRecord : undefined;
	if (saved && Object.keys(saved.itemVariations ?? {}).length)
		throw new AgentError(
			'The Studio is still loading this character’s try-on looks. Try again shortly.',
			'not_ready'
		);
	return batches;
}

/** A finished look is free to keep; a preview needs its finish priced by the same quote the Studio shows. */
async function finishReadiness(batch: Batch, candidate: Candidate): Promise<FinishReadiness> {
	if (candidate.phase === 'complete')
		return { ready: true, generations: 0, frames: 0, minimumTier: 0 };
	if (candidate.phase === 'finishing')
		return { ready: false, reason: 'The finish is still generating. Check get_activity.' };
	if (candidate.phase === 'stopped')
		return {
			ready: false,
			reason: batch.originalPose
				? 'This look was drawn in the original pose; review and save its direction fit in the Studio.'
				: 'This look has no complete source frame to finish.'
		};
	try {
		const offer = await itemVariationFinishQuote(batch.id, candidate.id);
		return offer
			? {
					ready: true,
					generations: offer.gens,
					frames: offer.frames,
					minimumTier: offer.tier
				}
			: { ready: false, reason: 'The finish cost is not available yet. Check get_activity.' };
	} catch (error) {
		return {
			ready: false,
			reason:
				error instanceof AgentError || error instanceof LocalizedError
					? error.message
					: 'The finish cost could not be read. Open the look in the Studio.'
		};
	}
}

const summary = (batch: Batch, candidate: Candidate, finish: FinishReadiness) => ({
	candidateId: candidate.id,
	batchId: batch.id,
	name: candidate.name,
	slot: batch.slot,
	phase: candidate.phase,
	folder: batch.status,
	originalPose: !!batch.originalPose,
	warning: candidate.warning,
	discardable: candidate.discardable,
	finish
});

const list_try_on_candidates: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batches = batchesFor(characterId);
	const all = batches.flatMap((batch) =>
		batch.candidates.map((candidate) => ({ batch, candidate }))
	);
	const rawCursor = args.cursor;
	if (rawCursor !== undefined && typeof rawCursor !== 'string')
		throw new AgentError(
			'input.cursor must be a candidate id from the previous response.',
			'invalid'
		);
	const start =
		rawCursor === undefined ? 0 : all.findIndex(({ candidate }) => candidate.id === rawCursor) + 1;
	if (rawCursor !== undefined && start === 0)
		throw new AgentError('The try-on list changed. Start again without a cursor.', 'not_found');
	const requested = Number(args.limit ?? DEFAULT_LIMIT);
	const limit = Number.isInteger(requested)
		? Math.min(CANDIDATE_LIMIT, Math.max(1, requested))
		: DEFAULT_LIMIT;
	const page = all.slice(start, start + limit);
	const candidates = await Promise.all(
		page.map(async ({ batch, candidate }) =>
			summary(batch, candidate, await finishReadiness(batch, candidate))
		)
	);
	checkAbort(signal);
	return {
		data: {
			characterId,
			total: all.length,
			candidates,
			nextCursor: start + limit < all.length ? page.at(-1)!.candidate.id : null
		}
	};
};

const inspect_try_on_candidate: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batchId = textOf(args, 'batchId');
	const candidateId = textOf(args, 'candidateId');
	const batch = batchesFor(characterId).find((entry) => entry.id === batchId);
	const candidate = batch?.candidates.find((entry) => entry.id === candidateId);
	if (!batch || !candidate)
		throw new AgentError(
			`No try-on candidate "${candidateId}" in "${batchId}" on this character. Call list_try_on_candidates.`,
			'not_found'
		);
	const finish = await finishReadiness(batch, candidate);
	checkAbort(signal);
	const data: Record<string, Json> = {
		characterId,
		batchId,
		candidateId,
		name: candidate.name,
		slot: batch.slot,
		phase: candidate.phase,
		folder: batch.status,
		originalPose: !!batch.originalPose,
		pose: batch.key,
		warning: candidate.warning,
		discardable: candidate.discardable,
		poses: itemVariationReviewPoses(candidate.id),
		finish
	};
	const image = candidate.image;
	if (!image) return { data: { ...data, artwork: 'none' } };
	const requested = Number(args.scale ?? 4);
	const scale = Number.isInteger(requested) ? Math.min(16, Math.max(1, requested)) : 4;
	try {
		const [sheet] = planEvidence(
			[
				{
					label: `${candidate.name}: try-on tile`,
					kind: 'item',
					axes: { rows: '', columns: 'image' },
					columns: ['tile'],
					rows: [{ label: candidate.name, cells: [{ image, covered: true }] }]
				}
			],
			{ w: image.w, h: image.h },
			scale
		);
		return {
			data: { ...data, artwork: 'tile', evidence: [sheet.meta] },
			images: [
				{
					label: sheet.meta.label,
					width: sheet.meta.width,
					height: sheet.meta.height,
					scale: sheet.meta.scale,
					page: sheet.spec
				}
			]
		};
	} catch (error) {
		if (!(error instanceof AgentError)) throw error;
		// The tile is real, but this build cannot frame it as a sheet: still report the candidate and say why.
		return { data: { ...data, artwork: 'none', evidenceNote: error.message } };
	}
};

/** Keeps a finished look, with the Studio's own save. Nothing is sent or billed: a look that still needs a finish is refused. */
const accept_try_on_candidate: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batchId = textOf(args, 'batchId');
	const candidateId = textOf(args, 'candidateId');
	const batch = batchesFor(characterId).find((entry) => entry.id === batchId);
	const candidate = batch?.candidates.find((entry) => entry.id === candidateId);
	if (!batch || !candidate)
		throw new AgentError(
			`No try-on candidate "${candidateId}" in "${batchId}" on this character. Call list_try_on_candidates.`,
			'not_found'
		);
	if (candidate.phase !== 'complete')
		throw new AgentError(
			'Only a finished look can be kept for free. Finish it first, or check get_activity.',
			'unsupported'
		);
	checkAbort(signal);
	try {
		const saved = await acceptItemVariation(batchId, candidateId, () => {
			checkAbort(signal);
			openEditable(characterId);
		});
		if (!saved)
			throw new AgentError('PixelDoll is already saving this look. Check the wardrobe.', 'busy');
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'busy');
		throw error;
	}
	// The kept item keeps the candidate's id, which looks like a draft id: name it as the item id tools take.
	return {
		data: {
			accepted: true,
			characterId,
			batchId,
			candidateId,
			itemId: candidateId,
			note: 'itemId is the saved item id (it keeps the candidate id). Use it as itemId in set_outfit, inspect_item and pose_equipment; it is not a draft or outfit id.'
		}
	};
};

/** List and inspect wardrobe looks waiting to be tried on, and keep a finished one. */
export const tryOnTools: Record<string, ToolHandler> = {
	list_try_on_candidates,
	inspect_try_on_candidate,
	accept_try_on_candidate
};
