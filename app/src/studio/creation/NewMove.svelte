<script lang="ts">
	// New move, a creation screen: Motion (an authored or template action, or a described one: pixminimax motion re-rendered
	// through raw skeleton-v3), Start from (the frame it starts on), Timing (Loop, Frames) and Advanced (model, more
	// templates, start and end frames). Redraw opens the same screen on a saved move. The stage stands on the
	// start frame through the presentation override, which the source bar and Start from share. The input stays in
	// formDrafts.move when the screen is left (Back, Escape, browser Back, Connect) and comes back when it opens again for
	// the same character and move. Generating returns to Moves, where the move shows its progress.
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import CreationPanel from './CreationPanel.svelte';
	import PaidAction from './PaidAction.svelte';
	import SourceFrames from './SourceFrames.svelte';
	import { checkedSourceFrame, type CreationSection } from './creationPanel.ts';
	import { afterRiskAnswer } from '../storageRisk.svelte.ts';
	import { currentItemDrawing } from '../settingsDefaults.svelte.ts';
	import { pendingBodyMoveIds } from '../moveActions.svelte.ts';
	import PromptField from '../PromptField.svelte';
	import MotionExample from './MotionExample.svelte';
	import PromptSuggestions from '../PromptSuggestions.svelte';
	import { promptSuggestionDefaults } from '../promptSuggestionDefaults.ts';
	import { promptSuggestions } from '../promptSuggestions.svelte.ts';
	import type { PromptSuggestion } from '../promptSuggestions.ts';
	import type { EnhanceSpec } from '../promptEnhance.ts';
	import DirectionCompass from '../DirectionCompass.svelte';
	import Help from '../Help.svelte';
	import ModelPicker from '../ModelPicker.svelte';
	import { choiceLabel, type OptionPrice } from '../modelPickers.ts';
	import Sprite from '../Sprite.svelte';
	import { bodyClipThumbnail } from '../moveThumbnails.ts';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import ReferenceField from '../ReferenceField.svelte';
	import ReportButton from '../ReportButton.svelte';
	import TierNotice from '../TierNotice.svelte';
	import { default as ApiPeek } from '../ApiPeek.svelte';
	import type { PickedReference } from '../../lib/image/reference.ts';
	import { base64ToBytes, decodePng, type Img } from '../../lib/image/png.ts';
	import {
		automaticMoveEnd,
		defaultMoveFrameCount,
		describesMove,
		moveTemplatePrompt,
		moveReferenceEnd,
		moveFrameCounts,
		templateLoops,
		type MoveAnimationModel,
		type MoveAnimationOptions,
		type MoveFrameReferences
	} from '../moveAnimationOptions.ts';
	import { movePlan } from '../apiPlans.ts';
	import { formDrafts, keepOnceChanged } from '../formDrafts.ts';
	import * as db from '../../lib/store/db.ts';
	import { stableStringify } from '../../lib/image/hash.ts';
	import type { StoredProject } from '../../lib/store/project.ts';
	import type { DirectionName } from '../../lib/store/manifest.ts';
	import { captureSubmitCredential } from '../../lib/pixellab/queue.ts';
	import { standingRegistrationPlan, standingRegistrationSeed } from '../moveRegistration.ts';
	import { DEFAULT_MOVE, type RigAnimation } from '../../lib/rig/rig.ts';
	import { cellImg } from '../../lib/compose/compose.ts';
	import { flipH } from '../../lib/rig/mirror.ts';
	import { lastPlaybackCell, playbackClips } from '../../lib/runtime/timeline.js';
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
	} from '../moveSource.ts';
	import { clipNameId, sameClipName } from '../clipName.ts';
	import { stateCaptureNameIssue } from '../moveActions.svelte.ts';
	import { stateAttempts } from '../stateRecovery.ts';
	import {
		isGeneratedState,
		measureStateJoints,
		quoteStateJointFit,
		saveStateJointFit,
		type StateJointFitQuote,
		type StateJointFitReview
	} from '../stateJointFit.ts';
	import {
		b64,
		bodyMoveIssue,
		partialMoveFrameIssue,
		reservedMove,
		movePreflightWarnings,
		moveStartUploads,
		skeletonMoveReview,
		moveMinimumTier,
		type MoveSpec
	} from '../create.ts';
	import {
		EST,
		builtInMotion,
		dirsToCheckStart,
		moveFrames,
		moveMotionFrames,
		moveTemplate,
		partialMoveTemplateIssue,
		redrawModelFitsSource,
		retainedTemplateRoutes,
		isAuthoredAction,
		itemFitEstimate,
		moveEstimate,
		STANDING_REGISTRATION_GENS
	} from '../movePricing.ts';
	import { MOVE_TEMPLATES } from '../../lib/pixellab/routes.ts';
	import { managedMoveAccess, type ManagedMoveAccess } from '../pixelLabCharacterLink.ts';
	import { closeCreation, experience, type FrozenFrame } from '../experience/state.svelte.ts';
	import {
		activeStoredProject,
		ui,
		doc,
		store,
		isDemo,
		moving,
		settingUp,
		frameEditsBlocked,
		duringCharacterEdit,
		makeRoomFor,
		toast,
		openFlow,
		openImport,
		openNewMove,
		bodyMoveQueued,
		queueMoves,
		withKey,
		withStateHandoff,
		generationPurchase
	} from '../state.svelte.ts';
	import { displayMoveJob, moveLabel, plainReasonMessage } from '../model.ts';
	import { displayMove } from '../displayMove.ts';
	import { affectedMoveDirections, moveCandidateMatches } from '../replaceMove.ts';
	import {
		displayDirection as directionLabel,
		displayDirectionShort
	} from '../displayDirection.ts';
	import { displayDirectionList, formatList } from '../displayDirectionProblem.ts';
	import { ANGLES } from '../characterConfig.ts';
	import { ArrowUp, ChevronRight, Circle, CircleAlert } from '../icons.ts';
	import { opaqueBox } from '../../lib/rig/normalize.ts';
	import { app } from '../../lib/app.svelte.ts';
	import { GENERATION_RECOMMENDATION, tierDecision } from '../../lib/pixellab/plans.ts';
	import { displayError, displayMessage, errorMessage } from '../../lib/i18n.ts';
	import { message, type Message } from '../../lib/message.ts';
	import { displayNestedMessage } from '../nestedMessage.ts';
	import {
		creationDefaults,
		moveModels,
		openingCreationSettings,
		resolveMoveFramePreference
	} from '../creationSettings.ts';
	import { isSubmitShortcut } from '../submitShortcut.ts';

	let { compact }: { compact: boolean } = $props();

	const formId = $props.id();
	const projectId = doc.id;
	// Read once: the saved move Redraw opened this screen on, and where Back returns.
	const opened = untrack(() => experience.creation);
	const redrawTarget = opened?.redraw ?? '';
	const m = $derived(doc.id === projectId ? store.project?.manifest : undefined);
	let rec = $state.raw<StoredProject | null>(null);
	// The character whose record was last read: until it is, readiness is unknown and nothing claims setup is needed.
	let recFor = $state('');
	let recError = $state('');
	// Read again after a change of the character (a saved move, Make room), since the price and checks read storage.
	$effect(() => {
		const id = projectId;
		void store.project;
		let current = true;
		if (!isDemo())
			void db.get<StoredProject>('projects', id).then(
				(r) => {
					if (!current) return;
					rec = r ?? null;
					recFor = id;
					recError = '';
				},
				(error: unknown) => {
					if (!current) return;
					rec = null;
					recFor = id;
					recError = displayError(error);
				}
			);
		return () => {
			current = false;
		};
	});
	const ok = $derived(!!m && !!rec && recFor === projectId);
	const bodyFitting = $derived(recFor === projectId ? rec?.bodyFitting : undefined);
	const sourceClips = $derived(playbackClips(m?.rig.animations ?? []));
	const have = $derived(new Set(sourceClips.filter((a) => a.kind === 'move').map((a) => a.key)));
	const stateIds = $derived(
		new Set(sourceClips.filter((a) => a.kind === 'state').map((a) => a.key))
	);
	const pendingIds = $derived(pendingBodyMoveIds(projectId));
	// Default is the standing views themselves: nothing to generate or replace.
	const options = $derived(
		promptSuggestionDefaults.move.flatMap(({ action }) =>
			action && !stateIds.has(action) && !have.has(action) && !reservedMove(action) ? [action] : []
		)
	);
	const suggestions = $derived(
		promptSuggestions('move').filter(({ action }) => !action || options.includes(action))
	);
	const copyOf = untrack(() => ui.copyMove) || undefined;
	const draft =
		formDrafts.move?.projectId === projectId &&
		formDrafts.move.redraw === redrawTarget &&
		formDrafts.move.copyOf === copyOf
			? formDrafts.move
			: undefined;

	// Start from: the stage, the source bar and this section show one frame (experience.frozen). Until a source is
	// chosen, the stage shows the default start (a redraw's original starting frame, else Standing or the first frame
	// with every view) and the move starts from it as before.
	let chosen = $state(!!draft?.source);
	const clipOf = (id: string) => m?.rig.animations.find((clip) => clip.id === id);
	/** The index of a frame showing `cell` in `clip`, else its last playback frame. */
	function frameIndex(clip: string, cell?: number) {
		const anim = untrack(() => clipOf(clip));
		if (!anim) return 0;
		const shown = cell ?? lastPlaybackCell(anim);
		return Math.max(
			0,
			anim.frames.findIndex((frame) => frame.cell === shown)
		);
	}
	const startDirection = untrack(() => ui.dir);
	const opening: FrozenFrame = draft?.source
		? {
				clip: draft.source.clip,
				frame: frameIndex(draft.source.clip, draft.source.cell),
				direction: startDirection
			}
		: { clip: DEFAULT_MOVE, frame: 0, direction: startDirection };
	experience.frozen = opening;
	if (experience.creation) experience.creation.selectFrame = selectFrame;
	const frozen = $derived(experience.frozen ?? opening);
	const sourceId = $derived(chosen ? frozen.clip : undefined);
	const sourceCell = $derived(chosen ? clipOf(frozen.clip)?.frames[frozen.frame]?.cell : undefined);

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
	const selectedCell = $derived(sourceCell ?? fallbackSource?.cell);
	const startCell = $derived(selectedCell ?? (sourceClip && lastPlaybackCell(sourceClip)));
	// Standing without a clip is the saved rest views themselves.
	const restArt = (direction: DirectionName) => {
		const mirror = m?.rig.directions.find(({ id }) => id === direction)?.mirrorOf;
		const hash = m && moveReferenceView(m, {}, mirror ?? direction)?.image;
		const art = hash && store.project?.images.get(hash);
		return art ? (mirror ? flipH(art) : art) : null;
	};
	const sourceThumbnail = (clip: string, cell: number, direction: DirectionName) => {
		const project = store.project;
		const base = project?.manifest.items.find((item) => item.id === project.manifest.rig.baseItem);
		if (!project || !base?.layers[0]) return null;
		const facing =
			project.manifest.rig.directions.find(({ id }) => id === direction) ??
			project.manifest.rig.directions[0];
		return facing ? (cellImg(project, base.layers[0], clip, facing.id, cell) ?? null) : null;
	};
	const redrawFallbackModel: MoveAnimationModel = 'pixminimax';
	const preferences = !draft && !redrawTarget ? openingCreationSettings('moves') : undefined;
	// A kept input saves only a chosen model, so the automatic one still follows the move settings when it reopens.
	const defaultModel = redrawTarget
		? creationDefaults.moves.model
		: (preferences ?? openingCreationSettings('moves')).model;
	// Advanced starts open when a restored draft already changed something there, so no choice is hidden.
	let advancedOpen = $state(
		draft?.advancedOpen ??
			(!!(draft?.frameReferences && Object.keys(draft.frameReferences).length) ||
				(draft?.animation?.model !== undefined && draft.animation.model !== redrawFallbackModel))
	);
	let modelChoice = $state<MoveAnimationModel | undefined>(draft?.animation?.model);
	const savedCustomFrames =
		draft?.savedCustomFrames ??
		(typeof preferences?.frames === 'number' ? preferences.frames : undefined);
	let frameChoice = $state<number | null | undefined>(
		draft?.frameChoice === undefined ? draft?.animation?.frameCount : draft.frameChoice
	);
	const copySource = $derived(m?.rig.animations.find(({ id }) => id === copyOf));
	const initialCopy = untrack(() => copySource);
	const reservedNames = $derived([
		...pendingIds,
		...Object.keys(store.moveReviews),
		...stateAttempts(rec).map(({ id }) => id)
	]);
	function suggestedCopyName(source: string) {
		const root =
			(clipNameId(moveLabel(source, m?.rig.animations)) || source).slice(0, 48) + '-copy';
		let id = root;
		for (let suffix = 2; m && stateCaptureNameIssue(m, id, reservedNames); suffix++)
			id = root + '-' + suffix;
		return moveLabel(id);
	}
	const initialCopyName =
		draft?.copyName ?? (copyOf ? untrack(() => suggestedCopyName(copyOf)) : '');
	let copyName = $state(initialCopyName);
	const copyId = $derived(clipNameId(copyName));
	const copyNameIssue = $derived(copyOf && m && stateCaptureNameIssue(m, copyId, reservedNames));
	let action = $state(
		draft?.action ??
			(copyOf ? '' : (untrack(() => suggestions.find((entry) => entry.action)?.action) ?? ''))
	);
	let replaceSelected = $state(draft?.replace ?? false);
	let text = $state(
		draft?.text ??
			(initialCopy
				? savedMotionPrompt(initialCopy) ||
					initialCopy.source?.action_description ||
					moveTemplatePrompt(initialCopy.id, initialCopy.moveLoop ?? initialCopy.loop)
				: untrack(() => templateText(action)))
	);
	// A template opened on its customized prompt counts as picked, as if its pill had been pressed.
	let templatePicked = $state(
		draft?.templatePicked ??
			(!!draft?.action || untrack(() => !!action && text !== moveTemplatePrompt(action)))
	);
	// Advanced includes a qualified template when no pill offers its original motion.
	const pickerTemplates = $derived(
		Object.entries(MOVE_TEMPLATES).filter(
			([key]) =>
				!suggestions.some(
					(entry) => entry.action === key && entry.prompt === moveTemplatePrompt(key)
				) &&
				!have.has(key) &&
				!stateIds.has(key)
		)
	);
	// The chosen template keeps a pill of its own, so an edited prompt can show it as described and pressing it again
	// releases the move, exactly like a suggestion.
	const shownSuggestions = $derived(
		action &&
			pickerTemplates.some(([key]) => key === action) &&
			!suggestions.some((entry) => entry.action === action)
			? [...suggestions, { id: action, title: displayMove(action), prompt: text.trim(), action }]
			: suggestions
	);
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
	const looping = $derived(
		loopChoice ??
			(replacing ? (savedMove?.moveLoop ?? savedMove?.loop) : undefined) ??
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
	const freeMoveId = () => {
		if (draftRegeneration && text.trim() === draft?.text?.trim()) return draftRegeneration.id;
		let n = 1;
		while (
			have.has(`move-${n}`) ||
			stateIds.has(`move-${n}`) ||
			pendingIds.includes(`move-${n}`) ||
			Object.hasOwn(store.moveReviews, `move-${n}`)
		)
			n++;
		return `move-${n}`;
	};
	const id = $derived(
		copyOf
			? text.trim()
				? copyId
				: ''
			: ((replaceSelected ||
					templatePicked ||
					text.trim() === moveTemplatePrompt(action, looping)) &&
					action) ||
					(text.trim() &&
						(clipNameId(text.trim().split(/[,.]/)[0].split(/\s+/).slice(0, 2).join(' ')).slice(
							0,
							24
						) ||
							freeMoveId()))
	);
	const availableDirs = $derived(
		m?.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id) ?? []
	);
	let selectedDirs = $state<DirectionName[]>(draft?.dirs ?? untrack(() => [...availableDirs]));
	const targetDirs = $derived(
		replacing ? availableDirs.filter((d) => selectedDirs.includes(d)) : availableDirs
	);
	const standingInputs = $derived(
		rec && recFor === projectId ? moveStandingInputs(rec, {}, targetDirs) : undefined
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
	const explicitFrame = $derived(sourceSelection && selectedSource !== DEFAULT_MOVE);
	const savedSource = $derived(
		m && (copyOf || replacing) ? savedReplacementSource(m, copyOf || action, targetDirs) : undefined
	);
	const startFrom = $derived(
		m
			? ((sourceId === undefined ? savedSource : undefined) ??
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
	const ORIGINAL = ':original';
	// A saved source can outlive the clip it came from. Use only its actual views,
	// including the implicit rest views that the request itself uses.
	const originalViews = $derived.by(() => {
		if (!savedSource) return;
		const views = new Map<DirectionName, Img>();
		for (const dir of targetDirs) {
			const hash = savedSource.views[dir]?.image;
			const image = hash && store.project?.images.get(hash);
			if (image) views.set(dir, image);
		}
		return views;
	});
	$effect(() => {
		if (experience.frozen)
			experience.frozen.original = startFrom?.replacement ? originalViews : undefined;
	});
	const shown = $derived.by((): Pick<FrozenFrame, 'clip' | 'frame'> => {
		if (startFrom?.replacement) return { clip: DEFAULT_MOVE, frame: 0 };
		return { clip: selectedSource, frame: frameIndex(selectedSource, startCell) };
	});
	// The default start follows the form until a source is chosen (the stage then belongs to the choice)...
	$effect(() => {
		const target = shown;
		if (chosen) return;
		untrack(() => {
			const stage = experience.frozen;
			if (!stage) return;
			if (stage.clip !== target.clip) stage.clip = target.clip;
			if (stage.frame !== target.frame) stage.frame = target.frame;
		});
	});
	let fitBusy = $state(false);
	let fitQuote = $state.raw<StateJointFitQuote | null>(null);
	let fitReview = $state.raw<StateJointFitReview | null>(null);
	let fitError = $state<Message | string | null>(null);
	const fitLifetime = new AbortController();
	$effect(() => () => fitLifetime.abort());

	function selectSource(key: string) {
		fitQuote = null;
		fitReview = null;
		fitError = null;
		if (key === ORIGINAL) {
			chosen = false;
			return;
		}
		chosen = true;
		if (!experience.frozen) return;
		experience.frozen.clip = key;
		experience.frozen.frame = frameIndex(key);
	}
	function selectFrame(index: number) {
		if (fitBusy || !experience.frozen) return;
		chosen = true;
		experience.frozen.clip = selectedSource;
		experience.frozen.frame = index;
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

	// Connect opens over this screen, which stays as it is under it.
	function connect() {
		withKey(() => {});
	}

	function checkFitCost() {
		const stateId = selectedSource;
		if (!stateId || fitBusy) return;
		if (!app.key || app.keyRejected) return connect();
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
	const describing = $derived(!action || text.trim() !== moveTemplatePrompt(action, looping));
	const canvas = $derived(m?.rig.cell.w ?? 0);
	// The frame count the core falls back to: a replaced clip's cells, otherwise PixelDoll's 8-frame preset.
	const baseFrames = $derived(replacing ? (savedMove?.cells ?? 8) : 8);
	// A partial replacement must keep the saved clip's cell count so redrawn views line up with the kept ones.
	const keptFrames = $derived(
		replacing && targetDirs.length !== availableDirs.length ? savedMove?.cells : undefined
	);
	const fitsKept = (option: MoveAnimationModel) =>
		keptFrames === undefined || moveFrameCounts(option, canvas).includes(keptFrames);
	const fitsSource = (option: MoveAnimationModel) =>
		redrawModelFitsSource(option, !!startFrom, describing ? undefined : action);
	const model = $derived.by(() => {
		if (modelChoice && fitsKept(modelChoice)) return modelChoice;
		if (!replacing) return defaultModel;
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
	});
	const offersFit = $derived(
		model === 'skeleton-v3' &&
			isGeneratedState(sourceClip) &&
			m &&
			sourceSelection &&
			!Object.values(startFrom?.views ?? {}).some((view) => view?.guideInvalidated) &&
			!resolveMoveSource(m, sourceSelection, targetDirs, true, bodyFitting)
	);
	const usesSavedFrames = $derived(!replacing && describing && frameChoice === undefined);
	// Model-valid counts for this character's actual canvas; the same object prices and submits the move.
	function framesFor(option: MoveAnimationModel) {
		const counts = moveFrameCounts(option, canvas);
		const user =
			keptFrames === undefined
				? resolveMoveFramePreference(
						option,
						(usesSavedFrames ? savedCustomFrames : frameChoice) ?? 'auto',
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
	const animationFor = (
		option: MoveAnimationModel,
		frameCount = framesFor(option).chosen
	): MoveAnimationOptions => ({
		model: option,
		loop: looping,
		...(frameCount === undefined ? {} : { frameCount }),
		...(Object.keys(frameReferences).length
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
	const templateStartBlocked = $derived(
		!!startFrom || targetDirs.some((direction) => !!frameReferences[direction]?.start)
	);
	const standingMotionId = $derived(
		!templateStartBlocked && rec?.manifest.rig.sideFacingAngle !== 22.5
			? rec?.character?.id
			: undefined
	);
	const skeletonRetry = draft?.skeletonRetry;
	const managedMotionId = $derived(
		(describing || !isAuthoredAction(action) || !!MOVE_TEMPLATES[action]) && !skeletonRetry
			? standingMotionId
			: undefined
	);
	const managedFor = (option: MoveAnimationModel) =>
		option === 'skeleton-v3' ? managedMotionId : undefined;
	const managedId = $derived(managedFor(model));
	// Check access for the picker even when the selected pill uses local poses and needs no PixelLab character.
	const templateAccessId = $derived(
		model === 'skeleton-v3' && advancedOpen && !replacing ? standingMotionId : undefined
	);
	// The open Model list prices Skeleton V3 too, which needs the same free motion check.
	let pricingModels = $state(false);
	$effect(() => {
		const id =
			managedId ?? templateAccessId ?? (pricingModels ? managedFor('skeleton-v3') : undefined);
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
	const accessFor = (managed: string | undefined) =>
		managedMotion?.id === managed && managedMotion?.key === app.key ? managedMotion : undefined;
	const motionAccess = $derived(accessFor(managedId));
	const templateAccess = $derived(accessFor(templateAccessId));
	const templateFits = (access: ManagedMoveAccess | undefined) =>
		access?.source === 'managed' &&
		targetDirs.length > 0 &&
		targetDirs.every((direction) => access.templateDirections.includes(direction));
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
	const templatesAvailable = $derived(!!registrationPlan || templateFits(templateAccess?.access));
	const templateError = $derived(
		templateAccess?.error ??
			(templateAccess?.access?.templateError
				? displayError(templateAccess.access.templateError)
				: undefined)
	);
	const templateNote = $derived.by(() => {
		if (recFor !== projectId || !advancedOpen || templatesAvailable || templateError) return;
		if (rec?.manifest.rig.sideFacingAngle === 22.5)
			return 'moveSheet.templateUnavailableSlightTurn';
		if (templateStartBlocked) return 'moveSheet.templateNeedsStanding';
		if (!standingMotionId) return;
		if (!app.key || app.keyRejected) return 'moveSheet.templateConnect';
		if (templateAccess?.access?.source === 'standalone') return 'moveSheet.templateAccessDenied';
		if (templateAccess?.access) return 'moveSheet.templateScope';
		return 'moveSheet.templateChecking';
	});
	const customFrames = $derived(
		targetDirs.some(
			(direction) =>
				frameReferences[direction]?.start ||
				(model !== 'skeleton-v3' && frameReferences[direction]?.end)
		)
	);
	$effect(() => {
		const dir = frozen.direction;
		if (experience.creation) {
			experience.creation.customStart =
				targetDirs.includes(dir) && frameReferences[dir]?.start
					? t('creation.customStart', { direction: directionLabel(dir) })
					: undefined;
		}
	});
	const advancedNote = $derived(
		customFrames
			? t('creation.values', {
					first: choiceLabel('move', model),
					second: t('moveSheet.customFrames')
				})
			: choiceLabel('move', model)
	);
	// Redrawing some views of a saved move keeps that move's route: when its kept views were not drawn by a PixelLab
	// template, the redrawn views take the described route too, so one move never mixes two motions.
	const keepsDescribedRoute = $derived(
		replacing && m && retainedTemplateRoutes(m, id, targetDirs).includes(null)
	);
	const motionFor = (option: MoveAnimationModel, animation = animationFor(option)) => {
		const managed = managedFor(option);
		const access = accessFor(managed)?.access;
		const spec = {
			id,
			motionSource:
				managed && app.key && !app.keyRejected ? access?.source : ('standalone' as const),
			action: describing ? undefined : action,
			text: text.trim(),
			frames: baseFrames,
			replace: replacing,
			animation,
			startFrom
		};
		if (registrationPlan && templatePicked && moveTemplate({ ...spec, motionSource: 'managed' }))
			return { ...spec, motionSource: 'managed' as const };
		// Only when the template would take over the redrawn views; any other route already matches the kept ones.
		return moveTemplate(spec) && (keepsDescribedRoute || (access && !templateFits(access)))
			? { ...spec, action: undefined }
			: spec;
	};
	const motion = $derived(motionFor(model, animationOptions));
	const selectedRegistration = $derived(
		motion.motionSource === 'managed' && moveTemplate(motion) ? registrationPlan : undefined
	);
	// Resolve the same route as the request, without an explicit count.
	const defaultFrames = $derived(m ? moveFrames(m, motionFor(model, { model })) : baseFrames);
	const shownFrames = $derived(userFrameCount ?? defaultFrames);
	// The picker shows a template only while that template is the route, so editing the prompt or passing its frame
	// count leaves the field empty and picking the same template again works.
	const pickerValue = $derived(
		templatesAvailable &&
			action &&
			moveTemplate(motion) &&
			pickerTemplates.some(([key]) => key === action)
			? action
			: ''
	);
	const regeneration = $derived(draftRegeneration?.id === id ? draftRegeneration : undefined);
	// A suggestion's own motion is only claimed once the route is known: a template waits for the managed character
	// probe, which decides whether one can run, and a Skeleton V3 retry replays the reviewed move instead of this form.
	const suggestionRoute = $derived.by(() => {
		if (!action || skeletonRetry) return undefined;
		if (describing) return 'described';
		if (managedId && app.key && !app.keyRejected && !motionAccess?.access) return undefined;
		return builtInMotion(motion) ? 'built-in' : 'described';
	});
	const exampleAction = $derived(
		!replacing &&
			!customFrames &&
			suggestionRoute === 'built-in' &&
			isAuthoredAction(motion.action) &&
			!moveTemplate(motion)
			? motion.action
			: undefined
	);
	// The pill says which route it has in a tooltip and to screen readers; its fill and dashes carry it in the form.
	const suggestionHint = $derived(
		suggestionRoute
			? t(
					suggestionRoute === 'built-in'
						? 'moveSheet.suggestionBuiltIn'
						: 'moveSheet.suggestionDescribed'
				)
			: undefined
	);
	// A start frame that cannot be used: Start from names it.
	const startIssue = $derived.by(() => {
		const manifest = m;
		if (!manifest || !explicitFrame || startFrom) return '';
		const gaps = sourceSelection
			? moveSourceMissingViews(manifest, sourceSelection, targetDirs)
			: [];
		return gaps.length
			? t('moveSheet.startFrom.missingViews', { directions: displayDirectionList(gaps) })
			: t('moveSheet.startFrom.unavailable');
	});
	function motionIssueFor(option: MoveAnimationModel, motion: ReturnType<typeof motionFor>) {
		const manifest = m;
		if (copyOf && !copySource) return t('moveSheet.changedDuringEdit');
		if (copyNameIssue) return t(copyNameIssue);
		if (action && replaceSelected !== have.has(action)) return t('moveSheet.changedDuringEdit');
		if (Object.hasOwn(store.moveReviews, id) && !regeneration)
			return t('moveSheet.checkpoint.ready', { move: nice(id) });
		if (
			describing &&
			!templatePicked &&
			!replacing &&
			id &&
			suggestions.some((entry) => entry.action === id)
		)
			return t('moveSheet.duplicateOption', { move: nice(id) });
		if (!manifest || !id) return '';
		const templateIssue = partialMoveTemplateIssue(manifest, motion, targetDirs);
		if (templateIssue) return displayError(templateIssue);
		if (
			(!replacing && have.has(id)) ||
			(!have.has(id) &&
				([...stateIds].some((stateId) => sameClipName(stateId, id)) ||
					stateAttempts(rec).some((attempt) => sameClipName(attempt.id, id))))
		)
			return t('moveSheet.duplicateOption', { move: nice(id) });
		if (startIssue) return startIssue;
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
						...(replacing ? { dirs: [...targetDirs] } : {})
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
	const est = $derived(estimateFor(model, motion) ?? null);
	const startChecks = $derived(m ? dirsToCheckStart(m, { ...motion, dirs: targetDirs }) : []);
	function modelPrice(option: MoveAnimationModel): OptionPrice | undefined {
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
		if (!m || !id || !targetDirs.length || !est || !worn.length) return;
		try {
			return {
				estimate: itemFitEstimate(
					m,
					{ id, frames: est.frames },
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
	const addAccess = $derived.by(() => {
		if (!m || !id || !targetDirs.length || motionIssue) return { tier: 0, error: '' };
		const record = activeStoredProject();
		try {
			return {
				tier: moveMinimumTier(
					record?.manifest ?? m,
					{
						...motion,
						items: [],
						poseStyle: 'visible-side-v1',
						seed: 0,
						...(replacing ? { dirs: [...targetDirs] } : {})
					},
					record
				),
				error: ''
			};
		} catch (error) {
			return { tier: 0, error: displayError(error) };
		}
	});
	const tierBlocked = (required: number) =>
		tierDecision(app.balance, { required }).kind === 'required';
	// A new move waits its turn behind the one running now.
	const busy = $derived(!!moving.spec && !moving.done);
	// Another character's failed move holds every new move until its attempt is resolved.
	const holder = $derived(
		moving.spec && moving.projectId !== projectId && (moving.error || moving.repairReview)
			? (store.projects.find((p) => p.id === moving.projectId)?.name ??
					t('moveSheet.thatCharacter'))
			: ''
	);
	const nice = (s: string) =>
		displayMove(s, [...(m?.rig.animations ?? []), ...options, ...stateIds]);
	const jobName = (spec: MoveSpec) => displayMoveJob(nice(spec.id), spec, m?.items, directionLabel);
	const decimal = (n: number) =>
		formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	// Make room from the room warning: free; the form keeps every choice and its warnings are checked again.
	let enlarging = $state(false);
	let enlargeError = $state<unknown>();
	async function room() {
		enlarging = true;
		enlargeError = undefined;
		try {
			const starts = m && moveStartImages(m, motion, targetDirs);
			await makeRoomFor(projectId, Object.values(starts ?? {}));
		} catch (error) {
			enlargeError = error;
		} finally {
			enlarging = false;
		}
	}

	// Kept for this session: Back, Connect and every other way out leave the input as it is.
	let keptDraft: typeof formDrafts.move;
	const keep = keepOnceChanged(!!draft);
	$effect(() => {
		keptDraft = {
			projectId,
			redraw: redrawTarget,
			copyOf,
			copyName: copyOf ? copyName : undefined,
			advancedOpen,
			savedCustomFrames,
			frameChoice,
			// A regeneration lasts only while its reviewed draft does.
			...(draftRegeneration ? { regeneration: draftRegeneration } : {}),
			...(draftRegeneration && skeletonRetry ? { skeletonRetry } : {}),
			action,
			templatePicked,
			replace: replaceSelected,
			text,
			dirs: [...selectedDirs],
			source: chosen ? sourceSelection : undefined,
			frameReferences: $state.snapshot(frameReferences),
			loop: loopChoice,
			// Only a chosen model: the automatic one is worked out again from the input when the screen reopens.
			...(modelChoice ? { animation: { model: modelChoice } } : {})
		};
		if (keep(keptDraft)) formDrafts.move = keptDraft;
	});
	/** The move is under way: back to Moves, where it shows its progress. */
	function land(name: string, minutes: number, approved: typeof keptDraft) {
		if (experience.creation === opened && keptDraft === approved) closeCreation();
		if (formDrafts.move === approved) delete formDrafts.move;
		if (doc.id === projectId && experience.screen === 'studio') ui.tab = 'moves';
		toast(message('creation.itemStarted', { name, minutes: formatNumber(minutes) }), {
			action: () => void openFlow('move', projectId),
			actionLabel: message('creation.showProgress')
		});
	}
	/** The input no longer matches the character: New move opens again with it, to check the change. */
	function reopen(reason: Message) {
		if (
			formDrafts.move === keptDraft &&
			doc.id === projectId &&
			experience.screen === 'studio' &&
			!ui.sheet
		) {
			openNewMove(redrawTarget, opened?.returnTo === 'clip' ? 'clip' : null, copyOf);
		}
		toast(reason, { tone: 'warning', report: false });
	}

	let submitting = $state(false);
	function go() {
		if (
			submitting ||
			fitBusy ||
			!m ||
			!rec ||
			!ok ||
			!est ||
			addAccess.error ||
			checkingUploads ||
			uploadIssue
		)
			return;
		if (
			model === 'skeleton-v3' &&
			!customStartAcknowledged &&
			targetDirs.some((direction) => frameReferences[direction]?.start)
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
			...(replacing ? { dirs: [...targetDirs] } : { approvedDirs: [...targetDirs] }),
			...(preflight.length ? { acceptedWarnings: preflight.map((warning) => warning.id) } : {})
		};
		// Fitting Standing can change an automatic preset's frame count. A resumed request keeps the quoted count.
		if (spec.motionSource === 'standalone' && startChecks.length && spec.animation)
			spec.animation = { ...spec.animation, frameCount: moveFrames(m, spec) };
		const needsManagedQuote = !!managedId;
		const registration = selectedRegistration;
		// Connect opens over this screen; the price shows once the motion check can run.
		if ((needsManagedQuote || registration) && (!app.key || app.keyRejected)) return connect();
		const estimate = est;
		const totalGens = registration
			? +(estimate.gens + STANDING_REGISTRATION_GENS).toFixed(2)
			: Math.ceil(estimate.gens);
		const minimumTier = addAccess.tier;
		const approvedDirs = [...targetDirs];
		const quotedKey = app.key;
		const quotedCharacter = standingMotionId;
		const needsConnection = !quotedKey || app.keyRejected;
		const name = jobName(spec);
		const approvedDraft = keptDraft;
		// Kept even if unchanged since opening, so a start that fails can reopen it.
		formDrafts.move = approvedDraft;
		const inputStillApproved = () =>
			experience.creation === opened &&
			keptDraft === approvedDraft &&
			!checkingUploads &&
			!startLoading &&
			!endLoading &&
			!fitBusy;
		const validate = () => {
			if (inputStillApproved()) return true;
			if (experience.creation === opened) reopen(message('stateGeneration.changed'));
			return false;
		};
		const confirm = async () => {
			if (doc.id !== projectId || !validate()) return;
			if (needsManagedQuote && (app.key !== quotedKey || !spec.motionSource)) {
				toast(message('genCard.estimateFailed'), { tone: 'warning' });
				return;
			}
			const latest = await db.get<StoredProject>('projects', projectId);
			if (doc.id !== projectId || !validate()) return;
			if (copyOf && latest) {
				if (!latest.manifest.rig.animations.some(({ id }) => id === copyOf))
					return reopen(message('moveSheet.changedDuringEdit'));
				const issue = stateCaptureNameIssue(latest.manifest, spec.id, [
					...Object.keys(latest.moveReviews ?? {}),
					...stateAttempts(latest).map(({ id }) => id)
				]);
				if (issue) return reopen(message(issue));
			}
			if (
				!latest ||
				!moveStartMatches(latest, spec, approvedDirs) ||
				(spec.startFrom &&
					!moveSourceMatches(latest.manifest, spec.startFrom, approvedDirs, latest.bodyFitting))
			)
				return reopen(message('moveSheet.startFrom.changed'));
			if (needsConnection && !spec.reviewRegeneration) {
				const current = latest.manifest;
				if (
					stableStringify(moveEstimate(current, { ...spec, dirs: approvedDirs })) !==
						stableStringify(estimate) ||
					moveMinimumTier(current, spec) !== minimumTier
				)
					return reopen(message('stateGeneration.changed'));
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
					bodyMoveQueued(projectId, spec.id) ||
					stableStringify(nextEstimate) !== stableStringify(estimate) ||
					moveMinimumTier(latest.manifest, spec) !== minimumTier ||
					tierBlocked(minimumTier)
				) {
					toast(message('genCard.estimateFailed'), { tone: 'warning' });
					return;
				}
			}
			if (spec.motionSource === 'managed' && moveTemplate(spec)) {
				if (!quotedKey || app.key !== quotedKey) throw new Error(t('connectSheet.reconnect'));
				const [credential, registrationSeed] = await Promise.all([
					captureSubmitCredential(quotedKey),
					registration && standingRegistrationSeed(projectId, registration.requestInput)
				]);
				if (doc.id !== projectId || app.key !== quotedKey || app.keyRejected || !validate()) return;
				spec.templateCredential = credential;
				spec.templateCharacterId = quotedCharacter;
				if (registration && registrationSeed !== undefined) {
					const scope = `move:${spec.seed}:${crypto.randomUUID()}`;
					spec.activityScope = scope;
					spec.templateRegistration = {
						input: registration.input,
						moveGens: estimate.gens,
						scope,
						seed: registrationSeed
					};
				}
			}
			await queueMoves(projectId, [spec], undefined, {
				validate,
				accepted: () => land(name, estimate.minutes, approvedDraft)
			});
		};
		withKey(
			() => {
				if (submitting || experience.creation !== opened) return;
				if (!validate()) return;
				afterRiskAnswer(() => {
					if (submitting || !validate()) return;
					submitting = true;
					void duringCharacterEdit(confirm)
						.catch((error: unknown) => toast(errorMessage(error), { tone: 'warning', error }))
						.finally(() => (submitting = false));
				});
			},
			minimumTier,
			{
				...generationPurchase(name, totalGens),
				scope: [
					t('creation.fromSource', { source: startText }),
					framesText,
					loopText,
					...moveScope
				].join(' · '),
				includesReference: customFrames
			}
		);
	}
	function savedMotionPrompt(clip: RigAnimation) {
		return Object.values(clip.sources ?? {})
			.map((source) => source?.motion?.match(/^(?:v3|pixminimax):(.+)$/s)?.[1])
			.find((prompt) => prompt && prompt !== clip.id);
	}
	function chooseAction(next: string) {
		templatePicked = !!next;
		const replace = have.has(next);
		const clip = m?.rig.animations.find((entry) => entry.id === next);
		const savedPrompt = replace && clip ? savedMotionPrompt(clip) : undefined;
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
	// Redraw… on a saved move opens this screen on that move, unless its input was kept from before.
	const freshRedraw = !!redrawTarget && !draft;
	if (freshRedraw && untrack(() => have.has(redrawTarget))) chooseAction(redrawTarget);
	// The character's quality checks load after the screen opens; pick the failed views once they arrive.
	let redrawChecks = freshRedraw;
	$effect(() => {
		if (!redrawChecks || !rec) return;
		redrawChecks = false;
		if (replacing) selectedDirs = untrack(() => redrawDirs(action));
		keep.settle();
	});
	// Picking the applied template again lets the text stand as a custom move, keeping what was typed. The template the
	// screen opened on was never picked, so pressing it just picks it.
	function pickSuggestion(suggestion: PromptSuggestion) {
		const template = suggestion.action;
		if (!template || action !== template || !templatePicked) {
			chooseAction(template ?? '');
			// An unedited template keeps the text chooseAction gave it, which follows the move's loop choice.
			if (!template || suggestion.prompt !== moveTemplatePrompt(template)) text = suggestion.prompt;
			return;
		}
		const kept = text;
		chooseAction('');
		text = kept;
	}
	// The template's text as the user customized it in Settings.
	function templateText(template: string) {
		return (
			suggestions.find((entry) => entry.action === template)?.prompt ?? moveTemplatePrompt(template)
		);
	}
	// A template chosen in Advanced behaves like its missing pill: it names the move and sets the prompt, Loop and Frames.
	function chooseTemplate(key: string) {
		if (!key) {
			const kept = text;
			chooseAction('');
			text = kept;
			return;
		}
		chooseAction(key);
		// A frame count left from another move would push the template past its own frames and drop it.
		frameChoice = undefined;
	}
	function inputMotion(value: string) {
		// Typing detaches the opening suggestion. Only choosing a different template resets inputs.
		if (!templatePicked && !replacing && action) action = '';
		// Words that share nothing with the picked template describe another move, so they name it too.
		if (templatePicked && !replacing && action && value.trim() && !describesMove(value, action)) {
			action = '';
			templatePicked = false;
		}
		text = value;
	}
	function chooseModel(next: MoveAnimationModel) {
		modelChoice = next;
		if (typeof frameChoice === 'number' && keptFrames === undefined)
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
	const enhanceScope = `move-enhance:${projectId}:${crypto.randomUUID()}`;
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
		event.stopPropagation();
		if (startLoading || endLoading) return;
		referenceDirection = targetDirs[next];
		document.getElementById(`${formId}-frame-${referenceDirection}`)?.focus();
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

	// The panel: what each section holds now, the recap and what blocks Generate.
	// The input as opened, so the index row marks only what changed since.
	const initial = untrack(() => ({ action, text, loop: loopChoice, frames: frameChoice }));
	const loopText = $derived(t(looping ? 'creation.loops' : 'creation.playsOnce'));
	const framesText = $derived(
		keptFrames !== undefined
			? t('moveSheet.framesValue', { count: keptFrames })
			: t('moveSheet.framesValue', { count: shownFrames })
	);
	const startText = $derived.by(() => {
		if (startFrom?.replacement) return t('moveSheet.startFrom.savedSource');
		const frames = sourceClip?.frames.length ?? 0;
		return frames > 1
			? t('creation.sourceFrame', {
					source: nice(selectedSource),
					frame: formatNumber(frozen.frame + 1)
				})
			: nice(selectedSource);
	});
	const sections = $derived<CreationSection[]>([
		{
			id: 'motion',
			label: t('creation.motion'),
			value: id ? nice(id) : undefined,
			changed: copyName !== initialCopyName || action !== initial.action || text !== initial.text
		},
		{
			id: 'start',
			label: t('moveSheet.startFrom.label'),
			value: startText,
			changed: chosen
		},
		{
			id: 'timing',
			label: t('creation.timing'),
			value: t('creation.values', { first: loopText, second: framesText }),
			changed: loopChoice !== initial.loop || frameChoice !== initial.frames
		},
		{
			id: 'advanced',
			label: t('common.advanced'),
			value: advancedNote,
			changed: modelChoice !== undefined || customFrames,
			disclosure: { open: advancedOpen, ontoggle: (open) => (advancedOpen = open) }
		}
	]);
	let panel = $state<CreationPanel>();
	const byId = (suffix: string) => () => document.getElementById(`${formId}-${suffix}`);
	const description = () => document.getElementById('move-description');
	const checkedSource = () => checkedSourceFrame(formId);
	// What blocks the action, and the control pressing it moves focus to.
	const blocker = $derived.by((): { text: string; field: () => HTMLElement | null } | undefined => {
		if (!ok) return;
		if (copyNameIssue)
			return { text: t(copyNameIssue), field: () => document.getElementById('move-copy-name') };
		const reserved = reservedMove(id, replacing);
		if (reserved) return { text: displayError(reserved), field: description };
		if (startIssue) return { text: startIssue, field: checkedSource };
		if (!targetDirs.length)
			return {
				text: t('creation.blockers.directions'),
				field: () => document.querySelector<HTMLElement>(`#${CSS.escape(formId)}-directions button`)
			};
		if (motionIssue) return { text: displayError(motionIssue), field: description };
		if (!text.trim()) return { text: t('creation.blockers.describeMotion'), field: description };
		if (uploadIssue) return { text: displayMessage(uploadIssue), field: byId('frame-panel') };
		if (addAccess.error) return { text: addAccess.error, field: description };
		if (bodyMoveQueued(projectId, id))
			return { text: t('moveSheet.alreadyQueued', { move: nice(id) }), field: description };
	});
	const needsConnection = $derived(
		(!!managedId || !!selectedRegistration) && (!app.key || app.keyRejected)
	);
	const actionLabel = $derived(
		t(
			busy
				? replacing
					? 'moveSheet.submit.queueReplacement'
					: 'moveSheet.submit.queue'
				: replacing
					? 'moveSheet.submit.replaceViews'
					: preflight.length
						? 'moveSheet.checkpoint.generateAnyway'
						: 'moveSheet.checkpoint.generate',
			{ move: id ? nice(id) : t('moveSheet.submit.move') }
		)
	);
	const totalGens = $derived(
		est
			? selectedRegistration
				? +(est.gens + STANDING_REGISTRATION_GENS).toFixed(2)
				: Math.ceil(est.gens)
			: undefined
	);
	const laterFit = $derived(
		itemFit?.estimate?.gens
			? t('itemGeneration.wornEstimate', {
					count: itemFit.estimate.count,
					n: formatNumber(itemFit.estimate.count),
					gens: formatNumber(itemFit.estimate.gens)
				})
			: itemFit?.error
	);
	const moveScope = $derived([
		...(model === creationDefaults.moves.model && !customFrames ? [] : [advancedNote]),
		...(replacing && targetDirs.length ? [displayDirectionList(targetDirs)] : []),
		t('moveSheet.checkpoint.noItemsIncluded'),
		...(!needsConnection && laterFit ? [laterFit] : [])
	]);
	const startChecksId = $derived(
		!blocker && est && !needsConnection && startChecks.length > 0
			? `${formId}-start-checks`
			: undefined
	);
	const waiting = $derived(
		submitting ||
			fitBusy ||
			(!est && !needsConnection) ||
			checkingUploads ||
			startLoading ||
			endLoading ||
			(!!settingUp.spec && !settingUp.done && !settingUp.error) ||
			(!needsConnection && tierBlocked(addAccess.tier))
	);
	async function jumpTo(section: string, field: () => HTMLElement | null) {
		await panel?.jump(section, field());
		await tick();
	}
</script>

{#if isDemo()}
	<CreationPanel sections={[]} {section} gate={demoGate} />
{:else if !ok}
	<CreationPanel sections={[]} {section} gate={readingGate} />
{:else}
	<CreationPanel
		oninspect={() => void jumpTo('start', checkedSource)}
		importShortcut={() =>
			replacing
				? undefined
				: {
						label: t('moveImport.importMoves'),
						disabled: submitting || fitBusy,
						open: () => openImport('moves')
					}}
		bind:this={panel}
		{sections}
		{section}
		footer={receipt}
		{compact}
	/>
{/if}

{#snippet demoGate()}
	<p class="bu-notice" data-size="compact" data-tone="neutral">
		<CircleAlert size={14} />{t('moveSheet.demo')}
	</p>
{/snippet}

<!-- Still reading the character: nothing claims setup is needed before readiness is known. -->
{#snippet readingGate()}
	{#if recError}<p class="bu-notice" data-size="compact" data-tone="warning" role="alert">
			{recError}
		</p>{/if}
{/snippet}

{#snippet section(sectionId: string)}
	{#if sectionId === 'motion'}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="field"
			onkeydown={(event) => {
				if (!(event.target instanceof HTMLTextAreaElement) || !isSubmitShortcut(event)) return;
				event.preventDefault();
				if (blocker) blocker.field()?.focus();
				else if (!waiting) go();
			}}
		>
			{#if copyOf}
				<label class="field">
					<span class="label">{t('common.name')}</span>
					<input
						id="move-copy-name"
						class="bu-input input"
						bind:value={copyName}
						maxlength="64"
						aria-invalid={!!copyNameIssue}
					/>
				</label>
				<p class="faint small">{t('moveSheet.copyMotionHint', { move: nice(copyOf) })}</p>
			{/if}
			<label class="label bu-focus" tabindex="-1" data-reveal-focus for="move-description"
				>{replacing ? t('moveSheet.describeReplacement') : t('moveSheet.describeMotion')}</label
			>
			<PromptField
				id="move-description"
				class={exampleAction ? 'example-prompt' : ''}
				rows={exampleAction ? 1 : 2}
				value={text}
				onvalue={inputMotion}
				onreplace={(motion) => {
					// Enhancing the template the screen opened on keeps it, like picking it would.
					if (action) templatePicked = true;
					text = motion;
				}}
				spec={enhanceSpec}
				activity={{ scope: enhanceScope, label: 'Enhance animation prompt' }}
				maxOutput={900}
				placeholder={t('moveSheet.describePlaceholder')}
				describedby="move-description-hint"
				keyshortcuts="Control+Enter Meta+Enter"
				maxlength={900}
			/>
			<!-- A redraw keeps its saved move, so it offers no templates. -->
			{#if !replacing}
				<PromptSuggestions
					label={t('moveSheet.templates')}
					value={text}
					active={action}
					described={suggestionRoute === 'described'}
					hint={suggestionHint}
					suggestions={shownSuggestions}
					onpick={pickSuggestion}
				/>
			{/if}
			{#if exampleAction}
				{#key exampleAction}
					<MotionExample action={exampleAction} name={nice(exampleAction)} />
				{/key}
			{/if}
			<p class="faint small" class:bu-sr={!!exampleAction} id="move-description-hint">
				{suggestionRoute === 'described'
					? t('moveSheet.suggestionDescribed')
					: t('moveSheet.motionOnly')}
			</p>
			{#if have.size}<p class="faint small">
					{t('creation.hasMoves', { moves: formatList([...have].map(nice)) })}
				</p>{/if}
		</div>
		{#if replacing}
			<div class="field">
				<span class="label">{t('moveSheet.redrawDirections')}</span>
				<div class="redraw-directions" id="{formId}-directions">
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
					<p class="bu-notice" data-size="compact" data-tone="warning" id="move-redraw-warning">
						{t('moveSheet.redrawHidesEquipment')}
						{#if affectedMirrors}{t('moveSheet.redrawMirrors', {
								directions: affectedMirrors
							})}{/if}
						{t('moveSheet.redrawOtherMoves')}
					</p>
				</div>
			</div>
		{/if}
	{:else if sectionId === 'start'}
		{#if startChecksId}
			<span class="muted small" id={startChecksId} role="status">
				{t('moveSheet.startingJointChecks', { gens: formatNumber(startChecks.length * EST) })}
			</span>
		{/if}
		<SourceFrames
			id={formId}
			label={t('stateCapture.source')}
			tiles={[
				...(originalViews
					? [
							{
								key: ORIGINAL,
								label: t('moveSheet.startFrom.savedSource'),
								art:
									originalViews.get(frozen.direction) ?? originalViews.values().next().value ?? null
							}
						]
					: []),
				...startClips.map(({ key }) => ({
					key,
					label: nice(key),
					art:
						store.project &&
						(key === DEFAULT_MOVE
							? restArt(frozen.direction)
							: bodyClipThumbnail(store.project, key, frozen.direction))
				}))
			]}
			selected={startFrom?.replacement ? ORIGINAL : selectedSource}
			frames={startFrom?.replacement ? 0 : (sourceClip?.frames.length ?? 0)}
			frame={frozen.frame}
			frameImage={(index) => {
				const cell = sourceClip?.frames[index]?.cell;
				return cell === undefined ? null : sourceThumbnail(selectedSource, cell, frozen.direction);
			}}
			disabled={fitBusy}
			onsource={selectSource}
			onframe={selectFrame}
		/>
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
					<button
						class="bu-action"
						data-variant="primary"
						data-trail="move.measureFit"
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
	{:else if sectionId === 'timing'}
		{#if frameFallback}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{t('creationSettings.fallback', {
					setting: t('moveSheet.frames'),
					value: t('creationSettings.autoFrames', { count: defaultFrames })
				})}
			</p>
		{/if}
		<label class="bu-check loop-setting">
			<span class="loop-copy">
				<span>{t('moveSheet.loop')}</span>
				<span id="{formId}-loop-hint" class="faint small">{t('moveSheet.loopHint')}</span>
			</span>
			<input
				id="{formId}-loop"
				class="bu-switch"
				type="checkbox"
				role="switch"
				checked={looping}
				aria-label={t('moveSheet.loop')}
				aria-describedby="{formId}-loop-hint"
				onchange={(event) => {
					const enabled = event.currentTarget.checked;
					event.currentTarget.checked = looping;
					void changeLoop(enabled);
				}}
			/>
		</label>
		<div class="advanced-field">
			<div class="advanced-label">
				{#if keptFrames === undefined && frameCounts.length}
					<label for="{formId}-frames-count">{t('moveSheet.frames')}</label>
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
			{:else if frameCounts.length}
				<div class="frame-controls">
					<input
						id="{formId}-frames-count"
						type="range"
						aria-valuetext={t('moveSheet.framesValue', { count: shownFrames })}
						min={0}
						max={frameCounts.length - 1}
						value={frameCounts.indexOf(shownFrames)}
						oninput={(e) => (frameChoice = frameCounts[e.currentTarget.valueAsNumber])}
					/>
					<span class="frame-value">{t('moveSheet.framesValue', { count: shownFrames })}</span>
				</div>
			{/if}
		</div>
	{:else}
		{@render advancedFields()}
	{/if}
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

{#snippet advancedFields()}
	<div class="advanced-field">
		<div class="advanced-label">
			<label for="{formId}-model">{t('modelPicker.title')}</label>
			<Help iconOnly title={t('modelPicker.title')} text={t('moveSheet.motionModelHelp')} />
		</div>
		<ModelPicker
			picker="move"
			id="{formId}-model"
			placement="top-start"
			value={model}
			prices={modelPrices}
			unavailable={Object.fromEntries(
				moveModels
					.filter((option) => option !== model && !fitsKept(option))
					.map((option) => [
						option,
						t('modelPicker.keptFrames', { count: formatNumber(keptFrames ?? 0) })
					])
			)}
			onopen={() => (pricingModels = true)}
			onpick={chooseModel}
		/>
	</div>
	{#if model === 'skeleton-v3' && !replacing}
		<div class="advanced-field">
			<div class="advanced-label">
				<label for="{formId}-template">{t('moveSheet.moreTemplates')}</label>
				<Help
					iconOnly
					title={t('moveSheet.moreTemplates')}
					text={t('moveSheet.moreTemplatesHelp')}
				/>
			</div>
			<select
				id="{formId}-template"
				class="bu-select input"
				value={pickerValue}
				disabled={!templatesAvailable}
				aria-describedby={templateNote || templateError ? `${formId}-template-note` : undefined}
				onchange={(event) => chooseTemplate(event.currentTarget.value)}
			>
				<option value="">{t('moveSheet.chooseTemplate')}</option>
				{#each pickerTemplates as [key, entry] (key)}
					<option value={key}
						>{nice(key)} · {t('moveSheet.framesValue', { count: entry.frames })}</option
					>
				{/each}
			</select>
			{#if templateError}
				<p
					class="bu-notice"
					data-size="compact"
					data-tone="warning"
					id="{formId}-template-note"
					role="status"
				>
					<CircleAlert size={14} />{templateError}
				</p>
				{#if !motionAccess?.error}
					<button class="bu-action" type="button" data-variant="quiet" onclick={() => motionProbe++}
						>{t('common.tryAgain')}</button
					>
				{/if}
			{:else if templateNote}
				<p class="muted small" id="{formId}-template-note" role="status">
					{t(templateNote)}
				</p>
				{#if templateNote === 'moveSheet.templateConnect'}
					<button
						class="bu-action template-recovery"
						type="button"
						data-variant="outline"
						aria-describedby="{formId}-template-note"
						onclick={connect}
					>
						{t('toolbar.connectPixelLab2')}
						<ChevronRight size={16} aria-hidden="true" />
					</button>
				{/if}
			{/if}
		</div>
	{/if}
	{#if frameDirection && m}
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
				<span id="{formId}-reference-title">{t('moveSheet.referenceDirection')}</span>
				<Help
					iconOnly
					title={t('moveSheet.referenceDirection')}
					text={t('moveSheet.referenceHelp')}
				/>
			</div>
			{#if targetDirs.length === 1 || !showFullFrameDirections}
				<span class="faint" id="{formId}-reference-direction">{directionLabel(direction)}</span>
			{/if}
		</div>
		{#if targetDirs.length > 1}
			<div
				class="frame-tabs"
				class:many-directions={targetDirs.length > 5}
				role="tablist"
				aria-labelledby="{formId}-reference-title"
			>
				{#snippet directionArrow(option: DirectionName)}
					<ArrowUp size={14} style="transform:rotate({ANGLES[option]}deg)" />
				{/snippet}
				{#each targetDirs as option (option)}
					{@const name = directionLabel(option)}
					{@const edited = !!(frameReferences[option]?.start || frameReferences[option]?.end)}
					<button
						type="button"
						id="{formId}-frame-{option}"
						class="bu-action"
						data-variant="tab"
						role="tab"
						aria-selected={direction === option}
						aria-controls="{formId}-frame-panel"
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
			id="{formId}-frame-panel"
			class="frame-panel"
			role={targetDirs.length > 1 ? 'tabpanel' : 'group'}
			tabindex="-1"
			aria-labelledby={targetDirs.length > 1
				? `${formId}-frame-${direction}`
				: `${formId}-reference-title ${formId}-reference-direction`}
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
	{#if est}<details class="disclosure">
			<summary><ChevronRight size={14} />{t('common.details')}</summary>
			<div>
				<p class="faint small">
					{[
						moveTemplate(motion)
							? t('moveSheet.pipeline.template', {
									template: moveTemplate(motion)!.template
								})
							: builtInMotion(motion)
								? t('moveSheet.pipeline.authored')
								: t('moveSheet.pipeline.described'),
						affectedMirrors
							? t('moveSheet.pipeline.gridMirrored', {
									frames: est.frames,
									dirs: targetDirs.length,
									mirrored: affectedMirrors
								})
							: t('moveSheet.pipeline.grid', { frames: est.frames, dirs: targetDirs.length }),
						t('moves.estimate', { gens: decimal(est.body) })
					].join(' · ')}
				</p>
			</div>
		</details>{/if}
	<ApiPeek
		targets={est
			? [
					{
						scope: 'move-add',
						label: t('moveSheet.addLabel'),
						plan: movePlan(
							rec,
							{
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
	/>
{/snippet}

{#snippet receipt()}
	<PaidAction
		recap={[
			{
				text: t('creation.fromSource', { source: startText }),
				onclick: () => void jumpTo('start', checkedSource)
			},
			{ text: framesText, onclick: () => void jumpTo('timing', byId('frames-count')) },
			{ text: loopText, onclick: () => void jumpTo('timing', byId('loop')) }
		]}
		{note}
		{alerts}
		blocker={blocker?.text}
		alertId={!blocker && preflight.length
			? preflight.map(({ id }) => `${formId}-${id}`).join(' ')
			: undefined}
		label={actionLabel}
		scope={moveScope}
		estimateDetailId={startChecksId}
		estimate={needsConnection
			? t('toolbar.connectPixelLab2')
			: totalGens === undefined
				? undefined
				: t('moves.estimate', { gens: formatNumber(totalGens) })}
		busy={waiting}
		{compact}
		onpress={go}
		onblocked={() => {
			const field = blocker?.field();
			const sectionId = field
				?.closest<HTMLElement>('.creation-section')
				?.id.replace('creation-', '');
			if (sectionId) void panel?.jump(sectionId, field);
			else if (blocker && !field) void panel?.jump('advanced');
		}}
	/>
{/snippet}

{#snippet note()}
	{#if needsConnection}<span>{t('stateGeneration.costFirst')}</span>
	{:else if totalGens === undefined}<span>{t('stateGeneration.quoting')}</span>
	{:else if selectedRegistration}<span
			>{t('moveSheet.registrationCost', {
				gens: formatNumber(STANDING_REGISTRATION_GENS)
			})}</span
		>{/if}
	{#if busy}<span>{t('moveSheet.waitsForCurrent')}</span>{/if}
{/snippet}

{#snippet alerts()}
	<!-- What the move risks, its free way out and the paid "anyway" stay together, whichever section is in view. -->
	{#if !blocker}{#each preflight as warning (warning.id)}<p
				class="bu-notice"
				data-size="compact"
				data-tone="warning"
			>
				<CircleAlert size={14} /><span id="{formId}-{warning.id}" class="preflight-text"
					>{displayError(warning)}</span
				>{#if warning.id === 'frame-room-move' && !uploadedStarts.length}<button
						class="bu-action btn sm"
						data-variant="outline"
						disabled={enlarging || !!frameEditsBlocked(projectId)}
						data-trail="move.makeRoom"
						onclick={() => void room()}>{t('moveSheet.makeRoom')} · {t('common.free')}</button
					>{/if}
			</p>{/each}
		{#if enlargeError}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
				{displayError(enlargeError)}<ReportButton error={enlargeError} />
			</p>{/if}{/if}
	{#if holder && moving.spec}<p class="bu-notice" data-size="compact" data-tone="neutral">
			<CircleAlert size={14} /><span
				>{moving.repairReview
					? t('moveSheet.review.heldBy', { character: holder })
					: t('moveSheet.heldBy', { move: nice(moving.spec.id), character: holder })}</span
			><button
				class="bu-action btn sm"
				data-variant="outline"
				data-trail="move.openCharacter"
				onclick={() => void openFlow('move', moving.projectId)}
				>{t('moveSheet.open', { character: holder })}</button
			>
		</p>{/if}
	{#if motionAccess?.error}
		<p class="bu-notice" data-size="compact" data-tone="warning">
			<CircleAlert size={14} />{motionAccess.error}<ReportButton
				error={motionAccess.cause}
				tone="warning"
			/><button class="bu-action" type="button" data-variant="quiet" onclick={() => motionProbe++}
				>{t('common.tryAgain')}</button
			>
		</p>
	{/if}
	<TierNotice
		id="move-action-tier"
		minimumTier={addAccess.tier}
		recommendedTier={GENERATION_RECOMMENDATION.tier}
		feature={t('moveSheet.addFeature')}
		recommendation={GENERATION_RECOMMENDATION.reason}
	/>
{/snippet}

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
	/* Its short text leaves room for the button beside it, so the notice covers less of the form on short screens. */
	.bu-notice[data-size='compact'] > .preflight-text {
		flex-basis: 7rem;
		align-self: center;
	}
	.field :global(textarea.example-prompt) {
		min-block-size: 0;
		field-sizing: content;
		max-block-size: 10rem;
	}
	.field p {
		margin: 0;
	}
	.template-recovery {
		min-block-size: 44px;
		justify-self: start;
		text-align: start;
		gap: 8px;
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
	.loop-setting {
		justify-content: space-between;
	}
	.loop-copy {
		display: grid;
		gap: 2px;
		min-width: 0;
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
	/* The panel, not the window, sets the room: narrow desktop panels need two rows too. */
	@container (max-width: 380px) {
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
