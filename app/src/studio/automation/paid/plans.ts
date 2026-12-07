import { app } from '../../../lib/app.svelte.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { pngSize } from '../../../lib/image/png.ts';
import {
	readReference,
	REFERENCE_MAX_MB,
	type ReferenceSize
} from '../../../lib/image/reference.ts';
import { opaqueBox } from '../../../lib/rig/normalize.ts';
import { DEFAULT_MOVE, type DirectionName } from '../../../lib/rig/rig.ts';
import { clipKind } from '../../../lib/runtime/timeline.js';
import { rigReady, setupRedoMoves } from '../../../lib/rig/setup.ts';
import {
	loadProject,
	ProjectNotFoundError,
	type StoredProject
} from '../../../lib/store/project.ts';
import * as db from '../../../lib/store/db.ts';
import type { Manifest } from '../../../lib/store/manifest.ts';
import { unzip } from '../../../lib/store/zip.ts';
import { LocalizedError, message, PreflightWarning, type Message } from '../../../lib/message.ts';
import { handSide } from '../../../lib/compose/compose.ts';
import { MOVE_TEMPLATES } from '../../../lib/pixellab/routes.ts';
import { moveLooks } from '../../appearanceDescription.ts';
import {
	autoFrame,
	characterReference,
	draftErrors,
	facingOf,
	freshSeed,
	MODEL_IDS,
	newCharacterDraft,
	type CharacterModel,
	setPreset,
	styleOf,
	TRAITS,
	TRAIT_KEYS,
	writeDetails,
	writeNudeBase,
	writeTrait
} from '../../characterConfig.ts';
import { clipNameId } from '../../clipName.ts';
import {
	bodyMoveIssue,
	itemMoveOffer,
	moveMinimumTier,
	movePreflightWarnings,
	partialMoveFrameIssue,
	reservedMove,
	type CreateSpec,
	type MoveSpec
} from '../../create.ts';
import {
	moveModels,
	openingCreationSettings,
	resolveMoveFramePreference
} from '../../creationSettings.ts';
import { quotedItemOffer } from '../../itemFitLabels.ts';
import { ITEM_FIXES, itemFixSpec, type ItemFix } from '../../itemFix.ts';
import { reviewItemStanding } from '../../../lib/items/run.ts';
import { savedSetupPlan, setupGens } from '../../setup.ts';
import { itemRoute, newItemSpec, standingCoverage, type NewItemInput } from '../../itemRoute.ts';
import {
	defaultMoveFrameCount,
	moveFrameCounts,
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
	isAuthoredAction,
	itemJointChecks,
	moveEstimate,
	moveFrames,
	moveTemplate,
	partialMoveTemplateIssue,
	redrawModelFitsSource,
	retainedTemplateRoutes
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
import { itemNameFrom, moveName, nameFrom, namesOffHandItem } from '../../model.ts';
import { managedMoveAccess } from '../../pixelLabCharacterLink.ts';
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
import { stoppedSetupRefusal } from './setupStopped.ts';
import { categories, slotLabelMessage } from '../../slots.ts';
import {
	doc,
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
	checkAbort,
	isEditableCharacter,
	MoveAdmissionError,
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

/** reference.png from a ZIP in the approved intake folder, fitted to `fit` as Studio's reference picker does. `limit`: the
 *  largest PNG side the model takes, when it has one. */
export async function referenceFromZip(
	input: unknown,
	fit: ReferenceSize,
	limit: number | undefined,
	signal: AbortSignal
) {
	const { fileName, archiveSha256 } = input as { fileName: string; archiveSha256: string };
	if (!/^[0-9a-f]{64}$/.test(archiveSha256))
		throw new AgentError('archiveSha256 must be a 64-character lowercase hexadecimal checksum.');
	const { readAgentZip } = await import('../../../desktop/agentFolder.ts');
	const { file } = await readAgentZip(fileName, signal);
	const bytes = new Uint8Array(await file.arrayBuffer());
	checkAbort(signal);
	if ((await sha256(bytes)) !== archiveSha256)
		throw new AgentError(
			'The reference ZIP changed. Check the file and its checksum.',
			'not_ready'
		);
	checkAbort(signal);
	const entries = await unzip(bytes);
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
	const reference = await readReference(
		new File([png as Uint8Array<ArrayBuffer>], 'reference.png', { type: 'image/png' }),
		fit,
		false
	);
	checkAbort(signal);
	return reference;
}

const CHARACTER_STEPS: Record<CharacterModel, string> = {
	v3: 'Draws the standing views and registers them as a V3 character.',
	pro: 'Draws the standing views.',
	'pro-flash': 'Draws the standing views.',
	standard: 'Draws all eight standing views in standard mode.'
};

export async function characterPlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const details = text(args.details);
	if (!details) throw new AgentError('Describe the character first.');
	if (args.model !== undefined && !MODEL_IDS.some((id) => id === args.model))
		throw new AgentError(`Choose a character model: ${MODEL_IDS.join(', ')}.`);
	const model = MODEL_IDS.find((id) => id === args.model) ?? 'v3';
	const draft = newCharacterDraft();
	setPreset(draft, String(args.directions ?? 'eight'));
	if (typeof args.bodySize === 'number') draft.body = args.bodySize;
	if (args.underwear === false) writeNudeBase(draft, true);
	for (const [trait, value] of Object.entries(args.traits ?? {})) {
		const key = TRAIT_KEYS.find((key) => key === trait);
		if (!key) throw new AgentError(`Unknown character trait "${trait}".`);
		const option = TRAITS[key].options.find(
			(option) => option.toLowerCase() === text(value).toLowerCase()
		);
		if (!option) throw new AgentError(`Choose a supported value for "${trait}".`);
		writeTrait(draft, key, option);
	}
	writeDetails(draft, details);
	const frame = autoFrame(draft.body ?? 0);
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
			seed: freshSeed(),
			acceptedWarnings: warnings.map(({ id }) => id),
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
			binding: { ...spec, seed: null },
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

/** Setup's price now, or null when it needs a choice first (its own dry run then says which). */
async function rigSetupGens(saved: Awaited<ReturnType<typeof loadProject>>) {
	try {
		return await setupGens(await savedSetupPlan(saved));
	} catch (error) {
		if (error instanceof LocalizedError) return null;
		throw error;
	}
}

const heldWithoutRig = (generations: number | null) =>
	`This held item would be drawn without measured hand positions, because the character's rig is not set up, so it would likely fail its grip checks. Run setup_character_rig first (${generations === null ? 'its dry run gives the price' : `about ${generations} generations`}), then price this item again.`;

const OFF_HAND_ITEM =
	'A bow or shield is held in the off hand (the left hand), but this slot is checked against the right hand, so it would likely fail its grip checks. Unless the user asked for the right hand, price it again with slot off_hand.';

export async function itemPlan(args: Args): Promise<Planned> {
	const { id, ...ctx } = await characterTarget(args);
	if (doc.id !== id) throw changed();
	const { manifest } = ctx.rec;
	const prompt = text(args.prompt);
	if (!prompt) throw new AgentError('Describe the item first.');
	const input: NewItemInput = {
		slot: text(args.slot),
		name: text(args.name) || itemNameFrom(prompt),
		prompt
	};
	// A new item is drawn for a Wardrobe slot, never the base body.
	requireSlotIn(
		input.slot,
		categories(manifest).map(({ key }) => key)
	);
	let quote = itemRoute.plan(manifest.rig, ctx, input);
	// A held item drawn without measured hand positions fails its grip checks, so it waits for the rig instead. A brand-new
	// character has no joints at all and is planned as a direct edit from the start, so its rig is checked directly.
	const rigSetup =
		handSide(manifest, input.slot) && (quote.jointViews.length > 0 || !rigReady(ctx.rec, false))
			? { tool: 'setup_character_rig' as const, generations: await rigSetupGens(ctx) }
			: undefined;
	if (quote.jointViews.length) {
		// Direct edit is itself priced. Measuring new standing joints needs a separate Studio review.
		input.method = 'anchor';
		quote = itemRoute.plan(manifest.rig, ctx, input);
	}
	const { gens, minimumTier, calls, cells, minutes, method, model } = quote;
	const poseIssues = [
		...(rigSetup ? [heldWithoutRig(rigSetup.generations)] : []),
		// Studio's New item hint: its grip checks expect the slot's own hand.
		...(handSide(manifest, input.slot) === 'right' && namesOffHandItem(prompt)
			? [OFF_HAND_ITEM]
			: []),
		...quote.poseIssues
	];
	const { anims, dirs, clipDirs, standing } = standingCoverage(ctx);
	// The item's frames on saved Moves are separate paid work, so the user approving this price learns it is not all.
	const otherMoves = manifest.rig.animations.flatMap((clip) =>
		clipKind(clip) === 'move' && !anims.includes(clip.id) ? [clip.id] : []
	);
	const price = {
		calls,
		frames: cells,
		generations: gens,
		minutes,
		minimumTier,
		method,
		model,
		standingClip: standing!,
		directions: dirs,
		clipDirections: Object.fromEntries(anims.map((clip) => [clip, clipDirs?.[clip] ?? dirs])),
		...(poseIssues.length > 0 && { warnings: poseIssues }),
		...(rigSetup && { rigSetupFirst: rigSetup }),
		...(otherMoves.length > 0 && {
			posingNotIncluded: {
				moves: otherMoves,
				note: 'This price draws the item only on the standing pose. On these saved Moves it stays hidden (or follows a joint approximately) until pose_equipment fits it there: paid, priced with its dry run once the item is saved. When the request needs the item on them, such as an export of the finished character, tell the user posing comes next and costs more, then pose before exporting.'
			}
		})
	};
	const modelFitRoutes = quote.fitRoutes;
	input.method = method;
	input.model = model;
	const standingInputs = reviewItemStanding(ctx.rec, { ...newItemSpec(ctx, input), method });
	return {
		modelFitRoutes,
		// Studio shows pose issues as a notice and still draws, so they need the user's review, not a refusal.
		unacceptedWarnings: poseIssues.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'item',
			characterId: id,
			name: input.name,
			purpose: message('desktop.generationPurpose.item', {
				character: manifest.name,
				item: input.name,
				slot: slotLabelMessage(manifest, input.slot)
			}),
			maximum: gens,
			checks: 0,
			tier: minimumTier,
			price,
			binding: { characterId: id, input, rig: manifest.rig, standingInputs },
			async start({ receipt, revision, setTarget }) {
				const draft = await startItem(input, {
					projectId: id,
					gens: +gens.toFixed(2),
					rig: JSON.stringify(manifest.rig),
					keyRevision: revision,
					standingInputs,
					paidScope: receipt.activityId
				});
				if (typeof draft !== 'string') throw changed();
				const completion = paidItemCompletion(draft);
				await Promise.all([setTarget(draft), completion]);
			}
		}
	};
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

export async function movePlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const { id: characterId, rec, project } = await characterTarget(args);
	const manifest = rec.manifest;
	const action = text(args.action);
	const redraw = text(args.redraw);
	const prompt = text(args.prompt);
	if ((action && redraw) || (!action && !redraw && !prompt))
		throw new AgentError('Provide an action, a prompt, or a move to redraw.');
	const name = text(args.name);
	if (name && redraw)
		throw new AgentError('A redraw keeps the Move’s name. Rename it with edit_identity.');
	// Like the Studio, a described Move is named from its first words unless a name is given.
	const id =
		redraw ||
		(name
			? clipNameId(name).slice(0, 24)
			: action ||
				clipNameId(prompt.split(/[,.]/)[0].split(/\s+/).slice(0, 2).join(' ')).slice(0, 24));
	if (!id) throw new AgentError('Choose a move name with letters or numbers.');
	const prior = manifest.rig.animations.find((move) => move.id === id);
	if ((redraw && (!prior || prior.kind === 'state')) || (!redraw && prior))
		throw new AgentError(
			redraw ? 'No saved body move has that id.' : 'That move already exists. Use redraw.'
		);
	const reserved = reservedMove(id, !!prior);
	if (reserved) throw reserved;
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
		: redraw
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
			'Choose a saved source clip and an available cell from inspect_character.'
		);
	}
	const preferences = openingCreationSettings('moves');
	const looping =
		typeof args.loop === 'boolean'
			? args.loop
			: (prior?.moveLoop ?? prior?.loop ?? templateLoops(action || redraw));
	const canonical = moveTemplatePrompt(action || redraw, looping);
	const suggested = promptSuggestions('move').find(
		(suggestion) => suggestion.action === action
	)?.prompt;
	const description = prompt || prior?.source?.action_description || suggested || canonical;
	const builtIn = (action || redraw) && description.trim() === canonical;
	const motionAction = builtIn ? action || redraw : undefined;
	const keptFrames = prior && dirs.length < drawn.length ? prior.cells : undefined;
	const priorModels = dirs.flatMap((dir) => {
		const route = moveModels.find((option) => option === prior?.sources?.[dir]?.route);
		return route ? [route] : [];
	});
	if (args.model !== undefined && !moveModels.some((option) => option === args.model))
		throw new AgentError(`Choose a Move model: ${moveModels.join(', ')}.`);
	const explicitModel = moveModels.find((option) => option === args.model);
	let defaultModel = priorModels[0] ?? preferences.model;
	let defaultSource: DefaultSource = priorModels.length ? 'retained' : 'settings';
	if (selectedSource && prior) {
		const targetFrames =
			keptFrames ?? moveFrames(manifest, { action: motionAction, frames: prior.cells });
		defaultModel =
			[...priorModels, 'skeleton-v3' as const, ...moveModels].find(
				(option) =>
					redrawModelFitsSource(option, true, motionAction) &&
					moveFrameCounts(option, manifest.rig.cell.w).includes(targetFrames)
			) ?? 'pixminimax';
		defaultSource = priorModels.includes(defaultModel) ? 'retained' : 'sourceFallback';
	}
	const model = explicitModel ?? defaultModel;
	const linkedFor = (option: MoveAnimationModel) =>
		option === 'skeleton-v3' &&
		!startFrom &&
		manifest.rig.sideFacingAngle !== 22.5 &&
		(!isAuthoredAction(motionAction) || Object.hasOwn(MOVE_TEMPLATES, motionAction))
			? rec.character
			: undefined;
	const linked = linkedFor(model);
	if (linked?.id && (!app.key || app.keyRejected))
		throw new AgentError(
			'Connect PixelLab in Studio to check the saved character skeleton.',
			'needs_user'
		);
	const access = linked?.id ? await managedMoveAccess(app.key, linked, project, signal) : undefined;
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
		!prior && !builtIn ? resolveMoveFramePreference(option, preferences.frames, canvas) : undefined;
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
		const optionAccess = option === model ? access : undefined;
		const spec: MoveSpec = {
			id,
			action: motionAction,
			text: description,
			frames: prior?.cells ?? 8,
			animation: {
				model: option,
				loop: looping,
				...(frames !== undefined ? { frameCount: frames } : {})
			},
			motionSource: optionAccess?.source ?? 'standalone',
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
		const issue =
			frames !== undefined && keptFrames !== undefined && frames !== keptFrames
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
		return { option, frames, spec, issue, quote: issue ? undefined : moveEstimate(manifest, spec) };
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
		retryArgs(args, { model: option, ...(frames !== undefined && { frames }) });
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
					const frameCounts = moveFrameCounts(option, canvas).filter(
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
									generations: Math.ceil(quote!.gens),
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
	const fit = {
		job: `${chosen.quote?.frames ?? chosenFrames ?? 'default'} frames in ${dirs.length} ${dirs.length === 1 ? 'direction' : 'directions'} from ${selectedSource ? `${selectedSource.clip} cell ${selectedSource.cell}` : startFrom ? 'the saved Move’s starting pose' : 'Standing'}, ${builtIn ? `built-in ${motionAction} motion` : 'described motion'}`,
		source: selectedSource
			? { clip: selectedSource.clip, cell: selectedSource.cell }
			: startFrom
				? 'savedMove'
				: 'standing',
		action: motionAction ?? null,
		motion: builtIn ? 'builtIn' : 'described',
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
	spec.acceptedWarnings = preflight.map(({ id }) => id);
	const stranded = redraw ? strandedItems(manifest, id, dirs) : [];
	const named = prompt ? itemsNamedIn(manifest, prompt) : [];
	const warnings = [
		...warningsOf(preflight).map((warning) =>
			warning.id === 'frame-room-move' ? { ...warning, text: frameRoomText(warning.text) } : warning
		),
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
	const maximum = Math.ceil(quote.gens);
	const minimumTier = moveMinimumTier(manifest, spec);
	const version = moveRigVersion(rec);
	const price: Record<string, Json> = {
		moveId: id,
		model,
		frames: quote.frames,
		directions: dirs,
		generations: maximum,
		minimumTier,
		warnings
	};
	if (selectedSource) {
		price.startFrom = { clip: selectedSource.clip, cell: selectedSource.cell };
		price.startingJointChecks = spec.approvedStartChecks ?? [];
	}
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
		plan: {
			kind: 'move',
			characterId,
			moveId: id,
			name: id,
			purpose: message(
				redraw ? 'desktop.generationPurpose.redrawMove' : 'desktop.generationPurpose.addMove',
				{ character: manifest.name, move: moveName(id, manifest.rig.animations) }
			),
			maximum,
			checks: quote.checks,
			tier: minimumTier,
			price,
			binding: { characterId, version, spec: { ...spec, seed: null } },
			admit: requireMoveWorkAvailable,
			async start({ receipt }) {
				const now = await db.get<StoredProject>('projects', characterId);
				requireMoveWorkAvailable();
				if (
					!now ||
					moveRigVersion(now) !== version ||
					now.character?.verifyStanding !== rec.character?.verifyStanding ||
					(selectedSource &&
						startFrom &&
						!moveSourceMatches(now.manifest, startFrom, dirs, now.bodyFitting)) ||
					moveLooks(now) !== moveLooks(rec) ||
					Object.hasOwn(now.moveReviews ?? {}, id) ||
					pendingMoves(characterId).some((move) => move.id === id)
				)
					throw changed();
				await startMove(
					characterId,
					{ ...spec, activityScope: receipt.activityId },
					false,
					requireMoveWorkAvailable
				);
			}
		}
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
		return 'Choose a saved item and move from inspect_character.';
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

async function prepareEquipmentQuote(args: Args) {
	const { id: characterId, rec, project } = await characterTarget(args);
	const { manifest } = rec;
	const itemId = text(args.itemId);
	const moveId = text(args.moveId);
	const request = itemFixRequest(args, manifest);
	const item = request
		? manifest.items.find((entry) => entry.id === itemId)
		: extendable(manifest, itemId);
	const redo = setupRedoMoves(rec);
	// The offer uses its fixed planning seed. A fresh seed belongs to the admitted run.
	const offer = request
		? itemFixOffer(manifest, itemId, moveId, request, redo, rec)
		: quotedItemOffer(manifest, itemId, moveId, currentItemDrawing(), {
				images: project.images,
				redo,
				record: rec
			});
	if (!item || offer?.gens == null || !offer.specs.length || offer.gens <= 0)
		throw new AgentError(
			offer?.error ? displayNestedMessage(offer.error) : unposedReason(manifest, itemId, moveId),
			'unsupported'
		);
	const directions = offer.specs.flatMap((spec) => spec.dirs ?? []);
	const minimumTier = Math.max(...offer.specs.map((spec) => moveMinimumTier(manifest, spec, rec)));
	const price = {
		characterId,
		itemId,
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
		item,
		specs: offer.specs,
		offerHash,
		price: { ...price, unposed: offer.unposed.map(displayNestedMessage) }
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

export async function equipmentPlan(args: Args): Promise<Planned> {
	const dryRun = args.dryRun === true;
	const fix = ITEM_FIXES.find((option) => option === args.fix);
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
	{ manifest, item, specs, offerHash, price }: Awaited<ReturnType<typeof prepareEquipmentQuote>>
): Planned {
	const { characterId, moveId, itemId } = price;
	const checks = specs.reduce((sum, spec) => sum + itemJointChecks(manifest, spec), 0);
	return {
		unacceptedWarnings: price.warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'equipment',
			characterId,
			moveId,
			targetId: itemId,
			name: moveId,
			purpose: message(
				price.fix === 'redraw'
					? 'desktop.generationPurpose.redrawEquipment'
					: price.fix === 'repair'
						? 'desktop.generationPurpose.repairEquipment'
						: 'desktop.generationPurpose.equipment',
				{
					character: manifest.name,
					item: item.name,
					slot: slotLabelMessage(manifest, item.slot),
					move: moveName(moveId, manifest.rig.animations)
				}
			),
			maximum: price.generations,
			checks,
			tier: price.minimumTier,
			price,
			binding: offerHash,
			admit: requireMoveWorkAvailable,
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
				for (const spec of specs) {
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
