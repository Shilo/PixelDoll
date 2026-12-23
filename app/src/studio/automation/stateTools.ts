// Review tools for a State an AI app bought with create_state (and continue_state). They read and decide Studio's saved attempt with its own
// review, save and discard; nothing here sends a request or charges. States started in Studio stay with Studio's review.
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { LocalizedError } from '../../lib/message.ts';
import { cellHash } from '../../lib/rig/rig.ts';
import { loadProject, type StoredProject } from '../../lib/store/project.ts';
import { get } from '../../lib/store/db.ts';
import { doc, openingProjectId, setupWorkBlock, store } from '../state.svelte.ts';
import {
	asDrawn,
	discardState,
	hasStateContinuation,
	pendingState,
	saveState,
	savesWithoutViews,
	type StateAttempt,
	type StateReview
} from '../stateGeneration.ts';
import { stateGenerationSource } from '../stateGenerationSource.ts';
import { stateJointFitTarget } from '../stateJointFit.ts';
import { refreshStateAttempts } from '../stateJobs.svelte.ts';
import { stateAttempts } from '../stateRecovery.ts';
import { ready, waitForDecision } from './activity.ts';
import {
	AgentError,
	checkAbort,
	noOpenCharacter,
	notOpenCharacter,
	type Json,
	type ToolHandler
} from './contract.ts';
import { planEvidence, type SheetCell } from './evidence.ts';

const JOINTS =
	'Keeping starts any joint fitting still covered by the original approval. Use fit_state_joints for any remaining joint fit, or pose_equipment on this State for an item whose follow mode is off.';

/** Whether the saved State still has drawn facings without joints, so fit_state_joints has work. Null when unreadable. */
async function jointFitNeeded(characterId: string, stateId: string) {
	try {
		const { project } = await loadProject(characterId);
		return !!(await stateJointFitTarget(project, stateId))?.views.length;
	} catch (error) {
		// The State is already saved: a failed read must not make the save look like it failed.
		console.error('PixelDoll could not check whether a saved State needs a joint fit', error);
		return null;
	}
}

/** Studio reviews and saves States on the open character only. */
function openCharacter(characterId: unknown) {
	const id = typeof characterId === 'string' ? characterId : '';
	if (!id || id !== doc.id || openingProjectId()) throw notOpenCharacter(id);
	if (doc.error || !store.project) throw noOpenCharacter();
	return id;
}

/** This connection's paid attempt for the named State. */
async function ownAttempt(args: Record<string, unknown>, session?: string) {
	const characterId = openCharacter(args.characterId);
	const stateId = typeof args.stateId === 'string' ? args.stateId : '';
	const record = await get<StoredProject>('projects', characterId);
	const attempt = stateAttempts(record).find(({ id }) => id === stateId);
	if (!attempt)
		throw new AgentError(
			`No unsaved State "${stateId}" on this character. Check get_activity: a saved State is listed by inspect_character.`,
			'not_found'
		);
	if (!attempt.scope)
		throw new AgentError(
			'This State was started in Studio. Ask the user to review it in Studio.',
			'unsupported'
		);
	const { requireDraftOwner } = await import('./paid/index.ts');
	const checkOwner = async () => {
		await requireDraftOwner(attempt.scope, session);
	};
	await checkOwner();
	return { characterId, stateId, attempt, checkOwner };
}

/** The views as saved now, or why they cannot be reviewed yet. */
async function reviewOf(characterId: string, attempt: StateAttempt) {
	try {
		const review = await pendingState(characterId, attempt.token);
		if (!review)
			throw new AgentError('This State is no longer pending. Check get_activity.', 'not_found');
		return review;
	} catch (error) {
		if (error instanceof LocalizedError)
			throw new AgentError(
				`${error.message} ${
					(await hasStateContinuation(characterId, attempt.token))
						? 'No finished view can be used, but some were never sent: continue_state makes those (paid), or delete_result discards the State.'
						: error.translation.key === 'stateGeneration.invalidResult'
							? 'No finished view can be used. Tell the user, then delete_result discards the State.'
							: error.translation.key === 'stateGeneration.undownloaded'
								? 'Its views are finished and paid: call review_new_state again later (free). If that keeps failing, ask the user whether delete_result should discard the State.'
								: "Follow get_activity until the State's outcome is review."
				}`,
				'not_ready'
			);
		throw error;
	}
}

/** Binds a decision to the exact views reviewed: a retry that read other views is refused. */
async function candidateIdOf(review: StateReview) {
	const views = await Promise.all(
		review.views.map(async ({ direction, image }) => [direction, await cellHash(image)])
	);
	return sha256(stableStringify({ token: review.token, views, missing: review.missing }));
}

export async function stateActivityCandidate(characterId: string, attempt: StateAttempt) {
	try {
		return await candidateIdOf(await reviewOf(characterId, attempt));
	} catch (error) {
		if (error instanceof AgentError && (error.code === 'not_ready' || error.code === 'not_found'))
			return undefined;
		throw error;
	}
}

const review_new_state: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	const { characterId, stateId, attempt } = await ownAttempt(args, session);
	const review = await reviewOf(characterId, attempt);
	checkAbort(signal);
	const { project } = await loadProject(characterId);
	const source = stateGenerationSource(project, review.source);
	const originals = new Map(source?.views.map(({ direction, image }) => [direction, image]));
	const rows = review.views.map(({ direction, image }) => {
		const original = originals.get(direction);
		const cells: SheetCell[] = [
			{ image: original ?? null, covered: !!original },
			{ image, covered: true }
		];
		return { label: direction, cells };
	});
	const data: Record<string, Json> = {
		characterId,
		stateId,
		candidateId: await candidateIdOf(review),
		prompt: review.description ?? null,
		// The saved frame (cell) as render_frames numbers it, not Studio's playback position.
		source: {
			clipId: review.source.clip,
			frame:
				project.manifest.rig.animations.find(({ id }) => id === review.source.clip)?.frames[
					review.source.frame
				]?.cell ?? null
		},
		// Saving drops these facings and their mirrors; a missing facing is never bought again here.
		missing: review.missing,
		// Of missing: downloads that failed (Try again in Studio may bring them back) and batches canceled or never sent.
		unfetched: review.unfetched,
		canceled: review.canceled,
		unmade: review.unmade,
		// accept_new_state needs withoutViews true to give those up.
		savesWithoutViews: savesWithoutViews(review),
		// The run stopped before these were sent: continue_state buys them (paid), as Studio's Generate remaining does.
		...(review.unmade.length && {
			nextAction:
				'The run stopped before every view was sent. Tell the user: continue_state prices the views in unmade (paid), or accept_new_state withoutViews true saves without them.'
		}),
		// Moved back onto the source's ground line, as Studio's review shows them.
		regrounded: Object.keys(review.ungrounded),
		sourceChanged: source?.version !== review.sourceVersion,
		joints: JOINTS
	};
	const requested = Number(args.scale ?? 4);
	const scale = Number.isInteger(requested) ? Math.min(16, Math.max(1, requested)) : 4;
	const [first] = review.views;
	const sheets = planEvidence(
		[
			{
				label: `${stateId}: State review`,
				kind: 'source',
				axes: { rows: 'direction', columns: 'image' },
				columns: ['source', 'state'],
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

const accept_new_state: ToolHandler = async (args, signal, session, clientName) => {
	await ready(signal);
	await waitForDecision(args.waitSeconds, signal, () => setupWorkBlock() === 'running');
	const { characterId, stateId, attempt, checkOwner } = await ownAttempt(args, session);
	const review = await reviewOf(characterId, attempt);
	if ((await candidateIdOf(review)) !== args.candidateId)
		throw new AgentError(
			'This State changed. Look at it again with review_new_state first.',
			'busy'
		);
	if (savesWithoutViews(review) && args.withoutViews !== true)
		throw new AgentError(
			`Saving now gives up views that could still come back (${[...review.unfetched, ...review.canceled, ...review.unmade].join(', ')}). Pass withoutViews true to save without them${review.unmade.length ? ', or buy the unsent ones first with continue_state' : ''}.`,
			'invalid'
		);
	checkAbort(signal);
	try {
		await saveState(args.grounded === false ? asDrawn(review) : review, false, checkOwner);
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'busy');
		throw error;
	}
	const { startReviewedFit } = await import('./paid/index.ts');
	const fitting = await startReviewedFit(
		attempt.scope,
		'stateFit',
		{ characterId, stateId },
		signal,
		session,
		clientName
	);
	return {
		data: {
			saved: true,
			characterId,
			stateId,
			dropped: review.missing,
			grounded: args.grounded !== false,
			jointFitNeeded: await jointFitNeeded(characterId, stateId),
			joints: JOINTS,
			...(fitting && { fitting })
		}
	};
};

const delete_new_state: ToolHandler = async (args, signal, session) => {
	await ready(signal);
	const { characterId, stateId, attempt, checkOwner } = await ownAttempt(args, session);
	checkAbort(signal);
	try {
		await discardState(characterId, attempt.token, checkOwner);
	} catch (error) {
		if (error instanceof LocalizedError)
			throw new AgentError(`${error.message} Follow get_activity, then retry.`, 'busy');
		throw error;
	}
	await refreshStateAttempts(characterId);
	return { data: { discarded: true, characterId, stateId } };
};

export const stateTools: Record<string, ToolHandler> = {
	review_new_state,
	accept_new_state,
	delete_new_state
};
