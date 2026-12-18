<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { ownerGuidance } from './tabGuidance.svelte.ts';
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	// Add a move: an authored action (raw skeleton-v3 keypoints from the rest pose, S3) or a described one (pixminimax motion,
	// re-rendered through raw skeleton-v3).
	import { MediaQuery } from 'svelte/reactivity';
	import PromptField from './PromptField.svelte';
	import { defaultSuggestions, promptSuggestions } from './promptSuggestions.svelte.ts';
	import {
		actionModels,
		mannequinClipsToReview,
		moveActions,
		savedClipAction,
		savedMoveAction,
		describedAction,
		groupMoveActions,
		presetFallbackModel,
		skeletonPresetMode,
		type MoveAction
	} from './moveActions.ts';
	import type { EnhanceSpec } from './promptEnhance.ts';
	import Sheet from './Sheet.svelte';
	import DirectionCompass from './DirectionCompass.svelte';
	import Help from './Help.svelte';
	import ModelPicker from './ModelPicker.svelte';
	import { choiceLabel, choiceModel, type OptionPrice } from './modelPickers.ts';
	import Sprite from './Sprite.svelte';
	import SourcePreview from './SourcePreview.svelte';
	import PlaybackPicker from './experience/PlaybackPicker.svelte';
	import { bodyClipThumbnail } from './moveThumbnails.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import ReferenceField from './ReferenceField.svelte';
	import type { PickedReference } from '../lib/image/reference.ts';
	import { base64ToBytes, decodePng } from '../lib/image/png.ts';
	import PaidReview from './PaidReview.svelte';
	import {
		automaticMoveEnd,
		characterActionTemplate,
		gaitTemplate,
		defaultMoveFrameCount,
		moveTemplatePrompt,
		moveReferenceEnd,
		moveFrameCounts,
		templateLoops,
		type MoveAnimationModel,
		type MoveAnimationOptions,
		type MoveFrameReferences
	} from './moveAnimationOptions.ts';
	import { onDestroy, tick, untrack } from 'svelte';
	import { default as ApiPeek } from './ApiPeek.svelte';
	import { movePlan } from './apiPlans.ts';
	import { formDrafts } from './formDrafts.ts';
	import * as db from '../lib/store/db.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import type { DirectionName } from '../lib/store/manifest.ts';
	import { clipKeypoints } from '../lib/items/items.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { captureSubmitCredential, live, queue } from '../lib/pixellab/queue.ts';
	import { RequestStoppedError } from '../lib/pixellab/paid-results.ts';
	import { standingRegistrationPlan, standingRegistrationSeed } from './moveRegistration.ts';
	import { DEFAULT_MOVE, DIRECTIONS, type RigAnimation } from '../lib/rig/rig.ts';
	import { cellImg } from '../lib/compose/compose.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import { lastPlaybackCell, playbackClips } from '../lib/runtime/timeline.js';
	import {
		moveReferenceView,
		moveStartImages,
		moveStandingInputs,
		moveStandingInputsMatch,
		moveStartMatches,
		moveSourceMatches,
		moveSourceMissingViews,
		resolveMoveSource,
		savedReplacementSource
	} from './moveSource.ts';
	import { matchingMoveStates, moveStartingPose } from './moveStartingPose.ts';
	import { clipNameId, sameClipName } from './clipName.ts';
	import { stateCaptureNameIssue } from './moveActions.svelte.ts';
	import { stateAttempts } from './stateRecovery.ts';
	import {
		isGeneratedState,
		measureStateJoints,
		quoteStateJointFit,
		saveStateJointFit,
		type StateJointFitQuote,
		type StateJointFitReview
	} from './stateJointFit.ts';
	import {
		MOVE_STEPS,
		b64,
		bodyMoveIssue,
		partialMoveFrameIssue,
		reviewItemFitStanding,
		reviewItemMove,
		reservedMove,
		reviewMoveRecovery,
		reviewMoveResults,
		moveStartChanged,
		savedItemFramesUsable,
		movePreflightWarnings,
		moveStartUploads,
		skeletonMoveReview,
		moveMinimumTier,
		type MovePaidOption,
		type MovePaidReview,
		type MoveSpec,
		type BodyPaletteRepairPlan,
		type KeepBodyPlan,
		type MeasurementRecoveryPlan
	} from './create.ts';
	import {
		EST,
		builtInMotion,
		dirsToCheckStart,
		moveFrames,
		moveMotionFrames,
		moveTemplate,
		usesMoveTemplate,
		pricesOnRegisteredCanvas,
		partialMoveTemplateIssue,
		redrawModelFitsSource,
		retainedTemplateRoutes,
		isAuthoredAction,
		itemFitEstimate,
		moveEstimate,
		moveModelFitsBody,
		rigMoveActions,
		savedRigAction,
		characterBody,
		characterMoveActions,
		humanoidBody,
		STANDING_REGISTRATION_GENS
	} from './movePricing.ts';
	import { MOVE_TEMPLATES } from '../lib/pixellab/routes.ts';
	import { managedMoveAccess, type ManagedMoveAccess } from './pixelLabCharacterLink.ts';
	import {
		activeStoredProject,
		ui,
		doc,
		store,
		isDemo,
		moving,
		settingUp,
		startMove,
		studioRetrySpec,
		activityScopeFor,
		queueMoves,
		keepMoveBody,
		matchMoveBodyColors,
		continueStoppedMove,
		retryMoveMeasurements,
		resolveRepairReview,
		dismissMove,
		frameEditsBlocked,
		duringCharacterEdit,
		makeRoomFor,
		toast,
		openProject,
		pendingMoves,
		withKey,
		withStateHandoff,
		generationPurchase,
		takeImport
	} from './state.svelte.ts';
	import ImportMovesPane from './ImportMovesPane.svelte';
	import DrawImportMenu from './DrawImportMenu.svelte';
	import { canDraw, cancelLaunch, drawClip, drawOrImportOpener } from './drawing.svelte.ts';
	import ImportFoot from './ImportFoot.svelte';
	import { MoveImporter } from './moveImporter.svelte.ts';
	import { leaveSheetForm, showSheetPage } from './sheetPage.ts';
	import { bodyQualityNote, displayMoveJob, moveLabel, plainReasonMessage } from './model.ts';
	import { displayMove } from './displayMove.ts';
	import { affectedMoveDirections, moveCandidateMatches } from './replaceMove.ts';
	import { displayDirection as directionLabel, displayDirectionShort } from './displayDirection.ts';
	import { displayDirectionList } from './displayDirectionProblem.ts';
	import { ANGLES } from './characterConfig.ts';
	import { ArrowUp, Check, ChevronRight, Circle, CircleAlert } from './icons.ts';
	import type { Img } from '../lib/image/png.ts';
	import { opaqueBox } from '../lib/rig/normalize.ts';
	import { app, showUsdFunding } from '../lib/app.svelte.ts';
	import { GENERATION_RECOMMENDATION, tierDecision } from '../lib/pixellab/plans.ts';
	import TierNotice from './TierNotice.svelte';
	import { displayError, displayMessage, errorMessage } from '../lib/i18n.ts';
	import {
		errorKey,
		errorTranslation,
		LocalizedError,
		message,
		sameMessage,
		type Message
	} from '../lib/message.ts';
	import { displayNestedMessage } from './nestedMessage.ts';
	import { formatNumber, t, type WhisperKey } from 'whisper-i18n/svelte';
	import ReportButton from './ReportButton.svelte';
	import ProblemNotice from './ProblemNotice.svelte';
	import { requestFailure } from './problemSummary.ts';
	import {
		creationDefaults,
		moveModels,
		openingCreationSettings,
		resolveMoveFramePreference
	} from './creationSettings.ts';

	const m = $derived(store.project?.manifest);
	let rec = $state.raw<StoredProject | null>(null);
	// The character whose record was last read: until it is, readiness is unknown and nothing claims setup is needed.
	let recFor = $state('');
	let recAttempt = $state.raw<{ failure: typeof moving.error; seed?: number }>({ failure: '' });
	let recError = $state('');
	// Re-read after a failure (a move saves its body and finished item views before failing, and Try again is priced from
	// them) and after Frame size replaced the character.
	$effect(() => {
		const id = doc.id;
		const failure = moving.error;
		const seed = moving.spec?.seed;
		void store.project;
		void moving.done;
		let current = true;
		if (!isDemo())
			void db.get<StoredProject>('projects', id).then(
				(r) => {
					if (!current) return;
					rec = r ?? null;
					recFor = id;
					recAttempt = { failure, seed };
					recError = '';
				},
				(error: unknown) => {
					if (!current) return;
					rec = null;
					recFor = failure ? id : '';
					recAttempt = { failure, seed };
					recError = displayError(error);
					if (!failure) toast(errorMessage(error), { tone: 'danger', error });
				}
			);
		return () => {
			current = false;
		};
	});
	const ok = $derived(!!m && !!rec && recFor === doc.id);
	const bodyFitting = $derived(recFor === doc.id ? rec?.bodyFitting : undefined);
	const sourceClips = $derived(playbackClips(m?.rig.animations ?? []));
	const have = $derived(new Set(sourceClips.filter((a) => a.kind === 'move').map((a) => a.key)));
	const stateIds = $derived(
		new Set(sourceClips.filter((a) => a.kind === 'state').map((a) => a.key))
	);
	const pendingIds = $derived(pendingMoves(doc.id).map((s) => s.id));
	const suggestions = $derived(promptSuggestions('move'));
	const savedPrompts = $derived.by(() => {
		const defaults = defaultSuggestions('move');
		return suggestions.filter(
			(entry) =>
				!defaults.some(
					(base) =>
						base.id === entry.id && base.prompt === entry.prompt && base.title === entry.title
				)
		);
	});
	const redrawTarget = untrack(() => ui.redrawMove);
	const copyTarget = untrack(() => ui.copyMove);
	ui.copyMove = '';
	const savedDraft = formDrafts.move?.projectId === doc.id ? formDrafts.move : undefined;
	const draft =
		!redrawTarget && !copyTarget && (!savedDraft?.copyOf || savedDraft.reopen)
			? savedDraft
			: undefined;
	if (draft && !draft.regeneration) formDrafts.move = undefined;
	const copyOf = copyTarget || draft?.copyOf;
	const copyBack = !!copyOf && (draft?.copyBack ?? untrack(() => ui.returnTo === 'clip'));
	if (copyBack && copyOf && draft?.reopen) {
		ui.clip = copyOf;
		ui.returnTo = 'clip';
	}
	const copySource = $derived(m?.rig.animations.find(({ id }) => id === copyOf));
	const initialCopy = untrack(() => copySource);
	function suggestedCopyName(source: string) {
		const root =
			(clipNameId(moveLabel(source, m?.rig.animations)) || source).slice(0, 48) + '-copy';
		const reserved = [
			...pendingIds,
			...Object.keys(store.moveReviews),
			...stateAttempts(rec).map(({ id }) => id)
		];
		let id = root;
		for (let suffix = 2; m && stateCaptureNameIssue(m, id, reserved); suffix++)
			id = `${root}-${suffix}`;
		return moveLabel(id);
	}
	const initialCopyName =
		draft?.copyName ?? (copyOf ? untrack(() => suggestedCopyName(copyOf)) : '');
	let copyName = $state(initialCopyName);
	let sourceId = $state<string | undefined>(draft?.source?.clip);
	let sourceCell = $state<number | undefined>(draft?.source?.cell);
	const hasStanding = $derived.by(
		() =>
			!!m &&
			!!targetDirs.length &&
			targetDirs.every((direction) => {
				const source = moveReferenceView(m, {}, direction);
				const image = source && store.project?.images.get(source.image);
				return image && opaqueBox(image);
			})
	);
	const fallbackSource = $derived.by(() => {
		const manifest = m;
		const images = store.project?.images;
		if (sourceId !== undefined || hasStanding || staleStanding || !manifest || !images) return;
		for (const { key, clip } of sourceClips)
			for (const cell of new Set(clip?.frames.map(({ cell }) => cell) ?? [])) {
				const source = resolveMoveSource(
					manifest,
					{ clip: key, cell },
					targetDirs,
					false,
					bodyFitting
				);
				if (
					source &&
					targetDirs.every((direction) => {
						const view = source.views[direction];
						const image = view && images.get(view.image);
						return !!image && !!opaqueBox(image);
					})
				)
					return source;
			}
	});
	const selectedSource = $derived(sourceId ?? fallbackSource?.clip ?? DEFAULT_MOVE);
	const sourceClip = $derived(sourceClips.find(({ key }) => key === selectedSource)?.clip);
	// Standing stays offered even when an import has rest views but no Standing clip.
	const startClips = $derived(
		!hasStanding || sourceClips.some(({ key }) => key === DEFAULT_MOVE)
			? sourceClips
			: [{ id: 'standing', key: DEFAULT_MOVE, kind: 'state' as const }, ...sourceClips]
	);
	const sourceFrames = $derived([...new Set(sourceClip?.frames.map(({ cell }) => cell) ?? [])]);
	const selectedCell = $derived(sourceCell ?? fallbackSource?.cell);
	const startCell = $derived(selectedCell ?? (sourceClip && lastPlaybackCell(sourceClip)));
	// Standing without a clip is the saved rest views themselves.
	const restArt = (direction: DirectionName) => {
		const mirror = m?.rig.directions.find(({ id }) => id === direction)?.mirrorOf;
		const hash = m && moveReferenceView(m, {}, mirror ?? direction)?.image;
		const art = hash && store.project?.images.get(hash);
		return art ? (mirror ? flipH(art) : art) : null;
	};
	// Every facing the start frame has, mirrored ones included, for the shared turning preview.
	const startPreviews = $derived.by(() => {
		const project = store.project;
		const clip = selectedSource;
		const rest = clip === DEFAULT_MOVE;
		if (!project || (startCell === undefined && !rest)) return [];
		return project.manifest.rig.directions
			.map(({ id }) => ({
				direction: id,
				image: rest ? restArt(id) : sourceThumbnail(clip, startCell!, id)
			}))
			.filter(({ image }) => image && opaqueBox(image))
			.sort(
				(left, right) => DIRECTIONS.indexOf(left.direction) - DIRECTIONS.indexOf(right.direction)
			);
	});
	const sourceThumbnail = (clip: string, cell: number, direction: DirectionName = ui.dir) => {
		const project = store.project;
		const base = project?.manifest.items.find((item) => item.id === project.manifest.rig.baseItem);
		if (!project || !base?.layers[0]) return null;
		const facing =
			project.manifest.rig.directions.find(({ id }) => id === direction) ??
			project.manifest.rig.directions[0];
		return facing ? (cellImg(project, base.layers[0], clip, facing.id, cell) ?? null) : null;
	};
	const reopen = draft?.reopen;
	if (reopen) delete draft.reopen;
	const redrawFallbackModel: MoveAnimationModel = 'pixminimax';
	const preferences = !draft && !redrawTarget ? openingCreationSettings('moves') : undefined;
	const modelPreference = draft?.modelPreference ?? preferences?.model;
	const advancedId = $props.id();
	let startField = $state.raw<HTMLDivElement>();
	// Advanced is a second column on a centered sheet with room for two, and an accordion otherwise.
	const roomy = new MediaQuery('min-width: 840px');
	const sideBySide = $derived(roomy.current && (ui.size === 'expanded' || ui.size === 'medium'));
	// Advanced starts open when a restored draft already changed something there, so no choice is hidden.
	let advancedOpen = $state(
		draft?.advancedOpen ??
			(!!(draft?.frameReferences && Object.keys(draft.frameReferences).length) ||
				(draft?.animation?.model !== undefined && draft.animation.model !== redrawFallbackModel))
	);
	const showAdvanced = $derived(sideBySide && advancedOpen);
	// The column opens beside the top of the form, away from the toggle, so bring its first control into view.
	async function toggleAdvanced() {
		advancedOpen = !advancedOpen;
		if (!advancedOpen) return;
		await tick();
		const first = document
			.getElementById(`${advancedId}-advanced`)
			?.querySelector<HTMLElement>('select, input, button, [tabindex="0"]');
		first?.scrollIntoView({ block: 'nearest' });
		first?.focus();
	}
	let modelChoice = $state<MoveAnimationModel | undefined>(
		draft?.picker === undefined ? draft?.animation?.model : draft.modelChoice
	);
	let picker = $state(draft?.picker ?? (copyOf || draft?.text ? 'custom' : ''));
	let templatePrompt = $state(draft?.animation?.templatePrompt ?? '');
	const savedCustomFrames =
		draft?.savedCustomFrames ??
		(typeof preferences?.frames === 'number' ? preferences.frames : undefined);
	let frameChoice = $state<number | null | undefined>(
		draft?.frameChoice === undefined ? draft?.animation?.frameCount : draft.frameChoice
	);
	let action = $state(draft?.action ?? '');
	let replaceSelected = $state(draft?.replace ?? false);
	let text = $state(draft?.text ?? '');
	// Only text the user typed counts as unsaved: a chosen action or a loaded move prompt does not.
	let textTyped = $state(false);
	let loopChoice = $state<boolean | undefined>(
		draft?.loop ?? initialCopy?.moveLoop ?? initialCopy?.loop
	);
	let frameReferences = $state<MoveFrameReferences<PickedReference>>(draft?.frameReferences ?? {});
	let referenceDirection = $state<DirectionName>();
	let frameTabWidths = $state<Partial<Record<DirectionName, number>>>({});
	let frameLabelWidths = $state<Partial<Record<DirectionName, number>>>({});
	let startLoading = $state(false);
	let endLoading = $state(false);
	let confirm = $state.raw<{ kind: 'start' | 'loop'; accept: () => void }>();
	let loopChange = 0;
	let customStartAcknowledged = false;
	const replacing = $derived(!copyOf && replaceSelected && have.has(action));
	const savedMove = $derived(m?.rig.animations.find((a) => a.id === action));
	const catalogAccess = $derived(accessFor(rec?.character?.id));
	// A linked character whose body PixelDoll never recorded (an import) offers only PixelLab's native actions until the
	// free probe names its body, so nothing listed or restored belongs to another body. Saved moves restore after it.
	// The probe names the body; before it, the rig's own record or the body its saved PixelLab clips prove through the
	// current link, which only the record holds: until it loads, only the rig's own record counts.
	const bodyUnknown = $derived(
		rec
			? !!rec.character?.id && !characterBody(rec, catalogAccess?.access?.bodyTemplate)
			: !m?.rig.template
	);
	const catalog = $derived(
		rec
			? characterMoveActions(rec, catalogAccess?.access?.bodyTemplate)
			: bodyUnknown
				? moveActions(undefined, humanoidBody(m?.rig ?? {}))
				: rigMoveActions(m?.rig ?? {})
	);
	// A saved move opened for redraw waits for the character and its probe. A probe that cannot name the body restores it
	// as a custom action carrying its saved wording, and typing in the meantime keeps the custom action.
	let restoreOnBody = $state(draft?.restoreOnBody);
	$effect(() => {
		const id = restoreOnBody;
		if (!id || !rec || (bodyUnknown && !catalogAccess)) return;
		restoreOnBody = undefined;
		untrack(() => {
			if (action !== id || !replacing) return;
			picker = restoredPicker(id);
			restoreSaved(id);
			if (picker === 'custom' && templatePrompt.trim()) text = `${text}\n${templatePrompt.trim()}`;
		});
	});
	const savedAction = (clip?: RigAnimation) =>
		rec ? savedRigAction(catalog, rec, clip) : savedMoveAction(catalog, clip);
	const actionOptions = $derived(
		catalog.filter(({ id }) => !stateIds.has(id) && !reservedMove(id))
	);
	const preset = $derived(actionOptions.find((entry) => entry.id === picker));
	const ownStart = $derived(!!(preset?.skeleton || preset?.native));
	const customMode = $derived(!!picker && !preset);
	const looping = $derived(
		loopChoice ??
			(replacing ? (savedMove?.moveLoop ?? savedMove?.loop) : undefined) ??
			preset?.loop ??
			templateLoops(action)
	);
	const draftRegeneration = $derived.by(() => {
		const reference = draft?.regeneration;
		if (!reference || !Object.hasOwn(store.moveReviews, reference.id)) return;
		const { spec } = store.moveReviews[reference.id];
		if (spec.seed === reference.seed && spec.activityScope === reference.activityScope)
			return reference;
	});
	// Ids allow only a-z, 0-9, - and _ (rig.ts): a description in another script gets the first free "move-N".
	const moveIdTaken = (id: string) =>
		have.has(id) ||
		stateIds.has(id) ||
		pendingIds.includes(id) ||
		Object.hasOwn(store.moveReviews, id);
	const freeMoveId = () => {
		let n = 1;
		while (moveIdTaken(`move-${n}`)) n++;
		return `move-${n}`;
	};
	const copyId = $derived(clipNameId(copyName));
	const copyNameIssue = $derived(
		copyOf &&
			m &&
			stateCaptureNameIssue(m, copyId, [
				...pendingIds,
				...Object.keys(store.moveReviews),
				...stateAttempts(rec).map(({ id }) => id)
			])
	);
	const id = $derived.by(() => {
		if (copyOf) return text.trim() ? copyId : '';
		if (replacing) return action;
		if (
			draftRegeneration &&
			draft &&
			(draft.skeletonRetry ||
				(picker === draft.picker && (preset || text.trim() === draft.text.trim())))
		)
			return draftRegeneration.id;
		if (preset) return preset.id;
		if (!text.trim()) return '';
		const name = clipNameId(text.trim().split(/[,.]/)[0].split(/\s+/).slice(0, 2).join(' ')).slice(
			0,
			24
		);
		if (!name) return freeMoveId();
		// A ready-made action's own name stays free for that action.
		if (have.has(name) || !catalog.some((entry) => entry.id === name)) return name;
		const custom = `${name.slice(0, 17)}-custom`;
		return moveIdTaken(custom) ? freeMoveId() : custom;
	});
	const availableDirs = $derived(
		m?.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id) ?? []
	);
	let selectedDirs = $state<DirectionName[]>(draft?.dirs ?? untrack(() => [...availableDirs]));
	const targetDirs = $derived(
		replacing || draftRegeneration?.id === id
			? availableDirs.filter((d) => selectedDirs.includes(d))
			: availableDirs
	);
	const standingInputs = $derived(
		rec && recFor === doc.id ? moveStandingInputs(rec, {}, targetDirs) : undefined
	);
	const staleStanding = $derived(
		!!rec &&
			!!standingInputs &&
			!moveStandingInputsMatch(rec, { approvedStandingInputs: standingInputs }, targetDirs)
	);
	const sourceSelection = $derived(
		sourceId === undefined && !fallbackSource
			? undefined
			: { clip: selectedSource, cell: selectedCell }
	);
	const explicitFrame = $derived(!ownStart && sourceSelection && selectedSource !== DEFAULT_MOVE);
	let startFromMove = $state(draft?.startFromMove);
	const savedStartMove = $derived(copyOf || (replacing ? action : startFromMove));
	const startFrom = $derived(
		!ownStart && m
			? ((sourceId === undefined && savedStartMove
					? savedReplacementSource(m, savedStartMove, targetDirs)
					: undefined) ??
					(explicitFrame && sourceSelection
						? resolveMoveSource(
								m,
								{ ...sourceSelection, cell: startCell },
								targetDirs,
								false,
								bodyFitting
							)
						: undefined))
			: undefined
	);
	let fitBusy = $state(false);
	let fitQuote = $state.raw<StateJointFitQuote | null>(null);
	let fitReview = $state.raw<StateJointFitReview | null>(null);
	let fitError = $state<Message | string | null>(null);
	const fitLifetime = new AbortController();
	onDestroy(() => fitLifetime.abort());

	function selectSource(clip: string) {
		sourceId = clip;
		sourceCell = undefined;
		fitQuote = null;
		fitReview = null;
		fitError = null;
	}

	async function fitAction(work: () => Promise<void>) {
		if (fitBusy) return;
		fitBusy = true;
		fitError = null;
		try {
			await work();
		} catch (error) {
			fitError = errorMessage(error);
		} finally {
			fitBusy = false;
		}
	}

	function checkFitCost() {
		const projectId = doc.id;
		const stateId = selectedSource;
		if (!stateId || fitBusy) return;
		if (!app.key || app.keyRejected) {
			connectForMove(projectId);
			return;
		}
		void fitAction(async () => {
			fitQuote = await quoteStateJointFit(projectId, stateId);
		});
	}

	function measureFit() {
		const quote = fitQuote;
		if (!quote || fitBusy || ui.waitingForTab) return;
		withStateHandoff(() => {
			if (fitQuote !== quote || fitBusy || fitLifetime.signal.aborted) return;
			fitQuote = null;
			void fitAction(async () => {
				fitReview = await measureStateJoints(quote, fitLifetime.signal);
			});
		});
	}

	function saveFit() {
		const review = fitReview;
		if (!review || fitBusy) return;
		fitReview = null;
		void fitAction(async () => {
			await saveStateJointFit(review);
		});
	}
	const showFullFrameDirections = $derived(
		targetDirs.every((dir) => (frameLabelWidths[dir] ?? Infinity) <= (frameTabWidths[dir] ?? 0))
	);
	const frameDirection = $derived(
		referenceDirection && targetDirs.includes(referenceDirection)
			? referenceDirection
			: targetDirs[0]
	);
	const frameReference = $derived(frameDirection ? frameReferences[frameDirection] : undefined);
	// What a move starts from when no Start frame is uploaded: the chosen saved frame, else standing.
	const sourceStart = (direction: DirectionName) =>
		m && moveReferenceView(m, { startFrom }, direction)?.image;
	const standingImage = $derived.by(() => {
		const hash = frameDirection && sourceStart(frameDirection);
		return hash ? (store.project?.images.get(hash) ?? null) : null;
	});
	const affectedMirrors = $derived(
		m
			? affectedMoveDirections(m.rig, targetDirs)
					.filter((dir) => !targetDirs.includes(dir))
					.map(directionLabel)
					.join(', ')
			: ''
	);
	const templateStartBlocked = $derived(
		!!startFrom ||
			(!ownStart && targetDirs.some((direction) => !!frameReferences[direction]?.start))
	);
	const standingMotionId = $derived(
		!templateStartBlocked && rec?.manifest.rig.sideFacingAngle !== 22.5
			? rec?.character?.id
			: undefined
	);
	const registrationPlan = $derived(
		rec &&
			store.project &&
			!rec.character?.id &&
			!replacing &&
			!draftRegeneration &&
			!templateStartBlocked
			? standingRegistrationPlan(rec, store.project, targetDirs)
			: undefined
	);
	// PixelLab can't run its own action here: the linked character lacks these views, or there is none and they can't be
	// registered. The action is then drawn from its description, as any custom action is.
	const describesPreset = $derived.by(() => {
		if (!ownStart || !rec || registrationPlan) return false;
		if (!standingMotionId) return true;
		const access = accessFor(standingMotionId)?.access;
		return (
			!!access &&
			!access.templateError &&
			!targetDirs.every((direction) => access.actionTemplateDirections?.includes(direction))
		);
	});
	const managedPreset = $derived(describesPreset ? undefined : preset);
	// A described action is drawn like any custom action, so every model can draw it.
	const presetModels = $derived(managedPreset ? actionModels(managedPreset) : undefined);
	const describing = $derived(
		!preset &&
			((customMode && !draft?.skeletonRetry) ||
				!action ||
				text.trim() !== moveTemplatePrompt(action, looping))
	);
	const canvas = $derived(m?.rig.cell.w ?? 0);
	// The frame count the core falls back to: a replaced clip's cells, otherwise PixelDoll's 8-frame preset.
	const baseFrames = $derived(replacing ? (savedMove?.cells ?? 8) : 8);
	// A partial replacement must keep the saved clip's cell count so redrawn views line up with the kept ones.
	const keptFrames = $derived(
		replacing && targetDirs.length !== availableDirs.length ? savedMove?.cells : undefined
	);
	const fitsKept = (option: MoveAnimationModel) =>
		keptFrames === undefined ||
		(managedPreset?.frames !== undefined
			? option === 'skeleton-v3' && managedPreset.skeleton
				? managedPreset.frames >= keptFrames
				: managedPreset.frames === keptFrames
			: moveFrameCounts(option, canvas).includes(keptFrames));
	const fitsSource = (option: MoveAnimationModel) =>
		(!m || moveModelFitsBody(option, m.rig)) &&
		redrawModelFitsSource(option, !!startFrom, describing ? undefined : action);
	const model = $derived.by((): MoveAnimationModel => {
		if (presetModels?.length) {
			if (modelChoice && presetModels.includes(modelChoice) && fitsKept(modelChoice))
				return modelChoice;
			const preferred = modelPreference;
			if (preferred && presetModels.includes(preferred) && fitsKept(preferred)) return preferred;
			// As add_move does: a body that cannot take the preferred model falls back to V3 when the action offers it.
			const automatic = automaticModel();
			if (presetModels.includes(automatic) && fitsKept(automatic)) return automatic;
			return presetFallbackModel(presetModels.filter(fitsKept)) ?? presetModels[0];
		}
		if (modelChoice && fitsKept(modelChoice)) return modelChoice;
		return automaticModel();
	});
	function automaticModel(): MoveAnimationModel {
		if (!replacing) {
			const preferred = modelPreference ?? creationDefaults.moves.model;
			return m && !moveModelFitsBody(preferred, m.rig) ? 'v3' : preferred;
		}
		const preferred =
			keptFrames ??
			(m && moveFrames(m, { action: describing ? undefined : action, frames: baseFrames }));
		const fitsPreferred = (option: MoveAnimationModel) =>
			preferred !== undefined && moveFrameCounts(option, canvas).includes(preferred);
		for (const dir of targetDirs) {
			const route = savedMove?.sources?.[dir]?.route;
			if (route && route !== 'import' && fitsSource(route) && fitsPreferred(route)) return route;
		}
		return fitsSource('skeleton-v3') && fitsPreferred('skeleton-v3')
			? 'skeleton-v3'
			: (moveModels.find((option) => fitsSource(option) && fitsPreferred(option)) ??
					redrawFallbackModel);
	}
	const templateChoice = $derived(managedPreset?.native);
	const actionTemplate = $derived(characterActionTemplate(model, templateChoice));
	const selectedSkeleton = $derived(model === 'skeleton-v3' ? managedPreset?.skeleton : undefined);
	const offersFit = $derived(
		model === 'skeleton-v3' &&
			isGeneratedState(sourceClip) &&
			m &&
			sourceSelection &&
			!Object.values(startFrom?.views ?? {}).some((view) => view?.guideInvalidated) &&
			!resolveMoveSource(m, sourceSelection, targetDirs, true, bodyFitting)
	);
	const usesSavedFrames = $derived(!replacing && describing && frameChoice === undefined);
	const describedTarget = $derived(
		describesPreset && preset?.frames !== undefined
			? replacing
				? (savedMove?.cells ?? preset.frames)
				: preset.frames
			: undefined
	);
	// Model-valid counts for this character's actual canvas; the same object prices and submits the move.
	function framesFor(option: MoveAnimationModel) {
		// A described action keeps its own length, a redraw the saved clip's as add_move does, or the nearest this model
		// draws.
		if (describedTarget !== undefined) {
			const counts = moveFrameCounts(option, canvas);
			return {
				counts: [],
				user: undefined,
				chosen:
					keptFrames === undefined
						? defaultMoveFrameCount(option, canvas, describedTarget)
						: counts.includes(keptFrames)
							? keptFrames
							: undefined
			};
		}
		if (managedPreset?.frames !== undefined)
			return {
				counts: [],
				user: undefined,
				chosen:
					keptFrames !== undefined && option === 'skeleton-v3' && fitsKept(option)
						? keptFrames
						: undefined
			};
		const counts = moveFrameCounts(option, canvas);
		const user =
			keptFrames === undefined
				? resolveMoveFramePreference(
						option,
						(ownStart ? undefined : usesSavedFrames ? savedCustomFrames : frameChoice) ?? 'auto',
						canvas
					)
				: undefined;
		return {
			counts,
			user,
			chosen: keptFrames !== undefined && counts.includes(keptFrames) ? keptFrames : user
		};
	}
	const modelFrames = $derived(framesFor(model));
	const frameCounts = $derived(modelFrames.counts);
	const userFrameCount = $derived(modelFrames.user);
	const frameFallback = $derived(
		usesSavedFrames && savedCustomFrames !== undefined && userFrameCount === undefined
	);
	const chosenFrameCount = $derived(modelFrames.chosen);
	const describedFrames = $derived(describedTarget === undefined ? undefined : chosenFrameCount);
	const animationFor = (
		option: MoveAnimationModel,
		frameCount = framesFor(option).chosen
	): MoveAnimationOptions => ({
		model: option,
		loop: looping,
		...(characterActionTemplate(option, templateChoice) ? { templateAction: templateChoice } : {}),
		...(option === 'skeleton-v3' && managedPreset?.skeleton
			? {
					skeletonPreset: managedPreset.skeleton,
					...(templatePrompt.trim() ? { templatePrompt: templatePrompt.trim() } : {})
				}
			: {}),
		...(frameCount === undefined ? {} : { frameCount }),
		...(!ownStart && Object.keys(frameReferences).length
			? {
					references: Object.fromEntries(
						targetDirs.flatMap((direction) => {
							const value = frameReferences[direction];
							if (!value) return [];
							const compact = (reference: PickedReference) => ({
								width: reference.width,
								height: reference.height,
								base64: reference.base64
							});
							return [
								[
									direction,
									{
										...(value.start ? { start: compact(value.start) } : {}),
										...(option !== 'skeleton-v3' && value.end !== undefined
											? { end: value.end ? compact(value.end) : null }
											: {})
									}
								]
							];
						})
					)
				}
			: {})
	});
	const animationOptions = $derived(animationFor(model, chosenFrameCount));
	let managedMotion = $state<{
		id: string;
		key: string;
		access?: ManagedMoveAccess;
		error?: string;
		/** The probe's own failure, for Report. */
		cause?: unknown;
	}>();
	let motionProbe = $state(0);
	const managedMotionId = $derived(
		(preset?.skeleton ||
			(!preset && (describing || !isAuthoredAction(action) || !!MOVE_TEMPLATES[action]))) &&
			!draft?.skeletonRetry
			? standingMotionId
			: undefined
	);
	const managedFor = (option: MoveAnimationModel) =>
		option === 'skeleton-v3'
			? managedMotionId
			: characterActionTemplate(option, templateChoice)
				? standingMotionId
				: undefined;
	const managedId = $derived(managedFor(model));
	// One free probe supplies both canvas and the registered body catalog.
	const catalogAccessId = $derived(rec?.character?.id);
	// The open Model list prices Skeleton V3 too, which needs the same free motion check.
	let pricingModels = $state(false);
	$effect(() => {
		// Only the form reads PixelLab: a failed move, a review or Import shown in its place reads nothing.
		const formShown = ok && !skeletonReview && !progress && !importPage && !isDemo();
		const id = formShown ? (catalogAccessId ?? managedId) : undefined;
		const key = app.key;
		const project = store.project;
		const character = rec?.character;
		void motionProbe;
		// Nothing may keep claiming the character's motion once its key or the character itself is gone.
		if (!id || !key || app.keyRejected || !project || character?.id !== id) {
			managedMotion = undefined;
			return;
		}
		const controller = new AbortController();
		managedMotion = undefined;
		void managedMoveAccess(key, character, project, controller.signal).then(
			(access) => {
				if (!controller.signal.aborted) managedMotion = { id, key, access };
			},
			(error: unknown) => {
				if (!controller.signal.aborted)
					managedMotion = { id, key, error: displayError(error), cause: error };
			}
		);
		return () => controller.abort();
	});
	function accessFor(managed: string | undefined) {
		return managedMotion?.id === managed && managedMotion?.key === app.key
			? managedMotion
			: undefined;
	}
	const motionAccess = $derived(accessFor(managedId));
	const accessError = $derived(
		motionAccess?.cause ?? (ownStart ? motionAccess?.access?.templateError : undefined)
	);
	const templateFits = (access: ManagedMoveAccess | undefined, native = false) =>
		access?.source === 'managed' &&
		(!native || !!access.templateCell) &&
		targetDirs.length > 0 &&
		targetDirs.every((direction) =>
			(native ? access.actionTemplateDirections : access.templateDirections)?.includes(direction)
		);
	const advancedNote = $derived(
		[
			choiceLabel('move', model),
			choiceModel('move', model),
			targetDirs.some(
				(direction) =>
					frameReferences[direction]?.start ||
					(model !== 'skeleton-v3' && frameReferences[direction]?.end)
			)
				? t('moveSheet.customFrames')
				: ''
		]
			.filter(Boolean)
			.join(' · ')
	);
	// Redrawing some views of a saved move keeps that move's route: when its kept views were not drawn by a PixelLab
	// template, the redrawn views take the described route too, so one move never mixes two motions.
	const keepsDescribedRoute = $derived(
		replacing && m && retainedTemplateRoutes(m, id, targetDirs).includes(null)
	);
	const motionFor = (option: MoveAnimationModel, animation = animationFor(option)) => {
		const managed = managedFor(option);
		const access = accessFor(managed)?.access;
		const native = !!animation.templateAction;
		const explicitPreset = native || !!animation.skeletonPreset;
		const spec = {
			id,
			motionSource: explicitPreset
				? ('managed' as const)
				: managed && app.key && !app.keyRejected
					? access?.source
					: ('standalone' as const),
			action: draft?.skeletonRetry
				? draft.skeletonRetry.review.action
				: preset
					? preset.authored || (describesPreset && gaitTemplate(preset.id))
						? preset.id
						: undefined
					: describing
						? undefined
						: action,
			text: preset
				? describesPreset
					? describedAction(preset, templatePrompt)
					: preset.prompt
				: text.trim(),
			frames: baseFrames,
			replace: replacing,
			animation: pricesOnRegisteredCanvas({ animation })
				? {
						...animation,
						templateCell: access?.templateCell ?? (registrationPlan ? m?.rig.cell : undefined)
					}
				: animation,
			startFrom
		};
		if (explicitPreset) return spec;
		// Only when the template would take over the redrawn views; any other route already matches the kept ones.
		// These actions name mannequin clips, which another registered body cannot run.
		return moveTemplate(spec) &&
			(keepsDescribedRoute ||
				(access && (access.skeletonBody !== 'mannequin' || !templateFits(access))))
			? { ...spec, action: undefined }
			: spec;
	};
	const motion = $derived(motionFor(model, animationOptions));
	// Only a custom action has an opening to match: a ready-made one brings its own start.
	const startingPose = $derived(
		customMode &&
			sourceId === undefined &&
			!replacing &&
			!draft?.skeletonRetry &&
			!startFrom?.replacement &&
			!targetDirs.some((direction) => frameReferences[direction]?.start)
			? moveStartingPose(text, builtInMotion(motion))
			: undefined
	);
	const matchingStates = $derived(
		store.project && startingPose && startingPose !== 'uncertain'
			? matchingMoveStates(store.project, startingPose, targetDirs, bodyFitting)
			: []
	);
	// A character without Standing can already start from a matching State.
	const openingHint = $derived(
		!!startingPose && !matchingStates.some(({ id }) => id === selectedSource)
	);

	async function useMatchingState(clip: string) {
		selectSource(clip);
		await tick();
		startField?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus();
	}

	const selectedRegistration = $derived(
		motion.motionSource === 'managed' && usesMoveTemplate(motion) ? registrationPlan : undefined
	);
	// Resolve the same route as the request, without an explicit count.
	const defaultFrames = $derived(
		managedPreset?.frames ??
			describedFrames ??
			(m ? moveFrames(m, motionFor(model, { model })) : baseFrames)
	);
	const shownFrames = $derived(userFrameCount ?? defaultFrames);
	const regeneration = $derived(draftRegeneration?.id === id ? draftRegeneration : undefined);
	const skeletonRetry = draft?.skeletonRetry;
	function motionIssueFor(option: MoveAnimationModel, motion: ReturnType<typeof motionFor>) {
		const manifest = m;
		if (copyOf && !copySource) return t('moveSheet.changedDuringEdit');
		if (copyNameIssue) return t(copyNameIssue);
		if (action && replaceSelected !== have.has(action)) return t('moveSheet.changedDuringEdit');
		if (Object.hasOwn(store.moveReviews, id) && !regeneration)
			return t('moveSheet.checkpoint.ready', { move: nice(id) });
		if (!manifest || !id) return '';
		if (motion.animation.templateAction || motion.animation.skeletonPreset) {
			const native = !!motion.animation.templateAction;
			if (!fitsKept(option)) return t('moveSheet.templateRedrawAll');
			if (!registrationPlan) {
				const probe = accessFor(standingMotionId);
				if (
					app.key &&
					!app.keyRejected &&
					(!templateFits(probe?.access, native) ||
						(pricesOnRegisteredCanvas(motion) && !probe?.access?.templateCell) ||
						(!native && probe?.access?.skeletonBody !== motion.animation.skeletonPreset?.body))
				)
					return (
						probe?.error ||
						(probe?.access?.templateError && displayError(probe.access.templateError)) ||
						t(probe?.access ? 'moveSheet.actionUnavailable' : 'moveSheet.templateChecking')
					);
			}
		}
		const templateIssue = partialMoveTemplateIssue(manifest, motion, targetDirs);
		if (templateIssue) return displayError(templateIssue);
		if (
			(!replacing && have.has(id)) ||
			(!have.has(id) &&
				([...stateIds].some((stateId) => sameClipName(stateId, id)) ||
					stateAttempts(rec).some((attempt) => sameClipName(attempt.id, id))))
		)
			return t('moveSheet.duplicateOption', { move: nice(id) });
		if (explicitFrame && !startFrom) {
			const gaps = sourceSelection
				? moveSourceMissingViews(manifest, sourceSelection, targetDirs)
				: [];
			return gaps.length
				? t('moveSheet.startFrom.missingViews', { directions: displayDirectionList(gaps) })
				: t('moveSheet.startFrom.unavailable');
		}
		if (!motion.startFrom && staleStanding) return t('moveSheet.startFrom.changed');
		const missing = targetDirs.filter((direction) => {
			const source = moveReferenceView(manifest, motion, direction);
			const image = source && store.project?.images.get(source.image);
			return !image || !opaqueBox(image);
		});
		if (missing.length)
			return t('moveSheet.startFrom.missingViews', { directions: displayDirectionList(missing) });
		if (
			skeletonRetry &&
			(!regeneration ||
				option !== 'skeleton-v3' ||
				motion.action !== skeletonRetry.review.action ||
				motion.text !==
					(skeletonRetry.review.text ??
						moveTemplatePrompt(
							skeletonRetry.review.action ?? '',
							!!skeletonRetry.review.animation?.loop
						)) ||
				stableStringify(targetDirs) !== stableStringify(skeletonRetry.review.approvedDirs) ||
				stableStringify(startFrom) !== stableStringify(skeletonRetry.review.startFrom))
		)
			return t('moveSheet.checkpoint.changed');
		return (
			bodyMoveIssue(manifest, motion) ||
			(replacing && targetDirs.length
				? partialMoveFrameIssue(manifest, motion, targetDirs.length)
				: '')
		);
	}
	const motionIssue = $derived(motionIssueFor(model, motion));
	const uploadedStarts = $derived(
		targetDirs.flatMap((direction) => {
			const start = motion.animation.references?.[direction]?.start;
			return start ? [[direction, start] as const] : [];
		})
	);
	let checkedUploads = $state.raw<{
		input: typeof uploadedStarts;
		images?: Awaited<ReturnType<typeof moveStartUploads>>;
		error?: Message | string;
	}>();
	$effect(() => {
		const input = uploadedStarts,
			manifest = m,
			dirs = targetDirs;
		if (!manifest || !input.length) return;
		let stale = false;
		const references = Object.fromEntries(
			input.map(([direction, start]) => [direction, { start }])
		);
		void moveStartUploads(manifest, { animation: { model: 'skeleton-v3', references }, dirs }).then(
			(images) => {
				if (!stale) checkedUploads = { input, images };
			},
			(error: unknown) => {
				if (!stale) checkedUploads = { input, error: errorMessage(error) };
			}
		);
		return () => {
			stale = true;
		};
	});
	const uploadIssue = $derived(
		uploadedStarts.length && checkedUploads?.input === uploadedStarts
			? checkedUploads.error
			: undefined
	);
	const checkingUploads = $derived(
		!!uploadedStarts.length && checkedUploads?.input !== uploadedStarts
	);
	// App-side warnings never block a request PixelLab would take: Generate move anyway records them as accepted with the move.
	const preflight = $derived(
		m && store.project && id && targetDirs.length && !motionIssue
			? movePreflightWarnings(
					store.project,
					{
						...motion,
						items: [],
						seed: 0,
						...(replacing || regeneration ? { dirs: [...targetDirs] } : {})
					},
					checkedUploads?.input === uploadedStarts ? checkedUploads.images : undefined
				)
			: []
	);
	// Null while the form cannot price a move; undefined while the managed motion check is still running.
	function estimateFor(option: MoveAnimationModel, motion = motionFor(option)) {
		if (
			!m ||
			!id ||
			!targetDirs.length ||
			reservedMove(id, replacing) ||
			pendingIds.includes(id) ||
			motionIssueFor(option, motion)
		)
			return null;
		if (managedFor(option) && app.key && !app.keyRejected && !motion.motionSource) return undefined;
		return moveEstimate(m, { ...motion, items: [], dirs: targetDirs });
	}
	const formEstimate = $derived(estimateFor(model, motion) ?? null);
	const startChecks = $derived(m ? dirsToCheckStart(m, { ...motion, dirs: targetDirs }) : []);
	function modelPrice(option: MoveAnimationModel): OptionPrice | undefined {
		if (presetModels && !presetModels.includes(option)) return;
		// Like Generate, a managed character's Skeleton V3 price waits for a connection to check its motion.
		if (managedFor(option) && (!app.key || app.keyRejected)) return { kind: 'connect' };
		const estimate = estimateFor(option);
		if (estimate === undefined)
			return { kind: accessFor(managedFor(option))?.error ? 'unavailable' : 'pending' };
		if (!estimate) return;
		// Whole generations, like the Generate button.
		const gens = Math.ceil(estimate.gens);
		return { kind: 'priced', min: gens, max: gens };
	}
	const modelPrices = $derived(
		pricingModels
			? Object.fromEntries(
					moveModels.flatMap((option) => {
						const price = modelPrice(option);
						return price ? [[option, price]] : [];
					})
				)
			: {}
	);
	const worn = $derived(
		Object.values(doc.items).filter((item): item is string => !!item && item !== m?.rig.baseItem)
	);
	const itemFit = $derived.by(() => {
		if (!m || !id || !targetDirs.length || !formEstimate || !worn.length) return;
		try {
			return {
				estimate: itemFitEstimate(
					m,
					{ id, frames: formEstimate.frames },
					targetDirs,
					worn,
					currentItemDrawing(),
					activeStoredProject()
				)
			};
		} catch (error) {
			return { error: displayError(error) };
		}
	});
	const dirs = $derived(targetDirs.length);
	const specAccess = (
		spec: MoveSpec | undefined,
		record: StoredProject | null | undefined = activeStoredProject()
	) => {
		const manifest = record?.manifest ?? (record === null ? undefined : m);
		try {
			if (record && spec?.itemsOnly) reviewItemFitStanding(record, spec);
			return {
				tier: manifest && spec ? moveMinimumTier(manifest, spec, record ?? undefined) : 0,
				error: ''
			};
		} catch (error) {
			return { tier: 0, error: displayError(error) };
		}
	};
	const tierBlocked = (required: number) =>
		tierDecision(app.balance, { required }).kind === 'required';
	const addAccess = $derived(
		specAccess(
			m && id && targetDirs.length && !motionIssue
				? {
						...motion,
						items: [],
						poseStyle: 'visible-side-v1',
						seed: 0,
						...(replacing ? { dirs: [...targetDirs] } : {})
					}
				: undefined
		)
	);
	const addTier = $derived(addAccess.tier);
	const mine = $derived(!!moving.spec && moving.projectId === doc.id);
	// "Queue another move" shows the form over this character's running move; a new move then waits its turn
	ui.moveFormOpen = !!reopen;
	let reviewingSkeletonFor = $state.raw<MoveSpec | null>(null);
	// An item sheet's views that failed a check are kept only on request; with none passing, nothing is chosen yet.
	let keepFailed = $state(false);
	const nothingChosen = $derived(
		!!moving.repairReview?.failed?.length && !moving.repairReview.passClip && !keepFailed
	);
	const skeletonOffer = $derived.by(() => {
		if (!mine || !moving.spec || !m || !rec || !ok || moving.repairReview) return;
		if (
			moving.queued.some((entry) => entry.projectId === doc.id && entry.spec.id === moving.spec?.id)
		)
			return;
		return skeletonMoveReview(
			{ ...rec, manifest: m },
			moving.spec,
			moving.error,
			moving.done ? moving.qualityDirs : []
		);
	});
	const skeletonReview = $derived(
		reviewingSkeletonFor && reviewingSkeletonFor === moving.spec ? skeletonOffer : undefined
	);
	const est = $derived(skeletonReview?.estimate ?? formEstimate);
	const progress = $derived(mine && !ui.moveFormOpen && !skeletonReview);
	const repairReview = $derived(progress ? moving.repairReview : null);
	const busy = $derived(!!moving.spec && !moving.done);
	// The item sheet is a reviewed redraw too: it is compared before it replaces frames (lib/items/run.ts sheetItemMove).
	const sheetRedraw = $derived(!!moving.spec?.redrawItem || moving.spec?.itemMethod === 'sheet');
	const maskedRedraw = $derived(!!moving.spec?.fitItem && moving.spec.itemMethod === 'grid');
	const redrawing = $derived(sheetRedraw || maskedRedraw);
	// Only a failed attempt has saved frames to recover; a finished or accepted one is already saved.
	const savedItemFrames = $derived(
		!!moving.error && !moving.done && savedItemFramesUsable(moving.spec, moving.error, $queue.jobs)
	);
	const repriceItemRetry = (spec: MoveSpec) =>
		spec.itemsOnly && (!spec.itemMethod || spec.itemMethod === 'grid');
	const reviewItemRetry = (record: StoredProject, spec: MoveSpec) => {
		const { manifest } = record;
		const measured =
			spec.measureItemJoints &&
			spec.dirs?.every((dir) => clipKeypoints(manifest.rig, spec.id, dir));
		return reviewItemMove(
			manifest,
			measured ? { ...spec, measureItemJoints: undefined } : spec,
			setupRedoMoves(record),
			record
		);
	};
	const retryQuote = $derived.by((): { spec?: MoveSpec; error?: string } => {
		if (!moving.spec) return {};
		const spec = {
			...moving.spec,
			reuseItemFrames: undefined,
			measurementRecovery: undefined,
			bodyPaletteRepair: undefined,
			recoveryQuote: undefined,
			moveReplay: undefined,
			itemPoseApproval: undefined
		};
		if (!repriceItemRetry(spec)) return { spec };
		// A replacement with a new seed cannot reuse the previous replacement's saved batches.
		if (spec.replaceItemFrames) spec.seed = 0;
		if (
			recFor !== moving.projectId ||
			recAttempt.failure !== moving.error ||
			recAttempt.seed !== moving.spec.seed
		)
			return {};
		if (!rec) return { error: recError };
		try {
			return { spec: reviewItemRetry(rec, spec) };
		} catch (error) {
			return { error: displayError(error) };
		}
	});
	const retrySpec = $derived(retryQuote.spec);
	const resumeRegistration = $derived(
		!!retrySpec?.templateRegistration && (recFor !== moving.projectId || !rec?.character?.id)
	);
	const registrationReceipt = $derived.by(() => {
		if (!resumeRegistration) return;
		const error = moving.error;
		const failure =
			error instanceof RequestStoppedError
				? $queue.jobs.find((job) => job.id === error.recordId)
				: undefined;
		return failure?.endpoint === '/create-character-v3'
			? failure
			: $queue.jobs.find(
					(job) =>
						(job.activityScope === retrySpec?.templateRegistration?.scope ||
							(moving.progress?.step === 'register' && moving.progress.recIds.includes(job.id))) &&
						job.endpoint === '/create-character-v3'
				);
	});
	const unusableRegistration = $derived(
		!!registrationReceipt &&
			!live(registrationReceipt) &&
			(registrationReceipt.state !== 'done' ||
				!(registrationReceipt.response as { character_id?: string } | undefined)?.character_id)
	);
	const retryAccess = $derived(
		retryQuote.error
			? { tier: 0, error: retryQuote.error }
			: specAccess(retrySpec, rec?.id === moving.projectId ? rec : null)
	);
	const retryPlan = $derived(
		moving.error && retrySpec && !retryAccess.error && !resumeRegistration
			? movePlan(
					rec?.id === moving.projectId ? rec : null,
					repriceItemRetry(retrySpec) ? retrySpec : { ...retrySpec, seed: undefined }
				)
			: []
	);
	const retryTier = $derived(retryAccess.tier);
	const recoveryAccess = $derived(
		specAccess(
			moving.spec ?? undefined,
			rec?.id === moving.projectId ? rec : (activeStoredProject(moving.projectId) ?? null)
		)
	);
	const recoveryTier = $derived(recoveryAccess.tier);
	const retryGens = $derived(
		resumeRegistration && retrySpec?.templateRegistration
			? +(
					retrySpec.templateRegistration.moveGens +
					(registrationReceipt && !unusableRegistration ? 0 : STANDING_REGISTRATION_GENS)
				).toFixed(2)
			: Math.ceil(
					retrySpec && repriceItemRetry(retrySpec)
						? (retrySpec.itemReview?.gens ?? 0)
						: retryPlan.reduce((sum, call) => sum + (call.generations ?? 0), 0)
				)
	);
	const ownQueued = $derived(moving.queued.filter((q) => q.projectId === moving.projectId));
	// Another character's failed move holds every new move until its attempt is resolved.
	const holder = $derived(
		!mine && moving.spec && (moving.error || moving.repairReview)
			? (store.projects.find((p) => p.id === moving.projectId)?.name ??
					t('moveSheet.thatCharacter'))
			: ''
	);
	const steps = $derived(
		MOVE_STEPS.filter((step) =>
			step.id === 'register'
				? !!moving.spec?.templateRegistration
				: step.id === 'items'
					? !!moving.spec?.items.length
					: step.id === 'joints'
						? !!moving.spec?.measureItemJoints
						: !moving.spec?.itemsOnly
		)
	);
	const stepIx = $derived(steps.findIndex((step) => step.id === moving.progress?.step));
	const nice = (s: string) => displayMove(s, [...(m?.rig.animations ?? []), ...stateIds]);
	const jobName = (spec: MoveSpec) => displayMoveJob(nice(spec.id), spec, m?.items, directionLabel);
	const decimal = (n: number) =>
		formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	const usd = (n: number) =>
		formatNumber(n, {
			style: 'currency',
			currency: 'USD',
			minimumFractionDigits: 3,
			maximumFractionDigits: 3
		});
	let recovery = $state.raw<MeasurementRecoveryPlan | null>(null);
	let recoveryError = $state.raw<Message | string>('');
	let recoveryChecking = $state(false);
	let recoveryUnavailable = $state.raw<Message[]>([]);
	let colorRepair = $state.raw<BodyPaletteRepairPlan | null>(null);
	// Frames are decoded images: keep them raw rather than deeply proxied.
	let keep = $state.raw<KeepBodyPlan | null>(null);
	let paid = $state.raw<MovePaidReview | null>(null);
	/** The paid-result review of a stopped move is loading: whether a request is still at PixelLab is not known yet, so
	 *  Generate again waits for it. A failed load shows a free Try again instead; startMove still refuses a fresh attempt
	 *  while a request of the move is live. */
	let paidLoading = $state(false),
		paidUnread = $state(false),
		paidReads = $state(0);
	// The same stop by its code and values, never by comparing displayed text.
	// The failed request behind the error, as Activity lists it: what PixelLab reported, with what it charged.
	const failed = $derived(requestFailure($queue.jobs, moving.error));
	const failedKind = $derived(failed?.kind);
	const failedRecord = $derived(failed?.record);
	const errorInReview = $derived(
		!!moving.error &&
			!!paid?.views.some((view) =>
				view.notes.some((note) => sameMessage(note, errorTranslation(moving.error)))
			)
	);
	const hasFrameRecovery = $derived(
		!!(savedItemFrames && !recoveryAccess.error) || !!(recovery || colorRepair || keep)
	);
	const changeStart = $derived(moveStartChanged(moving.error));
	const visiblePaidReview = $derived(
		paid && changeStart ? { ...paid, options: paid.options.filter((option) => !option.paid) } : paid
	);
	// A free way on (keep, recover or resume what was paid for) leads, so the paid Generate again is secondary to it.
	const freeWayOn = $derived(hasFrameRecovery || !!paid?.options.some((option) => !option.paid));
	const keepK = $derived(Math.max(1, Math.floor(ui.dpr * (ui.size === 'compact' ? 1 : 1.5))));
	const ledgerStates = $derived($queue.jobs.map((r) => `${r.id}:${r.state}`).join('|'));
	$effect(() => {
		void ledgerStates; // Re-check finished siblings without decoding PNGs on every progress poll.
		void paidReads; // Try again reads the review again
		const projectId = moving.projectId,
			spec = moving.spec && $state.snapshot(moving.spec),
			error = moving.error;
		let current = true;
		recovery = null;
		colorRepair = null;
		keep = null;
		paid = null;
		paidLoading = false;
		paidUnread = false;
		recoveryError = '';
		recoveryUnavailable = [];
		recoveryChecking = false;
		if (
			mine &&
			error &&
			spec &&
			!moving.done &&
			!resumeRegistration &&
			spec.itemMethod !== 'grid'
		) {
			recoveryChecking = true;
			paidLoading = true;
			void reviewMoveRecovery(projectId, spec)
				.then((review) => {
					if (!current) return;
					recovery = review.recovery ?? null;
					colorRepair = review.colorRepair ?? null;
					keep = review.keep ?? null;
					recoveryUnavailable = review.unavailableMessages ?? [];
				})
				.catch((error: unknown) => {
					console.error('move frame recovery', error);
					if (current && !changeStart) paidUnread = true;
				})
				.finally(() => {
					if (current) recoveryChecking = false;
				});
			void reviewMoveResults(projectId, spec)
				.then((results) => {
					if (current) paid = results ?? null;
				})
				.catch((error: unknown) => {
					console.error('move paid results', error);
					if (current) paidUnread = true;
				})
				.finally(() => {
					if (current) paidLoading = false;
				});
		}
		return () => {
			current = false;
		};
	});
	function showChangedRecovery(error: unknown) {
		paidReads++;
		// Connect unmounts this sheet. The returned sheet owns its new review, and the shared toast survives that mount.
		toast(errorMessage(error), { tone: 'danger', error });
	}

	function continueRecovery<T extends MeasurementRecoveryPlan>(
		plan: T | null,
		run: (projectId: string, spec: MoveSpec, plan: T) => Promise<void>
	) {
		if (!moving.spec || !plan) return;
		const projectId = moving.projectId,
			spec = $state.snapshot(moving.spec),
			gens = +(plan.gens + (plan.equipment?.gens ?? 0)).toFixed(2);
		const go = () => {
			ui.sheet = 'move';
			void run(projectId, spec, plan).catch(showChangedRecovery);
		};
		if (gens) {
			const name = displayMoveJob(nice(spec.id), { ...spec, itemsOnly: true }, m?.items);
			withKey(go, plan.equipment?.tier ?? 0, generationPurchase(name, gens));
		} else go();
	}

	// A new seed while a reviewed request is still at PixelLab would buy that view again before its result is known.
	const paidRunning = $derived(
		paidLoading ||
			!!paid?.views.some((view) => view.state === 'running') ||
			!!(registrationReceipt && live(registrationReceipt))
	);
	/** A reviewed way on keeps the move's seed, so completed requests are reused; only a paid one needs the key. Make room
	 *  adjusts the frame first (free; this stopped move waits for it) and then continues the same move. */
	function choosePaid(option: MovePaidOption) {
		const prior = moving.spec;
		const projectId = moving.projectId,
			spec = $state.snapshot(option.spec),
			change = option.change && { ...option.change },
			reviewed = option.reviewed && $state.snapshot(option.reviewed);
		const stillStopped = () =>
			!!prior &&
			moving.spec === prior &&
			moving.projectId === projectId &&
			!!moving.error &&
			!moving.done;
		const reopen = () => {
			if (moving.projectId === projectId && moving.error && !moving.done) ui.sheet = 'move';
			showChangedRecovery(
				new LocalizedError(
					'The character or move changed. Reopen the review before continuing.',
					'moveSheet.checkpoint.changed'
				)
			);
		};
		const go = () => {
			if (!stillStopped()) return reopen();
			ui.sheet = 'move';
			// A change since this review (another tab) means the planned frame change and its price no longer apply.
			void continueStoppedMove(projectId, spec, stillStopped, change, reviewed).catch((error) =>
				errorKey(error) === 'moveSheet.checkpoint.changed' ? reopen() : showChangedRecovery(error)
			);
		};
		if (option.paid) withKey(go, 0, generationPurchase(jobName(spec), option.gens));
		else go();
	}
	function generateMoveAgain() {
		const prior = moving.spec;
		if (
			!prior ||
			!retrySpec ||
			(repriceItemRetry(retrySpec) && !retryGens) ||
			paidRunning ||
			retryAccess.error ||
			tierBlocked(retryTier)
		)
			return;
		const projectId = moving.projectId;
		const approved = $state.snapshot(retrySpec);
		const tier = retryTier;
		const registerAgain = unusableRegistration;
		const quote = retryGens;
		const quotedKey = app.key;
		if (registerAgain && (!quotedKey || app.keyRejected)) {
			withKey(() => {
				if (moving.spec === prior && moving.projectId === projectId) ui.sheet = 'move';
			}, retryTier);
			return;
		}
		const retried = studioRetrySpec(approved);
		const spec: MoveSpec = {
			...retried,
			templateRegistration: resumeRegistration ? retried.templateRegistration : undefined,
			attempt: undefined,
			seed:
				resumeRegistration && !registerAgain
					? prior.seed
					: 1 + Math.floor(Math.random() * 1_000_000)
		};
		if (registerAgain && spec.templateRegistration) {
			const scope = activityScopeFor('move', spec.seed);
			spec.activityScope = scope;
			spec.templateRegistration = {
				...spec.templateRegistration,
				scope,
				seed: (spec.templateRegistration.seed + 1) & 0x7fffffff
			};
		}
		const stillStopped = () =>
			moving.spec === prior && moving.projectId === projectId && !!moving.error && !moving.done;
		const confirm = async () => {
			if (registerAgain) spec.templateCredential = await captureSubmitCredential(quotedKey);
			if (
				(registerAgain && (app.key !== quotedKey || app.keyRejected)) ||
				!stillStopped() ||
				retryGens !== quote ||
				unusableRegistration !== registerAgain ||
				paidRunning
			) {
				toast(message('genCard.estimateFailed'), { tone: 'warning' });
				return;
			}
			if (repriceItemRetry(approved)) {
				const latest = await db.get<StoredProject>('projects', projectId);
				if (!stillStopped() || !latest)
					return toast(message('moveSheet.checkpoint.changed'), { tone: 'warning' });
				const current = reviewItemRetry(latest, spec);
				const access = specAccess(current, latest);
				if (
					stableStringify(current.itemFitStanding) !== stableStringify(approved.itemFitStanding) ||
					stableStringify(current.itemReview) !== stableStringify(approved.itemReview) ||
					access.tier !== tier ||
					access.error ||
					paidRunning
				) {
					rec = latest;
					if (doc.id === projectId) ui.sheet = 'move';
					return toast(message('moveSheet.checkpoint.changed'), { tone: 'warning' });
				}
			}
			ui.sheet = 'move';
			await startMove(projectId, spec);
		};
		withKey(
			() => void confirm().catch(showChangedRecovery),
			tier,
			quote ? generationPurchase(jobName(spec), quote) : undefined
		);
	}
	// Make room from the room warning: free; the form keeps every choice and its warnings are checked again.
	let enlarging = $state(false);
	let enlargeError = $state<unknown>();
	async function room() {
		enlarging = true;
		enlargeError = undefined;
		try {
			const starts = m && moveStartImages(m, motion, targetDirs);
			await makeRoomFor(doc.id, Object.values(starts ?? {}));
		} catch (error) {
			enlargeError = error;
		} finally {
			enlarging = false;
		}
	}

	// Free and local: no key is needed because a kept body makes no PixelLab request.
	function keepBody() {
		if (!moving.spec || !keep) return;
		const projectId = moving.projectId,
			spec = $state.snapshot(moving.spec),
			reviewed = keep;
		ui.sheet = 'move';
		void keepMoveBody(projectId, spec, reviewed).catch((e) => {
			recoveryError = errorMessage(e);
		});
	}

	function rememberMoveForm(projectId: string) {
		formDrafts.move = {
			projectId,
			copyOf,
			copyName: copyOf ? copyName : undefined,
			copyBack,
			startFromMove,
			advancedOpen,
			picker,
			restoreOnBody,
			modelChoice,
			modelPreference,
			savedCustomFrames,
			frameChoice,
			regeneration,
			skeletonRetry,
			action,
			replace: replaceSelected,
			text,
			dirs: [...selectedDirs],
			poseStyle: 'visible-side-v1',
			source: sourceSelection,
			frameReferences: $state.snapshot(frameReferences),
			loop: loopChoice,
			animation: { ...animationOptions, model }
		};
	}
	function connectForMove(projectId = doc.id) {
		rememberMoveForm(projectId);
		withKey(() => {
			if (doc.id !== projectId || formDrafts.move?.projectId !== projectId) return;
			formDrafts.move.reopen = true;
			ui.sheet = 'move';
		});
	}

	function go() {
		if (fitBusy) return;
		const projectId = doc.id;
		// A saved move waits until its body is known, so it is never bought as another action.
		if (restoreOnBody && !skeletonReview) {
			if (!app.key || app.keyRejected) connectForMove(projectId);
			return;
		}
		if (skeletonReview && moving.spec) {
			const offer = skeletonReview;
			if (
				!customStartAcknowledged &&
				Object.keys(offer.review.animation?.references ?? {}).length
			) {
				pickStart(go, 'skeleton-v3');
				return;
			}
			const prior = moving.spec;
			const replaceFailed = !!moving.error;
			const confirm = async () => {
				const current = () => doc.id === projectId && moving.spec === prior;
				if (!current()) return;
				const latest = await db.get<StoredProject>('projects', projectId);
				if (!current()) return;
				const fresh =
					latest &&
					!moving.queued.some(
						(entry) => entry.projectId === projectId && entry.spec.id === prior.id
					)
						? skeletonMoveReview(latest, prior, moving.error, moving.done ? moving.qualityDirs : [])
						: undefined;
				if (
					!fresh ||
					stableStringify(fresh) !== stableStringify(offer) ||
					tierBlocked(fresh.tier)
				) {
					toast(message('genCard.estimateFailed'), { tone: 'warning' });
					return;
				}
				const spec = { ...fresh.review, seed: 1 + Math.floor(Math.random() * 1_000_000) };
				reviewingSkeletonFor = null;
				ui.moveFormOpen = false;
				if (replaceFailed) void startMove(projectId, spec);
				else void queueMoves(projectId, [spec]);
				ui.sheet = 'move';
			};
			withKey(
				() =>
					void confirm().catch((error: unknown) =>
						toast(errorMessage(error), { tone: 'warning', error })
					),
				offer.tier,
				generationPurchase(jobName(offer.review), Math.ceil(offer.estimate.gens))
			);
			return;
		}
		if (!m || !rec || !ok || !formEstimate || addAccess.error || checkingUploads || uploadIssue)
			return;
		if (
			model === 'skeleton-v3' &&
			!customStartAcknowledged &&
			targetDirs.some((direction) => motion.animation.references?.[direction]?.start)
		) {
			pickStart(go);
			return;
		}
		const spec: MoveSpec = {
			...motion,
			items: [],
			reviewBeforePublish: true,
			reviewRegeneration: regeneration,
			poseStyle: 'visible-side-v1' as const,
			seed: 1 + Math.floor(Math.random() * 1_000_000),
			approvedStartChecks: startChecks,
			approvedStartImages: moveStartImages(m, motion, targetDirs),
			approvedStandingInputs: motion.startFrom ? undefined : standingInputs,
			...(replacing || regeneration ? { dirs: [...targetDirs] } : {}),
			...(!replacing ? { approvedDirs: [...targetDirs] } : {}),
			...(preflight.length ? { acceptedWarnings: preflight.map((warning) => warning.id) } : {})
		};
		// Fitting Standing can change an automatic preset's frame count. A resumed request keeps the quoted count.
		if (spec.motionSource === 'standalone' && startChecks.length && spec.animation)
			spec.animation = { ...spec.animation, frameCount: moveFrames(m, spec) };
		const needsManagedQuote = !!managedId;
		const registration = selectedRegistration;
		if ((needsManagedQuote || registration) && (!app.key || app.keyRejected)) {
			connectForMove(projectId);
			return;
		}
		rememberMoveForm(projectId);
		const estimate = formEstimate;
		const totalGens = registration
			? +(estimate.gens + STANDING_REGISTRATION_GENS).toFixed(2)
			: Math.ceil(estimate.gens);
		const minimumTier = addTier;
		const approvedDirs = [...targetDirs];
		const quotedKey = app.key;
		const quotedCharacter = standingMotionId;
		const needsConnection = !quotedKey || app.keyRejected;
		const confirm = async () => {
			if (doc.id !== projectId || pendingMoves(projectId).some((entry) => entry.id === spec.id))
				return;
			if (needsManagedQuote && (app.key !== quotedKey || !spec.motionSource)) {
				toast(message('genCard.estimateFailed'), { tone: 'warning' });
				return;
			}
			const latest = await db.get<StoredProject>('projects', projectId);
			if (doc.id !== projectId || pendingMoves(projectId).some((entry) => entry.id === spec.id))
				return;
			if (copyOf && latest) {
				if (!latest.manifest.rig.animations.some(({ id }) => id === copyOf))
					throw new LocalizedError(
						'The original move is unavailable.',
						'moveSheet.changedDuringEdit'
					);
				const issue = stateCaptureNameIssue(latest.manifest, spec.id, [
					...Object.keys(latest.moveReviews ?? {}),
					...stateAttempts(latest).map(({ id }) => id)
				]);
				if (issue) throw new LocalizedError('The copy name is unavailable.', issue);
			}
			if (
				!latest ||
				!moveStartMatches(latest, spec, approvedDirs) ||
				(spec.startFrom &&
					!moveSourceMatches(latest.manifest, spec.startFrom, approvedDirs, latest.bodyFitting))
			) {
				if (formDrafts.move?.projectId === projectId) formDrafts.move.reopen = true;
				ui.sheet = 'move';
				toast(message('moveSheet.startFrom.changed'), { tone: 'warning', report: false });
				return;
			}
			if (needsConnection && !spec.reviewRegeneration) {
				const current = latest.manifest;
				if (
					stableStringify(moveEstimate(current, { ...spec, dirs: approvedDirs })) !==
						stableStringify(estimate) ||
					moveMinimumTier(current, spec) !== minimumTier
				) {
					if (formDrafts.move?.projectId === projectId) formDrafts.move.reopen = true;
					ui.sheet = 'move';
					toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
					return;
				}
			}
			if (spec.reviewRegeneration) {
				const candidate = latest.moveReviews?.[spec.id];
				const nextEstimate = moveEstimate(latest.manifest, spec);
				if (
					!candidate ||
					candidate.spec.seed !== spec.reviewRegeneration.seed ||
					candidate.spec.activityScope !== spec.reviewRegeneration.activityScope ||
					!moveCandidateMatches(latest, candidate) ||
					(skeletonRetry &&
						stableStringify(
							skeletonMoveReview(latest, candidate.spec, undefined, [], candidate)
						) !== stableStringify(skeletonRetry)) ||
					pendingMoves(projectId).some((entry) => entry.id === spec.id) ||
					stableStringify(nextEstimate) !== stableStringify(estimate) ||
					moveMinimumTier(latest.manifest, spec) !== minimumTier ||
					tierBlocked(minimumTier)
				) {
					toast(message('genCard.estimateFailed'), { tone: 'warning' });
					return;
				}
			}
			if (spec.motionSource === 'managed' && usesMoveTemplate(spec)) {
				if (!quotedKey || app.key !== quotedKey) throw new Error(t('connectSheet.reconnect'));
				const [credential, registrationSeed] = await Promise.all([
					captureSubmitCredential(quotedKey),
					registration && standingRegistrationSeed(projectId, registration.requestInput)
				]);
				if (
					doc.id !== projectId ||
					app.key !== quotedKey ||
					app.keyRejected ||
					pendingMoves(projectId).some((entry) => entry.id === spec.id)
				)
					return;
				spec.templateCredential = credential;
				spec.templateCharacterId = quotedCharacter;
				if (registration && registrationSeed !== undefined) {
					const scope = activityScopeFor('move', spec.seed);
					spec.activityScope = scope;
					spec.templateRegistration = {
						input: registration.input,
						moveGens: estimate.gens,
						scope,
						seed: registrationSeed
					};
				}
			}
			formDrafts.move = undefined;
			ui.moveFormOpen = false;
			if (copyOf) {
				ui.tab = 'moves';
				ui.sheet = null;
			} else ui.sheet = 'move';
			void queueMoves(projectId, [spec]).catch((error: unknown) =>
				toast(errorMessage(error), { tone: 'warning', error })
			);
		};
		withKey(
			() =>
				void duringCharacterEdit(confirm).catch((error: unknown) =>
					toast(errorMessage(error), { tone: 'warning', error })
				),
			minimumTier,
			generationPurchase(jobName(spec), totalGens)
		);
	}
	function savedMotionPrompt(sources: RigAnimation['sources'], id: string) {
		return Object.values(sources ?? {})
			.map((source) => source?.motion?.match(/^(?:v3|pixminimax):(.+)$/s)?.[1])
			.find((prompt) => prompt && prompt !== id);
	}
	function copiedPrompt(clip: RigAnimation) {
		const saved = savedClipAction(clip);
		const wording = clip.source?.action_description;
		return (
			savedMotionPrompt(clip.sources, clip.id) ||
			(saved && describedAction(saved, wording)) ||
			wording ||
			moveTemplatePrompt(clip.id, clip.moveLoop ?? clip.loop)
		);
	}
	// The model and optional wording a saved ready-made action was made with. A described move keeps each view's own model.
	function restoreSaved(id: string) {
		const clip = m?.rig.animations.find((entry) => entry.id === id);
		const route = Object.values(clip?.sources ?? {}).find(
			(source) => source.route !== 'import'
		)?.route;
		if (route && route !== 'import' && savedAction(clip)) modelChoice = route;
		templatePrompt =
			clip?.source?.mode === 'skeleton-v3' || clip?.source?.mode === 'template'
				? (clip.source.action_description ?? '')
				: '';
	}
	function chooseAction(next: string) {
		picker = next ? restoredPicker(next) : 'custom';
		const replace = have.has(next);
		restoreOnBody = replace && bodyUnknown ? next : undefined;
		const clip = m?.rig.animations.find((entry) => entry.id === next);
		const savedPrompt = replace ? savedMotionPrompt(clip?.sources, next) : undefined;
		if (replace) restoreSaved(next);
		const prompt = savedPrompt || moveTemplatePrompt(next, clip?.moveLoop ?? clip?.loop);
		if (action === next && replaceSelected === replace) {
			// The same move keeps its Loop choice, so its text follows it.
			text = savedPrompt || moveTemplatePrompt(next, looping);
			return;
		}
		if (replace || replaceSelected) frameChoice = undefined;
		action = next;
		replaceSelected = replace;
		text = prompt;
		loopChoice = undefined;
		frameReferences = {};
		customStartAcknowledged = false;
		referenceDirection = undefined;
		selectedDirs = redrawDirs(next);
	}
	// A redraw starts on the views that failed their checks, or every view when none did.
	function redrawDirs(clip: string) {
		const clips = (rec?.rigQa as { clips?: Record<string, { fails?: unknown[] }> } | undefined)
			?.clips;
		const flagged = availableDirs.filter((d) => clips?.[`${clip}/${d}`]?.fails?.length);
		return flagged.length ? flagged : [...availableDirs];
	}
	// Redraw… on a saved move opens this sheet on that move.
	if (redrawTarget) {
		ui.redrawMove = '';
		ui.moveFormOpen = true;
		if (untrack(() => have.has(redrawTarget))) chooseAction(redrawTarget);
	}
	// A copy is a custom action that starts from the whole motion of its source.
	if (copyOf) {
		ui.moveFormOpen = true;
		if (!draft && initialCopy) text = untrack(() => copiedPrompt(initialCopy));
	}
	// The character's quality checks load after the sheet opens; pick the failed views once they arrive.
	let redrawChecks = !!redrawTarget;
	$effect(() => {
		if (!redrawChecks || !rec) return;
		redrawChecks = false;
		if (replacing) selectedDirs = untrack(() => redrawDirs(action));
	});
	function restoredPicker(id: string) {
		const clip = m?.rig.animations.find((entry) => entry.id === id);
		return savedAction(clip)?.id ?? 'custom';
	}
	let modelBeforeRedraw: { model?: MoveAnimationModel } | undefined;
	// What was typed for the custom action, and the optional wording of each action, kept while others are browsed. An
	// action's wording is sent only with that action.
	let customText: string | undefined;
	const wordings: Record<string, string> = {};
	// A saved move stays selected while it is redrawn, even as a custom action with its own description.
	const shownAction = $derived(
		preset || picker.startsWith('prompt:')
			? picker
			: replaceSelected && actionOptions.some((entry) => entry.id === action)
				? action
				: picker
					? 'custom'
					: ''
	);
	function pickAction(next: string) {
		if (next === shownAction) return;
		const prompt = savedPrompts.find((entry) => `prompt:${entry.id}` === next);
		const leavingRedraw = replaceSelected;
		// Only a new custom action's text is kept; a redraw's description belongs to its saved move.
		if (picker === 'custom' && !leavingRedraw) customText = text;
		if (picker) wordings[picker] = templatePrompt;
		restoreOnBody = undefined;
		picker = next;
		action = next === 'custom' || prompt ? '' : next;
		if (prompt) text = prompt.prompt;
		else if (next === 'custom' && (customText !== undefined || leavingRedraw))
			text = customText ?? '';
		// Leaving a redraw brings back the model chosen before it.
		if (modelBeforeRedraw) ({ model: modelChoice } = modelBeforeRedraw);
		modelBeforeRedraw = undefined;
		templatePrompt = wordings[next] ?? '';
		replaceSelected = have.has(action);
		loopChoice = undefined;
		selectedDirs = [...availableDirs];
		// A saved move picked here redraws as its own Redraw does: one made another way reopens as a custom action with its
		// saved description, so this action's preset is never bought in its place.
		if (replaceSelected) {
			modelBeforeRedraw = { model: modelChoice };
			restoreSaved(next);
			if (Object.hasOwn(wordings, next)) templatePrompt = wordings[next];
			selectedDirs = redrawDirs(next);
			if (restoredPicker(next) !== next) {
				const clip = m?.rig.animations.find((entry) => entry.id === next);
				// As its own Redraw does, the saved views' route picks the model, not the model last chosen here.
				modelChoice = undefined;
				picker = 'custom';
				restoreOnBody = bodyUnknown ? next : undefined;
				text =
					savedMotionPrompt(clip?.sources, next) ||
					moveTemplatePrompt(next, clip?.moveLoop ?? clip?.loop);
			}
		}
		if (next === 'custom' || prompt) focusPrompt();
	}
	function customize() {
		if (!preset) return;
		const prompt = describedAction(preset, templatePrompt);
		const loop = looping;
		if (replacing) {
			picker = 'custom';
		} else pickAction('custom');
		loopChoice = loop;
		text = prompt;
		textTyped = true;
		if (replacing) focusPrompt();
	}
	function focusPrompt() {
		void tick().then(() => document.getElementById('move-description')?.focus());
	}
	function templateText(template: string) {
		return (
			suggestions.find((entry) => entry.action === template)?.prompt ?? moveTemplatePrompt(template)
		);
	}
	function inputMotion(value: string) {
		text = value;
		textTyped = true;
		restoreOnBody = undefined;
	}
	function chooseModel(next: MoveAnimationModel) {
		if (presetModels && !presetModels.includes(next)) return;
		modelChoice = next;
		if (typeof frameChoice === 'number' && keptFrames === undefined && !preset)
			frameChoice = defaultMoveFrameCount(next, canvas, frameChoice);
	}
	function changeFrame(
		direction: DirectionName,
		kind: 'start' | 'end',
		value?: PickedReference | null
	) {
		const next = { ...frameReferences[direction], [kind]: value };
		const references = { ...frameReferences };
		if (next.start || next.end !== undefined) references[direction] = next;
		else delete references[direction];
		frameReferences = references;
	}
	async function pickSavedFrame(
		direction: DirectionName,
		kind: 'start' | 'end',
		image: Img,
		name: string
	) {
		const project = store.project;
		const box = opaqueBox(image);
		if (!box) return;
		const write = async () => {
			const base64 = await b64(image);
			if (store.project !== project || frameDirection !== direction) return;
			changeFrame(direction, kind, {
				base64,
				name,
				width: image.w,
				height: image.h,
				previewBox: `${box.x0} ${box.y0} ${box.x1 - box.x0 + 1} ${box.y1 - box.y0 + 1}`
			});
		};
		const accept = () =>
			void write().catch((error: unknown) =>
				toast(errorMessage(error), { tone: 'warning', error })
			);
		if (kind === 'start') pickStart(accept);
		else accept();
	}
	function copyFrame(direction: DirectionName, kind: 'start' | 'end') {
		const other = kind === 'start' ? frameReference?.end : frameReference?.start;
		if (other) {
			const accept = () => changeFrame(direction, kind, other);
			if (kind === 'start') pickStart(accept);
			else accept();
		} else if (kind === 'end' && standingImage) {
			void pickSavedFrame(direction, kind, standingImage, t('moveSheet.sameAsStart'));
		}
	}
	// Enhance reads the frames this move would start (and, when the model takes one, end) on.
	const enhanceSpec = $derived.by((): EnhanceSpec | null => {
		const first = frameReference?.start?.base64 ?? standingImage;
		if (!frameDirection || !first) return null;
		return {
			kind: 'motion',
			first,
			last:
				model === 'skeleton-v3'
					? undefined
					: moveReferenceEnd(
							frameReference?.end === undefined
								? undefined
								: { end: frameReference.end?.base64 ?? null },
							looping,
							first
						),
			engine: model === 'skeleton-v3' ? 'pixminimax' : model,
			frameCount: model === 'skeleton-v3' && m ? moveMotionFrames(m, motion) : shownFrames
		};
	});
	const enhanceScope = `move-enhance:${doc.id}:${crypto.randomUUID()}`;
	function navigateFrameTabs(event: KeyboardEvent, direction: DirectionName) {
		const index = targetDirs.indexOf(direction);
		const last = targetDirs.length - 1;
		const next =
			event.key === 'Home'
				? 0
				: event.key === 'End'
					? last
					: event.key === 'ArrowLeft'
						? (index + last) % targetDirs.length
						: event.key === 'ArrowRight'
							? (index + 1) % targetDirs.length
							: -1;
		if (next < 0) return;
		event.preventDefault();
		if (startLoading || endLoading) return;
		referenceDirection = targetDirs[next];
		document.getElementById(`${advancedId}-frame-${referenceDirection}`)?.focus();
	}
	async function changeLoop(enabled: boolean) {
		const change = ++loopChange;
		const applyLoop = () => {
			if (text === moveTemplatePrompt(action, looping)) text = moveTemplatePrompt(action, enabled);
			loopChoice = enabled;
		};
		if (model === 'skeleton-v3') {
			applyLoop();
			return;
		}
		const draftFrames = frameReferences;
		const draftModel = model;
		const directions = targetDirs;
		const isCurrent = () =>
			change === loopChange &&
			draftFrames === frameReferences &&
			draftModel === model &&
			directions === targetDirs;
		const reset = () => {
			if (!isCurrent()) return;
			for (const direction of directions) changeFrame(direction, 'end');
			applyLoop();
		};
		const changed = await Promise.all(
			directions.map(async (direction) => {
				const frames = draftFrames[direction];
				if (!frames?.end || frames.end.base64 === frames.start?.base64) return false;
				try {
					const end = await decodePng(base64ToBytes(frames.end.base64));
					const hash = sourceStart(direction);
					const start = frames.start
						? await decodePng(base64ToBytes(frames.start.base64))
						: hash && store.project?.images.get(hash);
					return (
						!start ||
						start.w !== end.w ||
						start.h !== end.h ||
						end.data.some(
							(byte, index) =>
								byte !== start.data[index] &&
								(index % 4 === 3 || end.data[index - (index % 4) + 3] !== 0)
						)
					);
				} catch {
					return true;
				}
			})
		);
		if (!isCurrent()) return;
		if (changed.some(Boolean)) confirm = { kind: 'loop', accept: reset };
		else reset();
	}
	function pickStart(accept: () => void, forModel = model) {
		if (forModel !== 'skeleton-v3' || customStartAcknowledged) {
			accept();
			return;
		}
		confirm = {
			kind: 'start',
			accept: () => {
				customStartAcknowledged = true;
				accept();
			}
		};
	}
	function leaveFailedMove(close: boolean) {
		const spec = moving.spec;
		if (!close && changeStart && spec) {
			chooseAction(spec.action ?? (spec.replace ? spec.id : ''));
			replaceSelected = !!spec.replace;
			text = spec.text ?? templateText(action);
			modelChoice = spec.animation?.model ?? 'skeleton-v3';
			picker =
				spec.animation?.templateAction ??
				catalog.find(
					({ skeleton }) =>
						skeleton &&
						skeleton.body === spec.animation?.skeletonPreset?.body &&
						skeleton.clip === spec.animation.skeletonPreset.clip
				)?.id ??
				(spec.action && isAuthoredAction(spec.action) ? spec.action : 'custom');
			templatePrompt = spec.animation?.templatePrompt ?? '';
			frameChoice = spec.animation ? (spec.animation.frameCount ?? null) : spec.frames;
			loopChoice = spec.animation?.loop;
			selectedDirs = [...(spec.dirs ?? availableDirs)];
			sourceId = spec.startFrom?.replacement ? undefined : spec.startFrom?.clip;
			sourceCell = spec.startFrom?.cell;
			frameReferences = {};
			customStartAcknowledged = false;
			for (const direction of availableDirs) {
				const frames = spec.animation?.references?.[direction];
				if (!frames) continue;
				for (const kind of ['start', 'end'] as const) {
					const image = frames[kind];
					if (image === undefined) continue;
					changeFrame(
						direction,
						kind,
						image && {
							...image,
							name: t(kind === 'start' ? 'moveSheet.startFrame' : 'moveSheet.endFrame'),
							previewBox: `0 0 ${image.width} ${image.height}`
						}
					);
				}
			}
			advancedOpen = true;
		}
		void dismissMove().catch((error) =>
			toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
				error,
				tone: 'danger'
			})
		);
		if (close && !moving.spec) ui.sheet = null;
	}

	// Import: a page of the New move form (a ZIP dropped on Moves opens on it); Back keeps the form as it was.
	const opening = takeImport('moves');
	// A ZIP dropped while a move runs opens the form over it, as "Queue another move" does.
	if (opening) ui.moveFormOpen = true;
	let importing = $state(!!opening);
	// Pictures of the move, one per frame, open in the drawing surface to line up and finish there.
	const importer = new MoveImporter(draw);
	if (opening?.files) void importer.read(opening.files);
	function draw(files: readonly File[] = []) {
		void drawClip('move', action ? nice(action) : t('drawing.moveName'), files);
	}
	$effect(() => () => {
		importer.gone = true;
	});
	// Free imports need no rig: the page is there before setup too, wherever the form or its setup notice shows.
	const canImport = $derived(!isDemo() && !skeletonReview && !progress);
	const importPage = $derived(importing && canImport);
	function page(inner: boolean) {
		cancelLaunch();
		if (inner) leaveSheetForm();
		importing = inner;
		void showSheetPage(inner);
	}
</script>

{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length || !!importer.blocked}
		onimport={() => void importer.save()}
	/>
{/snippet}

{#snippet framePicker(
	direction: DirectionName,
	kind: 'start' | 'end',
	device: () => void,
	close: () => void
)}
	<label class="label">
		{t('moveSheet.fromCharacter')}
		<select
			class="bu-input input"
			value=""
			onchange={(event) => {
				const [clip, cell] = event.currentTarget.value.split('/');
				if (!clip) return;
				const image = sourceThumbnail(clip, Number(cell), direction);
				if (!image) return;
				close();
				void pickSavedFrame(direction, kind, image, nice(clip));
			}}
		>
			<option value="">{t('moveSheet.fromCharacter')}</option>
			{#each sourceClips as { key, clip } (key)}
				<optgroup label={nice(key)}>
					{#each [...new Set(clip.frames.map((frame) => frame.cell))] as cell (cell)}
						<option value={`${key}/${cell}`}>{nice(key)} · #{cell + 1}</option>
					{/each}
				</optgroup>
			{/each}
		</select>
	</label>
	<button
		class="bu-action"
		data-variant="quiet"
		type="button"
		data-trail="move.frameFromDevice"
		onclick={device}>{t('moveSheet.fromDevice')}</button
	>
	{#if kind === 'end' ? frameReference?.start || standingImage : model !== 'skeleton-v3' && frameReference?.end}
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			data-trail="move.copyFrame"
			onclick={() => {
				close();
				copyFrame(direction, kind);
			}}
		>
			{t(kind === 'end' ? 'moveSheet.sameAsStart' : 'moveSheet.sameAsEnd')}
		</button>
	{/if}
{/snippet}

{#snippet foot()}
	{#if progress && moving.done}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			data-trail="move.done"
			onclick={() => {
				void dismissMove();
				ui.sheet = null;
			}}>{t('common.done')}</button
		>
	{:else if repairReview}
		{#if !moving.repairApplied}<button
				class="bu-action btn"
				data-variant="outline"
				disabled={moving.resolvingRepair || queue.role === 'follower'}
				data-trail="move.keepCurrent"
				onclick={() => void resolveRepairReview(false)}>{t('moveSheet.review.keepCurrent')}</button
			>{/if}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			disabled={moving.resolvingRepair ||
				queue.role === 'follower' ||
				(!moving.repairApplied && nothingChosen)}
			data-trail="move.useRepairs"
			onclick={() => void resolveRepairReview(true, keepFailed)}
			>{moving.repairApplied
				? t('moveSheet.review.finish')
				: repairReview.kept
					? redrawing
						? t('moveSheet.review.useFinishedRedraws')
						: t('moveSheet.review.useFinishedRepairs')
					: redrawing
						? t('moveSheet.review.useRedrawn')
						: t('moveSheet.review.useRepaired')}</button
		>
	{:else if progress && moving.error}
		{@const retryMayUseUsd =
			!changeStart && !!retryGens && !tierBlocked(retryTier) && showUsdFunding()}
		{#if retryMayUseUsd}<span class="foot-note" id="move-retry-funding"
				>{t('tierNotice.usdFunding')}</span
			>{/if}
		<div class="recovery-actions">
			<button
				class="bu-action btn plain"
				data-variant="quiet"
				data-trail="move.discard"
				onclick={() => leaveFailedMove(true)}>{t('common.discard')}</button
			>
			<div class="recovery-options">
				{#if !moving.spec?.itemsOnly && ok}
					<button
						class="bu-action btn"
						data-variant="outline"
						data-trail="move.newSetup"
						onclick={() => leaveFailedMove(false)}
						>{t(changeStart ? 'moveSheet.changeStart' : 'moveSheet.newSetup')}</button
					>
				{/if}
				{#if !changeStart}<span class="api-action"
						><button
							class={['bu-action btn', { primary: !freeWayOn }]}
							data-variant={freeWayOn ? 'outline' : 'primary'}
							disabled={!retrySpec ||
								(repriceItemRetry(retrySpec) && !retryGens) ||
								!!retryAccess.error ||
								tierBlocked(retryTier) ||
								paidRunning}
							aria-describedby={tierBlocked(retryTier)
								? 'move-retry-tier'
								: retryMayUseUsd
									? 'move-retry-funding'
									: undefined}
							data-trail="move.retry"
							onclick={generateMoveAgain}
							>{t(
								unusableRegistration
									? 'setup.newRegistration'
									: resumeRegistration
										? 'common.tryAgain'
										: 'common.generateAgain'
							)}{#if retryGens}
								<span class="cost">{t('moves.estimate', { gens: formatNumber(retryGens) })}</span
								>{/if}</button
						></span
					>{/if}
			</div>
		</div>
		<!-- new seed re-rolls body + item poses (R6 P2-7) -->
	{:else if progress}
		<span class="foot-note" id="sheet-exit-note">{t('common.keepsRunning')}</span>
		<button
			class="bu-action btn"
			data-variant="outline"
			data-trail="move.queueAnother"
			onclick={() => (ui.moveFormOpen = true)}>{t('moveSheet.queueAnother')}</button
		>
	{:else if ok}
		{@const review = skeletonReview?.review}
		{@const requiredTier = skeletonReview?.tier ?? addTier}
		{@const funding = !!est && !tierBlocked(requiredTier) && showUsdFunding()}
		{@const replace = review ? review.replace : replacing}
		{@const move = review?.id ?? id}
		{@const needsConnection =
			!review &&
			(managedId || selectedRegistration || restoreOnBody) &&
			(!app.key || app.keyRejected)}
		{@const showStartChecks = est && !needsConnection && startChecks.length > 0 && !review}
		{#if est && !needsConnection}
			<span class="foot-note move-cost-note">
				<span>
					{t('moveSheet.checkpoint.initialEstimate', { minutes: formatNumber(est.minutes) })}
				</span>
				{#if funding}
					<span id={`${advancedId}-funding`}>{t('tierNotice.usdFunding')}</span>
				{/if}
				{#if showStartChecks}<span id={`${advancedId}-start-joint-checks`}>
						{t('moveSheet.startingJointChecks', { gens: formatNumber(startChecks.length * EST) })}
					</span>{/if}
				{#if selectedRegistration}
					<span id={`${advancedId}-registration-cost`}>
						{t('moveSheet.registrationCost', { gens: formatNumber(STANDING_REGISTRATION_GENS) })}
					</span>
				{/if}
			</span>
		{/if}
		<span class="api-action move-action">
			<button
				class="bu-action btn primary lg"
				data-variant="primary"
				disabled={fitBusy ||
					!est ||
					checkingUploads ||
					!!uploadIssue ||
					startLoading ||
					endLoading ||
					(!review && !!addAccess.error) ||
					(!review && !!restoreOnBody && !!app.key && !app.keyRejected) ||
					(!!settingUp.spec && !settingUp.done && !settingUp.error) ||
					(!needsConnection && tierBlocked(requiredTier))}
				aria-describedby={[
					tierBlocked(requiredTier) ? 'move-action-tier' : '',
					funding && !needsConnection ? `${advancedId}-funding` : '',
					showStartChecks ? `${advancedId}-start-joint-checks` : '',
					selectedRegistration && !needsConnection ? `${advancedId}-registration-cost` : ''
				]
					.filter(Boolean)
					.join(' ') || undefined}
				data-trail="move.generate"
				onclick={go}
				><span>
					{t(
						busy && !review
							? replace
								? 'moveSheet.submit.queueReplacement'
								: 'moveSheet.submit.queue'
							: replace
								? 'moveSheet.submit.replaceViews'
								: !review && preflight.length
									? 'moveSheet.checkpoint.generateAnyway'
									: 'moveSheet.checkpoint.generate',
						// Names the move once one is chosen or under review; a custom prompt is just "move".
						{
							move: review || replace || action || copyOf ? nice(move) : t('moveSheet.submit.move')
						}
					)}
					{#if needsConnection}<span class="cost">{t('toolbar.connectPixelLab2')}</span>
					{:else if est}<span class="cost">
							{t('moves.estimate', {
								gens: formatNumber(
									selectedRegistration
										? +(est.gens + STANDING_REGISTRATION_GENS).toFixed(2)
										: Math.ceil(est.gens)
								)
							})}
						</span>{/if}</span
				></button
			></span
		>
		{#if itemFit?.estimate?.gens}<p class="muted small">
				{t('itemGeneration.wornEstimate', {
					count: itemFit.estimate.count,
					n: formatNumber(itemFit.estimate.count),
					gens: formatNumber(itemFit.estimate.gens)
				})}
			</p>{:else if itemFit?.error}<p class="muted small">{itemFit.error}</p>{/if}
	{/if}
{/snippet}

{#snippet moveStart()}
	<div class="move-start" bind:this={startField}>
		<PlaybackPicker
			clips={startClips}
			moveRefs={m?.rig.animations ?? []}
			selected={startFrom?.replacement ? '' : selectedSource}
			field={t('moveSheet.startFrom.label')}
			valueLabel={startFrom?.replacement ? t('moveSheet.startFrom.savedSource') : undefined}
			disabled={fitBusy}
			thumbnail={(key) =>
				store.project &&
				(key === DEFAULT_MOVE ? restArt(ui.dir) : bodyClipThumbnail(store.project, key, ui.dir))}
			onselect={selectSource}
		/>
		{#if !startFrom?.replacement}
			<SourcePreview
				previews={startPreviews}
				source={nice(selectedSource)}
				frame={Math.max(0, sourceFrames.indexOf(startCell ?? -1))}
				frames={sourceFrames.length}
				disabled={fitBusy}
				onstep={(delta) => {
					const at = Math.max(0, sourceFrames.indexOf(startCell ?? -1));
					sourceCell = sourceFrames[Math.max(0, Math.min(sourceFrames.length - 1, at + delta))];
				}}
			/>
		{/if}
		{#if offersFit}
			<div class="fit-panel" aria-busy={fitBusy}>
				{#if fitReview}
					<p class="small" role="status">{t('stateJointFit.review')}</p>
					<div class="fit-views">
						{#each fitReview.views as view (view.direction)}
							{@const label = directionLabel(view.direction)}
							<div>
								<div class="fit-overlay">
									<Sprite
										img={store.project?.images.get(view.hash) ?? null}
										k={2}
										limit={112}
										{label}
									/>
									<svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none">
										{#each view.keypoints as point (point.label)}
											<circle cx={point.x * 100} cy={point.y * 100} r="1.7" fill="currentColor" />
										{/each}
									</svg>
								</div>
								<div class="small">{label}</div>
								{#each [...view.qa.fails, ...(view.qa.warnings ?? [])] as finding, index (index)}
									<p class="small">{displayMessage(plainReasonMessage(finding))}</p>
								{/each}
							</div>
						{/each}
					</div>
					{#if fitReview.unchecked.length}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="status"
						>
							{t('stateJointFit.notChecked', {
								directions: displayDirectionList(fitReview.unchecked)
							})}
						</p>{/if}
					{#if fitReview.notFitted.length}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="status"
						>
							{t('stateJointFit.notFitted', {
								directions: displayDirectionList(fitReview.notFitted)
							})}
						</p>{/if}
					<button
						class="bu-action"
						data-variant="primary"
						disabled={fitBusy}
						data-trail="move.saveFit"
						onclick={saveFit}
					>
						{t('stateJointFit.save')}
					</button>
					<button class="bu-action" data-variant="outline" onclick={() => (fitReview = null)}>
						{t('moveSheet.skeleton.back')}
					</button>
				{:else if fitQuote}
					{@const funding = fitQuote.generations > 0 && showUsdFunding()}
					{#if funding}<p class="muted small" id={`${advancedId}-fit-funding`}>
							{t('tierNotice.usdFunding')}
						</p>{/if}
					<button
						class="bu-action"
						data-variant="primary"
						data-trail="move.measureFit"
						aria-describedby={funding ? `${advancedId}-fit-funding` : undefined}
						onclick={measureFit}
					>
						{t('stateJointFit.measure')}
						<span class="cost"
							>{fitQuote.generations
								? t('moves.estimate', { gens: formatNumber(fitQuote.generations) })
								: t('stateCapture.noCredits')}</span
						>
					</button>
				{:else}
					<button
						class="bu-action"
						data-variant="outline"
						disabled={fitBusy}
						data-trail="move.checkFitCost"
						onclick={checkFitCost}
					>
						{t(
							fitBusy
								? 'activity.waitingForPixelLab'
								: app.key && !app.keyRejected
									? 'stateJointFit.quote'
									: 'connectSheet.titleConnectPixelLab'
						)}
					</button>
				{/if}
				{#if fitError}<p class="bu-notice" data-size="compact" data-tone="neutral" role="alert">
						{displayNestedMessage(fitError)}
					</p>{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet advancedFields()}
	<div class="advanced-field">
		<div class="advanced-label">
			<label for={`${advancedId}-model`}>{t('modelPicker.title')}</label>
			<Help iconOnly title={t('modelPicker.title')} text={t('moveSheet.motionModelHelp')} />
		</div>
		<ModelPicker
			picker="move"
			id={`${advancedId}-model`}
			value={model}
			prices={modelPrices}
			unavailable={Object.fromEntries(
				moveModels
					.filter(
						(option) =>
							option !== model &&
							(!fitsKept(option) || (presetModels && !presetModels.includes(option)))
					)
					.map((option) => [
						option,
						presetModels && !presetModels.includes(option)
							? t('moveSheet.actionModelUnavailable')
							: t('modelPicker.keptFrames', { count: formatNumber(keptFrames ?? 0) })
					])
			)}
			onopen={() => (pricingModels = true)}
			onpick={chooseModel}
		/>
	</div>
	{#if selectedSkeleton && keptFrames === undefined}
		<div class="advanced-field">
			<label for="{advancedId}-action-detail">{t('moveSheet.actionDetail')}</label>
			<input
				id="{advancedId}-action-detail"
				class="bu-input input"
				maxlength={900}
				aria-describedby="{advancedId}-action-detail-hint"
				value={templatePrompt}
				oninput={(event) => {
					templatePrompt = event.currentTarget.value;
					textTyped = true;
				}}
			/>
			<p class="faint small" id="{advancedId}-action-detail-hint">
				{t('moveSheet.actionDetailHint')}
			</p>
		</div>
	{/if}
	{#if skeletonPresetMode(selectedSkeleton) === 'template'}
		<p class="faint small">{t('moveSheet.animalActionMotion')}</p>
	{/if}
	{#if frameDirection && m && !ownStart && (customMode || replacing || preset?.authored)}
		{@const direction = frameDirection}
		{@const size = { width: m.rig.cell.w, height: m.rig.cell.h }}
		{@const startName = startFrom
			? startFrom.replacement
				? t('moveSheet.startFrom.savedSource')
				: nice(startFrom.clip)
			: t('moveSheet.standingFrame')}
		{@const autoEnd = frameReference?.end === undefined && automaticMoveEnd(looping)}
		<div class="reference-heading">
			<div class="advanced-label">
				<span id={`${advancedId}-reference-title`}>{t('moveSheet.referenceDirection')}</span>
				<Help
					iconOnly
					title={t('moveSheet.referenceDirection')}
					text={t('moveSheet.referenceHelp')}
				/>
			</div>
			{#if targetDirs.length === 1 || !showFullFrameDirections}
				<span class="faint" id={`${advancedId}-reference-direction`}
					>{directionLabel(direction)}</span
				>
			{/if}
		</div>
		{#if targetDirs.length > 1}
			<div
				class="frame-tabs"
				class:many-directions={targetDirs.length > 5}
				role="tablist"
				aria-labelledby={`${advancedId}-reference-title`}
			>
				{#snippet directionArrow(option: DirectionName)}
					<ArrowUp size={14} style="transform:rotate({ANGLES[option]}deg)" />
				{/snippet}
				{#each targetDirs as option (option)}
					{@const name = directionLabel(option)}
					{@const edited = !!(frameReferences[option]?.start || frameReferences[option]?.end)}
					<button
						type="button"
						id={`${advancedId}-frame-${option}`}
						class="bu-action"
						data-variant="tab"
						role="tab"
						aria-selected={direction === option}
						aria-controls={`${advancedId}-frame-panel`}
						aria-disabled={startLoading || endLoading}
						aria-label={edited ? t('moveSheet.referenceEdited', { direction: name }) : name}
						tabindex={direction === option ? 0 : -1}
						onclick={() => {
							if (!startLoading && !endLoading) referenceDirection = option;
						}}
						onkeydown={(event) => navigateFrameTabs(event, option)}
					>
						<span class="bu-separator frame-tab-rule" aria-hidden="true"></span>
						<span
							class="frame-tab-content"
							bind:clientWidth={frameTabWidths[option]}
							aria-hidden="true"
						>
							{@render directionArrow(option)}
							<span>{showFullFrameDirections ? name : displayDirectionShort(option)}</span>
						</span>
						<span class="frame-tab-measure" aria-hidden="true">
							<span class="frame-tab-content" bind:offsetWidth={frameLabelWidths[option]}>
								{@render directionArrow(option)}
								<span class="bu-tab-text" data-text={name}>{name}</span>
							</span>
						</span>
						{#if edited}<Circle
								class="bu-tile-check"
								size={6}
								fill="currentColor"
								strokeWidth={0}
								aria-hidden="true"
							/>{/if}
					</button>
				{/each}
			</div>
		{/if}
		<div
			id={`${advancedId}-frame-panel`}
			class="frame-panel"
			role={targetDirs.length > 1 ? 'tabpanel' : 'group'}
			aria-labelledby={targetDirs.length > 1
				? `${advancedId}-frame-${direction}`
				: `${advancedId}-reference-title ${advancedId}-reference-direction`}
		>
			{#key `${action}/${direction}/${model}`}
				<div class="frame-references">
					{#snippet standing()}<Sprite
							img={standingImage}
							k={1}
							limit={36}
							label={startName}
						/>{/snippet}
					{#snippet matching()}
						{#if frameReference?.start}<img
								class="matching-preview"
								src={`data:image/png;base64,${frameReference.start.base64}`}
								alt=""
							/>{:else}{@render standing()}{/if}
					{/snippet}
					<ReferenceField
						exactFrame
						sideBySide
						max={size}
						label={t('moveSheet.startFrame')}
						hint=""
						caption={startName}
						thumbnail={standing}
						beforePick={pickStart}
						picker={startPicker}
						bind:loading={startLoading}
						bind:value={
							() => frameReference?.start, (value) => changeFrame(direction, 'start', value)
						}
					/>
					<ReferenceField
						exactFrame
						sideBySide
						max={size}
						label={t('moveSheet.endFrame')}
						hint=""
						caption={t(
							model === 'skeleton-v3'
								? 'moveSheet.endUnavailable'
								: autoEnd
									? 'moveSheet.sameAsStart'
									: 'moveSheet.noEndFrame'
						)}
						thumbnail={model !== 'skeleton-v3' && autoEnd ? matching : undefined}
						picker={endPicker}
						disabled={model === 'skeleton-v3'}
						bind:loading={endLoading}
						removeLabel={t('moveSheet.removeEndFrame')}
						bind:value={
							() => (model === 'skeleton-v3' ? undefined : (frameReference?.end ?? undefined)),
							(value) => changeFrame(direction, 'end', value)
						}
						onremove={() => changeFrame(direction, 'end', null)}
					/>
					{#snippet startPicker(device: () => void, close: () => void)}
						{@render framePicker(direction, 'start', device, close)}
					{/snippet}
					{#snippet endPicker(device: () => void, close: () => void)}
						{@render framePicker(direction, 'end', device, close)}
					{/snippet}
				</div>
			{/key}
			<small class="faint">{t('moveSheet.referenceSize', size)}</small>
		</div>
	{/if}
{/snippet}

{#snippet drawOrImport(id: string)}<DrawImportMenu
		{id}
		ondraw={() => draw()}
		onimport={() => page(true)}
	/>{/snippet}

<Sheet
	className={importPage ? 'importing' : ''}
	title={importPage
		? t('moveImport.importMoves')
		: skeletonReview
			? t('moveSheet.skeleton.title')
			: repairReview
				? redrawing
					? t('moveSheet.review.redrawTitle')
					: t('moveSheet.review.repairTitle')
				: progress && moving.spec?.itemMethod === 'grid'
					? moving.spec.fitItem
						? t('itemGeneration.redrawOn', { move: nice(moving.spec.id) })
						: redrawing
							? t('moveSheet.review.redrawProgress')
							: t('moveSheet.titleRepair')
					: (progress ? moving.spec?.replace : replacing)
						? t('moveSheet.redraw', { move: nice(progress ? (moving.spec?.id ?? action) : action) })
						: progress && moving.spec?.itemsOnly
							? t('moveSheet.itemsTitle', { move: nice(moving.spec.id) })
							: copyOf && !progress
								? t('moveSheet.copyMotion')
								: t('moves.add')}
	back={importPage
		? () => page(false)
		: skeletonReview
			? () => (reviewingSkeletonFor = null)
			: mine && ui.moveFormOpen
				? () => (ui.moveFormOpen = false)
				: ui.returnTo === 'clip'
					? () => (ui.sheet = 'clip')
					: undefined}
	backTo={importPage
		? t('moves.add')
		: ui.returnTo === 'clip'
			? displayMove(ui.clip, store.project?.manifest.rig.animations ?? [])
			: undefined}
	opener={canImport && !importPage && !redrawTarget && !copyOf
		? drawOrImportOpener(() => page(true), drawOrImport)
		: undefined}
	locked={importPage && importer.busy && !!importer.review}
	onclose={() => (ui.sheet = null)}
	exitNote={progress && !moving.done && !moving.error && !repairReview
		? 'sheet-exit-note'
		: undefined}
	dirty={ok &&
		!progress &&
		!skeletonReview &&
		!repairReview &&
		((textTyped && !!(text.trim() || templatePrompt.trim())) || copyName !== initialCopyName)}
	footer={importPage
		? importer.ready
			? importFoot
			: undefined
		: isDemo() || (!ok && !progress)
			? undefined
			: foot}
>
	{#snippet developer()}
		{@const review = skeletonReview?.review}
		{#if !importPage}<ApiPeek
				targets={isDemo()
					? []
					: progress
						? [
								{
									scope: 'move-progress',
									label: t('moveSheet.progressLabel'),
									plan:
										moving.spec && !recoveryAccess.error && rec?.id === moving.projectId
											? movePlan(rec, moving.spec)
											: [],
									activityScope: moving.spec?.activityScope
								},
								...(moving.error && !moving.done
									? [{ scope: 'move-retry', label: t('moveSheet.retryLabel'), plan: retryPlan }]
									: [])
							]
						: ok && est
							? [
									{
										scope: 'move-add',
										label: t('moveSheet.addLabel'),
										plan: movePlan(
											rec,
											review
												? { ...review, seed: undefined }
												: {
														...motion,
														items: [],
														poseStyle: 'visible-side-v1',
														...(replacing ? { dirs: [...targetDirs] } : {})
													},
											selectedRegistration && {
												looks: selectedRegistration.looks,
												directions: selectedRegistration.views.size
											}
										)
									}
								]
							: []}
			/>{/if}
	{/snippet}

	{#if importPage}<ImportMovesPane
			{importer}
			art={canDraw() ? t('drawing.moveArt') : undefined}
			onqueued={() => {
				importing = false;
				ui.moveFormOpen = false;
			}}
		/>{/if}
	{#if holder}<p class="bu-notice" data-size="compact" data-tone="neutral">
			<CircleAlert size={14} /><span
				>{moving.repairReview
					? t('moveSheet.review.heldBy', { character: holder })
					: t('moveSheet.heldBy', { move: nice(moving.spec!.id), character: holder })}</span
			><button
				class="bu-action btn sm"
				data-variant="outline"
				data-trail="move.openCharacter"
				onclick={() => void openProject(moving.projectId)}
				>{t('moveSheet.open', { character: holder })}</button
			>
		</p>{/if}
	{#if mine && ui.moveFormOpen && moving.repairReview}
		<button
			class="bu-action btn"
			data-variant="outline"
			data-trail="move.backToReview"
			onclick={() => (ui.moveFormOpen = false)}
			>{redrawing ? t('moveSheet.review.redrawTitle') : t('moveSheet.review.repairTitle')}</button
		>
	{/if}
	{#if repairReview && moving.spec}
		<section class="keep-review" aria-label={t('moveSheet.review.compare')}>
			<p>
				{repairReview.clip.out.name} · {nice(moving.spec.id)} · {moving.spec.dirs
					?.map(directionLabel)
					.join(', ') ?? ''}
			</p>
			{#if moving.repairApplied}<p class="small" role="status">
					{t('moveSheet.review.saved')}
				</p>{:else}<p class="small" role="status">
					{redrawing
						? repairReview.findings.length
							? t('moveSheet.review.redrawIssues')
							: t('moveSheet.review.redrawReady')
						: t('moveSheet.review.repairIssues')}
					{t('moveSheet.review.noCost')}
				</p>{/if}
			{#if repairReview.kept && !moving.repairApplied}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
				>
					{displayNestedMessage(
						message('moveSheet.review.stopped', {
							frames: repairReview.kept.map((index) => formatNumber(index + 1)),
							count: repairReview.kept.length,
							n: formatNumber(repairReview.kept.length)
						})
					)}
					{#if repairReview.stoppedBy}{displayNestedMessage(repairReview.stoppedBy)}{/if}
				</p>{/if}
			{#if repairReview.skipped?.length}<p
					class="bu-notice"
					data-size="compact"
					data-tone="neutral"
				>
					<CircleAlert size={14} /><span
						>{t('moveSheet.review.skippedViews', {
							views: repairReview.skipped.map(directionLabel).join(', ')
						})}</span
					>
				</p>{/if}
			{#if repairReview.failed?.length && !moving.repairApplied}<label class="check small">
					<input
						type="checkbox"
						bind:checked={keepFailed}
						disabled={moving.resolvingRepair || queue.role === 'follower'}
					/>
					{t('moveSheet.review.keepFailedViews', {
						views: repairReview.failed.map(directionLabel).join(', ')
					})}
				</label>{/if}
			<div class="repair-pairs">
				{#each repairReview.replacement as frame, index (index)}
					{@const view = repairReview.views?.[index]}
					{@const number = formatNumber((view?.index ?? index) + 1)}
					<div class="repair-pair">
						<span class="small"
							>{view
								? t('moveSheet.review.viewFrame', { view: directionLabel(view.dir), number })
								: t('moveSheet.review.frame', { number })}</span
						>
						<div class="repair-pair-columns">
							{#each [{ img: repairReview.current[index], label: t('moveSheet.review.currentLabel'), frameLabel: t( 'moveSheet.review.currentFrame', { number } ) }, { img: frame, label: redrawing ? t('moveSheet.review.redrawnLabel') : t('moveSheet.review.repairedLabel'), frameLabel: t( redrawing ? 'moveSheet.review.redrawnFrame' : 'moveSheet.review.repairedFrame', { number } ) }] as version (version.label)}
								<div class="keep-view">
									<strong class="small">{version.label}</strong>
									<div class="repair-sprite" style:aspect-ratio={`${frame.w} / ${frame.h}`}>
										<Sprite
											img={version.img}
											k={keepK}
											checker
											fitToBox
											label={version.frameLabel}
										/>
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/each}
			</div>
			{#if repairReview.findings.length}<details>
					<summary>{t('moveSheet.review.findings')}</summary>
					<ul>
						{#each repairReview.findings as finding (finding)}<li class="small">
								{displayMessage(plainReasonMessage(finding))}
							</li>{/each}
					</ul>
				</details>{/if}
			{#if moving.error}<ProblemNotice error={moving.error} />{/if}
			{#if queue.role === 'follower'}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{redrawing
						? ownerGuidance(t('moveSheet.review.redrawInManagingTab'))
						: ownerGuidance(t('moveSheet.review.repairInManagingTab'))}
				</p>{/if}
			{#if moving.queued.length}<p class="muted small">
					{t('moveSheet.review.resumesQueue')}
				</p>{/if}
		</section>
	{:else if skeletonReview}
		{@const review = skeletonReview.review}
		<div class="form">
			<p>
				{nice(review.id)} · {choiceLabel('move', 'skeleton-v3')} · {t('moveSheet.framesValue', {
					count: skeletonReview.estimate.frames
				})}
			</p>
			<p class="small">
				{t('common.directions')}: {skeletonReview.affected.map(directionLabel).join(', ')}
			</p>
			{#if review.text}<p class="small">{review.text}</p>{/if}
			{#if review.approvedDirs?.some((dir) => moving.spec?.animation?.references?.[dir]?.end)}
				<p class="small">{t('moveSheet.endFrame')}: {t('moveSheet.endUnavailable')}</p>
			{/if}
			{#if review.replace}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{t('moveSheet.redrawHidesEquipment')}
					{t('moveSheet.redrawOtherMoves')}
				</p>{/if}
			{#if tierBlocked(skeletonReview.tier)}<TierNotice
					id="move-action-tier"
					minimumTier={skeletonReview.tier}
					feature={t('moveSheet.retryFeature')}
				/>{/if}
		</div>
	{:else if progress}
		<div class="form">
			<p style="font-weight:600">
				{jobName(moving.spec!)}{moving.spec?.dirs
					? ` · ${moving.spec.dirs.map(directionLabel).join(', ')}`
					: ''}
			</p>
			{#if moving.spec?.itemMethod === 'grid' || moving.spec?.itemMethod === 'sheet'}<p
					class="muted small"
				>
					{t(
						maskedRedraw
							? 'itemGeneration.maskedRedrawNote'
							: sheetRedraw
								? 'moveSheet.review.redrawNote'
								: 'moveSheet.review.repairNote'
					)}
				</p>{/if}
			<ol class="steps-list">
				{#each steps as s, i (s.id)}
					{@const done = moving.done || i < stepIx}
					<li class:done class:now={!moving.done && i === stepIx}>
						{#if done}<Check size={16} />{:else if i === stepIx && !moving.error}<Ring
								size={18}
							/>{:else}<span class="dot" aria-hidden="true"></span>{/if}
						{s.id === 'items'
							? t(moving.spec?.itemMethod ? 'itemGeneration.redrawing' : 'itemGeneration.reusing')
							: displayMessage(s.label)}{#if !moving.done && i === stepIx && moving.error}<span
								class="muted small">&nbsp;· {t('paidReview.state.failed')}</span
							>{:else if !moving.done && i === stepIx && moving.progress && moving.progress.total > 1}<span
								class="muted num small">&nbsp;{moving.progress.done}/{moving.progress.total}</span
							>{/if}
					</li>
				{/each}
			</ol>
			<!-- The paid review names each stopped view's reason under its frames; the summary shows only a reason it does not. -->
			{#if moving.error && !errorInReview}<ProblemNotice error={moving.error} kind={failedKind} />
				{#if failedKind === 'unfinished' && failedRecord?.gens && !failedRecord.costUnknown}<p
						class="muted small"
					>
						{t('moveSheet.charged', {
							cost: t('generationDetails.gens', {
								value: formatNumber(failedRecord.gens, { maximumFractionDigits: 2 })
							})
						})}
					</p>{/if}{/if}
			{#if moving.error && registrationReceipt?.gens && registrationReceipt.id !== failedRecord?.id}
				<p class="muted small">
					{t('paidReview.spent', { gens: formatNumber(registrationReceipt.gens) })}
				</p>
			{/if}
			{#if moving.error && unusableRegistration}
				<p class="muted small">{t('moveSheet.registrationStopped')}</p>
			{/if}
			{#if moving.error}
				{#if retryAccess.error || recoveryAccess.error}<p
						class="bu-notice"
						data-size="compact"
						data-tone="warning"
						role="status"
					>
						{retryAccess.error || recoveryAccess.error}
					</p>{/if}
				{#if retryTier || recoveryTier}<TierNotice
						id="move-retry-tier"
						minimumTier={Math.max(retryTier, recoveryTier)}
						feature={t('moveSheet.retryFeature')}
					/>{/if}{/if}
			{#if savedItemFrames}<p class="muted small">
					{t('moveSheet.savedFramesNote')}
				</p>
				{#if moving.error && !moving.done && !recoveryAccess.error}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						data-trail="move.useSaved"
						onclick={() =>
							moving.spec &&
							void startMove(moving.projectId, {
								...$state.snapshot(moving.spec),
								reuseItemFrames: true
							})}>{t('moveSheet.useSaved')}</button
					>{/if}{/if}
			{#if recoveryChecking}<p class="muted small" role="status">
					{t('moveSheet.checkingCached')}
				</p>{/if}
			{#if visiblePaidReview && moving.spec && (visiblePaidReview.options.length || visiblePaidReview.views.some((view) => view.state !== 'ready'))}<PaidReview
					review={visiblePaidReview}
					name={nice(moving.spec.id)}
					onchoose={choosePaid}
				/>{/if}
			{#if recoveryUnavailable.length}<p class="bu-notice" data-size="compact" data-tone="neutral">
					{recoveryUnavailable.map(displayNestedMessage).join(' ')}
				</p>{/if}
			{#if ownQueued.length}<p class="muted small">
					{t(moving.error ? 'moveSheet.queuedNextRetry' : 'moveSheet.queuedNext', {
						moves: ownQueued.map((q) => jobName(q.spec)).join(', ')
					})}
				</p>{/if}
			{#if keep && moving.spec}
				<section class="keep-review" aria-label={t('moveSheet.keepReview')}>
					<p class="small">
						{t('moveSheet.keepNote')}
					</p>
					{#if moving.spec.items.length}<p class="small">
							{t('moveSheet.keepItemsNote')}
						</p>{/if}
					{#if moving.spec.replace}<p class="small">
							{t('moveSheet.keepReplaceNote')}
						</p>{/if}
					{#each keep.directions as view (view.dir)}
						<div class="keep-view">
							<span class="small" style="font-weight:600">{directionLabel(view.dir)}</span>
							<div class="keep-frames">
								{#each view.frames as frame, i (i)}<Sprite
										img={frame}
										k={keepK}
										checker
										label={t('moveSheet.frameLabel', {
											move: nice(moving.spec.id),
											direction: directionLabel(view.dir),
											number: i + 1
										})}
									/>{/each}
							</div>
							{#each view.warnings as warning (warning)}<p
									class="bu-notice"
									data-size="compact"
									data-tone="warning"
								>
									<CircleAlert size={14} />{bodyQualityNote(warning, t)}
								</p>{/each}
						</div>
					{/each}
					{#if moving.error && !moving.done}<button
							class="bu-action btn primary frame-recovery-action"
							data-variant="primary"
							data-trail="move.keepFrames"
							onclick={keepBody}>{t('moveSheet.keepFrames')}</button
						>{/if}
				</section>
			{/if}
			{#if recovery}
				<p id="move-recovery-cost" class="bu-notice" data-size="compact" data-tone="warning">
					{[
						t('moveSheet.recovery.reuse'),
						recovery.checks
							? t('moveSheet.recovery.checks', {
									count: recovery.checks,
									gens: decimal(recovery.gens),
									usd: usd(recovery.usd)
								})
							: t('moveSheet.recovery.noRequests'),
						recovery.equipment?.gens
							? t('moveSheet.recovery.items', {
									gens: formatNumber(recovery.equipment.gens)
								})
							: '',
						(recovery.gens || recovery.equipment?.gens) &&
						!tierBlocked(recovery.equipment?.tier ?? 0) &&
						showUsdFunding()
							? t('tierNotice.usdFunding')
							: ''
					]
						.filter(Boolean)
						.join(' ')}
				</p>
				{#if moving.error && !moving.done}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						disabled={tierBlocked(recovery.equipment?.tier ?? 0)}
						aria-describedby={tierBlocked(recovery.equipment?.tier ?? 0)
							? 'move-recovery-cost move-retry-tier'
							: 'move-recovery-cost'}
						data-trail="move.retryChecks"
						onclick={() => continueRecovery(recovery, retryMoveMeasurements)}
						>{recovery.checks ? t('moveSheet.retryChecks') : t('moveSheet.reuseCached')}</button
					>{/if}
			{/if}
			{#if colorRepair}
				<p id="move-color-recovery-cost" class="bu-notice" data-size="compact" data-tone="warning">
					{[
						t('moveSheet.color.match', {
							pixels: t('moveSheet.color.pixels', { count: colorRepair.changedPixels }),
							frames: t('moveSheet.color.frames', {
								count: colorRepair.changedFrames,
								directions: colorRepair.directions.map(directionLabel).join(', ')
							})
						}),
						t('moveSheet.color.recheck', {
							count: colorRepair.checks,
							gens: decimal(colorRepair.gens),
							usd: usd(colorRepair.usd)
						}),
						colorRepair.itemGens
							? t('moveSheet.color.items', {
									gens: formatNumber(colorRepair.itemGens)
								})
							: '',
						t('moveSheet.color.kept'),
						(colorRepair.gens || colorRepair.itemGens) &&
						!tierBlocked(colorRepair.equipment?.tier ?? 0) &&
						showUsdFunding()
							? t('tierNotice.usdFunding')
							: ''
					]
						.filter(Boolean)
						.join(' ')}
				</p>
				{#if moving.error && !moving.done}<button
						class="bu-action btn primary frame-recovery-action"
						data-variant="primary"
						disabled={tierBlocked(colorRepair.equipment?.tier ?? 0)}
						aria-describedby={tierBlocked(colorRepair.equipment?.tier ?? 0)
							? 'move-color-recovery-cost move-retry-tier'
							: 'move-color-recovery-cost'}
						data-trail="move.matchColors"
						onclick={() => continueRecovery(colorRepair, matchMoveBodyColors)}
						>{t('moveSheet.matchColors')}</button
					>{/if}
			{/if}
			{#if recoveryError}<ProblemNotice error={recoveryError} />{/if}
			{#if paidUnread}<p class="bu-notice" data-size="compact" data-tone="warning">
					{t('paidReview.loadFailed')}
				</p>
				<button
					class="bu-action"
					type="button"
					data-variant="quiet"
					data-trail="move.retryPaidRead"
					onclick={() => paidReads++}>{t('common.tryAgain')}</button
				>{/if}
			{#each moving.warnings as warning (warning)}<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
				>
					<CircleAlert size={14} />{bodyQualityNote(warning, t)}
				</p>{/each}
			{#if skeletonOffer && !tierBlocked(skeletonOffer.tier)}
				<p class="bu-notice" data-size="compact" data-tone="neutral">
					<span>{t('moveSheet.skeleton.hint')}</span>
					<button
						class="bu-action btn sm"
						data-variant="outline"
						data-trail="move.skeletonReview"
						onclick={() => (reviewingSkeletonFor = moving.spec)}
					>
						{t('moveSheet.skeleton.title')}
						<span class="cost">
							{t('moves.estimate', {
								gens: formatNumber(Math.ceil(skeletonOffer.estimate.gens))
							})}
						</span>
						<SurfaceChevron />
					</button>
				</p>
			{/if}
		</div>
	{:else if !isDemo() && !ok && recFor !== doc.id}
		<!-- Still reading the character: no setup notice flashes before readiness is known. -->
	{:else if isDemo()}
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			<CircleAlert size={14} />{t('moveSheet.demo')}
		</p>
	{:else if ok}
		<div class="form move-form" class:redraw-form={replacing} class:split={showAdvanced}>
			<div class="move-main">
				{#if frameFallback}
					<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
						{t('creationSettings.fallback', {
							setting: t('moveSheet.frames'),
							value: t('creationSettings.autoFrames', { count: defaultFrames })
						})}
					</p>
				{/if}
				{#if !redrawTarget && !copyOf && !skeletonRetry}
					<div class="field">
						<label class="label" for="{advancedId}-action">{t('moveSheet.actionLabel')}</label>
						<select
							id="{advancedId}-action"
							class="bu-select input"
							bind:value={() => shownAction, pickAction}
						>
							<option value="" disabled>{t('moveSheet.chooseAction')}</option>
							<option value="custom">{t('moveSheet.customAction')}</option>
							{#if savedPrompts.length}
								<optgroup label={t('moveSheet.savedActions')}>
									{#each savedPrompts as prompt (prompt.id)}
										<option value="prompt:{prompt.id}">{prompt.title}</option>
									{/each}
								</optgroup>
							{/if}
							{#each groupMoveActions(actionOptions, have) as { group, entries } (group)}
								<optgroup label={t(`moveSheet.actionGroups.${group}`)}>
									{#each entries as entry (entry.id)}
										{@const name =
											entry.skeleton?.clip === 'walking'
												? `${nice(entry.clipName ?? entry.name)} (${t('appearance.original')})`
												: nice(entry.clipName ?? entry.name)}
										<option value={entry.id}>
											{have.has(entry.id)
												? t('moveSheet.existingAction', { name })
												: name}{entry.frames
												? ` · ${t('moveSheet.framesValue', { count: entry.frames })}`
												: ''}
										</option>
									{/each}
								</optgroup>
							{/each}
						</select>
					</div>
				{/if}
				{#if preset && !skeletonRetry}
					<div class="action-summary">
						{#if actionTemplate && !actionTemplate.loop}
							<p class="bu-notice" data-size="compact" data-tone="warning">
								<CircleAlert size={14} />{t('moveSheet.actionTemplateAttackEffects')}
							</p>
						{:else if selectedSkeleton?.body === 'mannequin' && mannequinClipsToReview.has(selectedSkeleton.clip)}
							<p class="bu-notice" data-size="compact" data-tone="warning">
								<CircleAlert size={14} />{t('moveSheet.actionReviewFrames')}
							</p>
						{/if}
						{#if describesPreset}
							<p class="faint small">{t('moveSheet.actionDescribed')}</p>
							{#if describedFrames !== undefined && keptFrames === undefined && describedFrames !== describedTarget}
								<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
									<CircleAlert size={14} />{t('moveSheet.actionFramesChanged', {
										frames: describedTarget,
										count: describedFrames
									})}
								</p>
							{/if}
						{/if}
						<button type="button" class="bu-action" data-variant="quiet" onclick={customize}>
							{t('moveSheet.customizeAction')}
						</button>
					</div>
				{/if}
				{#if !preset && (customMode || replacing)}
					{#if copyOf}
						<label class="field">
							<span class="label">{t('common.name')}</span>
							<input
								class="bu-input input"
								bind:value={copyName}
								maxlength="64"
								aria-invalid={!!copyNameIssue}
							/>
						</label>
						<p class="faint small">{t('moveSheet.copyMotionHint', { move: nice(copyOf) })}</p>
					{/if}
					<div class="field">
						<label class="label" for="move-description"
							>{replacing
								? t('moveSheet.describeReplacement')
								: t('moveSheet.describeMotion')}</label
						>
						<PromptField
							id="move-description"
							value={text}
							onvalue={inputMotion}
							onreplace={inputMotion}
							spec={enhanceSpec}
							activity={{ scope: enhanceScope, label: 'Enhance animation prompt' }}
							maxOutput={900}
							placeholder={t('moveSheet.describePlaceholder')}
							describedby={openingHint
								? 'move-description-hint move-starting-pose'
								: 'move-description-hint'}
							maxlength={900}
						/>
						<!-- Beside the text it is about, so it shows above the footer while typing. -->
						{#if openingHint}
							<div class="bu-notice" data-size="compact" data-tone="neutral">
								<span id="move-starting-pose" role="status"
									>{t(
										startingPose === 'uncertain'
											? 'moveSheet.startFrom.checkOpening'
											: matchingStates.length
												? 'moveSheet.startFrom.matchingOpening'
												: 'moveSheet.startFrom.findOpening'
									)}</span
								>
								{#each matchingStates as state (state.id)}
									<button
										type="button"
										class="bu-action btn sm starting-state-action"
										data-variant="outline"
										onclick={() => useMatchingState(state.id)}
									>
										{t('moveSheet.startFrom.useState', { state: nice(state.id) })}
									</button>
								{/each}
							</div>
						{/if}
						<p class="faint small" id="move-description-hint">
							{t('moveSheet.motionOnly')}
						</p>
					</div>
				{/if}
				<!-- Beside the motion it starts, where the starting State advice points. -->
				{#if !ownStart && (customMode || replacing || preset?.authored)}
					{@render moveStart()}
				{/if}

				<div class="move-edit" hidden={!picker && !replacing && !skeletonRetry}>
					{#if replacing}
						<div class="field">
							<span class="label">{t('moveSheet.redrawDirections')}</span>
							<div class="redraw-directions">
								<DirectionCompass
									label={t('moveSheet.redrawDirections')}
									describedBy="move-redraw-warning"
									available={availableDirs}
									selected={targetDirs}
									compact
									ontoggle={(dir) =>
										(selectedDirs = selectedDirs.includes(dir)
											? selectedDirs.filter((selected) => selected !== dir)
											: [...selectedDirs, dir])}
								/>
								<p
									class="bu-notice"
									data-size="compact"
									data-tone="warning"
									id="move-redraw-warning"
								>
									{t('moveSheet.redrawHidesEquipment')}
									{#if affectedMirrors}{t('moveSheet.redrawMirrors', {
											directions: affectedMirrors
										})}{/if}
									{t('moveSheet.redrawOtherMoves')}
								</p>
							</div>
						</div>
					{/if}
					<label class="bu-check loop-setting">
						<span class="loop-copy">
							<span>{t('moveSheet.loop')}</span>
							<span id={`${advancedId}-loop-hint`} class="faint small"
								>{t('moveSheet.loopHint')}</span
							>
						</span>
						<input
							class="bu-switch"
							type="checkbox"
							role="switch"
							checked={looping}
							aria-label={t('moveSheet.loop')}
							aria-describedby={`${advancedId}-loop-hint`}
							onchange={(event) => {
								const enabled = event.currentTarget.checked;
								event.currentTarget.checked = looping;
								void changeLoop(enabled);
							}}
						/>
					</label>
					<div class="frame-settings">
						{#if !ownStart || describesPreset || keptFrames !== undefined || redrawTarget}
							<div class="advanced-field frames-field">
								<div class="advanced-label">
									{#if keptFrames === undefined && frameCounts.length}
										<label for={`${advancedId}-frames`}>{t('moveSheet.frames')}</label>
									{:else}
										<span>{t('moveSheet.frames')}</span>
									{/if}
									<Help
										iconOnly
										title={t('moveSheet.frames')}
										text={t('moveSheet.framesHelp', { canvas: formatNumber(canvas) })}
									/>
									{#if keptFrames === undefined && frameCounts.length}
										<button
											type="button"
											class="bu-action btn plain frame-default"
											data-variant="quiet"
											aria-disabled={userFrameCount === undefined}
											onclick={() => (frameChoice = null)}
											>{t('moveSheet.framesDefault', { count: defaultFrames })}</button
										>
									{/if}
								</div>
								{#if keptFrames !== undefined}
									<span class="faint">{t('moveSheet.framesKept', { count: keptFrames })}</span>
								{:else if managedPreset?.frames !== undefined || describedFrames !== undefined}
									<span class="faint">{t('moveSheet.framesValue', { count: shownFrames })}</span>
								{:else if frameCounts.length}
									<div class="frame-controls">
										<input
											id={`${advancedId}-frames`}
											type="range"
											aria-valuetext={t('moveSheet.framesValue', { count: shownFrames })}
											min={0}
											max={frameCounts.length - 1}
											value={frameCounts.indexOf(shownFrames)}
											oninput={(e) => (frameChoice = frameCounts[e.currentTarget.valueAsNumber])}
										/>
										<span class="frame-value"
											>{t('moveSheet.framesValue', { count: shownFrames })}</span
										>
									</div>
								{/if}
							</div>
						{/if}
						{#if sideBySide}
							<button
								type="button"
								class="bu-action advanced-toggle"
								data-variant="quiet"
								aria-expanded={advancedOpen}
								aria-controls="{advancedId}-advanced"
								data-trail="move.advanced"
								onclick={() => void toggleAdvanced()}
								><ChevronRight size={14} />{t('common.advanced')}{#if advancedNote}<span
										class="faint advanced-note">{advancedNote}</span
									>{/if}</button
							>
						{:else}
							<details class="disclosure advanced" bind:open={advancedOpen}>
								<summary
									><ChevronRight size={14} />{t('common.advanced')}{#if advancedNote}<span
											class="faint advanced-note">{advancedNote}</span
										>{/if}</summary
								>
								<div>{@render advancedFields()}</div>
							</details>
						{/if}
					</div>

					{#if accessError}
						<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
							<CircleAlert size={14} />{displayError(accessError)}<ReportButton
								error={accessError}
								tone="warning"
							/>
						</p>
						<button
							class="bu-action"
							type="button"
							data-variant="quiet"
							onclick={() => motionProbe++}>{t('common.tryAgain')}</button
						>
					{/if}
					{#if reservedMove(id, replacing)}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
						>
							<CircleAlert size={14} />{displayError(reservedMove(id, replacing))}
						</p>{:else if motionIssue && !(accessError && motionIssue === displayError(accessError))}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="status"
						>
							<CircleAlert size={14} />{displayError(motionIssue)}
						</p>{:else if uploadIssue}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="alert"
						>
							<CircleAlert size={14} />{displayMessage(uploadIssue)}
						</p>{:else if preflight.length}{#each preflight as warning (warning.id)}<p
								class="bu-notice"
								data-size="compact"
								data-tone="warning"
							>
								<CircleAlert size={14} />{displayError(warning)}
							</p>
							{#if warning.id === 'frame-room-move' && !uploadedStarts.length}
								<button
									class="bu-action btn"
									data-variant="outline"
									disabled={enlarging || !!frameEditsBlocked(doc.id)}
									data-trail="move.makeRoom"
									onclick={() => void room()}>{t('moveSheet.makeRoom')}</button
								>
								{#if enlargeError}<p
										class="bu-notice"
										data-size="compact"
										data-tone="danger"
										role="alert"
									>
										{displayError(enlargeError)}<ReportButton error={enlargeError} />
									</p>{/if}
							{/if}{/each}{:else if pendingIds.includes(id)}<p
							class="bu-notice"
							data-size="compact"
							data-tone="neutral"
						>
							<CircleAlert size={14} />{t('moveSheet.alreadyQueued', { move: nice(id) })}
						</p>{:else if busy}<p class="faint small">
							{t('moveSheet.waitsForCurrent')}
						</p>{/if}
					{#if addAccess.error}<p
							class="bu-notice"
							data-size="compact"
							data-tone="warning"
							role="status"
						>
							{addAccess.error}
						</p>{/if}
					<TierNotice
						id="move-action-tier"
						minimumTier={addTier}
						recommendedTier={GENERATION_RECOMMENDATION.tier}
						feature={t('moveSheet.addFeature')}
						recommendation={GENERATION_RECOMMENDATION.reason}
					/>
					{#if est}<details class="disclosure">
							<summary><ChevronRight size={14} />{t('common.details')}</summary>
							<div>
								<p class="faint small">
									{[
										actionTemplate
											? `${nice(templateChoice!)} · ${choiceModel('move', model)}`
											: model !== 'skeleton-v3'
												? t('moveSheet.pipeline.direct', { model: choiceModel('move', model) })
												: skeletonPresetMode(motion.animation.skeletonPreset) === 'template'
													? moveTemplate(motion)?.template
													: moveTemplate(motion)
														? t('moveSheet.pipeline.template', {
																template: moveTemplate(motion)!.template
															})
														: builtInMotion(motion)
															? t('moveSheet.pipeline.authored')
															: t('moveSheet.pipeline.described'),
										affectedMirrors
											? t('moveSheet.pipeline.gridMirrored', {
													frames: est.frames,
													dirs,
													mirrored: affectedMirrors
												})
											: t('moveSheet.pipeline.grid', { frames: est.frames, dirs }),
										t('moves.estimate', { gens: decimal(est.body) })
									].join(' · ')}
								</p>
							</div>
						</details>{/if}
				</div>
			</div>
			{#if sideBySide}
				<!-- Closing only hides the column, so a frame still decoding there is not lost. -->
				<div class="move-advanced" id="{advancedId}-advanced" hidden={!showAdvanced}>
					{@render advancedFields()}
				</div>
			{/if}
		</div>
	{/if}
</Sheet>

{#if confirm}
	<ConfirmDialog
		title={t(confirm.kind === 'start' ? 'moveSheet.customStartTitle' : 'moveSheet.changeLoopTitle')}
		action={t(
			confirm.kind === 'start' ? 'moveSheet.customStartContinue' : 'moveSheet.changeLoopAccept'
		)}
		cancel={t(confirm.kind === 'start' ? 'moveSheet.customStartKeep' : 'common.cancel')}
		oncancel={() => (confirm = undefined)}
		onconfirm={() => {
			const accept = confirm?.accept;
			confirm = undefined;
			accept?.();
		}}
	>
		<p>
			{t(confirm.kind === 'start' ? 'moveSheet.customStartWarning' : 'moveSheet.changeLoopWarning')}
		</p>
	</ConfirmDialog>
{/if}

<style>
	.action-summary {
		display: grid;
		gap: 4px;
	}
	.action-summary .bu-action {
		justify-self: start;
		min-block-size: 44px;
		margin-inline-start: -12px;
	}

	.move-main,
	.move-start,
	.move-edit,
	.move-advanced {
		display: grid;
		gap: 12px;
		align-content: start;
		min-inline-size: 0;
	}
	.move-edit[hidden] {
		display: none;
	}
	/* Open Advanced widens the sheet into a second column beside the move. */
	:global(dialog.sheet.center:has(.move-form.split)) {
		width: min(800px, calc(100vw - 32px));
	}
	.move-form.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		align-items: start;
		column-gap: 24px;
	}
	.move-advanced[hidden] {
		display: none;
	}
	/* A long State name wraps instead of leaving the notice. */
	.btn.starting-state-action {
		block-size: auto;
		min-block-size: 44px;
		max-inline-size: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.move-advanced {
		padding-inline-start: 24px;
		border-inline-start: 1px solid var(--bu-line);
	}
	.advanced-toggle {
		justify-self: start;
		min-block-size: 44px;
		margin-inline-start: -12px;
		gap: 6px;
	}
	.advanced-toggle[aria-expanded='true'] :global(svg) {
		rotate: 180deg;
	}
	.frame-recovery-action {
		align-self: flex-start;
		justify-self: start;
	}
	.redraw-form {
		gap: 12px;
	}
	.redraw-directions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.redraw-directions .bu-notice {
		flex: 1 1 125px;
	}
	.move-cost-note {
		display: grid;
		gap: 2px;
	}
	.move-action > .btn {
		white-space: normal;
		height: auto;
		min-height: var(--ctl-h);
	}
	.keep-review {
		display: grid;
		gap: 8px;
	}
	.keep-view {
		display: grid;
		gap: 4px;
	}
	.keep-frames {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.repair-pairs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
		gap: 12px;
	}
	.repair-pair,
	.repair-pair-columns {
		display: grid;
		gap: 6px;
	}
	.repair-pair-columns {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: end;
	}
	.repair-sprite {
		width: 100%;
		max-width: 192px;
		min-width: 0;
	}
	.loop-setting {
		justify-content: space-between;
	}
	.loop-copy {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.frame-settings {
		display: grid;
		gap: 2px;
	}
	.advanced > summary {
		min-height: 36px;
	}
	.advanced-note {
		min-width: 0;
		overflow-wrap: anywhere;
		white-space: normal;
		font-weight: 400;
		font-size: var(--fs-sm);
	}
	.advanced > div {
		padding-left: 0;
		gap: 10px;
	}
	.advanced-field {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.advanced-label {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
	}
	.fit-panel {
		display: grid;
		gap: 8px;
	}
	.fit-views {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(112px, 100%), 1fr));
		gap: 12px;
	}
	.fit-overlay {
		display: inline-grid;
		position: relative;
	}
	.fit-overlay svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.frames-field {
		row-gap: 0;
	}
	.reference-heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 4px 12px;
	}
	.frame-tabs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));
		row-gap: 4px;
	}
	.frame-tabs button {
		position: relative;
		display: flex;
		align-items: center;
		min-height: 44px;
		min-width: 0;
		padding-inline: 4px;
		font-size: var(--fs-sm);
	}
	.frame-tab-content {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 3px;
		width: 100%;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.frame-tab-content :global(svg) {
		flex: none;
	}
	.frame-tab-rule {
		position: absolute;
		inset-inline: 0;
		inset-block-end: calc(-1px - var(--bu-tab-stroke, 1px));
	}
	.frame-tab-measure {
		position: absolute;
		visibility: hidden;
		inline-size: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.frame-tab-measure .frame-tab-content {
		width: max-content;
	}
	.frame-panel {
		display: grid;
		gap: 6px;
		min-width: 0;
	}
	.frame-references {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
	.matching-preview {
		width: 36px;
		height: 36px;
		object-fit: contain;
		image-rendering: pixelated;
	}
	.frame-controls {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 12px;
	}
	.frame-controls input {
		min-width: 0;
		width: 100%;
	}
	.frame-controls input[type='range'] {
		margin: 0;
		min-height: 44px;
	}
	.frame-default {
		margin-inline-start: auto;
	}
	.frame-value {
		font-variant-numeric: tabular-nums;
	}
	@media (max-width: 459px) {
		.frame-tabs.many-directions {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	@media (max-width: 599px), (max-height: 499px) {
		.advanced-field .input {
			min-height: 44px;
			font-size: 16px;
		}
	}
</style>
