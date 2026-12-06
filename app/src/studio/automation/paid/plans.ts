import { app } from '../../../lib/app.svelte.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { displayNestedMessage } from '../../../lib/i18n.ts';
import { pngSize } from '../../../lib/image/png.ts';
import { readReference, REFERENCE_MAX_MB } from '../../../lib/image/reference.ts';
import { opaqueBox } from '../../../lib/rig/normalize.ts';
import { missingDirections } from '../../../lib/dress/dress.ts';
import { DEFAULT_MOVE } from '../../../lib/rig/rig.ts';
import { setupRedoMoves } from '../../../lib/rig/setup.ts';
import {
	loadProject,
	ProjectNotFoundError,
	type StoredProject
} from '../../../lib/store/project.ts';
import * as db from '../../../lib/store/db.ts';
import { unzip } from '../../../lib/store/zip.ts';
import { message, PreflightWarning, type Message } from '../../../lib/message.ts';
import { MOVE_TEMPLATES } from '../../../lib/pixellab/routes.ts';
import { moveLooks } from '../../appearanceDescription.ts';
import {
	autoFrame,
	characterReference,
	draftErrors,
	facingOf,
	freshSeed,
	newCharacterDraft,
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
import { reviewItemStanding } from '../../../lib/items/run.ts';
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
import { itemNameFrom, moveName, nameFrom } from '../../model.ts';
import { managedMoveAccess } from '../../pixelLabCharacterLink.ts';
import { promptSuggestions } from '../../promptSuggestions.svelte.ts';
import { moveRigVersion } from '../../replaceMove.ts';
import { currentItemDrawing } from '../../settingsDefaults.svelte.ts';
import {
	modelChoice,
	modelSelection,
	retryArgs,
	type DefaultSource,
	type ModelGuidanceInputs,
	type ModelSelectionInput
} from './modelGuidance.ts';
import { MODEL_NAMES } from '../../modelPickerOptions.ts';
import { categories, slotLabelMessage } from '../../slots.ts';
import {
	doc,
	flushSave,
	paidItemCompletion,
	moveWorkBlock,
	pendingMoves,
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
	UUID_V4,
	WorkAdmissionError,
	type Json
} from '../contract.ts';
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

async function characterReferenceFromZip(input: unknown, frame: number, signal: AbortSignal) {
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
	const limit = characterReference.v3.max;
	if (!dimensions?.w || !dimensions.h || Math.max(dimensions.w, dimensions.h) > limit)
		throw new AgentError(`Use a valid reference PNG no larger than ${limit} × ${limit} px.`);
	checkAbort(signal);
	const reference = await readReference(
		new File([png as Uint8Array<ArrayBuffer>], 'reference.png', { type: 'image/png' }),
		{ width: frame, height: frame },
		false
	);
	checkAbort(signal);
	return reference;
}

export async function characterPlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const details = text(args.details);
	if (!details) throw new AgentError('Describe the character first.');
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
		draft.reference = await characterReferenceFromZip(args.referenceZip, frame, signal);
	}
	const issues = draftErrors(draft);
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
		...styleOf(draft)
	};
	const reference = draft.reference;
	if (reference) {
		const { base64, width, height } = reference;
		spec.reference = { base64, width, height };
	}
	const quote = estimate(spec);
	const price = {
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
		errors
	};
	if (errors.length) return { blocked: price };
	return {
		unacceptedWarnings: warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'character',
			name: spec.name,
			purpose: message('desktop.generationPurpose.character', { character: spec.name }),
			characterId: `rig-${crypto.randomUUID()}`,
			maximum: quote.maxGens,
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
	if (quote.jointViews.length) {
		// Direct edit is itself priced. Measuring new standing joints needs a separate Studio review.
		input.method = 'anchor';
		quote = itemRoute.plan(manifest.rig, ctx, input);
	}
	const { gens, minimumTier, calls, cells, minutes, method, model, poseIssues } = quote;
	const { anims, dirs, clipDirs, standing } = standingCoverage(ctx);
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
		...(poseIssues.length > 0 && { warnings: poseIssues })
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

function requireMoveWorkAvailable(changedWhileSaving = false) {
	const reason = moveWorkBlock();
	if (reason) throw new MoveAdmissionError(reason);
	if (changedWhileSaving) throw new WorkAdmissionError('move_changed', 'not_ready');
}

export async function movePlan(args: Args, signal: AbortSignal): Promise<Planned> {
	const { id: characterId, rec, project } = await characterTarget(args);
	requireMoveWorkAvailable();
	const manifest = rec.manifest;
	const action = text(args.action);
	const redraw = text(args.redraw);
	const prompt = text(args.prompt);
	if ((action && redraw) || (!action && !redraw && !prompt))
		throw new AgentError('Provide an action, a prompt, or a move to redraw.');
	const id =
		redraw ||
		action ||
		clipNameId(prompt.split(/[,.]/)[0].split(/\s+/).slice(0, 2).join(' ')).slice(0, 24);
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
	const warnings = warningsOf(movePreflightWarnings(project, spec));
	spec.acceptedWarnings = warnings.map(({ id }) => id);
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

async function prepareEquipmentQuote(args: Args) {
	const { id: characterId, rec, project } = await characterTarget(args);
	requireMoveWorkAvailable();
	const { manifest } = rec;
	const itemId = text(args.itemId);
	const moveId = text(args.moveId);
	const item = extendable(manifest, itemId);
	// The offer uses its fixed planning seed. A fresh seed belongs to the admitted run.
	const offer = quotedItemOffer(manifest, itemId, moveId, currentItemDrawing(), {
		images: project.images,
		redo: setupRedoMoves(rec),
		record: rec
	});
	if (!item || offer?.gens == null || !offer.specs.length || offer.gens <= 0) {
		throw new AgentError(
			offer?.error
				? displayNestedMessage(offer.error)
				: item &&
					  manifest.rig.animations.some(({ id }) => id === moveId) &&
					  !missingDirections(manifest, item, moveId).length
					? // Complete coverage: posing again would not change how it looks, and other paid tools would make new artwork.
						`"${item.name}" already has frames for every direction of ${moveId}, so there is nothing to pose. Do not use add_move or create_item to change how it looks. Tell the user they can fix individual frames in Studio.`
					: 'There are no priced missing frames to pose for this item and move.',
			'unsupported'
		);
	}
	const directions = offer.specs.flatMap((spec) => spec.dirs ?? []);
	const minimumTier = Math.max(...offer.specs.map((spec) => moveMinimumTier(manifest, spec, rec)));
	const price = {
		characterId,
		itemId,
		moveId,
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
	requireMoveWorkAvailable();
	return {
		manifest,
		item,
		specs: offer.specs,
		offerHash,
		price: { ...price, unposed: offer.unposed.map(displayNestedMessage) }
	};
}

export async function equipmentPlan(args: Args): Promise<Planned> {
	requireMoveWorkAvailable();
	const dryRun = args.dryRun === true;
	if (!dryRun && !UUID_V4.test(text(args.requestId)))
		throw new AgentError(
			'Use a new UUID v4 requestId to pose equipment. Repeat the same ID to recover its receipt.'
		);
	const { manifest, item, specs, offerHash, price } = await prepareEquipmentQuote(args);
	const { characterId, moveId, itemId } = price;
	return {
		unacceptedWarnings: price.warnings.length > 0 && args.acceptWarnings !== true,
		plan: {
			kind: 'equipment',
			characterId,
			moveId,
			targetId: itemId,
			name: moveId,
			purpose: message('desktop.generationPurpose.equipment', {
				character: manifest.name,
				item: item.name,
				slot: slotLabelMessage(manifest, item.slot),
				move: moveName(moveId, manifest.rig.animations)
			}),
			maximum: price.generations,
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
