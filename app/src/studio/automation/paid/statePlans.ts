import type { ImageReference } from '../../../lib/image/reference.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import { EST } from '../../../lib/pixellab/plans.ts';
import { DEFAULT_MOVE } from '../../../lib/rig/rig.ts';
import {
	openingCreationSettings,
	resolveStateModelPreference,
	stateModels
} from '../../creationSettings.ts';
import { MODEL_NAMES, pickerOption } from '../../modelPickerOptions.ts';
import { stateId } from '../../moveActions.svelte.ts';
import { doc, openingProjectId } from '../../state.svelte.ts';
import { prepareState, stateModelInput, type PreparedState } from '../../stateGeneration.ts';
import type { StateGenerationModel } from '../../stateGenerationPlan.ts';
import { stateGenerationSource, type StateSourceFrame } from '../../stateGenerationSource.ts';
import { generateState } from '../../stateJobs.svelte.ts';
import { AgentError, notOpenCharacter, playbackIndexOf, type Json } from '../contract.ts';
import { modelChoice, modelSelection, retryArgs } from './modelGuidance.ts';
import { changed, characterTarget, referenceFromZip, text, type Planned } from './plans.ts';

/** Studio's State reference picker fits images within this size. */
const REFERENCE_FIT = { width: 512, height: 512 };

type Args = Record<string, unknown>;

/** Studio sends Pixen at most this many characters of instructions (prepareState). */
const PIXEN_LIMIT = 500;

const ENDPOINT_ROLES: Record<string, string> = {
	'/create-character-state':
		'Draws the State from the character’s own PixelLab views in one request.',
	'/edit-images-v2': 'Edits every drawn facing of the source frame together.',
	'/edit-animation-v2': 'Edits every drawn facing of the source frame as one strip.',
	'/transfer-outfit-v2': 'Edits every drawn facing of the source frame as one strip.',
	'/edit-image-pro-flash': 'Edits the drawn facings packed on one sheet.',
	'/edit-image-pixen': 'Edits the drawn facings packed on one sheet.'
};

type Priced =
	| {
			model: StateGenerationModel;
			prepared: PreparedState & { plan: NonNullable<PreparedState['plan']> };
	  }
	| { model: StateGenerationModel; reason: string };

const modelName = (model: StateGenerationModel) => {
	const option = pickerOption('state', model);
	return option && option.model !== 'automatic' ? MODEL_NAMES[option.model] : model;
};

/** Studio's errors that are not about the model: the same for every model, so they refuse the call instead. */
function refusal(error: LocalizedError) {
	const key = error.translation.key;
	if (key.startsWith('stateCapture.'))
		return new AgentError(
			'That State name is already used or pending. Check inspect_character and get_activity for the original result before choosing another name.'
		);
	if (key === 'stateGeneration.connect') return new AgentError(error.message, 'needs_user');
	if (key === 'stateGeneration.changed') return changed();
	if (key === 'stateGeneration.sourceUnavailable' || key === 'stateGeneration.invalidInput')
		return new AgentError(error.message);
	return undefined;
}

/** Studio's own quote for one model, without the joint measurement Studio buys on save (see modelGuidance `joints`). */
async function price(
	characterId: string,
	source: StateSourceFrame,
	id: string,
	prompt: string,
	model: StateGenerationModel,
	reference?: ImageReference
): Promise<Priced> {
	const name = modelName(model);
	if (model === 'pixen' && Array.from(prompt).length > PIXEN_LIMIT)
		return { model, reason: `${name} takes up to ${PIXEN_LIMIT} characters of instructions.` };
	const input = stateModelInput(model, prompt, reference);
	if (!input.description && !input.reference)
		return { model, reason: `${name} takes no reference image: describe the State.` };
	try {
		const prepared = await prepareState(
			characterId,
			source,
			id,
			input.description,
			model,
			input.reference,
			false,
			false
		);
		const requests = prepared.plan?.batches.length ?? 0;
		// One approval fences one request: a State split into several could be left half bought, and Studio buys the rest
		// as a separately priced continuation.
		if (!prepared.plan || requests !== 1)
			return {
				model,
				reason: `${name} needs ${requests} separate requests for this character's size and facings. AI apps can buy a State made in one request; use another model, or Studio.`
			};
		return { model, prepared: { ...prepared, plan: prepared.plan } };
	} catch (error) {
		if (!(error instanceof LocalizedError)) throw error;
		const refused = refusal(error);
		if (refused) throw refused;
		return { model, reason: `${name}: ${error.message}` };
	}
}

/** A new State drawn from a saved frame: one priced request, reviewed before it is saved (review_state, accept_state). */
export async function statePlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const { id: characterId, rec, project } = await characterTarget(args);
	// Studio prices and admits States against the open character only.
	if (openingProjectId()) throw changed();
	if (doc.id !== characterId) throw notOpenCharacter(characterId);
	const prompt = text(args.prompt);
	const reference =
		args.referenceZip === undefined
			? undefined
			: await referenceFromZip(args.referenceZip, REFERENCE_FIT, undefined, signal);
	if (!prompt && !reference)
		throw new AgentError('Describe the State: the pose or expression to draw.');
	const name = text(args.name);
	const id = stateId(name);
	if (!id) throw new AgentError('Choose a State name.');
	const clip = args.sourceClipId === undefined ? DEFAULT_MOVE : text(args.sourceClipId);
	const move = rec.manifest.rig.animations.find((entry) => entry.id === clip);
	if (!move)
		throw new AgentError(`No clip "${clip}". Read moves in inspect_character.`, 'not_found');
	const cell = args.frame === undefined ? move.frames[0]?.cell : args.frame;
	const frame = playbackIndexOf(move, cell);
	if (frame < 0)
		throw new AgentError(
			`Choose a frame of "${clip}" as render_frames numbers it: ${[...new Set(move.frames.map((entry) => entry.cell))].join(', ')}.`
		);
	const source: StateSourceFrame = { clip, frame };
	const views = stateGenerationSource(project, source);
	if (!views)
		throw new AgentError(
			'Choose a frame with saved body artwork in every drawn direction.',
			'invalid'
		);
	const explicit = args.model !== undefined;
	const chosen = explicit
		? stateModels.find((option) => option === args.model)
		: resolveStateModelPreference(openingCreationSettings('states').model, {
				cellSize: views.size,
				facingIds: views.views.map(({ direction }) => direction)
			});
	if (!chosen) throw new AgentError(`Choose a State model: ${stateModels.join(', ')}.`);
	const dryRun = args.dryRun === true;
	// A dry run prices every model so the agent can explain the alternatives. A start prices the one it buys, and the others
	// only when that one cannot draw this State, to offer the same correction as the dry run.
	const choice = await price(characterId, source, id, prompt, chosen, reference);
	const priced: Priced[] = [];
	for (const model of stateModels)
		if (model === chosen) priced.push(choice);
		else if (dryRun || !('prepared' in choice))
			priced.push(await price(characterId, source, id, prompt, model, reference));
	const modelOptions = dryRun
		? priced.map((entry) => ({
				...modelChoice('state', entry.model),
				default: entry.model === chosen,
				eligible: 'prepared' in entry,
				...('prepared' in entry
					? {
							generations: entry.prepared.cost.maxGenerations,
							minGenerations: entry.prepared.cost.minGenerations,
							retry: retryArgs(args, { model: entry.model })
						}
					: { ineligibleReason: entry.reason })
			}))
		: undefined;
	const fit: { job: string } & { [key: string]: Json } = {
		job: `a "${id}" State from ${clip} frame ${cell}`,
		sourceClipId: clip,
		frame: cell as number,
		directions: views.views.map(({ direction }) => direction),
		cell: { width: views.size.width, height: views.size.height }
	};
	const defaultSource = explicit ? 'explicit' : 'stateSettings';
	const remoteVerification =
		'It read PixelLab (free GET requests) to confirm the account, the managed character and the Pro Flash price.';
	if (!('prepared' in choice)) {
		const nearest = priced.find((entry) => 'prepared' in entry);
		if (!nearest) throw new AgentError(choice.reason, 'unsupported');
		const correction = {
			text: `Retry as a dry run with ${modelName(nearest.model)}.`,
			model: nearest.model,
			retry: retryArgs(args, { model: nearest.model })
		};
		return {
			blocked: { stateId: id, model: chosen, eligible: false, reason: choice.reason, correction },
			modelOptions,
			remoteVerification,
			modelSelection: modelSelection({
				eligible: false,
				steps: [],
				defaultSource,
				fit,
				reason: choice.reason,
				correction
			})
		};
	}
	const { prepared } = choice;
	const { cost, plan } = prepared;
	const directions = plan.batches.flatMap(({ facingIds }) => [...facingIds]);
	return {
		modelOptions,
		remoteVerification,
		modelSelection: modelSelection({
			eligible: true,
			steps: [
				{
					model: modelName(chosen),
					role: ENDPOINT_ROLES[plan.endpoint] ?? 'Edits the source frame.'
				}
			],
			defaultSource,
			fit
		}),
		plan: {
			kind: 'state',
			characterId,
			name: id,
			purpose: message('desktop.generationPurpose.state', {
				character: rec.manifest.name,
				state: id
			}),
			targetId: id,
			maximum: cost.maxGenerations,
			// Measuring the drawn facings and fitting worn items' joints are joint checks only.
			checks: Math.round(
				((prepared.measureJoints ?? 0) + (prepared.jointFit?.quote.generations ?? 0)) / EST
			),
			tier: 0,
			price: {
				stateId: id,
				sourceClipId: clip,
				frame: cell as number,
				model: chosen,
				endpoint: plan.endpoint,
				directions,
				minGenerations: cost.minGenerations,
				generations: cost.maxGenerations,
				priceKind: cost.kind,
				jointsMeasured: false,
				...(reference && { reference: true })
			},
			binding: {
				characterId,
				stateId: id,
				source,
				prompt,
				model: chosen,
				sourceVersion: prepared.sourceVersion,
				plan
			},
			async start({ receipt }) {
				// Studio checks the plan and price again before it sends; the attempt carries this activity as its scope.
				const { finished } = await generateState({ ...prepared, scope: receipt.activityId }, false);
				await finished;
			}
		}
	};
}
