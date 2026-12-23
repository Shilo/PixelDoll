// enhance_prompt's inputs, resolved the way Studio's Enhance button resolves them for each form: the New character form,
// the New item sheet, the Move sheet and the State sheet. The request itself is promptEnhance.ts, shared with Studio.
import { DEFAULT_MOVE, type DirectionName } from '../../../lib/rig/rig.ts';
import { padOf } from '../../../lib/items/items.ts';
import {
	DETAIL_VALUES,
	modelOf,
	MODEL_IDS,
	OUTLINE_VALUES,
	validBodySize
} from '../../characterConfig.ts';
import {
	moveModels,
	openingCreationSettings,
	resolveMoveFramePreference
} from '../../creationSettings.ts';
import { characterEnhanceInput, enhancedDetails } from '../../enhanceCharacter.ts';
import { itemMethod, newItemSpec } from '../../itemRoute.ts';
import { itemNameFrom } from '../../model.ts';
import { moveFrameCounts, moveReferenceEnd } from '../../moveAnimationOptions.ts';
import {
	automaticMoveModel,
	genDirs,
	moveFrames,
	moveMotionFrames,
	type MoveFrameSpec
} from '../../movePricing.ts';
import { app } from '../../../lib/app.svelte.ts';
import {
	moveReferenceView,
	resolveMoveSource,
	type MoveSourceSelection
} from '../../moveSource.ts';
import { ApiError, paidRequestRejected } from '../../../lib/pixellab/client.ts';
import { LocalizedError } from '../../../lib/message.ts';
import {
	ENHANCE_INPUT_LIMIT,
	enhanceErrorMessage,
	EnhanceEmpty,
	EnhanceTooLong,
	shortenEnhancement,
	type EnhanceImage,
	type EnhanceSpec
} from '../../promptEnhance.ts';
import { stateGenerationSource } from '../../stateGenerationSource.ts';
import {
	AgentError,
	MAX_MCP_RESULT_BYTES,
	playbackIndexOf,
	requireSlotIn,
	validate,
	type JsonSchema
} from '../contract.ts';
import contextFields from './enhanceContext.json';
import { categories, slotDef } from '../../slots.ts';
import { characterDraft, characterTarget, moveFrameZip, referenceFromZip, text } from './plans.ts';
import { displayMessage } from '../../../lib/i18n.ts';

type Args = Record<string, unknown>;
/** What the text is for, named after the tool it goes to: a Move's motion or a State's pose. */
export const ENHANCE_KINDS = ['character', 'item', 'move', 'state'] as const;
export type EnhanceKind = (typeof ENHANCE_KINDS)[number];
/** Studio's enhancer for each kind. */
const SPEC_KIND = {
	character: 'character',
	item: 'item',
	move: 'motion',
	state: 'pose'
} as const satisfies Record<EnhanceKind, EnhanceSpec['kind']>;

/** The tool each kind's enhanced text is for, and the field it goes in. */
export const ENHANCE_TARGET: Record<EnhanceKind, { tool: string; field: string }> = {
	character: { tool: 'create_character', field: 'details' },
	item: { tool: 'create_item', field: 'prompt' },
	move: { tool: 'add_move', field: 'prompt' },
	state: { tool: 'create_state', field: 'prompt' }
};

/** The longest enhanced text each Studio field keeps (PromptField maxOutput). */
const OUTPUT_LIMIT: Record<EnhanceKind, number> = {
	character: 2000,
	item: 600,
	move: 900,
	state: 2000
};

/** Studio's Activity label for each Enhance button. */
const ACTIVITY_LABEL: Record<EnhanceKind, string> = {
	character: 'Enhance character prompt',
	item: 'Enhance item prompt',
	move: 'Enhance animation prompt',
	state: 'Enhance State instructions'
};

/** Studio's State reference picker fits images within this size (statePlans.ts). */
const STATE_REFERENCE_FIT = { width: 512, height: 512 };

export interface EnhancePlan {
	kind: EnhanceKind;
	spec: EnhanceSpec;
	/** The text sent: the field's own, or the whole prompt behind a Details field. */
	text: string;
	outputLimit: number;
	label: string;
	/** Turns the enhanced text into the field's text, or says why the field cannot keep it. */
	accept: (enhanced: string) => string | { rejected: string; tooLong: boolean };
	shorten: (returned: string) => string | undefined;
}

/** The longest prompt each kind's enhancer accepts. */
export const enhanceInputLimit = (kind: EnhanceKind) => ENHANCE_INPUT_LIMIT[SPEC_KIND[kind]];
const tooLong = (kind: EnhanceKind) =>
	new AgentError(`Use at most ${enhanceInputLimit(kind)} characters of prompt for kind ${kind}.`);

const KIND_FIELDS: Record<EnhanceKind, readonly string[]> = {
	character: [
		'directions',
		'facings',
		'mirrors',
		'camera',
		'bodySize',
		'underwear',
		'traits',
		'model',
		'outline',
		'detail'
	],
	item: ['characterId', 'slot'],
	move: ['characterId', 'direction', 'model', 'startFrom', 'endFrom', 'frameZip', 'frames', 'loop'],
	state: ['characterId', 'direction', 'sourceClipId', 'frame', 'referenceZip']
};

/** The facing to read frames from: the one asked for, or the character's first drawn facing. */
function facing(args: Args, drawn: readonly DirectionName[]) {
	const direction = args.direction === undefined ? drawn[0] : text(args.direction);
	const found = drawn.find((candidate) => candidate === direction);
	if (!found) throw new AgentError(`Choose a direction this character draws: ${drawn.join(', ')}.`);
	return found;
}

export async function enhancePlan(input: Args, signal: AbortSignal): Promise<EnhancePlan> {
	const kind = ENHANCE_KINDS.find((option) => option === input.kind);
	if (!kind) throw new AgentError(`Choose kind: ${ENHANCE_KINDS.join(', ')}.`);
	const properties = Object.fromEntries(
		KIND_FIELDS[kind].map((field) => [field, contextFields[field as keyof typeof contextFields]])
	) as Record<string, JsonSchema>;
	const args = (input.context ?? {}) as Args;
	if (typeof args === 'object' && !Array.isArray(args)) {
		for (const [key, value] of Object.entries(args))
			if (value !== undefined && !Object.hasOwn(properties, key))
				throw new AgentError(`context field "${key}" does not apply to kind ${kind}.`);
	}
	validate({ type: 'object', properties, additionalProperties: false }, args, 'context');
	const prompt = text(input.text);
	if (!prompt) throw new AgentError('Write the prompt to enhance first.');
	const outputLimit = OUTPUT_LIMIT[kind];
	const base = {
		kind,
		outputLimit,
		label: ACTIVITY_LABEL[kind],
		shorten: (returned: string) =>
			shortenEnhancement(returned, outputLimit, kind === 'state' ? Infinity : outputLimit)
	};
	if (kind === 'character') {
		// Studio's Details Enhance: the whole appearance goes out, and only the improved Details prose comes back.
		if (args.model !== undefined && !MODEL_IDS.some((id) => id === args.model))
			throw new AgentError(`Choose a character model: ${MODEL_IDS.join(', ')}.`);
		const draft = characterDraft(args, prompt);
		draft.model = MODEL_IDS.find((id) => id === args.model) ?? 'v3';
		if (!validBodySize(draft.body, draft.model))
			throw new AgentError('Choose a body size this character model supports.');
		if (
			(args.outline !== undefined || args.detail !== undefined) &&
			!modelOf(draft.model).styleHints
		)
			throw new AgentError('Outline and detail hints are available with v3 and standard.');
		draft.outline = OUTLINE_VALUES.find((value) => value === args.outline);
		draft.detail = DETAIL_VALUES.find((value) => value === args.detail);
		if (draft.prompt.length > enhanceInputLimit(kind)) throw tooLong(kind);
		const { description, ...input } = characterEnhanceInput(draft);
		return {
			...base,
			spec: { kind: 'character', input, description },
			text: description,
			accept: (enhanced) => {
				const details = enhancedDetails(draft, enhanced);
				return typeof details === 'string'
					? details
					: { rejected: displayMessage(details), tooLong: details.key === 'create.form.tooLong' };
			},
			shorten: (returned) => {
				const details = enhancedDetails(draft, returned, true);
				return typeof details === 'string' ? details : undefined;
			}
		};
	}
	if (prompt.length > enhanceInputLimit(kind)) throw tooLong(kind);
	const { rec, project } = await characterTarget(args);
	const { manifest } = rec;
	const keep = (enhanced: string) => enhanced;
	if (kind === 'item') {
		// The New item sheet describes the item on its own transparent canvas: the cell, padded for a held item.
		const slot = text(args.slot);
		requireSlotIn(
			slot,
			categories(manifest).map(({ key }) => key)
		);
		let method;
		try {
			const ctx = { rec, project };
			method = itemMethod(
				ctx,
				newItemSpec(ctx, {
					slot,
					name: itemNameFrom(prompt),
					prompt,
					model: openingCreationSettings('items').model
				})
			);
		} catch (error) {
			if (!(error instanceof LocalizedError)) throw error;
			// As in Studio, an item without an automatic route is described on its unpadded canvas.
			method = undefined;
		}
		const pad = padOf(slotDef(manifest, slot) ?? slot, method, manifest.rig.cell);
		const spec: EnhanceSpec = {
			kind: 'item',
			width: Math.min(256, manifest.rig.cell.w + 2 * pad),
			height: Math.min(256, manifest.rig.cell.h + 2 * pad),
			view: manifest.rig.view
		};
		return { ...base, spec, text: prompt, accept: keep };
	}
	const drawn = genDirs(manifest);
	const direction = facing(args, drawn);
	if (kind === 'move') {
		// The Move sheet: its start frame (the standing pose or a chosen saved frame), and its end frame when the model
		// takes one (a loop ends on its start).
		if (args.model !== undefined && !moveModels.some((option) => option === args.model))
			throw new AgentError(`Choose a Move model: ${moveModels.join(', ')}.`);
		const model =
			moveModels.find((option) => option === args.model) ??
			automaticMoveModel(openingCreationSettings('moves').model, manifest.rig, app.balance);
		const selection = args.startFrom as (MoveSourceSelection & { cell: number }) | undefined;
		if (selection?.clip === DEFAULT_MOVE)
			throw new AgentError('Omit startFrom to use the character’s Standing pose.');
		const startFrom = selection
			? resolveMoveSource(manifest, selection, [direction], false, rec.bodyFitting)
			: undefined;
		if (selection && !startFrom)
			throw new AgentError(
				'Choose a saved source clip and an available cell from inspect_character with section moves.'
			);
		const zipped =
			args.frameZip === undefined
				? undefined
				: (await moveFrameZip(args.frameZip, manifest, [direction], signal))[direction];
		const view = moveReferenceView(manifest, { startFrom }, direction);
		const first: EnhanceImage | undefined =
			zipped?.start?.base64 ?? (view && project.images.get(view.image));
		if (!first) throw new AgentError(`No start frame is saved facing ${direction}.`, 'invalid');
		if ((zipped?.end || args.endFrom !== undefined) && model === 'skeleton-v3')
			throw new AgentError(
				'skeleton-v3 takes no end frame. Choose pixminimax or v3, or leave out the end frame.'
			);
		if ((zipped?.start && selection) || (zipped?.end && args.endFrom !== undefined))
			throw new AgentError('Use either a saved frame or a ZIP frame for each end of the Move.');
		const endSelection = args.endFrom as MoveSourceSelection | undefined;
		const endFrom = endSelection
			? resolveMoveSource(manifest, endSelection, [direction], false, rec.bodyFitting)
			: undefined;
		if (endSelection && !endFrom)
			throw new AgentError(
				'Choose a saved end clip and cell from inspect_character with section moves.'
			);
		const endView = endSelection && moveReferenceView(manifest, { startFrom: endFrom }, direction);
		const end = zipped?.end?.base64 ?? (endView && project.images.get(endView.image));
		if (endSelection && !end) throw new AgentError(`No end frame is saved facing ${direction}.`);
		const loop = args.loop === true;
		const canvas = manifest.rig.cell.w;
		const frames = args.frames;
		if (
			frames !== undefined &&
			(typeof frames !== 'number' || !moveFrameCounts(model, canvas).includes(frames))
		)
			throw new AgentError(
				`Choose frames from ${moveFrameCounts(model, canvas).join(', ')} for ${model}.`
			);
		const motion: MoveFrameSpec = {
			frames: 8,
			startFrom,
			motionSource: 'standalone',
			animation: {
				model,
				loop,
				...(frames !== undefined && { frameCount: frames as number })
			}
		};
		const spec: EnhanceSpec = {
			kind: 'motion',
			first,
			last:
				model === 'skeleton-v3'
					? undefined
					: moveReferenceEnd(end ? { end } : undefined, loop, first),
			engine: model === 'skeleton-v3' ? 'pixminimax' : model,
			frameCount:
				model === 'skeleton-v3'
					? moveMotionFrames(manifest, motion)
					: ((frames as number | undefined) ??
						resolveMoveFramePreference(model, openingCreationSettings('moves').frames, canvas) ??
						moveFrames(manifest, motion))
		};
		return {
			...base,
			spec,
			text: prompt,
			accept: keep
		};
	}
	// The State sheet: the source frame facing this direction, changed toward the reference image when there is one.
	const clip = args.sourceClipId === undefined ? DEFAULT_MOVE : text(args.sourceClipId);
	const move = manifest.rig.animations.find((entry) => entry.id === clip);
	if (!move)
		throw new AgentError(`No clip "${clip}". Read clips[].id in inspect_character.`, 'not_found');
	const frame = playbackIndexOf(move, args.frame === undefined ? move.frames[0]?.cell : args.frame);
	if (frame < 0)
		throw new AgentError(
			`Choose a frame of "${clip}" as render_frames numbers it: ${[...new Set(move.frames.map((entry) => entry.cell))].join(', ')}.`
		);
	const source = stateGenerationSource(project, { clip, frame });
	const view = source?.views.find((entry) => entry.direction === direction);
	if (!view) throw new AgentError(`No saved body frame faces ${direction} there.`, 'invalid');
	const reference =
		args.referenceZip === undefined
			? undefined
			: await referenceFromZip(args.referenceZip, STATE_REFERENCE_FIT, undefined, signal);
	return {
		...base,
		spec: { kind: 'pose', first: view.image, last: reference?.base64 },
		text: prompt,
		accept: keep
	};
}

export type EnhanceFailure = {
	outcome: 'rejected' | 'failed' | 'unknown';
	reason: string;
	returned?: string;
};

export type EnhanceRecovery = {
	returnedText?: string;
	returnedTextOmitted?: true;
	shortenedText?: string;
};

/** Keep replies that might fit in MCP. Delivery accounts for the actual response envelope. */
export function enhanceRecovery(plan: EnhancePlan, returned: string): EnhanceRecovery {
	const shortenedText = plan.shorten(returned) || undefined;
	// MCP wraps the tool JSON in a text content entry, so escaped characters count twice.
	const fits =
		new TextEncoder().encode(JSON.stringify(JSON.stringify(returned))).byteLength <=
		MAX_MCP_RESULT_BYTES;
	return fits
		? { returnedText: returned, shortenedText }
		: { returnedTextOmitted: true, shortenedText };
}

/** How a failed call ended, in Studio's words: an answer the field cannot keep (charged), a request PixelLab refused
 *  (not charged), or a lost answer that may have been charged and must never be resent. */
export function enhanceFailure(error: unknown, path: string): EnhanceFailure {
	const reason = displayMessage(enhanceErrorMessage(error));
	if (error instanceof EnhanceTooLong) return { outcome: 'rejected', reason, returned: error.text };
	if (error instanceof EnhanceEmpty) return { outcome: 'rejected', reason };
	if (error instanceof ApiError && paidRequestRejected(path, error.status, error.body))
		return { outcome: 'failed', reason };
	return { outcome: 'unknown', reason };
}
