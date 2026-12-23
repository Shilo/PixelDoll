import type { WhisperKey } from 'whisper-i18n/svelte';
import { app } from '../../../lib/app.svelte.ts';
import { approxUsd } from '../../../lib/pixellab/plans.ts';
import { englishMessage } from '../../../lib/report/english.ts';
import { ITEM_FIT_ROUTES } from '../../itemFitRoutes.ts';
import { ITEM_FIXES, type ItemFix } from '../../itemFix.ts';
import { EST } from '../../movePricing.ts';
import {
	MODEL_NAMES,
	pickerOption,
	type ModelName,
	type Picker
} from '../../modelPickerOptions.ts';
import type { Json } from '../contract.ts';
import { studioOnlyFor } from '../studioOnly.ts';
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

/** A Try On model choice, described for several looks as in Studio's New looks picker. */
export function tryOnModelChoice(id: string) {
	const choice = modelChoice('itemStanding', id);
	if (id === 'pro')
		return { ...choice, tradeoff: english('modelPicker.itemStanding.proLooksLimit') };
	if (id === 'pro-flash')
		return {
			...choice,
			bestFor: english('modelPicker.itemStanding.flashLooksDetail'),
			tradeoff: english('modelPicker.itemStanding.flashLooksLimit')
		};
	return choice;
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

/** Studio's Repair and Redraw choices for frames an item already has, in the catalog's language. */
export function itemFixChoice(fix: ItemFix) {
	return fix === 'redraw'
		? {
				id: fix,
				model: MODEL_NAMES.pro,
				label: english('itemPane.redrawFeature'),
				bestFor: english('itemPane.redrawHelp'),
				tradeoff:
					'The result always waits for review: review_item_fix, then accept_item_fix after the user agrees.'
			}
		: {
				id: fix,
				model: MODEL_NAMES.inpaintV3,
				label: english('itemPane.repairFeature'),
				bestFor: english('itemPane.repairHelp'),
				tradeoff:
					'Cannot change the design, so a wrong shape or grip stays. A repair with visual issues waits for review: review_item_fix, then accept_item_fix or delete_result.'
			};
}

const variantModels: Record<string, ModelName> = {
	'/edit-animation-v2': 'pro',
	'/edit-image-pro-flash': 'proFlash',
	'/inpaint-v3': 'inpaintV3'
};

const workflows = {
	character:
		'Create a new base body. Omit model for V3, the default for consistent views; Pro, Pro Flash and Standard are priced alternatives that end in the same V3 registration.',
	setup:
		'Register the existing standing artwork and measure missing joints for future pose-guided work. Use create_character when you need new body artwork.',
	item: 'Draw a new wardrobe item on Standing and compatible one-frame clips. PixelDoll selects the route for this character and item. Use pose_equipment to fill its frames on an existing Move.',
	move: 'Animate or redraw the body. Omit model to use the saved Move route or Studio default when compatible. Describe the body motion only and never name worn or held items (sword, bow, cape): the move would paint them into the body. Pose wardrobe items separately with pose_equipment.',
	equipment:
		'Fit a saved item to an existing body Move. Studio selects eligible routes for missing coverage and retains verified batches. To fix frames that already exist, pass fix (repair or redraw) and the facings in directions.',
	variation:
		'Generate Try On previews before fitting a whole item. Every model draws several looks per request; automatic uses the most reliable one. Review and select one before finishing. For a single item, use create_item.',
	variationFinish:
		'Fit the selected Try On preview to remaining standing views. If it is free to keep, use accept_try_on_look.',
	state:
		'Draw a new State (a one-frame pose or expression) by editing a saved frame. capture_state is different: it copies an existing frame for free. The result waits for review: review_new_state, then accept_new_state or delete_result.',
	appearance:
		'Redraw the body (such as in underwear, for paper dolling) or a saved item as a new copy; the original stays. The result waits for review: review_appearance_edit, then accept_appearance_edit or delete_result.',
	stateFit:
		'Measure the joints of a saved generated State, as Studio does when it saves one, so worn items that follow a joint show on it and line up with the body. It saves the joints when the checks finish; there is nothing to review.',
	stow: 'Draw how a held item looks put away on the back (Studio: Sheathed look), in each direction the character is drawn in. Exports and Play then show it while the character is stowed; without one the item hides while stowed. It saves when the request finishes; there is nothing to review.'
} satisfies Record<Kind, string>;

/** Approximate USD beside a generation count, with its basis. An unknown plan gets no number. `checks` counts the joint
 *  checks included in `generations`, which USD credits bill at their own rate. */
export function accountUsd(generations: number, checks = 0) {
	const quote = approxUsd(generations, app.balance, checks);
	return quote
		? { usd: quote.usd, usdBasis: quote.basis }
		: { usd: undefined, usdBasis: 'unknown' as const };
}

/** The account's approximate USD as JSON fields under `key`, omitting the number when the plan is unknown. */
export function usdFields(generations: number, key: 'approxUsd' | 'approxMaxUsd', checks = 0) {
	const { usd, usdBasis } = accountUsd(generations, checks);
	return { ...(usd !== undefined && { [key]: usd }), usdBasis };
}

/** Where a resolved model came from, so an agent can tell a user preference from a route PixelDoll picked. */
export type DefaultSource =
	| 'explicit'
	| 'settings'
	| 'stateSettings'
	| 'retained'
	| 'sourceFallback'
	| 'bodyFallback'
	| 'automatic'
	| 'characterDefault'
	| 'appearance'
	| 'importedMotion';
const defaultReasons: Record<DefaultSource, string> = {
	explicit: 'The request chose this model.',
	settings: 'The default from Studio Settings for Moves (Skeleton V3 unless the user changed it).',
	stateSettings:
		'The default from Studio Settings for States (Pro unless the user changed it). Pro keeps the pose most consistent across views.',
	retained: 'Keeps the route this saved Move already uses in these directions.',
	sourceFallback:
		'The first model that fits the saved starting pose, its motion and the kept frame count.',
	bodyFallback:
		'The default from Studio Settings for Moves, Skeleton V3, needs a humanoid body. This is PixMiniMax, which draws animal moves best, or V3 when the plan or the saved frame count needs it.',
	automatic:
		'The Try On default. Automatic uses Inpaint V3, the most reliable route for several looks, or Pro when Inpaint V3 does not fit the frame or plan.',
	characterDefault:
		'V3 is the default: it keeps the character looking the same from every angle, which moves, items and the skeleton rig rely on.',
	appearance:
		'Studio’s default for edited copies: Pro, the only model that also takes a reference image.',
	importedMotion: 'Studio’s Use motion draws the body on the imported poses with Skeleton V3.'
};

export type ModelSelectionInput = {
	eligible: boolean;
	/** Each model that runs, in order, with its role in this job. */
	steps: { model: string; role: string }[];
	defaultSource: DefaultSource;
	/** The job facts the choice was checked against, plus `job`, a short phrase for the summary. */
	fit: { job: string } & { [key: string]: Json };
	reason?: string;
	/** The nearest eligible choice and the exact arguments to retry with. */
	correction?: { text: string; retry: { [key: string]: Json } } & { [key: string]: Json };
};

/** The resolved choice in machine-readable form, with one sentence for people. */
export function modelSelection({
	eligible,
	steps,
	defaultSource,
	fit,
	reason,
	correction
}: ModelSelectionInput) {
	const models = [...new Set(steps.map(({ model }) => model))];
	return {
		eligible,
		resolvedModels: models,
		steps,
		default: { source: defaultSource, reason: defaultReasons[defaultSource] },
		fit,
		...(reason !== undefined && { ineligibleReason: reason }),
		...(correction && { correction }),
		summary: eligible
			? `${models.join(' + ')} for ${fit.job}. ${defaultReasons[defaultSource]}`
			: `${reason ?? 'This choice does not fit the job.'} ${correction?.text ?? ''}`.trim()
	};
}

/** The request's own arguments with a corrected choice, as a dry run to price before any paid start. */
export function retryArgs(args: Record<string, unknown>, changes: Record<string, Json>) {
	const { dryRun: _dryRun, requestId: _requestId, expectedQuote: _quote, ...rest } = args;
	return { ...(rest as Record<string, Json>), ...changes, dryRun: true };
}

/** The route a Try On endpoint resolves to, as selection steps. */
export function variationSteps(endpoint: string | undefined) {
	const resolved = endpoint === undefined ? undefined : variantModels[endpoint];
	return resolved
		? [
				{
					model: MODEL_NAMES[resolved],
					role:
						resolved === 'inpaintV3'
							? 'Draws several preview looks together on one grid.'
							: 'Draws the preview looks on the standing view.'
				}
			]
		: [];
}

export interface ModelGuidanceInputs {
	modelOptions?: Json;
	modelFitRoutes?: Json;
	moveMotionModel?: 'pixminimax' | 'skeleton-v3';
	modelSelection?: ReturnType<typeof modelSelection>;
	/** Set when the dry run read PixelLab (free GET requests) to verify linked artwork. */
	remoteVerification?: string;
}

// Options carry generations; add the account's approximate price beside each one.
function pricedOptions(options: Json) {
	if (!Array.isArray(options)) return options;
	return options.map((option) =>
		option && typeof option === 'object' && !Array.isArray(option)
			? {
					...option,
					...(typeof option.generations === 'number' &&
						usdFields(
							option.generations,
							'approxMaxUsd',
							typeof option.jointChecks === 'number' ? option.jointChecks : 0
						))
				}
			: option
	);
}

/** Display context only. Keep it out of the price, quote hash and receipt. */
export function modelGuidance(
	kind: Kind,
	price: Record<string, Json>,
	perCallApproval: boolean,
	{
		modelOptions,
		modelFitRoutes,
		moveMotionModel,
		modelSelection: selection,
		remoteVerification
	}: ModelGuidanceInputs
) {
	const studioOnly = studioOnlyFor(kind);
	const base = {
		intent: workflows[kind],
		approval: perCallApproval
			? 'Approve each paid call in PixelDoll.'
			: 'The start uses an approved budget or asks for approval in PixelDoll.',
		dryRun: {
			submitsGeneration: false,
			remoteVerification: remoteVerification ?? null,
			text: `This dry run submitted no generation and spent no credits.${remoteVerification ? ` ${remoteVerification}` : ''}`
		},
		...(studioOnly.length && { studioOnly }),
		...(selection && { selection }),
		...(modelOptions !== undefined && { options: pricedOptions(modelOptions) })
	};
	switch (kind) {
		case 'character':
			return {
				...base,
				choice: modelChoice('character', typeof price.model === 'string' ? price.model : 'v3')
			};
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
			return {
				...base,
				routes: ITEM_FIXES.some((fix) => fix === price.fix)
					? [itemFixChoice(price.fix as ItemFix)]
					: fitGuidance(price.methods)
			};
		case 'variation': {
			const resolved =
				typeof price.endpoint === 'string' ? variantModels[price.endpoint] : undefined;
			return {
				...base,
				...(typeof price.model === 'string' && { choice: tryOnModelChoice(price.model) }),
				...(resolved && {
					resolvedModel: MODEL_NAMES[resolved],
					...(resolved === 'inpaintV3' && {
						bestFor:
							'Draw several preview looks together on one grid. The previews still need review and fitting.'
					})
				})
			};
		}
		case 'state':
			return {
				...base,
				...(typeof price.model === 'string' && { choice: modelChoice('state', price.model) }),
				joints: price.jointsAfterReview
					? 'Joint fitting is included in this quote and starts after explicit keep, while its approval covers it.'
					: price.jointsFit === false
						? 'A four-legged body is not measured. Worn items stay hidden on the State until pose_equipment draws them for it.'
						: 'Use fit_state_joints to measure missing joints on a saved State so joint-following items show.'
			};
		case 'stateFit':
			return {
				...base,
				routes: [
					{
						model: 'Estimate Skeleton',
						bestFor:
							'Measures the body joints on each drawn facing of the State, the same check Studio runs when it saves a State.'
					}
				],
				purpose:
					'Worn items that follow a joint (set_item_follow) and have no frames for this State then show on it, moved with its joints so they line up with the body.',
				cost: `${EST} generations per facing that needs a check. Checks that already finished are reused at no charge; a stopped check is never resent, and its facing stays without joints.`,
				alternative:
					'Skip it: nothing is charged, and worn items without frames for this State stay hidden on it until its joints are measured (here later, or from Moves in Studio). Items with their own frames on the State are not affected.'
			};
		case 'stow':
			return {
				...base,
				routes: [
					{
						model: MODEL_NAMES.proFlash,
						bestFor:
							'Draws the whole item once, upright, from its held art. PixelDoll then places that one drawing on the back in every direction.'
					}
				],
				cost: 'One request, priced by its size, whatever the number of views. It is never resent automatically.',
				after:
					'Studio flags views that look off (loose parts, length or colors differ, cut off at the frame); flagged views still show. Check with render_frames stowed true and inspect_item. Fix a view for free with read_frame_pixels and edit_frame_pixels layer stow on the Standing frame, or draw the whole look again with fix redraw (paid; it replaces every view).',
				alternative:
					'Skip it: nothing is charged, and the item hides while the character is stowed.'
			};
		case 'appearance':
			return {
				...base,
				...(typeof price.model === 'string' && { choice: modelChoice('look', price.model) }),
				copy: 'Keeping it saves a new character (from the body) or item. A new character starts with Standing views only: add moves, set up its rig and fit items after.'
			};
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
