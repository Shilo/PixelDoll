import { app } from '../../../lib/app.svelte.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { pngSize } from '../../../lib/image/png.ts';
import { referenceKey } from '../../../lib/image/chroma.ts';
import { recolor, SWATCHES } from '../../../lib/dress/dress.ts';
import {
	padOf,
	itemSheetLayout,
	standingItemModels,
	type StandingItemModel
} from '../../../lib/items/items.ts';
import { itemMoveFrame } from '../../../lib/items/move-frame.ts';
import {
	readReference,
	REFERENCE_MAX_MB,
	referenceFile,
	type ReferenceSize
} from '../../../lib/image/reference.ts';
import { opaqueBox } from '../../../lib/rig/normalize.ts';
import { DEFAULT_MOVE, type DirectionName } from '../../../lib/rig/rig.ts';
import { frameFacts, makeRoom, reframeCharacter, standingRoom } from '../../../lib/rig/reframe.ts';
import { clipKind } from '../../../lib/runtime/timeline.js';
import { rigReady, setupRedoMoves } from '../../../lib/rig/setup.ts';
import {
	loadProject,
	ProjectNotFoundError,
	readStoredImage,
	type StoredProject
} from '../../../lib/store/project.ts';
import * as db from '../../../lib/store/db.ts';
import type { Item, Manifest, Project } from '../../../lib/store/manifest.ts';
import { unzip } from '../../../lib/store/zip.ts';
import { LocalizedError, message, PreflightWarning, type Message } from '../../../lib/message.ts';
import { englishMessage } from '../../../lib/report/english.ts';
import { handSide } from '../../../lib/compose/compose.ts';
import { MOVE_TEMPLATES } from '../../../lib/pixellab/routes.ts';
import { captureSubmitCredential } from '../../../lib/pixellab/queue.ts';
import { moveLooks } from '../../appearanceDescription.ts';
import {
	autoFrame,
	BODY_TYPES,
	bodyTypeOf,
	characterReference,
	draftErrors,
	facingOf,
	freshSeed,
	HUMANOID_TRAITS,
	MODEL_IDS,
	newCharacterDraft,
	type CharacterDraft,
	type CharacterModel,
	type Mirrors,
	setPreset,
	styleOf,
	TRAITS,
	TRAIT_KEYS,
	writeBodyType,
	writeDetails,
	writeNudeBase,
	writeTrait
} from '../../characterConfig.ts';
import { clipNameId } from '../../clipName.ts';
import { importedMotionOffer } from '../../importedMotion.ts';
import {
	bodyMoveIssue,
	itemMoveOffer,
	moveMinimumTier,
	movePreflightWarnings,
	partialMoveFrameIssue,
	reservedMove,
	stateHoldsMoveName,
	type CreateSpec,
	type MoveSpec
} from '../../create.ts';
import {
	moveModels,
	openingCreationSettings,
	resolveMoveFramePreference
} from '../../creationSettings.ts';
import { quickFitOffer, quotedItemOffer } from '../../itemFitLabels.ts';
import { ITEM_FIXES, itemFixSpec, type ItemFix } from '../../itemFix.ts';
import { reviewItemStanding } from '../../../lib/items/run.ts';
import { itemRoute, newItemSpec, standingCoverage, type NewItemInput } from '../../itemRoute.ts';
import {
	defaultMoveFrameCount,
	moveFrameCounts,
	characterActionTemplate,
	gaitTemplate,
	type MoveFrameReferences,
	moveTemplatePrompt,
	templateLoops,
	type MoveAnimationModel
} from '../../moveAnimationOptions.ts';
import {
	dirsToCheckStart,
	estimate,
	extendable,
	fixedPoses,
	genDirs,
	itemFitEstimate,
	isAuthoredAction,
	itemJointChecks,
	moveEstimate,
	moveFrames,
	moveTemplate,
	pricesOnRegisteredCanvas,
	STANDING_REGISTRATION_GENS,
	partialMoveTemplateIssue,
	automaticMoveModel,
	presetNeedsDescription,
	humanoidBody,
	moveModelFitsBody,
	redrawModelFitsSource,
	retainedTemplateRoutes,
	characterMoveActions,
	savedRigAction
} from '../../movePricing.ts';
import {
	moveReferenceView,
	moveSourceMatches,
	moveSourceMissingViews,
	moveStartImages,
	resolveMoveSource,
	savedReplacementSource,
	type MoveSourceSelection
} from '../../moveSource.ts';
import {
	itemNameFrom,
	itemReferenceFile,
	moveName,
	nameFrom,
	namesOffHandItem
} from '../../model.ts';
import { managedMoveAccess } from '../../pixelLabCharacterLink.ts';
import {
	actionModels,
	actionWarningKey,
	describedAction,
	presetFallbackModel,
	savedTemplateClip
} from '../../moveActions.ts';
import { standingRegistrationPlan, standingRegistrationSeed } from '../../moveRegistration.ts';
import { promptSuggestions } from '../../promptSuggestions.svelte.ts';
import { moveRigVersion } from '../../replaceMove.ts';
import { currentItemDrawing } from '../../settingsDefaults.svelte.ts';
import {
	itemFixChoice,
	modelChoice,
	modelSelection,
	retryArgs,
	type DefaultSource,
	type ModelGuidanceInputs,
	type ModelSelectionInput
} from './modelGuidance.ts';
import { MODEL_NAMES } from '../../modelPickerOptions.ts';
import { chainedPurpose } from './quote.ts';
import { stoppedSetupRefusal } from './setupStopped.ts';
import { categories, slotDef, slotLabelMessage } from '../../slots.ts';
import {
	adjustCharacter,
	doc,
	frameEditsBlocked,
	flushSave,
	paidItemCompletion,
	moveWorkBlock,
	moving,
	pendingMoves,
	settingUp,
	setupWorkBlock,
	startCreate,
	startItem,
	startMove
} from '../../state.svelte.ts';
import {
	AgentError,
	NotConnectedError,
	checkAbort,
	isEditableCharacter,
	MoveAdmissionError,
	notOpenCharacter,
	readOnlyDemo,
	requireSlotIn,
	WorkAdmissionError,
	type Json
} from '../contract.ts';
import { coverageGaps, remakeReason } from '../coverageGaps.ts';
import type { Kind, Receipt } from './ledger.ts';

type Args = Record<string, unknown>;
type Start = {
	receipt: Receipt;
	revision: number;
	setTarget: (id: string) => Promise<void>;
};

export interface Plan {
	kind: Kind;
	name: string;
	purpose: Message;
	approvalDetails?: readonly (Message | string)[];
	characterId: string;
	moveId?: string;
	targetId?: string;
	maximum: number;
	/** Joint checks included in maximum: USD credits bill them at their own rate (approxUsd). */
	checks: number;
	tier: number;
	price: Record<string, Json>;
	/** Inputs that decide the paid work beyond its price. The quote hashes them with the price. */
	binding: unknown;
	admit?: () => void;
	start: (start: Start) => Promise<void>;
	/** A move or pose: the Moves it runs, queued behind running move work as Studio queues them. */
	moveSpecs?: (activityId: string) => MoveSpec[];
}

/** unacceptedWarnings: the plan is priced but needs acceptWarnings before it can start. */
export type Planned = (
	{ plan: Plan; unacceptedWarnings?: boolean } | { blocked: Record<string, Json> }
) &
	ModelGuidanceInputs;
export const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const warningsOf = (warnings: PreflightWarning[]) =>
	warnings.map((warning) => ({ id: warning.id, text: warning.message }));
export const changed = () =>
	new AgentError('The character or price changed. Review a new dry run.', 'busy');

/** The files of an approved intake ZIP, checked against its checksum before it is unzipped. */
async function intakeZipEntries(input: unknown, signal: AbortSignal) {
	const { fileName, archiveSha256 } = input as { fileName: string; archiveSha256: string };
	if (!/^[0-9a-f]{64}$/.test(archiveSha256))
		throw new AgentError('archiveSha256 must be a 64-character lowercase hexadecimal checksum.');
	const { readAgentZip } = await import('../../../desktop/agentFolder.ts');
	const { file } = await readAgentZip(fileName, signal);
	const bytes = new Uint8Array(await file.arrayBuffer());
	checkAbort(signal);
	if ((await sha256(bytes)) !== archiveSha256)
		throw new AgentError('The ZIP changed. Check the file and its checksum.', 'not_ready');
	checkAbort(signal);
	return unzip(bytes);
}

/** The one reference.png of an approved intake ZIP, checked against its checksum and size before it is decoded. `limit`:
 *  the largest PNG side the model takes, when it has one. */
export async function referenceZipFile(
	input: unknown,
	limit: number | undefined,
	signal: AbortSignal
) {
	const entries = await intakeZipEntries(input, signal);
	const png = entries.get('reference.png');
	if (entries.size !== 1 || !png)
		throw new AgentError('The ZIP must contain one file named reference.png at its root.');
	if (png.byteLength > REFERENCE_MAX_MB * 1024 * 1024)
		throw new AgentError(`Use a reference PNG no larger than ${REFERENCE_MAX_MB} MB.`);
	const dimensions = pngSize(png);
	if (!dimensions?.w || !dimensions.h) throw new AgentError('reference.png is not a valid PNG.');
	if (limit !== undefined && Math.max(dimensions.w, dimensions.h) > limit)
		throw new AgentError(`Use a valid reference PNG no larger than ${limit} × ${limit} px.`);
	checkAbort(signal);
	return new File([png as Uint8Array<ArrayBuffer>], 'reference.png', { type: 'image/png' });
}

/** add_move frameZip: Studio's start and end frames "from device", as start/<direction>.png and end/<direction>.png in
 *  an approved intake ZIP. Each is checked as Studio checks a picked frame: a PNG of the exact frame size with visible art
 *  and transparency. */
export async function moveFrameZip(
	input: unknown,
	manifest: Manifest,
	dirs: readonly DirectionName[],
	signal: AbortSignal
): Promise<MoveFrameReferences> {
	const entries = await intakeZipEntries(input, signal);
	const frames: MoveFrameReferences = {};
	for (const [path, png] of entries) {
		const [, kind, direction] = /^(start|end)\/([a-z-]+)\.png$/.exec(path) ?? [];
		const dir = dirs.find((candidate) => candidate === direction);
		if (!kind || !dir)
			throw new AgentError(
				`${path}: name each frame start/<direction>.png or end/<direction>.png for a direction this Move draws (${dirs.join(', ')}).`
			);
		let picked;
		try {
			picked = await readReference(
				new File([png as Uint8Array<ArrayBuffer>], path, { type: 'image/png' }),
				{ width: manifest.rig.cell.w, height: manifest.rig.cell.h },
				false,
				true
			);
		} catch (error) {
			if (!(error instanceof LocalizedError)) throw error;
			throw new AgentError(`${path}: ${error.message}`);
		}
		checkAbort(signal);
		const { width, height, base64 } = picked;
		frames[dir] = { ...frames[dir], [kind]: { width, height, base64 } };
	}
	if (!Object.keys(frames).length)
		throw new AgentError('The frame ZIP has no start/<direction>.png or end/<direction>.png.');
	return frames;
}

/** reference.png from a ZIP in the approved intake folder, fitted to `fit` as Studio's reference picker does. */
export async function referenceFromZip(
	input: unknown,
	fit: ReferenceSize,
	limit: number | undefined,
	signal: AbortSignal
) {
	const reference = await readReference(await referenceZipFile(input, limit, signal), fit, false);
	checkAbort(signal);
	return reference;
}

const CHARACTER_STEPS: Record<CharacterModel, string> = {
	v3: 'Draws the standing views and registers them as a V3 character.',
	pro: 'Draws the standing views.',
	'pro-flash': 'Draws the standing views.',
	standard: 'Draws all eight standing views in standard mode.'
};

/** Studio's New character form filled from create_character's options: custom facings and mirrors, camera, frame and
 *  seed, body, underwear, traits and details. draftErrors checks the result. */
export function characterDraft(args: Args, details: string) {
	const draft = newCharacterDraft();
	setPreset(draft, String(args.directions ?? 'eight'));
	if (args.facings !== undefined) {
		if (args.directions !== undefined)
			throw new AgentError('Use either directions (a preset) or facings, not both.');
		draft.selected = [...(args.facings as DirectionName[])];
		draft.mirrors = { ...(args.mirrors as Mirrors | undefined) };
		if (Object.keys(draft.mirrors).some((facing) => !draft.selected.includes(facing as never)))
			throw new AgentError('Each mirrors key must be one of facings.');
	} else if (args.mirrors !== undefined) throw new AgentError('mirrors needs facings.');
	if (typeof args.camera === 'string') draft.view = args.camera as CharacterDraft['view'];
	if (typeof args.frameSize === 'number') {
		draft.auto = false;
		draft.frame = args.frameSize;
	}
	if (typeof args.seed === 'number') draft.seed = String(args.seed);
	if (typeof args.bodySize === 'number') draft.body = args.bodySize;
	if (args.body !== undefined && !BODY_TYPES.some((type) => type === args.body))
		throw new AgentError(`Choose a body: ${BODY_TYPES.join(', ')}.`);
	const fourLegged = args.body === 'four-legged';
	if (fourLegged && args.underwear !== undefined)
		throw new AgentError('underwear applies to a humanoid body only.');
	if (args.underwear === false) writeNudeBase(draft, true);
	if (fourLegged) writeBodyType(draft, 'four-legged');
	for (const [trait, value] of Object.entries(args.traits ?? {})) {
		const key = TRAIT_KEYS.find((key) => key === trait);
		if (!key) throw new AgentError(`Unknown character trait "${trait}".`);
		if (fourLegged && HUMANOID_TRAITS.includes(key))
			throw new AgentError(`The "${trait}" trait applies to a humanoid body only.`);
		const option = TRAITS[key].options.find(
			(option) => option.toLowerCase() === text(value).toLowerCase()
		);
		if (!option) throw new AgentError(`Choose a supported value for "${trait}".`);
		writeTrait(draft, key, option);
	}
	writeDetails(draft, details);
	return draft;
}

export async function characterPlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const details = text(args.details);
	if (!details) throw new AgentError('Describe the character first.');
	if (args.model !== undefined && !MODEL_IDS.some((id) => id === args.model))
		throw new AgentError(`Choose a character model: ${MODEL_IDS.join(', ')}.`);
	const model = MODEL_IDS.find((id) => id === args.model) ?? 'v3';
	const draft = characterDraft(args, details);
	const seed = typeof args.seed === 'number' ? args.seed : undefined;
	const frame = draft.auto ? autoFrame(draft.body ?? 0) : (draft.frame ?? 0);
	if (args.referenceZip !== undefined) {
		draft.reference = await referenceFromZip(
			args.referenceZip,
			{ width: frame, height: frame },
			characterReference.v3.max,
			signal
		);
	}
	const reference = draft.reference;
	// Prices and checks one drawing model for this exact character, as Studio's New character form would submit it.
	const evaluate = (option: CharacterModel) => {
		const issues = draftErrors({ ...draft, model: option });
		const warnings = warningsOf(issues.filter((issue) => issue instanceof PreflightWarning));
		const errors = issues
			.filter((issue) => !(issue instanceof PreflightWarning))
			.map((issue) => issue.message);
		const spec: CreateSpec = {
			name: text(args.name) || nameFrom(details),
			description: draft.prompt,
			exactPrompt: true,
			size: draft.body ?? 0,
			frame,
			view: draft.view,
			directions: facingOf(draft),
			seed: seed ?? freshSeed(),
			acceptedWarnings: warnings.map(({ id }) => id),
			...bodyTypeOf(draft),
			...styleOf({ model: option })
		};
		if (reference) {
			const { base64, width, height } = reference;
			spec.reference = { base64, width, height };
		}
		return { option, spec, warnings, errors, quote: estimate(spec) };
	};
	const chosen = evaluate(model);
	const { spec, warnings, errors, quote } = chosen;
	const evaluated =
		args.dryRun === true || errors.length
			? MODEL_IDS.map((option) => (option === model ? chosen : evaluate(option)))
			: [];
	const modelOptions = evaluated.length
		? evaluated.map(({ option, errors, quote }) => ({
				...modelChoice('character', option),
				default: option === 'v3',
				eligible: !errors.length,
				...(errors.length
					? { ineligibleReason: errors.join(' ') }
					: { generations: quote.maxGens, retry: retryArgs(args, { model: option }) })
			}))
		: undefined;
	const nearest = errors.length
		? [...evaluated]
				.sort((a, b) => Number(b.option === 'v3') - Number(a.option === 'v3'))
				.find((entry) => !entry.errors.length)
		: undefined;
	const correction: ModelSelectionInput['correction'] = nearest && {
		text: `Retry as a dry run with ${modelChoice('character', nearest.option).model}.`,
		model: nearest.option,
		retry: retryArgs(args, { model: nearest.option })
	};
	const selection = modelSelection({
		eligible: !errors.length,
		steps: [
			{ model: modelChoice('character', model).model, role: CHARACTER_STEPS[model] },
			...(model === 'v3'
				? []
				: [
						{
							model: MODEL_NAMES.v3,
							role: 'Registers the drawn views as a V3 character, so moves and items work the same way.'
						}
					])
		],
		defaultSource: args.model === undefined ? 'characterDefault' : 'explicit',
		fit: {
			job: `a ${spec.size} px body in ${spec.directions.length} directions${reference ? ' from a reference' : ''}`,
			bodySize: spec.size,
			directions: spec.directions.length,
			reference: !!reference
		},
		...(errors.length > 0 && { reason: errors.join(' '), correction })
	});
	const price = {
		model,
		directions: spec.directions.map(({ id }) => id),
		frame,
		camera: draft.view,
		...(spec.bodyType && { body: spec.bodyType }),
		generations: quote.gens,
		maxGenerations: quote.maxGens,
		minutes: quote.minutes,
		...(reference && {
			reference: {
				width: reference.width,
				height: reference.height,
				...(reference.resizedFrom && { resizedFrom: { ...reference.resizedFrom } })
			}
		}),
		warnings,
		errors,
		...(correction && { correction })
	};
	if (errors.length) return { blocked: price, modelOptions, modelSelection: selection };
	return {
		modelOptions,
		modelSelection: selection,
		unacceptedWarnings: warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'character',
			name: spec.name,
			purpose: message('desktop.generationPurpose.character', { character: spec.name }),
			characterId: `rig-${crypto.randomUUID()}`,
			maximum: quote.maxGens,
			checks: 0,
			tier: 0,
			price,
			// A seed the user chose is part of the request; otherwise each run gets a fresh one.
			binding: { ...spec, seed: seed ?? null },
			start: ({ receipt }) =>
				startCreate({ ...spec, projectId: receipt.characterId, activityScope: receipt.activityId })
		}
	};
}

export async function characterTarget(args: Args) {
	const id = text(args.characterId);
	if (!id) throw new AgentError('Choose a saved, editable character.', 'not_found');
	if (!isEditableCharacter(id)) throw readOnlyDemo();
	await flushSave();
	return { id, ...(await loadProject(id)) };
}

const OFF_HAND_ITEM =
	'A bow or shield is held in the off hand (the left hand), but this slot is checked against the right hand, so it would likely fail its grip checks. Unless the user asked for the right hand, price it again with slot off_hand.';

/** The saved item a new one replaces once it is kept (Studio's Redraw): outfits follow it and the old one goes to Trash. */
function replacedItem(manifest: Manifest, id: unknown, slot: string) {
	if (id === undefined) return undefined;
	const item = manifest.items.find(
		(item) => item.id === id && item.id !== manifest.rig.baseItem && item.status === 'accepted'
	);
	if (!item)
		throw new AgentError(
			'replaces must be a saved item id from inspect_character with section items.',
			'not_found'
		);
	if (item.slot !== slot)
		throw new AgentError(`replaces needs the new item in the same slot: ${item.slot}.`);
	return item;
}

/** The picture a new item or new looks are drawn after, as New item takes it: a PNG from an approved ZIP, or a saved item
 *  as the Wardrobe shows it (`project` carries its colors). `max`: the frame it has to fit. */
export async function equipmentReference(
	{ referenceZip, referenceItem }: Args,
	project: Project,
	max: ReferenceSize,
	signal: AbortSignal
): Promise<{ file: File; source: string } | undefined> {
	if (referenceZip !== undefined && referenceItem !== undefined)
		throw new AgentError('Use either referenceZip or referenceItem, not both.');
	if (referenceZip !== undefined)
		return {
			file: await referenceZipFile(referenceZip, characterReference.v3.max, signal),
			source: 'zip'
		};
	if (referenceItem === undefined) return undefined;
	const { manifest } = project;
	const item = manifest.items.find(
		({ id }) => id === referenceItem && id !== manifest.rig.baseItem
	);
	if (!item) throw new AgentError('referenceItem must be a saved item id.', 'not_found');
	const file = await itemReferenceFile(project, item, max);
	if (!file) throw new AgentError('That item has no artwork to use as a reference.');
	return { file, source: item.id };
}

export async function itemPlan(
	args: Args,
	signal = new AbortController().signal
): Promise<Planned> {
	const { id, ...ctx } = await characterTarget(args);
	if (doc.id !== id) throw notOpenCharacter(id);
	const { manifest } = ctx.rec;
	const prompt = text(args.prompt);
	if (!prompt) throw new AgentError('Describe the item first.');
	const slot = text(args.slot);
	// A new item is drawn for a Wardrobe slot, never the base body.
	requireSlotIn(
		slot,
		categories(manifest).map(({ key }) => key)
	);
	// Studio's New item form: a color hint ends the prompt, and the model defaults to Settings.
	const color = text(args.color);
	if (color && !Object.hasOwn(SWATCHES, color))
		throw new AgentError(`Choose a color hint: ${Object.keys(SWATCHES).join(', ')}.`);
	const fullPrompt = `${prompt}${color ? `, ${color} colored` : ''}`;
	const explicitModel = args.model !== undefined;
	const requestedModel = explicitModel ? args.model : openingCreationSettings('items').model;
	if (!standingItemModels.some((option) => option === requestedModel))
		throw new AgentError(`Choose an item model: ${standingItemModels.join(', ')}.`);
	const input: NewItemInput = {
		slot,
		name: text(args.name) || itemNameFrom(prompt),
		prompt: fullPrompt,
		model: requestedModel as StandingItemModel
	};
	const replaced = replacedItem(manifest, args.replaces, slot);
	if (replaced) {
		input.supersedes = replaced.id;
		// Redraw keeps the route the old item was drawn with when it can.
		const route = replaced.drawnFor ? undefined : replaced.route;
		if (route === 'ea2-anchor') input.method = 'anchor';
		else if (route === 'skeleton-pose') input.method = 'skel';
	}
	const needsSetup = handSide(manifest, input.slot) && !rigReady(ctx.rec, false);
	const setup = needsSetup
		? await (await import('./setupPlan.ts')).setupRigPlan({ characterId: id }, signal, true)
		: undefined;
	if (setup && 'blocked' in setup) return setup;
	const prerequisite = setup?.plan;
	const route = () => {
		try {
			return itemRoute.plan(manifest.rig, ctx, input, !!prerequisite);
		} catch (error) {
			// Like Studio: a saved Pro Flash default that cannot draw this item falls back to automatic, and a redraw
			// whose old route is unavailable uses the automatic route.
			if (!explicitModel && input.model === 'pro-flash') input.model = 'automatic';
			else if (replaced && input.method) delete input.method;
			else throw error;
			return route();
		}
	};
	let quote = route();
	// Sized for the item's own canvas, as the New item form reads a picked image.
	const pad = padOf(slotDef(manifest, slot) ?? slot, quote.method, manifest.rig.cell);
	const max = {
		width: Math.min(256, manifest.rig.cell.w + 2 * pad),
		height: Math.min(256, manifest.rig.cell.h + 2 * pad)
	};
	const supplied = await equipmentReference(
		args,
		// A redraw keeps the original colors, which its prompt describes, like Studio's.
		replaced ? ctx.project : recolor(ctx.project, doc.variants),
		max,
		signal
	);
	let reference: Record<string, Json> | undefined;
	if (supplied) {
		const picked = await readReference(supplied.file, max, true);
		checkAbort(signal);
		const { base64, width, height } = picked;
		input.reference = { base64, width, height };
		if (picked.keyCollisions) input.key = referenceKey(fullPrompt, picked.keyCollisions);
		reference = {
			source: supplied.source,
			width,
			height
		};
		quote = route();
	}
	const { anims, dirs, clipDirs, standing } = standingCoverage(ctx);
	const moves = manifest.rig.animations.filter(
		(clip) => clipKind(clip) === 'move' && !anims.includes(clip.id)
	);
	const selected = Array.isArray(args.poseOn)
		? [...new Set(args.poseOn as string[])]
		: args.poseOn === 'all'
			? moves.map(({ id }) => id)
			: [];
	for (const moveId of selected)
		if (!moves.some(({ id }) => id === moveId))
			throw new AgentError('No saved Move "' + moveId + '" to fit.', 'not_found');
	const { gens, minimumTier, calls, cells, minutes, method, model, cell } = quote;
	const setupWarnings = prerequisite?.price.warnings as string[] | undefined;
	const poseIssues = [
		// Studio's New item hint: its grip checks expect the slot's own hand.
		...(handSide(manifest, input.slot) === 'right' && namesOffHandItem(prompt)
			? [OFF_HAND_ITEM]
			: []),
		...quote.poseIssues,
		...(setupWarnings ?? [])
	];
	const fitting = selected.length
		? newItemFitQuote(ctx, newItemSpec(ctx, input), method, selected)
		: undefined;
	const pricedMoves = fitting?.moves ?? [];
	const fitMaximum = +(fitting?.generations ?? 0).toFixed(2);
	const otherMoves = moves.filter(({ id }) => !pricedMoves.includes(id)).map(({ id }) => id);
	const maximum = +(gens + (prerequisite?.maximum ?? 0) + fitMaximum).toFixed(2);
	const tier = Math.max(minimumTier, prerequisite?.tier ?? 0, fitting?.tier ?? 0);
	const price = {
		calls,
		frames: cells,
		generations: maximum,
		minutes,
		minimumTier: tier,
		method,
		model,
		...(cell && { cell }),
		standingClip: standing!,
		...(color && { color }),
		...(reference && { reference }),
		...(replaced && { replaces: replaced.id }),
		directions: dirs,
		clipDirections: Object.fromEntries(anims.map((clip) => [clip, clipDirs?.[clip] ?? dirs])),
		...(poseIssues.length > 0 && { warnings: poseIssues }),
		...(prerequisite && {
			rigSetupFirst: {
				tool: 'setup_character_rig',
				generations: prerequisite.maximum,
				warnings: setupWarnings ?? []
			}
		}),
		...(fitMaximum > 0 && {
			itemsAfterReview: { moveIds: pricedMoves, generations: fitMaximum }
		}),
		...(fitting?.skipped.length && { skipped: fitting.skipped }),
		...(otherMoves.length > 0 && {
			posingNotIncluded: {
				moves: otherMoves,
				note: 'Fit these separately with pose_equipment after the Standing design is saved.'
			}
		})
	};
	const modelFitRoutes = quote.fitRoutes;
	const pricedInput = { ...input, method, model };
	const standingInputs = prerequisite
		? undefined
		: reviewItemStanding(ctx.rec, newItemSpec(ctx, pricedInput));
	return {
		modelFitRoutes,
		// Studio shows pose issues as a notice and still draws, so they need the user's review, not a refusal.
		unacceptedWarnings: poseIssues.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'item',
			characterId: id,
			name: input.name,
			purpose: chainedPurpose(
				message('desktop.generationPurpose.item', {
					character: manifest.name,
					item: input.name,
					slot: slotLabelMessage(manifest, input.slot)
				}),
				...(prerequisite ? [message('desktop.generationPurpose.rigFirst')] : []),
				...(fitMaximum > 0
					? [
							message('desktop.generationPurpose.movesAfterKeep', {
								moves: pricedMoves.map((id) => moveName(id, manifest.rig.animations))
							})
						]
					: [])
			),
			maximum,
			checks: prerequisite?.checks ?? 0,
			tier,
			price,
			// The requested model too: Studio's default comes from Settings, and the route resolves it.
			binding: {
				characterId: id,
				input: pricedInput,
				rig: manifest.rig,
				standingInputs,
				requestedModel,
				setup: prerequisite?.binding
			},
			admit: prerequisite?.admit,
			async start(start) {
				const { receipt, revision, setTarget } = start;
				let saved = ctx;
				let approvedStanding = standingInputs;
				const setupChanged = () =>
					new WorkAdmissionError('item_after_setup_changed', 'not_ready', '');
				if (prerequisite) {
					await prerequisite.start(start);
					saved = await loadProject(id, signal);
					if (saved.rec.setupReceipt !== receipt.activityId) return;
					try {
						const current = itemRoute.plan(saved.rec.manifest.rig, saved, input);
						const currentStanding = standingCoverage(saved);
						if (
							current.gens !== gens ||
							current.method !== method ||
							current.model !== model ||
							current.cell !== cell ||
							current.jointViews.length ||
							currentStanding.standing !== standing ||
							stableStringify(currentStanding.clipDirs) !== stableStringify(clipDirs) ||
							current.poseIssues.some((warning) => !poseIssues.includes(warning))
						)
							throw setupChanged();
						approvedStanding = reviewItemStanding(saved.rec, newItemSpec(saved, pricedInput));
					} catch (error) {
						if (!(error instanceof LocalizedError)) throw error;
						throw setupChanged();
					}
				}
				const draft = await startItem(pricedInput, {
					projectId: id,
					gens: +gens.toFixed(2),
					rig: JSON.stringify(saved.rec.manifest.rig),
					keyRevision: revision,
					standingInputs: approvedStanding,
					...((fitMaximum > 0 || prerequisite) && {
						explicitReview: true as const
					}),
					paidScope: receipt.activityId
				});
				if (typeof draft !== 'string') throw prerequisite ? setupChanged() : changed();
				const completion = paidItemCompletion(draft);
				await Promise.all([setTarget(draft), completion]);
			}
		}
	};
}

/** Quote the expected saved design using Standing hashes as placeholders. No artwork is generated by this estimate.
 * The actual item and its Studio fitting offer are checked again after keep, within this maximum. */
function newItemFitQuote(
	ctx: Awaited<ReturnType<typeof loadProject>>,
	spec: ReturnType<typeof newItemSpec>,
	method: typeof spec.method,
	moveIds: string[]
) {
	const { manifest } = ctx.rec;
	const { rig } = manifest;
	const body = manifest.items.find(({ id }) => id === rig.baseItem)!;
	const slot = slotDef(manifest, spec.slot) ?? spec.slot;
	const pad = padOf(slot, method, rig.cell);
	const frame = itemMoveFrame(rig, { layers: [] }, pad);
	const item: Item = {
		id: '__new_item__',
		name: spec.name,
		prompt: spec.prompt,
		slot: spec.slot,
		status: 'accepted',
		mirror: 'generate',
		materials: [],
		layers: [{ id: 'main', role: 'fg', z: 0, cell: frame, pivot: { x: frame.x, y: frame.y } }],
		baseHash: rig.baseHash,
		standing: spec.standing,
		route: spec.key === 'none' ? 'diff' : method === 'skel' ? 'skeleton-pose' : 'ea2-anchor',
		key: spec.key === 'none' ? undefined : spec.key,
		dressed: Object.fromEntries(
			spec.dirs.map((dir) => [dir, body.layers[0].cells?.[spec.standing!]?.[dir]?.[0] ?? undefined])
		),
		provenance: []
	};
	while (manifest.items.some(({ id }) => id === item.id)) item.id += '_';
	const withItem = { ...manifest, items: [...manifest.items, item] };
	const record = { ...ctx.rec, manifest: withItem };
	const drawing = currentItemDrawing();
	const moves: string[] = [];
	const skipped: { moveId: string; reason: string }[] = [];
	let generations = 0;
	let tier = 0;
	for (const moveId of moveIds) {
		const offer = quotedItemOffer(withItem, item.id, moveId, drawing, {
			redo: setupRedoMoves(record),
			record
		});
		if (!offer?.gens || !offer.specs.length) {
			skipped.push({
				moveId,
				reason: offer?.error ? displayNestedMessage(offer.error) : 'No priced fitting route.'
			});
			continue;
		}
		// A sheet's crop is only known after the art exists. Its full-cell price bounds any smaller crop.
		const directions = new Set(offer.specs.flatMap(({ dirs }) => dirs ?? []));
		const clip = rig.animations.find(({ id }) => id === moveId)!;
		const sheet = drawing === 'sheet' && itemSheetLayout(frame, directions.size, clip.cells);
		generations += Math.max(offer.gens, sheet ? sheet.gens : 0);
		tier = Math.max(tier, ...offer.specs.map((spec) => moveMinimumTier(withItem, spec, record)));
		moves.push(moveId);
	}
	return { moves, skipped, generations, tier };
}

/** Studio runs one move flow at a time (one `moving` record with its progress, review and queue), so a start waits for
 *  it. Pricing reads saved data only and never takes this check: a quote that the running flow changes is caught at
 *  start (quote_changed). */
function requireMoveWorkAvailable(changedWhileSaving = false) {
	// Setup re-measures the rig that moves and poses are drawn on, and a stopped one holds its character's reviews, so
	// Studio disables both while setup is unfinished; refuse before charging rather than strand the result.
	const setup = setupWorkBlock();
	if (setup === 'stopped')
		throw stoppedSetupRefusal() ?? new WorkAdmissionError('setup_stopped', 'stopped_work');
	if (setup === 'running') {
		const running = settingUp.spec?.activityScope?.startsWith('paid:')
			? settingUp.spec.activityScope
			: undefined;
		throw new WorkAdmissionError(
			'move_setup_running',
			'busy',
			' Nothing started for this call.',
			running
				? [
						{
							tool: 'get_activity',
							why: 'Wait for the rig setup to settle, then start this again.',
							args: { ids: [running], waitSeconds: 50 }
						}
					]
				: undefined
		);
	}
	const reason = moveWorkBlock();
	if (reason)
		throw new MoveAdmissionError(
			reason,
			reason === 'busy' ? (moving.spec?.activityScope ?? undefined) : undefined
		);
	if (changedWhileSaving) throw new WorkAdmissionError('move_changed', 'not_ready');
}

export async function movePlan(
	args: Args,
	signal: AbortSignal,
	target?: Awaited<ReturnType<typeof characterTarget>>
): Promise<Planned> {
	const { id: characterId, rec, project } = target ?? (await characterTarget(args));
	const manifest = rec.manifest;
	const action = text(args.action);
	const redraw = text(args.redraw);
	const prompt = text(args.prompt);
	const presetId = text(args.preset);
	const savedClip = redraw ? manifest.rig.animations.find((move) => move.id === redraw) : undefined;
	const hasSavedPreset = !!(
		savedTemplateClip(savedClip) ||
		Object.values(savedClip?.sources ?? {}).some((source) =>
			/^(?:template-action:|managed-(?:skeleton-v3|template):)/.test(source.motion ?? '')
		)
	);
	const presetAccess =
		(presetId || (hasSavedPreset && !prompt)) && rec.character?.id && app.key && !app.keyRejected
			? await managedMoveAccess(app.key, rec.character, project, signal)
			: undefined;
	const actions = characterMoveActions(rec, presetAccess?.bodyTemplate);
	const selectedPreset = presetId
		? actions.find(({ id }) => id === presetId)
		: hasSavedPreset && !prompt && !args.startFrom && !args.frameZip
			? savedRigAction(actions, rec, savedClip)
			: undefined;
	const savedWording =
		text(args.presetWording) ||
		(!presetId && selectedPreset?.skeleton ? (savedClip?.source?.action_description ?? '') : '');
	if (presetId && !selectedPreset)
		throw new AgentError('Choose a preset from inspect_character with section actionPresets.');
	if (hasSavedPreset && !selectedPreset && !prompt)
		throw new AgentError(
			args.startFrom || args.frameZip
				? 'Supply a custom prompt to redraw a saved action with custom starting or ending artwork.'
				: 'This saved action is unavailable. Choose a compatible preset or supply a custom prompt.'
		);
	if (
		selectedPreset &&
		(action || prompt || args.startFrom || args.frameZip || args.frames !== undefined)
	)
		throw new AgentError(
			'A preset defines its own motion and frames. Omit action, prompt, startFrom, frameZip and frames.'
		);
	if (
		(!selectedPreset && savedWording) ||
		(action && redraw) ||
		(!selectedPreset && !action && !redraw && !prompt)
	)
		throw new AgentError('Provide a preset, an action, a prompt, or a move to redraw.');
	const name = text(args.name);
	if (name && redraw)
		throw new AgentError('A redraw keeps the Move’s name. Rename it with edit_identity.');
	// Like the Studio, a described Move is named from its first words unless a name is given.
	const id =
		redraw ||
		(name
			? clipNameId(name).slice(0, 24)
			: (selectedPreset ? selectedPreset.id : action) ||
				clipNameId(prompt.split(/[,.]/)[0].split(/\s+/).slice(0, 2).join(' ')).slice(0, 24));
	if (!id) throw new AgentError('Choose a move name with letters or numbers.');
	const prior = manifest.rig.animations.find((move) => move.id === id);
	if ((redraw && (!prior || prior.kind === 'state')) || (!redraw && prior))
		throw new AgentError(
			redraw ? 'No saved body move has that id.' : 'That move already exists. Use redraw.'
		);
	const reserved = reservedMove(id, !!prior);
	if (reserved) throw reserved;
	if (!redraw && stateHoldsMoveName(rec, id))
		throw new AgentError('A State or a State being made has that name. Choose another name.');
	if (
		Object.hasOwn(rec.moveReviews ?? {}, id) ||
		pendingMoves(characterId).some((move) => move.id === id)
	)
		throw new AgentError('That move already has a generation or review pending.', 'busy');
	const drawn = genDirs(manifest);
	const requested = Array.isArray(args.directions) ? args.directions : [];
	if (
		requested.length &&
		(!redraw ||
			new Set(requested).size !== requested.length ||
			!requested.every((direction) => drawn.includes(direction)))
	)
		throw new AgentError('Choose independently drawn directions of the move being redrawn.');
	const dirs = requested.length
		? drawn.filter((direction) => requested.includes(direction))
		: drawn;
	// As in Studio, an action PixelLab has no version of, or cannot run on this character, is drawn from its description.
	const describedPreset =
		selectedPreset &&
		!selectedPreset.authored &&
		(selectedPreset.described ||
			presetNeedsDescription(selectedPreset, manifest.rig, app.balance) ||
			(rec.character?.id
				? presetAccess &&
					!presetAccess.templateError &&
					!dirs.every((direction) =>
						(presetAccess.actionTemplateDirections ?? presetAccess.templateDirections).includes(
							direction
						)
					)
				: redraw || !standingRegistrationPlan(rec, project, dirs)))
			? selectedPreset
			: undefined;
	const preset = describedPreset ? undefined : selectedPreset;
	// An animal has its own version of a basic action, such as Hurt.
	const humanoid = humanoidBody(manifest.rig);
	const described =
		describedPreset ?? (humanoid || !action ? undefined : actions.find(({ id }) => id === action));
	if (!humanoid && !prompt && !described && (action === 'slash' || action === 'cast'))
		throw new AgentError(
			`A four-legged body has no "${action}" action. Choose a preset from inspect_character with section actionPresets, such as bite or claw-swipe, or describe the motion in prompt.`,
			'unsupported'
		);
	const wording = describedPreset ? '' : savedWording;
	// Items to fit once the move is kept: Studio reviews a move body-only first, then fits the chosen items in one purchase.
	const itemIds = ((args.itemIds as string[] | undefined) ?? []).map(text);
	for (const itemId of itemIds) {
		const item = manifest.items.find(
			(item) => item.id === itemId && item.id !== manifest.rig.baseItem
		);
		if (!item) throw new AgentError(`No saved item "${itemId}".`, 'not_found');
		if (!extendable(manifest, itemId)) throw new AgentError(remakeReason(item, id), 'unsupported');
	}
	const selectedSource = args.startFrom as (MoveSourceSelection & { cell: number }) | undefined;
	if (selectedSource) {
		if (selectedSource.clip === DEFAULT_MOVE)
			throw new AgentError('Omit startFrom to use the character’s Standing pose.');
		const clip = manifest.rig.animations.find(({ id }) => id === selectedSource.clip);
		if (!clip) throw new AgentError('The starting clip is no longer saved.', 'not_found');
		if (!clip.frames.some(({ cell }) => cell === selectedSource.cell))
			throw new AgentError('Choose a starting cell from the clip’s playback in inspect_character.');
	}
	const startFrom = selectedSource
		? resolveMoveSource(manifest, selectedSource, dirs, false, rec.bodyFitting)
		: redraw && !preset
			? savedReplacementSource(manifest, id, dirs)
			: undefined;
	if (selectedSource && !startFrom) {
		const missing = moveSourceMissingViews(manifest, selectedSource, dirs);
		if (missing.length)
			throw new AgentError(
				`The starting frame is missing body artwork for ${missing.join(', ')}. Choose another source.`,
				'invalid'
			);
		throw new AgentError(
			'Choose a saved source clip and an available cell from inspect_character with section moves.'
		);
	}
	const frameImages =
		args.frameZip === undefined
			? undefined
			: await moveFrameZip(args.frameZip, manifest, dirs, signal);
	const startImages = Object.values(frameImages ?? {}).some((frames) => frames?.start);
	const endImages = Object.values(frameImages ?? {}).some((frames) => frames?.end);
	const preferences = openingCreationSettings('moves');
	const looping =
		typeof args.loop === 'boolean'
			? args.loop
			: (prior?.moveLoop ??
				prior?.loop ??
				(preset ?? described ?? { loop: templateLoops(action || redraw) }).loop);
	const canonical = moveTemplatePrompt(action || redraw, looping);
	const suggested = promptSuggestions('move').find(
		(suggestion) => suggestion.action === action
	)?.prompt;
	const description = preset
		? preset.prompt
		: prompt ||
			// A person's plain walk or run keeps PixelDoll's own gait text.
			(described &&
				!(humanoid && described.id === redraw && gaitTemplate(redraw) && !savedWording) &&
				describedAction(described, savedWording)) ||
			(!prior?.source?.template_animation_id && prior?.source?.action_description) ||
			suggested ||
			canonical;
	const builtIn = (action || (redraw && !prompt)) && description.trim() === canonical;
	const motionAction = preset
		? preset.authored
			? preset.id
			: undefined
		: builtIn
			? action || redraw
			: !prompt && described && gaitTemplate(described.id)
				? described.id
				: undefined;
	const keptFrames = prior && dirs.length < drawn.length ? prior.cells : undefined;
	const priorModels = dirs.flatMap((dir) => {
		const route = moveModels.find((option) => option === prior?.sources?.[dir]?.route);
		return route && moveModelFitsBody(route, manifest.rig) ? [route] : [];
	});
	if (args.model !== undefined && !moveModels.some((option) => option === args.model))
		throw new AgentError(`Choose a Move model: ${moveModels.join(', ')}.`);
	const explicitModel = moveModels.find((option) => option === args.model);
	const keepsFrames = (option: MoveAnimationModel) =>
		keptFrames === undefined || moveFrameCounts(option, manifest.rig.cell.w).includes(keptFrames);
	const settingsFit = moveModelFitsBody(preferences.model, manifest.rig);
	let defaultModel =
		priorModels[0] ?? automaticMoveModel(preferences.model, manifest.rig, app.balance, keepsFrames);
	let defaultSource: DefaultSource = priorModels.length
		? 'retained'
		: settingsFit
			? 'settings'
			: 'bodyFallback';
	const presetModels = preset ? actionModels(preset) : undefined;
	if (presetModels && !presetModels.includes(defaultModel)) {
		defaultModel = presetFallbackModel(presetModels);
		defaultSource = 'sourceFallback';
	}
	if (selectedSource && prior) {
		const targetFrames =
			keptFrames ?? moveFrames(manifest, { action: motionAction, frames: prior.cells });
		defaultModel =
			[...priorModels, 'skeleton-v3' as const, ...moveModels].find(
				(option) =>
					moveModelFitsBody(option, manifest.rig) &&
					redrawModelFitsSource(option, true, motionAction) &&
					moveFrameCounts(option, manifest.rig.cell.w).includes(targetFrames)
			) ?? 'pixminimax';
		defaultSource = priorModels.includes(defaultModel) ? 'retained' : 'sourceFallback';
	}
	const model = explicitModel ?? defaultModel;
	const managedPreset = !!(preset && (preset.native || preset.skeleton));
	const linkedFor = (option: MoveAnimationModel) =>
		managedPreset ||
		(option === 'skeleton-v3' &&
			// Refused below for a body it cannot pose, without asking PixelLab first.
			moveModelFitsBody(option, manifest.rig) &&
			!startFrom &&
			!startImages &&
			manifest.rig.sideFacingAngle !== 22.5 &&
			(!isAuthoredAction(motionAction) || Object.hasOwn(MOVE_TEMPLATES, motionAction)))
			? rec.character
			: undefined;
	const linked = linkedFor(model);
	const registration =
		managedPreset && !rec.character?.id && !redraw
			? standingRegistrationPlan(rec, project, dirs)
			: undefined;
	if (linked?.id && (!app.key || app.keyRejected))
		throw new NotConnectedError(' It is needed to check the saved character skeleton.');
	const access =
		presetAccess ??
		(linked?.id ? await managedMoveAccess(app.key, linked, project, signal) : undefined);
	const templateCredential =
		managedPreset && app.key && !app.keyRejected
			? await captureSubmitCredential(app.key)
			: undefined;
	const registrationSeed =
		registration && (await standingRegistrationSeed(characterId, registration.requestInput));
	const remoteVerification = !access
		? undefined
		: access.source === 'managed' && !access.templateError && access.templateDirections.length
			? 'It read the linked PixelLab character with free GET requests to verify which directions can use its template.'
			: 'It tried to read the linked PixelLab character with free GET requests but could not verify its template, so no direction uses it.';
	const canvas = manifest.rig.cell.w;
	const requestedFrames = args.frames;
	if (
		requestedFrames !== undefined &&
		(typeof requestedFrames !== 'number' || !Number.isInteger(requestedFrames))
	)
		throw new AgentError('Choose a whole number of frames.');
	const preferredFrames = (option: MoveAnimationModel) =>
		prior || builtIn || preset
			? undefined
			: described?.frames && !prompt
				? defaultMoveFrameCount(option, canvas, described.frames)
				: resolveMoveFramePreference(option, preferences.frames, canvas);
	// Another model keeps the request's frame count where it can, otherwise its nearest supported count.
	const alternativeFrames = (option: MoveAnimationModel) =>
		keptFrames ??
		(requestedFrames === undefined
			? preferredFrames(option)
			: defaultMoveFrameCount(option, canvas, requestedFrames));
	const chosenFrames = requestedFrames ?? keptFrames ?? preferredFrames(model);
	// Prices and checks one model for this exact job, as Studio would submit it.
	const evaluate = (option: MoveAnimationModel, frames: number | undefined) => {
		// Only the resolved model's linked access was verified; any other model is priced standalone.
		const optionAccess = option === model || managedPreset ? access : undefined;
		const spec: MoveSpec = {
			id,
			action: motionAction,
			text: description,
			frames: prior?.cells ?? 8,
			animation: {
				model: option,
				loop: looping,
				...(preset && option === 'skeleton-v3' && preset.skeleton
					? { skeletonPreset: preset.skeleton, ...(wording ? { templatePrompt: wording } : {}) }
					: {}),
				...(preset && characterActionTemplate(option, preset.native)
					? { templateAction: preset.native }
					: {}),
				...(managedPreset
					? { templateCell: optionAccess?.templateCell ?? (registration && manifest.rig.cell) }
					: {}),
				...(frames !== undefined ? { frameCount: frames } : {}),
				// As Studio's form: Skeleton V3 takes no end frame (end frames make it ineligible below).
				...(frameImages && {
					references: Object.fromEntries(
						Object.entries(frameImages).map(([dir, { start, end } = {}]) => [
							dir,
							{ ...(start && { start }), ...(end && option !== 'skeleton-v3' && { end }) }
						])
					)
				})
			},
			motionSource: managedPreset ? 'managed' : (optionAccess?.source ?? 'standalone'),
			...(managedPreset ? { templateCredential, templateCharacterId: linked?.id } : {}),
			startFrom,
			items: [],
			replace: !!redraw,
			dirs,
			approvedDirs: dirs,
			approvedStartImages: moveStartImages(manifest, { startFrom }, dirs),
			reviewBeforePublish: true,
			poseStyle: 'visible-side-v1',
			seed: freshSeed()
		};
		if (
			moveTemplate(spec) &&
			((spec.replace && retainedTemplateRoutes(manifest, id, dirs).includes(null)) ||
				(optionAccess &&
					(optionAccess.skeletonBody ?? 'mannequin') !==
						(spec.animation?.skeletonPreset?.body ?? 'mannequin')) ||
				(optionAccess &&
					dirs.some((direction) => !optionAccess.templateDirections.includes(direction))))
		)
			delete spec.action;
		spec.appearance = moveLooks(rec, spec);
		spec.approvedStartChecks = dirsToCheckStart(manifest, spec);
		if (spec.motionSource === 'standalone' && spec.approvedStartChecks.length)
			spec.animation!.frameCount = moveFrames(manifest, spec);
		const counts = moveFrameCounts(option, canvas);
		const name = modelChoice('move', option).model;
		const supported = counts.length
			? `${name} supports ${counts.join(', ')} frames on this ${canvas} px canvas.`
			: `${name} cannot animate this ${canvas} px canvas.`;
		const selectedPresetAvailable =
			optionAccess?.source === 'managed' &&
			!optionAccess.templateError &&
			(!pricesOnRegisteredCanvas(spec) || !!optionAccess.templateCell) &&
			(!spec.animation?.skeletonPreset ||
				optionAccess.skeletonBody === spec.animation.skeletonPreset.body) &&
			dirs.every((direction) =>
				(spec.animation?.templateAction
					? optionAccess.actionTemplateDirections
					: optionAccess.templateDirections
				)?.includes(direction)
			);
		const issue =
			presetModels && (!presetModels.includes(option) || (wording && option !== 'skeleton-v3'))
				? new AgentError(
						'Choose a compatible model for this preset. Additional wording requires a skeleton preset.'
					)
				: wording && !spec.animation?.skeletonPreset
					? new AgentError('Additional wording requires a skeleton preset.')
					: managedPreset && !registration && !selectedPresetAvailable
						? new AgentError(
								'This preset needs matching standing views on PixelLab. Use a custom prompt for this character.'
							)
						: endImages && option === 'skeleton-v3'
							? new AgentError(
									`${name} takes no end frame. Choose pixminimax or v3, or leave end frames out of frameZip.`
								)
							: frames !== undefined && keptFrames !== undefined && frames !== keptFrames
								? new AgentError(
										`A partial redraw keeps the saved ${keptFrames} frames. Omit frames or pass ${keptFrames}.`
									)
								: frames !== undefined && !counts.includes(frames)
									? new AgentError(
											keptFrames === undefined
												? supported
												: `${name} cannot keep this Move's ${keptFrames} frames in a partial redraw. ${supported}`
										)
									: (bodyMoveIssue(manifest, spec) ??
										partialMoveTemplateIssue(manifest, spec, dirs) ??
										partialMoveFrameIssue(manifest, spec, dirs.length));
		const quote = issue ? undefined : moveEstimate(manifest, spec);
		if (registration && registrationSeed !== undefined && quote)
			spec.templateRegistration = {
				input: registration.input,
				moveGens: quote.gens,
				scope: `move-registration:${characterId}:${registrationSeed}`,
				seed: registrationSeed
			};
		return { option, frames, spec, issue, quote };
	};
	const chosen = evaluate(model, chosenFrames);
	const spec = chosen.spec;
	const evaluated =
		args.dryRun === true || chosen.issue
			? moveModels.map((option) =>
					option === model ? chosen : evaluate(option, alternativeFrames(option))
				)
			: [];
	const retryWith = (option: MoveAnimationModel, frames: number | undefined) =>
		// A preset sets its own frames, so a retry that names them would be refused.
		retryArgs(args, { model: option, ...(frames !== undefined && !selectedPreset && { frames }) });
	let correction: ModelSelectionInput['correction'];
	if (chosen.issue) {
		// Nearest first: the same model at its closest frame count, then a model that keeps the requested frames.
		const sameModel =
			keptFrames !== undefined
				? evaluate(model, keptFrames)
				: requestedFrames !== undefined
					? evaluate(model, defaultMoveFrameCount(model, canvas, requestedFrames))
					: undefined;
		const byDefault = (a: { option: string }, b: { option: string }) =>
			Number(b.option === defaultModel) - Number(a.option === defaultModel);
		const others = evaluated.filter(({ option }) => option !== model).sort(byDefault);
		const nearest = [
			sameModel,
			...others.filter(({ frames }) => frames === chosenFrames),
			...others
		].find((entry) => entry && !entry.issue);
		if (!nearest) throw chosen.issue;
		const name = modelChoice('move', nearest.option).model;
		correction = {
			text: `Retry as a dry run with ${name}${nearest.frames !== undefined ? ` at ${nearest.frames} frames` : ''}.`,
			model: nearest.option,
			...(nearest.frames !== undefined && { frames: nearest.frames }),
			retry: retryWith(nearest.option, nearest.frames)
		};
	}
	const modelOptions =
		args.dryRun === true || chosen.issue
			? evaluated.map(({ option, frames, issue, quote, spec: optionSpec }) => {
					const frameCounts =
						selectedPreset && selectedPreset.frames !== undefined
							? issue
								? []
								: [quote!.frames]
							: moveFrameCounts(option, canvas).filter(
									(count) => keptFrames === undefined || count === keptFrames
								);
					return {
						...modelChoice('move', option),
						default: option === defaultModel,
						frameCounts,
						eligible: !issue,
						...(issue
							? { ineligibleReason: issue.message }
							: {
									frames: quote!.frames,
									generations: registration
										? +(quote!.gens + STANDING_REGISTRATION_GENS).toFixed(2)
										: Math.ceil(quote!.gens),
									minimumTier: moveMinimumTier(manifest, optionSpec),
									retry: retryWith(option, frames)
								}),
						...(startFrom &&
							!redrawModelFitsSource(option, true, motionAction) && {
								sourceNote:
									'Studio does not pick this model by default for described motion from a saved starting pose.'
							}),
						...(option !== model &&
							linkedFor(option)?.id && {
								verification:
									'Priced as standalone motion. A dry run with this model verifies the linked PixelLab character.'
							})
					};
				})
			: undefined;
	const steps = (motion: 'pixminimax' | 'skeleton-v3' | undefined) => [
		...(spec.approvedStartChecks?.length
			? [{ model: 'Estimate Skeleton', role: 'Measures joints in the starting artwork.' }]
			: []),
		...(motion === 'pixminimax'
			? [
					{ model: MODEL_NAMES.pixminimax, role: 'Generates source motion from the description.' },
					{ model: MODEL_NAMES.skeletonV3, role: 'Renders the body on the measured motion.' }
				]
			: [
					{
						model: modelChoice('move', model).model,
						role:
							motion === 'skeleton-v3'
								? 'Animates the PixelLab template on the linked character.'
								: model === 'skeleton-v3' && fixedPoses(spec)
									? 'Renders the body on PixelDoll’s authored poses.'
									: 'Animates the body.'
					}
				]),
		{ model: 'Estimate Skeleton', role: 'Measures output joints.' }
	];
	const builtInAction = preset?.id ?? motionAction;
	const fit = {
		job: `${chosen.quote?.frames ?? chosenFrames ?? 'default'} frames in ${dirs.length} ${dirs.length === 1 ? 'direction' : 'directions'} from ${selectedSource ? `${selectedSource.clip} cell ${selectedSource.cell}` : startFrom ? 'the saved Move’s starting pose' : 'Standing'}, ${builtInAction ? `built-in ${builtInAction} motion` : 'described motion'}`,
		source: selectedSource
			? { clip: selectedSource.clip, cell: selectedSource.cell }
			: startFrom
				? 'savedMove'
				: 'standing',
		action: builtInAction ?? null,
		motion: builtInAction ? 'builtIn' : 'described',
		frames: chosen.quote?.frames ?? chosenFrames ?? null,
		directions: dirs,
		canvas
	};
	if (chosen.issue)
		return {
			blocked: {
				moveId: id,
				model,
				...(chosenFrames !== undefined && { frames: chosenFrames }),
				directions: dirs,
				eligible: false,
				reason: chosen.issue.message,
				correction: correction!
			},
			modelOptions,
			modelSelection: modelSelection({
				eligible: false,
				steps: steps(undefined),
				defaultSource: explicitModel ? 'explicit' : defaultSource,
				fit,
				reason: chosen.issue.message,
				correction
			}),
			remoteVerification
		};
	if (
		dirs.some((dir) => {
			const view = moveReferenceView(manifest, spec, dir);
			const image = view && project.images.get(view.image);
			return !image || !opaqueBox(image);
		})
	)
		throw new AgentError('The character is missing usable starting frames.', 'needs_user');
	const preflight = movePreflightWarnings(project, spec);
	if (args.makeRoom === true && preflight.some(({ id }) => id === 'frame-room-move')) {
		if (frameImages)
			throw new AgentError('Make room before supplying custom frame images for the new canvas.');
		const blocked = frameEditsBlocked(characterId);
		if (blocked) throw new AgentError(blocked.message, 'busy');
		const facts = await frameFacts(rec, project.images, readStoredImage);
		const starts = dirs.flatMap((dir) => {
			const view = moveReferenceView(manifest, spec, dir);
			const image = view && project.images.get(view.image);
			return image ? [image] : [];
		});
		facts.room = standingRoom(starts, facts.size) ?? facts.room;
		const change = makeRoom(facts);
		if (!change.limit && (change.size !== facts.size || change.dy)) {
			const projected = await reframeCharacter(rec, project.images, change, readStoredImage);
			const expanded = await movePlan({ ...args, makeRoom: false }, signal, {
				id: characterId,
				rec: projected.record,
				project: { manifest: projected.record.manifest, images: projected.newImages }
			});
			if ('blocked' in expanded) return expanded;
			const { plan } = expanded;
			const { start, admit, binding } = plan;
			plan.price.frameRoomFirst = { before: facts.size, after: change.size, generations: 0 };
			plan.binding = { binding, original: moveRigVersion(rec), change };
			// The queue's raw MoveSpec path would bypass the approved free frame edit.
			delete plan.moveSpecs;
			plan.start = async (context) => {
				admit?.();
				await adjustCharacter(characterId, change, { expect: rec });
				await start(context);
			};
			return expanded;
		}
	}
	spec.acceptedWarnings = preflight.map(({ id }) => id);
	if (startImages && model === 'skeleton-v3')
		preflight.push(
			new PreflightWarning(
				'custom-start',
				'Generating adds a paid pose check per custom start. The move may jump from this frame, and equipment may not line up.',
				'moveSheet.customStartWarning'
			)
		);
	const stranded = redraw ? strandedItems(manifest, id, dirs) : [];
	const named = prompt ? itemsNamedIn(manifest, prompt) : [];
	const warnings = [
		...moveWarnings(preflight),
		...(named.length
			? [
					{
						id: 'prompt-names-items',
						text: `The prompt names ${named.join(', ')}. A move draws only the body, so naming an item paints it into the body. Describe the body motion only (for example "draws back the right arm and releases"), then pose the item with pose_equipment.`
					}
				]
			: []),
		...(stranded.length
			? [
					{
						id: 'redraw-strands-items',
						text: `Redrawing ${id} removes these items' frames on it facing ${dirs.join(', ')}, and they have no saved design to pose again: ${stranded.join(', ')}. They stay hidden there unless each is made again with create_item and posed. To keep them, redraw only facings they do not cover, or leave the move as it is.`
					}
				]
			: [])
	];
	const quote = chosen.quote!;
	const maximum = registration
		? +(quote.gens + STANDING_REGISTRATION_GENS).toFixed(2)
		: Math.ceil(quote.gens);
	const minimumTier = moveMinimumTier(manifest, spec);
	const price: Record<string, Json> = {
		moveId: id,
		model,
		frames: quote.frames,
		directions: dirs,
		generations: maximum,
		minimumTier,
		warnings
	};
	if (selectedPreset) price.preset = selectedPreset.id;
	const approvalDetails: Message[] = [];
	if (describedPreset && !describedPreset.described) {
		const note = message('moveSheet.actionDescribed');
		price.presetNote = englishMessage(note) ?? null;
		approvalDetails.push(note);
	}
	const notice =
		preset &&
		actionWarningKey(characterActionTemplate(model, preset.native), spec.animation?.skeletonPreset);
	if (notice) {
		const warning = message(notice);
		price.presetWarning = englishMessage(warning) ?? null;
		approvalDetails.push(warning);
	}
	if (registration) {
		const detail = message('moveSheet.registrationCost', { gens: STANDING_REGISTRATION_GENS });
		price.registration = STANDING_REGISTRATION_GENS;
		price.registrationNote = englishMessage(detail) ?? null;
		approvalDetails.push(detail);
	}
	if (itemIds.length) {
		const fit = itemFitEstimate(
			manifest,
			{ id, frames: quote.frames },
			dirs,
			itemIds,
			currentItemDrawing(),
			rec
		);
		const fitting = +(fit?.gens ?? 0).toFixed(2);
		price.itemsAfterReview = {
			itemIds,
			generations: fitting
		};
		price.generations = +(maximum + fitting).toFixed(2);
	}
	if (selectedSource) {
		price.startFrom = { clip: selectedSource.clip, cell: selectedSource.cell };
		price.startingJointChecks = spec.approvedStartChecks ?? [];
	}
	const references = Object.entries(spec.animation?.references ?? {});
	if (references.length)
		price.frameImages = {
			start: references.flatMap(([dir, frames]) => (frames?.start ? [dir] : [])),
			end: references.flatMap(([dir, frames]) => (frames?.end ? [dir] : []))
		};
	const moveMotionModel =
		model === 'skeleton-v3' && !fixedPoses(spec)
			? moveTemplate(spec)
				? ('skeleton-v3' as const)
				: ('pixminimax' as const)
			: undefined;
	const guidance = {
		modelOptions,
		moveMotionModel,
		modelSelection: modelSelection({
			eligible: true,
			steps: steps(moveMotionModel),
			defaultSource: explicitModel ? 'explicit' : defaultSource,
			fit
		}),
		remoteVerification
	};
	return {
		...guidance,
		unacceptedWarnings: warnings.length > 0 && args.acceptWarnings !== true,
		plan: bodyMovePlan({
			characterId,
			rec,
			spec,
			approvalDetails,
			purpose: chainedPurpose(
				message(
					redraw ? 'desktop.generationPurpose.redrawMove' : 'desktop.generationPurpose.addMove',
					{ character: manifest.name, move: moveName(id, manifest.rig.animations) }
				),
				...(itemIds.length && Number(price.generations) > maximum
					? [
							message('desktop.generationPurpose.itemsAfterKeep', {
								items: itemIds.map((id) => manifest.items.find((item) => item.id === id)!.name)
							})
						]
					: [])
			),
			maximum: Number(price.generations),
			checks: quote.checks,
			tier: minimumTier,
			price,
			sourceChanged: (now) =>
				!!selectedSource &&
				!!startFrom &&
				!moveSourceMatches(now.manifest, startFrom, dirs, now.bodyFitting)
		})
	};
}

/** A body Move's paid start, as Studio's Add a move queues it: rechecked against the saved character first. */
function bodyMovePlan({
	characterId,
	rec,
	spec,
	sourceChanged,
	...priced
}: Pick<
	Plan,
	'characterId' | 'purpose' | 'approvalDetails' | 'maximum' | 'checks' | 'tier' | 'price'
> & {
	rec: StoredProject;
	spec: MoveSpec;
	sourceChanged?: (now: StoredProject) => boolean;
}): Plan {
	const id = spec.id;
	const version = moveRigVersion(rec);
	// The credential is salted afresh for every plan, so binding it would change the quote each time it is rechecked.
	const { templateCredential: _credential, ...quoted } = spec;
	// A registration bought with the move is one purchase with it, under the same activity.
	const scoped = (activityScope: string): MoveSpec => ({
		...spec,
		activityScope,
		...(spec.templateRegistration && {
			templateRegistration: { ...spec.templateRegistration, scope: activityScope }
		})
	});
	return {
		...priced,
		kind: 'move',
		characterId,
		moveId: id,
		name: id,
		binding: { characterId, version, spec: { ...quoted, seed: null } },
		admit: requireMoveWorkAvailable,
		moveSpecs: (activityScope) => [scoped(activityScope)],
		async start({ receipt }) {
			const now = await db.get<StoredProject>('projects', characterId);
			requireMoveWorkAvailable();
			if (
				!now ||
				moveRigVersion(now) !== version ||
				now.character?.verifyStanding !== rec.character?.verifyStanding ||
				sourceChanged?.(now) ||
				moveLooks(now) !== moveLooks(rec) ||
				Object.hasOwn(now.moveReviews ?? {}, id) ||
				pendingMoves(characterId).some((move) => move.id === id)
			)
				throw changed();
			await startMove(characterId, scoped(receipt.activityId), false, requireMoveWorkAvailable);
		}
	};
}

/** add_move importedMotion: Import's "Use motion", the ordinary Add a move request built from another body's imported
 *  poses (importedMotion.ts). Desktop only: it reads the ZIP plan_import planned from the approved intake folder. */
export async function importedMotionPlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const mixed = [
		'action',
		'preset',
		'presetWording',
		'prompt',
		'redraw',
		'name',
		'startFrom',
		'directions',
		'loop',
		'model',
		'frames',
		'itemIds',
		'frameZip'
	].filter((field) => args[field] !== undefined);
	if (mixed.length)
		throw new AgentError(
			`importedMotion takes the imported Move's poses, name and loop; omit ${mixed.join(', ')}.`
		);
	const { isDesktop } = await import('../../../desktop/native.ts');
	if (!isDesktop())
		throw new AgentError('importedMotion requires the PixelDoll desktop app.', 'unsupported');
	const { id: characterId, project } = await characterTarget(args);
	const motion = args.importedMotion as { fileName: string; archiveSha256: string; clipId: string };
	if (!/^[0-9a-f]{64}$/.test(motion.archiveSha256))
		throw new AgentError('archiveSha256 must be a 64-character lowercase hexadecimal checksum.');
	const { importedMotionRow } = await import('../assetImport.ts');
	const { rec, row, clips } = await importedMotionRow({ characterId, ...motion }, signal);
	const manifest = rec.manifest;
	const offer = importedMotionOffer(manifest, row, clips, project);
	if (!offer) throw new AgentError('This Move has no poses to redraw.', 'invalid');
	if (offer.missing)
		throw new AgentError(
			`The character has no starting view facing ${offer.missing.join(', ')}. Draw those directions first.`,
			'invalid'
		);
	const { spec, warnings } = offer;
	const moveId = spec.id;
	const maximum = Math.ceil(offer.gens);
	const fit = {
		job: `${offer.frames} frames in ${spec.approvedDirs!.length} directions on the imported ${row.id} poses`,
		source: 'importedMotion',
		frames: offer.frames,
		directions: spec.approvedDirs!,
		canvas: manifest.rig.cell.w
	};
	return {
		modelSelection: modelSelection({
			eligible: true,
			steps: [
				...(spec.approvedStartChecks?.length
					? [{ model: 'Estimate Skeleton', role: 'Measures joints in the starting artwork.' }]
					: []),
				{ model: MODEL_NAMES.skeletonV3, role: 'Renders the body on the imported poses.' },
				{ model: 'Estimate Skeleton', role: 'Measures output joints.' }
			],
			defaultSource: 'importedMotion',
			fit
		}),
		unacceptedWarnings: warnings.length > 0 && args.acceptWarnings !== true,
		plan: bodyMovePlan({
			characterId,
			rec,
			spec,
			purpose: message('desktop.generationPurpose.addMove', {
				character: manifest.name,
				move: row.targetName ?? moveId
			}),
			maximum,
			checks: offer.checks,
			tier: offer.tier,
			price: {
				moveId,
				model: 'skeleton-v3',
				frames: offer.frames,
				directions: spec.approvedDirs!,
				generations: maximum,
				minimumTier: offer.tier,
				warnings: moveWarnings(warnings),
				importedMotion: { fileName: motion.fileName, clipId: row.id }
			}
		})
	};
}

/** Saved items with frames on a move's redrawn facings that a redraw would remove and pose_equipment cannot fill again. */
function strandedItems(manifest: Manifest, moveId: string, dirs: readonly DirectionName[]) {
	return manifest.items.flatMap((item) => {
		if (item.id === manifest.rig.baseItem || item.variantOf || item.status !== 'accepted')
			return [];
		if (extendable(manifest, item.id)) return [];
		const lacking = [...coverageGaps(manifest, item, moveId).values()].flat();
		return dirs.some((dir) => !lacking.includes(dir)) ? [item.name] : [];
	});
}

/** Saved wardrobe items the move prompt names by their noun, the last word of the name: "bow" for "Hunting bow". */
function itemsNamedIn(manifest: Manifest, prompt: string) {
	const words = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
	const used = new Set(words(prompt));
	return manifest.items.flatMap((item) => {
		const noun = words(item.name).at(-1);
		return item.id !== manifest.rig.baseItem && !item.variantOf && noun && used.has(noun)
			? [item.name]
			: [];
	});
}

/** Studio's frame-room warning names its Make room button; an AI app has the same free change as a tool. */
const frameRoomText = (text: string) =>
	`${text} Make room with make_frame_room (free, no generations, undoable), then price this move again.`;
const moveWarnings = (warnings: PreflightWarning[]) =>
	warningsOf(warnings).map((warning) =>
		warning.id === 'frame-room-move' ? { ...warning, text: frameRoomText(warning.text) } : warning
	);

/** The fix an equipment request asks for, if any. Mirrored facings are fixed through the drawn view they mirror, as in
 *  Studio, so `directions` here are always drawn views. */
function itemFixRequest(args: Args, manifest: Manifest) {
	if (args.fix === undefined) {
		if (args.directions !== undefined)
			throw new AgentError(
				'directions choose the facings to fix. Add fix "repair" or "redraw", or omit directions to fill missing frames.'
			);
		return undefined;
	}
	const fix = ITEM_FIXES.find((option) => option === args.fix);
	if (!fix) throw new AgentError('Choose fix "repair" or "redraw".');
	const facings = manifest.rig.directions;
	const requested = Array.isArray(args.directions) ? args.directions : [];
	if (!requested.length || requested.some((id) => !facings.some((facing) => facing.id === id)))
		throw new AgentError(
			`Name the facings to fix in directions: ${facings.map(({ id }) => id).join(', ')}.`
		);
	const drawn = new Set(
		requested.map((id) => facings.find((facing) => facing.id === id)!.mirrorOf ?? id)
	);
	return { fix, directions: genDirs(manifest).filter((id) => drawn.has(id)) };
}

/** Studio's per-view Repair or Redraw of frames the item already has, priced together for every chosen view. */
function itemFixOffer(
	manifest: Manifest,
	itemId: string,
	moveId: string,
	{ fix, directions }: NonNullable<ReturnType<typeof itemFixRequest>>,
	redo: readonly string[],
	record: StoredProject
) {
	const specs = directions.map((direction) =>
		itemFixSpec(manifest, itemId, moveId, direction, fix)
	);
	const missing = directions.filter((_, index) => !specs[index]);
	const item = manifest.items.find(({ id }) => id === itemId);
	if (missing.length)
		return {
			specs: [],
			gens: null,
			error:
				item && !extendable(manifest, itemId)
					? remakeReason(item, moveId)
					: `There is no ${fix} for this item on ${moveId} facing ${missing.join(', ')}. A fix needs a posed body Move in that direction: check inspect_character.`,
			poseIssues: [],
			methods: [],
			unposed: []
		};
	return itemMoveOffer(manifest, specs as MoveSpec[], redo, record);
}

/** Why an item has nothing to pose on a move, in the terms of the tool that can change that. */
function unposedReason(manifest: Manifest, itemId: string, moveId: string) {
	const item = manifest.items.find(({ id }) => id === itemId);
	if (!item || !manifest.rig.animations.some(({ id }) => id === moveId))
		return 'Choose a Move from inspect_character and an item from section items.';
	const gaps = coverageGaps(manifest, item, moveId);
	// Complete coverage: posing again would not change how it looks, and other paid tools would make new artwork.
	if (!gaps.size)
		return `"${item.name}" already has frames for every direction of ${moveId}. To fix how it looks, dry run pose_equipment again with fix "repair" (keeps the design) or "redraw" (a new attempt) and the facings in directions. Do not use add_move or create_item for this.`;
	if (gaps.has('remake')) return remakeReason(item, moveId);
	const bodyMissing = gaps.get('bodyMissing');
	if (bodyMissing)
		return `The body has no ${moveId} frames facing ${bodyMissing.join(', ')}, so "${item.name}" cannot be posed there. Redraw those facings with add_move redraw ${moveId} and directions, then pose it.`;
	return 'There are no priced missing frames to pose for this item and move.';
}

/** The item ids a pose request names: itemId alone, or several itemIds fitted on one move in one purchase. */
function equipmentItemIds(args: Args) {
	if (args.itemIds === undefined) return [text(args.itemId)];
	if (args.itemId !== undefined) throw new AgentError('Use either itemId or itemIds, not both.');
	if (args.fix !== undefined) throw new AgentError('A fix takes one itemId.');
	return (args.itemIds as string[]).map(text);
}

async function prepareEquipmentQuote(args: Args) {
	const { id: characterId, rec, project } = await characterTarget(args);
	const { manifest } = rec;
	const itemIds = equipmentItemIds(args);
	const [itemId] = itemIds;
	const moveId = text(args.moveId);
	const request = itemFixRequest(args, manifest);
	const item = request
		? manifest.items.find((entry) => entry.id === itemId)
		: extendable(manifest, itemId);
	const redo = setupRedoMoves(rec);
	const options = { images: project.images, redo, record: rec };
	// Each item's own offer, as Studio's item list prices it; one that cannot be fitted names itself.
	const offers = request
		? []
		: itemIds.map((id) => {
				const offer = quotedItemOffer(manifest, id, moveId, currentItemDrawing(), options);
				const fitted = extendable(manifest, id);
				if (!fitted || offer?.gens == null || !offer.specs.length || offer.gens <= 0) {
					const reason = offer?.error
						? displayNestedMessage(offer.error)
						: unposedReason(manifest, id, moveId);
					throw new AgentError(
						itemIds.length > 1
							? `${manifest.items.find((item) => item.id === id)?.name ?? id}: ${reason}`
							: reason,
						'unsupported'
					);
				}
				return { item: fitted, offer };
			});
	// The offer uses its fixed planning seed. A fresh seed belongs to the admitted run. Several items are priced together,
	// in Studio's queue order (quick fit).
	const offer = request
		? itemFixOffer(manifest, itemId, moveId, request, redo, rec)
		: offers.length > 1
			? quickFitOffer(manifest, itemIds, moveId, currentItemDrawing(), options)
			: offers[0].offer;
	if (!item || offer?.gens == null || !offer.specs.length || offer.gens <= 0)
		throw new AgentError(
			offer?.error ? displayNestedMessage(offer.error) : unposedReason(manifest, itemId, moveId),
			'unsupported'
		);
	const directions = [...new Set(offer.specs.flatMap((spec) => spec.dirs ?? []))];
	const minimumTier = Math.max(...offer.specs.map((spec) => moveMinimumTier(manifest, spec, rec)));
	const price = {
		characterId,
		...(offers.length > 1
			? {
					itemIds,
					items: offers.map(({ item, offer }) => ({
						itemId: item.id,
						directions: [...new Set(offer!.specs.flatMap((spec) => spec.dirs ?? []))],
						generations: offer!.gens!
					}))
				}
			: { itemId }),
		moveId,
		...(request && {
			fix: request.fix,
			// Every facing the fix changes: the drawn views and the facings mirrored from them.
			facings: manifest.rig.directions
				.filter(({ id, mirrorOf }) => directions.includes(mirrorOf ?? id))
				.map(({ id }) => id)
		}),
		directions,
		generations: offer.gens,
		minimumTier,
		methods: offer.methods,
		warnings: offer.poseIssues
	};
	// Binds the offered batches; the seeds are fresh per run.
	const offerHash = await sha256(
		stableStringify({ price, specs: offer.specs, unposed: offer.unposed })
	);
	return {
		manifest,
		items: offers.length > 1 ? offers.map(({ item }) => item) : [item],
		specs: offer.specs,
		offerHash,
		price: { ...price, unposed: offer.unposed.map(displayNestedMessage) }
	};
}

async function equipmentBatch(args: Args, signal: AbortSignal): Promise<Planned> {
	const { id: characterId, rec } = await characterTarget(args);
	const { manifest } = rec;
	const defaultItems = args.itemId === undefined && args.itemIds === undefined;
	const outfit = defaultItems
		? doc.id === characterId
			? doc.items
			: (await (await import('../freeTools.ts')).look(characterId, signal)).outfit
		: undefined;
	const itemIds = defaultItems
		? [...new Set(Object.values(outfit ?? {}))].filter(
				(id): id is string => !!id && id !== manifest.rig.baseItem
			)
		: [...new Set(equipmentItemIds(args))];
	const moveId = text(args.moveId);
	const moveIds = Array.isArray(args.moveIds)
		? (args.moveIds as string[])
		: moveId
			? [moveId]
			: manifest.rig.animations.filter((clip) => clipKind(clip) === 'move').map(({ id }) => id);
	const priced: {
		itemId: string;
		moveId: string;
		directions: DirectionName[];
		generations: number;
	}[] = [];
	const skipped: { itemId: string; moveId: string; reason: string }[] = [];
	const parts: Plan[] = [];
	for (const moveId of moveIds) {
		const eligible: string[] = [];
		for (const itemId of itemIds) {
			const item = manifest.items.find(({ id }) => id === itemId);
			if (item && !text(args.moveId) && !coverageGaps(manifest, item, moveId).size) continue;
			try {
				const offer = await prepareEquipmentQuote({ ...args, itemIds: undefined, itemId, moveId });
				priced.push({
					itemId,
					moveId,
					directions: offer.price.directions,
					generations: offer.price.generations
				});
				eligible.push(itemId);
			} catch (error) {
				if (!(error instanceof AgentError) || error.code !== 'unsupported') throw error;
				skipped.push({ itemId, moveId, reason: error.message });
			}
		}
		if (!eligible.length) continue;
		const input = { ...args, itemId: undefined, itemIds: eligible, moveId };
		const prepared = equipmentPlanned(input, await prepareEquipmentQuote(input));
		if ('plan' in prepared) parts.push(prepared.plan);
	}
	if (!parts.length)
		return {
			blocked: {
				characterId,
				priced,
				skipped,
				generations: 0,
				reason: 'There are no eligible item frames to fit.'
			}
		};
	const maximum = +parts.reduce((sum, part) => sum + part.maximum, 0).toFixed(2);
	const warnings = [...new Set(parts.flatMap(({ price }) => price.warnings as string[]))];
	const first = parts[0];
	const fittedMoves = parts.map(({ moveId }) => moveId!);
	const fittedItems = [...new Set(priced.map(({ itemId }) => itemId))];
	return {
		unacceptedWarnings: warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			...first,
			moveId: fittedMoves.length === 1 ? fittedMoves[0] : undefined,
			name: fittedMoves.join(', '),
			purpose:
				fittedMoves.length === 1
					? first.purpose
					: message('desktop.generationPurpose.equipmentMoves', {
							character: manifest.name,
							items: fittedItems.map((id) => manifest.items.find((item) => item.id === id)!.name),
							moves: fittedMoves.map((id) => moveName(id, manifest.rig.animations))
						}),
			targetId: undefined,
			maximum,
			checks: parts.reduce((sum, part) => sum + part.checks, 0),
			tier: Math.max(...parts.map(({ tier }) => tier)),
			price: {
				characterId,
				...(moveId && { moveId }),
				...(args.itemIds !== undefined && { itemIds }),
				items: priced,
				directions: [...new Set(priced.flatMap(({ directions }) => directions))],
				priced,
				skipped,
				generations: maximum,
				warnings,
				minimumTier: Math.max(...parts.map(({ tier }) => tier))
			},
			binding: parts.map(({ binding }) => binding),
			moveSpecs: (scope) => parts.flatMap(({ moveSpecs }) => moveSpecs!(scope)),
			async start(start) {
				for (const [index, part] of parts.entries()) {
					if (index && moveWorkBlock() === 'move_review') break;
					requireMoveWorkAvailable();
					await part.start(start);
				}
			}
		}
	};
}

/** Both fixes priced for the same item, move and facings, so an agent can compare them or retry with the other one. */
async function itemFixOptions(args: Args, chosen: ItemFix) {
	return Promise.all(
		ITEM_FIXES.map(async (fix) => {
			const result = await prepareEquipmentQuote({ ...args, fix }).then(
				({ price }) => ({ price }),
				(error: unknown) => {
					if (error instanceof AgentError && error.code === 'unsupported') return { error };
					throw error;
				}
			);
			return {
				fix,
				...result,
				option: {
					...itemFixChoice(fix),
					default: fix === 'repair',
					eligible: 'price' in result,
					...('price' in result
						? {
								generations: Math.ceil(result.price.generations),
								minimumTier: result.price.minimumTier,
								...(fix !== chosen && { retry: retryArgs(args, { fix }) })
							}
						: { ineligibleReason: result.error.message })
				}
			};
		})
	);
}

export async function equipmentPlan(
	args: Args,
	signal = new AbortController().signal
): Promise<Planned> {
	const dryRun = args.dryRun === true;
	const fix = ITEM_FIXES.find((option) => option === args.fix);
	if (
		!fix &&
		(args.moveIds !== undefined || args.itemId === undefined || args.moveId === undefined)
	)
		return equipmentBatch(args, signal);
	if (fix && (!text(args.itemId) || !text(args.moveId)))
		throw new AgentError('A fix requires one itemId and one moveId.');
	if (!fix) return equipmentPlanned(args, await prepareEquipmentQuote(args));
	// A fix shows both choices priced in a dry run, and an ineligible one answers with the other as a correction.
	const prepared = await prepareEquipmentQuote(args).catch((error: unknown) => {
		if (error instanceof AgentError && error.code === 'unsupported') return error;
		throw error;
	});
	if (!dryRun && !(prepared instanceof AgentError)) return equipmentPlanned(args, prepared);
	const options = await itemFixOptions(args, fix);
	const modelOptions = options.map(({ option }) => option);
	const steps = (chosen: ItemFix) => [
		{
			model: itemFixChoice(chosen).model,
			role:
				chosen === 'redraw'
					? 'Draws the item again on the chosen views, for you to compare before keeping it.'
					: 'Repaints only the item area on the chosen views, keeping its design.'
		}
	];
	const fit = {
		job: `${fix} of ${text(args.itemId)} on ${text(args.moveId)}`,
		fix,
		directions: (args.directions ?? []) as Json
	};
	if (prepared instanceof AgentError) {
		const other = options.find((entry) => entry.fix !== fix && 'price' in entry);
		if (!other) throw prepared;
		const correction = {
			text: `Retry as a dry run with fix "${other.fix}".`,
			fix: other.fix,
			retry: retryArgs(args, { fix: other.fix })
		};
		return {
			blocked: { fix, eligible: false, reason: prepared.message, correction },
			modelOptions,
			modelSelection: modelSelection({
				eligible: false,
				steps: steps(fix),
				defaultSource: 'explicit',
				fit,
				reason: prepared.message,
				correction
			})
		};
	}
	return {
		...equipmentPlanned(args, prepared),
		modelOptions,
		modelSelection: modelSelection({
			eligible: true,
			steps: steps(fix),
			defaultSource: 'explicit',
			fit
		})
	};
}

function equipmentPlanned(
	args: Args,
	{ manifest, items, specs, offerHash, price }: Awaited<ReturnType<typeof prepareEquipmentQuote>>
): Planned {
	const { characterId, moveId } = price;
	const [item] = items;
	const move = moveName(moveId, manifest.rig.animations);
	const checks = specs.reduce((sum, spec) => sum + itemJointChecks(manifest, spec), 0);
	return {
		unacceptedWarnings: price.warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'equipment',
			characterId,
			moveId,
			// Several items share one receipt, which reports each one's outcome from price.items.
			targetId: 'itemId' in price ? price.itemId : undefined,
			name: moveId,
			purpose:
				items.length > 1
					? message('desktop.generationPurpose.equipmentItems', {
							character: manifest.name,
							items: items.map(({ name }) => name).join(', '),
							move
						})
					: message(
							price.fix === 'redraw'
								? 'desktop.generationPurpose.redrawEquipment'
								: price.fix === 'repair'
									? 'desktop.generationPurpose.repairEquipment'
									: 'desktop.generationPurpose.equipment',
							{
								character: manifest.name,
								item: item.name,
								slot: slotLabelMessage(manifest, item.slot),
								move
							}
						),
			maximum: price.generations,
			checks,
			tier: price.minimumTier,
			price,
			binding: offerHash,
			admit: requireMoveWorkAvailable,
			moveSpecs: (activityScope) =>
				specs.map((spec) => ({ ...spec, seed: freshSeed(), activityScope })),
			async start({ receipt }) {
				const current = await prepareEquipmentQuote(args).catch((error: unknown) => {
					if (
						error instanceof ProjectNotFoundError ||
						(error instanceof AgentError && error.code === 'unsupported')
					)
						throw new WorkAdmissionError('move_changed', 'busy');
					throw error;
				});
				if (current.offerHash !== offerHash) throw new WorkAdmissionError('move_changed', 'busy');
				for (const [index, spec] of specs.entries()) {
					if (index && moveWorkBlock() === 'move_review') break;
					requireMoveWorkAvailable();
					if (pendingMoves(characterId).some((move) => move.id === moveId)) throw changed();
					await startMove(
						characterId,
						{ ...spec, seed: freshSeed(), activityScope: receipt.activityId },
						false,
						requireMoveWorkAvailable
					);
				}
			}
		}
	};
}
