import { followView } from '../../lib/compose/follow.ts';
import { LocalizedError } from '../../lib/message.ts';
import { queue, wasRequested } from '../../lib/pixellab/queue.ts';
import { setupRedoMoves } from '../../lib/rig/setup.ts';
import { get } from '../../lib/store/db.ts';
import { loadProject, type StoredProject } from '../../lib/store/project.ts';
import { clipItemOffer } from '../itemGeneration.ts';
import { currentItemDrawing } from '../settingsDefaults.svelte.ts';
import {
	acceptGen,
	cancelGen,
	discardGen,
	doc,
	moveReviewBlocked,
	openProject,
	openingProjectId,
	refreshMoveReviews,
	saveReviewedMove,
	type Gen
} from '../state.svelte.ts';
import { ready, waitForDecision } from './activity.ts';
import { coverageGaps } from './coverageGaps.ts';
import { AgentError, checkAbort, SENT_CHARGE_NOTE, type ToolHandler } from './contract.ts';
import { draftCandidateId } from './draftReview.ts';
import { draftOn, listed, missingCoverage } from './freeTools.ts';
import { jobError } from './jobError.ts';
import { stoppedSetupRefusal } from './paid/setupStopped.ts';
import { candidateIdOf, reviewFor } from './reviews.ts';

/** What a decision by candidateId proves. The id binds it to the current artwork and PixelDoll's automated checks, but any
 *  caller can read an id without receiving a single image, so it never shows that anyone looked at the art. */
const DECISION_BASIS = {
	candidateMatched: true,
	automatedChecks:
		'Structural and quality checks by PixelDoll (frames, alignment, stray pixels), not a visual review.',
	visualReview: 'not_confirmed',
	note: 'Say you reviewed the art only if an earlier call for this candidate reported imageDelivery.status delivered. Partial delivery may have left out the sheets that matter, so otherwise tell the user to look in Studio.'
} as const;

function decideMove(accept: boolean): ToolHandler {
	return async (args, signal, session, clientName) => {
		await ready(signal);
		const characterId = String(args.characterId);
		if (characterId.startsWith('fixture:'))
			throw new AgentError('Copy the demo before managing moves.', 'unsupported');
		await listed(characterId);
		// A stopped rig setup never settles by itself, so waiting for it would only delay its refusal.
		if (accept)
			await waitForDecision(
				args.waitSeconds,
				signal,
				() =>
					moveReviewBlocked(characterId) === 'directionsSheet.waitForGeneration' &&
					!stoppedSetupRefusal(characterId)
			);
		const record = await get<StoredProject>('projects', characterId);
		if (!record) throw new AgentError('This character is no longer saved.', 'not_found');
		const moveId = String(args.moveId);
		const candidate = reviewFor(record, moveId);
		const candidateId = await candidateIdOf(candidate);
		if (candidateId !== args.candidateId)
			throw new AgentError(
				`The review of "${moveId}" changed. Look at it with render_frames review true first.`,
				'busy'
			);
		checkAbort(signal);
		const blocked = moveReviewBlocked(characterId);
		if (blocked)
			throw (
				stoppedSetupRefusal(characterId) ??
				new AgentError(
					blocked === 'state.manageMovesInOtherTab'
						? 'Another PixelDoll tab runs this character’s jobs. Ask the user to decide this move there.'
						: 'Generation work on this character must settle before a move review is decided. Wait for it, then decide again.',
					blocked === 'state.manageMovesInOtherTab' ? 'needs_user' : 'busy'
				)
			);
		try {
			await saveReviewedMove(characterId, candidate, accept);
		} catch (error) {
			if (
				error instanceof LocalizedError &&
				error.translation.key === 'moveSheet.checkpoint.changed'
			)
				throw new AgentError(error.message, 'busy');
			throw error;
		}
		let refreshError: string | undefined;
		if (doc.id === characterId && !openingProjectId()) {
			try {
				if (accept) {
					await openProject(characterId, { quiet: true });
					if (doc.id === characterId && doc.error) throw new Error('Studio reload failed');
				} else await refreshMoveReviews(characterId);
			} catch {
				console.warn('PixelDoll could not refresh Studio after saving a move decision.');
				refreshError = 'Studio could not refresh the saved decision. Reopen the character.';
			}
		}
		const target = {
			characterId,
			moveId,
			candidateId,
			basis: DECISION_BASIS,
			...(refreshError && { refreshError })
		};
		if (!accept) return { data: { ...target, outcome: 'discarded' } };

		const saved = { ...target, outcome: 'saved' };
		const fitting =
			session && candidate.spec.activityScope?.startsWith('paid:')
				? await (
						await import('./paid/index.ts')
					).startReviewedFit(
						candidate.spec.activityScope,
						'equipment',
						{ characterId, moveId },
						signal,
						session,
						clientName
					)
				: undefined;
		try {
			const { rec, project } = await loadProject(characterId);
			const { manifest } = rec;
			const drawing = currentItemDrawing();
			const options = {
				seed: candidate.spec.seed,
				dirs: candidate.dirs,
				reviewedMoveItems: true,
				redo: setupRedoMoves(rec),
				images: project.images
			};
			const equipmentToPose = manifest.items.flatMap((item) => {
				if (item.id === manifest.rig.baseItem) return [];
				const offer = clipItemOffer(manifest, item.id, moveId, drawing, options);
				return offer?.specs.length ? [item.id] : [];
			});
			// What the user sees on the new move before any posing, by the rule Play mode and exports use.
			const shown = followView({ ...project, manifest }).manifest;
			const followsAutomatically: string[] = [],
				hiddenUntilPosed: string[] = [];
			for (const item of manifest.items) {
				if (item.id === manifest.rig.baseItem || item.variantOf || item.status !== 'accepted')
					continue;
				const gaps = coverageGaps(manifest, item, moveId, shown);
				if (gaps.has('pose') || gaps.has('remake')) hiddenUntilPosed.push(item.id);
				else if (gaps.has('followed')) followsAutomatically.push(item.id);
			}
			return {
				data: {
					...saved,
					equipmentToPose,
					followsAutomatically,
					hiddenUntilPosed,
					...(fitting && { fitting })
				}
			};
		} catch {
			// The decision is already saved. A quote read failure must not make it look safe to retry.
			console.error('PixelDoll could not read equipment offers after saving a move');
			return {
				data: {
					...saved,
					...(fitting && { fitting }),
					equipmentToPose: null,
					equipmentError: 'Equipment offers could not be read. Try again shortly.'
				}
			};
		}
	};
}

async function verifyDraftDecision(gen: Gen, candidateId: unknown) {
	const expected = { draft: gen.draft, phase: gen.phase };
	if (
		expected.phase === 'review' &&
		(!candidateId || candidateId !== (await draftCandidateId(gen)))
	)
		throw new AgentError('Look at the current draft with inspect_item first.', 'busy');
	return expected;
}

/** The draft named by the arguments, refused when another connection's paid work made it. */
async function ownDraft(args: Record<string, unknown>, session?: string) {
	const gen = draftOn(args);
	const scope = gen.draft.activityScope;
	if (!scope?.startsWith('paid:')) return { gen };
	const { requireDraftOwner } = await import('./paid/index.ts');
	return { gen, charge: await requireDraftOwner(scope, session) };
}

export const reviewActions: Record<string, ToolHandler> = {
	async accept_draft(args, signal, session, clientName) {
		await ready(signal);
		const { gen } = await ownDraft(args, session);
		await waitForDecision(args.waitSeconds, signal, () => gen.phase === 'running' && !gen.canceled);
		if (gen.phase !== 'review' || gen.draft.acceptedAt)
			throw new AgentError('Only an unsaved item draft in review can be saved.', 'not_ready');
		const expected = await verifyDraftDecision(gen, args.candidateId);
		checkAbort(signal);
		if (!(await acceptGen(gen, false, undefined, true, expected)))
			throw new AgentError(
				'The draft could not be saved. Call get_activity, then try again.',
				'busy'
			);
		const { activityScope, spec, rigId } = gen.draft;
		const fitting =
			activityScope?.startsWith('paid:') && session
				? await (
						await import('./paid/index.ts')
					).startReviewedFit(
						activityScope,
						'equipment',
						{ characterId: rigId, itemId: spec.id },
						signal,
						session,
						clientName
					)
				: undefined;
		const saved = {
			saved: true,
			itemId: spec.id,
			characterId: rigId,
			basis: DECISION_BASIS,
			...(fitting && { fitting })
		};
		try {
			return { data: { ...saved, ...(await missingCoverage(rigId, spec.id)) } };
		} catch {
			console.error('PixelDoll could not read equipment coverage after saving an item');
			return { data: { ...saved, equipmentError: 'Equipment coverage could not be read.' } };
		}
	},
	async delete_draft(args, signal, session) {
		await ready(signal);
		const { gen } = await ownDraft(args, session);
		if (gen.draft.acceptedAt)
			throw new AgentError('This draft is already saved. Manage the saved item in the Studio.');
		if (gen.phase === 'running')
			throw new AgentError('The draft is still running. Use cancel_draft to stop it.', 'busy');
		if (gen.cancelSaveFailed)
			throw new AgentError('The canceled draft could not be saved. Retry cancel_draft.', 'busy');
		const expected = await verifyDraftDecision(gen, args.candidateId);
		checkAbort(signal);
		if (!(await discardGen(gen, expected)))
			throw new AgentError('The draft was not discarded.', 'busy');
		return { data: { discarded: true } };
	},
	async cancel_draft(args, signal, session) {
		await ready(signal);
		const { gen, charge } = await ownDraft(args, session);
		if (gen.draft.acceptedAt || (gen.phase !== 'running' && !gen.cancelSaveFailed))
			throw new AgentError('This item draft is no longer running.', 'not_ready');
		if (queue.role === 'follower')
			throw new AgentError('Cancel it in the PixelDoll tab that runs the jobs.', 'busy');
		checkAbort(signal);
		const calls = new Set(gen.draft.calls.map((call) => call.recId));
		const scope = gen.draft.activityScope;
		const sent = () =>
			queue
				.snapshot()
				.jobs.some(
					(job) =>
						job.method === 'POST' &&
						(calls.has(job.id) || (!!scope && job.activityScope === scope)) &&
						wasRequested(job)
				);
		// Read before canceling too: cleanup after the cancel may drop finished rows from the queue.
		const sentBefore = sent();
		if (!(await cancelGen(gen))) throw new AgentError('The draft was not canceled.', 'busy');
		// Cleanup may already have dropped the queue rows; the receipt keeps the reported and unknown charges.
		const providerRequestSent =
			sentBefore || sent() || !!charge?.reportedGenerations || !!charge?.mayHaveUnknownCharge;
		return {
			data: {
				canceled: true,
				draftId: gen.draft.spec.id,
				activityId: scope ?? null,
				providerRequestSent,
				...(providerRequestSent && { charge: SENT_CHARGE_NOTE }),
				error: jobError(gen.error)
			}
		};
	},
	accept_new_move: decideMove(true),
	delete_new_move: decideMove(false)
};
