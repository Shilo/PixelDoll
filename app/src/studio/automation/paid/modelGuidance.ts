import type { WhisperKey } from 'svelte-whisper';
import { englishMessage } from '../../../lib/report/english.ts';
import { ITEM_FIT_ROUTES } from '../../itemFitRoutes.ts';
import {
	MODEL_NAMES,
	pickerOption,
	type ModelName,
	type Picker
} from '../../modelPickerOptions.ts';
import type { Json } from '../contract.ts';
import type { Kind } from './ledger.ts';

// The same descriptions shown to the user in Studio, in the MCP catalog's language.
function english(key: WhisperKey) {
	const value = englishMessage({ key });
	if (value === undefined) throw new Error(`Missing model guidance: ${key}`);
	return value;
}

export function modelChoice(picker: Picker, id: string) {
	const option = pickerOption(picker, id);
	if (!option) throw new Error(`Unknown model choice: ${picker}/${id}`);
	return {
		id,
		model: option.model === 'automatic' ? 'Automatic' : MODEL_NAMES[option.model],
		label: english(option.label),
		bestFor: english(option.detail),
		tradeoff: english(option.con),
		recommended: option.recommended === true
	};
}

function fitGuidance(methods: Json | undefined) {
	if (!Array.isArray(methods)) return [];
	return methods.flatMap((id) => {
		if (typeof id !== 'string' || !Object.hasOwn(ITEM_FIT_ROUTES, id)) return [];
		const route = ITEM_FIT_ROUTES[id as keyof typeof ITEM_FIT_ROUTES];
		return [
			{
				id,
				model: MODEL_NAMES[route.model],
				bestFor: english(route.detail),
				tradeoff: english(route.con),
				...((id === 'measure-and-reuse' || id === 'measure-and-redraw') && {
					measurement: 'Estimate Skeleton measures missing body joints before fitting.'
				})
			}
		];
	});
}

const variantModels: Record<string, ModelName> = {
	'/edit-animation-v2': 'pro',
	'/edit-image-pro-flash': 'proFlash',
	'/inpaint-v3': 'inpaintV3'
};

const workflows = {
	character:
		'Create a new base body. This tool uses Character V3 for consistent views; other character drawing models are available in Studio.',
	setup:
		'Register the existing standing artwork and measure missing joints for future pose-guided work. Use create_character when you need new body artwork.',
	item: 'Draw a new wardrobe item on Standing and compatible one-frame clips. PixelDoll selects the route for this character and item. Use pose_equipment to fill its frames on an existing Move.',
	move: 'Animate or redraw the body. Omit model to use the saved Move route or Studio default when compatible. Pose wardrobe items separately.',
	equipment:
		'Fit a saved item to an existing body Move. Studio selects eligible routes for missing coverage and retains verified batches.',
	variation:
		'Generate Try On previews before fitting a whole item. Use automatic for multiple looks; review and select one before finishing.',
	variationFinish:
		'Fit the selected Try On preview to remaining standing views. If it is free to keep, use accept_try_on_candidate.'
} satisfies Record<Kind, string>;

export interface ModelGuidanceInputs {
	modelOptions?: Json;
	modelFitRoutes?: Json;
	moveMotionModel?: 'pixminimax' | 'skeleton-v3';
}

/** Display context only. Keep it out of the price, quote hash and receipt. */
export function modelGuidance(
	kind: Kind,
	price: Record<string, Json>,
	perCallApproval: boolean,
	{ modelOptions, modelFitRoutes, moveMotionModel }: ModelGuidanceInputs
) {
	const base = {
		intent: workflows[kind],
		approval: perCallApproval
			? 'Approve each paid call in PixelDoll.'
			: 'Approve a budget in PixelDoll before starting paid work.',
		...(modelOptions !== undefined && { options: modelOptions })
	};
	switch (kind) {
		case 'character':
			return { ...base, choice: modelChoice('character', 'v3') };
		case 'setup':
			return {
				...base,
				routes: [
					{
						model: MODEL_NAMES.v3,
						bestFor: 'Register the saved standing views as a managed character.'
					},
					...(price.reconnect !== true && price.framesForMeasurement !== 0
						? [
								{
									model: 'Estimate Skeleton',
									bestFor:
										'Measure joints on source frames where a completed check cannot be reused.'
								}
							]
						: [])
				]
			};
		case 'item':
			return {
				...base,
				...(typeof price.model === 'string' && {
					choice: modelChoice('itemStanding', price.model)
				}),
				...(modelFitRoutes && { fit: fitGuidance(modelFitRoutes) })
			};
		case 'move':
			return {
				...base,
				...(typeof price.model === 'string' && { choice: modelChoice('move', price.model) }),
				...(moveMotionModel && {
					motion: {
						...modelChoice('move', moveMotionModel),
						role: 'This plan generates source motion with this model before the Skeleton V3 render.'
					}
				}),
				jointChecks:
					'Estimate Skeleton measures output joints and, where needed, joints in the starting artwork.'
			};
		case 'equipment':
			return { ...base, routes: fitGuidance(price.methods) };
		case 'variation': {
			const resolved =
				typeof price.endpoint === 'string' ? variantModels[price.endpoint] : undefined;
			return {
				...base,
				...(typeof price.model === 'string' && {
					choice: modelChoice('itemStanding', price.model)
				}),
				...(resolved && {
					resolvedModel: MODEL_NAMES[resolved],
					...(resolved === 'inpaintV3' && {
						bestFor:
							'Draw several preview looks together on one grid. The previews still need review and fitting.'
					})
				})
			};
		}
		case 'variationFinish':
			return {
				...base,
				routes: [
					{
						model: MODEL_NAMES.pro,
						bestFor: 'Carry the selected preview design into the missing standing views.'
					}
				]
			};
	}
}
