// Try-on tools for the wardrobe's item-draft looks. They report what the Studio already shows as previews, the exact
// ids that finish or discard actions need, and the price each finish would start. Listing and inspecting never save, discard or
// send a request, and never trigger the Studio refresh that publishes and saves finished looks: those views are read as they
// are. Only accept_try_on_look changes anything: it keeps an already finished look with the Studio's own free save.
import { LocalizedError } from '../../lib/message.ts';
import { englishMessage } from '../../lib/report/english.ts';
import {
	acceptItemVariation,
	currentDirectionFit,
	directionFits,
	FINISH_SENT_BEFORE_BACKUP,
	itemVariationBatches,
	itemVariationFinishQuote,
	itemVariationReviewPoses,
	keepItemVariations,
	saveDirectionFit
} from '../itemVariations.svelte.ts';
import { doc, openingProjectId, store } from '../state.svelte.ts';
import { ready, waitForDecision } from './activity.ts';
import {
	AgentError,
	checkAbort,
	noOpenCharacter,
	pageAfter,
	tryOnLook,
	type Json,
	type ToolHandler
} from './contract.ts';
import { planEvidence } from './evidence.ts';
import { usdFields } from './paid/modelGuidance.ts';

type Batch = ReturnType<typeof itemVariationBatches>[number];
type Candidate = Batch['candidates'][number];
/** What the priced finish of a candidate would cost now, or why it cannot start. */
type FinishReadiness =
	| ({
			ready: true;
			generations: number;
			frames: number;
			minimumTier: number;
			warning?: string;
	  } & Partial<ReturnType<typeof usdFields>>)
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
				? 'This look was drawn in the original pose: keep it free with accept_try_on_look directionFit, a facing from inspect_try_on_look directionFits.'
				: 'This look has no complete source frame to finish.'
		};
	try {
		const offer = await itemVariationFinishQuote(batch.id, candidate.id);
		return offer
			? {
					ready: true,
					generations: offer.gens,
					frames: offer.frames,
					minimumTier: offer.tier,
					...(offer.gens > 0 && usdFields(offer.gens, 'approxUsd')),
					...(offer.sentBeforeBackup && { warning: FINISH_SENT_BEFORE_BACKUP })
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

const list_try_on_looks: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batches = batchesFor(characterId);
	const all = batches.flatMap((batch) =>
		batch.candidates.map((candidate) => ({ batch, candidate }))
	);
	// Studio's open folder shows the same reason: these have no candidate to list.
	const failed = batches.flatMap(({ id, name, slot, reason }) =>
		reason ? [{ batchId: id, name, slot, reason: englishMessage(reason) ?? reason.key }] : []
	);
	const requested = Number(args.limit ?? DEFAULT_LIMIT);
	const limit = Number.isInteger(requested)
		? Math.min(CANDIDATE_LIMIT, Math.max(1, requested))
		: DEFAULT_LIMIT;
	const { page, nextCursor } = pageAfter(
		all,
		({ candidate }) => candidate.id,
		args.cursor,
		limit,
		'try-on list'
	);
	const candidates = await Promise.all(
		page.map(async ({ batch, candidate }) =>
			summary(batch, candidate, await finishReadiness(batch, candidate))
		)
	);
	checkAbort(signal);
	openEditable(characterId);
	return {
		data: {
			characterId,
			total: all.length,
			candidates,
			...(failed.length && { failed }),
			nextCursor
		}
	};
};

const inspect_try_on_look: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batchId = textOf(args, 'batchId');
	const candidateId = textOf(args, 'candidateId');
	const { batch, candidate } = tryOnLook(batchesFor(characterId), batchId, candidateId);
	const finish = await finishReadiness(batch, candidate);
	checkAbort(signal);
	openEditable(characterId);
	const poses = itemVariationReviewPoses(candidate.id);
	const directionFits = batch.originalPose
		? (await fitsFor(batch, candidate)).map(({ direction }) => direction)
		: undefined;
	checkAbort(signal);
	openEditable(characterId);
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
		poses,
		...(directionFits && { directionFits }),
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

/** The fits Studio offers for a look drawn in the original pose: one per authored facing it can be saved on. */
async function fitsFor(batch: Batch, candidate: Candidate) {
	return batch.originalPose
		? (await directionFits(batch.id, candidate.id)).filter(currentDirectionFit)
		: [];
}

/** Keeps finished looks, with the Studio's own save. Nothing is sent or billed: a look that still needs a finish is refused.
 *  A look drawn in the original pose is kept on the facing chosen with directionFit, as Studio saves it. */
const accept_try_on_look: ToolHandler = async (args, signal) => {
	await ready(signal);
	const characterId = openEditable(args.characterId);
	const batchId = textOf(args, 'batchId');
	const many = Array.isArray(args.candidateIds);
	if (many === (args.candidateId !== undefined))
		throw new AgentError('Choose candidateId or candidateIds.', 'invalid');
	const candidateIds = many ? (args.candidateIds as string[]) : [textOf(args, 'candidateId')];
	await waitForDecision(args.waitSeconds, signal, () =>
		itemVariationBatches().some(
			(batch) =>
				batch.id === batchId &&
				batch.candidates.some(
					(candidate) => candidateIds.includes(candidate.id) && candidate.phase === 'finishing'
				)
		)
	);
	openEditable(characterId);
	const batches = batchesFor(characterId);
	const looks = candidateIds.map((id) => tryOnLook(batches, batchId, id));
	const direction = args.directionFit;
	if (direction !== undefined) {
		if (many) throw new AgentError('directionFit keeps one candidateId.', 'invalid');
		const [{ batch, candidate }] = looks;
		const fits = await fitsFor(batch, candidate);
		const fit = fits.find((fit) => fit.direction === direction);
		if (!fit)
			throw new AgentError(
				fits.length
					? `Choose a directionFit: ${fits.map((fit) => fit.direction).join(', ')}.`
					: 'This look has no direction fit to save.',
				'unsupported'
			);
		checkAbort(signal);
		openEditable(characterId);
		try {
			await saveDirectionFit(fit);
		} catch (error) {
			if (error instanceof LocalizedError) throw new AgentError(error.message, 'busy');
			throw error;
		}
		return { data: kept(characterId, batchId, candidateIds) };
	}
	if (looks.some(({ candidate }) => candidate.phase !== 'complete'))
		throw new AgentError(
			'Only a finished look can be kept for free. Finish it first, keep one drawn in the original pose with directionFit, or check get_activity.',
			'unsupported'
		);
	checkAbort(signal);
	if (many) {
		// Studio's bulk Keep: each look is priced again from storage and refused if it would cost anything.
		const { kept: saved, failures } = await keepItemVariations(
			new Map(candidateIds.map((id) => [id, batchId]))
		);
		return {
			data: {
				...kept(characterId, batchId, saved, true),
				...(failures.length && {
					notKept: candidateIds.filter((id) => !saved.includes(id)),
					error: failures
						.map((failure) => (failure instanceof Error ? failure.message : String(failure)))
						.join(' ')
				})
			}
		};
	}
	try {
		const saved = await acceptItemVariation(batchId, candidateIds[0], () => {
			checkAbort(signal);
			openEditable(characterId);
		});
		if (!saved)
			throw new AgentError('PixelDoll is already saving this look. Check the wardrobe.', 'busy');
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'busy');
		throw error;
	}
	return { data: kept(characterId, batchId, candidateIds) };
};

// The kept item keeps the candidate's id, which looks like a draft id: name it as the item id tools take.
const kept = (characterId: string, batchId: string, candidateIds: string[], many = false) => ({
	accepted: candidateIds.length > 0,
	characterId,
	batchId,
	...(many ? { itemIds: candidateIds } : { candidateId: candidateIds[0], itemId: candidateIds[0] }),
	note: 'Each saved item id is its candidate id. Use it as itemId in wear_items, inspect_item and pose_equipment; it is not a draft or outfit id.'
});

/** List and inspect wardrobe looks waiting to be tried on, and keep a finished one. */
export const tryOnTools: Record<string, ToolHandler> = {
	list_try_on_looks,
	inspect_try_on_look,
	accept_try_on_look
};
