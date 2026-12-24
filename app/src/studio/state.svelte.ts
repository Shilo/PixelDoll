// Studio state: UI (size class, theme, tabs, sheets, playback), the open project + outfit with undo/redo and autosave,
// item generations (drafts) and the create-character run. Pixel data lives in $state.raw (deep proxies over the manifest
// made recolor/compose take seconds, B5); manifest edits bump doc.rev.
import { DEFAULT_MOUNT, storedMount, type MountLink } from '../lib/rig/mount-link.ts';
import { playChoices, withoutClip, type PlayChoices } from '../lib/store/playChoices.ts';
import { formDrafts } from './formDrafts.ts';
import { displayTabError, ownerGuidance, queueTabBlock } from './tabGuidance.svelte.ts';
import { playAudioCue } from './audio.svelte.ts';
import {
	errorMessage,
	errorText,
	errorTranslation,
	message,
	LocalizedError,
	type Message
} from '../lib/message.ts';
import { SvelteSet } from 'svelte/reactivity';
import { displayMessage } from '../lib/i18n.ts';
import { automationEnabled, desktopStudioWorkPending, isDesktop } from '../lib/renderer.ts';
import { formatNumber, getLocale, type WhisperKey, type WhisperVars } from 'whisper-i18n/svelte';
import { PaidStepError, RequestStoppedError, type PaidStep } from '../lib/pixellab/paid-results.ts';
import {
	applyDress,
	applyItemRules,
	dressOf,
	ruleEdits,
	replayRuleEdits,
	itemRules,
	archiveFixtureDress,
	mergeSlotEdits,
	mergeOutfitEdits,
	mergeMaterialEdits,
	openSource,
	openFixture,
	fixtureManifest,
	reconcileItemSlots,
	saveDress,
	mergePresetEdits,
	saveSplit,
	type DressState,
	type Outfit
} from '../lib/dress/project.ts';
import { splitBase } from '../lib/dress/regions.ts';
import { retainSlotDirections } from '../lib/items/slots.ts';
import { canRelocateItem, relocateItem, relocateWornItem } from '../lib/items/relocate.ts';
import { keepThumbnails } from './experience/thumbnails.svelte.ts';
import { gearFeedback } from './experience/gearFeedback.ts';
import { clearDestination } from './startupDestination.ts';
import {
	cancelCreatorDraftPublication,
	clearCreatorDraft,
	deleteCreatorDraft,
	readCreateSetup,
	saveCreateSetup,
	type SavedCreateSetup
} from './creatorDraft.ts';
import {
	closeCreation,
	creatingCharacter,
	experience,
	openCreation,
	setMode,
	setPanelOpen
} from './experience/state.svelte.ts';
import {
	deriveMaterials,
	randomOutfit,
	randomVariants,
	recolor,
	storeVariants
} from '../lib/dress/dress.ts';
import {
	bakedFrame,
	composeCell,
	cellImg,
	drawList,
	equipped,
	handHides,
	handSide,
	hiddenSlots,
	hidesOf,
	oppositeHands,
	settleHands,
	twoHanded,
	type Draw
} from '../lib/compose/compose.ts';
import {
	deleteItem,
	deleteItems,
	listProjects,
	loadProject,
	pngBlobs,
	ProjectNotFoundError,
	readStoredImage,
	repointItem,
	saveItem,
	withItem,
	type BeforeWrite,
	type DressedRecord,
	type StoredProject
} from '../lib/store/project.ts';
import * as db from '../lib/store/db.ts';
import { localDeveloperToolsEnabled } from './developerMode.svelte.ts';
import type { ExactFittingReceipt } from '../lib/frames/body-fit-record.ts';
import type { BodySaveChange } from '../lib/frames/body-save.ts';
import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
import {
	deletedEntry,
	lineageOf,
	listEntries,
	pruneKeys,
	readDeleted,
	readEntry,
	draftCallIds,
	quotaError,
	type RecentlyDeleted
} from '../lib/store/recently-deleted.ts';
import { incompatibleKind } from '../lib/store/incompatible.ts';
import { lookArtworkRefs } from '../lib/store/backup-looks.ts';
import { artworkRefs } from '../lib/store/workspace.ts';
import { sameClipName } from './clipName.ts';
import { stowVersion } from './stowOffer.ts';
import {
	CURRENT_OUTFIT_ID,
	savedCharacterExportId,
	editIdentity,
	itemContent,
	editMoveIdentity,
	editOutfitIdentity,
	moveExportId,
	newItemExportId,
	projectItemExportIds,
	withDefaultItemExportIds
} from '../lib/store/identity.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	ItemStow,
	Manifest,
	Preset,
	Project,
	Slot,
	ZOverride
} from '../lib/store/manifest.ts';
import { CURRENT_FORMAT } from '../lib/store/manifest.ts';
import type { ItemPaletteRepairPlan, Draft, ItemResult, RepairReview } from '../lib/items/run.ts';
import { insertSlotInLadder, slotLadder } from '../lib/items/slots.ts';
import {
	handItem,
	handItemSlotVersion,
	lookSlotChanged,
	standingArt,
	type HandItemInput
} from '../lib/handmade/item.ts';
import { carryTryOnLooks } from '../lib/items/look-version.ts';
import { leftLooksBehind, retainShopDirectionSource } from '../lib/store/shop-batches.ts';
import { app, getKeyRevision, refreshBalance } from '../lib/app.svelte.ts';
import { localizedPlanRestriction, requestTier, tierDecision } from '../lib/pixellab/plans.ts';
import type { NewItemInput } from './itemRoute.ts';
import type { ItemJointQuote } from './itemJointFit.ts';
import { localizedAutomaticRepairError, putItem } from '../lib/items/items.ts';
import { cleansExtraParts, extraPartsMoves } from '../lib/items/extra-parts.ts';
import type { Key } from '../lib/image/chroma.ts';
import type {
	BodyPaletteRepairPlan,
	CreateSpec,
	KeepBodyPlan,
	MeasurementRecoveryPlan,
	MoveSpec,
	Progress
} from './create.ts';
import {
	characterFacts,
	cropAll,
	displayMoveJob,
	type MoveRef,
	itemReferenceFrame,
	missingMoves,
	shownItemFacings,
	wearClip,
	pixelSize,
	uniqueBy
} from './model.ts';
import { displayDirectionInSentence } from './displayDirection.ts';
import { displayMove } from './displayMove.ts';
import { seeded } from './itemGeneration.ts';
import { setupRedoMoves } from '../lib/rig/setup.ts';
import { formatList } from './displayDirectionProblem.ts';
import {
	addCustom,
	applySettings,
	BASE_KEY,
	busyReason,
	categories,
	changesAttachment,
	deleteCustom,
	type DraftRef,
	moveCategory,
	type NewSlot,
	setHidden,
	type SlotSettings,
	shownCategories,
	slotDef,
	slotLabel,
	slotLabelMessage,
	slotUse,
	slotUseMessages,
	type SlotUse
} from './slots.ts';
import { live, queue, queueOwnershipYield, type JobRec } from '../lib/pixellab/queue.ts';
import { itemJobs } from './itemJobs.ts';
import { mirroredMove, type ElsewhereMove } from './elsewhereMove.ts';
import { appearanceAttemptScope } from '../lib/pixellab/activity.ts';
import { appearanceReviewHold } from './appearanceSource.ts';
import type { AppearanceAttempt } from './appearanceEdit.ts';
import { attemptBatchScope, stateAttempts } from './stateRecovery.ts';
import { notSentByChoice } from './problemSummary.ts';
import { requestWaitingForRiskAnswer } from './storageRisk.svelte.ts';
import {
	activityStateMessage,
	isGenerationCancellation,
	GENERATION_PHASES,
	GENERATION_STOPPED,
	NO_USABLE_FRAMES
} from './generationStatus.ts';
import { copyPreferences, workspaceCopy, workspaceKeys as K } from '../lib/store/workspace-mode.ts';
import { deleteLocalWork } from '../lib/store/local-work.ts';
import {
	dropStowRun,
	endStowRun,
	STOW_RUNS_KEY,
	stowRunsIn,
	type StowRun
} from '../lib/store/stow-runs.ts';
import { deleteSyncData, studioHooks } from '../lib/sync/connection.ts';
import {
	holdCharacterView,
	UNSAVED_DRESS_PREFIX,
	unsavedDressKey
} from '../lib/sync/character-view.ts';
import type { SetupSpec } from './setup.ts';
import {
	forgetFits,
	listShared,
	type BundledSource,
	type SharedItem
} from '../lib/equipment/shared.ts';
import {
	acceptCopy,
	copyMoreFrames,
	freeFrames,
	freeItemName,
	installSharedSnapshot,
	itemKey,
	prepareSharedCopy,
	projectWithSharedCopies,
	sharedCopyBlobs,
	type SharedCopy
} from '../lib/equipment/copy.ts';
import { outfitOnlyItem, pruneOutfitItems } from '../lib/equipment/outfit-items.ts';
import { demoItemsShown, sharedItemsHidden } from './wardrobeVisibility.svelte.ts';
import { lazy, LoadError } from '../lib/lazy.ts';
import { knownErrorName, onceShown, type Problem } from '../lib/report/report.ts';
import { track } from '../lib/report/trail.ts';
import { captureProblem, readsStudio } from './problemCapture.svelte.ts';
import type { FramesFile, PreparedFrames } from '../lib/frames/save.ts';
import { restoreFrameEdit } from '../lib/frames/restore-frame-edit.ts';
import { mountSeatOffset, validMountSeatOffset } from '../lib/rig/riderSeat.ts';
import type { Img } from '../lib/image/png.ts';
import { stableStringify } from '../lib/image/hash.ts';
import type { MoveImportPlan } from '../lib/rig/moveImport.ts';
import {
	DEFAULT_MOVE,
	DIRECTIONS,
	type MountSeatOffset,
	type MountSeatOffsets,
	type Rig,
	type Sha256
} from '../lib/rig/rig.ts';
import {
	canvasLift,
	frameChangeText,
	frameFacts,
	makeRoom,
	reframeCharacter,
	standingRoom,
	type FrameChange
} from '../lib/rig/reframe.ts';
import { syncRiderPose } from './experience/riderPose.ts';
import { freshSeed, type CharacterDraft } from './characterConfig.ts';
import { moveLooks } from './appearanceDescription.ts';
import { clearDebugLog, recordDebug } from '../lib/debug/log.ts';
import { workEnded } from './workResults.svelte.ts';

// Replacing this module must not leave old paid-flow closures driving beside newly resumed state.
// A full dev reload destroys those closures; the disconnected queue refuses further submissions.
let hmrReloading = import.meta.hot?.data.flowReloading === true;
// The paid pipelines load on first use, outside the startup bundle (lib/lazy.ts).
let createModule: Promise<typeof import('./create.ts')> | undefined;
const createFlow = () =>
	(createModule ??= lazy(() => import('./create.ts')).catch((error: unknown) => {
		createModule = undefined;
		throw error;
	}));
const itemFlow = async () => (await lazy(() => import('./itemRoute.ts'))).itemRoute;
const itemRun = () =>
	lazy(() =>
		import('../lib/items/run.ts').then(
			({
				acceptItemReview,
				applyRepairReview,
				evaluateItem,
				finishedPart,
				isClean,
				matchItemColors,
				repairAlreadyApplied,
				rerollFailed,
				restoreStandingViews
			}) => ({
				acceptItemReview,
				applyRepairReview,
				evaluateItem,
				finishedPart,
				isClean,
				matchItemColors,
				repairAlreadyApplied,
				rerollFailed,
				restoreStandingViews
			})
		)
	);
const setupFlow = () => lazy(() => import('./setup.ts'));
/** After startup: fetch the pipelines so a later action still works offline or after a deploy replaced their files.
 * A failure is logged by lazy() and shown again when the action runs. */
export const prefetchFlows = () =>
	Promise.allSettled([createFlow(), itemFlow(), itemRun(), setupFlow()]);
import.meta.hot?.dispose((data) => {
	hmrReloading = true;
	data.flowReloading = true;
	queue.disconnect();
	window.location.reload();
});

// ---------- small persistence helpers (every storage access can throw: private mode, blocked site data) ----------
const lsGet = (k: string) => {
	try {
		if (workspaceCopy) return copyPreferences.get(k) ?? null;
		return localStorage.getItem(k);
	} catch {
		return null;
	}
};
const lsSet = (k: string, v: string | null) => {
	try {
		if (workspaceCopy) {
			if (v == null) copyPreferences.delete(k);
			else copyPreferences.set(k, v);
			return true;
		}
		if (v == null) localStorage.removeItem(k);
		else localStorage.setItem(k, v);
		return true;
	} catch {
		return false;
	}
};
export const DEMO = 'fixture:s2';
const DEMO_NAME = 'Adventurer';
/** Every bundled character: the Adventurer and the Griffin it rides (docs/architecture/mount-seating.md#character-mounts). */
const DEMOS = [
	{ id: DEMO, name: DEMO_NAME },
	{ id: DEFAULT_MOUNT, name: 'Griffin' }
];

/** Set on the first startup: later startups are return visits. */
const visited = 'pixeldoll.visited';
/** True only on the first startup on this device (or while storage is blocked). */
export function claimFirstVisit(): boolean {
	if (lsGet(visited) === '1') return false;
	lsSet(visited, '1');
	return true;
}
const pixelLabConnectOpened = 'pixeldoll.pixelLabConnectOpened';
let pixelLabConnectOpenedInTab = false;

export function claimPixelLabConnectOpen(): boolean {
	if (pixelLabConnectOpenedInTab) return false;
	pixelLabConnectOpenedInTab = true;
	if (lsGet(pixelLabConnectOpened) === '1') return false;
	lsSet(pixelLabConnectOpened, '1');
	return true;
}

// ---------- UI ----------
export type Size = 'expanded' | 'medium' | 'compact' | 'landscape';
export type SheetId =
	| null
	| 'inspect'
	| 'connect'
	| 'importItems'
	| 'finishLook'
	| 'export'
	| 'activity'
	| 'item'
	| 'gen'
	| 'move'
	| 'moveReview'
	| 'itemGeneration'
	| 'importMoves'
	| 'importStates'
	| 'stateReview'
	| 'appearance'
	| 'rename'
	| 'directions'
	| 'importZip'
	| 'importPixelLab'
	| 'delete'
	| 'details'
	| 'setup'
	| 'settings'
	| 'workspaceReport'
	| 'slots'
	| 'frames'
	| 'adjustFrame'
	| 'cost'
	| 'clip';
const sizeNow = (): Size => {
	const w = innerWidth,
		h = innerHeight;
	if (h < 500 && w > h) return 'landscape';
	if (w < 600 || (w < 1024 && h > w)) return 'compact'; // B10: portrait tablets stack stage over wardrobe (T1 P1-3)
	if (w < 1024) return 'medium';
	return 'expanded';
};

let panel = $state<SheetId>(null);
let imageEditorIntent = $state.raw<UnifiedEditorIntent>();
/** The creation attempt New character shows (its progress, recovery or result), else ''. Sheets opened over the screen
 *  (Connect, Activity, More) keep it; leaving the screen ends it (endCreatePresentation). */
export const createPresentation = $state({ id: '' });
/** The attempt New character shows ('' is its plain form). Undefined elsewhere. */
export const openCreator = () => (creatingCharacter() ? createPresentation.id : undefined);
export const ui = $state({
	size: sizeNow(),
	dpr: devicePixelRatio || 1,
	theme: (lsGet(K.theme) === 'light' ? 'light' : 'dark') as 'light' | 'dark',
	tab: 'wardrobe' as 'wardrobe' | 'colors' | 'outfits' | 'states' | 'moves', // phone
	tryOnCharacter: '',
	colorsFocus: null as { project: string; item: string } | null, // one Recolor shortcut to a section
	group: 'head', // a Wardrobe category: its slot key
	wardrobeOpenRevision: 0,
	wardrobeUnfilter: '', // a tile the Wardrobe shows next, clearing its search or Favorites filter if they hide it
	selected: '', // item id, or "gen:<draft id>"
	moveReview: '',
	itemGeneration: '', // the saved move or State whose missing equipment the item picker offers
	itemGenerationChosen: [] as string[],
	itemGenerationRefit: false,
	stateCaptureMove: '',
	stateCaptureCopy: false,
	copyMove: '',
	stateReview: '', // token of the State attempt the review sheet shows
	appearance: null as {
		target: import('./appearanceSource.ts').AppearanceTarget;
		choice: import('./appearanceSource.ts').AppearanceChoice;
		model: import('./stateGenerationPlan.ts').StateGenerationModel;
		prompt: string;
		reference?: import('../lib/image/reference.ts').PickedReference;
		back?: 'item' | 'setup';
	} | null,
	drawing: false, // the drawing surface is open (drawing.svelte.ts)
	artPicker: false, // Art from PixelLab is open straight from the stage (PixelLabArtSheet.svelte)
	get imageEditorIntent() {
		return imageEditorIntent;
	},
	set imageEditorIntent(intent: UnifiedEditorIntent | undefined) {
		imageEditorIntent = intent;
	},
	get sheet(): SheetId {
		return panel;
	},
	set sheet(next: SheetId) {
		if (
			afterTakeOver &&
			((handoffPanel && handoffPanel === panel && next !== panel) ||
				((panel === 'moveReview' || panel === 'itemGeneration') && next !== 'activity'))
		)
			cancelWaitingForTab();
		panel = next;
	},
	renameTarget: null as ({ projectId: string } & RenameOf) | null,
	slotTarget: null as string | null,
	sheetBusy: false,
	deleting: '', // the character the Delete sheet is for
	directionProject: '',
	frameProject: '', // the character the Adjust frame sheet is for
	costProject: '', // the character the Cost estimate sheet opens on
	details: '', // the character the View and edit window is for
	clip: '', // the move or State the View and edit window is for
	returnTo: null as 'details' | 'clip' | null, // the window a tool's Back returns to
	settingsOverlay: false, // Settings opened over the current sheet without replacing it
	releaseOverlay: false,
	newItem: { group: 'head', slot: '', prompt: '', name: '' } as {
		group: string;
		slot: string;
		prompt: string;
		name: string;
		/** An image the sheet attaches as its reference when it opens (Make copy for self: the item's first frame). */
		referenceFrom?: Img;
		referenceItemId?: string;
		redrawRoute?: Item['route'];
		/** The item the new one replaces once kept, named in the form. */
		supersedes?: { id: string; name: string };
		/** Wear the new item as it generates (started from Wardrobe's Equipped). */
		wear?: boolean;
		variation?: {
			batchId: string;
			candidateId: string;
			offer: NonNullable<
				Awaited<ReturnType<typeof import('./itemVariations.svelte.ts').itemVariationFinishQuote>>
			>;
		};
	},
	anim: '',
	dir: 'south' as DirectionName,
	all: false,
	playing: !matchMedia('(prefers-reduced-motion: reduce)').matches, // reduced motion: start paused, Play is one tap
	frame: 0,
	zoom: 0, // device px per sprite px; 0 = fit
	bg: 'checker' as 'checker' | 'solid',
	/** The notices on screen in the order they came, at most one of each kind (see toast). */
	toasts: [] as Toast[],
	waitingForTab: false // a spending action waits for the other tab that runs the jobs
});
export type ConnectionPurchase = {
	name: string;
	estimate: Message;
	scope?: string;
	includesReference?: boolean;
	/** What the purchase makes, such as its model and count, when the name alone does not say. */
	detail?: string;
	/** A risk to read before paying, such as buying again what may already be charged. */
	warning?: Message;
};
export function generationPurchase(name: string, gens: number): ConnectionPurchase {
	return {
		name,
		estimate: message('generationDetails.gens', { value: formatNumber(gens) })
	};
}
let afterConnect = $state.raw<{
	run: () => void;
	minimumTier: number;
	purchase?: ConnectionPurchase;
} | null>(null);
let afterTakeOver: (() => void) | null = null;
let handoffPanel: SheetId = null;
// A New state waiting for the jobs: leaving its creation screen cancels the wait, as closing a sheet does.
let handoffCreation = false;
let waitingNotice: ReturnType<typeof setTimeout> | undefined;
/** How long a click waits for an idle tab to hand over the jobs before Activity explains the wait: a handoff takes well
 *  under a second, so most clicks simply continue. */
const HANDOFF_GRACE_MS = 1500;
let identityChannel: BroadcastChannel | undefined;

/** A deletion, restore or Cloud Sync write changed the library: re-read the lists. When it touched the open character's
 *  record, re-read it quietly so a stale outfit or outfit list is never saved over it; if it is gone, switch away instead
 *  of reporting that it could not be opened. */
function libraryChangedHere(projectIds: readonly string[]) {
	// An open may have read the previous record before Cloud Sync committed the new one.
	if (projectIds.includes(opening)) openingIdentityRevision++;
	void refreshProjects();
	void refreshRecentlyDeleted();
	const projectId = doc.id;
	if (projectIds.includes(projectId) && viewing(projectId))
		void db.get<StoredProject>('projects', projectId).then(
			async (record) => {
				if (!viewing(projectId)) return;
				if (record?.manifest) await openProject(projectId, { quiet: true });
				else if (doc.id === projectId) {
					await refreshProjects();
					await openProject(store.projects.find((p) => !p.demo && !p.dev)?.id ?? DEMO);
				}
			},
			(error: unknown) => {
				// An unreadable record is not a deleted one: stay on this character and say so.
				console.error('library change', error);
				toast(message('state.characterRereadFailed'), { tone: 'danger', error });
			}
		);
}

/** Layout follows the window from the first frame, before saved work opens. */
export function watchSize() {
	const on = () => {
		ui.size = sizeNow();
		ui.dpr = devicePixelRatio || 1;
	};
	addEventListener('resize', on);
	return () => removeEventListener('resize', on);
}
export function initUi() {
	const channel =
		!workspaceCopy && typeof BroadcastChannel !== 'undefined'
			? new BroadcastChannel('pixeldoll:identity')
			: undefined;
	identityChannel = channel;
	if (channel)
		channel.onmessage = ({ data }) => {
			if (data?.libraryRestored === true) {
				void refreshProjects();
				return;
			}
			// A deletion or restore here: re-read the lists another tab changed. The entry and the record were written together,
			// so this only has to show their new state.
			if (data?.libraryChanged === true) {
				libraryChangedHere(
					Array.isArray(data.projectIds)
						? data.projectIds
						: typeof data.projectId === 'string'
							? [data.projectId]
							: []
				);
				if (Array.isArray(data.projectIds)) refreshSyncedDrafts(data.projectIds);
				return;
			}
			if (data?.choices === true && typeof data.projectId === 'string') {
				const id = data.projectId;
				noteContentSave(id);
				followChoices(id).catch((error: unknown) => console.error('refresh saved choices', error));
				// Its listed look too, so a cached mounted thumbnail (character selection) redraws on foot or on the new mount.
				void syncListedLook(id);
				return;
			}
			if (data?.contentSaved === true) {
				if (typeof data.projectId !== 'string') return;
				noteContentSave(data.projectId);
				void syncListedLook(data.projectId);
				return;
			}
			if (
				!data ||
				typeof data.projectId !== 'string' ||
				(data.itemId !== undefined && typeof data.itemId !== 'string') ||
				(data.moveId !== undefined && typeof data.moveId !== 'string')
			)
				return;
			const { projectId, itemId, moveId } = data;
			noteContentSave(projectId);
			if (opening === projectId) openingIdentityRevision++;
			const request = openRequest;
			if (doc.id === projectId)
				void db
					.get<StoredProject>('projects', projectId)
					.then((record) => {
						if (record?.manifest)
							applySavedIdentity(projectId, { itemId, moveId }, request, record.manifest);
					})
					.catch((error: unknown) => console.error('refresh identity', error));
			void refreshProjects();
		};
	// Backgrounded or closing: keep any unsaved outfit synchronously (an unload can abort IndexedDB), then flush the autosave
	// debounce. pagehide covers reload/close/navigation; hidden covers mobile, where pagehide may never fire. No beforeunload,
	// which would cost the back/forward cache.
	const hide = () => {
		if (document.visibilityState === 'hidden') {
			keepUnsaved();
			void flushSave();
		} else void refreshShared(); // characters may have changed in another tab meanwhile
	};
	const leave = () => {
		keepUnsaved();
		void flushSave();
	};
	// Actions started without awaiting them (Make item, Keep it, Reset, a review check) would otherwise drop a load failure.
	const unhandled = (e: PromiseRejectionEvent) => {
		// An abort is a cancellation, not a failure (onceShown skips it too).
		if (knownErrorName(e.reason) !== 'AbortError')
			track({ kind: 'error', name: knownErrorName(e.reason) });
		if (e.reason instanceof LoadError) {
			e.preventDefault();
			toast(errorMessage(e.reason), { tone: 'danger', error: e.reason });
		} else unexpectedError(e.reason);
	};
	// Cross-origin scripts (extensions, embeds) and browser notices such as ResizeObserver loops carry no error object.
	const uncaught = (e: ErrorEvent) => {
		if (e.error && (!e.filename || new URL(e.filename, location.href).origin === location.origin)) {
			track({ kind: 'error', name: knownErrorName(e.error) });
			unexpectedError(e.error);
		}
	};
	addEventListener('unhandledrejection', unhandled);
	addEventListener('error', uncaught);
	addEventListener('pagehide', leave);
	document.addEventListener('visibilitychange', hide);
	applyTheme();
	return () => {
		channel?.close();
		if (identityChannel === channel) identityChannel = undefined;
		removeEventListener('unhandledrejection', unhandled);
		removeEventListener('error', uncaught);
		removeEventListener('pagehide', leave);
		document.removeEventListener('visibilitychange', hide);
	};
}
export function applyTheme() {
	document.documentElement.dataset.theme = ui.theme;
	document.documentElement.style.colorScheme = ui.theme;
}
export function setTheme(theme: typeof ui.theme) {
	ui.theme = theme;
	const saved = lsSet(K.theme, ui.theme);
	applyTheme();
	return saved;
}
export function toggleTheme() {
	setTheme(ui.theme === 'dark' ? 'light' : 'dark');
}
/** What runs behind a notice: its countdown and what closing it does. */
interface ToastClock {
	/** Milliseconds left when the timer last started. Zero keeps the notice until it is dismissed or replaced. */
	left: number;
	startedAt: number;
	timer?: ReturnType<typeof setTimeout>;
	activating?: boolean;
	onDismiss?: () => void;
}
const toastClocks = new Map<number, ToastClock>();
let toastCount = 0;
type ToastPause = 'pointer' | 'focus' | 'away';
const toastPauses = new Set<ToastPause>();
export interface Toast {
	id: number;
	/** 'problem': an error, or a warning with Report. 'choice': something to act on, or kept until dismissed.
	 *  'passing': the rest, which gives way to anything newer. */
	kind: 'problem' | 'choice' | 'passing';
	text: string | Message | Message[];
	title: string | Message;
	tone: 'info' | 'success' | 'warning' | 'danger';
	pending: boolean;
	sheet: SheetId;
	action: (() => void | Promise<void>) | null;
	actionLabel: string | Message;
	afterUpdate: boolean;
	/** What this notice's Report button sends, captured when it was shown. */
	problem: Problem | null;
}
export interface ToastOptions {
	title?: string | Message;
	pending?: boolean;
	tone?: Toast['tone'];
	duration?: number;
	action?: () => void | Promise<void>;
	/** Names the explicit button that runs `action`: without it, the whole notice stays the button. */
	actionLabel?: string | Message;
	onDismiss?: () => void;
	afterUpdate?: boolean;
	/** The error behind a danger or warning notice: its report names the error and any PixelLab status and endpoint. */
	error?: unknown;
	/** Additional allow-listed facts for the public report. */
	facts?: Problem['facts'];
	/** The report's area when the notice belongs to a sheet that is no longer open (one that failed to load). */
	area?: Problem['area'];
	/** Warnings get Report when they carry an error or explicitly opt in. Use false for expected guidance or if a
	 *  linked failure view already offers Report. 'uncaught' identifies errors that reached the global handlers. */
	report?: boolean | 'uncaught';
}
const firstMessage = (value: unknown): Message | undefined =>
	Array.isArray(value)
		? value.map(firstMessage).find(Boolean)
		: value && typeof value === 'object' && typeof (value as Message).key === 'string'
			? (value as Message)
			: undefined;
/** A toast's text for the debug log: the message key beside the shown, translated text. */
const toastText = (value: Toast['text'] | undefined): string =>
	!value
		? ''
		: typeof value === 'string'
			? value
			: Array.isArray(value)
				? value.map(toastText).join(' ')
				: `[${value.key}] ${displayMessage(value)}`;
/** Something failed that no surface handled: a warning with a Report action, once per distinct error. It never
 *  replaces a problem the person may still act on (Try again, Report) or a pending step. */
export const unexpectedError = onceShown(
	(error) =>
		!ui.toasts.some(({ kind, pending }) => kind === 'problem' || pending) &&
		toast(message('report.unexpected'), {
			tone: 'warning',
			duration: 10000,
			error,
			report: 'uncaught'
		}) !== false
);
/** Forgets a notice's countdown: the notice left or another took its place. */
function endClock(id: number) {
	const clock = toastClocks.get(id);
	clearTimeout(clock?.timer);
	toastClocks.delete(id);
	return clock;
}
/** Closes a notice, unless it already left. */
export function dismissToast(id: number) {
	const clock = endClock(id);
	if (!clock) return;
	ui.toasts = ui.toasts.filter((toast) => toast.id !== id);
	// The last notice can disappear before the pointer or focus leaves it: the next one must not inherit that pause.
	if (!ui.toasts.length)
		for (const reason of ['pointer', 'focus'] as const) toastPauses.delete(reason);
	clock.onDismiss?.();
}
export async function activateToast(id: number) {
	const clock = toastClocks.get(id);
	if (!clock || clock.activating) return;
	clock.activating = true;
	stopClock(clock);
	try {
		await ui.toasts.find((toast) => toast.id === id)?.action?.();
	} finally {
		// The action may have opened a different notice in this one's place while it was running.
		dismissToast(id);
	}
}
function stopClock(clock: ToastClock) {
	if (!clock.timer) return;
	clearTimeout(clock.timer);
	clock.timer = undefined;
	clock.left = Math.max(1, clock.left - (Date.now() - clock.startedAt));
}
function runClocks() {
	if (toastPauses.size) return;
	for (const [id, clock] of toastClocks) {
		if (!clock.left || clock.timer || clock.activating) continue;
		clock.startedAt = Date.now();
		clock.timer = setTimeout(() => dismissToast(id), clock.left);
	}
}
/** The pointer or focus on any notice, or a user in another tab or window, stops every countdown. */
export function pauseToasts(reason: ToastPause) {
	for (const clock of toastClocks.values()) stopClock(clock);
	toastPauses.add(reason);
}
export function resumeToasts(reason: ToastPause) {
	toastPauses.delete(reason);
	runClocks();
}
/** Shows a notice and returns its ID. A newer notice takes the place of the one of its kind and ends a passing one, so a
 *  message in passing never takes away an Undo and an error never hides that something worked. A zero duration keeps it
 *  until it is dismissed or replaced. Returns false when an unresolved error outranks this problem. */
export function toast(s: Toast['text'], options: number | ToastOptions = 4000) {
	let o: ToastOptions = typeof options === 'number' ? { duration: options } : options;
	// The person's own Cancel at the storage warning is not a failure: no alarm and nothing to report.
	if (notSentByChoice(o.error ?? s)) o = { ...o, tone: 'info', report: false };
	if (o.tone === 'danger' || o.tone === 'warning') {
		recordDebug(o.tone === 'danger' ? 'error' : 'warn', 'toast', [
			toastText(o.title),
			toastText(s),
			...(o.error === undefined ? [] : [o.error])
		]);
	}
	const problem =
		o.report !== false &&
		(o.tone === 'danger' ||
			(o.tone === 'warning' && (o.error != null || o.report === true || o.report === 'uncaught')));
	const kind: Toast['kind'] =
		o.tone === 'danger' || problem
			? 'problem'
			: o.action || o.duration === 0
				? 'choice'
				: 'passing';
	const before = ui.toasts.find((shown) => shown.kind === kind);
	if (kind === 'problem' && before?.tone === 'danger' && o.tone !== 'danger') return false;
	// Only shown notices, by message key: the text can hold names or provider replies.
	const noticeKey = (firstMessage(s) ?? firstMessage(o.title))?.key;
	if (noticeKey && (o.tone === 'danger' || o.tone === 'warning'))
		track({ kind: 'notice', key: noticeKey, tone: o.tone === 'danger' ? 'error' : 'warning' });
	const id = ++toastCount;
	const next: Toast = {
		id,
		kind,
		text: s,
		title: o.title ?? '',
		tone: o.tone ?? 'info',
		pending: o.pending ?? false,
		sheet: ui.sheet,
		action: o.action ?? null,
		actionLabel: o.actionLabel ?? '',
		afterUpdate: o.afterUpdate ?? false,
		problem: problem
			? captureProblem(
					{
						message: firstMessage(s) ?? firstMessage(o.title),
						error: o.error,
						facts: o.facts,
						area: o.area,
						tone: o.tone === 'danger' ? 'error' : 'warning',
						uncaught: o.report === 'uncaught'
					},
					performance.now()
				)
			: null
	};
	for (const shown of ui.toasts)
		if (shown.kind === kind || shown.kind === 'passing') endClock(shown.id);
	// In place, so the notices around it never move under the pointer.
	ui.toasts = before
		? ui.toasts.flatMap((shown) =>
				shown.kind === kind ? next : shown.kind === 'passing' ? [] : shown
			)
		: [...ui.toasts.filter((shown) => shown.kind !== 'passing'), next];
	toastClocks.set(id, {
		left: o.duration ?? (o.tone === 'danger' ? 0 : o.tone === 'warning' ? 8000 : 4000),
		startedAt: 0,
		onDismiss: o.onDismiss
	});
	runClocks();
	return id;
}

/** Only the queue-leader tab drives generations. A spending action `waits` and runs once this tab takes over the jobs and
 *  has resumed the old leader's work: an idle leader tab hands them over at once, so the click just continues. Activity
 *  opens (above any open native modal) only when the other tab keeps them, to explain the wait; leaving it cancels. */
const follower = (
	waits?: () => void,
	onWait = () => {
		ui.sheet = 'activity';
	}
) => {
	if (queue.role !== 'follower') return false;
	clearTimeout(waitingNotice);
	handoffPanel = null;
	handoffCreation = experience.screen === 'creation';
	afterTakeOver = waits ?? null;
	ui.waitingForTab = !!waits;
	queue.requestHandoff(!!waits);
	if (!waits) ui.sheet = 'activity';
	else
		waitingNotice = setTimeout(() => {
			if (afterTakeOver === waits) onWait();
		}, HANDOFF_GRACE_MS);
	return true;
};
export function withStateHandoff(run: () => void) {
	if (reportEditRecovery()) return;
	if (
		follower(run, () =>
			toast(ownerGuidance(displayMessage(message('activity.waitingTitle'))), { report: false })
		)
	) {
		handoffPanel = ui.sheet;
		return;
	}
	run();
}
/** Run the waiting click: only in the lead, after takeOver resumed the stored create, move and setup (so it queues behind
 *  them instead of overwriting them). */
function runWaiting() {
	if (connectionReadyRevision !== undefined) {
		if (connectionReadyRevision !== getKeyRevision() || !app.key || app.keyRejected)
			clearPendingConnection();
		else if (editRecoveryBlock() !== 'tabGuidance.checking') connected();
	}
	if (!afterTakeOver || queue.role === 'follower' || !resumedHere || editRecoveryBlock()) return;
	const run = afterTakeOver;
	cancelWaitingForTab();
	run();
}
export function cancelWaitingForTab() {
	clearTimeout(waitingNotice);
	afterTakeOver = null;
	handoffPanel = null;
	handoffCreation = false;
	ui.waitingForTab = false;
	queue.requestHandoff(false);
}

/** Run a spending action; without a key the Connect sheet opens first and the action runs once a key is set. In a tab
 *  that is not running the jobs, it waits for them (see follower). Wrap only the step that spends: a button that just
 *  opens a sheet which prices the work first never needs it, since that sheet's own action does. */
function allowsTier(minimumTier: number): boolean {
	const decision = tierDecision(app.balance, { required: minimumTier });
	if (decision.kind === 'required') {
		toast(message('activity.planWait.tier', { tier: decision.tier }), {
			tone: 'warning',
			report: false
		});
		return false;
	}
	return true;
}
export function withKey(fn: () => void, minimumTier = 0, purchase?: ConnectionPurchase) {
	if (reportEditRecovery()) return;
	if (moveReviewPublishing) {
		toast(message('directionsSheet.waitForGeneration'), { tone: 'warning', report: false });
		return;
	}
	if (follower(() => withKey(fn, minimumTier, purchase))) return;
	if (app.key && !app.keyRejected && !allowsTier(minimumTier)) {
		clearPendingConnection();
		return;
	}
	if (app.key && !app.keyRejected) return fn();
	connectionReadyRevision = undefined;
	afterConnect = { run: fn, minimumTier, purchase };
	ui.sheet = 'connect';
}
let connectionReadyRevision: number | undefined;
export function connected() {
	if (afterConnect && editRecoveryBlock() === 'tabGuidance.checking') {
		connectionReadyRevision = getKeyRevision();
		return;
	}
	const f = afterConnect;
	clearPendingConnection();
	ui.sheet = null;
	if (f && !reportEditRecovery() && allowsTier(f.minimumTier)) f.run();
}
export const pendingConnectionMinimumTier = () => afterConnect?.minimumTier ?? null;
export const pendingConnectionPurchase = () => afterConnect?.purchase;
/** Closing Connect cancels its spending action, including when the balance request is still in flight. */
export function clearPendingConnection() {
	afterConnect = null;
	connectionReadyRevision = undefined;
}

// ---------- project + outfit ----------
export interface ProjectRef {
	id: string;
	name: string;
	exportId?: string;
	demo: boolean;
	dev: boolean;
	savedAt: string;
	/** Changes whenever the saved look does (body, items or outfit), so a character's thumbnail redraws only then. */
	look: string;
	/** Shape at a glance for saved characters; the demo's comes from its open manifest. */
	facts?: ReturnType<typeof characterFacts>;
	/** The saved moves' names, for jobs of a character that is not open. */
	moves?: MoveRef[];
	/** Its edited copies still being made or waiting for a review. */
	copies?: AppearanceAttempt[];
}
class Store {
	project = $state.raw<Project | null>(null);
	moveReviews = $state.raw<NonNullable<StoredProject['moveReviews']>>({});
	stateAttempts = $state.raw<NonNullable<StoredProject['stateGenerations']>>({});
	exportRecord = $state.raw<StoredProject>();
	projects = $state.raw<ProjectRef[]>([]);
	results = $state.raw<Record<string, ItemResult | null>>({});
	/** Drafts whose paid frames could not be read for review: the review offers a free Try again (readGenReview). */
	resultsUnread = $state.raw<Record<string, true>>({});
}
export const store = new Store();

export function activeStoredProject(projectId = doc.id) {
	const record = store.exportRecord;
	return doc.id === projectId && record?.id === projectId ? record : undefined;
}
/** Entries in Recently deleted, newest first: one per deletion, each restorable after a reload. */
class DeletedList {
	entries = $state.raw<RecentlyDeleted[]>([]);
	/** Read once per session; deletes, restores and the Library panel refresh it after that. */
	ready = false;
	/** The last read failed: `entries` is the last list that loaded, which may be empty or out of date. */
	loadFailed = $state(false);
	/** Why the last read failed, for Report. */
	loadCause = $state.raw<unknown>();
}
export const deleted = new DeletedList();
/** An undo or redo step: the dress state to go back to, and the slot definitions (JSON) and item rules right after the step,
 *  so applying it reverts only its own changes to slots and item rules. */
export interface UndoStep {
	label: Message;
	/** The dress state to go back to. A delete step has none: it names its recovery entry instead. */
	snap?: string;
	from?: string;
	rulesFrom?: string;
	/** A deleted entry Undo puts back exactly, instead of replaying a dress snapshot. */
	trash?: string;
	/** A change to the saved record (artwork, names, the move description, an item's category) that Undo and Redo write
	 *  again: `edit(false)` undoes it, `edit(true)` redoes it. Each checks the record first and throws why it refuses: a
	 *  refusal for good (STEP_GONE) drops the step, any other keeps it; false means refused and already reported (kept). */
	edit?: (redo: boolean) => Promise<boolean | void>;
}
/** The history of every character opened in this tab but not open now, so switching back continues it. */
const histories = new Map<string, { undo: UndoStep[]; redo: UndoStep[] }>();
/** A character's Undo and Redo stacks: the open character's live ones, or the ones kept for it. */
function historyOf(id: string): { undo: UndoStep[]; redo: UndoStep[] } {
	if (id === doc.id) return doc;
	let kept = histories.get(id);
	if (!kept) histories.set(id, (kept = { undo: [], redo: [] }));
	return kept;
}
export const doc = $state({
	id: '',
	loading: true,
	error: '' as Message | string,
	rev: 0,
	items: {} as Preset['items'],
	variants: {} as Preset['variants'],
	saved: 0,
	undo: [] as UndoStep[],
	redo: [] as UndoStep[],
	/** Worn drafts, slot -> draft id: shown over the outfit, never in doc.items, so autosave, undo, outfits and exports never
	 *  see a draft. Cleared when a saved item or None takes the slot, on discard and when another character opens. */
	drafts: {} as Record<string, string>,
	/** The color being dragged in the custom color picker: shown by the stage and tiles, never saved or undone until the picker
	 *  commits it (then it becomes one ordinary color change). */
	colorPreview: null as { id: string; value: string } | null
});
export const isDemo = () => doc.id.startsWith('fixture:');

export function openAppearance(projectId: string, itemId?: string, back?: 'item' | 'setup') {
	ui.appearance = {
		target: { projectId, itemId, clip: itemId ? ui.anim : undefined },
		choice: itemId ? 'custom' : 'underwear',
		model: 'pro',
		prompt: '',
		back
	};
	ui.sheet = 'appearance';
}

class SharedPreviews {
	slots = $state.raw<Record<string, { entry: SharedItem; copy: SharedCopy }>>({});
	pending = $state.raw<Record<string, string>>({});
}
export const sharedPreviews = new SharedPreviews();
const previewRequests = new Map<string, { attempt: number; done: Promise<void>; mark: boolean }>();
let previewSequence = 0;

function cancelPendingPreview(slot: string) {
	previewRequests.delete(slot);
	if (sharedPreviews.pending[slot]) {
		const { [slot]: _pending, ...rest } = sharedPreviews.pending;
		sharedPreviews.pending = rest;
	}
}

export function discardSharedPreview(slot: string) {
	cancelPendingPreview(slot);
	if (!sharedPreviews.slots[slot]) return;
	const { [slot]: _removed, ...rest } = sharedPreviews.slots;
	sharedPreviews.slots = rest;
}

function discardSharedPreviews() {
	previewRequests.clear();
	sharedPreviews.pending = {};
	sharedPreviews.slots = {};
}

function preparedOffer(entry: SharedItem, target: Manifest) {
	return prepareSharedCopy(
		entry.sourceId,
		entry.source,
		entry.item,
		entry.variants,
		target,
		entry.images
	);
}

export function previewShared(entry: SharedItem, { mark = true } = {}) {
	const slot = entry.item.slot;
	const key = sharedKey(entry);
	const pending = previewRequests.get(slot);
	if (pending && sharedPreviews.pending[slot] === key) {
		// Reuse the same art, but the latest choice owns its feedback.
		pending.mark = mark;
		return pending.done;
	}
	const active = sharedPreviews.slots[slot];
	if (active && sharedKey(active.entry) === key) {
		cancelPendingPreview(slot);
		return;
	}
	const project = store.project,
		id = doc.id,
		request = openRequest;
	if (!project || !viewing(id) || shared.adding || sharedItemsHidden(id)) return;
	const attempt = ++previewSequence;
	sharedPreviews.pending = { ...sharedPreviews.pending, [slot]: key };
	const done = preparePreview(entry, project.manifest, id, request, attempt);
	previewRequests.set(slot, { attempt, done, mark });
	return done;
}

async function preparePreview(
	entry: SharedItem,
	manifest: Manifest,
	id: string,
	request: number,
	attempt: number
) {
	const slot = entry.item.slot;
	try {
		const copy = await preparedOffer(entry, manifest);
		const pending = previewRequests.get(slot);
		if (
			request !== openRequest ||
			!viewing(id) ||
			attempt !== pending?.attempt ||
			sharedItemsHidden(id)
		)
			return;
		if (!copy) {
			ui.selected = sharedKey(entry);
			return;
		}
		// Validate against the currently open character as other tabs can update the target.
		const target = store.project;
		if (!target) return;
		installSharedSnapshot({ ...target.manifest }, copy);
		delete doc.drafts[slot];
		const { [slot]: _replaced, ...rest } = sharedPreviews.slots;
		sharedPreviews.slots = { ...rest, [slot]: { entry, copy } };
		const project = view.project;
		if (project) displaceSharedPreviews(slot, { ...doc.items, [slot]: copy.item.id });
		const shown =
			project && experience.mode === 'preview' ? wearClip(project, copy.item, ui.anim) : undefined;
		if (shown) {
			ui.anim = shown;
			ui.frame = 0;
		}
		if (project && experience.mode === 'preview') {
			const facings = shownItemFacings(project, copy.item, ui.anim);
			if (facings.length && !facings.includes(ui.dir)) ui.dir = facings[0];
		}
		// A picker owns its marker and may have closed while the art was loading.
		changedGear(slot, copy.item.id, pending.mark);
	} catch (error) {
		if (viewing(id) && attempt === previewRequests.get(slot)?.attempt)
			toast(message('wardrobe.sharedPreviewFailed', { reason: errorMessage(error) }), {
				error,
				tone: 'danger'
			});
	} finally {
		if (previewRequests.get(slot)?.attempt === attempt) cancelPendingPreview(slot);
	}
}

const previewCopies = () => Object.values(sharedPreviews.slots).map(({ copy }) => copy);
const newestPreviewHand = (m: Manifest) =>
	Object.keys(sharedPreviews.slots)
		.reverse()
		.find((slot) => handSide(m, slot));

/** The newest hand selection wins, including against the transient equipment in the other hand. */
function displaceSharedPreviews(slot: string, worn: Preset['items']) {
	const m = view.project?.manifest;
	if (!m || !handSide(m, slot) || !worn[slot]) return;
	const previews = previewCopies();
	const previewItems = Object.fromEntries(previews.map(({ item }) => [item.slot, item.id]));
	const items = settleHands(m, { ...worn, ...previewItems, [slot]: worn[slot] }, slot).items;
	for (const { item } of previews)
		if (item.slot !== slot && !items[item.slot]) discardSharedPreview(item.slot);
}

/** An explicit download or Save outfit captures the worn shared art, skipping dress previews hidden by a hand conflict. */
export function lookWithSharedPreviews(project: Project) {
	const copies = previewCopies();
	if (!copies.length) return { project, look: currentLook(project.manifest), copies };
	const expanded = projectWithSharedCopies(project, copies, true);
	const items = settleHands(
		expanded.manifest,
		{
			...$state.snapshot(doc.items),
			...Object.fromEntries(copies.map(({ item }) => [item.slot, item.id]))
		},
		newestPreviewHand(expanded.manifest)
	).items;
	const used = copies.filter(({ item }) => items[item.slot] === item.id);
	const finalProject =
		used.length === copies.length ? expanded : projectWithSharedCopies(project, used, true);
	return {
		project: finalProject,
		look: lookOf(finalProject.manifest, items, $state.snapshot(doc.variants)),
		copies: used
	};
}

/** What the stage shows: the project with the selected color variants swapped in (exact ramp swap) and the worn drafts' current
 *  previews, the outfit with those drafts on, and the playing cell. */
class View {
	withPreviews = $derived.by(() => {
		void doc.rev;
		return store.project && projectWithSharedCopies(store.project, previewCopies());
	});
	recolored = $derived.by(() => {
		// A manifest edit is announced by doc.rev, and withPreviews returns the unchanged project object when no shared
		// copy is shown, so the derived value alone would not wake this one.
		void doc.rev;
		const p = this.withPreviews,
			preview = doc.colorPreview;
		if (!p) return null;
		const variants = $state.snapshot(doc.variants);
		return recolor(p, preview ? { ...variants, [preview.id]: preview.value } : variants);
	});
	project = $derived.by(() => this.recolored && withDrafts(this.recolored));
	// a worn draft is never invisible: a draft in the other hand shows instead of a two-handed item (display only)
	items = $derived.by(() => {
		const m = this.project?.manifest,
			on = {
				...doc.items,
				...Object.fromEntries(previewCopies().map(({ item }) => [item.slot, item.id])),
				...doc.drafts
			};
		return m
			? settleHands(
					m,
					on,
					Object.keys(doc.drafts).find((s) => handSide(m, s)) ?? newestPreviewHand(m)
				).items
			: on;
	});
	anim = $derived(store.project?.manifest.rig.animations.find((a) => a.id === ui.anim));
	cell = $derived(this.anim ? this.anim.frames[ui.frame % this.anim.frames.length].cell : 0);
}
export const view = new View();

/** Inspect playlist entries, including repeats, without letting playback advance under the reviewer. */
export function stepPreviewFrame(direction: -1 | 1): void {
	const count = view.anim?.frames.length ?? 0;
	if (!count) return;
	ui.playing = false;
	ui.frame = ((ui.frame % count) + count + direction) % count;
}

/** Pause the stage on one frame (a cell of a move, in one direction) for a closer look. */
export function showFrame(anim: string, dir: DirectionName, cell: number): void {
	const clip = store.project?.manifest.rig.animations.find((a) => a.id === anim);
	if (!clip) return;
	ui.anim = anim;
	ui.dir = dir;
	ui.all = false;
	ui.playing = false;
	ui.frame = Math.max(
		0,
		clip.frames.findIndex((f) => f.cell === cell)
	);
}

/** A saved character's listed identity and cached summary, for the first load and for a save that reloads it. */
function savedProjectRef(p: StoredProject): ProjectRef {
	return {
		id: p.id,
		name: p.manifest.name,
		exportId: savedCharacterExportId(p.id, p.manifest.name, p.manifest.exportId),
		demo: false,
		dev: p.origin === 'dev',
		savedAt: p.savedAt,
		// A developer rig (never shown as a character) may lack the items and slots a dress state reads.
		look:
			p.origin === 'dev'
				? p.savedAt
				: `${p.savedAt} ${stableStringify(dressOf(p.manifest, (p as { dress?: { current?: Outfit } }).dress?.current))}`,
		// A developer rig frozen on the M2 pages need not carry a full rig; it has no card facts.
		facts: p.manifest.rig?.cell ? characterFacts(p.manifest) : undefined,
		moves: p.manifest.rig?.animations?.map(({ id, name, exportId }) => ({ id, name, exportId })),
		copies: Object.values(p.appearanceEdits ?? {})
	};
}
/** Saves that leave a listed look as it was: an autosave or artwork edit skips the list, a rename is no look change. */
const contentSaves = $state<Record<string, number>>({});
const noteContentSave = (id: string) => (contentSaves[id] = (contentSaves[id] ?? 0) + 1);
/** Riders of this character reload it, here and in other tabs. */
function announceContentSave(id: string) {
	noteContentSave(id);
	identityChannel?.postMessage({ contentSaved: true, projectId: id });
}
/** A move's name in any saved character, open or not. */
export const savedMoveName = (projectId: string, id: string) =>
	displayMove(
		id,
		doc.id === projectId
			? store.project?.manifest.rig.animations
			: store.projects.find((project) => project.id === projectId)?.moves
	);
/** Changes (reactively) with everything another character's view or export reads of a saved one: artwork, outfit, colors,
 *  names and export IDs, saved here or in another tab. Undefined when it is not in the library. */
export function savedRevision(id: string) {
	const ref = store.projects.find((entry) => entry.id === id);
	return ref && `${contentSaves[id] ?? 0} ${ref.name} ${ref.look}`;
}
/** Counts reads of the character list, finished or failed. */
let listReads = $state(0);
/** savedRevision for a linked character, which can be saved while missing from the list, since reading the list can fail.
 *  What was found out about a missing one holds only until its next save or the next read of the list. */
export const linkedRevision = (id: string) =>
	savedRevision(id) ?? `unlisted ${contentSaves[id] ?? 0} ${listReads}`;
/** Keep one listed character in step with its saved record after a save reloaded it: its name, facts, saved time and
 *  thumbnail look, without reading the whole list again. */
function syncProjectRef(p: StoredProject, announce = true) {
	const listed = store.projects.find((entry) => entry.id === p.id);
	// Missing from a list that could not be read, it has no look to compare, so its riders read it again.
	if (!listed) return announce ? announceContentSave(p.id) : void refreshProjects();
	const ref = savedProjectRef(p);
	const copies = ({ copies }: ProjectRef) => copies?.map(({ id }) => id).join();
	// Another tab's list and riders of this character would otherwise keep its old artwork or edited copies.
	if (announce && (ref.look !== listed.look || copies(ref) !== copies(listed)))
		identityChannel?.postMessage({ contentSaved: true, projectId: p.id });
	store.projects = store.projects.map((entry) => (entry.id === p.id ? ref : entry));
}
/** A save finished for a character this tab may not be showing: read its record and keep its listed summary in step, since
 *  only opening it reloads the record. The summary is not work the save depends on, so a read failure is logged, never
 *  reported as a failed save. */
export async function syncStoredProject(id: string, announce = true) {
	// The pending open may have read its record before the background save committed.
	if (opening === id) openingIdentityRevision++;
	const record = await db.get<StoredProject>('projects', id).catch((error: unknown) => {
		console.error('saved character summary', error);
		return undefined;
	});
	if (record?.manifest) syncProjectRef(record, announce);
}

/** False when the saved characters could not be read (already reported). */
export async function refreshProjects(): Promise<boolean> {
	// An outfit save changes the dress state (outfit, palettes, hides, layer order), not savedAt, which orders the list; the
	// demo's dress state is its own record. Read first: nothing may wait between reading the list and showing it, or a row
	// saved meanwhile would go back to its older state.
	const demoDresses = await Promise.all(
		DEMOS.map(({ id }) => db.get('projects', `dress-${id}`).catch(() => undefined))
	);
	const listed = await listProjects().catch((e: unknown) => {
			console.error('projects', e);
			toast(message('state.couldNotReadYourSavedCharactersReason', { reason: errorMessage(e) }), {
				error: e,
				tone: 'danger'
			});
			return null;
		}),
		own = (listed ?? []).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
	store.projects = [
		...DEMOS.map(({ id, name }, i) => ({
			id,
			name: `${name} (demo)`,
			demo: true,
			dev: false,
			savedAt: '',
			look: stableStringify(demoDresses[i] ?? null)
		})),
		...own.map(savedProjectRef)
	];
	listReads++;
	// Items of a character created, renamed or deleted here or in another tab.
	void refreshShared();
	// Drop unload snapshots and thumbnails of characters deleted here or in another tab (only when the listing is known to
	// be complete).
	if (listed) keepThumbnails(new Set(store.projects.map((p) => p.id)));
	// The history of a character deleted here or in another tab goes with it.
	if (listed)
		for (const id of histories.keys())
			if (!store.projects.some((p) => p.id === id)) histories.delete(id);
	if (listed && !workspaceCopy)
		try {
			for (const k of Object.keys(localStorage))
				if (
					k.startsWith(UNSAVED_DRESS_PREFIX) &&
					!store.projects.some((p) => k === unsavedDressKey(p.id))
				)
					localStorage.removeItem(k);
		} catch {
			/* storage blocked */
		}
	return !!listed;
}

async function prepareCharacter(r: Awaited<ReturnType<typeof openSource>>) {
	const manifest = r.project.manifest;
	const base = manifest.items.find(({ id }) => id === manifest.rig.baseItem);
	// Owners whose palettes are derived here rather than read: the save baseline must not count them as stored.
	const derived = new Set(manifest.items.filter((it) => !it.materials.length).map(({ id }) => id));
	const split = base?.regions === 'shirt-shorts' ? null : await splitBase(r.project);
	deriveMaterials(r.project); // items without materials (new items, fresh fixtures)
	return { r, split, derived };
}

/** A saved character as the Studio shows it, read without opening it. */
async function readCharacter(id: string) {
	return prepareCharacter(await openSource(id));
}

export async function readCharacterForExport(id: string) {
	const r = await openSource(id, undefined, { allowMissingImages: true });
	return r.missingImages ? r : (await prepareCharacter(r)).r;
}

let openRequest = 0,
	openingIdentityRevision = 0,
	opening = $state(''); // opening: the character the newest open is loading ('' when it finished)
export const openingProjectId = () => opening;
let releaseCharacterView: (() => void) | undefined;

/** keep.wear: equip that item (Keep it). keep.quiet: reload the open character in place (a draft saved itself): the view, the
 *  selection and undo stay, and the stage does not show loading. */
export async function openProject(
	id: string,
	keep?: {
		wear?: string;
		quiet?: boolean;
		restore?: true;
		canOpen?: () => boolean;
		keepCurrentOnError?: boolean;
	}
) {
	if (keep?.restore && !DEMOS.some((demo) => demo.id === id) && !id.startsWith('rig-')) return;
	const request = ++openRequest,
		quiet = !!keep?.quiet && id === doc.id,
		seen = edits,
		revision = doc.rev; // edits so far are saved before the read
	opening = id;
	await flushSave();
	if (request !== openRequest) return;
	if (!quiet) doc.loading = true;
	doc.error = '';
	let release: (() => void) | undefined;
	try {
		// Keep the previous view protected through its final flush. If a remote delete already holds the lock for
		// the next view, wait for it and then read IndexedDB before showing an editable character.
		if (
			!workspaceCopy &&
			id.startsWith('rig-') &&
			navigator.locks &&
			(id !== doc.id || !releaseCharacterView)
		)
			release = await holdCharacterView(id);
		if (request !== openRequest) return;
		const identityRevision = openingIdentityRevision;
		const { r, split, derived } = await readCharacter(id);
		if (request !== openRequest) return;
		if (keep?.restore && r.record?.origin === 'dev' && !localDeveloperToolsEnabled()) return;
		if (split?.dirty && !id.startsWith('fixture:')) {
			await saveSplit(id, r.project.manifest, split);
			derived.delete(r.project.manifest.rig.baseItem);
		}
		if (request !== openRequest) return;
		await flushSave(); // an edit made to the previous character while this one loaded lands before it is replaced
		if (request !== openRequest) return;
		// Outfit edits and explicit metadata changes made during a reload are newer than its read.
		if (openingIdentityRevision !== identityRevision) return openProject(id, keep);
		if (id === doc.id && (edits !== seen || doc.rev !== revision)) return openProject(id, keep);
		if (keep?.canOpen && !keep.canOpen()) return;
		// A failed final save must survive the view switch just as it would survive a tab close. A deliberate
		// local deletion has already removed the character from the list, so it needs no pending outfit.
		if (id !== doc.id && releaseCharacterView && store.projects.some((p) => p.id === doc.id))
			keepUnsaved();
		const m = r.project.manifest;
		const pr = r.current ?? m.presets[0] ?? { items: {}, variants: {} };
		const savedSlots = structuredClone(m.slots),
			savedPresets = structuredClone(m.presets),
			savedRules = structuredClone(itemRules(m.items)),
			// Palettes derived at open are not stored yet: as additions over this baseline, the first save keeps them.
			savedMaterials = structuredClone(m.materials.filter(({ owner }) => !derived.has(owner)));
		const unsaved = takeUnsaved(id, m);
		// Recover the snapshot's edits over the saved outfit, including on a quiet Cloud Sync reload.
		const current = unsaved?.base
			? mergeOutfitEdits(unsaved.base, unsaved.current, pr)
			: (unsaved?.current ?? pr);
		if (!quiet || unsaved) {
			doc.items = { ...current.items };
			reconcileItemSlots(doc.items, new Map(m.items.map((it) => [it.id, it.slot])));
			doc.variants = { ...current.variants };
		} else {
			const before = { ...doc.items };
			if (dressBase?.id === id) adoptOutfit(pr, dressBase.current);
			if (
				m.items.some((item) => {
					const oldSlot = itemById(item.id)?.slot;
					return oldSlot !== undefined && oldSlot !== item.slot;
				})
			) {
				reconcileItemSlots(doc.items, new Map(m.items.map((item) => [item.id, item.slot])));
				for (const slot of Object.keys({ ...before, ...doc.items })) {
					if ((before[slot] ?? null) === (doc.items[slot] ?? null)) continue;
					delete doc.drafts[slot];
					discardSharedPreview(slot);
				}
			}
		}
		if (id !== doc.id) {
			doc.drafts = {};
			discardSharedPreviews();
		} else {
			for (const [slot, { copy }] of Object.entries(sharedPreviews.slots)) {
				try {
					installSharedSnapshot({ ...m }, copy);
				} catch {
					discardSharedPreview(slot);
				}
			}
		}
		doc.colorPreview = null;
		// Items put on by this open (Keep it, an accepted worn draft) are replayed below as one undoable edit, which also says
		// what a two-handed item took off.
		const outfit = { ...doc.items },
			newlyWorn: Item[] = [];
		if (keep?.wear) {
			const it = m.items.find((i) => i.id === keep.wear);
			if (it) {
				doc.items[it.slot] = it.id;
				delete doc.drafts[it.slot];
				newlyWorn.push(it);
			}
		}
		// Reloading the open character keeps its history: snapshots only re-apply the dress state, which never revives a
		// removed item and keeps items added since. Switching keeps each character's own history for when it opens again
		// (a deleted one, no longer listed, keeps none).
		const switched = id !== doc.id;
		if (switched) {
			if (doc.id && store.projects.some((p) => p.id === doc.id))
				histories.set(doc.id, { undo: doc.undo, redo: doc.redo });
			const kept = histories.get(id);
			histories.delete(id);
			doc.undo = kept?.undo ?? [];
			doc.redo = kept?.redo ?? [];
		}
		// Another character starts on its standing move, whatever move the last one showed: it is the one every item is made
		// for, so what is worn shows. Walk hides each item without walk frames, which reads as lost items.
		if (switched || !m.rig.animations.some((a) => a.id === ui.anim))
			ui.anim = (
				m.rig.animations.find((a) => a.id === DEFAULT_MOVE) ??
				m.rig.animations.find((a) => a.id === 'walk') ??
				m.rig.animations[0]
			).id;
		if (switched || release) {
			releaseCharacterView?.();
			releaseCharacterView = release;
			release = undefined;
		}
		if (experience.creation?.projectId && experience.creation.projectId !== id)
			leaveCreation(false);
		doc.id = id;
		if (r.dressUnread && dressUnread !== id)
			toast(message('state.demoOutfitsUnread'), { tone: 'danger' });
		dressUnread = r.dressUnread ? id : '';
		dressBase = {
			id,
			slots: savedSlots,
			presets: savedPresets,
			rules: savedRules,
			materials: savedMaterials,
			current: pr
		};
		if (!m.rig.directions.some((d) => d.id === ui.dir)) ui.dir = m.rig.directions[0].id;
		if (!quiet) ui.frame = 0;
		store.project = r.project;
		// Mounted, a character opens on its saved Riding pose (Mount settings).
		if (switched) ui.anim = syncRiderPose(id, m, ui.anim);
		store.moveReviews = r.record?.moveReviews ?? {};
		store.stateAttempts = r.record?.stateGenerations ?? {};
		store.exportRecord = r.record;
		if (r.record) syncProjectRef(r.record);
		// Another acceptance can supersede its reload. Retire worn drafts only when their saved items are published.
		let acceptedWear = false;
		for (const g of [...gens]) {
			if (!g.draft.acceptedAt) continue;
			const item = g.draft.rigId === id ? m.items.find((i) => i.id === g.draft.spec.id) : undefined;
			if (g.draft.rigId === id && !item) continue;
			if (item && doc.drafts[item.slot] === item.id) {
				doc.items[item.slot] = item.id;
				delete doc.drafts[item.slot];
				acceptedWear = true;
				newlyWorn.push(item);
			}
			drop(g);
		}
		// Putting on what was just saved is its own step: otherwise undoing an older edit would take it off unannounced.
		const wearing = uniqueBy(newlyWorn, (it) => it.id).filter((it) => outfit[it.slot] !== it.id),
			wornSlot = wearing.at(-1)?.slot;
		if (wornSlot) {
			doc.items = outfit;
			commit(
				message('history.wear', { name: wearing.map((i) => i.name).join(', ') }),
				() => {
					for (const it of wearing) doc.items[it.slot] = it.id;
				},
				// Only Keep it is the person's own action: a draft saving itself in the background keeps their Redo.
				{ keepHand: wornSlot, keepRedo: !keep?.wear || !!keep.quiet }
			);
		} else doc.items = settleHands(m, doc.items).items; // an outfit read as saved keeps the Main hand
		if (!quiet) {
			ui.selected = keep?.wear ?? '';
			ui.group = ui.selected
				? m.items.find((i) => i.id === ui.selected)!.slot
				: (shownCategories(m, busySlots(m))[0]?.key ?? ui.group);
			ui.wardrobeOpenRevision++;
		}
		lsSet(K.last, id);
		void refreshShared();
		doc.rev++;
		savedEdits = edits; // nothing is pending (flushed above): what was just loaded is saved, so only later edits count
		// Keep it equips the accepted item while opening, or an outfit left unsaved by an unload; persist it now.
		if (keep?.wear || unsaved || acceptedWear) {
			save();
			await flushSave();
		}
	} catch (e) {
		if (request !== openRequest) return;
		if (keep?.canOpen && !keep.canOpen()) return;
		if (keep?.restore && e instanceof ProjectNotFoundError) return;
		if (!keep?.keepCurrentOnError || !store.project) doc.error = errorMessage(e);
		// The demo's own open clears doc.error: say why the requested character is not shown.
		if (id !== DEMO || keep?.keepCurrentOnError) {
			console.error('open', e);
			toast(message('state.couldNotOpenThatCharacterError', { error: errorMessage(e) }), {
				error: e,
				tone: 'danger'
			});
			if (!keep?.restore && !keep?.keepCurrentOnError) return openProject(DEMO);
		}
	} finally {
		release?.();
		if (request === openRequest) {
			doc.loading = false;
			opening = '';
		}
	}
}
/** Split a saved body's shirt and shorts as its first open does (once per character), before a free edit of a character
 *  that may not have been opened yet (Directions, Adjust frame from the character list): the edit then starts from the
 *  record that open leaves, instead of that open re-saving the body later and so refusing the edit's Undo. */
export async function splitBeforeEdit(id: string) {
	const rec = await db.get<StoredProject>('projects', id);
	const base = rec?.manifest?.items.find((it) => it.id === rec.manifest.rig.baseItem);
	if (!base || base.regions === 'shirt-shorts') return;
	const { r, split } = await readCharacter(id);
	if (split?.dirty) await saveSplit(id, r.project.manifest, split);
}
export const lastProject = () => lsGet(K.last) ?? DEMO;
/** Work finishing in the background reloads only the character in view, never one the user is leaving: reopening it would
 *  cancel the open of the newly picked one. */
const viewing = (id: string) => doc.id === id && (!opening || opening === id);

export async function refreshCharacterDirections(id: string): Promise<boolean> {
	announceContentSave(id);
	const reload = viewing(id);
	if (reload) await openProject(id, { quiet: true });
	if (viewing(id) && Object.keys(store.exportRecord?.itemVariations ?? {}).length) {
		const { refreshItemVariations } = await import('./itemVariations.svelte.ts');
		await refreshItemVariations(id);
	}
	const listed = await refreshProjects();
	return listed && (!reload || doc.id === id || !!opening);
}

// ---- undo/redo: snapshots of the dress state (outfit, colors, presets, layer order, hides) ----
type DressSnapshot = DressState & { ruleSlots?: Record<string, string> };
const currentDress = () =>
	dressOf(store.project!.manifest, {
		items: $state.snapshot(doc.items),
		variants: $state.snapshot(doc.variants)
	});
const snap = () =>
	JSON.stringify({
		...currentDress(),
		ruleSlots: Object.fromEntries(store.project!.manifest.items.map(({ id, slot }) => [id, slot]))
	} satisfies DressSnapshot);
const slotsNow = () => JSON.stringify(store.project!.manifest.slots);
const rulesNow = () => JSON.stringify(itemRules(store.project!.manifest.items));
/** Apply an undo or redo step. A slot the step removes stays while it holds items or item attempts (an attempt's own
 *  definition must not disappear under it), and the person is told. */
function restore(e: UndoStep) {
	discardSharedPreviews();
	const d = JSON.parse(e.snap!) as DressSnapshot,
		m = store.project!.manifest;
	const keep = busySlots(m),
		from = e.from ? (JSON.parse(e.from) as Slot[]) : m.slots,
		removed = from.filter((s) => !d.slots.some((x) => x.id === s.id));
	d.slots = retainSlotDirections(mergeSlotEdits(from, d.slots, m.slots, keep), m.rig.directions);
	const kept = removed.filter((s) => keep.has(s.id) && d.slots.some((x) => x.id === s.id));
	// An outfit in the Trash (moved there by another tab too) comes back only from the Trash.
	const trashed = new Set(
		deleted.entries.flatMap((entry) =>
			entry.kind === 'outfit' && entry.projectId === doc.id ? [entry.scope.presetId] : []
		)
	);
	d.presets = d.presets.filter((preset) => !trashed.has(preset.id));
	d.rules = e.rulesFrom
		? replayRuleEdits(m.items, JSON.parse(e.rulesFrom), d.rules, d.ruleSlots)
		: {};
	applyDress(m, d);
	doc.items = { ...d.current!.items };
	// An item deleted for good since the snapshot (its Trash entry gone, or another tab) is not worn as a dangling id.
	reconcileItemSlots(doc.items, new Map(m.items.map((it) => [it.id, it.slot])));
	doc.variants = { ...d.current!.variants };
	bump();
	save();
	for (const s of kept)
		toast(message('state.valueStaysItHasItemsOrItems', { value: slotLabel(m, s.id) }));
}
/** Every user edit goes through here: undo entry, apply, re-render, autosave. A two-handed item and an item in the other hand
 *  are never kept together: `keepHand` names the hand the edit is about (a whole outfit or look passes the Main hand);
 *  without it, the one hand the edit put an item on stays. Returns the message about what came off, which is shown unless
 *  `quiet`. `keepRedo`: a change the person did not make (a draft saving itself) leaves their Redo as it is. */
export function commit(
	label: Message,
	fn: () => void,
	o: { keepHand?: string; quiet?: boolean; keepRedo?: boolean } = {}
): Message | undefined {
	if (!store.project) return;
	const step = { label, snap: snap() };
	if (!o.keepRedo) clearRedo(doc.id);
	const before = { ...doc.items };
	fn();
	doc.undo = [...doc.undo.slice(-99), { ...step, from: slotsNow(), rulesFrom: rulesNow() }];
	const changed = Object.keys(doc.items).filter(
		(s) =>
			handSide(store.project!.manifest, s) &&
			doc.items[s] &&
			(doc.items[s] ?? null) !== (before[s] ?? null)
	);
	const hands = settleHands(
		store.project.manifest,
		doc.items,
		o.keepHand ?? (changed.length === 1 ? changed[0] : undefined)
	);
	for (const slot of changed) displaceSharedPreviews(slot, doc.items);
	let note: Message | undefined;
	if (hands.removed) {
		doc.items = hands.items;
		const removed = hands.removedItems ?? [hands.removed],
			names = removed.map((it) => it.name).join(', ');
		note =
			removed.length === 1 && twoHanded(store.project.manifest, hands.removed)
				? message('state.tookOffTwoHanded', { names })
				: message('state.tookOffForTwoHanded', { names, name: hands.by!.name });
		if (!o.quiet) toast(note);
	}
	for (const slot of Object.keys(sharedPreviews.slots))
		if ((doc.items[slot] ?? null) !== (before[slot] ?? null)) discardSharedPreview(slot);
	// a saved item put on or taken off a slot replaces the draft worn there
	for (const slot of Object.keys(doc.drafts))
		if ((doc.items[slot] ?? null) !== (before[slot] ?? null)) delete doc.drafts[slot];
	bump();
	save();
	return note;
}
/** Manifest edits are in place; a new top-level object lets every `$derived(store.project.manifest)` see the change. */
function bump() {
	const p = store.project!;
	store.project = { ...p, manifest: { ...p.manifest } };
	doc.rev++;
}
/** A delete is undone by its recovery entry, not by a dress snapshot: it is the last step, so every older step is only
 *  reachable after the thing is back. Redo is cleared rather than replaying a deletion. */
export async function undo(onApplied?: () => void) {
	const e = doc.undo.at(-1);
	if (!e || waitForStep()) return;
	if (e.trash) {
		const id = doc.id;
		// The step stays on its stack while the restore runs; a restore drops it (dropTrashSteps), a refusal keeps it.
		await whileStepping(async () => {
			if (await restoreDeleted(e.trash!)) {
				historyOf(id).redo = [];
				onApplied?.();
			}
		});
		return;
	}
	if (e.edit) return applyEdit(e, false, onApplied);
	const back = snap();
	doc.undo = doc.undo.slice(0, -1);
	restore(e);
	doc.redo = [...doc.redo, { label: e.label, snap: back, from: slotsNow(), rulesFrom: rulesNow() }];
	onApplied?.();
}
export async function redo(onApplied?: () => void) {
	const e = doc.redo.at(-1);
	if (!e || waitForStep()) return;
	if (e.edit) return applyEdit(e, true, onApplied);
	if (!e.snap) return;
	const back = snap();
	doc.redo = doc.redo.slice(0, -1);
	restore(e);
	doc.undo = [...doc.undo, { label: e.label, snap: back, from: slotsNow(), rulesFrom: rulesNow() }];
	onApplied?.();
}
/** A step that writes the saved record is running: the next Undo or Redo waits for it instead of overtaking it. */
let stepping = false;
export const historyBusy = () => stepping;
/** True, and says so, while a step is still being written: a write that never finishes must not leave Undo silently dead. */
function waitForStep() {
	if (stepping) toast(message('history.busy'), { tone: 'warning' });
	return stepping;
}
/** Refusals that never pass: the character, item or target the step names changed or is gone. Anything else (busy work,
 *  drafts, a storage error) may pass later. */
const STEP_GONE = new Set([
	'history.changed',
	'wardrobe.itemMoveChanged',
	'directionsSheet.characterUnavailable',
	'renameSheet.itemMissing',
	'renameSheet.moveMissing'
]);
/** Run a step's write. A step refused for good is dropped (`drop`), so the older steps behind it stay reachable, and the
 *  notice says it was removed; any other failure keeps it where it was. */
async function whileStepping(run: () => Promise<void>, drop?: () => void) {
	stepping = true;
	try {
		await run();
	} catch (error) {
		const gone = !!drop && error instanceof LocalizedError && STEP_GONE.has(error.translation.key);
		if (gone) drop();
		toast(gone ? message('history.changed') : (errorTranslation(error) ?? errorMessage(error)), {
			tone: 'danger',
			report: gone ? false : undefined,
			error
		});
	} finally {
		stepping = false;
	}
}
/** The history holds a state proxy of a step: its function is the same object, so it identifies the step. */
const sameStep = (a: UndoStep) => (b: UndoStep) => b.edit === a.edit;
const without = (id: string, stack: 'undo' | 'redo', e: UndoStep) => () => {
	const history = historyOf(id);
	history[stack] = history[stack].filter((s) => !sameStep(e)(s));
};
/** Redo stacks a new action of the person cleared, per character: counted, since other updates (a background wear, a Trash
 *  entry leaving) replace the arrays too without clearing anything. */
const redoClears = new Map<string, number>();
function clearRedo(id: string) {
	historyOf(id).redo = [];
	redoClears.set(id, (redoClears.get(id) ?? 0) + 1);
}
/** Undo (or redo) a saved-record step. It stays on its stack while its write runs and moves to the other stack only once
 *  the write lands, so a write that fails or never finishes never loses it. A finished Redo always rejoins Undo; a finished
 *  Undo joins Redo unless a new action cleared Redo meanwhile. The history is the character's own, also when another
 *  character was opened meanwhile. */
function applyEdit(e: UndoStep, redoing: boolean, onApplied?: () => void) {
	const id = doc.id,
		[from, to] = redoing ? (['redo', 'undo'] as const) : (['undo', 'redo'] as const),
		clears = redoClears.get(id) ?? 0;
	return whileStepping(
		async () => {
			if ((await e.edit!(redoing)) === false) return;
			without(id, from, e)();
			const history = historyOf(id);
			if (redoing || (redoClears.get(id) ?? 0) === clears) history[to] = [...history[to], e];
			onApplied?.();
		},
		without(id, from, e)
	);
}
/** A notice's Undo: exactly the change it announced, even when newer steps followed it, since a saved-record step never
 *  depends on them (each checks the record itself). It leaves the history, as a delete restored from Trash does. */
export async function undoStep(projectId: string, step: UndoStep) {
	const undos = historyOf(projectId).undo,
		at = undos.findIndex(sameStep(step));
	if (at < 0) {
		toast(message('history.notInHistory'));
		return;
	}
	if (waitForStep()) return;
	if (projectId === doc.id && at === undos.length - 1) return undo();
	await whileStepping(
		async () => {
			if ((await step.edit!(false)) !== false) without(projectId, 'undo', step)();
		},
		without(projectId, 'undo', step)
	);
}
/** Add a step to a character's history (the open one's, or the one kept for another). */
function pushStep(projectId: string, step: UndoStep) {
	clearRedo(projectId);
	const history = historyOf(projectId);
	history.undo = [...history.undo.slice(-99), step];
}
/** Add a delete to the history: one step whose Undo restores exactly the entry the delete wrote. */
/** An outfit's Trash and restore are not dress steps: every step of that character's history is made to agree, so Undo
 *  or Redo never brings back an outfit in the Trash or drops one restored from it. */
export function syncOutfitSteps(projectId: string, presetId: string, restored?: Preset) {
	const history = projectId === doc.id ? doc : histories.get(projectId);
	for (const step of history ? [...history.undo, ...history.redo] : []) {
		if (!step.snap) continue;
		const d = JSON.parse(step.snap) as DressState,
			others = d.presets.filter((preset) => preset.id !== presetId);
		d.presets = restored ? [...others, structuredClone(restored)] : others;
		step.snap = JSON.stringify(d);
	}
}
export function pushRecovery(label: Message, trash: string) {
	if (!store.project) return;
	pushStep(doc.id, { label, trash, from: slotsNow() });
}

// ---- artwork steps: a free edit of saved artwork (frame, directions, Fix frames, item colors) undone by writing back the
// record it replaced ----
/** Parts of a saved character that dressing, renames and the move description change without touching its artwork. An
 *  artwork step compares everything else, and keeps each of these as it is now unless it still matches the step's other
 *  side (then it changes with the step). */
type Part = { get: (r: StoredProject) => unknown; set: (r: StoredProject, value: unknown) => void };
const field = <K extends string>(
	of: (r: StoredProject) => Partial<Record<K, unknown>> | undefined,
	key: K
): Part => ({
	get: (r) => of(r)?.[key],
	set: (r, value) => {
		const target = of(r);
		if (!target) return;
		if (value === undefined) delete target[key];
		else target[key] = value;
	}
});
const manifestOf = (r: StoredProject) => r.manifest as unknown as Record<string, unknown>;
function liveParts(r: StoredProject): Part[] {
	const itemOf = (id: string) => (x: StoredProject) =>
			x.manifest.items.find((it) => it.id === id) as unknown as Record<string, unknown> | undefined,
		moveOf = (id: string) => (x: StoredProject) =>
			x.manifest.rig.animations.find((a) => a.id === id) as unknown as
				Record<string, unknown> | undefined;
	return [
		field((x) => x as unknown as Record<string, unknown>, 'dress'),
		field((x) => x as unknown as Record<string, unknown>, 'savedAt'),
		field((x) => x.character, 'looks'),
		field((x) => x.manifest.rig, 'mountSeatOffsets'),
		field((x) => x.manifest.rig, 'mount'),
		...(['name', 'exportId', 'presets', 'materials', 'slots', 'play'] as const).map((key) =>
			field(manifestOf, key)
		),
		...r.manifest.items.flatMap((it) =>
			(['name', 'exportId', 'hides', 'untucks', 'follow', 'keepInHand', 'materials'] as const).map(
				(key) => field(itemOf(it.id), key)
			)
		),
		...r.manifest.rig.animations.flatMap((a) =>
			(['name', 'exportId'] as const).map((key) => field(moveOf(a.id), key))
		)
	];
}
/** The record without its live parts: what an artwork step must find unchanged before it writes. */
function artworkOf(r: StoredProject): string {
	const out = structuredClone(r);
	for (const part of liveParts(r)) part.set(out, undefined);
	return stableStringify(out);
}
/** `target` (one side of a step) with the live parts that changed since `expect` (its other side) taken from `current`. */
function withLiveParts(target: StoredProject, expect: StoredProject, current: StoredProject) {
	const out = structuredClone(target);
	for (const part of liveParts(current))
		if (stableStringify(part.get(current)) !== stableStringify(part.get(expect)))
			part.set(out, structuredClone(part.get(current)));
	// Slots edited since keep those edits, yet hold the per-direction layer order too: the overrides of directions this step
	// brings back (removing a direction dropped them) come back with it, and those of directions it removes go.
	if (stableStringify(current.manifest.slots) !== stableStringify(expect.manifest.slots)) {
		const had = new Set(expect.manifest.rig.directions.map((d) => d.id)),
			returning = (slot: Slot) =>
				(target.manifest.slots.find((x) => x.id === slot.id)?.zOverrides ?? []).filter(
					(o) => o.dir && !had.has(o.dir)
				);
		out.manifest.slots = retainSlotDirections(
			current.manifest.slots.map((slot) => {
				const back = returning(slot);
				return structuredClone(
					back.length ? { ...slot, zOverrides: [...(slot.zOverrides ?? []), ...back] } : slot
				);
			}),
			target.manifest.rig.directions
		);
	}
	out.savedAt = new Date().toISOString();
	return out;
}
/** A history step found the saved record changed in a way it cannot safely reverse: it is dropped (whileStepping). */
const historyChanged = () =>
	new LocalizedError(
		'This step was removed from the history: the character changed since, so it can no longer be undone or redone.',
		'history.changed'
	);
type ArtworkAction =
	| 'change the frame of'
	| 'change directions for'
	| 'replace body frames of'
	| 'calibrate'
	| 'restore';
/** Why the edit `action` names cannot be written again now: the same checks as the edit itself. */
const artworkBlocked = (action: ArtworkAction, id: string) =>
	action === 'change the frame of'
		? frameEditsBlocked(id)
		: action === 'change directions for'
			? directionEditsBlocked(id)
			: characterEditBlocked('fix frames of', id);
/** A free artwork edit as one step, made before the edit's save writes (both records are known then). `before` and `after`
 *  are the record around the edit. `action`: the edit replaces the whole character while it is idle, so its undo does too;
 *  without it only item `itemId` (or the items `itemIds`) change, and only they are written back. The artwork only one
 *  side uses is copied now, in parallel: the stored record still holds the before side, so no cleanup can have swept it,
 *  and `written` holds the new images the save stores. Undefined when some of it is not stored: the edit is then saved
 *  without a step (recordArtworkStep says so). */
export async function prepareArtworkStep(
	o: {
		projectId: string;
		label: Message;
		before: StoredProject;
		after: StoredProject;
		action?: ArtworkAction;
		itemId?: string;
		itemIds?: readonly string[];
	},
	written: ReadonlyMap<string, Blob>
): Promise<UndoStep | undefined> {
	const { projectId, before, after, action } = o,
		itemIds = new Set(o.itemIds ?? (o.itemId ? [o.itemId] : []));
	// The artwork itself, not every hash-like string (a body hash or rig version names no stored image).
	const refs = (r: StoredProject) =>
			new Set([
				...[...artworkRefs(r.manifest)].flatMap(([hash]) =>
					typeof hash === 'string' && hash.startsWith('sha256:') ? [hash.slice(7)] : []
				),
				...[...lookArtworkRefs(r)].map(([hash]) => hash)
			]),
		a = refs(before),
		b = refs(after),
		keys = [...a, ...b].filter((key) => a.has(key) !== b.has(key));
	const found = await Promise.all(
		keys.map(
			async (key) =>
				written.get(key) ??
				(await db.getBlob(key).catch((error: unknown) => {
					console.error('undo step artwork', error);
					return undefined;
				}))
		)
	);
	if (found.some((blob) => !blob)) return;
	const blobs = new Map(keys.map((key, i) => [key, found[i]!]));
	return {
		label: o.label,
		edit: async (redo) => {
			const [expect, target] = redo ? [before, after] : [after, before];
			const blocked = action && artworkBlocked(action, projectId);
			if (blocked) throw blocked;
			await flushSave();
			if (action) {
				const current = db.asLoaded(await db.get<StoredProject>('projects', projectId));
				if (!current?.manifest || artworkOf(current) !== artworkOf(expect)) throw historyChanged();
				const blocked = artworkBlocked(action, projectId);
				if (blocked) throw blocked;
				await duringCharacterEdit(async () => {
					const replacement = withLiveParts(target, expect, current);
					if (action === 'calibrate') {
						const restored = await restoreFrameEdit(current, replacement, blobs);
						if (restored === 'active-work') throw standingSaveHeld();
						if (restored === 'conflict') throw historyChanged();
					} else await db.saveIdleCharacter(current, replacement, blobs, action);
				});
			} else
				await db.updateCharacter<StoredProject>(projectId, blobs, (stored) => {
					const current = db.asLoaded(stored);
					if (
						!current ||
						current.manifest.items.filter((it) => itemIds.has(it.id)).length !== itemIds.size
					)
						throw historyChanged();
					// Only these items are compared and written: everything else stays as it is now. In id order, since saving an
					// item moves it to the end of the list.
					const only = (r: StoredProject) => ({
						...current,
						manifest: {
							...current.manifest,
							items: r.manifest.items
								.filter((it) => itemIds.has(it.id))
								.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
						}
					});
					if (artworkOf(only(current)) !== artworkOf(only(expect))) throw historyChanged();
					const next = new Map(
						withLiveParts(only(target), only(expect), only(current)).manifest.items.map((it) => [
							it.id,
							it
						])
					);
					if (next.size !== itemIds.size) throw historyChanged();
					current.manifest.items = current.manifest.items.map((it) => next.get(it.id) ?? it);
					current.savedAt = new Date().toISOString();
					return current;
				});
			await refreshCharacterDirections(projectId);
		}
	};
}
/** Once an artwork edit's save landed, and before anything reloads, so Undo offers it at once: add its step, or say the
 *  change was saved without one. */
export function recordArtworkStep(projectId: string, step: UndoStep | undefined) {
	if (step) pushStep(projectId, step);
	else toast(message('history.notRecorded'), { tone: 'warning' });
}

let saveT: ReturnType<typeof setTimeout> | undefined;
let pendingSave: (() => Promise<void>) | null = null;
let saving: Promise<void> = Promise.resolve();
export async function flushSave() {
	clearTimeout(saveT);
	const pending = pendingSave;
	pendingSave = null;
	if (pending) saving = saving.then(pending);
	await saving;
}

/** Saves pending edits before a change that reads the character back, and stops while they could not be saved: rereading
 *  it would lose them. */
async function flushEdits() {
	// A failed autosave leaves nothing scheduled: this is the retry its message asks for.
	if (edits !== savedEdits && !pendingSave) save();
	const wanted = edits;
	let awaited: Promise<void>;
	do {
		const flushed = flushSave();
		awaited = saving;
		await flushed;
		// Edits made during a save count as saved with the next one, which its timer may have started already.
	} while (savedEdits < wanted && (pendingSave || saving !== awaited));
	if (savedEdits < wanted)
		throw new LocalizedError(
			'Your latest changes could not be saved. Resolve the storage error, then try again.',
			'history.saveFailed'
		);
}

export async function prepareWorkspaceExport() {
	await flushSave();
	if (edits !== savedEdits)
		throw new LocalizedError(
			'The latest changes could not be saved. Save them before exporting.',
			'state.theLatestChangesCouldNotBeSaved'
		);
}

export const hasUnsavedCharacterEdits = () => !!pendingSave || edits !== savedEdits;
export const characterEditRevision = () => edits;

export async function refreshRestoredLibrary() {
	identityChannel?.postMessage({ libraryRestored: true });
	await refreshProjects();
}
/** The last saved slot definitions, outfits, item rules and current outfit this view continues from. */
let dressBase:
	| ({ id: string } & Pick<DressState, 'slots' | 'presets' | 'rules' | 'materials'> & {
				current: Outfit;
			})
	| null = null;
/** Bring a saved outfit into the live one: a quiet reload or a landed save keeps the outfit in view, but a slot or color it
 *  had not changed since `seen` (what that view last read or saved) may have been replaced by a pull, a restore or another
 *  tab. Drafts are a display-only overlay and keep their place over the saved outfit. */
function adoptOutfit(
	theirs: Pick<Preset, 'items' | 'variants'>,
	seen: Pick<Preset, 'items' | 'variants'>
) {
	for (const slot of new Set([...Object.keys(seen.items), ...Object.keys(theirs.items)])) {
		if ((doc.items[slot] ?? null) !== (seen.items[slot] ?? null)) continue;
		doc.items[slot] = theirs.items[slot] ?? null;
	}
	for (const id of new Set([...Object.keys(seen.variants), ...Object.keys(theirs.variants)])) {
		if ((doc.variants[id] ?? null) !== (seen.variants[id] ?? null)) continue;
		const value = theirs.variants[id];
		if (value) doc.variants[id] = value;
		else delete doc.variants[id];
	}
}
/** Save the view's edits over the latest record, then bring its changes into the view alongside newer local edits. */
async function saveSlotsAndDress(id: string, m: Manifest, cur: Outfit) {
	// The view's slots now: a save that finished after this one was scheduled may have brought in others' changes.
	const here = doc.id === id && store.project ? store.project.manifest : m,
		mine = structuredClone(here.slots),
		baseline = dressBase?.id === id ? dressBase : undefined,
		base = baseline?.slots ?? mine,
		minePresets = structuredClone(here.presets),
		mineMaterials = structuredClone(m.materials);
	const keep = new Set(gens.filter((g) => g.draft.rigId === id).map((g) => g.input.slot));
	if (base.some((s) => !mine.some((x) => x.id === s.id))) {
		// A removal (an undone or deleted empty category) also spares slots that attempts saved by other tabs use. Unreadable:
		// the category stays (and comes back into view) rather than risk leaving an attempt without its definition.
		try {
			for (const g of await readGens()) if (g.draft.rigId === id) keep.add(g.input.slot);
		} catch (e) {
			console.error('saved item attempts', e);
			for (const s of base) keep.add(s.id);
		}
	}
	const mineRules = structuredClone(itemRules(m.items));
	const saved = await saveDress(id, { ...m, slots: mine, presets: minePresets }, cur, {
		base,
		keep,
		presets: baseline?.presets,
		rules: baseline?.rules ?? mineRules,
		current: baseline?.current,
		materials: baseline?.materials
	});
	if (doc.id !== id || !store.project) return;
	const live = store.project.manifest,
		next = mergeSlotEdits(mine, live.slots, saved.slots, busySlots(live)),
		presets = mergePresetEdits(minePresets, live.presets, saved.presets),
		owners = new Set(live.items.map((item) => item.id)),
		savedMaterials = saved.materials.filter((mat) => owners.has(mat.owner)),
		materials = mergeMaterialEdits(mineMaterials, live.materials, savedMaterials),
		liveRules = itemRules(live.items),
		pendingRules = ruleEdits(mineRules, liveRules);
	applyItemRules(live.items, next, saved.rules);
	// A follower may still show an item's old category. Track the rules as applied to this view
	// so filtering out its own category never becomes an edit on the next save.
	const savedRules = Object.fromEntries(
		Object.entries(itemRules(live.items)).filter(([id]) => Object.hasOwn(saved.rules, id))
	);
	dressBase = { id, ...saved, materials: savedMaterials, rules: { ...mineRules, ...savedRules } };
	// Take back the saved slot and color values this view left unchanged (a pull, restore or another tab may have replaced
	// them): the view then shows what is saved, and its next autosave never writes the stale values back.
	adoptOutfit(saved.current, cur);
	applyItemRules(live.items, next, pendingRules);
	if (
		stableStringify(liveRules) !== stableStringify(itemRules(live.items)) ||
		stableStringify(next) !== stableStringify(live.slots) ||
		stableStringify(presets) !== stableStringify(live.presets) ||
		stableStringify(materials) !== stableStringify(live.materials)
	) {
		applyDress(live, { ...dressOf(live), slots: next, presets, materials });
		bump();
	}
}
let edits = 0,
	savedEdits = 0;
/** The open demo whose saved outfits could not be read: its edits stay in memory, never saved over the unread record. */
let dressUnread = '';
function save() {
	clearTimeout(saveT);
	const id = doc.id,
		m = store.project?.manifest;
	if (!m || dressUnread === id) return;
	const n = ++edits;
	// Both maps contain only strings or null, so a shallow copy detaches the outfit from the live view.
	const snapshot = () => ({ items: { ...doc.items }, variants: { ...doc.variants } });
	const scheduled = snapshot();
	pendingSave = async () => {
		// An earlier queued save may have adopted cloud changes since this one was scheduled.
		const manifest = doc.id === id ? (store.project?.manifest ?? m) : m;
		const cur = doc.id === id ? snapshot() : scheduled;
		storeVariants(manifest, cur.variants);
		try {
			await saveSlotsAndDress(id, manifest, cur);
			announceContentSave(id);
			doc.saved = Date.now();
			if (n === edits) {
				savedEdits = n;
				lsSet(unsavedDressKey(id), null);
			}
		} catch (e) {
			console.error('autosave', e);
			toast(message('state.couldNotSaveReason', { reason: errorMessage(e) }), {
				error: e,
				tone: 'danger'
			});
		}
	};
	saveT = setTimeout(() => void flushSave(), 400);
}

// IndexedDB writes started while a page unloads may never finish, so the unsaved dress state (the undo snapshot: outfit,
// colors, saved outfits, layer order, item rules) also goes to localStorage (synchronous) until a save lands; openProject
// re-applies it with applyDress and saves it.
function keepUnsaved() {
	// While another character loads, doc and store.project still describe this one, so its snapshot stays consistent.
	if (edits === savedEdits || !doc.id || !store.project) return;
	try {
		const base = dressBase?.id === doc.id ? dressBase : undefined;
		lsSet(
			unsavedDressKey(doc.id),
			JSON.stringify({
				...JSON.parse(snap()),
				slotBase: base?.slots,
				presetBase: base?.presets,
				ruleBase: base?.rules,
				outfitBase: base?.current,
				materialBase: base?.materials
			})
		);
	} catch (e) {
		console.error('unsaved snapshot', e);
	}
}
function takeUnsaved(
	id: string,
	m: Manifest
): { current: Pick<Preset, 'items' | 'variants'>; base?: Outfit } | null {
	const key = unsavedDressKey(id),
		raw = lsGet(key);
	if (raw === null) return null;
	const discard = () => {
		// Another tab may have written a new snapshot while this one was opening.
		if (lsGet(key) === raw) lsSet(key, null);
		return null;
	};
	let d:
		| (DressSnapshot & {
				slotBase?: Slot[];
				presetBase?: Preset[];
				ruleBase?: DressState['rules'];
				outfitBase?: Outfit;
				materialBase?: DressState['materials'];
		  })
		| null;
	try {
		d = JSON.parse(raw);
	} catch {
		return discard();
	}
	// Validate before applyDress changes the manifest in place.
	const obj = (v: unknown): v is Record<string, unknown> =>
			typeof v === 'object' && v !== null && !Array.isArray(v),
		ids = (v: unknown) =>
			Array.isArray(v) && v.every((entry) => obj(entry) && typeof entry.id === 'string'),
		preset = (v: unknown) => obj(v) && obj(v.items) && obj(v.variants),
		rulesValid = (v: unknown) =>
			obj(v) &&
			Object.values(v).every(
				(rule) =>
					obj(rule) &&
					(!Object.hasOwn(rule, 'hides') || rule.hides === null || Array.isArray(rule.hides)) &&
					(!Object.hasOwn(rule, 'untucks') ||
						rule.untucks === null ||
						(Array.isArray(rule.untucks) &&
							rule.untucks.every((slot) => typeof slot === 'string'))) &&
					(!Object.hasOwn(rule, 'follow') ||
						rule.follow === null ||
						['off', 'move', 'turn'].includes(rule.follow as string)) &&
					(!Object.hasOwn(rule, 'keepInHand') ||
						rule.keepInHand === null ||
						rule.keepInHand === true)
			),
		current = d?.current;
	if (
		d?.format !== CURRENT_FORMAT ||
		!current ||
		!preset(current) ||
		!Array.isArray(d.itemIds) ||
		!Array.isArray(d.materials) ||
		!d.materials.every((mat) => obj(mat) && typeof mat.owner === 'string') ||
		!ids(d.presets) ||
		!d.presets.every(preset) ||
		!ids(d.slots) ||
		(d.slotBase != null && !ids(d.slotBase)) ||
		(d.presetBase != null && (!ids(d.presetBase) || !d.presetBase.every(preset))) ||
		(d.rules != null && !rulesValid(d.rules)) ||
		(d.ruleBase != null && !rulesValid(d.ruleBase)) ||
		(d.outfitBase != null && !preset(d.outfitBase)) ||
		(d.materialBase != null && !ids(d.materialBase))
	)
		return discard();
	try {
		// Only the slot changes the unsaved view made are carried onto the saved ones (none without its starting point).
		const keep = new Set([
			...m.items.map((it) => it.slot),
			...gens.filter((g) => g.draft.rigId === id).map((g) => g.input.slot)
		]);
		const slots = d.slotBase ? mergeSlotEdits(d.slotBase, d.slots, m.slots, keep) : m.slots;
		// Likewise only its outfit changes: an outfit moved to the Trash or restored since stays that way.
		const presets = d.presetBase ? mergePresetEdits(d.presetBase, d.presets, m.presets) : m.presets;
		const rules =
			d.ruleBase && d.rules ? replayRuleEdits(m.items, d.ruleBase, d.rules, d.ruleSlots) : {};
		const materials = d.materialBase
			? mergeMaterialEdits(d.materialBase, d.materials, m.materials)
			: m.materials;
		applyDress(m, { ...d, slots, presets, rules, materials });
		// An item deleted since (another tab) is dropped rather than worn as a dangling id.
		return {
			current: {
				items: Object.fromEntries(
					Object.entries(current.items).filter(
						([, it]) => it == null || m.items.some((i) => i.id === it)
					)
				),
				variants: { ...current.variants }
			},
			base: d.outfitBase
		};
	} catch (error) {
		console.error('restore unsaved snapshot', error);
		return null;
	}
}

/** Blocks that unfinished generation work causes, which openPendingWork can show. */
const WORK_BLOCKS = new Set([
	'state.finishBeforeCharacterRemoval',
	'state.finishBeforeMoveRemoval',
	'state.finishBeforeDirectionRemoval',
	'directionsSheet.waitForGeneration',
	'directionsSheet.resolveDrafts',
	'moveRemoval.resolveDrafts',
	'state.finishBeforeFrameChange',
	'adjustFrame.errors.resolveDrafts',
	'state.finishBeforeMoveImport',
	'moveImport.errors.resolveDrafts'
]);
export const blockedByWork = (reason: LocalizedError | '') =>
	!!reason && WORK_BLOCKS.has(reason.translation.key);
const DELETE_GENERATION_BLOCK = new LocalizedError(
	'Finish or dismiss pending generation work before moving a character to the Trash.',
	'state.finishBeforeCharacterRemoval'
);

let characterJobsPending = $state(false),
	characterJobsInOtherTab = $state(false),
	queueLedgerRecovering = $state(false),
	queueRecoveryFailed = $state(false);

export function editRecoveryBlock() {
	if (
		takeOverFailed ||
		draftRecoveryFailed ||
		queueRecoveryFailed ||
		(!workspaceCopy && studioStartup === 'failed')
	)
		return 'state.update.loadFailed';
	if (takeOverRunning || queueLedgerRecovering || (!workspaceCopy && studioStartup === 'loading'))
		return 'tabGuidance.checking';
	return '';
}

function reportEditRecovery(): boolean {
	const recovery = editRecoveryBlock();
	if (!recovery) return false;
	toast(message(recovery), { tone: 'warning', report: false });
	return true;
}

/** Running work can write to any character, so it holds them all. Stopped work waits for the user and holds only its own
 *  character: a failed move or setup must not lock every other character until it is found and dismissed. */
/** `stoppedMove`: Frame size chosen from this character's stopped move review, which waits for the resize and continues on
 *  it; any other held or queued work still holds. */
function workHolds(id: string, stoppedMove = false) {
	return (
		characterJobsPending ||
		moveReviewPublishing ||
		gens.some((g) => g.phase === 'running') ||
		settling.size > 0 ||
		creates.some(
			(run) => !run.projectId && (run.running || !run.error || run.spec.projectId === id)
		) ||
		(heldMove() &&
			(moveRunning ||
				moving.resolvingRepair ||
				(!moving.error && !moving.repairReview) ||
				(moving.projectId === id && !(stoppedMove && !moving.repairReview)))) ||
		moving.queued.some((queued) => queued.projectId === id) ||
		(moving.queued.length > 0 && !heldMove()) ||
		(heldSetup() && (!settingUp.error || settingUp.spec?.projectId === id))
	);
}
/** Deleting a project never cancels paid jobs or removes shared cell blobs. */
function characterEditBlocked(
	action:
		| 'delete'
		| 'delete move'
		| 'change directions for'
		| 'fix frames of'
		| 'change the frame of'
		| 'import moves into'
		| 'change the PixelLab link for',
	id: string,
	stoppedMove = false
): LocalizedError | '' {
	if (doc.loading || opening)
		return new LocalizedError(
			'Wait for the character to finish loading.',
			'state.waitForCharacter'
		);
	const recovery = editRecoveryBlock();
	if (recovery)
		return new LocalizedError(
			recovery === 'tabGuidance.checking'
				? 'Checking for saved work in this tab.'
				: 'PixelDoll could not finish loading your saved work.',
			recovery
		);
	if (characterJobsInOtherTab)
		return action === 'delete move'
			? new LocalizedError(
					'Manage moves in the other PixelDoll tab, or close it first.',
					'state.manageMovesInOtherTab'
				)
			: new LocalizedError(
					'Manage characters in the other PixelDoll tab, or close it first.',
					'state.manageCharactersInOtherTab'
				);
	if (workHolds(id, stoppedMove))
		return action === 'delete'
			? DELETE_GENERATION_BLOCK
			: action === 'delete move'
				? new LocalizedError(
						'Finish or dismiss pending generation work before moving a move to the Trash.',
						'state.finishBeforeMoveRemoval'
					)
				: action === 'fix frames of'
					? new LocalizedError(
							'Wait for the current generation work to finish before fixing frames.',
							'state.finishBeforeFixFrames'
						)
					: action === 'change the frame of'
						? new LocalizedError(
								'Finish or dismiss pending generation work before adjusting the frame.',
								'state.finishBeforeFrameChange'
							)
						: action === 'import moves into'
							? new LocalizedError(
									'Finish or dismiss pending generation work before importing moves.',
									'state.finishBeforeMoveImport'
								)
							: action === 'change the PixelLab link for'
								? pixelLabLinkBusy()
								: new LocalizedError(
										'Finish or dismiss pending generation work before changing directions.',
										'state.finishBeforeDirectionRemoval'
									);
	return '';
}

const pixelLabLinkBusy = () =>
	new LocalizedError(
		'Finish pending generation before changing the PixelLab link.',
		'setup.pixelLabLinkBusy'
	);

export function pixelLabLinkBlocked(id: string) {
	return (
		characterEditBlocked('change the PixelLab link for', id) ||
		(paidStates ? pixelLabLinkBusy() : '')
	);
}

export function deletionBlocked(
	id = doc.id,
	kind: 'character' | 'move' = 'character'
): LocalizedError | '' {
	return id.startsWith('fixture:')
		? new LocalizedError('The bundled demo can’t be moved to the Trash.', 'deleteSheet.demo')
		: characterEditBlocked(kind === 'character' ? 'delete' : 'delete move', id);
}

export function directionEditsBlocked(id: string): LocalizedError | '' {
	if (!id.startsWith('rig-'))
		return new LocalizedError('Only saved characters can be edited.', 'directionsSheet.savedOnly');
	return (
		characterEditBlocked('change directions for', id) ||
		(!generationSettled()
			? new LocalizedError(
					'Wait for the current generation work to finish.',
					'directionsSheet.waitForGeneration'
				)
			: '') ||
		(gens.some((gen) => gen.draft.rigId === id && !gen.draft.acceptedAt)
			? new LocalizedError(
					'Keep or discard this character’s newly made items before changing directions.',
					'directionsSheet.resolveDrafts'
				)
			: '')
	);
}
/** Why Frame size cannot change this character now, or ''. A stopped move of this character may wait for it (`stoppedMove`). */
export function frameEditsBlocked(id: string, stoppedMove = false): LocalizedError | '' {
	if (!id.startsWith('rig-'))
		return new LocalizedError('Only saved characters can be edited.', 'directionsSheet.savedOnly');
	return (
		characterEditBlocked('change the frame of', id, stoppedMove) ||
		(!generationSettled()
			? new LocalizedError(
					'Wait for the current generation work to finish.',
					'directionsSheet.waitForGeneration'
				)
			: '') ||
		(gens.some((gen) => gen.draft.rigId === id && !gen.draft.acceptedAt)
			? new LocalizedError(
					'Keep or discard this character’s newly made items before adjusting the frame.',
					'adjustFrame.errors.resolveDrafts'
				)
			: '') ||
		(doc.id === id ? moveReviewHold(store.moveReviews) : '')
	);
}
/** A staged move review was drawn on the current frame: a resize or move would change every direction under it, so it is
 *  saved or discarded first instead of being left behind with frames that no longer fit. */
function moveReviewHold(reviews: StoredProject['moveReviews']): LocalizedError | '' {
	return Object.keys(reviews ?? {}).length
		? new LocalizedError(
				'Save or discard the move waiting for review before adjusting the frame.',
				'adjustFrame.errors.reviewOpen'
			)
		: '';
}
/** Adjust frame: move the whole character up or down and change its frame (free and lossless), as one history step that
 *  its notice's Undo also reverses. `stoppedMove`: chosen from this character's stopped move review, which continues on the
 *  result. `crop`: the user reviewed and confirmed the artwork this cuts off (lib/rig/reframe.ts frameClips); it is saved
 *  only with its undo step. */
export async function adjustCharacter(
	id: string,
	change: FrameChange,
	{
		stoppedMove = false,
		quiet = false,
		expect,
		continuing,
		crop = false
	}: {
		stoppedMove?: boolean;
		quiet?: boolean;
		expect?: StoredProject;
		continuing?: MoveSpec;
		crop?: boolean;
	} = {}
): Promise<void> {
	const blocked = () => {
		const reason = frameEditsBlocked(id, stoppedMove);
		if (reason) throw reason;
	};
	blocked();
	await flushSave();
	const { rec, project } = await loadProject(id);
	if (expect && stableStringify(expect) !== stableStringify(rec))
		throw new LocalizedError(
			'This character changed. Reopen Adjust frame to review the latest version.',
			'adjustFrame.errors.changed'
		);
	const reviewing = moveReviewHold(rec.moveReviews);
	if (reviewing) throw reviewing;
	if (Object.keys(rec.appearanceEdits ?? {}).length) throw appearanceReviewHold();
	if (stateAttempts(rec).length)
		throw new LocalizedError(
			'Save or discard the pending State before adjusting the frame.',
			'adjustFrame.errors.statePending'
		);
	const before = rec.manifest.rig.cell.w;
	const { record: next, newImages } = await reframeCharacter(
		rec,
		project.images,
		change,
		readStoredImage,
		{ crop }
	);
	retainShopDirectionSource(next.itemVariations, rec);
	const blobs = await pngBlobs(newImages);
	const step = await prepareArtworkStep(
		{
			projectId: id,
			label: message('adjustFrame.title'),
			before: rec,
			after: next,
			action: 'change the frame of'
		},
		blobs
	);
	if (crop && !step)
		throw new LocalizedError(
			'This crop cannot be undone right now, so nothing was cut.',
			'adjustFrame.errors.cropUndo'
		);
	if (continuing) await (await createFlow()).assertReframedMoveReplay(next, continuing);
	blocked();
	await duringCharacterEdit(() =>
		db.saveIdleCharacter(rec, next, blobs, 'change the frame of', stoppedMove)
	);
	recordArtworkStep(id, step);
	await refreshCharacterDirections(id);
	// Without a step, its notice already said the change was saved but cannot be undone.
	if (quiet || !step) return;
	toast(
		[
			message('adjustFrame.saved', { change: frameChangeText(before, change) }),
			message('common.undo')
		],
		{ tone: 'success', duration: 10000, action: () => void undoStep(id, step) }
	);
}
/** Make room for moves (lib/rig/reframe.ts makeRoom) and save it like Adjust frame; says why when nothing can or need change. */
export async function makeRoomFor(id: string, starts: Sha256[] = []): Promise<void> {
	await flushSave();
	const { rec, project } = await loadProject(id);
	const facts = await frameFacts(rec, project.images, readStoredImage);
	if (starts.length) {
		const views = starts.flatMap((hash) => {
			const image = project.images.get(hash);
			return image ? [image] : [];
		});
		facts.room = standingRoom(views, facts.size) ?? facts.room;
	}
	const plan = makeRoom(facts);
	if (plan.limit)
		throw new LocalizedError(
			`Even a ${plan.size} px frame cannot give this character room for moves.`,
			'adjustFrame.errors.limit',
			{ size: plan.size }
		);
	if (plan.size === rec.manifest.rig.cell.w && !plan.dy)
		throw new LocalizedError('This character already has room for moves.', 'adjustFrame.roomy');
	await adjustCharacter(id, plan);
}
/** Why moves cannot be imported into this character now, or ''. */
export function moveImportBlocked(id: string): LocalizedError | '' {
	if (!id.startsWith('rig-'))
		return new LocalizedError('Only saved characters can be edited.', 'directionsSheet.savedOnly');
	return (
		characterEditBlocked('import moves into', id) ||
		(!generationSettled()
			? new LocalizedError(
					'Wait for the current generation work to finish.',
					'directionsSheet.waitForGeneration'
				)
			: '') ||
		(gens.some((gen) => gen.draft.rigId === id && !gen.draft.acceptedAt)
			? new LocalizedError(
					'Keep or discard this character’s newly made items before importing moves.',
					'moveImport.errors.resolveDrafts'
				)
			: '')
	);
}
/** Why a saved character takes no imported moves until a review of its own is settled, if it does not. */
export function moveImportHeld(rec: StoredProject): LocalizedError | undefined {
	if (Object.keys(rec.appearanceEdits ?? {}).length) return appearanceReviewHold();
	if (rec.bodyFitting)
		return new LocalizedError(
			'This change would invalidate the saved body fitting review.',
			'imageEditor.fittingChangeBlocked'
		);
}
/** Import moves and States from a reviewed ZIP plan (lib/rig/moveImport.ts), free, onto the version the review showed. */
export async function importMoves(
	id: string,
	plan: MoveImportPlan,
	ids: readonly string[],
	expect: StoredProject,
	checkIntake?: () => void
): Promise<{ id: string; kind: 'move' | 'state' }[]> {
	const blocked = () => {
		const reason = moveImportBlocked(id);
		if (reason) throw reason;
	};
	blocked();
	await flushSave();
	const { rec, project } = await loadProject(id);
	const held = moveImportHeld(rec);
	if (held) throw held;
	if (stableStringify(expect) !== stableStringify(rec))
		throw new LocalizedError(
			'This character changed. Choose the ZIP again to review the latest version.',
			'moveImport.errors.changed'
		);
	const { applyMoveImport } = await lazy(() => import('../lib/rig/moveImport.ts'));
	const { record, images, added } = await applyMoveImport(
		{ record: rec, images: project.images },
		plan,
		ids
	);
	const blobs = await pngBlobs(images);
	const next = { ...rec, ...record, savedAt: new Date().toISOString() };
	carryTryOnLooks(rec, next);
	blocked();
	await duringCharacterEdit(() =>
		db.saveIdleCharacter(rec, next, blobs, 'import moves into', false, checkIntake)
	);
	if (leftLooksBehind(rec, next)) toast(message('itemDrafts.leftBehind'), { tone: 'warning' });
	notifyLibraryChanged(id);
	await refreshCharacterDirections(id);
	return added;
}
function generationSettled() {
	return !afterConnect && activeGenerationSettled();
}
let paidStates = $state(0);
export async function withPaidStateOwnership<T>(run: () => Promise<T>): Promise<T> {
	const recovery = editRecoveryBlock();
	if (recovery) throw new LocalizedError('Saved work is not ready in this tab.', recovery);
	if (queue.role === 'follower')
		throw new LocalizedError(
			'The source or quote changed. Check the cost again before generating.',
			'stateGeneration.changed'
		);
	paidStates++;
	try {
		return await run();
	} finally {
		paidStates--;
	}
}
function activeGenerationSettled() {
	return (
		!gens.some((g) => g.phase === 'running') &&
		!settling.size &&
		!createRestoring &&
		!creates.some((run) => run.running) &&
		!moveRunning &&
		!moveReviewPublishing &&
		!setupRunning &&
		!deferredPaidFlows.size &&
		!editRecoveryBlock() &&
		!itemStarting &&
		!paidStates &&
		!runningGens.size
	);
}
export function generationPending() {
	return characterJobsPending || !activeGenerationSettled();
}
const heldCreate = () => creates.some((run) => !run.projectId);
const heldMove = () => moving.spec && !moving.done;
const heldSetup = () => settingUp.spec && !settingUp.done;
/** Failed flows hold queue leadership so a waiting action in another tab cannot replace them. */
function workIdle() {
	return (
		queue.idle() &&
		generationSettled() &&
		!heldCreate() &&
		!heldMove() &&
		!moving.queued.length &&
		!setupRecovering &&
		!heldSetup()
	);
}
let editingCharacter = 0;
export async function duringCharacterEdit<T>(write: () => Promise<T>): Promise<T> {
	editingCharacter++;
	try {
		return await write();
	} finally {
		editingCharacter--;
	}
}
queue.canYieldToConnected = () =>
	!afterConnect &&
	// The approved action runs here once the storage warning is answered, which a tab without the jobs cannot do.
	!requestWaitingForRiskAnswer() &&
	!editingCharacter &&
	!itemStarting &&
	!paidStates &&
	!settling.size &&
	!creates.some((run) => run.running) &&
	!moveRunning &&
	!moveReviewPublishing &&
	!setupRunning &&
	!editRecoveryBlock() &&
	!ui.sheetBusy;
queue.canYield = () => queue.canYieldToConnected() && workIdle();

function savedWorkLoadBlocker(): LocalizedError | undefined {
	const recovery = editRecoveryBlock();
	if (recovery === 'state.update.loadFailed' || studioStartup === 'failed')
		return new LocalizedError(
			'PixelDoll could not finish loading your saved work.',
			'state.update.loadFailed'
		);
	if (studioStartup !== 'ready' || doc.loading || recovery)
		return new LocalizedError(
			'Wait for your character and saved work to finish loading.',
			'state.update.loading'
		);
}

/** Why an update (or another reload, such as a Cloud Sync sign-in) cannot reload this tab now, with English for logs
 *  and a translation for display. An idle queue alone says nothing about unsaved forms or local writes. */
export function updateBlocker(allowAbout?: () => boolean): LocalizedError | undefined | Error {
	const load = savedWorkLoadBlocker();
	if (load) return load;
	// Standalone About has no editable form. Export and a creation screen, even behind Settings, still own their work.
	if (
		experience.screen === 'creation' ||
		ui.sheetBusy ||
		ui.imageEditorIntent ||
		ui.drawing ||
		ui.artPicker ||
		ui.settingsOverlay ||
		ui.releaseOverlay ||
		(ui.sheet && !(allowAbout?.() && ui.sheet === 'settings'))
	)
		return new LocalizedError(
			'Finish and close the open panel before updating.',
			'state.update.openPanel'
		);
	if (document.querySelector('[data-update-draft]'))
		return new LocalizedError(
			'Save or cancel your outfit name before updating.',
			'state.update.outfitName'
		);
	if (!queue.idle() || ui.waitingForTab)
		return new LocalizedError(
			'Finish or dismiss pending generation work in Activity before updating.',
			'state.update.activity'
		);
	if (isDesktop() && desktopStudioWorkPending())
		return new LocalizedError(
			'Wait for connected AI apps to finish their changes, then try updating again.',
			'desktop.aiAccessWorkPending'
		);
	if (
		!generationSettled() ||
		creates.some((run) => !run.projectId && !run.error) ||
		(heldMove() && !moving.error && !moving.repairReview) ||
		moving.resolvingRepair ||
		(moving.queued.length && !heldMove()) ||
		(heldSetup() && !settingUp.error)
	)
		return new LocalizedError(
			'Wait for PixelDoll to finish processing your generation work, then try updating again.',
			'state.update.processing'
		);
}
export function updateBlocked(allowAbout?: () => boolean): Message | '' | string {
	if (isDesktop()) {
		const blocker = updateBlocker(allowAbout);
		return blocker ? errorMessage(blocker) : '';
	}
	return (updateBlocker(allowAbout) as LocalizedError | undefined)?.translation ?? '';
}

/** A halted flow can survive a reload only if the current failure and any queued moves actually reached storage. */
async function verifyHaltedFlows() {
	const snapshots = () =>
		[
			...creates.map((run) => ({
				key: createDraftKey(run.id),
				held: !run.projectId,
				flow: run,
				fallback: STOPPED
			})),
			{ key: MOVE_KEY, held: heldMove(), flow: moving, fallback: STOPPED },
			{ key: SETUP_KEY, held: heldSetup(), flow: settingUp, fallback: SETUP_STOPPED }
		]
			.filter(({ held }) => held)
			.map(({ key, flow, fallback }) => ({
				key,
				fallback,
				value: stableStringify({
					spec: flow.spec,
					progress: flow.progress,
					error:
						key === MOVE_KEY && moving.repairReview
							? ''
							: flow.error
								? errorText(flow.error)
								: flow.error,
					...(key === MOVE_KEY
						? {
								projectId: moving.projectId,
								queued: moving.queued,
								repairReview: !!moving.repairReview
							}
						: {})
				})
			}));
	const before = snapshots();
	if (!before.length) return;
	const verified = await Promise.all(
		before.map(async ({ key, value, fallback }) => {
			let record = await db.get<
				FlowDraft<unknown> & {
					projectId?: string;
					queued?: QueuedMove[];
					repairReview?: RepairReview;
				}
			>('projects', key);
			if (record && key.startsWith(db.CREATE_DRAFT_PREFIX))
				record = readCreateDraft(record as typeof record & FlowDraft<CreateSpec>);
			return (
				record?.spec &&
				halted(record) &&
				value ===
					stableStringify({
						spec: record.spec,
						progress: record.progress ?? null,
						error: record.error || (record.status === 'review' ? '' : fallback),
						...(key === MOVE_KEY
							? {
									projectId: record.projectId,
									queued: record.queued ?? [],
									repairReview: !!record.repairReview
								}
							: {})
					})
			);
		})
	).catch(() => [false]);
	if (!verified.every(Boolean) || stableStringify(before) !== stableStringify(snapshots())) {
		throw new LocalizedError(
			'PixelDoll could not confirm that your interrupted generation work was saved. Review it in the character, Moves, or Setup panel before updating.',
			'state.pixelDollCouldNotConfirmThatYourInterrupted'
		);
	}
}
export async function prepareForUpdate(allowAbout?: () => boolean): Promise<void> {
	const blocker = updateBlocker(allowAbout);
	if (blocker) throw blocker;
	// Retry a previously failed outfit save, rather than trusting flushSave(), which reports errors in a toast.
	if (edits !== savedEdits && !pendingSave) save();
	await flushSave();
	if (edits !== savedEdits)
		throw new LocalizedError(
			'Your outfit could not be saved. Resolve the storage error before updating.',
			'state.yourOutfitCouldNotBeSavedResolve'
		);
	await verifyHaltedFlows();
	const changed = updateBlocker(allowAbout);
	if (changed) throw changed;
}

/** Why this tab cannot delete its local work now: generation work here could write deleted work back. Other tabs and
 *  saved jobs are checked when the deletion runs. */
export function localWorkDeletionBlocked(): LocalizedError | '' {
	const load = savedWorkLoadBlocker();
	if (load) return load;
	return !workIdle() || ui.waitingForTab || moving.resolvingRepair
		? new LocalizedError(
				'Finish or dismiss pending generation work before deleting local work. Nothing was deleted.',
				'librarySettings.deleteWork.generating'
			)
		: '';
}

/** Delete this device's local work (deleteLocalWork), then reload: nothing in this tab's memory may be saved back. */
export async function deleteLocalWorkAndReload(): Promise<void> {
	const blocked = () => {
		const reason = localWorkDeletionBlocked();
		if (reason) throw reason;
	};
	blocked();
	// A refused deletion keeps everything, including the outfit: save it now rather than drop it. A save that still fails
	// is kept in memory to retry, as before.
	if (edits !== savedEdits && !pendingSave) save();
	await flushSave();
	blocked();
	await deleteLocalWork();
	cancelCreatorDraftPublication();
	await clearDebugLog().catch((error: unknown) => console.warn('clear debug log', error));
	await deleteSyncData();
	// Stop resumes and unload snapshots: the deleted work must not come back from this tab's memory.
	hmrReloading = true;
	clearTimeout(saveT);
	pendingSave = null;
	savedEdits = edits;
	clearDestination();
	deleteCreatorDraft();
	try {
		for (const key of Object.keys(localStorage))
			if (key.startsWith(UNSAVED_DRESS_PREFIX)) localStorage.removeItem(key);
		localStorage.removeItem(K.last);
	} catch {
		/* storage blocked: the next listing drops snapshots of deleted characters */
	}
	queue.disconnect();
	location.reload();
}

/** Other tabs hear about a deletion or restore here: a broadcast is only a hint to re-read, the write itself decides.
 *  `projectId` names a character whose record changed, so a tab showing it refreshes instead of saving a stale copy. */
export function notifyLibraryChanged(projectId?: string) {
	identityChannel?.postMessage({ libraryChanged: true, projectId });
}

/** Cloud Sync writes a character only while it is not open here with edits still waiting to be saved, and then this tab
 *  and the others re-read it like a restore from another tab. */
studioHooks.mayWrite = (id) => doc.id !== id || !hasUnsavedCharacterEdits();
studioHooks.applied = (ids) => {
	identityChannel?.postMessage({ libraryChanged: true, projectIds: ids });
	libraryChangedHere(ids);
	refreshSyncedDrafts(ids);
};

/** Read Recently deleted again, oldest entries past the cap or the 30 days removed. */
export async function refreshRecentlyDeleted(): Promise<void> {
	try {
		let stale: string[] = [];
		let removed: RecentlyDeleted[] = [];
		let retained: RecentlyDeleted[] = [];
		await db.deleteProjectRecords((values) => {
			const now = Date.now();
			stale = pruneKeys(values, now);
			const keys = new Set(stale);
			removed = values.flatMap((value) => {
				const entry = readEntry(value);
				return entry && keys.has(entry.id) ? [entry] : [];
			});
			retained = listEntries(values, now).filter((entry) => !keys.has(entry.id));
			return stale;
		});
		for (const entry of removed) void forgetMoveChoices(entry);
		dropTrashSteps(stale);
		deleted.entries = retained;
		deleted.ready = true;
		deleted.loadFailed = false;
	} catch (error) {
		// Never show an empty list for a failed read: that reads as "nothing can be restored".
		console.error('recently deleted', error);
		deleted.loadCause = error;
		deleted.loadFailed = true;
	}
}

/** Put back exactly what one entry removed. A character comes back under its own key, or as a copy when that key is taken.
 *  A reopened character is refreshed quietly, so the history behind this step stays usable. */
/** Drop recovery steps that name entries which no longer exist: a restore through the toast or Trash, or a permanent delete. */
function dropTrashSteps(keys: Iterable<string>) {
	const gone = new Set(keys);
	if (!gone.size) return;
	for (const history of [doc, ...histories.values()]) {
		for (const side of ['undo', 'redo'] as const) {
			const kept = history[side].filter((step) => !step.trash || !gone.has(step.trash));
			if (kept.length !== history[side].length) history[side] = kept;
		}
	}
}

async function restoreDeletedEntry(
	id: string,
	onError?: (text: Message | string, cause: unknown) => void,
	guard?:
		| { kind: 'character'; check: () => void }
		| { kind: 'asset'; check: (entry: RecentlyDeleted, current?: StoredProject) => void }
) {
	try {
		const entry = guard
			? readEntry(await db.get<unknown>('projects', id))
			: (deleted.entries.find((e) => e.id === id) ??
				(await readDeleted()).find((e) => e.id === id));
		if (!entry)
			throw new LocalizedError(
				'That deleted item is no longer available.',
				'recentlyDeleted.errors.gone'
			);
		if (guard?.kind === 'character' && entry.kind !== 'character')
			throw new LocalizedError(
				'Choose a character entry from Trash.',
				'recentlyDeleted.errors.wrongKind'
			);
		const checkAsset =
			guard?.kind === 'asset'
				? (fresh: RecentlyDeleted, current?: StoredProject) => {
						if (fresh.kind !== entry.kind)
							throw new LocalizedError(
								'That deleted item is no longer available.',
								'recentlyDeleted.errors.gone'
							);
						guard.check(fresh, current);
					}
				: undefined;
		checkAsset?.(entry);
		const {
			restoreCharacter,
			restoreMoveEntry,
			restoreOutfitEntry,
			restoreParts,
			restoreShopEntry
		} = await import('../lib/store/trash-recovery.ts');
		// The live outfit and slot edits are newer than the record: save them before the restore reads and writes it.
		await flushSave();
		if (entry.kind !== 'character') {
			// A child entry needs its character: say so by name when that character is waiting in the list.
			const live = await db.get<StoredProject>('projects', entry.projectId).catch(() => undefined);
			if (!live?.manifest || (checkAsset && lineageOf(live) !== entry.lineageId)) {
				const parent = (await readDeleted()).find(
					(e) =>
						e.kind === 'character' &&
						e.projectId === entry.projectId &&
						e.lineageId === entry.lineageId &&
						!e.retainedAfterRevival
				);
				throw parent
					? new LocalizedError(
							'That deleted item belongs to a character. Restore the character first.',
							'recentlyDeleted.errors.wrongKind'
						)
					: new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
			}
		}
		if (entry.kind === 'shop-draft' || entry.kind === 'shop-folder') {
			const { refreshShopAfterTrash } = await import('./itemVariations.svelte.ts');
			const out = await restoreShopEntry(id);
			await refreshShopAfterTrash(out.projectId);
			await refreshRecentlyDeleted();
			toast(message('recentlyDeleted.restored', { name: out.name }), { tone: 'success' });
			return { kind: entry.kind, characterId: out.projectId, name: out.name };
		}
		if (entry.kind === 'outfit') {
			const out = await restoreOutfitEntry(id, checkAsset);
			syncOutfitSteps(out.projectId, out.preset.id, out.preset);
			await refreshRecentlyDeleted();
			notifyLibraryChanged(out.projectId);
			if (doc.id === out.projectId) await openProject(out.projectId, { quiet: true });
			toast(message('recentlyDeleted.restored', { name: out.name }), { tone: 'success' });
			return {
				kind: entry.kind,
				characterId: out.projectId,
				name: out.name,
				outfitId: out.preset.id
			};
		}
		if (entry.kind === 'move') {
			// The same work that blocks deleting a move can overwrite it while a restore lands.
			const blocked = deletionBlocked(entry.projectId, 'move');
			if (blocked) throw blocked;
			if (gens.some((g) => g.draft.rigId === entry.projectId && !g.draft.acceptedAt))
				throw new LocalizedError(
					'Keep or discard this character’s newly made items before restoring a move.',
					'moveRemoval.resolveDrafts'
				);
			const out = await duringCharacterEdit(() => restoreMoveEntry(id, checkAsset));
			await refreshRecentlyDeleted();
			notifyLibraryChanged(out.projectId);
			if (doc.id === out.projectId) await openProject(out.projectId, { quiet: true });
			toast(message('recentlyDeleted.restored', { name: out.name }), { tone: 'success' });
			return { kind: entry.kind, characterId: out.projectId, name: out.name, clipId: out.clipId };
		}
		if (entry.kind !== 'character') {
			const out = await restoreParts(id, checkAsset);
			const savedParts = out.items || entry.kind === 'category';
			if (savedParts && viewing(out.projectId)) await openProject(out.projectId, { quiet: true });
			if (savedParts && viewing(out.projectId)) {
				// The quiet reload preserves the live outfit. Restore only the choices this transaction recovered.
				let changed = false;
				for (const { slot, item } of out.worn)
					if (!doc.items[slot] && itemById(item)) {
						doc.items[slot] = item;
						delete doc.drafts[slot];
						changed = true;
					}
				for (const [material, variant] of Object.entries(out.variants))
					if (doc.variants[material] == null) {
						doc.variants[material] = variant;
						changed = true;
					}
				// The restore already saved these choices. Saving this view could overwrite another tab's changes.
				if (changed) bump();
			}
			if (entry.scope.shopLooks) {
				const { refreshShopAfterTrash } = await import('./itemVariations.svelte.ts');
				await refreshShopAfterTrash(out.projectId);
			}
			await refreshRecentlyDeleted();
			if (!entry.scope.shopLooks || entry.scope.itemIds?.length)
				notifyLibraryChanged(out.projectId);
			toast(
				message(out.skipped ? 'recentlyDeleted.restoredPartly' : 'recentlyDeleted.restored', {
					name: out.name,
					count: out.skipped
				}),
				{ tone: 'success' }
			);
			return {
				kind: entry.kind,
				characterId: out.projectId,
				name: out.name,
				itemsRestored: out.items,
				outfitsUpdated: out.outfits,
				skipped: out.skipped
			};
		}
		const out = await restoreCharacter(id, {
			copyName: (name) => displayMessage(message('librarySettings.restoredName', { name })),
			checkWrite: guard?.kind === 'character' ? guard.check : undefined
		});
		await refreshProjects();
		await refreshRecentlyDeleted();
		notifyLibraryChanged(out.id);
		// Restored drafts are in the record; the list this tab would save next must know about them, or the next draft
		// change writes the whole list back without them.
		if (out.drafts) {
			// Keep the live objects for drafts already here: a running attempt must not be replaced under its own run.
			const live = new Map(gens.map((g) => [g.draft.spec.id, g]));
			setGens((await readGens()).map((g) => live.get(g.draft.spec.id) ?? g));
		}
		toast(
			message(
				out.copied
					? 'recentlyDeleted.restoredAsCopy'
					: out.drafts
						? 'recentlyDeleted.restoredWithDrafts'
						: 'recentlyDeleted.restored',
				{ name: out.name, count: out.drafts }
			),
			{ tone: 'success' }
		);
		return out;
	} catch (error) {
		const text = queueTabBlock(error)
			? displayTabError(error)
			: (errorTranslation(error) ?? errorMessage(error));
		if (onError) onError(text, error);
		else toast(text, { tone: 'danger', error });
		return false;
	}
}

export async function restoreDeleted(
	id: string,
	onError?: (text: Message | string, cause: unknown) => void
): Promise<boolean> {
	const restored = await restoreDeletedEntry(id, onError);
	if (restored) dropTrashSteps([id]);
	return !!restored;
}

/** Restore and report the exact saved character, including a copy under a new ID after a collision. */
export async function restoreDeletedCharacter(id: string, checkWrite: () => void) {
	const restored = await restoreDeletedEntry(
		id,
		(_text, error) => {
			throw error;
		},
		{ kind: 'character', check: checkWrite }
	);
	if (!restored || !('id' in restored))
		throw new Error('Character restore returned no saved result.');
	dropTrashSteps([id]);
	return restored;
}

export async function restoreDeletedAsset(
	id: string,
	check: (entry: RecentlyDeleted, current?: StoredProject) => void
) {
	const restored = await restoreDeletedEntry(
		id,
		(_text, error) => {
			throw error;
		},
		{ kind: 'asset', check }
	);
	if (!restored || !('kind' in restored))
		throw new Error('Asset restore returned no saved result.');
	dropTrashSteps([id]);
	return restored;
}

/** Drop a permanently deleted move from its character's Play choices. A recoverable delete keeps them for a restore, and a
 *  newer clip with the same ID keeps its own. */
async function forgetMoveChoices({ projectId, scope: { moveId } }: RecentlyDeleted) {
	if (!moveId) return;
	try {
		const record = await db.get<StoredProject>('projects', projectId);
		if (record && !record.manifest.rig.animations.some(({ id }) => id === moveId))
			await savePlay(projectId, (play) => withoutClip(play, moveId));
	} catch (error) {
		console.error('forget the Play choices of a deleted move', error);
	}
}

export async function deleteDeletedForever(id: string): Promise<void> {
	const { deleteForever } = await import('../lib/store/trash-recovery.ts');
	const entry = await deleteForever(id);
	if (entry) void forgetMoveChoices(entry);
	dropTrashSteps([id]);
	await refreshRecentlyDeleted();
	notifyLibraryChanged(id);
	void cleanUp(0, true).catch((error) => console.error('cleanup after delete forever', error));
}

export async function removeProject(id = doc.id, checkWrite?: db.CharacterRemovalGuard) {
	const reason = deletionBlocked(id);
	if (reason) throw reason;
	const request = openRequest,
		name =
			(id === doc.id ? store.project?.manifest.name : undefined) ??
			store.projects.find((p) => p.id === id)?.name ??
			'Character';
	await flushSave();
	let kept: RecentlyDeleted | undefined;
	try {
		kept = await duringCharacterEdit(() =>
			db.deleteCharacter<RecentlyDeleted>(
				id,
				(record, drafts) => {
					const blocked = deletionBlocked(id);
					if (blocked) throw blocked;
					if (Object.keys(record.appearanceEdits ?? {}).length) throw appearanceReviewHold();
					const entry = deletedEntry({
						kind: 'character',
						record,
						name: record.manifest.name || name,
						context: '',
						scope: {},
						drafts
					});
					return { key: entry.id, entry };
				},
				checkWrite
			)
		);
	} catch (error) {
		if ((error as DOMException)?.name === 'QuotaExceededError') throw quotaError();
		throw error;
	}
	const deletedDrafts = new Set(
		gens.filter((g) => g.draft.rigId === id).map((g) => g.draft.spec.id)
	);
	setGens(gens.filter((g) => g.draft.rigId !== id));
	store.results = Object.fromEntries(
		Object.entries(store.results).filter(([draftId]) => !deletedDrafts.has(draftId))
	);
	const attempt = creates.find((run) => run.projectId === id);
	if (attempt) removeCreate(attempt);
	if (moving.projectId === id) await dismissMove();
	await refreshProjects();
	await refreshRecentlyDeleted();
	if (doc.id === id && request === openRequest) {
		lsSet(K.last, null);
		await openProject(store.projects.find((p) => !p.demo && !p.dev)?.id ?? DEMO);
	}
	notifyLibraryChanged(id);
	if (!kept) toast(message('state.deletedNameFromThisDevice', { name }));
	else
		toast(message('state.deletedNameFromThisDevice', { name: kept.name }), {
			duration: 10000,
			actionLabel: message('common.undo'),
			action: () => void restoreDeleted(kept!.id)
		});
	return kept;
}

// ---- edits ----
const itemById = (id: string) => store.project?.manifest.items.find((i) => i.id === id);
/** Put an item on or take it off. Returns what came off with it (a two-handed item), shown unless `quiet`. */
/** Preview shows the standing move, where items are made first (a character without one keeps its move). */
export function showStanding() {
	if (!store.project?.manifest.rig.animations.some((move) => move.id === DEFAULT_MOVE)) return;
	ui.anim = DEFAULT_MOVE;
	ui.frame = 0;
}
function changedGear(slot: string, item: string | null, mark = true) {
	if (mark && experience.mode === 'preview' && !ui.sheet && !experience.creation)
		// Removing a draft can uncover a saved item underneath.
		gearFeedback.change(doc.id, slot, item ?? doc.items[slot] ?? null);
	playAudioCue(item ? 'equip' : 'unequip');
}
export function wear(id: string, quiet = false): Message | undefined {
	const it = itemById(id);
	if (!it) return;
	const hadPreview = !!sharedPreviews.slots[it.slot];
	const displayed = Object.keys(sharedPreviews.slots).length
		? view.items[it.slot] === id
		: doc.items[it.slot] === id && !doc.drafts[it.slot];
	if (hadPreview || sharedPreviews.pending[it.slot]) discardSharedPreview(it.slot);
	const on = displayed && !hadPreview;
	const hadDraft = !!doc.drafts[it.slot];
	delete doc.drafts[it.slot]; // a saved item put on or taken off replaces the draft worn in its slot
	ui.selected = id;
	// Put on while Preview shows a move it has no frames for: it would be worn and invisible, so Preview shows one that has
	// them (the Wear row of the tile's menu names it).
	const project = store.project,
		shown =
			!on && project && experience.mode === 'preview' ? wearClip(project, it, ui.anim) : undefined;
	if (shown && project) {
		ui.anim = shown;
		ui.frame = 0;
		// It may be drawn in only some views there: face one that shows it.
		const facings = shownItemFacings(project, it, shown);
		if (facings.length && !facings.includes(ui.dir)) ui.dir = facings[0];
	}
	const changed = doc.items[it.slot] !== (on ? null : id);
	const note = changed
		? commit(
				message(on ? 'history.takeOffItem' : 'history.wear', { name: it.name }),
				() => {
					doc.items[it.slot] = on ? null : id;
				},
				{ quiet }
			)
		: undefined;
	if (!on) displaceSharedPreviews(it.slot, doc.items);
	if (!quiet && (changed || hadDraft || hadPreview || !displayed))
		changedGear(it.slot, on ? null : id);
	return note;
}
export function clearSlots(selection: string | string[]) {
	const slots = typeof selection === 'string' ? [selection] : selection;
	const hadDraft = slots.some((s) => doc.drafts[s] || sharedPreviews.slots[s]);
	for (const s of slots) {
		delete doc.drafts[s];
		if (sharedPreviews.slots[s] || sharedPreviews.pending[s]) discardSharedPreview(s);
	}
	const hadItem = slots.some((s) => doc.items[s]);
	if (hadItem)
		commit(message('history.takeOff'), () => {
			for (const s of slots) doc.items[s] = null;
		});
	if (hadItem || hadDraft) {
		if (typeof selection === 'string') changedGear(selection, null);
		else playAudioCue('unequip');
	}
}
export function reconcileWornPreview(slot: string) {
	displaceSharedPreviews(slot, doc.items);
}
export function setVariant(matId: string, name: string | null) {
	const changed = (doc.variants[matId] ?? null) !== name;
	commit(message('history.changeColor'), () => {
		if (name == null) delete doc.variants[matId];
		else doc.variants[matId] = name;
	});
	if (changed && store.project) playAudioCue('recolor');
}
const PREVIEW_MS = 33;
let previewTimer: ReturnType<typeof setTimeout> | undefined,
	pendingPreview: { id: string; value: string } | null = null;
/** Show a color from the picker while it is still being chosen: no undo entry and no save until the picker closes. Dragging
 *  emits far more events than a repaint needs, so at most one preview lands per PREVIEW_MS. */
export function previewVariant(matId: string, value: string) {
	pendingPreview = { id: matId, value };
	previewTimer ??= setTimeout(() => {
		previewTimer = undefined;
		doc.colorPreview = pendingPreview;
	}, PREVIEW_MS);
}
/** Drop the live color preview: the picker closed, was cancelled, or its palette is gone. */
export function clearVariantPreview() {
	clearTimeout(previewTimer);
	previewTimer = undefined;
	pendingPreview = null;
	doc.colorPreview = null;
}
export function resetColors(matIds?: string[], label = message('history.resetColors')) {
	const ids = matIds ?? Object.keys(doc.variants);
	const changed = ids.some((id) => Object.hasOwn(doc.variants, id));
	commit(label, () => {
		for (const k of ids) delete doc.variants[k];
	});
	if (changed && store.project) playAudioCue('recolor');
}
/** Items a category's Random can switch to: every item of the category except the one worn now. */
export function groupRandomChoices(groupId: string, withColors = false) {
	const m = store.project?.manifest;
	if (!m) return [];
	const items = m.items.filter((i) => i.slot === groupId && !outfitOnlyItem(i)),
		others = items.filter((i) => doc.items[i.slot] !== i.id);
	if (others.length || !withColors) return others;
	// Nothing else to switch to: the worn item stays and only its colors re-roll (when it has any).
	return items.filter((i) => m.materials.some((x) => x.owner === i.id && !x.linkTo));
}
/** Equip a different item in this category, optionally changing its colors in the same undo step. */
export function randomizeGroup(groupId: string, withColors = false) {
	const m = store.project?.manifest,
		choices = groupRandomChoices(groupId, withColors);
	if (!m || !choices.length) return;
	const it = choices[Math.floor(Math.random() * choices.length)];
	discardSharedPreview(groupId);
	const wearing = doc.items[it.slot] !== it.id;
	const variants = withColors
		? randomVariants(
				m,
				m.materials.filter((x) => x.owner === it.id),
				Math.random,
				1,
				doc.variants
			)
		: {};
	const recolored = Object.entries(variants).some(([id, color]) => doc.variants[id] !== color);
	const locale = getLocale();
	const lower =
		!locale || locale === 'en'
			? slotLabel(m, groupId).toLowerCase()
			: displayMessage(slotLabelMessage(m, groupId));
	const label = withColors
		? message('wardrobe.randomLowerItemAndColor', { lower })
		: message('history.randomItem', { name: lower });
	commit(label, () => {
		doc.items[it.slot] = it.id;
		Object.assign(doc.variants, variants);
	});
	ui.selected = it.id;
	if (wearing || recolored) playAudioCue('recolor');
}
/** Colors-only Random for the given item ids. */
export function randomizeColors(owners: string[], label: Message) {
	const m = store.project?.manifest;
	if (!m) return;
	const variants = randomVariants(
		m,
		m.materials.filter((x) => owners.includes(x.owner)),
		Math.random,
		1,
		doc.variants
	);
	const changed = Object.entries(variants).some(([id, color]) => doc.variants[id] !== color);
	commit(label, () => Object.assign(doc.variants, variants));
	if (changed) playAudioCue('recolor');
}
/** The open character's name as people see it (the demo without its "(demo)" suffix). */
export function characterName() {
	return (
		store.projects.find((p) => p.id === doc.id)?.name.replace(/ \(demo\)$/, '') ??
		store.project?.manifest.name ??
		'Character'
	);
}

/** A look owns the colors its equipped items use, including the source of any linked color. */
function outfitColorIds(m: Manifest, items: Preset['items']) {
	const materials = new Map(m.materials.map((material) => [material.id, material]));
	const seen = new Set<string>();
	const ids = new Set<string>();
	for (const item of equipped(m, items)) {
		for (const id of item.materials) {
			let material = materials.get(id);
			while (material && !seen.has(material.id)) {
				seen.add(material.id);
				if (!material.linkTo) ids.add(material.id);
				material = material.linkTo ? materials.get(material.linkTo) : undefined;
			}
		}
	}
	return ids;
}

/** A look with only its own colors, so Save outfit and exports leave out colors chosen for unworn items. */
export function lookOf(
	m: Manifest,
	items: Preset['items'],
	variants: Preset['variants']
): Pick<Preset, 'items' | 'variants'> {
	const ids = outfitColorIds(m, items);
	return {
		items: { ...items },
		variants: Object.fromEntries(Object.entries(variants).filter(([id]) => ids.has(id)))
	};
}

/** What is worn now, with only its colors. */
export const currentLook = (m: Manifest) =>
	lookOf(m, $state.snapshot(doc.items), $state.snapshot(doc.variants));

function wearLook(m: Manifest, items: Preset['items'], variants: Preset['variants']) {
	doc.items = settleHands(m, items, 'main_hand').items;
	const ids = outfitColorIds(m, doc.items);
	doc.variants = Object.fromEntries([
		...Object.entries(doc.variants).filter(([id]) => !ids.has(id)),
		...Object.entries(variants).filter(([id]) => ids.has(id))
	]);
}

export function randomize(withColors = false) {
	discardSharedPreviews();
	const manifest = store.project?.manifest;
	if (!manifest) return;
	const r = randomOutfit(
		{ ...manifest, items: manifest.items.filter((item) => !outfitOnlyItem(item)) },
		Math.random,
		withColors
	);
	const items = { ...r.items, body: manifest.rig.baseItem };
	commit(
		withColors ? message('wardrobe.randomLookAndColors') : message('common.randomLook'),
		() => {
			if (withColors) wearLook(manifest, items, r.variants);
			else doc.items = items;
		},
		{ keepHand: 'main_hand', quiet: true }
	);
	playAudioCue('recolor');
}
export function applyPreset(p: Preset) {
	discardSharedPreviews();
	const m = store.project?.manifest;
	if (!m) return;
	commit(message('history.wear', { name: p.name }), () => wearLook(m, { ...p.items }, p.variants), {
		keepHand: 'main_hand',
		quiet: true
	});
	if (m.rig.animations.some((move) => move.id === DEFAULT_MOVE)) {
		ui.anim = DEFAULT_MOVE;
		ui.frame = 0;
	}
}
function namedPreset(m: Manifest, name: string, look: Pick<Preset, 'items' | 'variants'>): Preset {
	// Never replaces a saved outfit (a repeated or non-Latin name, a default name after a deletion); 'current' is the export's live look.
	const base =
		name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'outfit';
	let id = base;
	for (let n = 2; id === CURRENT_OUTFIT_ID || m.presets.some((p) => p.id === id); n++)
		id = `${base}-${n}`;
	return { id, name, ...look };
}

export async function savePreset(
	name: string,
	onSaved?: (outfitId: string, characterId: string) => void
) {
	const p = store.project;
	if (!p) return false;
	const snapshot = lookWithSharedPreviews(p);
	if (!snapshot.copies.length) {
		if (onSaved && dressUnread === doc.id) return false;
		commit(message('history.saveOutfit'), () => {
			p.manifest.presets = [
				...p.manifest.presets,
				namedPreset(p.manifest, name, currentLook(p.manifest))
			];
			onSaved?.(p.manifest.presets.at(-1)!.id, doc.id);
		});
		return true;
	}
	const initialId = doc.id;
	try {
		const hand = newestPreviewHand(snapshot.project.manifest);
		let id = initialId,
			copies = snapshot.copies,
			look = snapshot.look;
		if (isDemo()) {
			const entries = Object.values(sharedPreviews.slots).filter(({ copy }) =>
				copies.includes(copy)
			);
			id = await copyDemo();
			const target = store.project;
			if (!viewing(id) || !target) return false;
			copies = await Promise.all(
				entries.map(async ({ entry }) => {
					const copy = await preparedOffer(entry, target.manifest);
					if (!copy)
						throw new LocalizedError(
							'This item can no longer be worn here.',
							'wardrobe.sharedPreviewUnavailable'
						);
					return copy;
				})
			);
			const project = projectWithSharedCopies(target, copies, true);
			look = lookOf(
				project.manifest,
				settleHands(
					project.manifest,
					{
						...snapshot.look.items,
						...Object.fromEntries(copies.map(({ item }) => [item.slot, item.id]))
					},
					hand
				).items,
				snapshot.look.variants
			);
		}
		const blobs = await sharedCopyBlobs(copies);
		await prepareWorkspaceExport();
		if (!viewing(id)) return false;
		let saved: Preset;
		await db.updateCharacter<StoredProject>(id, blobs, (record) => {
			if (!record) throw new Error('This character was removed.');
			const m = record.manifest;
			for (const copy of copies) installSharedSnapshot(m, copy, true);
			const items = { ...look.items };
			reconcileItemSlots(items, new Map(m.items.map((item) => [item.id, item.slot])));
			saved = namedPreset(m, name, lookOf(m, items, look.variants));
			m.presets = [...m.presets, saved];
			record.savedAt = new Date().toISOString();
			return record;
		});
		pushStep(id, {
			label: message('history.saveOutfit'),
			edit: async (redo) => {
				await prepareWorkspaceExport();
				await db.updateCharacter<StoredProject>(id, redo ? blobs : new Map(), (record) => {
					if (!record) throw historyChanged();
					const m = record.manifest;
					const existing = m.presets.find((preset) => preset.id === saved.id);
					if (redo ? !!existing : stableStringify(existing) !== stableStringify(saved))
						throw historyChanged();
					if (redo) {
						for (const copy of copies) installSharedSnapshot(m, copy, true);
						m.presets = [...m.presets, saved];
					} else {
						m.presets = m.presets.filter((preset) => preset.id !== saved.id);
						pruneOutfitItems(m, (record as DressedRecord).dress?.current);
					}
					record.savedAt = new Date().toISOString();
					return record;
				});
				notifyLibraryChanged(id);
				if (viewing(id)) await openProject(id, { quiet: true });
			}
		});
		notifyLibraryChanged(id);
		if (viewing(id)) await openProject(id, { quiet: true });
		onSaved?.(saved!.id, id);
		return true;
	} catch (error) {
		toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
			error,
			tone: 'danger'
		});
		return false;
	}
}
export const sameOutfit = (p: Preset) => {
	// an outfit saved before one of its hand items became two-handed is worn with the Main hand kept
	const m = store.project?.manifest;
	if (!m) return false;
	const items = settleHands(m, p.items, 'main_hand').items;
	return (
		Object.keys({ ...items, ...doc.items }).every(
			(k) => (items[k] ?? null) === (doc.items[k] ?? null) || k === 'body'
		) && [...outfitColorIds(m, items)].every((id) => p.variants[id] === doc.variants[id])
	);
};

export function toggleHide(itemId: string, slot: string) {
	const m = store.project!.manifest,
		it = itemById(itemId)!;
	const cur = hideTargets(m, it),
		shows = hidesOf(m, it).includes(slot);
	commit(
		message(shows ? 'history.show' : 'history.hide', { name: slotLabel(m, slot) }),
		() => {
			it.hides = shows ? withoutHide(m, it, slot) : [...cur, slot];
		},
		{ keepHand: it.slot }
	);
}

/** Show a slot this item's slot would tuck in full under it (a crown over full hair). Off by default: the slot is tucked. */
export function toggleUntuck(itemId: string, slot: string) {
	const m = store.project!.manifest,
		it = itemById(itemId)!;
	const whole = !!it.untucks?.includes(slot);
	commit(
		message(whole ? 'history.trimUnder' : 'history.showWholeUnder', { name: slotLabel(m, slot) }),
		() => {
			const next = whole
				? it.untucks!.filter((target) => target !== slot)
				: [...(it.untucks ?? []), slot];
			if (next.length) it.untucks = next;
			else delete it.untucks;
		},
		{ keepHand: it.slot }
	);
}

/** How the item shows in a move without its frames (joint-follow.md); undefined returns to its category's default. */
export function setFollow(itemId: string, mode: Item['follow']) {
	const it = itemById(itemId)!;
	if (it.follow === mode) return;
	commit(
		message('history.missingFrames', { name: it.name }),
		() => {
			if (mode) it.follow = mode;
			else delete it.follow;
		},
		{ keepHand: it.slot }
	);
}

/** A held item that stays in the hand while the character is stowed; a saved sheathed look waits until this is off. */
export function setKeepInHand(itemId: string, on: boolean) {
	const it = itemById(itemId);
	if (!it || !!it.keepInHand === on) return;
	commit(
		message(on ? 'history.keepInHand' : 'history.notInHand', { name: it.name }),
		() => {
			if (on) it.keepInHand = true;
			else delete it.keepInHand;
		},
		{ keepHand: it.slot }
	);
}

const hideTargets = (m: Manifest, it: Item) =>
	it.hides ?? m.slots.find((s) => s.id === it.slot)?.hides ?? [];

const withoutHide = (m: Manifest, it: Item, slot: string) =>
	hideTargets(m, it).filter((target) => !handHides(m, it.slot, [target]).includes(slot));

/** The worn items that hide `slot`: in the open outfit, or in `items` of manifest `m` (another character's look). */
export function itemHiders(
	slot: string,
	m: Manifest = store.project!.manifest,
	items: Preset['items'] = doc.items
) {
	const worn = equipped(m, items);
	if (!hiddenSlots(m, worn).has(slot)) return [];
	const candidates = worn.filter((it) => it.slot !== slot && hidesOf(m, it).includes(slot));
	if (candidates.length < 2) return candidates;
	// Test each rule in the same outfit with the other rules for this slot set aside.
	return candidates.filter((hider) =>
		hiddenSlots(
			m,
			worn.map((it) =>
				it !== hider && candidates.includes(it) ? { ...it, hides: withoutHide(m, it, slot) } : it
			)
		).has(slot)
	);
}

export function showHiddenItem(slot: string) {
	const m = store.project!.manifest;
	const hiders = itemHiders(slot);
	if (!hiders.length) return;
	commit(message('history.show', { name: slotLabel(m, slot) }), () => {
		for (const it of hiders) it.hides = withoutHide(m, it, slot);
	});
}
/** The other hand a held slot conflicts with, as the canonical target its hides name: custom held slots on that side follow
 *  it (runtime handHides). */
export const otherHandOf = (m: Manifest, slot: string) => {
	const side = handSide(m, slot);
	return side === 'left' ? 'main_hand' : side === 'right' ? 'off_hand' : undefined;
};
/** A two-handed item takes both hands: it hides the other hand while worn (the same rule as a hood hiding hair). Turning it
 *  off removes every other-hand target, so no custom held slot stays hidden. */
export function toggleTwoHanded(itemId: string, enabled?: boolean) {
	const m = store.project!.manifest,
		it = itemById(itemId),
		target = it && otherHandOf(m, it.slot);
	if (!it || !target) return false;
	const both = twoHanded(m, it);
	if (both === enabled) return false;
	const cur = it.hides ?? m.slots.find((s) => s.id === it.slot)?.hides ?? [],
		others = new Set([target, ...oppositeHands(m, it.slot)]);
	commit(
		message(both ? 'history.oneHanded' : 'itemMenu.twoHanded'),
		() => {
			it.hides = both
				? cur.filter((s) => !others.has(s))
				: [...cur.filter((s) => !others.has(s)), target];
		},
		{ keepHand: it.slot }
	);
	return true;
}

/** The project with the item worn. An unworn item is placed as if it were worn, even when a worn item hides its category,
 *  so its order can be set and seen before it is worn. The manifest is lent only for this draw: saved hides stay as they are. */
export function placedOutfit(p: Project, itemId: string) {
	const m = p.manifest,
		it = m.items.find((entry) => entry.id === itemId);
	if (!it) return null;
	const manifest =
		doc.items[it.slot] === itemId
			? m
			: {
					...m,
					items: m.items.map((entry) => {
						const hidden = hidesOf(m, entry);
						return hidden.includes(it.slot)
							? { ...entry, hides: hidden.filter((slot) => slot !== it.slot) }
							: entry;
					})
				};
	return { it, project: { ...p, manifest }, items: { ...doc.items, [it.slot]: itemId } };
}
/** The outfit with the item placed as if worn (what layer order and hiding change) in every playback frame of a move and
 *  every facing, cropped to one shared box so the outfit holds still while frames and facings change:
 *  [frame][facing, in rig order]. */
export function placedOutfitFrames(itemId: string, animId = ui.anim): Img[][] {
	const p = view.project,
		anim = p?.manifest.rig.animations.find((x) => x.id === animId);
	const placed = p && anim?.frames.length ? placedOutfit(p, itemId) : null;
	if (!p || !placed || !anim) return [];
	const dirs = p.manifest.rig.directions;
	const manifest = placed.project.manifest;
	const bounds = bakedFrame({ ...manifest, items: equipped(manifest, placed.items) });
	const byCell = new Map<number, Img[]>();
	for (const { cell } of anim.frames)
		if (!byCell.has(cell))
			byCell.set(
				cell,
				dirs.map((dir) => composeCell(placed.project, placed.items, animId, dir.id, cell, bounds))
			);
	const cropped = cropAll(anim.frames.flatMap(({ cell }) => byCell.get(cell)!));
	return anim.frames.map((_, index) =>
		cropped.slice(index * dirs.length, (index + 1) * dirs.length)
	);
}
type Crossing = { draw: Draw; back: boolean; frame: number; facing: DirectionName };
/** The item's front layer among the other layers of the shown move, judged in every facing a step would change (all of
 *  them, or only `dir`) and every cell: the real composite (per-cell depths, body cuts and tucking count) with the item
 *  placed in each gap between the other layers. A layer counts when the gaps on its two sides draw differently, so steps
 *  and the item's place skip layers it never visibly overlaps, and Back then Forward returns. Cached per project
 *  revision, since the place and the neighbors read the same work. */
type LayerStack = {
	order: Draw[];
	i: number;
	behind?: Crossing;
	ahead?: Crossing;
	position: number;
	count: number;
};
let stackCache: { key: string; project: Project; value: LayerStack | null } | null = null;
function layerStack(
	itemId: string,
	animId: string,
	dir: DirectionName,
	onlyDir = false
): LayerStack | null {
	void doc.rev;
	const p = store.project;
	const key = `${doc.rev}|${itemId}|${animId}|${dir}|${onlyDir}`;
	if (p && stackCache?.key === key && stackCache.project === p) return stackCache.value;
	const value = buildLayerStack(itemId, animId, dir, onlyDir);
	if (p) stackCache = { key, project: p, value };
	return value;
}
function buildLayerStack(
	itemId: string,
	animId: string,
	dir: DirectionName,
	onlyDir: boolean
): LayerStack | null {
	const p = store.project,
		anim = p?.manifest.rig.animations.find((x) => x.id === animId);
	const placed = p && anim?.frames.length ? placedOutfit(p, itemId) : null;
	if (!placed || !anim) return null;
	const { project, items } = placed,
		m = project.manifest,
		cells = [...new Set(anim.frames.map((frame) => frame.cell))];
	const order = drawList(m, items, animId, dir, cells[0]);
	const i = order.findIndex((d) => d.item.id === itemId && d.layer.role === 'fg');
	if (i < 0) return null;
	const { slot, layer, z } = order[i];
	// A view where the item has no pixel cannot change with its place, so it is not drawn.
	const views = (onlyDir ? [dir] : m.rig.directions.map((d) => d.id))
		.flatMap((facing) => cells.map((cell) => ({ facing, cell })))
		.filter(({ facing, cell }) =>
			cellImg(project, layer, animId, facing, cell)?.data.some(
				(value, index) => index % 4 === 3 && value > 0
			)
		);
	// Every other layer, back to front; the item sits in gap `at` (after the others behind it).
	const others = order
		.map((draw, index) => ({ draw, index }))
		.filter(({ draw }) => draw.item.id !== itemId);
	const at = others.filter(({ index }) => index < i).length;
	const drawnAt = (targetZ: number) => {
		const zOverrides = steppedOverrides(
			slot.zOverrides ?? [],
			layer.z,
			targetZ - z,
			onlyDir ? dir : undefined
		);
		const trial = {
			...project,
			manifest: {
				...m,
				slots: m.slots.map((entry) => (entry === slot ? { ...entry, zOverrides } : entry))
			}
		};
		return views.map((view) => composeCell(trial, items, animId, view.facing, view.cell).data);
	};
	// Gap k sits just behind others[k] (the last gap just in front of the front-most layer).
	const gaps = others.map(({ draw }) => drawnAt(draw.z - 1));
	gaps.push(drawnAt((others.at(-1)?.draw.z ?? z) + 1));
	const firstChange = (k: number) =>
		views.findIndex((_, v) => gaps[k][v].some((value, index) => value !== gaps[k + 1][v][index]));
	const crossing = (k: number): Crossing | undefined => {
		const v = firstChange(k);
		if (v < 0) return;
		const { draw } = others[k];
		return {
			draw,
			back: draw.layer.role === 'bg',
			frame: anim.frames.findIndex((frame) => frame.cell === views[v].cell),
			facing: views[v].facing
		};
	};
	const overlapping = others.map((_, k) => firstChange(k) >= 0);
	let behind: Crossing | undefined, ahead: Crossing | undefined;
	for (let k = at - 1; k >= 0 && !behind; k--) if (overlapping[k]) behind = crossing(k);
	for (let k = at; k < others.length && !ahead; k++) if (overlapping[k]) ahead = crossing(k);
	const below = overlapping.slice(0, at).filter(Boolean).length;
	return {
		order,
		i,
		behind,
		ahead,
		position: below + 1,
		count: overlapping.filter(Boolean).length + 1
	};
}
/** A slot's overrides with its item's front moved by `offset` as a unit, including finer overrides that take precedence
 *  over the base depth: for every facing, or only `dir` (which keeps the all-facing rules and adds its own). */
function steppedOverrides(
	overrides: ZOverride[],
	layerZ: number,
	offset: number,
	dir?: DirectionName
) {
	const isBase = (o: ZOverride) => o.layer === 'fg' && o.dir === dir && !o.anim && o.cell == null;
	const base =
		overrides.findLast(isBase)?.z ??
		overrides.findLast((o) => o.layer === 'fg' && !o.dir && !o.anim && o.cell == null)?.z ??
		layerZ;
	return [
		...overrides.flatMap((o, index) => {
			if (isBase(o)) return [];
			if (o.layer !== 'fg' || (dir && o.dir && o.dir !== dir)) return [o];
			const shifted = { ...o, z: o.z + offset };
			if (!dir || o.dir) return [shifted];
			const replaced = overrides.some(
				(next, i) =>
					i > index &&
					next.layer === o.layer &&
					next.dir === dir &&
					next.anim === o.anim &&
					next.cell === o.cell
			);
			return (!o.anim && o.cell == null) || replaced ? [o] : [o, { ...shifted, dir }];
		}),
		{ layer: 'fg' as const, z: base + offset, ...(dir ? { dir } : {}) }
	];
}
/** The layers the item's front would cross with Send backward and Bring forward in the shown move and facing. */
export function itemLayerNeighbors(
	itemId: string,
	animId = ui.anim,
	dir: DirectionName = ui.dir,
	onlyDir = false
) {
	const place = layerStack(itemId, animId, dir, onlyDir);
	const named = (crossing?: Crossing) =>
		crossing && {
			itemId: crossing.draw.item.id,
			name: crossing.draw.item.name,
			slot: crossing.draw.item.slot,
			back: crossing.back,
			frame: crossing.frame,
			facing: crossing.facing
		};
	return { behind: named(place?.behind), ahead: named(place?.ahead) };
}
/** Where the item's front layer sits among the layers it visibly overlaps in the shown move (in every facing a step
 *  changes), counted from the back: `position` of `count`, the item included. Each step moves it by exactly one. */
export function itemLayerPosition(
	itemId: string,
	animId = ui.anim,
	dir: DirectionName = ui.dir,
	onlyDir = false
) {
	const stack = layerStack(itemId, animId, dir, onlyDir);
	return stack && { position: stack.position, count: stack.count };
}
/** Move the item's front layer past the next layer it visibly crosses (all directions, or only the current one). Returns
 *  the playback frame where the change shows. */
export function moveLayer(
	itemId: string,
	step: 1 | -1,
	onlyDir: boolean,
	animId = ui.anim,
	facing: DirectionName = ui.dir,
	ladder: ZOverride[] = []
): number | undefined {
	const place = layerStack(itemId, animId, facing, onlyDir),
		target = step > 0 ? place?.ahead : place?.behind;
	if (!place || !target) return;
	const { slot, layer, z } = place.order[place.i];
	const stepped = steppedOverrides(
		slot.zOverrides ?? [],
		layer.z,
		target.draw.z + step - z,
		onlyDir ? facing : undefined
	);
	// A step back to a look the default order already draws (Back, then Forward) saves the default itself, so the order
	// reads as unchanged (no Reset) and exports clean.
	const defaults = [...stepped.filter((rule) => rule.layer !== 'fg'), ...structuredClone(ladder)];
	const next = drawsAlike(itemId, slot, stepped, defaults) ? defaults : stepped;
	commit(message(step > 0 ? 'history.bringForward' : 'history.sendBackward'), () => {
		slot.zOverrides = next;
	});
	return target.frame;
}
/** Whether two override sets for the item's slot draw the outfit with the item placed identically in every move,
 *  facing and frame. */
function drawsAlike(itemId: string, slot: Slot, a: ZOverride[], b: ZOverride[]) {
	const p = store.project;
	const placed = p ? placedOutfit(p, itemId) : null;
	if (!placed) return false;
	const { project, items } = placed,
		m = project.manifest;
	const withRules = (zOverrides: ZOverride[]) => ({
		...project,
		manifest: {
			...m,
			slots: m.slots.map((entry) => (entry.id === slot.id ? { ...entry, zOverrides } : entry))
		}
	});
	const first = withRules(a),
		second = withRules(b);
	for (const anim of m.rig.animations)
		for (const dir of m.rig.directions)
			for (const cell of new Set(anim.frames.map((frame) => frame.cell))) {
				const left = composeCell(first, items, anim.id, dir.id, cell).data,
					right = composeCell(second, items, anim.id, dir.id, cell).data;
				if (left.some((value, index) => value !== right[index])) return false;
			}
	return true;
}
/** Restore the foreground ladder. Back layers have their own authored positions. */
export function resetLayer(itemId: string, ladder: ZOverride[]) {
	const m = store.project!.manifest,
		slot = m.slots.find((s) => s.id === itemById(itemId)!.slot)!;
	commit(message('history.resetLayerOrder'), () => {
		slot.zOverrides = [
			...(slot.zOverrides ?? []).filter((rule) => rule.layer !== 'fg'),
			...structuredClone(ladder)
		];
	});
}

let itemPaletteRefresh = 0;
/** Show what a free local edit just saved, keeping the open outfit and inspector selection. */
async function refreshSaved(projectId: string, request: number) {
	announceContentSave(projectId);
	if (doc.id !== projectId || request !== openRequest) return;
	const refresh = ++itemPaletteRefresh;
	for (;;) {
		const revision = doc.rev,
			fresh = await loadProject(projectId);
		if (doc.id !== projectId || request !== openRequest || refresh !== itemPaletteRefresh) return;
		if (doc.rev !== revision) continue;
		store.project = fresh.project;
		store.exportRecord = fresh.rec;
		const manifest = fresh.project.manifest;
		const current = (fresh.rec as DressedRecord).dress?.current ??
			manifest.presets[0] ?? { items: {}, variants: {} };
		if (dressBase?.id === projectId) adoptOutfit(current, dressBase.current);
		dressBase = {
			id: projectId,
			slots: structuredClone(manifest.slots),
			presets: structuredClone(manifest.presets),
			rules: structuredClone(itemRules(manifest.items)),
			materials: structuredClone(manifest.materials),
			current
		};
		// As on open: items not stored with palettes get them here, after the stored baseline, so a save keeps them.
		deriveMaterials(fresh.project);
		doc.rev++;
		return;
	}
}

/** Save all changed facings together, leaving any untouched facings from other tabs alone. */
export async function saveMountSeatOffsets(
	id: string,
	changes: readonly { facing: DirectionName; before: MountSeatOffset; after: MountSeatOffset }[],
	checkWrite?: (storedRig?: Rig) => void
) {
	const request = openRequest;
	const changed = new LocalizedError(
		'The saved seat changed. Close the seat editor and try again.',
		'settings.seatChanged'
	);
	if (doc.id !== id || opening) throw changed;
	function updateOffsets(current: MountSeatOffsets | undefined) {
		if (doc.id !== id || request !== openRequest) throw changed;
		const offsets = { ...current };
		for (const { facing, before, after } of changes) {
			const saved = mountSeatOffset({ mountSeatOffsets: current }, facing);
			if (
				!DIRECTIONS.includes(facing) ||
				saved.x !== before.x ||
				saved.y !== before.y ||
				!validMountSeatOffset(after)
			)
				throw changed;
			if (after.x || after.y) offsets[facing] = after;
			else delete offsets[facing];
		}
		return Object.keys(offsets).length ? offsets : undefined;
	}
	if (id.startsWith('fixture:')) {
		if (!store.project || dressUnread === id) throw changed;
		const showOffsets = (offsets: MountSeatOffsets | undefined) => {
			const project = store.project;
			if (!project || doc.id !== id || request !== openRequest) return;
			project.manifest.rig.mountSeatOffsets = offsets;
			store.project = { ...project };
			doc.rev++;
		};
		const saved = await updateDemo(id, currentDress(), (dress) => {
			checkWrite?.();
			dress.mountSeatOffsets = updateOffsets(dress.mountSeatOffsets);
		}).catch(async (error: unknown) => {
			if (error === changed) {
				const { project } = await openFixture(id);
				showOffsets(project.manifest.rig.mountSeatOffsets);
			}
			throw error;
		});
		showOffsets(saved.mountSeatOffsets);
		return saved.mountSeatOffsets;
	}
	const record = await db
		.update<StoredProject>('projects', id, (record) => {
			if (doc.id !== id || request !== openRequest || record?.origin !== 'studio') throw changed;
			const { rig } = record.manifest;
			checkWrite?.(rig);
			const offsets = updateOffsets(rig.mountSeatOffsets);
			if (offsets) rig.mountSeatOffsets = offsets;
			else delete rig.mountSeatOffsets;
			record.savedAt = new Date().toISOString();
			return record;
		})
		.catch(async (error: unknown) => {
			if (error === changed) await refreshSaved(id, request);
			throw error;
		});
	syncProjectRef(record);
	try {
		await refreshSaved(id, request);
	} catch (error) {
		toast(errorMessage(error), { tone: 'danger', error });
	}
	return record.manifest.rig.mountSeatOffsets;
}
/** Change what a demo's own record holds, made from `unsaved` while it has none, and list its new look. */
async function updateDemo(id: string, unsaved: DressState, edit: (dress: DressState) => void) {
	const key = `dress-${id}`;
	const fallback = structuredClone(unsaved);
	const saved = await db.update<DressState>(
		'projects',
		key,
		(record) => {
			const dress: DressState & { id: string; kind: string } = {
				id: key,
				kind: 'dress',
				...(record?.format === CURRENT_FORMAT ? record : fallback)
			};
			edit(dress);
			return dress;
		},
		[],
		(previous) => archiveFixtureDress(key, previous)
	);
	store.projects = store.projects.map((ref) =>
		ref.id === id ? { ...ref, look: stableStringify(saved) } : ref
	);
	return saved;
}
/** The link saved for a demo, or the one it is bundled with while none was chosen (null, or nothing saved), as
 *  openFixture shows it. */
const demoMount = (saved: DressState | undefined, bundled: Manifest) =>
	(saved?.format === CURRENT_FORMAT && saved.mount) || bundled.rig.mount;
/** Show choices saved with the open character, without reloading it: its unsaved outfit stays. */
function showChoices(id: string, request: number, edit: (manifest: Manifest) => void) {
	const project = store.project;
	if (!project || doc.id !== id || request !== openRequest) return;
	const riding = ({ rig, play }: Manifest) =>
		stableStringify([rig.mount ?? null, play?.ridingPose ?? null]);
	const before = riding(project.manifest);
	edit(project.manifest);
	store.project = { ...project };
	doc.rev++;
	// Any other choice leaves the clip picked in Preview alone.
	if (riding(project.manifest) === before) return;
	// Preview takes up or gives back the Riding pose as the character now rides or walks, whichever tab chose it.
	const anim = syncRiderPose(id, project.manifest, ui.anim);
	if (anim !== ui.anim) {
		ui.anim = anim;
		ui.frame = 0;
	}
}
const showMountLink = (id: string, request: number, link: MountLink | undefined) =>
	showChoices(id, request, ({ rig }) => {
		if (link) rig.mount = link;
		else delete rig.mount;
	});
const showPlay = (id: string, request: number, play: PlayChoices | undefined) =>
	showChoices(id, request, (manifest) => {
		if (play) manifest.play = play;
		else delete manifest.play;
	});
/** The listed summary of a character another tab saved: its record, or a demo's dress state. The tab that saved it told the
 *  others already, so this never announces it again. */
async function syncListedLook(id: string) {
	if (!id.startsWith('fixture:')) return syncStoredProject(id, false);
	const saved = await db.get<DressState>('projects', `dress-${id}`).catch(() => undefined);
	if (saved)
		store.projects = store.projects.map((ref) =>
			ref.id === id ? { ...ref, look: stableStringify(saved) } : ref
		);
}
/** Another tab saved the mount or Play choices of the character open here: show them, keeping this tab's unsaved outfit. */
async function followChoices(id: string) {
	if (opening === id) openingIdentityRevision++;
	if (doc.id !== id) return;
	const request = openRequest;
	// A choice this tab is saving stays shown; if that fails, it shows these.
	const followPlay = (play: PlayChoices | undefined) => {
		const saves = playSaves.get(id);
		if (saves) saves.saved = play;
		else showPlay(id, request, play);
	};
	if (id.startsWith('fixture:')) {
		const bundled = await fixtureManifest(id);
		const saved = await db.get<DressState>('projects', `dress-${id}`);
		showMountLink(id, request, demoMount(saved, bundled));
		followPlay(playChoices(saved?.play));
	} else {
		const record = await db.get<StoredProject>('projects', id);
		if (!record?.manifest) return;
		showMountLink(id, request, record.manifest.rig.mount);
		followPlay(record.manifest.play);
	}
}
/** Why a mount or Play choice was not saved, naming a full browser in words rather than the browser's own error. */
const choiceError = (error: unknown) =>
	(error as DOMException)?.name === 'QuotaExceededError'
		? new LocalizedError(
				'Your browser is out of space, so this choice was not saved. Delete something in Trash to free space.',
				'settings.choiceNoSpace'
			)
		: error;
/** Link the character `id` rides (NO_MOUNT for none), or give it back its default (null). A Studio choice like the seat
 *  offsets: saved at once, never undone. The default is stored as no link: the Griffin for a saved character, the bundled
 *  link for a demo. It replaces only the link shown here, so a choice another tab saved since is shown instead of
 *  overwritten. */
export async function saveMountLink(id: string, link: MountLink | null) {
	const request = openRequest;
	const changed = new LocalizedError(
		'The character changed. Open it again and try again.',
		'settings.mountLinkChanged'
	);
	const conflict = new LocalizedError(
		'The mount was changed in another tab. Choose it again here to replace it.',
		'settings.mountConflict'
	);
	if (doc.id !== id || opening || !store.project) throw changed;
	const shown = store.project.manifest.rig.mount?.character;
	const unchanged = (saved: MountLink | undefined) => {
		if (saved?.character !== shown) throw conflict;
	};
	const failure = async (error: unknown) => {
		if (error === conflict) await followChoices(id);
		return choiceError(error);
	};
	if (id.startsWith('fixture:')) {
		if (dressUnread === id) throw changed;
		const unsaved = currentDress();
		const bundled = await fixtureManifest(id);
		const saved = await updateDemo(id, unsaved, (dress) => {
			unchanged(demoMount(dress, bundled));
			dress.mount = storedMount(link, bundled.rig.mount);
		}).catch(async (error: unknown) => {
			throw await failure(error);
		});
		identityChannel?.postMessage({ choices: true, projectId: id });
		showMountLink(id, request, demoMount(saved, bundled));
		return;
	}
	const record = await db
		.update<StoredProject>('projects', id, (record) => {
			if (doc.id !== id || request !== openRequest || record?.origin !== 'studio') throw changed;
			unchanged(record.manifest.rig.mount);
			const stored = storedMount(link);
			if (stored) record.manifest.rig.mount = stored;
			else delete record.manifest.rig.mount;
			record.savedAt = new Date().toISOString();
			return record;
		})
		.catch(async (error: unknown) => {
			if (error === changed) await refreshSaved(id, request);
			throw await failure(error);
		});
	syncProjectRef(record);
	identityChannel?.postMessage({ choices: true, projectId: id });
	showMountLink(id, request, record.manifest.rig.mount);
}
/** Play choices shown before they are saved, by character: the saves still running, and what is saved so far. */
const playSaves = new Map<string, { running: number; saved?: PlayChoices }>();
/** Change what character `id`, open here or not, plays in Play mode and how it rides. A Studio choice like the mount
 *  link: saved at once with the character, never undone. The open character shows it right away, so quick steps build on
 *  each other, and shows what is saved again when that fails. `change` runs on what is saved now, so another tab's other
 *  choices stay. Returns the choices as saved. */
export async function savePlay(id: string, change: (play: PlayChoices) => PlayChoices) {
	const request = openRequest;
	const open = doc.id === id ? store.project : undefined;
	if (open && dressUnread === id)
		throw new LocalizedError(
			'The character changed. Open it again and try again.',
			'settings.mountLinkChanged'
		);
	const saves = playSaves.get(id) ?? { running: 0, saved: open?.manifest.play };
	playSaves.set(id, saves);
	saves.running++;
	if (open) showPlay(id, request, playChoices(change(open.manifest.play ?? {})));
	const edit = (kept: { play?: PlayChoices }) => {
		const play = playChoices(change(playChoices(kept.play) ?? {}));
		if (play) kept.play = play;
		else delete kept.play;
	};
	try {
		if (id.startsWith('fixture:')) {
			const unsaved = open ? currentDress() : dressOf((await openSource(id)).project.manifest);
			saves.saved = (await updateDemo(id, unsaved, edit)).play;
		} else {
			const record = await db.update<StoredProject>('projects', id, (record) => {
				if (record?.origin !== 'studio')
					throw new LocalizedError('This character is no longer saved.', 'detailsSheet.notSaved');
				const before = stableStringify(record.manifest.play ?? null);
				edit(record.manifest);
				if (stableStringify(record.manifest.play ?? null) !== before)
					record.savedAt = new Date().toISOString();
				return record;
			});
			saves.saved = record.manifest.play;
			syncProjectRef(record);
		}
		// A pending open may have read it before this save.
		if (opening === id) openingIdentityRevision++;
		identityChannel?.postMessage({ choices: true, projectId: id });
	} catch (error) {
		throw choiceError(error);
	} finally {
		if (!--saves.running) {
			playSaves.delete(id);
			showPlay(id, request, saves.saved);
		}
	}
	return saves.saved;
}
/** savePlay from a control: a failure shows in a toast. */
export const choosePlay = (id: string, change: (play: PlayChoices) => PlayChoices) =>
	savePlay(id, change).catch((error: unknown) =>
		toast(errorMessage(error), { tone: 'danger', error })
	);
/** Free, explicit correction of one saved item view; keep the open outfit and inspector selection. */
export async function matchItemPalette(
	projectId: string,
	itemId: string,
	anim: string,
	dir: DirectionName,
	reviewed: ItemPaletteRepairPlan
) {
	const request = openRequest;
	await flushSave();
	await withItemStep(projectId, itemId, message('itemPane.matchItemColors'), async (beforeWrite) =>
		(await itemRun()).matchItemColors(projectId, itemId, anim, dir, reviewed, beforeWrite)
	);
	await refreshSaved(projectId, request);
}

/** Show the open character as saved now, after another tab changed it. */
export const refreshCharacter = (projectId: string) => refreshSaved(projectId, openRequest);

/** Save a held item's stowed look (`stow`, a function of the saved one, or none to remove it) with its new cell images
 *  as one undoable item edit. The rest of the item is taken as saved now, so a rename made while it was generating
 *  stays. `shown` is the item as whoever asked saw it (stowVersion): held art or a look changed since is never replaced
 *  (errors.artChanged), and the open character then shows the change. `run` is the paid drawing it saves: the same write
 *  ends it, so a failed one keeps both the drawing and the look before. A look saved already saves nothing again. */
export async function saveStowedLook(
	projectId: string,
	itemId: string,
	stow: ItemStow | undefined | ((saved: ItemStow | undefined) => ItemStow),
	images: Map<Sha256, Img>,
	label: Message,
	shown: string,
	run?: StowRun
) {
	const request = openRequest;
	const alreadySaved = new Error('This stowed look is saved already.');
	await flushSave();
	const write = async (beforeWrite: BeforeWrite) => {
		const version = (m: Manifest) => {
			const entry = m.items.find(({ id }) => id === itemId);
			return stableStringify([stowVersion(m, entry), entry && itemContent(entry)]);
		};
		// As stored: loadProject leaves out a stowed look it cannot read, which must not count as a change below.
		const stored = await db.get<StoredProject>('projects', projectId);
		const read = stored && version(stored.manifest);
		const { rec } = await loadProject(projectId);
		const item = rec.manifest.items.find((entry) => entry.id === itemId);
		if (!item)
			throw new LocalizedError(
				'This item or move no longer exists.',
				'fixFrames.errors.targetGone'
			);
		const look = typeof stow === 'function' ? stow(item.stow) : stow;
		if (look === item.stow) throw alreadySaved;
		// Only the held art and the look must be as shown; any other edit meanwhile is kept, read here. The save then
		// replaces the item, so nothing but its name may change until then.
		if (stowVersion(rec.manifest, item) !== shown)
			throw new LocalizedError(
				'This item or its stowed look changed, so nothing was saved.',
				'itemPane.stow.errors.artChanged',
				{ name: item.name }
			);
		const next: Item = { ...item };
		if (look) next.stow = look;
		else delete next.stow;
		const blobs = await pngBlobs(images);
		await beforeWrite({ before: rec, after: withItem(rec, next) }, blobs);
		await saveItem(
			projectId,
			next,
			images,
			[],
			(current) => {
				if (version(current.manifest) !== read)
					throw new LocalizedError(
						'This item changed while saving. Try again.',
						'itemPane.stow.errors.saveChanged'
					);
			},
			undefined,
			blobs,
			run && endStowRun(run)
		);
	};
	try {
		await withItemStep(projectId, itemId, label, write);
	} catch (error) {
		await refreshSaved(projectId, request).catch((cause) => console.error('stow', cause));
		if (error !== alreadySaved) throw error;
		if (run) await dropStowRun(run);
		return;
	}
	// The save alone decides success: a view that cannot be read again is said, never taken for a look not saved.
	await refreshSaved(projectId, request).catch((error: unknown) =>
		toast(errorMessage(error), { tone: 'danger', error })
	);
}

// ---------- Fix frames ----------
export const frames = $state<{ item: string; anim: string; back?: 'item' | 'clip' }>({
	item: '',
	anim: ''
});
const framesModule = () => lazy(() => import('../lib/frames/save.ts'));
/** Open Fix frames for an item (the body when empty) and a move (the one playing when empty). `back` is the sheet it was
 *  opened from, which its Back returns to. */
export function openFrames(itemId = '', anim = '', back?: 'item' | 'clip') {
	const m = store.project?.manifest;
	if (!m) return;
	frames.back = back;
	frames.item = itemId || m.rig.baseItem;
	frames.anim =
		anim || (m.rig.animations.some((a) => a.id === ui.anim) ? ui.anim : m.rig.animations[0].id);
	ui.sheet = 'frames';
}
export function pausePreview() {
	const playing = ui.playing;
	ui.playing = false;
	return () => (ui.playing = playing);
}

export function framesBlocked(projectId = doc.id): LocalizedError | '' {
	if (!projectId.startsWith('rig-')) return '';
	return characterEditBlocked('fix frames of', projectId);
}
export async function prepareFrames(
	projectId: string,
	itemId: string,
	anim: string,
	files: FramesFile[]
) {
	await flushSave();
	return (await framesModule()).prepareFrames(projectId, itemId, anim, files);
}
/** Save one item's artwork change (`save` passes `beforeWrite` on to the edit) as one step, recorded once the save lands:
 *  written back as the whole idle character for the body (whose frames items are fitted to), or as just that item. The
 *  edit gives exactly the records its save checks and writes, so a change another tab made meanwhile is never taken for
 *  part of it. */
async function withItemStep<T>(
	projectId: string,
	itemId: string,
	label: Message,
	save: (beforeWrite: BeforeWrite) => Promise<T>
): Promise<{ result: T; step?: UndoStep; leftLooks?: boolean }> {
	const made: { step?: UndoStep; leftLooks?: boolean } = {};
	const result = await save(async ({ before, after }, written) => {
		made.leftLooks = leftLooksBehind(before, after);
		made.step = await prepareArtworkStep(
			{
				projectId,
				label,
				before,
				after,
				...(itemId === before.manifest.rig.baseItem
					? { action: 'replace body frames of' as const }
					: { itemId })
			},
			written
		);
	});
	recordArtworkStep(projectId, made.step);
	return { result, ...made };
}
/** Save a reviewed import as one history step, which the notice's Undo also reverses. `name` is how the sheet calls the
 *  target. */
export async function replaceFrames(
	prepared: PreparedFrames,
	name: string,
	onCommitted?: () => void
) {
	const request = openRequest,
		{ projectId, plan } = prepared;
	assertSetupIdle(projectId);
	const blocked = characterEditBlocked('fix frames of', projectId);
	if (blocked) throw blocked;
	const { step, leftLooks } = await duringCharacterEdit(() =>
		withItemStep(projectId, plan.itemId, message('fixFrames.title'), async (beforeWrite) => {
			const frames = await framesModule();
			assertSetupIdle(projectId);
			return frames.saveFrames(prepared, beforeWrite);
		})
	);
	onCommitted?.();
	await refreshSaved(projectId, request);
	if (step)
		toast(
			[
				message('fixFrames.replaced', { count: plan.changed.length, name }),
				...(leftLooks ? [message('itemDrafts.leftBehind')] : [])
			],
			{
				tone: leftLooks ? 'warning' : 'success',
				duration: 10000,
				action: () => undoStep(projectId, step),
				actionLabel: message('fixFrames.undo')
			}
		);
}
const standingSaveHeld = () =>
	new LocalizedError(
		'Wait for the current generation work to finish before fixing frames.',
		'state.finishBeforeFixFrames'
	);

/** Workspace copies allow body-frame editing without a PixelLab key. */
export const bodyEditorEnabled = () => workspaceCopy && !app.key;

export const bodyFittingReviewEnabled = () => !workspaceCopy || bodyEditorEnabled();

function assertBodyEditorAccess(enabled = bodyEditorEnabled) {
	if (!enabled())
		throw new LocalizedError(
			'Could not save these frames. Nothing was changed. Try again.',
			'fixFrames.errors.saveFailed'
		);
}

function assertBodyEditorTarget(projectId: string, request: number, enabled = bodyEditorEnabled) {
	if (doc.id !== projectId || request !== openRequest)
		throw new LocalizedError('This item or move no longer exists.', 'fixFrames.errors.targetGone');
	assertBodyEditorAccess(enabled);
	const blocked = framesBlocked();
	if (blocked) throw blocked;
	assertSetupIdle(projectId);
}

async function recordBodyEditorStep(
	projectId: string,
	{ before, after, blobs }: BodySaveChange,
	label: Message,
	notice: Message,
	enabled = bodyEditorEnabled
) {
	const step = await prepareArtworkStep(
		{ projectId, label, before, after, action: 'calibrate' },
		blobs
	);
	const apply = step?.edit;
	if (step && apply)
		step.edit = (redo) => {
			assertBodyEditorAccess(enabled);
			return apply(redo);
		};
	recordArtworkStep(projectId, step);
	if (step)
		toast(notice, {
			tone: 'success',
			duration: 10000,
			action: () => undoStep(projectId, step),
			actionLabel: message('fixFrames.undo')
		});
}

export async function finishUnifiedFrameSave(
	projectId: string,
	{ before, after, blobs }: BodySaveChange
) {
	const request = openRequest;
	const step = await prepareArtworkStep(
		{ projectId, label: message('history.frameEdit'), before, after, action: 'calibrate' },
		blobs
	);
	recordArtworkStep(projectId, step);
	if (step && leftLooksBehind(before, after))
		toast(message('itemDrafts.leftBehind'), { tone: 'warning' });
	await refreshSaved(projectId, request);
}

export async function saveEditorFittingReview(
	baseline: StoredProject,
	images: Project['images'],
	receipt: ExactFittingReceipt
) {
	const { id: projectId } = baseline;
	const request = openRequest;
	const changed = () =>
		new LocalizedError(
			'This fitting changed. Open the review again.',
			'imageEditor.fitting.changed'
		);
	await flushSave();
	assertBodyEditorTarget(projectId, request, bodyFittingReviewEnabled);
	const { prepareBodyFittingReviewSave } =
		await import('../lib/frames/body-fitting-review-save.ts');
	const prepared = await prepareBodyFittingReviewSave(baseline, images, receipt);
	if (prepared.status !== 'ready') throw changed();
	assertBodyEditorTarget(projectId, request, bodyFittingReviewEnabled);
	const result = await prepared.publish();
	if (result.status === 'active-work') throw standingSaveHeld();
	if (result.status !== 'applied' && result.status !== 'already-applied') throw changed();
	if (result.status === 'applied')
		await recordBodyEditorStep(
			projectId,
			result.change,
			message('imageEditor.fitting.review'),
			message('imageEditor.fitting.saved'),
			bodyFittingReviewEnabled
		);
	await refreshSaved(projectId, request);
}

/** Put a State saved before States were matched to the body's colors onto those colors: free and local, one history step
 *  that the notice's Undo (or Restore originals in Fix frames) reverses. `name` is how the Studio shows the State. Returns
 *  whether it changed the State; `rethrow` throws a failure instead of showing it, for a caller that reports it. */
export async function matchStateColors(anim: string, name: string, { rethrow = false } = {}) {
	const projectId = doc.id,
		request = openRequest;
	try {
		await flushSave();
		const prepared = await (await framesModule()).prepareStateColorMatch(projectId, anim);
		if (!prepared) {
			toast(message('stateColors.alreadyMatched', { name }));
			return false;
		}
		const { step } = await withItemStep(
			projectId,
			prepared.plan.itemId,
			message('stateColors.match'),
			async (beforeWrite) => (await framesModule()).saveFrames(prepared, beforeWrite)
		);
		await refreshSaved(projectId, request);
		if (step)
			toast(message('stateColors.matched', { name }), {
				tone: 'success',
				duration: 10000,
				action: () => undoStep(projectId, step),
				actionLabel: message('fixFrames.undo')
			});
		return true;
	} catch (error) {
		if (rethrow) throw error;
		console.error('match state colors', error);
		toast(errorTranslation(error) ?? message('fixFrames.errors.saveFailed'), {
			tone: 'danger',
			error
		});
		return false;
	}
}
/** Remove the parts one item's saved frames have past its standing design, and its lone white hem px, as one history step
 *  (Restore originals in Fix frames also reverses it). With `batch` the caller makes the step, from the sides it is given.
 *  Returns the frames changed, 0 when none would. */
async function cleanExtraParts(projectId: string, itemId: string, batch?: BeforeWrite) {
	assertSetupIdle(projectId);
	const blocked = characterEditBlocked('fix frames of', projectId);
	if (blocked) throw blocked;
	const frames = await framesModule(),
		prepared = await frames.prepareExtraParts(projectId, itemId);
	if (!prepared) return { frames: 0, step: undefined };
	// Preparing takes a while: check again right before the write, as replaceFrames does.
	const save = (beforeWrite: BeforeWrite) => {
		assertSetupIdle(projectId);
		const blocked = characterEditBlocked('fix frames of', projectId);
		if (blocked) throw blocked;
		return frames.saveExtraParts(prepared, beforeWrite);
	};
	if (batch) {
		await duringCharacterEdit(() => save(batch));
		return { frames: prepared.frames, step: undefined };
	}
	const { step } = await duringCharacterEdit(() =>
		withItemStep(projectId, itemId, message('itemPane.removeExtraParts'), save)
	);
	return { frames: prepared.frames, step };
}
/** Free: Remove extra parts for one item (the item pane's row). `rethrow` throws a failure instead of showing it, for a
 *  caller that reports it. Returns the frames changed. */
export async function removeExtraParts(itemId: string, { rethrow = false } = {}) {
	const projectId = doc.id,
		request = openRequest,
		name = itemById(itemId)?.name ?? '';
	try {
		await flushSave();
		const { frames, step } = await cleanExtraParts(projectId, itemId);
		await refreshSaved(projectId, request);
		if (!frames) toast(message('itemPane.noExtraParts', { name }));
		else if (step)
			toast(message('itemPane.extraPartsRemoved', { count: frames, name }), {
				tone: 'success',
				duration: 10000,
				action: () => undoStep(projectId, step),
				actionLabel: message('fixFrames.undo')
			});
		return frames;
	} catch (error) {
		if (rethrow) throw error;
		console.error('remove extra parts', error);
		toast(errorTranslation(error) ?? message('fixFrames.errors.saveFailed'), {
			tone: 'danger',
			error
		});
		return 0;
	}
}
/** One history step for items cleaned together: their records before the first save and after the last, so Undo and
 *  Redo write all of them at once. */
async function recordBatch(projectId: string, batch: ExtraPartsBatch) {
	if (!batch.before || !batch.after) return undefined;
	const step = await prepareArtworkStep(
		{
			projectId,
			label: message('itemPane.removeExtraParts'),
			before: batch.before,
			after: batch.after,
			itemIds: batch.itemIds
		},
		batch.written
	);
	recordArtworkStep(projectId, step);
	return step;
}
interface ExtraPartsBatch {
	before?: StoredProject;
	after?: StoredProject;
	itemIds: string[];
	written: Map<string, Blob>;
}
/** Free: Remove extra parts for every item of the open character that has them, as one history step. Items are judged only
 *  when asked (never as the character opens). `rethrow` throws a failure instead of showing it, or returns it as `failed`
 *  once some items were cleaned. Returns the items and frames changed. */
export async function removeAllExtraParts({ rethrow = false } = {}) {
	const projectId = doc.id,
		request = openRequest,
		done = { items: 0, frames: 0, changed: [] as { itemId: string; frames: number }[] },
		batch: ExtraPartsBatch = { itemIds: [], written: new Map() };
	let recorded = false;
	// Each item's sides are its own save's: another tab may edit an item between two saves, and Undo must neither drop that
	// edit nor accept it as this step's result.
	const withOwn = (into: StoredProject | undefined, from: StoredProject, id: string) => {
		const own = from.manifest.items.find((it) => it.id === id);
		return !into || !own
			? from
			: {
					...into,
					manifest: {
						...into.manifest,
						items: into.manifest.items.map((it) => (it.id === id ? own : it))
					}
				};
	};
	const save =
		(id: string): BeforeWrite =>
		async ({ before, after }, written) => {
			batch.before = withOwn(batch.before, before, id);
			batch.after = withOwn(batch.after, after, id);
			for (const [key, blob] of written) batch.written.set(key, blob);
		};
	try {
		await flushSave();
		const project = doc.id === projectId ? store.project : null;
		const ids: string[] = [];
		// Judging every item at once froze the page on a large library: judge one per task, and only those it can clean.
		for (const item of project?.manifest.items ?? []) {
			if (!cleansExtraParts(project!, item)) continue;
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
			if (extraPartsMoves(project!, item.id).length) ids.push(item.id);
		}
		for (const id of ids) {
			// Another character opened meanwhile: what is done stays, as one step of its own history.
			if (openRequest !== request) break;
			const { frames } = await cleanExtraParts(projectId, id, save(id));
			if (!frames) continue;
			batch.itemIds.push(id);
			done.items++;
			done.frames += frames;
			done.changed.push({ itemId: id, frames });
		}
		const step = await recordBatch(projectId, batch);
		recorded = true;
		await refreshSaved(projectId, request);
		if (!done.items) toast(message('characterActions.noExtraParts'));
		else
			toast(message('characterActions.extraPartsRemoved', { count: done.items }), {
				tone: 'success',
				duration: 10000,
				...(step && {
					action: () => undoStep(projectId, step),
					actionLabel: message('fixFrames.undo')
				})
			});
		return done;
	} catch (error) {
		// Recording the saved part must not hide the failure being reported.
		if (done.items && !recorded)
			await recordBatch(projectId, batch)
				.then(() => refreshSaved(projectId, request))
				.catch((cause) => console.error('remove extra parts: record the saved items', cause));
		// Items already cleaned stay cleaned and undoable: a caller that reports it hears both.
		if (rethrow && !done.items) throw error;
		if (rethrow) return { ...done, failed: error instanceof Error ? error.message : String(error) };
		console.error('remove extra parts', error);
		toast(errorTranslation(error) ?? message('fixFrames.errors.saveFailed'), {
			tone: 'danger',
			error
		});
		return done;
	}
}
/** Restore every edited frame of an item, as one history step. Returns how many frames it restored; `rethrow` throws a
 *  failure instead of showing it, for a caller that reports it. */
export async function restoreFrames(projectId: string, itemId: string, { rethrow = false } = {}) {
	const request = openRequest;
	try {
		await flushSave();
		assertSetupIdle(projectId);
		const blocked = characterEditBlocked('fix frames of', projectId);
		if (blocked) throw blocked;
		const {
			result: count,
			step,
			leftLooks
		} = await duringCharacterEdit(() =>
			withItemStep(projectId, itemId, message('history.restoreOriginals'), async (beforeWrite) =>
				(await framesModule()).restoreFrames(projectId, itemId, beforeWrite)
			)
		);
		await refreshSaved(projectId, request);
		if (step) toast(message('fixFrames.restored', { count }), { tone: 'success' });
		if (leftLooks) toast(message('itemDrafts.leftBehind'), { tone: 'warning' });
		return count;
	} catch (error) {
		if (rethrow) throw error;
		console.error('fix frames', error);
		toast(errorTranslation(error) ?? message('fixFrames.errors.saveFailed'), {
			tone: 'danger',
			error
		});
		return 0;
	}
}

/** Move a saved item to Trash in its stored record, open or not, and say so with Undo. Returns the recovery entry. */
async function trashStoredItem(
	projectId: string,
	itemId: string,
	name: string,
	beforeToast?: () => void,
	expectedSlot?: string
) {
	let kept: RecentlyDeleted | undefined;
	const shifted = expectedSlot ? historyChanged() : undefined;
	try {
		kept = await deleteItem<RecentlyDeleted>(projectId, itemId, (rec) => {
			if (rec.appearanceEdits?.[itemId]) throw appearanceReviewHold();
			// Another tab may have deleted it already: nothing was removed, so nothing needs an entry.
			const live = rec.manifest.items.find((item) => item.id === itemId);
			if (shifted && live?.slot !== expectedSlot) throw shifted;
			if (!live) return undefined;
			const entry = deletedEntry({
				kind: 'items',
				record: rec,
				name,
				context: rec.manifest.name,
				scope: { itemIds: [itemId] }
			});
			return { key: entry.id, entry };
		});
	} catch (error) {
		if (shifted && error === shifted) return undefined;
		if ((error as DOMException)?.name === 'QuotaExceededError') throw quotaError();
		if (error instanceof LocalizedError) throw error;
		// Nothing was written, so the item is still there: say which one, not what the browser's storage reported.
		throw Object.assign(
			new LocalizedError(
				`${name} wasn't moved to Trash. Try again.`,
				'recentlyDeleted.errors.notMoved',
				{ name }
			),
			{ cause: error }
		);
	}
	await refreshRecentlyDeleted();
	notifyLibraryChanged(projectId);
	beforeToast?.();
	if (!kept) toast(message('state.removedName', { name }));
	else
		toast(message('state.removedName', { name }), {
			duration: 10000,
			actionLabel: message('common.undo'),
			action: () => void restoreDeleted(kept!.id)
		});
	return kept;
}
export async function removeItem(itemId: string, expectedSlot?: string) {
	const it = itemById(itemId);
	if (!it || isDemo()) return;
	const projectId = doc.id,
		request = openRequest;
	await flushEdits();
	// The deleted item cannot be inspected any more: close its pane first, so the notice that offers Undo is on screen.
	const kept = await trashStoredItem(
		projectId,
		itemId,
		it.name,
		() => {
			if (ui.sheet === 'item' && ui.selected === itemId) ui.sheet = null;
		},
		expectedSlot
	);
	if (expectedSlot && !kept) return;
	if (doc.id === projectId && request === openRequest) {
		// Quietly: the delete stays undoable, and only the slot it held is cleared from the live outfit.
		await openProject(projectId, { quiet: true });
		delete doc.drafts[it.slot];
		if (doc.items[it.slot] === itemId) doc.items[it.slot] = null;
		bump();
		save();
		if (kept) pushRecovery(message('history.deleteItem', { name: it.name }), kept.id);
	}
}

/** `removeItem` for the item's menu and pane: `landed` moves focus once the item is gone, and a failure stays on screen
 *  until it is dismissed. */
export const trashItem = (itemId: string, landed: () => unknown) =>
	removeItem(itemId).then(landed, (error) => toast(errorMessage(error), { tone: 'danger', error }));

export async function trashWardrobeSelection(
	ids: readonly string[],
	looks: ReadonlyMap<string, string[]>,
	checkWrite?: db.CharacterRemovalGuard
) {
	const projectId = doc.id;
	const request = openRequest;
	const m = store.project?.manifest;
	const initialDress = (record: StoredProject) => {
		const preset = record.manifest.presets[0];
		return { current: { items: { ...preset?.items }, variants: { ...preset?.variants } } };
	};
	const changed = () =>
		new LocalizedError('The selection changed. Review it and try again.', 'bulkEdit.changed');
	const items = ids.map((id) => itemById(id));
	if (
		(!ids.length && !looks.size) ||
		isDemo() ||
		!m ||
		(!checkWrite && items.some((item) => !item || outfitOnlyItem(item)))
	)
		throw changed();
	await flushEdits();
	const stillCurrent = () => doc.id === projectId && request === openRequest;
	if (!stillCurrent()) throw changed();
	const shop = looks.size ? await import('./itemVariations.svelte.ts') : undefined;
	const prepared = new Map(
		await Promise.all(
			[...looks].map(
				async ([batch, ids]) => [batch, await shop!.prepareTrashItemVariations(batch, ids)] as const
			)
		)
	);
	if (!stillCurrent()) throw changed();
	const count = ids.length + [...looks.values()].reduce((sum, group) => sum + group.length, 0);
	let entry: RecentlyDeleted | undefined;
	try {
		entry = await deleteItems<RecentlyDeleted>(
			projectId,
			ids,
			(rec, related) => {
				const moves = related<QueuedMove & { queued?: QueuedMove[] }>(MOVE_KEY);
				if (
					!stillCurrent() ||
					characterItemJobs(projectId, queue.snapshot().jobs).some(({ item }) =>
						ids.includes(item)
					) ||
					[moves, ...(moves?.queued ?? [])].some(
						(move) =>
							move?.projectId === projectId && move.spec?.items?.some((id) => ids.includes(id))
					)
				)
					throw changed();
				if (!rec.dress?.current) rec.dress = initialDress(rec);
				for (const group of prepared.values()) group.remove(rec);
			},
			(rec) => {
				if (ids.some((id) => rec.appearanceEdits?.[id])) throw appearanceReviewHold();
				if (
					ids.some(
						(id) =>
							pendingMoves(projectId, id).length ||
							!rec.manifest.items.some((item) => item.id === id && !outfitOnlyItem(item))
					)
				)
					throw changed();
				const entry = deletedEntry({
					kind: 'items',
					record: rec.dress?.current ? rec : { ...rec, dress: initialDress(rec) },
					name:
						count === 1
							? (rec.manifest.items.find((item) => item.id === ids[0])?.name ??
								[...prepared.values()][0].name)
							: displayMessage(message('bulkEdit.itemCount', { count, n: formatNumber(count) })),
					context: rec.manifest.name,
					scope: {
						itemIds: [...ids],
						...(prepared.size
							? {
									shopLooks: Object.fromEntries(
										[...prepared].map(([batch, group]) => [batch, group.looks])
									)
								}
							: {})
					}
				});
				return { key: entry.id, entry };
			},
			[MOVE_KEY],
			checkWrite
		);
	} catch (error) {
		if ((error as DOMException)?.name === 'QuotaExceededError') throw quotaError();
		throw error;
	}
	if (entry && viewing(projectId)) {
		if (ids.length) await openProject(projectId, { quiet: true });
		const current = store.exportRecord as DressedRecord | undefined;
		// The transaction already stored this outfit. A second save could overwrite a newer outfit in another tab.
		if (viewing(projectId) && current?.id === projectId) {
			for (const [slot, worn] of Object.entries(doc.items))
				if (worn && ids.includes(worn) && !itemById(worn))
					doc.items[slot] = current.dress?.current?.items[slot] ?? null;
			pushRecovery(message('history.deleteItem', { name: entry.name }), entry.id);
		}
	}
	await shop?.refreshShopAfterTrash(projectId);
	await refreshRecentlyDeleted();
	if (ids.length) notifyLibraryChanged(projectId);
	if (entry) {
		const id = entry.id;
		toast(message('state.removedName', { name: entry.name }), {
			duration: 10000,
			actionLabel: message('common.undo'),
			action: () => void restoreDeleted(id)
		});
	}
	return entry;
}

let relocating = $state(false);

type RelocatedSelections = {
	before: Preset['items'];
	after: Preset['items'];
};

function relocationChanges(before: Preset['items'], after: Preset['items']) {
	const slots = Object.keys({ ...before, ...after }).filter((slot) => before[slot] !== after[slot]);
	const pick = (items: Preset['items']) =>
		Object.fromEntries(
			slots.filter((slot) => Object.hasOwn(items, slot)).map((slot) => [slot, items[slot]])
		);
	return { before: pick(before), after: pick(after) };
}

function applyRelocatedSelections(
	items: Preset['items'],
	change: RelocatedSelections,
	redo: boolean,
	manifest?: Manifest
) {
	const [from, to] = redo ? [change.before, change.after] : [change.after, change.before];
	const slots = Object.keys({ ...from, ...to });
	if (slots.some((slot) => (items[slot] ?? null) !== (from[slot] ?? null))) {
		if (manifest) throw historyChanged();
		return false;
	}
	if (
		manifest &&
		Object.entries(to).some(
			([slot, id]) => id && !manifest.items.some((item) => item.id === id && item.slot === slot)
		)
	)
		throw historyChanged();
	for (const slot of slots) {
		if (Object.hasOwn(to, slot)) items[slot] = to[slot];
		else delete items[slot];
	}
	return true;
}

type RelocationSettings = Pick<Item, 'hides' | 'untucks' | 'twoHandedOutsideSlot'>;
type RelocationHistory = {
	redo: boolean;
	current: RelocatedSelections;
	presets: Map<string, RelocatedSelections>;
	before: RelocationSettings;
	after: RelocationSettings;
};

export function itemSlotTargets(manifest: Manifest, item: Item) {
	if (isDemo() || relocating || !canRelocateItem(manifest, item)) return [];
	return categories(manifest).filter((category) => {
		const target = slotDef(manifest, category.key);
		return target && canRelocateItem(manifest, item, target);
	});
}

/** Move saved equipment and its selections atomically. A history replay throws refusals for Undo/Redo to report. */
export async function moveItemToSlot(
	itemId: string,
	targetId: string,
	{
		showDestination = false,
		replay,
		rethrow = false
	}: {
		showDestination?: boolean;
		replay?: RelocationHistory;
		/** Throw a refusal or failure instead of showing it, for a caller that reports it (AI apps). */
		rethrow?: boolean;
	} = {}
): Promise<boolean> {
	const item = itemById(itemId),
		projectId = doc.id,
		request = openRequest;
	const refuse = (why: () => LocalizedError) => {
		if (!replay && !rethrow) return false;
		throw why();
	};
	if (!item || isDemo()) return refuse(historyChanged);
	if (relocating)
		return refuse(
			() =>
				new LocalizedError(
					'Another item is still moving. Try again when it finishes.',
					'wardrobe.itemMoving'
				)
		);
	relocating = true;
	if (edits !== savedEdits && !pendingSave) save();
	const startingEdits = edits;
	const previous = flushSave();
	const work = previous.then(async () => {
		if (openRequest !== request)
			return refuse(
				() =>
					new LocalizedError(
						'The character changed meanwhile. Try again.',
						'state.theCharacterChangedMeanwhileTryAgain'
					)
			);
		// The autosave failure was already reported; the move waits for it, as the record it would write is behind.
		if (savedEdits < startingEdits)
			return refuse(
				() =>
					new LocalizedError(
						'Your latest changes could not be saved. Resolve the storage error, then try again.',
						'history.saveFailed'
					)
			);
		const localSlots = structuredClone(store.project!.manifest.slots);
		const localPresets = structuredClone(store.project!.manifest.presets);
		let move!: Omit<RelocationHistory, 'redo'>;
		const record = await db.update<DressedRecord>(
			'projects',
			projectId,
			(rec, related) => {
				const savedGens = related<{ gens: Gen[] }>(GENS_KEY)?.gens ?? [],
					savedMove = related<QueuedMove & { queued?: QueuedMove[] }>(MOVE_KEY);
				// Only a move that poses this item holds it (another tab's moves are read from storage), as pendingMoves does here.
				const poses = (move?: QueuedMove) =>
					move?.projectId === projectId && !!move.spec?.items?.includes(itemId);
				if (
					itemStarting ||
					[...gens, ...savedGens].some(
						(gen) =>
							gen.draft.rigId === projectId &&
							!gen.draft.acceptedAt &&
							(gen.input.slot === item.slot || gen.input.slot === targetId)
					) ||
					pendingMoves(projectId, itemId).length ||
					poses(savedMove) ||
					savedMove?.queued?.some(poses)
				)
					throw new LocalizedError(
						'Finish or discard the related generation before moving this item.',
						'wardrobe.itemMoveBusy'
					);
				const manifest = rec?.manifest,
					live = manifest?.items.find((entry) => entry.id === itemId),
					target = manifest && slotDef(manifest, targetId),
					current =
						rec?.dress?.current ?? (manifest?.presets[0] && structuredClone(manifest.presets[0]));
				if (rec?.appearanceEdits?.[itemId]) throw appearanceReviewHold();
				// Being made or waiting for review is temporary: the move (or its Undo) can run once the item is saved.
				if (live && (live.status !== 'accepted' || live.pending?.length))
					throw new LocalizedError(
						'This item is still being made or reviewed. Try again once it is saved.',
						'wardrobe.itemNotReady'
					);
				if (
					!rec ||
					!manifest ||
					!live ||
					live.slot !== item.slot ||
					!target ||
					!canRelocateItem(manifest, live, target)
				)
					throw new LocalizedError(
						'The item or slot changed. Try again.',
						'wardrobe.itemMoveChanged'
					);
				const settings = ({ hides, untucks, twoHandedOutsideSlot }: Item): RelocationSettings => ({
					hides,
					untucks,
					twoHandedOutsideSlot
				});
				const before = settings(live);
				const presets = new Map(manifest.presets.map((outfit) => [outfit.id, { ...outfit.items }]));
				const moved = relocateItem(manifest, live, target)!;
				if (replay) {
					const [from, to] = replay.redo
						? [replay.before, replay.after]
						: [replay.after, replay.before];
					if (stableStringify(before) !== stableStringify(from)) throw historyChanged();
					Object.assign(moved, to);
				}
				for (const outfit of manifest.presets) {
					const change = replay?.presets.get(outfit.id);
					if (change) {
						outfit.items = { ...presets.get(outfit.id)! };
						applyRelocatedSelections(outfit.items, change, replay!.redo, manifest);
					} else if (outfit.items[targetId] === itemId) {
						outfit.items = settleHands(manifest, outfit.items, targetId).items;
					}
				}
				const currentBefore = { ...current?.items };
				if (current) {
					let changed = false;
					if (replay)
						applyRelocatedSelections(current.items, replay.current, replay.redo, manifest);
					if (relocateWornItem(current.items, itemId, item.slot, targetId, { replace: true })) {
						current.items = settleHands(manifest, current.items, targetId).items;
						changed = true;
					}
					if (changed || replay) rec.dress = { current };
				}
				move = {
					before,
					after: settings(moved),
					current: relocationChanges(currentBefore, current?.items ?? {}),
					presets: new Map(
						manifest.presets.flatMap((outfit) => {
							const change = relocationChanges(presets.get(outfit.id)!, outfit.items);
							return Object.keys({ ...change.before, ...change.after }).length
								? [[outfit.id, change]]
								: [];
						})
					)
				};
				rec.savedAt = new Date().toISOString();
				return rec;
			},
			[GENS_KEY, MOVE_KEY]
		);
		if (doc.id === projectId && openRequest === request && store.project) {
			const manifest = store.project.manifest,
				moved = record.manifest.items.find((entry) => entry.id === itemId)!;
			manifest.items = manifest.items.map((entry) => (entry.id === itemId ? moved : entry));
			manifest.slots = mergeSlotEdits(
				localSlots,
				manifest.slots,
				record.manifest.slots,
				busySlots(manifest)
			);
			manifest.presets = mergePresetEdits(localPresets, manifest.presets, record.manifest.presets);
			for (const outfit of manifest.presets)
				relocateWornItem(outfit.items, itemId, item.slot, targetId);
			const before = { ...doc.items };
			if (
				!applyRelocatedSelections(doc.items, move.current, true) &&
				relocateWornItem(doc.items, itemId, item.slot, targetId, { replace: true })
			)
				doc.items = settleHands(manifest, doc.items, targetId).items;
			for (const slot of Object.keys({ ...before, ...doc.items })) {
				if ((before[slot] ?? null) === (doc.items[slot] ?? null)) continue;
				delete doc.drafts[slot];
				discardSharedPreview(slot);
			}
			dressBase = {
				id: projectId,
				slots: structuredClone(record.manifest.slots),
				presets: structuredClone(record.manifest.presets),
				rules: structuredClone(itemRules(record.manifest.items)),
				materials: structuredClone(record.manifest.materials),
				current: structuredClone(
					record.dress?.current ?? record.manifest.presets[0] ?? { items: {}, variants: {} }
				)
			};
			store.exportRecord = record;
			if (showDestination) ui.group = targetId;
			bump();
			if (edits !== startingEdits) save();
			void refreshShared();
			// Moving it back runs the same checks, so a busy or changed category refuses the step and says why.
			if (!replay)
				pushStep(projectId, {
					label: message('history.moveItem', { name: item.name }),
					edit: (redo) =>
						moveItemToSlot(itemId, redo ? targetId : item.slot, { replay: { ...move, redo } })
				});
		}
		notifyLibraryChanged(projectId);
		const displaced = new Set(Object.values(move.current.before));
		for (const id of Object.values(move.current.after)) displaced.delete(id);
		displaced.delete(itemId);
		const names = record.manifest.items
			.filter(({ id }) => displaced.has(id))
			.map(({ name }) => name);
		const notices: Message[] = [
			message('wardrobe.itemMoved', {
				name: item.name,
				label: slotLabelMessage(record.manifest, targetId)
			})
		];
		if (names.length)
			notices.push(message('wardrobe.moveItemTookOff', { names: names.join(', ') }));
		toast(notices.length === 1 ? notices[0] : notices);
		return true;
	});
	const handled = work.catch((error: unknown) => {
		if (replay || rethrow) throw error;
		const reason = errorMessage(error);
		if (typeof reason !== 'string' && reason.key === 'wardrobe.itemMoveBusy')
			toast(reason, {
				tone: 'warning',
				report: false,
				// The notice's action is how the person resolves the block, so it never expires on its own.
				duration: 0,
				action: () => openPendingWork({ projectId, slots: [item.slot, targetId] })
			});
		else toast(message('state.couldNotSaveReason', { reason }), { tone: 'danger', error });
		return false;
	});
	// Never a rejected chain: every later save would wait on it and fail.
	saving = handled.then(
		() => undefined,
		() => undefined
	);
	try {
		return await handled;
	} finally {
		relocating = false;
	}
}

// ---------- items from other characters ----------
class Shared {
	items = $state.raw<SharedItem[]>([]);
	adding = $state('');
	/** A failed read shows in the wardrobe where the items would be, without displacing startup notices. */
	error = $state<Message | ''>('');
	framesError = $state<Message | ''>('');
	/** Items left out because their images could not be read (each logged). */
	skipped = $state(0);
	/** Frames each exact copy of the open character can take from its source for free, by item id. */
	free = $state.raw<Record<string, number>>({});
}
export const shared = new Shared();
export const sharedKey = (entry: SharedItem) => `shared:${entry.sourceId}/${entry.item.id}`;
let sharedRequest = 0;
let sharedTarget = '';
let savedOffers: Awaited<ReturnType<typeof listShared>> | undefined;
/** Re-read items offered to the open character, including the bundled demo only when opted in. */
export async function refreshShared() {
	const request = ++sharedRequest,
		project = store.project,
		id = doc.id;
	if (!project || sharedTarget !== id) {
		sharedTarget = id;
		savedOffers = undefined;
		shared.items = [];
		shared.error = '';
		shared.framesError = '';
		shared.skipped = 0;
		shared.free = {};
	}
	if (!project) return;
	const includeDemo = !id.startsWith('fixture:') && demoItemsShown();
	if (!includeDemo && savedOffers) {
		shared.items = savedOffers.items;
		shared.skipped = savedOffers.skipped;
	}
	try {
		const unchecked: string[] = [];
		let why: Message | string | undefined;
		const [saved] = await Promise.all([
			listShared(id, project.manifest, project.images),
			freeFrames(project.manifest, (item, error) => {
				console.error('copy frames', item.id, error);
				unchecked.push(item.name);
				why ??= errorMessage(error);
			}).then(
				(free) => {
					if (request !== sharedRequest) return;
					shared.free = free;
					shared.framesError =
						unchecked.length === 1
							? message('state.couldNotCheckNamedFrames', { names: unchecked, reason: why })
							: unchecked.length
								? message('state.couldNotCheckSeveralFrames', { names: unchecked })
								: '';
				},
				(error: unknown) => {
					console.error('copy frames', error);
					if (request !== sharedRequest) return;
					shared.free = {};
					shared.framesError = message('state.couldNotCheckCopiedFrames', {
						reason: errorMessage(error)
					});
				}
			)
		]);
		if (request !== sharedRequest) return saved.items;
		savedOffers = saved;
		if (!includeDemo || !shared.items.some((item) => item.sourceId === DEMO)) {
			shared.items = saved.items;
			shared.skipped = saved.skipped;
		}
		shared.error = '';
		if (!includeDemo) return saved.items;
		const demo = await demoSource().catch((error) => {
			console.warn('demo items unavailable', error);
			return undefined;
		});
		if (request !== sharedRequest) return saved.items;
		const listed = demo
			? await listShared(id, project.manifest, project.images, [demo])
			: { items: saved.items, skipped: saved.skipped + 1 };
		if (request === sharedRequest) {
			shared.items = listed.items;
			shared.skipped = listed.skipped;
		}
		return listed.items;
	} catch (e) {
		console.error('shared', e);
		if (request === sharedRequest)
			shared.error = message('state.couldNotReadSharedItems', { reason: errorMessage(e) });
	}
}
/** The bundled demo, offered as a source to the saved characters with its current colors (its images are not stored). */
async function demoSource(): Promise<BundledSource> {
	const { project, current } = await openFixture(DEMO);
	return {
		id: DEMO,
		manifest: project.manifest,
		variants: current?.variants ?? project.manifest.presets[0]?.variants ?? {},
		images: project.images
	};
}
let sharedSoon: ReturnType<typeof setTimeout> | undefined;
/** Re-read once activity settles (another tab's drafts change on every job update). */
function refreshSharedSoon() {
	clearTimeout(sharedSoon);
	sharedSoon = setTimeout(() => void refreshShared(), 1500);
}
export async function addShared(entry: SharedItem, assertPreview?: () => void) {
	assertPreview?.();
	if (shared.adding) return;
	if (isDemo()) return copyDemoAndAdd(entry);
	const id = doc.id,
		slot = entry.item.slot,
		key = sharedKey(entry);
	let preview = sharedPreviews.slots[slot];
	if (!preview || sharedKey(preview.entry) !== key) {
		await previewShared(entry);
		preview = sharedPreviews.slots[slot];
	}
	if (shared.adding || !preview || sharedKey(preview.entry) !== key || !viewing(id)) return;
	const request = openRequest;
	const selected = preview;
	shared.adding = key;
	try {
		const blobs = await sharedCopyBlobs([preview.copy]);
		await prepareWorkspaceExport();
		if (request !== openRequest || !viewing(id)) return;
		const { copy } = preview;
		let item = copy.item;
		await db.updateCharacter<StoredProject>(id, blobs, (record) => {
			assertPreview?.();
			if (!record) throw new Error('This character was removed.');
			const existing = record.manifest.items.find(
				(it) =>
					!outfitOnlyItem(it) &&
					it.status === 'accepted' &&
					it.copiedFrom?.id === copy.item.copiedFrom?.id &&
					itemKey(it, id) === itemKey(copy.item, id)
			);
			item = existing ?? installSharedSnapshot(record.manifest, copy);
			record.savedAt = new Date().toISOString();
			return record;
		});
		notifyLibraryChanged(id);
		if (assertPreview && (request !== openRequest || !viewing(id))) return item;
		if (request !== openRequest || !viewing(id)) return;
		const stillWorn = sharedPreviews.slots[slot] === selected;
		if (stillWorn) discardSharedPreview(slot);
		const sequence = previewSequence;
		const savedWear = doc.items[slot];
		await openProject(id, { quiet: true });
		if (viewing(id) && stillWorn && previewSequence === sequence && doc.items[slot] === savedWear)
			announceSharedKeep(entry, item);
		void refreshShared();
		if (assertPreview || viewing(id)) return item;
	} catch (error) {
		if (assertPreview) throw error;
		toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
			error,
			tone: 'danger'
		});
	} finally {
		shared.adding = '';
	}
}

function announceSharedKeep(entry: SharedItem, item: Item, openedDemoCopy = false) {
	const projectId = doc.id;
	const note = doc.id === projectId ? wear(item.id, true) : undefined,
		shown = doc.id === projectId ? revealSlot(item.slot) : undefined;
	const sourceFrame = entry.source.rig.cell;
	const targetFrame = store.project?.manifest.rig.cell;
	const status = message(
		item.unfitted
			? sourceFrame.w === targetFrame?.w && sourceFrame.h === targetFrame.h
				? 'state.wearingUnfitted'
				: 'state.wearingUnfittedAtSize'
			: item.refit
				? 'state.fittedItem'
				: 'state.copiedSharedItem',
		{ name: item.name, sourceName: entry.sourceName, size: pixelSize(sourceFrame) }
	);
	const notices = openedDemoCopy ? [message('state.openedDemoCopy'), status] : [status];
	// A stowed look stays with the body it was drawn on (copies drop it).
	if (entry.item.stow && !item.keepInHand) notices.push(message('state.copyNoStowedLook'));
	if (doc.id === projectId && store.project) {
		const manifest = store.project.manifest;
		const gaps = missingMoves(manifest, item);
		if (gaps.length) {
			const ids = manifest.rig.animations;
			notices.push(
				gaps.length === 1
					? message('state.copyMissingOneMove', { move: displayMove(gaps[0], ids) })
					: message('state.copyMissingFrames', { moves: gaps.map((id) => displayMove(id, ids)) })
			);
		}
	}
	if (note) notices.push(note);
	if (shown) notices.push(shown);
	toast(notices, item.unfitted ? { tone: 'warning' } : undefined);
}

/** addShared's work, run while the caller holds `shared.adding`. `lead` opens its toast (what happened first). */
async function addEntry(entry: SharedItem, openedDemoCopy = false) {
	const key = sharedKey(entry),
		projectId = doc.id,
		request = openRequest;
	try {
		await flushSave();
		const item = await acceptCopy(
			entry.sourceId,
			entry.item.id,
			projectId,
			entry.images && {
				id: entry.sourceId,
				manifest: entry.source,
				variants: entry.variants,
				images: entry.images
			}
		);
		if (doc.id !== projectId || request !== openRequest) return;
		if (!item) {
			// The listed outcome was out of date: show what the list says now before offering anything.
			forgetFits();
			const latest = await refreshShared();
			if (doc.id !== projectId || request !== openRequest) return;
			const now = latest?.find((x) => sharedKey(x) === key);
			if (now?.fit === 'remake') ui.selected = key;
			else toast(message('state.nameChangedMeanwhileCheckItsTileAnd', { name: entry.item.name }));
			return;
		}
		await openProject(projectId, { quiet: true });
		if (viewing(projectId)) announceSharedKeep(entry, item, openedDemoCopy);
		await refreshShared();
	} catch (e) {
		toast(
			message('state.couldNotAddNameReason', {
				name: entry.item.name,
				reason: errorMessage(e)
			}),
			{ tone: 'danger' }
		);
	}
}

/** Free: copy the chosen items of an imported ZIP (`source`, not stored) into `projectId` one by one, exactly as tapping a
 *  shared tile would (exact copy, re-fit or worn as drawn); a name in use keeps both as "Name 2". One item that fails or no
 *  longer fits leaves the others to finish. Wears what was added; `notes` are what wearing took off and the categories it
 *  showed, as a shared tile's toast says them. */
export async function importItems(
	projectId: string,
	source: BundledSource,
	entries: readonly SharedItem[]
): Promise<{
	added: Item[];
	skipped: SharedItem[];
	failed: { entry: SharedItem; error: unknown }[];
	notes: Message[];
}> {
	if (shared.adding) throw new LocalizedError('Wait for the item being added.', 'itemImport.busy');
	shared.adding = 'import';
	const added: Item[] = [],
		skipped: SharedItem[] = [],
		failed: { entry: SharedItem; error: unknown }[] = [],
		notes: Message[] = [];
	try {
		await flushSave();
		for (const entry of entries)
			try {
				const item = await acceptCopy(source.id, entry.item.id, projectId, source, {
					numberName: true
				});
				if (item) added.push(item);
				else skipped.push(entry);
			} catch (error) {
				failed.push({ entry, error });
			}
	} finally {
		shared.adding = '';
		if (added.length) {
			forgetFits();
			await openProject(projectId, { quiet: true });
			if (doc.id === projectId) {
				for (const item of added) {
					const note = wear(item.id, true);
					if (note) notes.push(note);
				}
				for (const slot of new Set(added.map((item) => item.slot))) {
					const shown = revealSlot(slot);
					if (shown) notes.push(shown);
				}
			}
			void refreshShared();
		}
	}
	return { added, skipped, failed, notes };
}

/** A hand-drawn item (lib/handmade/item.ts), added free to the character and put on, like an imported one. */
export async function addHandItem(
	projectId: string,
	input: Omit<HandItemInput, 'id'>,
	/** The Standing art it was drawn on (standingArt). */
	standing: string,
	/** An automated intake can still be canceled or lose its remote account while the pixels are being prepared. */
	checkIntake?: () => void
): Promise<{ item: Item; notes: Message[]; worn: boolean }> {
	if (shared.adding) throw new LocalizedError('Wait for the item being added.', 'itemImport.busy');
	shared.adding = 'draw';
	let item: Item;
	try {
		await flushSave();
		const saved = await db.get<StoredProject>('projects', projectId);
		if (!saved) throw new LocalizedError('This character was removed.', 'drawing.error.removed');
		const made = await handItem(saved.manifest, {
			...input,
			id: `gear-${crypto.randomUUID()}`
		});
		item = made.item;
		await db.updateCharacter<StoredProject>(projectId, await pngBlobs(made.images), (rec) => {
			checkIntake?.();
			if (!rec) throw new LocalizedError('This character was removed.', 'drawing.error.removed');
			if (
				input.referenceSlotVersion &&
				handItemSlotVersion(rec.manifest, input.slot) !== input.referenceSlotVersion
			)
				throw lookSlotChanged();
			if (
				stableStringify(rec.manifest.rig) !== stableStringify(saved.manifest.rig) ||
				standingArt(rec.manifest) !== standing
			)
				throw new LocalizedError(
					'This character changed while you were drawing. Nothing was added; draw it again.',
					'drawing.error.changed'
				);
			const own = rec.manifest.items.filter((it) => it.slot !== 'body' && !it.variantOf);
			item.name = freeItemName(item.name, own);
			rec.manifest.items = withDefaultItemExportIds(rec.manifest.items);
			item.exportId = newItemExportId(rec.manifest.items, item);
			putItem(rec.manifest, item, slotLadder(rec.manifest.rig));
			rec.savedAt = new Date().toISOString();
			return rec;
		});
	} finally {
		shared.adding = '';
	}
	notifyLibraryChanged(projectId);
	const notes: Message[] = [];
	forgetFits();
	if (viewing(projectId)) await openProject(projectId, { quiet: true });
	else void syncStoredProject(projectId);
	// Worn only on the character still in view: another one picked meanwhile keeps its outfit.
	const worn = viewing(projectId);
	if (worn) {
		const note = wear(item.id, true);
		if (note) notes.push(note);
		const shown = revealSlot(item.slot);
		if (shown) notes.push(shown);
	}
	void refreshShared();
	return { item, notes, worn };
}

/** Where an import starts: Import items, Import moves or Import states opens, reading a dropped ZIP. */
export type ImportKind = 'items' | 'moves' | 'states';
type ImportOpening = {
	kind: ImportKind;
	projectId: string;
	files?: File[];
	group?: string;
	pixelLabId?: string;
};
let importOpening: ImportOpening | undefined;
/** `group`: the category an imported item made new again goes to when the character has none of its own. */
export function openImport(kind: ImportKind, files?: File[], group = ui.group) {
	importOpening = { kind, projectId: doc.id, files, group };
	ui.sheet = kind === 'items' ? 'importItems' : kind === 'moves' ? 'importMoves' : 'importStates';
}
/** Review saved artwork from the current character's link, including account-owned equipment. */
export function openPixelLabClipImport(kind: 'moves' | 'states') {
	const projectId = doc.id;
	const pixelLabId = activeStoredProject(projectId)?.character?.id;
	const screen = experience.creation;
	if (!pixelLabId || !screen || isDemo()) return;
	const open = () => {
		if (
			experience.creation !== screen ||
			activeStoredProject(projectId)?.character?.id !== pixelLabId
		)
			return;
		importOpening = { kind, projectId, pixelLabId };
		ui.sheet = kind === 'moves' ? 'importMoves' : 'importStates';
	};
	if (app.key && !app.keyRejected) open();
	else withKey(open);
}
/** Opens New move for the open character, or the form that redraws its saved move `redraw`. From the move's View and edit
 *  window (`returnTo`), Back returns there. Every sheet closes for it. */
export function openNewMove(redraw = '', returnTo: 'clip' | null = null, copyMove = '') {
	ui.copyMove = copyMove;
	ui.sheet = null;
	openCreation('move', doc.id, returnTo, redraw);
}
/** Opens New state for the open character, starting from `move` (else its last choice, else Standing). From the move's View
 *  and edit window (`returnTo`), Back returns there. */
export function openNewState(move = '', returnTo: 'clip' | null = null, copy = false) {
	ui.stateCaptureCopy = copy;
	ui.stateCaptureMove = move;
	ui.sheet = null;
	openCreation('state', doc.id, returnTo);
}
/** Opens New character, the creation screen on Characters' stage, over Characters or the Studio it was opened from (its
 *  Back returns there). Every sheet closes for it; an open New character stays as it is. */
export function openNewCharacter() {
	ui.sheet = null;
	if (experience.screen === 'creation' && experience.creation?.flow === 'character') return;
	if (experience.screen === 'creation') closeCreation();
	openCreation('character', '', experience.screen === 'studio' ? 'studio' : null);
}
/** Back, Escape and browser Back from a creation screen: its input stays in formDrafts, and the window it was opened
 *  from opens again. A click New character left waiting for another tab's jobs is canceled, as closing its sheet did. */
export function leaveCreation(returnToOpener = true) {
	if (handoffCreation) cancelWaitingForTab();
	const creation = closeCreation();
	if (returnToOpener && creation && experience.screen === 'studio') setMode(creation.mode);
	if (returnToOpener && creation?.returnTo === 'clip' && ui.clip) {
		ui.returnTo = 'clip';
		ui.sheet = 'clip';
	}
}
/** The import a sheet of `kind` was opened for, or undefined. Every Import items, Import moves and Import states sheet takes it
 *  as it opens, so a request is used once and never resurfaces later, for another sheet or character. */
export function takeImport(kind: ImportKind): ImportOpening | undefined {
	const opening = importOpening;
	importOpening = undefined;
	return opening?.kind === kind && opening.projectId === doc.id && !isDemo() ? opening : undefined;
}

/** Free: an exact copy takes the frames its source item gained since (moves added there), into the same item. Returns how
 *  many frames it copied. `rethrow` throws a failure instead of showing it, for a caller that reports it (AI apps). */
export async function copyFromSource(itemId: string, { rethrow = false } = {}) {
	const it = itemById(itemId);
	if (isDemo() || !it?.copiedFrom || shared.adding) return 0;
	const projectId = doc.id,
		request = openRequest,
		from = it.copiedFrom.name;
	shared.adding = itemId;
	try {
		await flushSave();
		const n = await copyMoreFrames(projectId, itemId);
		if (doc.id !== projectId || request !== openRequest) return n;
		if (n) {
			await openProject(projectId, { quiet: true });
			toast(message('state.copiedMoreFrames', { count: n, name: it.name, from }));
		} else toast(message('state.fromHasNoMoreFramesOfName', { from, name: it.name }));
		await refreshShared();
		return n;
	} catch (e) {
		if (rethrow) throw e;
		toast(
			message('state.couldNotCopyFramesOfNameReason', {
				name: it.name,
				reason: errorMessage(e)
			}),
			{ tone: 'danger' }
		);
		return 0;
	} finally {
		shared.adding = '';
	}
}

/** Free: an item takes the standing frames it lacks from its own saved designs. Nothing is generated. Returns the restored
 *  views ("move/direction"). `rethrow` throws a failure instead of showing it, for a caller that reports it (AI apps). */
export async function restoreFromDesign(itemId: string, { rethrow = false } = {}) {
	const it = itemById(itemId);
	if (isDemo() || !it || shared.adding) return [];
	const projectId = doc.id,
		request = openRequest;
	shared.adding = itemId;
	try {
		await flushSave();
		let views: string[] = [],
			failure: unknown,
			failed = false;
		try {
			views = await (await itemRun()).restoreStandingViews(projectId, itemId);
		} catch (e) {
			failed = true;
			failure = e;
			if (!rethrow)
				toast(message('state.restoreFailed', { name: it.name, reason: errorMessage(e) }), {
					error: e,
					tone: 'danger'
				});
		}
		if (doc.id !== projectId || request !== openRequest) {
			if (failed && rethrow) throw failure;
			return views;
		}
		// After a failure too: one of several standing moves may have been saved before it.
		if (views.length || failed) await openProject(projectId, { quiet: true });
		if (failed && rethrow) throw failure;
		if (doc.id !== projectId) return views; // another character was opened meanwhile: nothing here is about it
		if (views.length) {
			// Show what came back: the standing move, facing the first restored view.
			[ui.anim, ui.dir] = views[0].split('/') as [string, DirectionName];
			// The frame is checked like any other: a design that fails a check says so instead of passing as restored.
			const checks = itemById(itemId)?.qa?.clips,
				flagged = views.some((key) => {
					const status = checks?.[key.split('/').slice(0, 2).join('/')]?.status;
					return status === 'warn' || status === 'fail';
				});
			const restored = message('state.restoredStanding', {
				name: it.name,
				directions: views.map((key) =>
					displayDirectionInSentence(key.split('/')[1] as DirectionName)
				)
			});
			toast(
				flagged ? [restored, message('state.restoredQualityNotes')] : restored,
				flagged ? { tone: 'warning' } : undefined
			);
		} else if (!failed) toast(message('state.noStandingToRestore', { name: it.name }));
		await refreshShared();
		return views;
	} catch (e) {
		if (rethrow) throw e;
		toast(message('state.restoreFinishFailed', { name: it.name, reason: errorMessage(e) }), {
			error: e,
			tone: 'danger'
		});
		return [];
	} finally {
		shared.adding = '';
	}
}

/** Free: the demo never changes, so copy it (or open the copy made before) and add the item there, fitted to the copy afresh
 *  (the copy gains a standing move). An item the copy already has is worn instead. The tiles stay busy throughout, and
 *  nothing more happens once the player opens another character. */
async function copyDemoAndAdd(entry: SharedItem) {
	if (!isDemo() || shared.adding) return;
	shared.adding = sharedKey(entry);
	try {
		let id: string;
		try {
			id = await copyDemo();
		} catch (e) {
			toast(message('state.couldNotCopyTheDemoReason', { reason: errorMessage(e) }), {
				error: e,
				tone: 'danger'
			});
			return;
		}
		const request = openRequest;
		if (doc.id !== id) return;
		const latest = await refreshShared();
		if (doc.id !== id || request !== openRequest) return;
		const now = latest?.find((x) => x.sourceId === entry.sourceId && x.item.id === entry.item.id);
		// The copy may have been made before (the demo has one editable copy per body).
		if (now?.fit === 'remake') {
			ui.selected = sharedKey(now);
			toast(message('state.savedNameCanTBeWornOn', { name: entry.item.name }));
		} else if (now) await addEntry(now, true);
		else {
			const held = store.project?.manifest.items.find(
				(it) => it.status === 'accepted' && itemKey(it, id) === itemKey(entry.item, entry.sourceId)
			);
			if (!held)
				toast(
					message('state.nameIsNoLongerAvailableOnSourceName', {
						name: entry.item.name,
						sourceName: entry.sourceName
					}),
					{
						tone: 'warning'
					}
				);
			else {
				if (doc.items[held.slot] === held.id) ui.selected = held.id;
				else wear(held.id, true);
				toast(message('state.savedWearingItsNameNoGenerationsUsed', { name: held.name }));
			}
		}
	} finally {
		shared.adding = '';
	}
}

/** The demo is a bundled fixture; items are generated into an editable copy in IndexedDB. Opens the copy unless the player
 *  opened another character meanwhile. */
export async function copyDemo(stillOpening?: () => boolean): Promise<string> {
	const project = store.project!, // the open character when asked, not after the pipeline loads
		from = doc.id,
		request = openRequest;
	const id = await (await createFlow()).saveCopy(project, `${project.manifest.name} copy`, from);
	await refreshProjects();
	if (request === openRequest) await openProject(id, { canOpen: stillOpening });
	return id;
}

/** What a Rename sheet names: the character itself, or one of its items, outfits or moves. */
/** `back`: the sheet Rename was opened from, which Back and a saved rename return to. */
export type RenameOf = {
	itemId?: string;
	outfitId?: string;
	moveId?: string;
	/** The window Rename returns to (Back and after saving): an item's, a character's or Export. */
	back?: 'item' | 'details' | 'clip' | 'export';
};

/** Another saved character using this Export ID. That is allowed, as each game takes one, but the two clash in the same
 *  game. Cloud Sync can bring one in from another device, and Rename and Import allow one. */
export const characterExportIdHolder = (projectId: string, exportId: string | undefined) =>
	exportId === undefined
		? undefined
		: store.projects.find((entry) => entry.id !== projectId && entry.exportId === exportId);

/** Saved characters only, except outfits: a demo's outfits are part of its saved dress-up state. */
export function openRename(projectId: string, of: RenameOf = {}) {
	if (projectId.startsWith('fixture:') && !of.outfitId) return;
	ui.renameTarget = { projectId, ...of };
	ui.sheet = 'rename';
}

export async function renameProject(name: string) {
	if (!isDemo()) await saveIdentity(doc.id, {}, name);
}

type Identity = { name?: string; exportId?: string };
const identityTarget = (
	m: Manifest,
	of: Pick<RenameOf, 'itemId' | 'moveId'>
): Identity | undefined =>
	of.moveId
		? m.rig.animations.find((move) => move.id === of.moveId)
		: of.itemId
			? m.items.find((item) => item.id === of.itemId)
			: m;
function identityOf(m: Manifest, of: Pick<RenameOf, 'itemId' | 'moveId'>): Identity | undefined {
	const target = identityTarget(m, of);
	return target && { name: target.name, exportId: target.exportId };
}
/** Put back a name and export ID exactly, checked like any rename (another item may have taken that export ID since). */
function putIdentity(
	m: Manifest,
	projectId: string,
	of: Pick<RenameOf, 'itemId' | 'moveId'>,
	value: Identity
) {
	if (of.moveId) editMoveIdentity(m, of.moveId, value.name, value.exportId ?? of.moveId);
	else editIdentity(m, projectId, of.itemId, value.name, value.exportId);
	const target = identityTarget(m, of)!;
	for (const key of ['name', 'exportId'] as const)
		if (value[key] === undefined) delete target[key];
		else target[key] = value[key];
}
/** Write a name change to the saved record and show it here and in other tabs. */
async function writeIdentity(
	projectId: string,
	of: Pick<RenameOf, 'itemId' | 'moveId'>,
	edit: (m: Manifest) => void
) {
	const request = openRequest;
	const updated = await db.update<{ manifest?: Manifest }>('projects', projectId, (rec) => {
		if (!rec?.manifest)
			throw new LocalizedError(
				'This saved character is no longer available.',
				'directionsSheet.characterUnavailable'
			);
		if (of.itemId) rec.manifest.items = withDefaultItemExportIds(rec.manifest.items);
		else if (!of.moveId)
			rec.manifest.exportId = savedCharacterExportId(
				projectId,
				rec.manifest.name,
				rec.manifest.exportId
			);
		edit(rec.manifest);
		return rec;
	});
	if (opening === projectId) openingIdentityRevision++;
	applySavedIdentity(projectId, of, request, updated.manifest!);
	noteContentSave(projectId);
	identityChannel?.postMessage({ projectId, ...of });
	await refreshProjects();
	return updated.manifest!;
}
/** Rename a character, item or move, or change its export ID, as one history step. Its Undo and Redo write the saved record
 *  only while it still holds the other side, so a newer rename (here or in another tab) is never overwritten. */
export async function saveIdentity(
	projectId: string,
	of: Pick<RenameOf, 'itemId' | 'moveId'>,
	name: string | undefined,
	exportId?: string,
	checkWrite?: () => void
) {
	if (projectId.startsWith('fixture:')) return;
	const sides: { from?: Identity; to?: Identity } = {};
	const manifest = await writeIdentity(projectId, of, (m) => {
		checkWrite?.();
		sides.from = identityOf(m, of);
		if (of.moveId) editMoveIdentity(m, of.moveId, name, exportId);
		else editIdentity(m, projectId, of.itemId, name, exportId);
		sides.to = identityOf(m, of);
	});
	const { from, to } = sides;
	if (!from || !to) return;
	const clip = of.moveId && manifest.rig.animations.find(({ id }) => id === of.moveId);
	const result = {
		name: to.name ?? of.moveId ?? null,
		exportId: clip
			? moveExportId(clip, manifest.rig.animations)
			: of.itemId
				? (projectItemExportIds(manifest.items, manifest.rig.baseItem).get(of.itemId) ?? null)
				: savedCharacterExportId(projectId, manifest.name, manifest.exportId),
		changed: stableStringify(from) !== stableStringify(to)
	};
	if (!result.changed) return result;
	pushStep(projectId, {
		label: message(
			of.moveId
				? 'renameSheet.titleRenameMove'
				: of.itemId
					? 'renameSheet.titleRenameItem'
					: 'renameSheet.titleRenameCharacter'
		),
		edit: async (redo) => {
			await writeIdentity(projectId, of, (m) => {
				const [expect, target] = redo ? [from, to] : [to, from];
				if (stableStringify(identityOf(m, of)) !== stableStringify(expect)) throw historyChanged();
				putIdentity(m, projectId, of, target);
			});
		}
	});
	return result;
}

/** Save the description new moves use, as one history step that writes back only over the text it replaced. */
export async function saveDescription(projectId: string, looks: string) {
	const { saveLooks } = await setupFlow(),
		from = (await saveLooks(projectId, looks)).trim(),
		to = looks.trim();
	if (from === to) return;
	pushStep(projectId, {
		label: message('history.changeDescription'),
		edit: async (redo) => {
			await saveLooks(projectId, redo ? to : from, (saved) => {
				if (saved !== (redo ? from : to)) throw historyChanged();
			});
		}
	});
}

/** Outfits are dress-up state: renaming one is a step Undo reverses, like saving or deleting it. */
export function renameOutfit(outfitId: string, name: string | undefined, exportId?: string) {
	const m = store.project!.manifest;
	const presets = $state.snapshot(m.presets);
	editOutfitIdentity(presets, outfitId, name, exportId);
	commit(message('history.renameOutfit'), () => {
		m.presets = presets;
	});
}

function applySavedIdentity(
	projectId: string,
	{ itemId, moveId }: Pick<RenameOf, 'itemId' | 'moveId'>,
	request: number,
	manifest: Manifest
) {
	if (doc.id === projectId && openRequest === request && store.project) {
		const current = store.project.manifest;
		if (moveId) {
			const from = manifest.rig.animations.find((move) => move.id === moveId);
			if (from && current.rig.animations.some((move) => move.id === moveId)) {
				// New objects: lists keyed by move only redraw a move that is not the same object.
				current.rig = {
					...current.rig,
					// The saved move itself: paid-request consent compares the rig's JSON, key order included.
					animations: current.rig.animations.map((move) =>
						move.id === moveId ? structuredClone(from) : move
					)
				};
				bump();
			}
			return;
		}
		const from = itemId ? manifest.items.find((item) => item.id === itemId) : manifest;
		const to = itemId ? current.items.find((item) => item.id === itemId) : current;
		if (from && to) {
			to.name = from.name;
			if (from.exportId === undefined) delete to.exportId;
			else to.exportId = from.exportId;
			bump();
		}
	}
}

/** The Wardrobe tile of an item the stage draws: a worn draft, a shared item tried on, or a saved item (a stowed or tucked
 *  copy stands for its owner). Null when no tile shows it. */
export function wardrobeKey(item: Item): string | null {
	const id = item.variantOf ?? item.id,
		shown = sharedPreviews.slots[item.slot];
	if (doc.drafts[item.slot] === id) return `gen:${id}`;
	if (shown?.copy.item.id === id) return sharedKey(shown.entry);
	const saved = itemById(id);
	// Artwork a saved outfit keeps has no tile of its own.
	return saved && !outfitOnlyItem(saved) ? id : null;
}

/** Select the item drawn under the pointer on the stage: open the Wardrobe on its category and show its tile, never
 *  wear it. */
export function selectDrawn(item: Item): string | null {
	const key = wardrobeKey(item);
	if (!key) return null;
	ui.tab = 'wardrobe';
	setPanelOpen(true);
	ui.group = itemById(item.variantOf ?? item.id)?.slot ?? item.slot;
	ui.selected = key;
	ui.wardrobeUnfilter = key;
	// Reveal the tile again even when it was already selected and scrolled away.
	ui.wardrobeOpenRevision++;
	playAudioCue('press');
	return key;
}

/** Wear an item if it is off and select it; a worn item stays on. Wardrobe tiles toggle with `wear` instead. */
export function pick(id: string) {
	const it = itemById(id);
	if (it && (doc.items[it.slot] !== id || doc.drafts[it.slot])) wear(id);
	else ui.selected = id;
}

// ---------- item generations ----------
export const { REQUEST_TEXT, requestTextOf } = db;
const STOPPED = GENERATION_STOPPED;
const SETUP_STOPPED = 'Setup stopped. Review Activity before trying again.';
const REPAIR_REVIEW_RECOVERY =
	'The review could not be saved. Use saved frames to recover it without another charge.';
const halted = (r: { status?: string; requestText?: number | string; spec?: unknown }) =>
	r.status === 'failed' || r.status === 'review' || r.requestText !== requestTextOf(r.spec);
export interface Gen {
	draft: Draft;
	input: NewItemInput;
	phase: 'running' | 'review' | 'failed';
	status: string;
	error?: string | Message;
	canceled?: boolean;
	cancelSaveFailed?: boolean;
	requestText?: number;
}
export const gens = $state<Gen[]>([]);
const GENS_KEY = 'studio-drafts'; // projects store, no `manifest` -> ignored by project listings
// A saved draft stays visible until the accepted project is published, but must not resume after a reload.
/** Save the drafts this operation touched. A synced character revival may have restored other drafts meanwhile. */
function saveGens(
	ids: readonly string[],
	fresh?: string,
	redraw?: { projectId: string; input: NewItemInput }
) {
	const changed = new Set(ids);
	const next = new Map<string, Gen>();
	for (const g of $state.snapshot(gens)) {
		const id = g.draft.spec.id;
		// Retry removing an accepted draft if its earlier ledger write failed.
		if (g.draft.acceptedAt) changed.add(id);
		else if (changed.has(id)) next.set(id, g);
	}
	return db.update<{ id: string; gens: Gen[] }>(
		'projects',
		GENS_KEY,
		(saved, related) => {
			if (redraw) assertRedrawSlot(related<StoredProject>(redraw.projectId), redraw.input);
			const live = new Map((saved?.gens ?? []).map((g) => [g.draft.spec.id, g]));
			if (fresh && live.has(fresh))
				throw new LocalizedError(
					'This character or item changed. Reopen it and try again.',
					'state.thisCharacterOrItemChangedReopenIt'
				);
			for (const id of changed) {
				const g = next.get(id);
				if (g) live.set(id, g);
				else live.delete(id);
			}
			return { id: GENS_KEY, gens: [...live.values()] };
		},
		redraw ? [redraw.projectId] : []
	);
}

function assertRedrawSlot(record: StoredProject | undefined, input: NewItemInput) {
	if (!input.supersedes) return;
	if (
		!record?.manifest.items.some(
			({ id, slot, status }) =>
				id === input.supersedes && slot === input.slot && status === 'accepted'
		)
	)
		throw new LocalizedError(
			'This character or item changed. Reopen it and try again.',
			'state.thisCharacterOrItemChangedReopenIt'
		);
}

// One runner per draft: a second runItem on the same draft (e.g. the Studio remounting and loading the drafts again)
// re-rolls calls twice and pays twice (seen live). Drafts load once per page.
// Only the queue leader runs drafts, creates and moves (R6 P1-1: two tabs re-rolled the same draft and overwrote each
// other's studio-drafts). A follower tab shows the leader's drafts, re-read when the ledger changes, and takes over when
// the leader's tab closes.
const runningGens = new SvelteSet<string>();
const generationControllers = new Map<string, AbortController>();
const generationRuns = new Map<string, Promise<void>>();
export const paidItemCompletion = (id: string) => generationRuns.get(id);
const cancellationRequested = new Set<string>();
let loading: Promise<void> | null = null,
	gensReady = false,
	driving = false,
	takingOver = false,
	resumedHere = false,
	mirrored = '',
	mirrorAt = 0;
let takeOverRunning = $state(false);
let takeOverFailed = $state(false);
let draftRecoveryFailed = $state(false);
const deferredPaidFlows = new SvelteSet<'create' | 'move' | 'setup'>();
let itemStarting = $state(0);
let studioStartup = $state<'unmounted' | 'loading' | 'ready' | 'failed'>('unmounted');
export function startupBegan() {
	studioStartup = 'loading';
}
export const paidStudioReady = () =>
	automationEnabled() && !hmrReloading && !savedWorkLoadBlocker();
// A failed read rejects: an empty list would let the next save overwrite the stored drafts and cleanUp prune their records.
const readGens = async () =>
	uniqueBy(
		(await db.get<{ gens: Gen[] }>('projects', GENS_KEY))?.gens ?? [],
		(g) => g.draft.spec.id
	);
/** The ONLY way the list is replaced: one entry per draft id (already-persisted duplicates heal on the next save). Synchronous,
 * so no caller can splice with a length read before an await (the B13 regression that doubled every draft). */
function setGens(list: Gen[]) {
	const uniq = uniqueBy(list, (g) => g.draft.spec.id);
	mirrored = JSON.stringify(uniq);
	gens.splice(0, gens.length, ...uniq);
	takeOffGone();
}
/** Refresh drafts moved to or from Trash by cloud sync without replacing unrelated in-memory edits. */
function refreshSyncedDrafts(projectIds: readonly string[]) {
	if (!gensReady) return;
	void readGens()
		.then(async (saved) => {
			const savedIds = new Set(saved.map((g) => g.draft.spec.id));
			const candidates = new Set(
				gens.filter((g) => projectIds.includes(g.draft.rigId) && !savedIds.has(g.draft.spec.id))
			);
			const missing = new Set(
				(
					await Promise.all(
						projectIds.map(async (id) =>
							(await db.get<StoredProject>('projects', id)) ? undefined : id
						)
					)
				).filter(Boolean)
			);
			const retained = gens.filter((g) => !candidates.has(g) || !missing.has(g.draft.rigId));
			const known = new Set(retained.map((g) => g.draft.spec.id));
			const added = saved.filter(
				(g) => projectIds.includes(g.draft.rigId) && !known.has(g.draft.spec.id)
			);
			if (!added.length && retained.length === gens.length) return;
			setGens([...retained, ...added]);
			for (const g of gens)
				if (g.phase === 'review' && !store.results[g.draft.spec.id]) void readGenReview(g);
		})
		.catch((error: unknown) => console.error('cloud sync draft refresh', error));
}
/** A worn draft that failed or is gone (saved or discarded in another tab) comes off, so the item under it shows again. */
function takeOffGone() {
	for (const [slot, id] of Object.entries(doc.drafts))
		if (!gens.some((g) => g.draft.spec.id === id && g.phase !== 'failed')) delete doc.drafts[slot];
}
/** Once per page (a second call, e.g. a Studio remount, returns the same promise). */
export function loadGens(): Promise<void> {
	if (hmrReloading) return Promise.resolve();
	return (loading ??= (async () => {
		try {
			const wasFollower = queue.role === 'follower';
			const drafts = await readGens();
			// The previous owner could have written another draft before releasing the queue lock.
			setGens(wasFollower && queue.role !== 'follower' ? await readGens() : drafts);
		} catch (error) {
			draftRecoveryFailed = true;
			throw error;
		}
		gensReady = true;
		if (queue.role !== 'follower') drive();
		else {
			for (const g of gens) if (g.phase === 'review') void readGenReview(g);
			void mirrorElsewhereMove();
		}
	})());
}
function drive() {
	if (driving) return;
	driving = true;
	const outdated = gens.filter((g) => g.phase === 'running' && g.requestText !== REQUEST_TEXT);
	for (const g of outdated) Object.assign(g, { phase: 'failed', status: '', error: STOPPED });
	takeOffGone();
	if (outdated.length) void saveGens(outdated.map((g) => g.draft.spec.id));
	for (const g of gens)
		if (g.phase === 'running') void runGen(g);
		else if (g.phase === 'review') void readGenReview(g);
	void cleanUp(WEEK, false).catch((e) => console.error('cleanup', e)); // R6 P2-14: prune week-old records nothing needs (blobs: Clear finished only)
	if (!deleted.ready) void refreshRecentlyDeleted(); // once: expired deletions never look restorable
}
// ---------- a follower mirrors the move another tab runs ----------
/** The move another tab is running, read-only here: its Moves list shows it and the moves queued behind it. */
export const elsewhereMove = $state<{ current: ElsewhereMove | null }>({ current: null });
let elsewhereRead = 0;
/** Whether this tab only mirrors the queue: the work runs in another tab. */
export const workRunsInAnotherTab = () => characterJobsInOtherTab;
function clearElsewhereMove() {
	elsewhereRead++; // a read still in flight must not put it back
	elsewhereMove.current = null;
}
/** A follower reads the stored move record the leading tab updates; it never starts, stops or queues anything here. */
export async function mirrorElsewhereMove() {
	if (queue.role !== 'follower') {
		clearElsewhereMove();
		return;
	}
	const read = ++elsewhereRead;
	let raw: unknown;
	try {
		raw = await db.get('projects', MOVE_KEY);
	} catch (error) {
		console.error('move mirror', error); // keep the last mirror; a later read tries again
		return;
	}
	if (read !== elsewhereRead) return;
	const before = elsewhereMove.current,
		next = mirroredMove(raw);
	elsewhereMove.current = next;
	// The leading tab saved the move's outcome (a new move, its items, a review or a partial save) to the character. It
	// announces that too, but a message can be missed and an earlier release did not send one: re-read the character, or
	// the move vanishes here until it is reopened.
	if (before?.projectId.startsWith('rig-') && (!next || mirroredRun(next) !== mirroredRun(before)))
		libraryChangedHere([before.projectId]);
}
const mirroredRun = (move: ElsewhereMove) =>
	`${move.projectId}/${move.spec.id}/${move.spec.activityScope ?? move.spec.seed}`;
queue.subscribe((s) => {
	characterJobsPending = !queue.idle();
	characterJobsInOtherTab = s.role === 'follower';
	queueLedgerRecovering = s.recovering;
	queueRecoveryFailed = s.recoveryFailed;
	if (s.recoveryFailed && afterTakeOver) {
		cancelWaitingForTab();
		toast(message('state.update.loadFailed'), { tone: 'danger' });
	}
	if (s.role === 'follower') {
		deferredPaidFlows.clear();
		if (driving)
			driving = takingOver = resumedHere = createResumed = moveResumed = setupResumed = false;
		// A keyless owner can hand over existing receipts while an item runner is waiting for them.
		for (const controller of generationControllers.values()) controller.abort(queueOwnershipYield);
	}
	void resumeDeferredPaidFlows();
	runWaiting();
	if (driving) return;
	if (s.role !== 'follower') {
		if (!gensReady && (!draftRecoveryFailed || studioStartup !== 'ready')) return;
		clearElsewhereMove();
		void takeOver();
		return;
	}
	if (!gensReady) return;
	if (Date.now() - mirrorAt < 2000) return;
	mirrorAt = Date.now();
	void mirrorElsewhereMove();
	void readGens().then(
		(list) => {
			if (driving || JSON.stringify(list) === mirrored) return;
			setGens(list);
			refreshSharedSoon(); // the leader tab may have saved an item to another character
			for (const g of gens)
				if (g.phase === 'review' && !store.results[g.draft.spec.id]) void readGenReview(g);
		},
		(e) => console.error('drafts', e)
	);
});
/** This follower tab just became the leader: continue the old leader's drafts, create and move. */
async function takeOver() {
	if (driving || takingOver) return;
	takingOver = takeOverRunning = true;
	takeOverFailed = false;
	clearElsewhereMove(); // this tab now runs the stored move itself (resumeMove below)
	try {
		if (!draftRecoveryFailed) {
			const list = await readGens().catch((error: unknown) => {
				draftRecoveryFailed = true;
				cancelWaitingForTab();
				toast(message('state.savedItemDraftsCouldNotBeRead', { reason: errorMessage(error) }), {
					error,
					tone: 'danger'
				});
			});
			if (driving) return; // startup drove first; its own resumes follow and call startupResumed
			if (list) {
				setGens(list);
				drive();
			}
		}
		await resumeCreate();
		await resumeMove();
		await resumeSetup();
		resumedHere = true;
	} catch (e) {
		failTakeOver(e);
	} finally {
		takeOverRunning = false;
	}
	void resumeDeferredPaidFlows();
	runWaiting();
}

function failTakeOver(error: unknown) {
	takeOverFailed = true;
	cancelWaitingForTab();
	toast(message('state.thisTabCouldNotTakeOverThe', { reason: errorMessage(error) }), {
		error,
		tone: 'danger'
	});
}

/** Allow a connected follower to take over before starting a runner whose next paid step needs a key. */
function deferKeylessFlow(flow: 'create' | 'move' | 'setup'): boolean {
	if (queue.role !== 'leader' || queue.key) return false;
	deferredPaidFlows.add(flow);
	queue.setSavedWorkNeedsKey(true);
	return true;
}

async function resumeDeferredPaidFlows() {
	if (
		!deferredPaidFlows.size ||
		!queue.key ||
		queue.role === 'follower' ||
		studioStartup !== 'ready' ||
		takeOverRunning ||
		takeOverFailed
	)
		return;
	takeOverRunning = true;
	try {
		if (deferredPaidFlows.has('create')) await resumeCreate();
		if (deferredPaidFlows.has('move')) await resumeMove();
		if (deferredPaidFlows.has('setup')) await resumeSetup();
	} catch (error) {
		failTakeOver(error);
	} finally {
		takeOverRunning = false;
		if (!deferredPaidFlows.size) queue.setSavedWorkNeedsKey(false);
	}
	runWaiting();
}
/** Studio's startup resumes are done; as the leader, a click waiting from before can now run. */
export function startupResumed() {
	studioStartup = 'ready';
	if (queue.role !== 'follower') {
		if (draftRecoveryFailed) void takeOver();
		resumedHere = true;
		announceStoppedWork();
	}
	void resumeDeferredPaidFlows();
	runWaiting();
}
/** Stopped item drafts, moves, setups and new characters: each waits for the user and blocks related edits. */
/** A failed move or item job that holds the queue (it counts as stopped work once). */
export const stoppedMove = () => !!heldMove() && !!moving.error && !moveRunning;
const savedPartialMove = (error: unknown) =>
	error instanceof LocalizedError &&
	(error.translation.key === 'create.errors.partialPoseSaved' ||
		error.translation.key === 'create.errors.partialSavedRetry');

export function stoppedMoveDetails(jobs: readonly JobRec[]) {
	const scope = moving.spec?.activityScope;
	const recIds = moving.progress?.recIds;
	const related = jobs.filter(
		(job) => recIds?.includes(job.id) || (scope && job.activityScope === scope)
	);
	const key = moving.error instanceof LocalizedError ? moving.error.translation.key : '';
	const unknownCharge = related.some(
		(job) => job.method === 'POST' && (job.costUnknown || job.state === 'lost')
	);
	return {
		partialResultSaved:
			key === 'create.errors.partialPoseSaved' || key.startsWith('create.errors.partialSaved'),
		repairReviewPending: !!moving.repairReview,
		hasPendingJobs: related.some(live) || (scope ? false : null),
		mayHaveUnknownCharge: unknownCharge || (scope?.startsWith('paid:') ? false : null)
	};
}

export const moveInProgress = () => moveRunning || moveReviewPublishing || !!moveDismissal;
export const moveWorkBlock = () =>
	stoppedMove()
		? 'stopped_work'
		: moveInProgress()
			? 'busy'
			: moving.repairReview
				? 'move_review'
				: undefined;
export const stoppedWork = () =>
	gens.filter((g) => g.phase === 'failed').length +
	(stoppedMove() ? 1 : 0) +
	(heldSetup() && settingUp.error ? 1 : 0) +
	creates.filter((run) => !run.projectId && run.error && !run.running).length;
/** Work that stopped before this page loaded waits silently in its panel, so say so once. */
function announceStoppedWork() {
	const count = stoppedWork();
	// A warning: an error already shown stays visible, and the panel it opens is not covered.
	if (count)
		toast(message('state.stoppedWork', { count }), {
			tone: 'warning',
			report: false,
			duration: 10000,
			action: () => openPendingWork()
		});
}

/** `reported`: the failure already showed its own notice. */
export function startupFailed(error: unknown, reported = false) {
	studioStartup = 'failed';
	console.error('studio startup', error);
	if (!reported)
		toast(message('state.pixelDollCouldNotFinishLoadingYourSaved'), { tone: 'danger', error });
}

interface ItemAttemptConsent {
	projectId: string;
	gens: number;
	rig?: string;
	keyRevision?: number;
	joints?: ItemJointQuote;
	standingInputs?: Draft['standingInputs'];
	replaces?: { id: string; reviewed: string };
	paidScope?: string;
	explicitReview?: true;
}
export async function startItem(input: NewItemInput, consent?: ItemAttemptConsent) {
	if (hmrReloading) return false;
	if (relocating) {
		const request = openRequest;
		await saving;
		if (request !== openRequest) {
			toast(message('state.thisCharacterOrItemChangedReopenIt'), {
				tone: 'warning',
				report: false
			});
			return false;
		}
	}
	itemStarting++; // counted from the click, before the draft exists, so this tab keeps the jobs meanwhile
	try {
		return await startItemDraft(input, consent);
	} finally {
		itemStarting--;
	}
}
async function startItemDraft(input: NewItemInput, consent?: ItemAttemptConsent) {
	const projectId = consent?.projectId ?? doc.id;
	// Startup may still be reading the stored drafts: saving before they load would overwrite them.
	try {
		await loadGens();
	} catch (e) {
		toast(message('state.savedItemDraftsCouldNotBeRead', { reason: errorMessage(e) }), {
			error: e,
			tone: 'danger'
		});
		return false;
	}
	// A hidden category is shown before its first attempt, and a new custom category is saved before generation reads it.
	if (doc.id === projectId) {
		const shown = revealSlot(input.slot);
		if (shown) toast(shown);
	}
	await flushSave();
	const routes = await lazy(() => import('./itemRoute.ts'));
	const route = routes.itemRoute;
	const { assertItemStanding, reviewItemStanding, ItemStandingChangedError } =
		await import('../lib/items/run.ts');
	let ctx = await loadProject(projectId);
	assertRedrawSlot(ctx.rec, input);
	// Taking over another tab rehydrates drafts. Match reviewed content, not the old in-memory object.
	const replaced = consent?.replaces && gens.find((g) => g.draft.spec.id === consent.replaces!.id);
	if (
		doc.id !== projectId ||
		(consent?.keyRevision !== undefined && consent.keyRevision !== getKeyRevision()) ||
		(consent?.rig && JSON.stringify(ctx.rec.manifest.rig) !== consent.rig) ||
		(consent?.replaces &&
			(!replaced ||
				replaced.phase === 'running' ||
				settling.has(replaced.draft.spec.id) ||
				replaced.draft.acceptedAt ||
				stableStringify({ draft: replaced.draft, input: replaced.input, phase: replaced.phase }) !==
					consent.replaces.reviewed ||
				stableStringify({ ...replaced.input, ...(input.key ? { key: input.key } : {}) }) !==
					stableStringify(input)))
	) {
		// Try again may carry a measured key
		toast(message('state.thisCharacterOrItemChangedReopenIt'), {
			tone: 'warning',
			report: false
		});
		return false;
	}
	const plan = route.plan(ctx.rec.manifest.rig, ctx, input);
	let standingInputs = consent?.standingInputs;
	if (replaced) {
		assertItemStanding(replaced.draft, ctx.rec);
	} else if (consent) {
		const reviewed = reviewItemStanding(ctx.rec, {
			...routes.newItemSpec(ctx, input),
			method: plan.method
		});
		if (stableStringify(standingInputs) !== stableStringify(reviewed))
			throw new ItemStandingChangedError();
	}
	if (
		consent &&
		(!Number.isFinite(consent.gens) ||
			+(plan.gens + (consent.joints?.generations ?? 0)).toFixed(2) !== consent.gens)
	) {
		toast(message('state.theAttemptPriceChangedReviewTheCurrent'), {
			tone: 'warning',
			report: false
		});
		return false;
	}
	if (!allowsTier(plan.minimumTier)) return false;
	if (plan.jointViews.length) {
		if (!consent?.joints)
			throw new LocalizedError(
				'The source or quote changed. Check the cost again before generating.',
				'stateGeneration.changed'
			);
		({ ctx, standingInputs } = await fitItemStanding(
			ctx,
			input,
			plan,
			consent.joints,
			consent.keyRevision
		));
		const fitted = route.plan(ctx.rec.manifest.rig, ctx, input);
		if (fitted.jointViews.length || fitted.gens !== plan.gens || fitted.method !== plan.method)
			throw new LocalizedError(
				'The source or quote changed. Check the cost again before generating.',
				'stateGeneration.changed'
			);
	}
	const taken = gens.map((g) => g.draft.spec.id); // read and claimed with no await between: concurrent starts get distinct ids
	const draft = route.draft(ctx, input, taken);
	if (replaced) {
		if (draft.standingInputs)
			assertItemStanding({ ...draft, standingInputs: replaced.draft.standingInputs }, ctx.rec);
	} else if (consent && stableStringify(draft.standingInputs) !== stableStringify(standingInputs)) {
		throw new ItemStandingChangedError();
	}
	// The runner and the list must share a proxy so mutations persist and identity checks recognize this draft.
	const g = $state<Gen>({
		draft,
		input,
		phase: 'running',
		status: GENERATION_PHASES.starting,
		requestText: REQUEST_TEXT
	});
	if (consent?.paidScope) g.draft.activityScope = consent.paidScope;
	if (consent?.explicitReview) g.draft.explicitReview = true;
	const index = replaced ? gens.indexOf(replaced) : -1;
	if (replaced) gens.splice(index, 1, g);
	else gens.push(g);
	const selected = ui.selected;
	ui.selected = `gen:${g.draft.spec.id}`;
	ui.group = input.slot;
	try {
		const next = g.draft.spec.id,
			previous = replaced?.draft.spec.id;
		await saveGens(
			previous ? [previous, next] : [next],
			next === previous ? undefined : next,
			input.supersedes ? { projectId, input } : undefined
		);
	} catch (error) {
		const nextIndex = gens.indexOf(g);
		if (nextIndex >= 0) {
			if (replaced) gens.splice(nextIndex, 1, replaced);
			else gens.splice(nextIndex, 1);
		}
		ui.selected = selected;
		throw error;
	}
	if (g.draft.spec.standing && viewing(projectId) && ui.selected === `gen:${g.draft.spec.id}`) {
		ui.anim = g.draft.spec.standing;
		ui.frame = 0;
	}
	if (replaced && doc.drafts[replaced.draft.spec.slot] === replaced.draft.spec.id)
		delete doc.drafts[replaced.draft.spec.slot];
	void runGen(g, ctx, true);
	return g.draft.spec.id;
}

async function fitItemStanding(
	ctx: Awaited<ReturnType<typeof loadProject>>,
	input: NewItemInput,
	plan: ReturnType<Awaited<ReturnType<typeof itemFlow>>['plan']>,
	quote: ItemJointQuote,
	approvedRevision?: number
) {
	const projectId = ctx.rec.id;
	let selection = openRequest;
	const keyRevision = approvedRevision ?? getKeyRevision();
	const changed = () =>
		new LocalizedError(
			'The source or quote changed. Check the cost again before generating.',
			'stateGeneration.changed'
		);
	const unavailable = () =>
		new LocalizedError(
			'The standing joints could not be found. Choose Direct edit to make the item.',
			'newItem.jointsUnavailable'
		);
	const verify = () => {
		if (
			doc.id !== projectId ||
			selection !== openRequest ||
			!app.key ||
			app.keyRejected ||
			keyRevision !== getKeyRevision() ||
			queue.role === 'follower'
		)
			throw changed();
	};
	verify();
	const { applyStandingItemJoints, itemJointImage, measureItemJoints } =
		await import('./itemJointFit.ts');
	const { newItemSpec } = await import('./itemRoute.ts');
	const { itemReferenceFrame, reviewItemStanding } = await import('../lib/items/run.ts');
	const spec = { ...newItemSpec(ctx, input), method: plan.method };
	const standingReview = (rec: StoredProject) => reviewItemStanding(rec, spec);
	const version = (rec: StoredProject) =>
		stableStringify({
			rig: rec.manifest.rig,
			body: rec.manifest.items.find((item) => item.id === rec.manifest.rig.baseItem)?.layers,
			slot: rec.manifest.slots.find((slot) => slot.id === spec.slot),
			standingInputs: standingReview(rec)
		});
	const approved = version(ctx.rec);
	const verifyRecord = (record: StoredProject | undefined) => {
		verify();
		if (!record || version(record) !== approved) throw changed();
		return record;
	};
	const hashes = plan.jointViews.map(({ hash }) => hash);
	const base = ctx.rec.manifest.items.find((item) => item.id === ctx.rec.manifest.rig.baseItem);
	const artwork = new Set(hashes);
	for (const direction of spec.dirs) {
		const active = base?.layers[0]?.cells?.[spec.standing!]?.[direction]?.[0];
		const rest = ctx.rec.manifest.rig.rest?.[direction]?.image;
		if (!active) throw changed();
		artwork.add(active);
		if (rest) artwork.add(rest);
	}
	await Promise.all(
		[...artwork].map(async (hash) => {
			await itemJointImage(ctx.project, hash);
			if (!(await db.getBlob(hash.slice(7)))) throw changed();
		})
	);
	if (quote.checks.some(({ status }) => status === 'stopped')) throw unavailable();
	if (input.reference) {
		const { w, h } = ctx.rec.manifest.rig.cell;
		await itemReferenceFrame(input.reference, { w: plan.cell ?? w, h: plan.cell ?? h });
	}
	if (quote.generations) {
		await refreshBalance();
		verify();
		if (app.balanceError)
			throw new LocalizedError(
				'PixelLab could not confirm the account. Check your connection and try again.',
				'stateGeneration.connect'
			);
		if (!allowsTier(plan.minimumTier)) throw changed();
	}
	verifyRecord(await db.get<StoredProject>('projects', projectId));
	const measured = await measureItemJoints(
		ctx.project,
		hashes,
		quote,
		`item-fit:${projectId}:${spec.standing}`,
		verify,
		undefined,
		true,
		{
			projectId,
			admit: (record) => {
				assertRedrawSlot(record, input);
				verifyRecord(record);
			}
		}
	);
	const fits = plan.jointViews.flatMap((view) => {
		const joint = measured.get(view.hash);
		return joint ? [{ ...view, ...joint }] : [];
	});
	// The approved fitting can fill missing views. Pin exactly what this transaction saves.
	let fittedVersion = approved;
	if (fits.length) {
		await flushSave();
		await db.updateCharacter<StoredProject>(
			projectId,
			new Map(),
			(record) => {
				const rec = verifyRecord(record);
				rec.savedAt = new Date().toISOString();
				const fitted = applyStandingItemJoints(rec, spec.standing!, fits);
				fittedVersion = version(fitted);
				return fitted;
			},
			{ keys: [...artwork].map((hash) => hash.slice(7)), missing: changed }
		);
		verify();
		const reloading = openProject(projectId, { quiet: true });
		selection = openRequest;
		await reloading;
	}
	if (fits.length !== plan.jointViews.length) throw unavailable();
	const fitted = await loadProject(projectId);
	verify();
	if (version(fitted.rec) !== fittedVersion) throw changed();
	return { ctx: fitted, standingInputs: standingReview(fitted.rec) };
}
async function runGen(g: Gen, ctx?: Awaited<ReturnType<typeof loadProject>>, announce = false) {
	const id = g.draft.spec.id;
	if (
		queue.role === 'follower' ||
		runningGens.has(id) ||
		cancellationRequested.has(id) ||
		g.canceled ||
		g.phase !== 'running' ||
		!gens.includes(g)
	)
		return;
	runningGens.add(id);
	const controller = new AbortController();
	generationControllers.set(id, controller);
	try {
		const pending = runGenOnce(g, ctx, controller.signal, announce);
		generationRuns.set(id, pending);
		await pending;
	} finally {
		runningGens.delete(id);
		generationControllers.delete(id);
		generationRuns.delete(id);
		// A rapid return to ownership can load the replacement draft before this runner has exited.
		if (controller.signal.reason === queueOwnershipYield && driving) {
			const restored = gens.find((draft) => draft !== g && draft.draft.spec.id === id);
			if (restored) void runGen(restored);
		}
	}
}
async function runGenOnce(
	g: Gen,
	ctx: Awaited<ReturnType<typeof loadProject>> | undefined,
	signal: AbortSignal,
	announce: boolean
) {
	g.phase = 'running';
	g.error = undefined;
	const persist = () => {
		signal.throwIfAborted();
		return duringCharacterEdit(() => saveGens([g.draft.spec.id]));
	};
	// a draft saved or discarded meanwhile keeps no result: a late preview must not bring it back
	const result = (r: ItemResult | null) => {
		if (!signal.aborted && gens.includes(g))
			store.results = { ...store.results, [g.draft.spec.id]: r };
	};
	try {
		ctx ??= await loadProject(g.draft.rigId);
		const res = await (
			await itemFlow()
		).run(g.draft, ctx, {
			signal,
			status: (s) =>
				(g.status =
					s === 'design call' ? GENERATION_PHASES.designing : GENERATION_PHASES.addingMoves),
			persist,
			result
		});
		if (!gens.includes(g) || signal?.aborted) return;
		result(res);
		g.phase = res?.qa && res.cells.length ? 'review' : 'failed';
		if (g.phase === 'failed') g.error = g.draft.log.at(-1) ?? NO_USABLE_FRAMES;
		g.status = '';
	} catch (e) {
		if (signal?.aborted) return;
		// The pipeline did not load, so this attempt submitted nothing: keep the draft running for a reload to resume.
		if (e instanceof LoadError) {
			g.status = '';
			toast(errorMessage(e), { tone: 'danger', error: e });
			return;
		}
		g.phase = 'failed';
		g.error = errorMessage(e);
	}
	takeOffGone();
	await persist();
	if (signal.aborted) return;
	const listed = gens.includes(g);
	if (listed && g.phase === 'failed' && !isGenerationCancellation(g.error))
		workEnded('attention', announce);
	if (g.phase === 'failed' && !notSentByChoice(g.error))
		toast(message('state.nameCouldNotFinishNoPaidRetry', { name: g.input.name }), {
			tone: 'danger',
			report: false,
			duration: 8000,
			action: () => openGenerationReview(g.draft.spec.id),
			actionLabel: message('state.reviewItem')
		});
	if (g.phase !== 'review') return;
	// Review is optional (round 10, changes D7): a clean draft saves itself; warned or failed ones wait with their badge.
	const res = store.results[g.draft.spec.id];
	const clean = res && (await itemRun()).isClean(res);
	if (signal.aborted) return;
	const saved = clean && !g.draft.explicitReview && (await autoSave(g));
	if (listed) workEnded(saved ? 'finished' : 'review', announce);
	if (saved || (clean && g.draft.explicitReview)) return;
	toast(message('state.nameHasIssuesToReviewNoPaid', { name: g.input.name }), {
		tone: 'warning',
		report: false,
		action: () => openGenerationReview(g.draft.spec.id)
	});
}
/** Notification dismissal only hides the notification; accepting artwork is a separate explicit action. */
export async function openGenerationReview(id: string) {
	const g = gens.find((g) => g.draft.spec.id === id);
	if (!g || g.phase === 'running') return;
	await openProject(g.draft.rigId);
	if (!gens.includes(g) || doc.id !== g.draft.rigId) return;
	ui.sheet = 'gen';
	ui.tab = 'wardrobe';
	ui.tryOnCharacter = '';
	ui.group = g.input.slot;
	ui.selected = `gen:${id}`;
}
/** Shows an item draft: its review when it stopped or waits for one, else its tile, which shows the progress. */
export async function openDraft(g: Gen) {
	if (g.phase !== 'running') return openGenerationReview(g.draft.spec.id);
	await openProject(g.draft.rigId);
	if (!gens.includes(g) || doc.id !== g.draft.rigId) return;
	ui.sheet = null;
	ui.tab = 'wardrobe';
	ui.tryOnCharacter = '';
	setPanelOpen(true);
	ui.group = g.input.slot;
	ui.selected = `gen:${g.draft.spec.id}`;
}
/** Opens a character's move or setup panel, which shows its progress or failure and how to retry or dismiss it. */
export async function openFlow(sheet: 'move' | 'setup', projectId: string) {
	if (projectId && doc.id !== projectId) await openProject(projectId);
	if (!projectId || doc.id === projectId) ui.sheet = sheet;
}
/** Opens the work a busy or failure notice is about, so the user can finish or discard it, stopped work first: the item
 *  draft, move, setup or new character this tab holds. `flows`: the block comes from moves, setups, creations and running
 *  work only (deletes, direction changes, item repairs), so stopped item drafts are skipped and running work is found on
 *  any character, as it holds them all. Anything else (another tab's work, jobs alone) opens Activity. */
export async function openPendingWork(
	scope: { projectId?: string; slots?: readonly string[]; flows?: boolean } = {}
) {
	const { projectId, slots, flows } = scope;
	const ours = (id: string) => !projectId || id === projectId;
	const drafts = gens.filter(
		(g) => !g.draft.acceptedAt && (!slots || slots.includes(g.input.slot))
	);
	const stoppedDraft = flows
		? undefined
		: (drafts.find((g) => g.phase === 'failed' && ours(g.draft.rigId)) ??
			drafts.find((g) => g.phase === 'review' && ours(g.draft.rigId)));
	const runningDraft = drafts.find((g) => g.phase === 'running' && (flows || ours(g.draft.rigId)));
	const move = moving.spec && !moving.done ? moving.projectId : undefined;
	const setup = settingUp.spec && !settingUp.done ? settingUp.spec.projectId : undefined;
	const create = creates.find((run) => !run.projectId && run.error && !run.running);
	if (stoppedDraft) return openDraft(stoppedDraft);
	if (move !== undefined && moving.error && ours(move)) return openFlow('move', move);
	if (setup !== undefined && settingUp.error && ours(setup)) return openFlow('setup', setup);
	if (create && !projectId) return reviewFailedCreate(create.id);
	if (runningDraft) return openDraft(runningDraft);
	if (move !== undefined && !moving.error && (flows || ours(move))) return openFlow('move', move);
	if (setup !== undefined && !settingUp.error && (flows || ours(setup)))
		return openFlow('setup', setup);
	if (deferredPaidFlows.size && !queue.key && queue.role !== 'follower') {
		ui.sheet = 'connect';
		return;
	}
	ui.sheet = 'activity';
}
export async function acceptItemIssues(
	projectId: string,
	itemId: string,
	reviewed: Item,
	keepWithout?: string[]
) {
	if (follower()) return;
	await (await itemRun()).acceptItemReview(projectId, itemId, reviewed, keepWithout);
	if (viewing(projectId)) await openProject(projectId, { quiet: true });
	else await syncStoredProject(projectId);
	const moves = store.project?.manifest.rig.animations ?? [];
	toast(
		keepWithout?.length
			? message('state.nameKeptWithout', {
					name: reviewed.name,
					moves: keepWithout.map((id) => displayMove(id, moves)).join(', ')
				})
			: message('state.nameAcceptedAsIs', { name: reviewed.name })
	);
}
export async function openItemReview(projectId: string, itemId: string, anim?: string) {
	await openProject(projectId);
	const item = store.project?.manifest.items.find((item) => item.id === itemId);
	if (doc.id !== projectId || !item) return;
	ui.selected = item.id;
	ui.group = item.slot;
	ui.tab = 'wardrobe';
	ui.tryOnCharacter = '';
	if (anim) {
		ui.anim = anim;
		ui.frame = 0;
	}
	ui.sheet = 'item';
}
async function autoSave(g: Gen): Promise<boolean> {
	try {
		return await acceptGen(g, true);
	} catch (e) {
		g.draft.log.push({
			...message('generation.outcome.notSavedAutomatically', { reason: errorMessage(e) }),
			text: `not saved automatically: ${errorText(e)}`
		});
		await saveGens([g.draft.spec.id]);
		return false;
	}
}
/** Read a review draft's paid frames again. A failed read is recorded, never left as "Checking the frames" forever. */
export async function readGenReview(g: Gen) {
	const id = g.draft.spec.id;
	const expected = { draft: g.draft, phase: g.phase };
	const { [id]: _, ...unread } = store.resultsUnread;
	store.resultsUnread = unread;
	try {
		const ctx = await loadProject(g.draft.rigId);
		// Spread after the await: concurrent evaluations (every review draft after a reload) otherwise overwrite each other's
		// results, leaving a card on "Checking the frames" forever (2026-11-07 live test).
		const result = await (await itemRun()).evaluateItem(g.draft, ctx);
		if (expected.phase === 'review' && !draftDecisionCurrent(g, expected)) return;
		store.results = { ...store.results, [id]: result };
	} catch (error) {
		console.error('item review frames', error);
		if (expected.phase === 'review' && !draftDecisionCurrent(g, expected)) return;
		store.resultsUnread = { ...store.resultsUnread, [id]: true };
	}
}
export const genOf = (sel: string) => gens.find((g) => `gen:${g.draft.spec.id}` === sel);

/** Wear or take off a draft of the open character while it generates or waits for review (display only: doc.drafts). */
export function wearDraft(id: string) {
	const g = gens.find((x) => x.draft.spec.id === id);
	if (!g || g.draft.rigId !== doc.id) return;
	const slot = g.draft.spec.slot;
	if (sharedPreviews.slots[slot] || sharedPreviews.pending[slot]) discardSharedPreview(slot);
	const on = doc.drafts[slot] === id;
	if (on) delete doc.drafts[slot];
	else {
		doc.drafts[slot] = id;
		displaceSharedPreviews(slot, { ...doc.items, ...doc.drafts });
	}
	ui.selected = `gen:${id}`;
	changedGear(slot, on ? null : id);
}
/** The project plus each worn draft's current preview item; the saved manifest is never changed. A running draft without a
 *  preview yet is a layerless stand-in whose target cells are all pending, so the stage says it is loading. */
function withDrafts(p: Project): Project {
	const ids = Object.values(doc.drafts);
	if (!ids.length) return p;
	const m = p.manifest,
		items: Item[] = [],
		images = new Map(p.images),
		slots = [...m.slots];
	for (const id of ids) {
		const g = gens.find((x) => x.draft.spec.id === id),
			prev = store.results[id]?.preview,
			it = prev?.manifest.items.find((i) => i.id === id);
		if (!g || g.draft.rigId !== doc.id) continue;
		const running = g.phase === 'running';
		if (prev && it) {
			items.push(running ? it : { ...it, pending: undefined }); // only a running draft is still loading; other gaps are missing
			for (const [h, im] of prev.images) if (!images.has(h)) images.set(h, im);
			const slot = prev.manifest.slots.find((x) => x.id === it.slot);
			if (slot && !slots.some((x) => x.id === slot.id)) insertSlotInLadder(slots, slot);
		} else if (running) {
			const { spec } = g.draft;
			items.push({
				id,
				name: g.input.name,
				slot: spec.slot,
				status: 'draft',
				mirror: 'generate',
				materials: [],
				prompt: spec.prompt,
				layers: [],
				baseHash: m.rig.baseHash,
				provenance: [],
				pending: spec.anims.flatMap((a) =>
					(spec.clipDirs?.[a] ?? spec.dirs).flatMap((d) =>
						Array.from(
							{ length: m.rig.animations.find((x) => x.id === a)?.cells ?? 0 },
							(_, i) => `${a}/${d}/${i}` as CellKey
						)
					)
				)
			});
		}
	}
	return items.length
		? { ...p, manifest: { ...m, items: [...m.items, ...items], slots }, images }
		: p;
}

// Keep it / Discard in flight for a draft: the other click is ignored (R6 P1-6: Discard during Keep it, then
// splice(indexOf(g) = -1) removed an unrelated, still-running draft).
const settling = new SvelteSet<string>();
type DraftDecision = Pick<Gen, 'draft' | 'phase'>;
const draftDecisionCurrent = (g: Gen, expected: DraftDecision) =>
	gens.includes(g) &&
	g.draft === expected.draft &&
	g.phase === expected.phase &&
	!g.draft.acceptedAt &&
	!g.cancelSaveFailed;
const drop = (g: Gen) => {
	const i = gens.findIndex((x) => x.draft.spec.id === g.draft.spec.id);
	if (i >= 0) gens.splice(i, 1);
};
/** Keep it (or `auto`: a clean draft saving itself). Keep it wears the item; a saved draft keeps the slot it was worn in (same id)
 *  and reloads the open character in place. True when saved. */
/** Whether a saved draft goes on the open character: a Studio draft when the user wore it, and an item an AI app asked
 *  for when that takes nothing else off (its slot is empty or holds the item it replaces). */
export function savedDraftWorn(
	g: {
		draft: Pick<Draft, 'rigId' | 'activityScope'> & { spec: { id: string } };
		input: { supersedes?: string };
	},
	slot: string
) {
	if (doc.drafts[slot] === g.draft.spec.id) return true;
	if (!g.draft.activityScope || doc.id !== g.draft.rigId) return false;
	const shown = doc.items[slot];
	return !shown || shown === g.input.supersedes;
}

export async function acceptGen(
	g: Gen,
	auto = false,
	keep?: 'finished' | 'available',
	guardNavigation?: boolean,
	expected?: DraftDecision
): Promise<boolean> {
	const id = g.draft.spec.id;
	// A background auto-save never pops Activity open in a follower tab; the draft stays ready to review there.
	if ((auto ? queue.role === 'follower' : follower()) || settling.has(id)) return false;
	if (expected && !draftDecisionCurrent(g, expected)) return false;
	settling.add(id);
	try {
		const ctx = await loadProject(g.draft.rigId);
		// `finished`: keep only the moves that completed (re-evaluated from their records); `available`: keep every verified
		// frame. The rest stay missing coverage.
		const part =
			keep === 'finished' && store.results[id]
				? (await itemRun()).finishedPart(
						$state.snapshot(g.draft) as Draft,
						ctx.rec.manifest.rig,
						store.results[id]!
					)
				: undefined;
		if (keep === 'finished' && !part)
			throw new LocalizedError(
				'The finished frames changed. Review the item again. Nothing was saved.',
				'state.finishedFramesChanged'
			);
		const item = await (
			await itemFlow()
		).accept(
			part ?? g.draft,
			ctx,
			part ? undefined : (store.results[id] ?? undefined),
			keep === 'available'
		);
		if (part) g.draft.acceptedAt = part.acceptedAt;
		const worn = savedDraftWorn(g, item.slot);
		await saveGens([g.draft.spec.id]);
		// a draft saving itself never cancels the open of another character the user just started
		if (auto || guardNavigation ? viewing(g.draft.rigId) : doc.id === g.draft.rigId) {
			if (ui.selected === `gen:${id}`) ui.selected = item.id;
			await openProject(
				doc.id,
				auto ? { quiet: true, ...(worn ? { wear: item.id } : {}) } : { wear: item.id }
			);
		} else if (!viewing(g.draft.rigId)) void syncStoredProject(g.draft.rigId);
		// A redraw replaces the item it was made for: outfits move to the new one and the old one goes to Trash (undoable).
		const old = g.input.supersedes,
			replaced =
				old &&
				old !== item.id &&
				ctx.rec.manifest.items.find((it) => it.id === old && it.slot === item.slot);
		if (replaced && (await repointItem(g.draft.rigId, replaced.id, item.id))) {
			// The new item is saved by now: an old one that cannot go to Trash says why, and never reads as a failed save.
			try {
				// The open character updates its live outfit too; a closed one changes only in its stored record.
				if (
					doc.id === g.draft.rigId &&
					itemById(replaced.id) &&
					(!guardNavigation || viewing(g.draft.rigId))
				)
					await removeItem(replaced.id, item.slot);
				else await trashStoredItem(g.draft.rigId, replaced.id, replaced.name, undefined, item.slot);
			} catch (error) {
				toast(errorMessage(error), { tone: 'danger', error });
			}
		}
		if (doc.id !== g.draft.rigId) {
			drop(g);
			void refreshShared(); // the new item is offered to the character in view
		}
		toast(
			auto
				? message('state.nameSaved', { name: item.name })
				: message('state.nameAdded', { name: item.name })
		);
		return true;
	} finally {
		settling.delete(id);
	}
}
export async function cancelGen(g: Gen): Promise<boolean> {
	const recovery = editRecoveryBlock();
	if (recovery) throw new LocalizedError('Saved work is not ready in this tab.', recovery);
	const id = g.draft.spec.id;
	if (queue.role === 'follower')
		throw new LocalizedError(
			'Cancel this item in the tab that is generating it. This tab has not stopped the generation.',
			'state.cancelThisItemInTheTabThat'
		);
	if (!gens.includes(g) || settling.has(id) || (g.phase !== 'running' && !g.canceled)) return false;
	settling.add(id);
	cancellationRequested.add(id);
	try {
		const previous = generationControllers.get(id);
		const controller =
			previous && previous.signal.reason !== queueOwnershipYield ? previous : new AbortController();
		for (const call of g.draft.calls)
			if (call.recId) queue.observeScope(call.recId, controller.signal);
		controller.abort();
		await generationRuns.get(id);
		await Promise.all(
			g.draft.calls.flatMap((call) => (call.recId ? [queue.cancelAbortedScope(call.recId)] : []))
		);
		g.canceled = true;
		g.cancelSaveFailed = false;
		g.phase = 'failed';
		g.status = '';
		g.error =
			'Canceled. Generations already used are not refunded. Requests already sent may still finish and charge. Review Activity for their outcomes.';
		takeOffGone();
		await saveGens([g.draft.spec.id]);
		cancellationRequested.delete(id);
		return true;
	} catch (error) {
		g.cancelSaveFailed = true;
		throw error;
	} finally {
		settling.delete(id);
	}
}
export async function discardGen(g: Gen, expected?: DraftDecision): Promise<boolean> {
	const id = g.draft.spec.id;
	if (follower() || settling.has(id)) return false;
	if (expected && !draftDecisionCurrent(g, expected)) return false;
	settling.add(id);
	try {
		drop(g);
		ui.selected = '';
		if (doc.drafts[g.draft.spec.slot] === id) delete doc.drafts[g.draft.spec.slot];
		await saveGens([g.draft.spec.id]);
		return true;
	} finally {
		settling.delete(id);
	}
}
/** `key`: a background color measured from this attempt's colors (ItemResult.retryKey), so a collision is not repeated. */
export function retryGen(
	g: Gen,
	reviewedGens: number,
	key?: Key,
	minimumTier = requestTier({ method: 'POST', endpoint: '/edit-animation-v2', params: null })
) {
	const retry = retryDraft(g, reviewedGens, key);
	withKey(
		() =>
			void retry()
				.then((draftId) => {
					if (draftId === 'changed')
						toast(message('state.thisCharacterOrItemChangedReopenIt'), {
							tone: 'warning',
							report: false
						});
				})
				.catch((error) =>
					toast(
						error instanceof Error || (typeof error === 'string' && error)
							? errorMessage(error)
							: message('state.thisRetryCouldNotStartExistingArtwork'),
						{ tone: 'danger' }
					)
				),
		minimumTier,
		generationPurchase(g.input.name, reviewedGens)
	); // closing Connect keeps the draft
}
/** Generate again for a stopped draft, bound now to the draft and price reviewed: a new attempt replaces it. The returned
 *  start gives the new draft's id, false when Studio refused it, or 'changed' when the character or item changed.
 *  `paidScope`: the AI app's paid activity it is billed to. */
export function retryDraft(g: Gen, reviewedGens: number, key?: Key) {
	const input = { ...structuredClone($state.snapshot(g.input)), ...(key ? { key } : {}) };
	const reviewedDraft = structuredClone($state.snapshot(g.draft));
	const consent = {
		projectId: g.draft.rigId,
		gens: reviewedGens,
		...(doc.id === g.draft.rigId && store.project
			? { rig: JSON.stringify(store.project.manifest.rig) }
			: {}),
		replaces: {
			id: g.draft.spec.id,
			reviewed: stableStringify({
				draft: reviewedDraft,
				input: $state.snapshot(g.input),
				phase: g.phase
			})
		}
	};
	return async (paidScope?: string, keyRevision?: number) => {
		const { assertItemStanding, ItemStandingChangedError } = await import('../lib/items/run.ts');
		const { rec } = await loadProject(consent.projectId);
		try {
			assertItemStanding(reviewedDraft, rec);
		} catch (error) {
			if (!(error instanceof ItemStandingChangedError)) throw error;
			return 'changed' as const;
		}
		return startItem(input, { ...consent, ...(paidScope && { paidScope, keyRevision }) });
	};
}
/** Re-roll only the failed calls of a stopped draft at the reviewed price; every other completed call is reused. */
export function rerollGen(g: Gen, calls: number[], reviewedGens: number, minimumTier: number) {
	withKey(
		() => {
			void rerollDraft(g, calls, reviewedGens)
				.then((outcome) => {
					if (outcome === 'priceChanged')
						toast(message('state.rerollPriceChanged'), { tone: 'warning', report: false });
				})
				.catch((error: unknown) => toast(errorMessage(error), { tone: 'danger', error }));
		},
		minimumTier,
		generationPurchase(g.input.name, reviewedGens)
	);
}
/** The re-roll behind rerollGen, resolving once its run started (paidItemCompletion follows it). `scope`: the AI app's
 *  paid activity it is billed to; a Studio re-roll is a new, user-approved purchase without one. */
export async function rerollDraft(
	g: Gen,
	calls: number[],
	reviewedGens: number,
	scope?: string
): Promise<'started' | 'priceChanged' | 'busy'> {
	const id = g.draft.spec.id;
	if (
		follower() ||
		settling.has(id) ||
		runningGens.has(id) ||
		g.phase === 'running' ||
		!gens.includes(g)
	)
		return 'busy';
	// Claimed before the first await: a second click finds it taken instead of buying the failed calls again with new seeds.
	settling.add(id);
	try {
		const { rec } = await loadProject(g.draft.rigId);
		const next = (await itemRun()).rerollFailed(
			$state.snapshot(g.draft) as Draft,
			calls,
			rec.manifest.rig
		);
		if (next.gens !== reviewedGens) return 'priceChanged';
		// This is a new purchase. The old receipt still owns its original job records.
		if (scope) next.draft.activityScope = scope;
		else if (next.draft.activityScope?.startsWith('paid:')) delete next.draft.activityScope;
		const before = {
			draft: g.draft,
			phase: g.phase,
			status: g.status,
			error: g.error,
			canceled: g.canceled
		};
		Object.assign(g, { draft: next.draft, phase: 'running', status: '', error: undefined });
		g.canceled = false;
		try {
			await saveGens([g.draft.spec.id]);
		} catch (error) {
			Object.assign(g, before); // nothing was bought: the draft stays stopped, ready to re-roll again
			throw error;
		}
		// An explicit re-roll replaces an earlier cancel whose save failed; that cancel no longer holds the draft.
		cancellationRequested.delete(id);
	} finally {
		settling.delete(id);
	}
	// A cancel while it was saving leaves it stopped (TypeScript still narrows phase from the check above).
	if ((g.phase as Gen['phase']) === 'running') void runGen(g, undefined, true);
	return 'started';
}
/** Saving, canceling or re-rolling this draft has started and not finished: its paid choices wait. */
export const settlingGen = (id: string) => settling.has(id);

const WEEK = 7 * 86_400_000;
const FLOW_TAGS = ['studio-base', 'studio-rig', 'studio-move', 'studio-setup', 'm2-skel']; // flows re-attached by request hash
/**
 * Activity "Clear finished" (maxAge 0, sweeps blobs) and the leader's start-up prune (a week, records only). Deletes finished ledger records that no draft
 * references and no pending create/move may re-attach to (R6 P1-2), then, only while nothing is generating or being saved
 * in this tab, the blobs nothing references any more (R6 P2-15).
 * Demo copying publishes its record and blobs atomically, including when a follower copies during a leader's sweep.
 */
export async function cleanUp(maxAge = 0, sweep = true): Promise<{ jobs: number; blobs: number }> {
	if (queue.role === 'follower') return { jobs: 0, blobs: 0 };
	await loadGens(); // before the drafts load, `gens` is empty and their records would look unreferenced
	const now = Date.now();
	// Shop claims publish the job and its project reference atomically. Collect the deletion candidates first so a
	// later claim cannot be pruned using a projects snapshot that predates it.
	const candidates = new Set(
		queue
			.snapshot()
			.jobs.filter((job) => !live(job))
			.map((job) => job.id)
	);
	// Read durable drafts and Trash together: a revival can move the only reference between them.
	const projects = await db.all<unknown>('projects');
	const idOf = (value: unknown) => (value as { id?: string } | undefined)?.id;
	const studio = projects.find((r) => idOf(r) === GENS_KEY) as { gens: Gen[] } | undefined;
	const dev = projects.find((r) => idOf(r) === 'm3-drafts') as { drafts: Draft[] } | undefined;
	const drafts = [
		...gens.map((g) => g.draft),
		...(studio?.gens ?? []).map((g) => g.draft),
		...(dev?.drafts ?? [])
	].filter((d) => Array.isArray(d?.calls));
	const refs = new Set(drafts.flatMap((d) => d.calls.flatMap((c) => [c.recId, ...c.old])));
	const entries = listEntries(projects, now);
	// A deleted character keeps its drafts in its entry: those paid results must survive until the entry goes.
	for (const entry of entries) for (const id of draftCallIds(entry)) refs.add(id);
	const flow = !!(
		heldCreate() ||
		moving.spec ||
		settingUp.spec ||
		(await readCreateDrafts()).length ||
		(await db.get('projects', MOVE_KEY)) ||
		(await db.get('projects', SETUP_KEY))
	);
	const shopArchives = entries.filter((entry) => entry.before.itemVariations);
	for (const project of [...projects, ...shopArchives.map((entry) => entry.before)])
		for (const batch of Object.values(
			(project as Partial<StoredProject> | null)?.itemVariations ?? {}
		)) {
			refs.add(batch.receiptId);
			for (const attempt of Object.values(batch.finishes))
				for (const call of attempt.draft.calls) {
					refs.add(call.recId);
					for (const id of call.old) refs.add(id);
				}
		}
	// A stowed look that is not saved yet is finished from its record.
	const stowHashes = new Set(
		Object.values(stowRunsIn(projects.find((r) => idOf(r) === STOW_RUNS_KEY))).map(
			({ ticket }) => ticket.requestHash
		)
	);
	const cutoff = now - maxAge;
	const stateScopes = new Set(
		projects.flatMap((value) =>
			stateAttempts(value as StoredProject).flatMap((attempt) =>
				attempt.plan.batches.map((_, index) => attemptBatchScope(attempt, index))
			)
		)
	);
	const appearanceScopes = new Set(
		projects.flatMap((value) =>
			Object.values((value as Partial<StoredProject> | undefined)?.appearanceEdits ?? {}).flatMap(
				(attempt) => attempt.plan.batches.map((_, index) => appearanceAttemptScope(attempt, index))
			)
		)
	);
	// An AI app's attempt in several requests knows its batches by request hash (attemptBatchRecords).
	const batchHashes = new Set(
		projects.flatMap((value) => [
			...stateAttempts(value as StoredProject).flatMap((attempt) => attempt.batchHashes ?? []),
			...Object.values(
				(value as Partial<StoredProject> | undefined)?.appearanceEdits ?? {}
			).flatMap((attempt) => attempt.batchHashes ?? [])
		])
	);
	const jobs = await queue.clearFinished(
		(r) =>
			!candidates.has(r.id) ||
			refs.has(r.id) ||
			stowHashes.has(r.requestHash) ||
			(r.tag === 'studio-state' && !!r.activityScope && stateScopes.has(r.activityScope)) ||
			((r.tag === 'studio-state' || r.tag === 'studio-appearance') &&
				batchHashes.has(r.requestHash)) ||
			(r.tag === 'studio-appearance' &&
				!!r.activityScope &&
				appearanceScopes.has(r.activityScope)) ||
			((flow || heldCreate()) && FLOW_TAGS.includes(r.tag ?? '')) ||
			(r.finishedAt ?? r.createdAt) > cutoff
	);
	const idle =
		sweep && !flow && !heldCreate() && queue.idle() && !runningGens.size && !settling.size;
	return { jobs, blobs: idle ? await db.gcBlobs() : 0 };
}

export function openNewItem(
	group: string,
	prefill?: {
		slot?: string;
		prompt?: string;
		name?: string;
		referenceFrom?: Img;
		referenceItemId?: string;
		supersedes?: { id: string; name: string };
		wear?: boolean;
		redrawRoute?: Item['route'];
		variation?: typeof ui.newItem.variation;
	}
) {
	ui.newItem = {
		group,
		slot: prefill?.slot ?? group,
		prompt: prefill?.prompt ?? '',
		name: prefill?.name ?? '',
		...(prefill?.referenceFrom ? { referenceFrom: prefill.referenceFrom } : {}),
		...(prefill?.referenceItemId ? { referenceItemId: prefill.referenceItemId } : {}),
		...(prefill?.supersedes ? { supersedes: prefill.supersedes } : {}),
		...(prefill?.wear ? { wear: true } : {}),
		...(prefill?.redrawRoute ? { redrawRoute: prefill.redrawRoute } : {}),
		...(prefill?.variation ? { variation: prefill.variation } : {})
	};
	// The pressed category decides the slot; kept input moves with it. A failed start reopens without coming here.
	if (formDrafts.item) formDrafts.item.slot = group;
	// Finishing a look is a sheet over the Wardrobe; New item is a creation screen, and every sheet closes for it.
	if (prefill?.variation) ui.sheet = 'finishLook';
	else {
		ui.sheet = null;
		openCreation('item', doc.id);
	}
}
/** Make copy for self: the same description drawn again to fit this character's body, with the item's first frame as the
 *  reference so the copy keeps its look. New item prices it before anything is spent. */
export function openCopyForSelf(it: Item) {
	const p = store.project;
	openNewItem(it.slot, {
		slot: it.slot,
		prompt: it.prompt,
		referenceItemId: it.id,
		...(p ? { referenceFrom: itemReferenceFrame(p, it) } : {})
	});
}

// ---------- Wardrobe categories (organization and custom slots: free, never generation) ----------
/** Categories holding items or attempts on the open character: Wardrobe shows them even when Not shown. */
export function busySlots(m = store.project?.manifest): Set<string> {
	const out = new Set<string>();
	if (!m) return out;
	for (const it of m.items) out.add(it.slot);
	for (const g of gens) if (g.draft.rigId === doc.id) out.add(g.input.slot);
	return out;
}
const draftRefs = (list: readonly Gen[]): DraftRef[] =>
	list.map((g) => ({ rigId: g.draft.rigId, slot: g.input.slot, phase: g.phase }));
/** What a category holds by this tab's view (instant, for labels and disabled states). */
export const slotUseHere = (key: string): SlotUse =>
	store.project
		? slotUse(store.project.manifest, doc.id, key, draftRefs(gens))
		: { items: 0, making: 0, stopped: 0 };
/** What a category holds, including attempts saved by any tab (read fresh, since another tab may run them). Rejects when
 *  the saved attempts cannot be read: a destructive change then waits rather than guessing. */
async function slotUseNow(key: string): Promise<SlotUse> {
	const projectId = doc.id;
	const saved = await readGens().catch((e: unknown) => {
		throw new LocalizedError(
			`Saved item attempts could not be read: ${errorText(e)}`,
			'state.savedItemAttemptsCouldNotBeRead',
			{ reason: errorMessage(e) }
		);
	});
	if (doc.id !== projectId || !store.project)
		throw new LocalizedError(
			'The character changed meanwhile. Try again.',
			'state.theCharacterChangedMeanwhileTryAgain'
		);
	return slotUse(
		store.project.manifest,
		projectId,
		key,
		draftRefs(uniqueBy([...gens, ...saved], (g) => g.draft.spec.id))
	);
}
type SlotEdit = Pick<Manifest, 'slots' | 'rig' | 'items' | 'presets'>;
const trialOf = (m: Manifest): SlotEdit => ({
	slots: structuredClone(m.slots),
	presets: structuredClone(m.presets),
	items: m.items,
	rig: m.rig
});
/** One undoable organization step: the edit runs on copies first, so a refused edit changes nothing. No generation. */
function organize(label: Message, edit: (m: SlotEdit) => void) {
	const m = store.project?.manifest;
	if (!m) throw new LocalizedError('No character is open.', 'state.noCharacterIsOpen');
	const trial = trialOf(m);
	edit(trial);
	const gone = m.slots.filter((x) => !trial.slots.some((y) => y.id === x.id)).map((x) => x.id);
	commit(label, () => {
		m.slots = trial.slots;
		m.presets = trial.presets;
		for (const key of gone) {
			delete doc.items[key];
			delete doc.drafts[key];
		}
	});
}
/** Show a Not shown category again, at the end of the Wardrobe. Returns what to announce, or '' when already shown. No undo
 *  step: generation and fitting call it as a side effect of putting work there. */
function revealSlot(key: string): Message | undefined {
	const m = store.project?.manifest;
	if (!m || key === BASE_KEY) return;
	const c = categories(m).find((x) => x.key === key);
	if (!c?.hidden) return;
	setHidden(m, key, false, busySlots(m));
	bump();
	save();
	return message('state.categoryNowShown', { name: c.label });
}
export function showSlot(key: string) {
	const m = store.project!.manifest;
	organize(message('history.show', { name: slotLabel(m, key) }), (x) =>
		setHidden(x, key, false, busySlots(m))
	);
}
export function showSlotAt(key: string, to: number) {
	const m = store.project!.manifest;
	organize(message('history.show', { name: slotLabel(m, key) }), (x) => {
		setHidden(x, key, false, busySlots(m));
		moveCategory(x, key, to, busySlots(m));
	});
}
/** Hide an empty category from Wardrobe. Returns why it cannot be hidden, or '' once hidden. */
export async function hideSlot(key: string): Promise<string> {
	const m = store.project!.manifest,
		label = slotLabel(m, key);
	const reason = busyReason(label, await slotUseNow(key), 'be hidden');
	if (reason) return reason;
	organize(message('history.hide', { name: label }), (x) => setHidden(x, key, true, busySlots(m)));
	return '';
}
/** Move a shown category to position `to` in Wardrobe. Drawing order never changes. */
export function moveSlot(key: string, to: number) {
	const m = store.project!.manifest;
	organize(message('history.moveCategory', { name: slotLabel(m, key) }), (x) =>
		moveCategory(x, key, to, busySlots(m))
	);
}
/** Add a custom category (a blank name becomes the next Accessory). Returns its permanent key. */
export function addSlot(o: NewSlot): string {
	const m = store.project!.manifest;
	let key = '';
	organize(message('history.addCategory'), (x) => (key = addCustom(x, o, busySlots(m))));
	return key;
}
/** Save a custom category's settings form: every part is checked on a copy first, attempts are read fresh once when the
 *  attachment changes (another tab may be making an item there), and it lands as one undo step or not at all. Returns why
 *  it was refused, or ''. */
export async function saveSlotSettings(key: string, o: SlotSettings): Promise<string> {
	const projectId = doc.id,
		m = store.project!.manifest,
		label = slotLabel(m, key),
		definition = JSON.stringify(m.slots.find((s) => s.id === key));
	applySettings(trialOf(m), key, o); // throws why a name, hint or order is refused, before anything changes
	if (changesAttachment(m, key, o)) {
		const reason = busyReason(label, await slotUseNow(key), 'change how it attaches');
		if (reason) return reason;
		const now = store.project?.manifest;
		if (
			doc.id !== projectId ||
			!now ||
			JSON.stringify(now.slots.find((s) => s.id === key)) !== definition
		)
			return `${label} changed meanwhile. Nothing was saved; review it again.`;
	}
	organize(message('history.changeCategory', { name: label }), (x) => applySettings(x, key, o));
	return '';
}
/** Delete a custom category. An empty one is an undoable organization step. One with saved items (exactly `items`, the count
 *  the person confirmed) goes with them in one atomic write, rechecked against the saved record: the category, its items, their
 *  colors and outfit entries are all deleted or nothing is. That cannot be undone. Attempts being made or stopped and new moves
 *  for its items must finish or be dismissed first. Returns why it cannot go to the Trash, or ''. */
export async function deleteSlot(key: string, items = 0): Promise<Message | string> {
	const projectId = doc.id,
		request = openRequest,
		label = slotLabel(store.project!.manifest, key);
	await flushSave(); // the saved record now matches this view, and the checks below are the last before the write
	if (doc.id !== projectId || request !== openRequest)
		return message('state.characterChangedNothingDeleted');
	const use = await slotUseNow(key);
	if (use.making || use.stopped)
		// Nested messages: SlotsSheet formats them (studio/nestedMessage.ts).
		return message('studioSlots.busy.delete', {
			label,
			items: slotUseMessages(use),
			stopped: use.stopped ? message('studioSlots.busy.dismissStopped') : ''
		});
	const m = store.project!.manifest,
		owned = m.items.filter((it) => it.slot === key).map((it) => it.id);
	if (owned.length !== items)
		return owned.length
			? message('state.categoryNowHasItems', { label, count: owned.length })
			: message('state.categoryNowHasNoItems', { label });
	if (owned.some((id) => pendingMoves(projectId, id).length))
		return message('state.categoryItemsGettingMoves', { label });
	if (isDemo()) return message('slotsSheet.demoDeleteLocked');
	const definition = JSON.stringify(m.slots.find((s) => s.id === key));
	let kept: RecentlyDeleted | undefined;
	try {
		kept = await deleteItems<RecentlyDeleted>(
			projectId,
			owned,
			(rec) => {
				if (JSON.stringify(rec.manifest.slots.find((s) => s.id === key)) !== definition)
					throw new LocalizedError(
						`${label} changed meanwhile. Review it again before moving it to the Trash.`,
						'state.labelChangedMeanwhileReviewItAgainBefore',
						{ label }
					);
				if (rec.manifest.items.some((it) => it.slot === key))
					throw new LocalizedError(
						`${label} has new items. Review it again before moving it to the Trash.`,
						'state.labelHasNewItemsReviewItAgain',
						{ label }
					);
				deleteCustom(rec.manifest, key);
				if (rec.dress?.current) delete rec.dress.current.items[key];
			},
			(rec) => {
				const entry = deletedEntry({
					kind: 'category',
					record: rec,
					name: label,
					context: rec.manifest.name,
					scope: { itemIds: owned, slot: key }
				});
				return { key: entry.id, entry };
			}
		);
	} catch (e) {
		if ((e as DOMException)?.name === 'QuotaExceededError')
			return message('recentlyDeleted.errors.full');
		return message('state.reasonNothingDeleted', { reason: errorMessage(e) });
	}
	await refreshRecentlyDeleted();
	notifyLibraryChanged(projectId);
	const notice =
		owned.length === 0
			? message('state.removedName', { name: label })
			: message('state.categoryAndItemsDeleted', { label, count: owned.length });
	if (kept)
		toast(notice, {
			duration: 10000,
			actionLabel: message('common.undo'),
			action: () => void restoreDeleted(kept!.id)
		});
	else toast(notice);
	if (doc.id === projectId && request === openRequest) {
		// Quietly, so the delete stays undoable: the category's worn items leave the live outfit.
		await openProject(projectId, { quiet: true });
		if (ui.group === key)
			ui.group = shownCategories(store.project!.manifest, busySlots())[0]?.key ?? 'head';
		for (const id of owned) {
			const item = m.items.find((it) => it.id === id);
			if (!item) continue;
			delete doc.drafts[item.slot];
			if (doc.items[item.slot] === id) doc.items[item.slot] = null;
		}
		bump();
		save();
		if (kept) pushRecovery(message('history.deleteCategory', { name: label }), kept.id);
	}
	return '';
}

/** Progress of an item generation from the job ledger: share of calls done (+ the running calls' own progress). */
export function genProgress(g: Gen, jobs: JobRec[]): { pct: number } {
	if (g.phase === 'review') return { pct: 100 };
	if (g.phase === 'failed') return { pct: 0 };
	const recs = g.draft.calls.map((c) => jobs.find((j) => j.id === c.recId));
	const part = recs.reduce(
		(s, r) =>
			s +
			(r?.state === 'done'
				? 1
				: r?.state === 'running'
					? Math.min(0.95, r.jobs[0]?.progress ?? 0.1)
					: 0),
		0
	);
	const pct = Math.round((part / Math.max(1, recs.length)) * 100);
	return { pct };
}

// A caught failure must stay terminal across reload; only an explicit start clears it. A load failure is not one: the
// pipeline never ran, so the saved run stays running for a reload to resume.
interface FlowDraft<S> {
	spec: S;
	status?: 'running' | 'failed' | 'review';
	error?: string;
	/** The failure was a PaidStepError: its review (such as a single repair batch re-roll) survives a reload. */
	paid?: { key: WhisperKey; vars?: WhisperVars; step: PaidStep };
	/** Any other translated failure: its code and translation survive a reload, so recovery never reads the English. */
	message?: Message;
	/** Exact ledger record for a terminal request reached by the run. */
	requestRecordId?: string;
	progress?: Progress | null;
	requestText?: number | string;
}
function restoredFlowError(record: FlowDraft<{ activityScope?: string }>, fallback: string) {
	const raw = record.error || fallback;
	if (record.paid && record.error)
		return new PaidStepError(raw, record.paid.key, record.paid.vars, record.paid.step);
	if (record.message && record.error)
		return record.requestRecordId
			? new RequestStoppedError(
					raw,
					record.message.key,
					record.message.vars,
					record.requestRecordId
				)
			: new LocalizedError(raw, record.message.key, record.message.vars);
	if (raw === STOPPED) return new LocalizedError(raw, 'generation.outcome.stopped');
	if (raw === SETUP_STOPPED) return new LocalizedError(raw, 'generation.outcome.setupStopped');
	if (raw === REPAIR_REVIEW_RECOVERY) return new LocalizedError(raw, 'repairReview.recover');
	const restriction = localizedPlanRestriction(raw) ?? localizedAutomaticRepairError(raw);
	if (restriction) return restriction;
	const resume =
		'. Generation stopped without resending. Review this request in Activity before starting again.';
	for (const job of queue.snapshot().jobs) {
		if (job.state !== 'failed' && job.state !== 'lost' && job.state !== 'canceled') continue;
		if (
			!record.progress?.recIds?.includes(job.id) &&
			(!record.spec.activityScope || record.spec.activityScope !== job.activityScope)
		)
			continue;
		const error = job.error ? ` (${job.error.slice(0, 160)})` : '';
		const caption = `${job.label}: ${job.state}${error}`;
		if (raw === caption || raw === `${caption}${resume}`)
			return new LocalizedError(
				raw,
				raw === caption ? 'create.errors.requestStopped' : 'create.errors.requestStoppedResume',
				{ state: activityStateMessage(job.state), error }
			);
	}
	return raw;
}
async function persistFlowFailure(
	key: string,
	record: object,
	error: unknown,
	write = (r: object): Promise<unknown> => db.put('projects', key, r)
): Promise<string | LocalizedError> {
	const text = errorText(error);
	const shown = error instanceof LocalizedError ? error : text;
	if (error instanceof LoadError) return shown;
	try {
		await write({
			id: key,
			...record,
			status: 'failed',
			error: text,
			...(error instanceof PaidStepError
				? {
						paid: {
							key: error.translation.key,
							vars: error.translation.vars,
							step: error.paid
						}
					}
				: error instanceof LocalizedError
					? {
							message: error.translation,
							...(error instanceof RequestStoppedError ? { requestRecordId: error.recordId } : {})
						}
					: {})
		});
	} catch {
		return new LocalizedError(
			`${text} Could not save this failure on this device. Dismiss this operation before reloading.`,
			'state.couldNotSaveFlowFailure',
			{ error: errorMessage(error) }
		);
	}
	return shown;
}

// ---------- create character ----------
/** An explicitly approved Studio retry buys work independently of the AI app's original grant. A move's standing
 *  registration moves to a Studio activity of its own with the move: the worker requires one activity for both, and the
 *  queue reuses a registration already bought with the same credential, so it is not bought again. */
export function studioRetrySpec<
	T extends { activityScope?: string; seed?: number; templateRegistration?: { scope: string } }
>(spec: T): T {
	if (!spec.activityScope?.startsWith('paid:')) return spec;
	if (!spec.templateRegistration || spec.seed === undefined)
		return { ...spec, activityScope: undefined };
	const scope = activityScopeFor('move', spec.seed);
	return {
		...spec,
		activityScope: scope,
		templateRegistration: { ...spec.templateRegistration, scope }
	};
}
/** Generate again for a failed creation: a new seed and character, with none of the stopped attempt's recovery. */
export const createRetrySpec = (spec: CreateSpec): CreateSpec => ({
	...studioRetrySpec(spec),
	approvedRecovery: undefined,
	projectId: undefined,
	seed: freshSeed()
});

// Persist the inspector identity with the resumable spec. A new seed starts a distinct run.
/** A new activity of one run: startMove, startCreate and startSetup keep a scope only while it names their seed. */
export const activityScopeFor = (kind: string, seed: number) =>
	`${kind}:${seed}:${crypto.randomUUID()}`;
function withActivityScope<T extends { seed: number; activityScope?: string }>(
	spec: T,
	kind: string
): T {
	if (spec.activityScope?.startsWith('paid:')) return { ...spec };
	return {
		...spec,
		activityScope: spec.activityScope?.startsWith(`${kind}:${spec.seed}:`)
			? spec.activityScope
			: activityScopeFor(kind, spec.seed)
	};
}
/** `views`: the standing views, shown while the rest of creation finishes (not persisted: a resume re-reads the cached draw). */
type CreateFormSnapshot = { setup: CharacterDraft; saved: string | null };
interface CreateAttempt {
	id: string;
	spec: CreateSpec;
	running: boolean;
	projectId: string;
	progress: Progress | null;
	error: string | LocalizedError;
	views: { id: DirectionName; img: Img }[];
	/** The form as submitted. The saved draft token belongs only to the tab that submitted it. */
	draft?: CreateFormSnapshot;
}
export const creates = $state<CreateAttempt[]>([]);
const createDraftKey = (id: string) => `${db.CREATE_DRAFT_PREFIX}${id}`;
type CreateDraft = FlowDraft<CreateSpec> & {
	id: string;
	projectId?: string;
	formSetup?: SavedCreateSetup;
};
/** What a create saves of its spec. Builds without four-legged bodies find a create by `spec.projectId` and would offer to
 *  continue one as a paid humanoid, so a four-legged create keeps its character ID beside the spec, where only builds that
 *  know the body look. */
function createDraftSpec(spec: CreateSpec): Pick<CreateDraft, 'spec' | 'projectId'> {
	if (!spec.bodyType) return { spec };
	const { projectId, ...rest } = spec;
	return { projectId, spec: rest };
}
const readCreateDraft = <T extends Pick<CreateDraft, 'spec' | 'projectId'>>(record: T): T =>
	record.spec?.bodyType && record.projectId
		? { ...record, spec: { ...record.spec, projectId: record.projectId } }
		: record;
async function readCreateDrafts() {
	return (await db.all<CreateDraft>('projects'))
		.filter(
			(record) => record?.id?.startsWith(db.CREATE_DRAFT_PREFIX) && !incompatibleKind(record) // saved before direction plans: kept as stored, never resumed
		)
		.map(readCreateDraft)
		.filter((record) => !!record.spec?.projectId);
}
/** A tab from before four-legged bodies does not see this create, so its Clear finished can remove results already paid
 *  for. Resuming by itself would then buy them again: without its base drawing on record it waits for the person. Nothing
 *  is left to recover then, and Generate again is a new attempt at its full price. */
const createResultsCleared = ({ spec }: CreateDraft) =>
	!!spec.bodyType &&
	!queue
		.snapshot()
		.jobs.some((job) => job.tag === 'studio-base' && job.activityScope === spec.activityScope);
function removeCreate(run: CreateAttempt) {
	const index = creates.indexOf(run);
	if (index >= 0) creates.splice(index, 1);
	if (createPresentation.id === run.id) createPresentation.id = '';
}
function addCreate(id: string, spec: CreateSpec, formSetup?: SavedCreateSetup) {
	const setup = readCreateSetup(formSetup, spec.reference);
	creates.push({
		id,
		spec,
		running: false,
		projectId: '',
		progress: null,
		error: '',
		views: [],
		...(setup && { draft: { setup, saved: null } })
	});
	return creates[creates.length - 1];
}
export function reviewFailedCreate(id: string) {
	if (!creates.some((run) => run.id === id && run.error && !run.running)) return;
	presentCreate(id);
}
/** Shows an attempt on New character. One it replaces leaves as it would on exit (a finished one is saved and goes). */
function presentCreate(id: string) {
	openNewCharacter();
	if (createPresentation.id !== id) endCreatePresentation();
	createPresentation.id = id;
}
/** New character's screen closed by any route: it stops presenting its attempt, which keeps running and shows on the
 *  Characters list, and a finished one leaves with it (its character is saved). */
export function endCreatePresentation() {
	const run = creates.find((attempt) => attempt.id === createPresentation.id);
	createPresentation.id = '';
	if (run?.projectId) removeCreate(run);
}
const canDriveCreate = () => !hmrReloading && queue.role !== 'follower';
export async function startCreate(
	input: CreateSpec,
	present: boolean | CreateFormSnapshot = false,
	attemptId?: string,
	publishedOnly = false,
	reuseOnly = false
) {
	if (!canDriveCreate()) return;
	const revision = queue.credentialRevision;
	// A new creation fixes its placement now (absent when 0, like other defaults); a resumed one keeps the lift its
	// registration was sent with.
	const lift = input.projectId || !input.frame ? input.lift : canvasLift(input.size, input.frame);
	const spec = withActivityScope(
		{
			...input,
			lift: lift || undefined,
			projectId: input.projectId ?? `rig-${crypto.randomUUID()}`
		},
		'create'
	);
	const id = attemptId ?? spec.projectId;
	const run = creates.find((attempt) => attempt.id === id) ?? addCreate(id, spec);
	if (run.running || run.projectId) return;
	if (typeof present === 'object') run.draft = present;
	if (present) presentCreate(run.id);
	run.running = true;
	const key = createDraftKey(run.id);
	let active = true;
	const current = () => canDriveCreate() && active;
	let callbacksDone = false;
	Object.assign(run, { spec, error: '', progress: null, views: [] });
	const stored = {
		...createDraftSpec(spec),
		...(run.draft && { formSetup: saveCreateSetup($state.snapshot(run.draft.setup)) })
	};
	try {
		await db.put('projects', key, {
			id: key,
			...stored,
			status: 'running',
			requestText: requestTextOf(spec)
		});
		// The form's draft now lives in the saved attempt.
		if (run.draft?.saved) clearCreatorDraft(run.draft.saved);
		const flow = await createFlow();
		if (!current()) return;
		const id = await flow.createCharacter(
			spec,
			(progress) => {
				if (current() && !callbacksDone) run.progress = progress;
			},
			(views) => {
				if (current() && !callbacksDone) run.views = views;
			},
			undefined,
			publishedOnly,
			reuseOnly,
			revision
		);
		if (!current()) return;
		callbacksDone = true;
		const acknowledgments = await Promise.allSettled([
			db.del('projects', key),
			refreshAfterCreate()
		]);
		if (!current()) return;
		for (const acknowledgment of acknowledgments)
			if (acknowledgment.status === 'rejected')
				toast(
					message('state.couldNotSaveReason', { reason: errorMessage(acknowledgment.reason) }),
					{
						tone: 'danger'
					}
				);
		// Only the attempt New character still shows waits there as Ready; others are in the Characters list already.
		if (createPresentation.id === run.id) run.projectId = id;
		else removeCreate(run);
		workEnded('finished', !!present);
	} catch (e) {
		if (current()) {
			callbacksDone = true;
			run.error = e instanceof LocalizedError ? e : errorText(e);
			const error = await persistFlowFailure(
				key,
				{ ...stored, progress: $state.snapshot(run.progress) },
				e
			);
			if (current()) {
				run.error = error;
				if (!(e instanceof LoadError) && !isGenerationCancellation(e))
					workEnded('attention', !!present);
			}
			if (current() && !notSentByChoice(e) && createPresentation.id !== run.id)
				toast(message('state.createFailedOpen', { name: spec.name }), {
					tone: 'danger',
					report: false,
					duration: 8000,
					action: () => reviewFailedCreate(run.id)
				});
		}
	} finally {
		active = false;
		run.running = false;
	}
}
let createRefresh = Promise.resolve(true);
function refreshAfterCreate() {
	const refresh = createRefresh.then(refreshProjects);
	createRefresh = refresh.catch(() => false);
	return refresh;
}
let createResumed = false;
let createRestoring = $state(false);
export async function resumeCreate() {
	if (!canDriveCreate() || createResumed || createRestoring) return;
	createRestoring = true;
	deferredPaidFlows.delete('create');
	try {
		const records = await readCreateDrafts();
		if (!canDriveCreate()) return;
		createResumed = true;
		for (const record of records) {
			const id = record.id.slice(db.CREATE_DRAFT_PREFIX.length);
			if (creates.some((run) => run.id === id)) continue;
			if (!halted(record)) {
				const cleared = createResultsCleared(record);
				const projectId =
					cleared || (queue.role === 'leader' && !queue.key) ? record.spec.projectId : undefined;
				// The Create pipeline checks the exact publication receipt before it can request anything, and requests nothing
				// for one that differs.
				const published =
					projectId && (await db.get<StoredProject>('projects', projectId))?.creationSpec;
				if (!canDriveCreate()) return;
				if (!published && cleared)
					// Saved as stopped first, so an update or another reload finds it waiting too.
					addCreate(id, record.spec, record.formSetup).error = await persistFlowFailure(
						record.id,
						{ ...createDraftSpec(record.spec), formSetup: record.formSetup },
						restoredFlowError(record, STOPPED)
					);
				else if (!published && deferKeylessFlow('create')) createResumed = false;
				else {
					addCreate(id, record.spec, record.formSetup);
					void startCreate(
						record.spec,
						false,
						id,
						!!published,
						record.spec.sideFacingAngle === 22.5
					);
				}
			} else {
				const run = addCreate(id, record.spec, record.formSetup);
				run.progress = record.progress ?? null;
				run.error = restoredFlowError(record, STOPPED);
			}
		}
	} catch (error) {
		createResumed = false; // a creation that could not be read is looked up again by the next resume
		throw error;
	} finally {
		createRestoring = false;
	}
}
export async function discardCreate(id: string) {
	const run = creates.find((attempt) => attempt.id === id);
	if (!canDriveCreate() || !run || !run.error || run.running) return false;
	run.running = true;
	try {
		await db.del('projects', createDraftKey(id));
		// Still saved when the attempt itself never was.
		if (run.draft?.saved) clearCreatorDraft(run.draft.saved);
		removeCreate(run);
		return true;
	} catch (error) {
		toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
			error,
			tone: 'danger'
		});
		return false;
	} finally {
		run.running = false;
	}
}

// ---------- add a move (one at a time, FIFO; resumable like create) ----------
type QueuedMove = { projectId: string; spec: MoveSpec };
// Track intent only for this page, since a recovered queue can replay results that were already seen.
const localQueuedMoves = new WeakSet<QueuedMove>();
const creationMoveWrites = new WeakMap<QueuedMove, Promise<unknown>>();
const canStartQueuedMove = () =>
	!moveInProgress() && !moving.repairReview && (!moving.spec || moving.done);
/** `queued`: moves waiting for the current one. Persisted with it, so closing the sheet or reloading keeps the order. */
export const moving = $state({
	spec: null as MoveSpec | null,
	projectId: '',
	progress: null as Progress | null,
	error: '' as string | LocalizedError,
	done: false,
	warnings: [] as string[],
	qualityDirs: [] as NonNullable<MoveSpec['approvedDirs']>,
	queued: [] as QueuedMove[],
	repairReview: null as RepairReview | null,
	repairApplied: false,
	resolvingRepair: false
});
const MOVE_KEY = 'studio-move';
type SavedMove = FlowDraft<MoveSpec> & {
	projectId: string;
	queued?: QueuedMove[];
	repairReview?: RepairReview;
};
let moveRunning = $state(false),
	moveReviewPublishing = $state(false),
	moveRevision = 0;
let moveDismissal = $state<Promise<boolean> | undefined>();
let cachedMoveRun: Promise<void> | undefined;
/** The stored move record without its queue (null: the current move is finished or dismissed). */
let moveRecord: object | null = null,
	moveWrites: Promise<unknown> = Promise.resolve();
/** The only writer of the stored move: writes run in order and each reads the live queue when it runs, so a move queued at any
 *  time is kept and an older record never comes back. Between moves the first waiting one a reload may start is stored as
 *  running (a reload starts it). A paid Move an AI app queued is never that one: it sent nothing, and a reload drops it
 *  with its approval (resumeMove) instead of running it unapproved, where it would fail and hold the queue. */
function storeMove(record = moveRecord, admitting?: readonly QueuedMove[]) {
	moveRecord = record;
	const write = moveWrites.then(() => {
		// Each creation write admits only its own new entries. Another write cannot save an approval that may still fail.
		const queued = $state.snapshot(
			moving.queued.filter((entry) => !creationMoveWrites.has(entry) || admitting?.includes(entry))
		);
		if (moveRecord) return db.put('projects', MOVE_KEY, { ...moveRecord, queued });
		const next = queued.find(({ spec }) => survivesReload(spec)),
			rest = queued.filter((entry) => entry !== next);
		return next
			? db.put('projects', MOVE_KEY, {
					id: MOVE_KEY,
					spec: next.spec,
					projectId: next.projectId,
					status: 'running',
					requestText: REQUEST_TEXT,
					queued: rest
				})
			: db.del('projects', MOVE_KEY);
	});
	moveWrites = write.catch(() => {}); // ordering only: each caller handles its own write's error
	return write;
}
/** A paid start an AI app queued behind running move work. Its spending approval lives in this page only, so the
 *  registration does too: a reloaded page drops its Moves unstarted (resumeMove). */
export interface PaidMoveWork {
	/** Its first Move reached the front, with its Moves out of the queue: true starts them, false drops them. */
	turn: () => Promise<boolean>;
	/** Its Moves ended: the last one finished or one stopped (the rest are dropped, as a paid start stops), or they left
	 *  the queue unstarted. Called once. */
	settled: () => void;
}
/** `runs`: its Moves that started running, so a start that startMove refused is told apart. `launched`: one of its Moves
 *  left the queue for startMove. */
const paidMoves = new Map<
	string,
	{ work: PaidMoveWork; admitted: boolean; turning: boolean; launched: boolean; runs: number }
>();
const paidScopeOf = (spec: MoveSpec) =>
	spec.activityScope && paidMoves.has(spec.activityScope) ? spec.activityScope : undefined;

/** Ends a queued paid start once: its Moves still waiting leave the queue unstarted. */
async function settlePaidMoves(scope: string) {
	const entry = paidMoves.get(scope);
	if (!entry) return;
	paidMoves.delete(scope);
	const rest = moving.queued.filter((q) => q.spec.activityScope !== scope);
	const dropped = rest.length !== moving.queued.length;
	if (dropped) moving.queued = rest;
	entry.work.settled();
	if (dropped) await storeMove();
}

/** Cancels a paid start none of whose Moves has started: still waiting, or admitted and waiting at the front behind other
 *  work. False while its turn is checked (the check ends it) or once a Move started: its run is stopped like running work. */
export async function cancelQueuedPaidMoves(scope: string) {
	const entry = paidMoves.get(scope);
	if (!entry || entry.turning || entry.launched) return false;
	await settlePaidMoves(scope);
	return true;
}

/** Queue moves behind the current one; start the first now when nothing is pending. A failed move holds the queue until it
 * is retried (the queue continues) or dismissed (the queue is dropped). `paid`: an AI app's paid start, whose Moves share
 * one paid activity scope; false when they were not queued. */
export async function queueMoves(
	projectId: string,
	specs: MoveSpec[],
	paid?: PaidMoveWork,
	creation?: { validate: () => boolean; accepted: () => void }
) {
	if (hmrReloading || !specs.length) return false;
	if (reportEditRecovery()) return false;
	const scope = paid && specs[0].activityScope;
	if (
		paid &&
		(!scope?.startsWith('paid:') ||
			paidMoves.has(scope) ||
			specs.some((spec) => spec.activityScope !== scope))
	)
		throw new Error('A paid queued start needs one unused paid activity scope.');
	const ownsQueue = () => {
		if (queue.role !== 'follower') return true;
		toast(ownerGuidance(displayMessage(message('state.manageMovesInOtherTab'))), {
			tone: 'warning',
			report: false
		});
		return false;
	};
	if (!ownsQueue()) return false;
	return duringCharacterEdit(async () => {
		if (specs.some((spec) => !spec.itemsOnly && spec.appearance === undefined)) {
			const rec = await db.get<StoredProject>('projects', projectId);
			if (rec) {
				specs = specs.map((spec) =>
					spec.itemsOnly ? spec : { ...spec, appearance: moveLooks(rec, spec) }
				);
			}
		}
		// Finish removing the stopped record before putting a new Move behind it.
		if (moveDismissal) await moveDismissal.catch(() => {}); // the dismissal caller handles its write error
		// A cached recovery must finish before an independently requested Move enters the paid queue.
		while (cachedMoveRun) await cachedMoveRun;
		if (hmrReloading || !ownsQueue()) return false;
		if (creation && !creation.validate()) return false;
		const duplicate = creation && specs.find(({ id }) => bodyMoveQueued(projectId, id));
		if (duplicate) {
			const move = displayMove(duplicate.id, store.project?.manifest.rig.animations);
			toast(message('moveSheet.alreadyQueued', { move }), {
				tone: 'warning',
				report: false
			});
			return false;
		}
		const added = specs.map((spec) => {
			const entry = $state<QueuedMove>({ projectId, spec });
			if (!paid) localQueuedMoves.add(entry);
			return entry;
		});
		moving.queued = [...moving.queued, ...added];
		const waits = moveRunning || (moving.spec && !moving.done);
		if (creation) {
			const write = storeMove(moveRecord, added);
			for (const entry of added) creationMoveWrites.set(entry, write);
			try {
				await write;
			} catch (error) {
				moving.queued = moving.queued.filter((entry) => !added.includes(entry));
				throw error;
			} finally {
				for (const entry of added) creationMoveWrites.delete(entry);
			}
			creation.accepted();
			if (canStartQueuedMove())
				void startQueuedMove().catch((error: unknown) =>
					toast(errorMessage(error), { tone: 'danger', error })
				);
			return true;
		}
		if (paid && scope) {
			paidMoves.set(scope, {
				work: paid,
				admitted: false,
				turning: false,
				launched: false,
				runs: 0
			});
			try {
				await storeMove();
			} catch (error) {
				paidMoves.delete(scope);
				moving.queued = moving.queued.filter((q) => !added.includes(q));
				throw error;
			}
			// The AI app's call returns once its Moves are queued; they start in the background like any queued Move.
			if (!waits) void startQueuedMove();
			return true;
		}
		if (waits) {
			await storeMove();
			return true;
		}
		await startQueuedMove();
		return true;
	});
}

async function startQueuedMove(): Promise<void> {
	const next = moving.queued[0];
	if (!next || queue.role === 'follower') return;
	const write = creationMoveWrites.get(next);
	if (write) {
		try {
			await write;
		} catch {
			// The creator reports the failed save and removes its move. The rest of the queue remains usable.
			if (moving.queued[0] !== next && canStartQueuedMove()) await startQueuedMove();
			return;
		}
		if (!canStartQueuedMove()) return;
		if (moving.queued[0] !== next) return startQueuedMove();
	}
	if (queue.role === 'leader' && !queue.key && !savedMoveOnly(next.spec)) {
		await duringCharacterEdit(async () => {
			await storeMove(null);
			if (deferKeylessFlow('move')) moveResumed = false;
		});
		if (!queue.key || moving.queued[0] !== next) return;
	}
	const scope = paidScopeOf(next.spec),
		paid = scope ? paidMoves.get(scope) : undefined;
	if (scope && paid && !paid.admitted) {
		// Its Moves leave the queue while the AI app checks its quote, so the check sees Studio as these Moves will run in it.
		const own = moving.queued.filter((q) => q.spec.activityScope === scope);
		moving.queued = moving.queued.filter((q) => q.spec.activityScope !== scope);
		paid.turning = true;
		let start = false;
		try {
			start = await paid.work.turn();
		} catch (error) {
			await settlePaidMoves(scope);
			throw error;
		} finally {
			paid.turning = false;
		}
		// Declined, or settled meanwhile: its Moves stay out of the queue and the next waiting one starts.
		if (!start || paidMoves.get(scope) !== paid) {
			await settlePaidMoves(scope);
			await storeMove();
			if (!moveInProgress() && !moving.repairReview && (moving.done || !moving.spec))
				await startQueuedMove();
			return;
		}
		paid.admitted = true;
		// Other work started while it checked: its Moves wait at the front, already approved.
		if (moveInProgress() || moving.repairReview || (moving.spec && !moving.done)) {
			moving.queued = [...own, ...moving.queued];
			return;
		}
		moving.queued = [...own.slice(1), ...moving.queued];
	} else moving.queued = moving.queued.slice(1);
	const runs = paid?.runs;
	if (paid) paid.launched = true;
	await startMove(next.projectId, next.spec, localQueuedMoves.has(next));
	// startMove refused it without running it: the paid start ends, its other Moves unstarted.
	if (scope && paid && paidMoves.get(scope) === paid && paid.runs === runs)
		await settlePaidMoves(scope);
}

const savedMoveOnly = (spec: MoveSpec) => spec.reuseItemFrames || spec.measurementRecovery?.keep;
/** Whether a queued Move outlives a reload: a paid one an AI app queued never sent anything, and its spending approval
 *  ends with the page that queued it. */
const survivesReload = (spec: MoveSpec) =>
	!spec.activityScope?.startsWith('paid:') || !!savedMoveOnly(spec);

export async function refreshMoveReviews(projectId: string) {
	const record = await db.get<StoredProject>('projects', projectId);
	if (viewing(projectId)) store.moveReviews = record?.moveReviews ?? {};
}

export function openMoveReview(id: string) {
	ui.moveReview = id;
	ui.sheet = 'moveReview';
}

export function openItemGeneration(clip: string, items: string[] = [], refit = false) {
	ui.itemGeneration = clip;
	ui.itemGenerationChosen = items;
	ui.itemGenerationRefit = refit;
	ui.sheet = 'itemGeneration';
}

/** Queue a one-tap item fit (quickFitOffer) on `clip`, after the key and plan checks, unless the character changed or one of
 *  the items is already being fitted there by then. Every quick path submits through here. */
export function queueQuickFit(
	projectId: string,
	clip: string,
	specs: MoveSpec[],
	minimumTier: number
) {
	const snapshot = $state.snapshot(specs);
	const fingerprint = (moves: MoveSpec[]) =>
		moves
			.map((spec) => stableStringify(spec))
			.sort()
			.join('\n');
	const approved = fingerprint(snapshot);
	const ids = [...new Set(snapshot.flatMap((spec) => spec.items))];
	const manifest = store.project?.manifest;
	const move = displayMove(clip, manifest?.rig.animations ?? []);
	if (!ids.length) {
		toast(message('itemGeneration.noneAvailable', { move }), { tone: 'warning', report: false });
		return;
	}
	const names = ids.flatMap((id) => manifest?.items.find((item) => item.id === id)?.name ?? []);
	const gens = snapshot.reduce((total, spec) => total + (spec.itemReview?.gens ?? 0), 0);
	async function submit() {
		const [{ currentItemDrawing }, { quickFitOffer }, { itemOfferAccess }] = await Promise.all([
			import('./settingsDefaults.svelte.ts'),
			import('./itemFitLabels.ts'),
			import('./itemOfferAccess.ts')
		]);
		if (doc.id !== projectId || !store.project) {
			toast(message('state.theCharacterChangedMeanwhileTryAgain'), {
				tone: 'warning',
				report: false
			});
			return;
		}
		const {
			rec,
			project: { manifest, images }
		} = await loadProject(projectId);
		if (doc.id !== projectId || !store.project) return;
		if (
			pendingMoves(projectId).some(
				(spec) => spec.id === clip && spec.items.some((id) => ids.includes(id))
			)
		) {
			toast(message('moveSheet.alreadyQueued', { move }), { tone: 'warning', report: false });
			return;
		}
		const fresh = quickFitOffer(manifest, ids, clip, currentItemDrawing(), {
			redo: setupRedoMoves(rec),
			images,
			record: rec
		});
		const access = itemOfferAccess(manifest, fresh?.specs ?? [], rec);
		if (
			!fresh ||
			fingerprint(fresh.specs) !== approved ||
			access.minimumTier !== minimumTier ||
			access.error
		) {
			await openProject(projectId, { quiet: true });
			if (doc.id !== projectId) return;
			ui.returnTo = null;
			openItemGeneration(clip, ids);
			toast(fresh?.error || message('stateGeneration.changed'), { tone: 'warning', report: false });
			return;
		}
		ui.sheet = 'move';
		await queueMoves(projectId, seeded(snapshot));
	}
	withKey(
		() =>
			void submit().catch((error: unknown) =>
				toast(errorMessage(error), { tone: 'danger', error })
			),
		minimumTier,
		generationPurchase(formatList(names) + ' · ' + move, gens)
	);
}

export function moveReviewBlocked(projectId: string) {
	const recovery = editRecoveryBlock();
	if (recovery) return recovery;
	if (characterJobsInOtherTab) return 'state.manageMovesInOtherTab';
	if (workHolds(projectId)) return 'directionsSheet.waitForGeneration';
	return '';
}

export async function saveReviewedMove(
	projectId: string,
	candidate: NonNullable<StoredProject['moveReviews']>[string],
	accept: boolean
) {
	const blocked = moveReviewBlocked(projectId);
	if (blocked) throw new LocalizedError('Move review is blocked by other work.', blocked);
	moveReviewPublishing = true;
	try {
		const input = await (await createFlow()).resolveMoveCandidate(projectId, candidate, accept);
		notifyLibraryChanged(projectId); // other tabs drop the review row and show an accepted move
		// Accepting a reviewed move saves the character even when another one is open here.
		if (accept && !viewing(projectId)) await syncStoredProject(projectId);
		return input;
	} finally {
		moveReviewPublishing = false;
	}
}
/** A character's moves running, publishing or queued; with `itemId`, only those that pose that item. */
export const pendingMoves = (projectId: string, itemId?: string): MoveSpec[] =>
	[
		...(moving.spec && (!moving.done || moveRunning) && moving.projectId === projectId
			? [moving.spec]
			: []),
		...moving.queued.filter((q) => q.projectId === projectId).map((q) => q.spec)
	].filter((s) => !itemId || s.items.includes(itemId));
/** A character's items being drawn on its saved moves and States (itemJobs.ts), for the clip rows and Wardrobe tiles. */
export function characterItemJobs(projectId: string, jobs: readonly JobRec[]) {
	const local =
		moving.spec && (!moving.done || moveRunning) && moving.projectId === projectId
			? { spec: moving.spec, progress: moving.progress }
			: null;
	// A follower shows the items another tab is drawing from the mirrored record, read-only.
	const elsewhere =
		!local && characterJobsInOtherTab && elsewhereMove.current?.projectId === projectId
			? elsewhereMove.current
			: null;
	const spec = local?.spec ?? elsewhere?.spec ?? null;
	const list = itemJobs(
		spec && {
			spec,
			progress: local?.progress ?? elsewhere?.progress ?? null,
			attention: !!local && (!!moving.error || !!moving.repairReview)
		},
		[
			...moving.queued.filter((q) => q.projectId === projectId).map((q) => q.spec),
			...(elsewhere?.queued.filter((q) => q.projectId === projectId).map((q) => q.spec) ?? [])
		],
		jobs
	);
	// A request leaves the queue before its view is saved and counted: the share shown never goes back meanwhile.
	for (const job of list)
		if (job.status === 'drawing' && spec) {
			const key = `${projectId}/${spec.activityScope ?? spec.seed}/${spec.attempt ?? ''}/${job.clip}/${job.item}`;
			job.percent = Math.max(job.percent, shownItemPercent.get(key) ?? 0);
			shownItemPercent.set(key, job.percent);
		}
	return list;
}
const shownItemPercent = new Map<string, number>();

const matchesBodyMove = (spec: MoveSpec, id: string) =>
	!spec.itemsOnly && sameClipName(spec.id, id);
export const bodyMoveQueued = (projectId: string, id: string) =>
	pendingMoves(projectId).some((spec) => matchesBodyMove(spec, id));

export async function pendingBodyMoveName(projectId: string, id: string) {
	if (bodyMoveQueued(projectId, id)) return true;
	const saved = await db.get<QueuedMove & { queued?: QueuedMove[] }>('projects', MOVE_KEY);
	return [saved, ...(saved?.queued ?? [])].some(
		(move) => move?.projectId === projectId && !!move.spec && matchesBodyMove(move.spec, id)
	);
}

export async function startMove(
	projectId: string,
	spec: MoveSpec,
	announce = true,
	admit?: (changedWhileSaving?: boolean) => void
) {
	if (hmrReloading) return;
	if (relocating) {
		const revision = moveRevision;
		await saving;
		if (revision !== moveRevision) {
			admit?.(true);
			toast(message('state.theCharacterChangedMeanwhileTryAgain'), {
				tone: 'warning',
				report: false
			});
			return;
		}
	}
	admit?.();
	if (moving.repairReview) {
		toast(message('repairReview.finishFirst'), {
			tone: 'warning',
			report: false,
			action: () => openFlow('move', moving.projectId)
		});
		return;
	}
	if (spec.reuseItemFrames && queue.role === 'follower') {
		toast(ownerGuidance(displayMessage(message('state.useSavedFramesInTheTabThat'))), {
			tone: 'warning',
			report: false
		});
		return;
	}
	if (moveInProgress()) {
		toast(message('state.anotherMoveIsStillBeingAddedSo'), {
			tone: 'warning',
			report: false,
			action: () => openFlow('move', moving.projectId)
		});
		return;
	}
	// A fresh attempt (a new seed) of the move on screen would buy its views again while one of its earlier requests is still
	// at PixelLab, in this tab or another, before its outcome is known. Read from the shared ledger at click time.
	const prior = moving.projectId === projectId ? moving.spec : null;
	if (
		prior?.activityScope &&
		prior.id === spec.id &&
		prior.seed !== spec.seed &&
		queue.snapshot().jobs.some((r) => r.activityScope === prior.activityScope && live(r))
	) {
		toast(message('state.moveStillAtPixelLab'), {
			tone: 'warning',
			report: false,
			action: () => openFlow('move', projectId)
		});
		return;
	}
	spec = withActivityScope($state.snapshot(spec), 'move'); // queued specs are reactive proxies, which storage cannot clone
	moveRunning = true;
	const paidScope = paidScopeOf(spec);
	if (paidScope) paidMoves.get(paidScope)!.runs++;
	let releaseCachedMove: (() => void) | undefined;
	if (spec.measurementRecovery?.keep && spec.activityScope?.startsWith('paid:'))
		cachedMoveRun = new Promise<void>((resolve) => {
			releaseCachedMove = resolve;
		});
	const revision = ++moveRevision,
		current = () =>
			revision === moveRevision &&
			moveRunning &&
			(!spec.reuseItemFrames || queue.role !== 'follower');
	const moveName = savedMoveName(projectId, spec.id);
	let failed = false;
	Object.assign(moving, {
		spec,
		projectId,
		progress: null,
		error: '',
		done: false,
		warnings: []
	});
	try {
		if (!spec.itemsOnly && spec.approvedStartImages && spec.appearance === undefined) {
			const rec = await db.get<StoredProject>('projects', projectId);
			if (rec) {
				spec.appearance = moveLooks(rec);
				if (current() && moving.spec) moving.spec.appearance = spec.appearance;
			}
		}
		if (
			spec.itemReview ||
			spec.reviewedMoveItems ||
			spec.itemPoseApproval ||
			spec.itemFitStanding
		) {
			const { rec } = await loadProject(projectId);
			if (
				!(await createFlow()).itemMoveReviewMatches(rec.manifest, spec, setupRedoMoves(rec), rec)
			) {
				throw new LocalizedError(
					'This character, item or price changed. Reopen the item and review its current estimate before generating. No paid request was made.',
					'create.errors.characterItemPriceChanged'
				);
			}
		}
		await storeMove({
			id: MOVE_KEY,
			spec,
			projectId,
			status: 'running',
			requestText: REQUEST_TEXT
		});
		const flow = await createFlow(),
			progress = (p: Progress) => {
				if (current() && !failed) moving.progress = p;
			},
			reviewedItems = spec.itemReview;
		const shown = viewing(projectId) ? store.project?.manifest : undefined;
		flow.nameActivityScope(spec.activityScope, displayMoveJob(moveName, spec, shown?.items));
		const result = reviewedItems
			? await flow.addMove(projectId, spec, progress, async () => {
					// The pipeline mutates its raw spec. Clear the reactive copy too, including any cached property read by the sheet.
					if (current() && moving.spec) {
						delete moving.spec.itemReview;
						if (spec.itemPoseApproval) moving.spec.itemPoseApproval = spec.itemPoseApproval;
					}
					try {
						await storeMove({
							id: MOVE_KEY,
							spec,
							projectId,
							status: 'running',
							requestText: REQUEST_TEXT
						});
					} catch (error) {
						if (current() && moving.spec) {
							moving.spec.itemReview = reviewedItems;
							delete moving.spec.itemPoseApproval;
						}
						throw error;
					}
				})
			: await flow.addMove(projectId, spec, progress);
		if (!current()) return;
		if (result.repairReview) {
			const progress = $state.snapshot(moving.progress);
			try {
				await storeMove({
					id: MOVE_KEY,
					spec,
					projectId,
					status: 'review',
					requestText: REQUEST_TEXT,
					progress,
					repairReview: result.repairReview
				});
			} catch {
				const unsaved =
					'The repair is available in this tab, but its review could not be saved. Decide before closing or reloading.';
				const fallback = await persistFlowFailure(
					MOVE_KEY,
					{ spec, projectId, progress },
					new LocalizedError(REPAIR_REVIEW_RECOVERY, 'repairReview.recover'),
					storeMove
				);
				if (current())
					moving.error =
						fallback instanceof LocalizedError &&
						fallback.translation.key === 'state.couldNotSaveFlowFailure'
							? new LocalizedError(
									`${unsaved} Recovery after reload is not guaranteed.`,
									'repairReview.unsavedMayNotRecover',
									{ notice: message('repairReview.unsaved') }
								)
							: new LocalizedError(unsaved, 'repairReview.unsaved');
			}
			if (!current()) return;
			moving.repairReview = result.repairReview;
			if (ui.sheet !== 'move')
				toast(message('repairReview.ready'), {
					tone: 'warning',
					report: false,
					action: () => openFlow('move', projectId)
				});
			workEnded('review', announce);
			return;
		}
		moving.warnings = result.warnings;
		moving.qualityDirs = result.qualityDirs ?? [];
		moving.done = true;
		await storeMove(null); // the next waiting move replaces this record in one write, so a reload between moves keeps the queue
		notifyLibraryChanged(projectId); // other tabs showing this character re-read its new move, items or review
		if (!current()) return;
		if (result.moveReview) {
			const id = result.moveReview;
			await refreshMoveReviews(projectId);
			if (!current()) return;
			moving.spec = null;
			if (viewing(projectId) && ui.sheet === 'move') openMoveReview(id);
			else
				toast(message('moveSheet.checkpoint.ready', { move: moveName }), {
					action: async () => {
						if (!viewing(projectId)) await openProject(projectId);
						if (viewing(projectId) && Object.hasOwn(store.moveReviews, id)) openMoveReview(id);
					}
				});
		} else if (spec.itemsOnly) {
			// items posed onto a move the body already had: the move and the undo history stay as they are
			if (viewing(projectId)) {
				await openProject(projectId, { quiet: true });
				if (!current()) return;
			} else await syncStoredProject(projectId);
			const names = spec.items
				.map((id) => store.project?.manifest.items.find((i) => i.id === id)?.name)
				.filter(Boolean)
				.join(', ');
			const redraw = !!spec.itemMethod;
			toast(
				names
					? message(redraw ? 'state.itemsRedrawnForMove' : 'state.itemsPosedForMove', {
							names,
							moveName
						})
					: message(redraw ? 'state.equipmentRedrawnForMove' : 'state.equipmentPosedForMove', {
							moveName
						})
			);
		} else {
			if (viewing(projectId)) {
				await openProject(projectId);
				if (!current()) return;
				if (viewing(projectId)) {
					ui.anim = spec.id;
					ui.frame = 0;
					ui.playing = true;
				}
			} else await syncStoredProject(projectId);
			toast(message('state.moveNameAdded', { moveName }));
		}
		const reviewItem = result.reviewItems?.[0];
		if (reviewItem)
			toast(
				message('state.moveNameHasItemIssuesToReviewNo', {
					moveName: displayMoveJob(
						moveName,
						{ items: [reviewItem], itemsOnly: true },
						store.project?.manifest.items
					)
				}),
				{
					tone: 'warning',
					action: () => openItemReview(projectId, reviewItem, spec.id)
				}
			);
		if (current()) workEnded(result.moveReview || reviewItem ? 'review' : 'finished', announce);
	} catch (e) {
		if (current()) {
			failed = true;
			moving.error = e instanceof LocalizedError ? e : errorText(e);
			const error = await persistFlowFailure(
				MOVE_KEY,
				{ spec, projectId, progress: $state.snapshot(moving.progress) },
				e,
				storeMove
			);
			if (current()) {
				moving.error = error;
				if (!(e instanceof LoadError) && !isGenerationCancellation(e))
					workEnded('attention', announce);
			}
			if (current() && spec.itemPoseApproval && savedPartialMove(e)) {
				notifyLibraryChanged(projectId);
				if (viewing(projectId)) await openProject(projectId, { quiet: true });
				else await syncStoredProject(projectId);
			}
			// queued moves now run unattended: a failure that holds them says so wherever the user is
			if (current() && !notSentByChoice(e) && ui.sheet !== 'move')
				toast(message('state.moveFailedOpen', { moveName }), {
					tone: 'danger',
					report: false,
					duration: 8000,
					action: () => openFlow('move', projectId)
				}); // timed: the Moves panel keeps the failure, and a persistent error would hide later successes
		}
	} finally {
		if (revision === moveRevision) moveRunning = false;
		if (releaseCachedMove) {
			cachedMoveRun = undefined;
			releaseCachedMove();
		}
		// A queued paid start ends with its last Move, or when one stops or waits for review: the rest would run under an
		// approval it closes.
		if (
			paidScope &&
			!(
				revision === moveRevision &&
				moving.done &&
				moving.queued.some((q) => q.spec.activityScope === paidScope)
			)
		)
			await settlePaidMoves(paidScope);
	}
	// the live queue after the finish steps: a move queued while this one finished is never left behind
	if (revision === moveRevision && moving.done && moving.queued.length) {
		await startQueuedMove();
	}
}
/** A reviewed way on for a stopped move. Make room adjusts the frame first (free; the stopped move waits for it), then the
 *  same move continues with `spec`. Throws moveSheet.checkpoint.changed when the move stopped being this one meanwhile. */
export async function continueStoppedMove(
	projectId: string,
	spec: MoveSpec,
	stillStopped: () => boolean,
	change?: FrameChange,
	reviewed?: StoredProject
) {
	const changed = () =>
		new LocalizedError(
			'The character or move changed. Reopen the review before continuing.',
			'moveSheet.checkpoint.changed'
		);
	if (!stillStopped()) throw changed();
	if (change) {
		await adjustCharacter(projectId, change, {
			stoppedMove: true,
			quiet: true,
			expect: reviewed,
			continuing: spec
		});
		if (!stillStopped()) throw changed();
	}
	await startMove(projectId, spec);
}
/** Explicit consent to reuse cached body frames or retry only the reviewed checks, keeping the original body identity. */
export async function retryMoveMeasurements(
	projectId: string,
	spec: MoveSpec,
	reviewed: MeasurementRecoveryPlan,
	/** The AI app's paid activity the checks are billed to; a Studio retry is its own approved purchase. */
	paidScope?: string
) {
	const pending = JSON.stringify($state.snapshot(spec));
	const unchanged = () =>
		!hmrReloading &&
		!moveRunning &&
		moving.projectId === projectId &&
		!!moving.error &&
		!moving.done &&
		JSON.stringify($state.snapshot(moving.spec)) === pending;
	if (!unchanged())
		throw new LocalizedError(
			'This operation changed. Review the joint checks again.',
			'state.thisOperationChangedReviewTheJointChecks'
		);
	const current = (await (await createFlow()).reviewMoveRecovery(projectId, spec)).recovery;
	const review = (plan: MeasurementRecoveryPlan) =>
		JSON.stringify({
			...plan,
			recordIds: [...plan.recordIds].sort(),
			checkHashes: [...plan.checkHashes].sort(),
			rawHashes: [...plan.rawHashes].sort(),
			palette: plan.palette && { ...plan.palette, directions: [...plan.palette.directions].sort() }
		});
	const eligible =
		current &&
		(current.checks > 0
			? current.recordIds.length > 0
			: current.checks === 0 &&
				!current.recordIds.length &&
				!!(spec.measurementRecovery || spec.bodyPaletteRepair));
	if (
		!unchanged() ||
		!current ||
		!eligible ||
		review(current) !== review(reviewed) ||
		(spec.bodyPaletteRepair && !current.palette)
	) {
		throw new LocalizedError(
			'The pending joint checks changed. Review their cost again.',
			'state.thePendingJointChecksChangedReviewTheir'
		);
	}
	const next = {
		...$state.snapshot(spec),
		// This is a new purchase approved in Studio. Reviewed receipts still bind the recovered work.
		activityScope:
			paidScope ?? (spec.activityScope?.startsWith('paid:') ? undefined : spec.activityScope),
		moveReplay: undefined,
		recoveryQuote: { rawHashes: [...current.rawHashes], equipment: current.equipment },
		measurementRecovery: {
			id: crypto.randomUUID(),
			recordIds: [...current.recordIds],
			checkHashes: [...current.checkHashes],
			rigVersion: current.rigVersion
		}
	};
	if (next.bodyPaletteRepair)
		next.bodyPaletteRepair = {
			...next.bodyPaletteRepair,
			checkHashes: [...current.checkHashes],
			rigVersion: current.rigVersion
		};
	await startMove(projectId, next);
}
/** Explicit consent to save the reviewed cached body frames with their warnings. Body only and cache-only: no PixelLab
 * request, no equipment poses; those stay separate priced choices afterward. */
export async function keepMoveBody(
	projectId: string,
	spec: MoveSpec,
	reviewed: Pick<KeepBodyPlan, 'qaHash'> & Partial<Pick<KeepBodyPlan, 'rigVersion'>>,
	admit?: (changedWhileSaving?: boolean) => void
) {
	const pending = JSON.stringify($state.snapshot(spec));
	const unchanged = () =>
		!hmrReloading &&
		!moveInProgress() &&
		!moving.repairReview &&
		moving.projectId === projectId &&
		!!moving.error &&
		!moving.done &&
		!spec.bodyPaletteRepair &&
		JSON.stringify($state.snapshot(moving.spec)) === pending;
	if (!unchanged())
		throw new LocalizedError(
			'This operation changed. Review the body frames again.',
			'state.thisOperationChangedReviewTheBodyFrames'
		);
	const current = (await (await createFlow()).reviewMoveRecovery(projectId, spec)).keep;
	if (
		!unchanged() ||
		!current ||
		current.qaHash !== reviewed.qaHash ||
		(reviewed.rigVersion !== undefined && current.rigVersion !== reviewed.rigVersion)
	)
		throw new LocalizedError(
			'These body frames or their quality checks changed. Review them again. Nothing was saved.',
			'state.theseBodyFramesOrTheirQualityChecks'
		);
	await startMove(
		projectId,
		{
			...$state.snapshot(spec),
			items: [],
			moveReplay: undefined,
			recoveryQuote: undefined,
			reviewBeforePublish: undefined,
			reuseItemFrames: undefined,
			itemReview: undefined,
			measurementRecovery: {
				id: crypto.randomUUID(),
				recordIds: [],
				checkHashes: [],
				rigVersion: current.rigVersion,
				keep: { qaHash: current.qaHash }
			}
		},
		true,
		admit
	);
}
/** Explicit bounded color cleanup on the reviewed cached body; all paid measurements still use the changed PNGs. */
export async function matchMoveBodyColors(
	projectId: string,
	spec: MoveSpec,
	reviewed: BodyPaletteRepairPlan,
	/** As retryMoveMeasurements. */
	paidScope?: string
) {
	const pending = JSON.stringify($state.snapshot(spec));
	const unchanged = () =>
		!hmrReloading &&
		!moveRunning &&
		moving.projectId === projectId &&
		!!moving.error &&
		!moving.done &&
		!spec.bodyPaletteRepair &&
		JSON.stringify($state.snapshot(moving.spec)) === pending;
	if (!unchanged())
		throw new LocalizedError(
			'This operation changed. Review the body colors again.',
			'state.thisOperationChangedReviewTheBodyColors'
		);
	const current = await (
		await createFlow()
	).bodyPaletteRepairPlan(projectId, { ...spec, measurementRecovery: undefined });
	const review = (plan: typeof current) =>
		JSON.stringify({
			...plan,
			directions: [...plan.directions].sort(),
			rawHashes: [...plan.rawHashes].sort(),
			checkHashes: [...plan.checkHashes].sort(),
			recordIds: [...plan.recordIds].sort()
		});
	if (
		!unchanged() ||
		current.changedPixels <= 0 ||
		current.changedFrames <= 0 ||
		!current.directions.length ||
		review(current) !== review(reviewed)
	) {
		throw new LocalizedError(
			'The body color corrections changed. Review their cost again.',
			'state.theBodyColorCorrectionsChangedReviewTheir'
		);
	}
	await startMove(projectId, {
		...$state.snapshot(spec),
		activityScope:
			paidScope ?? (spec.activityScope?.startsWith('paid:') ? undefined : spec.activityScope),
		measurementRecovery: undefined,
		moveReplay: undefined,
		recoveryQuote: { rawHashes: [...current.rawHashes], equipment: current.equipment },
		bodyPaletteRepair: {
			id: crypto.randomUUID(),
			version: 'near-rest-v1',
			checkHashes: [...current.checkHashes],
			rigVersion: current.rigVersion
		}
	});
}
let moveResumed = false;
export async function resumeMove() {
	const ownsQueue = () => !hmrReloading && queue.role !== 'follower';
	if (moveResumed || !ownsQueue()) return;
	moveResumed = true;
	deferredPaidFlows.delete('move');
	// An unreadable record is not an empty one: fail startup or takeover visibly instead of resuming as if no move were saved,
	// and stay unresumed so a later resume reads it again.
	const r = await db.get<SavedMove>('projects', MOVE_KEY).catch((error: unknown) => {
		moveResumed = false;
		throw error;
	});
	if (!r?.spec || !ownsQueue() || (moving.spec && !moving.done)) return;
	// A move whose character is gone can never be opened to retry or dismiss. Moves queued behind it wait for a decision.
	if (
		r.projectId?.startsWith('rig-') &&
		!r.queued?.length &&
		!(await db.get('projects', r.projectId).catch(() => true))
	) {
		try {
			if (!ownsQueue()) return;
			await db.del('projects', MOVE_KEY);
			console.warn('Removed saved move with no character to resume.');
			return;
		} catch (error) {
			console.error('Could not remove a saved move with no character', error); // kept and shown as stopped
		}
	}
	let applied = false,
		repairError: string | LocalizedError = '';
	if (r.repairReview) {
		try {
			applied = await (await itemRun()).repairAlreadyApplied(r.projectId, r.repairReview);
		} catch (error) {
			repairError = error instanceof LocalizedError ? error : errorText(error);
		}
	}
	if (!ownsQueue()) return;
	if (!halted(r) && !savedMoveOnly(r.spec) && deferKeylessFlow('move')) {
		moveResumed = false;
		return;
	}
	const { queued, ...record } = r;
	const kept = (queued ?? []).filter(({ spec }) => survivesReload(spec));
	if (kept.length !== (queued ?? []).length)
		console.warn('Removed Moves an AI app queued: their spending approval ended with the page.');
	moving.queued = kept;
	moveRecord = record; // a halted move keeps its stored record while moves are queued behind it
	if (halted(r))
		Object.assign(moving, {
			spec: r.spec,
			projectId: r.projectId,
			progress: r.progress ?? null,
			error: r.repairReview && !r.error ? repairError : restoredFlowError(r, STOPPED),
			repairReview: r.repairReview ?? null,
			repairApplied: applied,
			done: false,
			warnings: []
		});
	else void startMove(r.projectId, r.spec, false);
}

/** `keepFailed`: an item sheet's review also keeps the views that failed a check (unselected by default). Resolves true
 *  once the decision is saved; Moves queued behind the review then start without being awaited. */
export async function resolveRepairReview(useRepair: boolean, keepFailed = false) {
	if (moveRunning || !moving.repairReview || queue.role === 'follower') return false;
	const projectId = moving.projectId,
		review = $state.snapshot(moving.repairReview),
		record = moveRecord;
	moveRunning = moving.resolvingRepair = true;
	moving.error = '';
	try {
		const run = await itemRun();
		if (useRepair) {
			if (!moving.repairApplied) await run.applyRepairReview(projectId, review, keepFailed);
			moving.repairApplied = true;
		} else if (await run.repairAlreadyApplied(projectId, review)) {
			moving.repairApplied = true;
			throw new LocalizedError(
				'The repair is already saved. Finish the review to continue.',
				'repairReview.alreadySaved'
			);
		}
		try {
			await storeMove(null);
		} catch (error) {
			moveRecord = record;
			throw error;
		}
		moving.repairReview = null;
		moving.repairApplied = false;
		moving.done = true;
		if (useRepair) notifyLibraryChanged(projectId);
		if (useRepair && viewing(projectId)) await openProject(projectId, { quiet: true });
		else if (useRepair) await syncStoredProject(projectId);
		toast(useRepair ? message('repairReview.saved') : message('repairReview.kept'));
	} catch (error) {
		moving.error = error instanceof LocalizedError ? error : errorText(error);
		toast(errorMessage(error), { tone: 'danger', error });
	} finally {
		moveRunning = moving.resolvingRepair = false;
	}
	const decided = moving.done && !moving.repairReview;
	if (decided && moving.queued.length) void startQueuedMove();
	return decided;
}
function clearMove(queued: QueuedMove[]) {
	moveRevision++;
	Object.assign(moving, {
		spec: null,
		projectId: '',
		progress: null,
		error: '',
		done: false,
		warnings: [],
		repairReview: null,
		repairApplied: false,
		queued
	});
	// Paid starts an AI app queued that left with the cleared Moves end unstarted.
	for (const [scope, entry] of paidMoves)
		if (!entry.turning && !queued.some((q) => q.spec.activityScope === scope))
			void settlePaidMoves(scope);
}

/** Dismiss only the recorded stopped run; the receipt and the removal share one transaction. */
export async function dismissStoppedMove(
	projectId: string,
	scope: string,
	commit: (key: string, matches: (saved: unknown) => boolean) => Promise<void>
) {
	if (moveDismissal) {
		await moveDismissal.catch(() => {}); // the first caller handles the error
		return false;
	}
	const spec = moving.spec;
	const eligible = () =>
		!hmrReloading &&
		queue.role !== 'follower' &&
		moving.spec === spec &&
		moving.projectId === projectId &&
		spec?.activityScope === scope &&
		stoppedMove() &&
		!moveReviewPublishing &&
		!moving.repairReview &&
		!moving.queued.length;
	moveDismissal = duringCharacterEdit(async () => {
		await moveWrites;
		if (!eligible()) return false;
		await commit(MOVE_KEY, (saved) => {
			const record = saved as SavedMove | undefined;
			return (
				eligible() &&
				!!record &&
				halted(record) &&
				record.status !== 'review' &&
				record.projectId === projectId &&
				record.spec?.activityScope === scope &&
				!record.queued?.length &&
				!record.repairReview
			);
		});
		moveRecord = null;
		clearMove([]);
		return true;
	});
	try {
		return await moveDismissal;
	} finally {
		moveDismissal = undefined;
	}
}

/** Drops the failed or finished move and the moves queued for the same character; other characters' queued moves go on. */
export async function dismissMove() {
	const spec = moving.spec;
	if (moveDismissal) await moveDismissal.catch(() => {}); // the first caller handles the error
	if (moveRunning || moving.spec !== spec) return;
	clearMove(moving.queued.filter((q) => q.projectId !== moving.projectId));
	await storeMove(null);
	// others stay queued until one starts: a move started meanwhile (e.g. an item repair) takes them up when it finishes
	if (moveRunning || moving.spec || !moving.queued.length) return;
	await startQueuedMove();
}

// ---------- imported character setup ----------
export const settingUp = $state({
	spec: null as SetupSpec | null,
	progress: null as Progress | null,
	error: '' as string | LocalizedError,
	done: false,
	warnings: [] as string[]
});
const SETUP_KEY = 'studio-setup';
let setupRunning = $state(false),
	setupResumed = false,
	setupRecovering = false,
	setupRevision = 0;
export function setupWorkBlock(): 'running' | 'stopped' | undefined {
	if (setupRecovering || setupRunning) return 'running';
	if (heldSetup()) return settingUp.error ? 'stopped' : 'running';
}
export function assertSetupIdle(projectId: string) {
	if (settingUp.spec?.projectId === projectId && !settingUp.done && !settingUp.error)
		throw new LocalizedError('Wait for setup to finish.', 'directionsSheet.waitForGeneration');
}
export async function startSetup(spec: SetupSpec, announce = true, retryOf?: SetupSpec) {
	if (hmrReloading) return;
	if (setupRunning || (heldSetup() && (!settingUp.error || settingUp.spec !== retryOf))) {
		toast(message('state.anotherRigSetupIsStillRunningSo'), {
			tone: 'warning',
			report: false,
			action: () => openFlow('setup', settingUp.spec?.projectId ?? '')
		});
		return;
	}
	spec = withActivityScope(spec, 'setup');
	setupRunning = true;
	const revision = ++setupRevision,
		current = () => revision === setupRevision && setupRunning;
	let failed = false;
	Object.assign(settingUp, { spec, progress: null, error: '', done: false, warnings: [] });
	try {
		await flushSave();
		await db.put('projects', SETUP_KEY, {
			id: SETUP_KEY,
			spec,
			status: 'running',
			requestText: REQUEST_TEXT
		});
		await (
			await setupFlow()
		).setupCharacter(spec, (p) => {
			if (current() && !failed) settingUp.progress = p;
		});
		if (!current()) return;
		settingUp.done = true;
		const rec = await db.get<{ rigQa?: { warnings?: string[] } }>('projects', spec.projectId);
		if (!current()) return;
		settingUp.warnings = rec?.rigQa?.warnings ?? [];
		await db.del('projects', SETUP_KEY);
		if (!current()) return;
		if (viewing(spec.projectId)) await openProject(spec.projectId);
		else await syncStoredProject(spec.projectId);
		toast(message('state.characterReadyForSkeletonPosedItemsAnd'));
		if (current()) workEnded('finished', announce);
	} catch (e) {
		if (current()) {
			if (settingUp.done) {
				workEnded('attention', announce);
				toast(message('state.couldNotSaveReason', { reason: errorMessage(e) }), {
					tone: 'warning',
					error: e
				});
				return;
			}
			failed = true;
			settingUp.error = e instanceof LocalizedError ? e : errorText(e);
			const error = await persistFlowFailure(
				SETUP_KEY,
				{ spec, progress: $state.snapshot(settingUp.progress) },
				e
			);
			if (current()) {
				settingUp.error = error;
				if (!(e instanceof LoadError) && !isGenerationCancellation(e))
					workEnded('attention', announce);
			}
			if (current() && !notSentByChoice(e) && ui.sheet !== 'setup')
				toast(message('state.setupFailedOpen'), {
					tone: 'danger',
					report: false,
					duration: 8000,
					action: () => openFlow('setup', spec.projectId)
				});
		}
	} finally {
		if (revision === setupRevision) setupRunning = false;
	}
}
export async function resumeSetup() {
	if (hmrReloading || setupResumed || queue.role === 'follower') return;
	setupResumed = true;
	deferredPaidFlows.delete('setup');
	const revision = setupRevision;
	const current = () => revision === setupRevision && queue.role !== 'follower';
	setupRecovering = true;
	try {
		// As in resumeMove: a failed read fails startup or takeover instead of reading as no saved setup.
		const rec = await db
			.get<FlowDraft<SetupSpec>>('projects', SETUP_KEY)
			.catch((error: unknown) => {
				setupResumed = false;
				throw error;
			});
		if (!rec?.spec || !current() || (settingUp.spec && !settingUp.done)) return;
		const { projectId } = rec.spec;
		let needsReview = halted(rec) || rec.spec.activityScope?.startsWith('paid:') === true;
		let published = false;
		try {
			const project =
				typeof projectId === 'string' && projectId.startsWith('rig-')
					? await db.get<StoredProject>('projects', projectId)
					: undefined;
			const missing =
				typeof projectId !== 'string' || !projectId || (projectId.startsWith('rig-') && !project);
			if (!current()) return;
			if (missing) {
				await db.del('projects', SETUP_KEY);
				console.warn('Removed saved setup with no character to resume.');
				return;
			}
			published = !!rec.spec.activityScope && project?.setupReceipt === rec.spec.activityScope;
			if (published) needsReview = false;
		} catch (error) {
			console.error('Could not check or remove stale character setup', error);
			needsReview = true;
		}
		if (!current()) return;
		if (needsReview)
			Object.assign(settingUp, {
				spec: rec.spec,
				progress: rec.progress ?? null,
				error: restoredFlowError(rec, SETUP_STOPPED),
				done: false,
				warnings: []
			});
		else if (!published && deferKeylessFlow('setup')) setupResumed = false;
		else void startSetup(rec.spec, false);
	} finally {
		setupRecovering = false;
	}
}
/** The stopped setup that holds its character until it is retried or dismissed. */
export const stoppedSetup = () => (setupWorkBlock() === 'stopped' ? settingUp.spec : null);
/** Dismisses only the recorded stopped setup, so the AI app that owns its receipt can clear it without Studio. */
export async function dismissStoppedSetup(projectId: string, scope: string) {
	const spec = stoppedSetup();
	if (spec?.projectId !== projectId || spec.activityScope !== scope) return false;
	return dismissSetup();
}
export async function dismissSetup() {
	if (setupRunning || (!settingUp.done && queue.role === 'follower')) return false;
	setupRevision++;
	setupRunning = true;
	try {
		if (queue.role !== 'follower') await db.del('projects', SETUP_KEY);
		Object.assign(settingUp, { spec: null, progress: null, error: '', done: false, warnings: [] });
		return true;
	} catch (error) {
		toast(message('state.couldNotSaveReason', { reason: errorMessage(error) }), {
			error,
			tone: 'danger'
		});
		return false;
	} finally {
		setupRunning = false;
	}
}

readsStudio({ doc, frames, moving, store, ui });
