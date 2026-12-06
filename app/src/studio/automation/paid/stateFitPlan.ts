// fit_state_joints: the paid joint measurement Studio buys when it saves a generated State, bought by an AI app for a
// State it already saved. Studio's own quote, measurement and save run it (stateJointFit.ts); this only binds them to a
// paid receipt.
import { sha256 } from '../../../lib/image/hash.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import { clipKind } from '../../../lib/runtime/timeline.js';
import { doc, openingProjectId } from '../../state.svelte.ts';
import {
	isGeneratedState,
	measureStateJoints,
	quoteStateJointFit,
	saveStateJointFit,
	stateJointFitTarget
} from '../../stateJointFit.ts';
import { AgentError } from '../contract.ts';
import { changed, characterTarget, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

function refusal(error: LocalizedError) {
	const key = error.translation.key;
	if (key === 'stateGeneration.connect') return new AgentError(error.message, 'needs_user');
	if (key === 'stateGeneration.changed') return changed();
	if (key === 'stateGeneration.unfinished')
		return new AgentError(
			'Earlier joint checks for this State stopped and are never resent. Ask the user to fit its joints from Moves in Studio.',
			'needs_user'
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
	if (doc.id !== characterId || openingProjectId())
		throw new AgentError(
			`"${characterId}" is not the open character. Call open_character first.`,
			'invalid'
		);
	const stateId = text(args.stateId);
	const clip = rec.manifest.rig.animations.find(
		(entry) => entry.id === stateId && clipKind(entry) === 'state'
	);
	if (!clip)
		throw new AgentError(
			`No saved State "${stateId}". Read moves in inspect_character; a State from create_state needs accept_state first.`,
			'not_found'
		);
	if (!isGeneratedState(clip))
		return nothing(
			stateId,
			'Only a State drawn by create_state or Studio’s State generation is measured. This one needs no joint fit.'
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
	if (!quote.generations)
		return {
			blocked: {
				stateId,
				eligible: false,
				reason:
					'The joint checks for this State already ran or are running, so fitting it costs nothing more. Ask the user to fit its joints from Moves in Studio.'
			}
		};
	// A stopped check is never resent: its facing stays without joints.
	const directions = quote.checks
		.filter(({ status }) => status !== 'stopped')
		.map(({ direction }) => direction);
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
			tier: 0,
			price: {
				stateId,
				endpoint: '/estimate-skeleton',
				directions,
				unchecked: quote.checks
					.filter(({ status }) => status === 'stopped')
					.map(({ direction }) => direction),
				generations: quote.generations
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
