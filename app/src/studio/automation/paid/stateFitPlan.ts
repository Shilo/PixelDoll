// fit_state_joints: the paid joint measurement Studio buys when it saves a generated State, bought by an AI app for a
// State it already saved. Studio's own quote, measurement and save run it (stateJointFit.ts); this only binds them to a
// paid receipt.
import { sha256 } from '../../../lib/image/hash.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import { EST } from '../../../lib/pixellab/plans.ts';
import { humanoidBody } from '../../../lib/rig/rig.ts';
import { clipKind } from '../../../lib/runtime/timeline.js';
import { doc, openingProjectId } from '../../state.svelte.ts';
import {
	isGeneratedState,
	measureStateJoints,
	quoteStateJointFit,
	saveStateJointFit,
	standingPoseFacings,
	stateJointFitTarget
} from '../../stateJointFit.ts';
import { AgentError, notOpenCharacter } from '../contract.ts';
import { changed, characterTarget, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

function refusal(error: LocalizedError) {
	const key = error.translation.key;
	if (key === 'stateGeneration.connect') return new AgentError(error.message, 'needs_user');
	if (key === 'stateGeneration.changed') return changed();
	// Studio's Fit joints refuses the same way, so sending the user there would be a dead end.
	if (key === 'stateGeneration.unfinished')
		return new AgentError(
			'Every joint check for this State stopped earlier, and stopped checks are never resent, so this State cannot be measured again here or in Studio. Tell the user; to show an item on it, give that item its own frames with pose_equipment (moveId: the stateId).',
			'unsupported'
		);
	return new AgentError(error.message, 'unsupported');
}

const nothing = (stateId: string, reason: string) => ({
	blocked: { stateId, nothingToMeasure: true, generations: 0, reason }
});

/** Measures the joints of a saved generated State on each drawn facing that lacks them, then saves them. */
export async function stateFitPlan(args: Args): Promise<Planned> {
	const { id: characterId, rec, project } = await characterTarget(args);
	// Studio measures and saves joints on the open character only.
	if (openingProjectId()) throw changed();
	if (doc.id !== characterId) throw notOpenCharacter(characterId);
	const stateId = text(args.stateId);
	const clip = rec.manifest.rig.animations.find(
		(entry) => entry.id === stateId && clipKind(entry) === 'state'
	);
	if (!clip)
		throw new AgentError(
			`No saved State "${stateId}". Read clips[].id in inspect_character; a State from create_state needs accept_new_state first.`,
			'not_found'
		);
	if (!isGeneratedState(clip))
		return nothing(
			stateId,
			'Only a State drawn by create_state or Studio’s State generation is measured. This one needs no joint fit.'
		);
	if (!humanoidBody(rec.manifest.rig))
		return nothing(
			stateId,
			'Joint checks fit only an upright body, so nothing was charged. On a four-legged body, worn items without frames for this State stay hidden on it: draw them with pose_equipment (moveId: the stateId).'
		);
	const target = await stateJointFitTarget(project, stateId);
	if (!target)
		throw new AgentError(
			'This State’s saved artwork is unavailable or does not fit the character. Check it in Studio.',
			'unsupported'
		);
	if (!target.views.length)
		return nothing(
			stateId,
			'Every drawn facing of this State already has joints measured on its art. Nothing was charged.'
		);
	let quote: Awaited<ReturnType<typeof quoteStateJointFit>>;
	try {
		quote = await quoteStateJointFit(characterId, stateId);
	} catch (error) {
		if (error instanceof LocalizedError) throw refusal(error);
		throw error;
	}
	if (!quote.generations) {
		if (quote.checks.some(({ status }) => status === 'running'))
			return {
				blocked: {
					stateId,
					checksRunning: true,
					generations: 0,
					reason:
						'Earlier joint checks for this State are still running. Wait with get_activity, then dry run again: finished checks are reused at no charge.'
				}
			};
		// Every check left already finished and was paid for: Studio reuses them without a request, so no approval is needed.
		try {
			await saveStateJointFit(await measureStateJoints(quote));
		} catch (error) {
			if (error instanceof LocalizedError) throw refusal(error);
			throw error;
		}
		return {
			blocked: {
				stateId,
				saved: true,
				generations: 0,
				reason:
					'Its joint checks had already finished, so their joints were saved now. Nothing was sent or charged.'
			}
		};
	}
	// A stopped check is never resent: its facing stays without joints.
	const directions = quote.checks
		.filter(({ status }) => status !== 'stopped')
		.map(({ direction }) => direction);
	// Studio has no free reuse of Standing joints for a State, so an unchanged pose is disclosed, not skipped.
	const standingPose = standingPoseFacings(project, target);
	const samePose =
		directions.length > 0 && directions.every((direction) => standingPose.includes(direction));
	return {
		...(quote.checks.some(({ status }) => status === 'new') && {
			remoteVerification:
				'It read PixelLab (a free GET request) to confirm the account and its plan.'
		}),
		plan: {
			kind: 'stateFit',
			characterId,
			name: stateId,
			purpose: message('desktop.generationPurpose.stateFit', {
				character: rec.manifest.name,
				state: stateId
			}),
			targetId: stateId,
			maximum: quote.generations,
			// Every generation of a State fit is a joint check.
			checks: Math.round(quote.generations / EST),
			tier: 0,
			price: {
				stateId,
				endpoint: '/estimate-skeleton',
				directions,
				unchecked: quote.checks
					.filter(({ status }) => status === 'stopped')
					.map(({ direction }) => direction),
				generations: quote.generations,
				...(samePose && {
					samePoseWarning:
						'Every facing to check keeps the Standing silhouette, so this State likely changes only the expression. Joint checks on it may still find no usable joints: a failed fit is charged, saves nothing and names the failing check per facing (facingGates). Tell the user before buying. If items must show on it and the fit fails, pose_equipment with moveId the stateId gives an item its own frames (paid).'
				})
			},
			binding: {
				characterId,
				stateId,
				manifest: await sha256(quote.manifestVersion),
				keyRevision: quote.keyRevision,
				checks: quote.checks
			},
			async start({ receipt }) {
				// Studio checks the State and the approved checks again before it sends any of them.
				await saveStateJointFit(await measureStateJoints(quote, undefined, receipt.activityId));
			}
		}
	};
}
