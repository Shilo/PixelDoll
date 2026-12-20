<script lang="ts" module>
	import type { DirectionName, Manifest } from '../lib/store/manifest.ts';
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	type Section = 'moves' | 'quality' | 'outfit' | 'about';
	/** Where the window was when it handed over to a sheet with a way back (Fix frames, Edit appearance), so coming back
	 *  shows the same move, facing, sections and scroll position instead of starting over. */
	let resume: {
		id: string;
		anim: string;
		dir: DirectionName;
		outfitDir: DirectionName;
		open: Record<Section, boolean>;
		scroll: number;
		chosen?: string[];
		choice?: ItemDrawing;
		overrides?: Partial<Record<string, ItemDrawing>>;
	} | null = null;
</script>

<script lang="ts">
	import { queue } from '../lib/pixellab/queue.ts';
	import { Ring } from '@shilo/bronze-ui/svelte';
	// Item details (docs/design/production-experience.md): what the item is, what it looks like, and one place per job.
	// Moves & States adds missing artwork, Quality reviews and fixes one view, Outfit sets layer order and hiding, About
	// says how it was made. Wear is the only footer action; the rest of the item's verbs live in the ⋮ menu, as on its tile.
	import { tick, untrack } from 'svelte';
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import ObjectWindow from './ObjectWindow.svelte';
	import { itemSuccessor } from './experience/focus.ts';
	import WindowSection from './WindowSection.svelte';
	import StowedLookSection from './StowedLookSection.svelte';
	import FacingStrip from './FacingStrip.svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import ItemActions from './ItemActions.svelte';
	import ItemFitPicker from './ItemFitPicker.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import ReportButton from './ReportButton.svelte';
	import { displayMessage, displayNestedMessage, errorMessage } from '../lib/i18n.ts';
	import { message, type Message } from '../lib/message.ts';
	import { stableStringify } from '../lib/image/hash.ts';
	import { loadProject } from '../lib/store/project.ts';
	import { boundCarriedFit, unresolvedFittingScopes } from '../lib/frames/body-fit-record.ts';

	import { displayDirection, displayDirectionInSentence } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { displayKey } from './displayKey.ts';
	import { coverageGaps, moveDirs } from '../lib/dress/dress.ts';
	import { handSide, hidesOf, twoHanded } from '../lib/compose/compose.ts';
	import { repairGridPlan, SLOTS } from '../lib/items/items.ts';
	import { extraPartsMoves } from '../lib/items/extra-parts.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import {
		gapMoves,
		keepWithoutRefusal,
		itemPaletteRepairPlan,
		restorableViews,
		type ItemPaletteRepairPlan
	} from '../lib/items/run.ts';
	import {
		itemMoveOffer,
		itemMoveReviewMatches,
		moveMinimumTier,
		unposedItemMoves,
		type MoveSpec
	} from './create.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import {
		followDefault,
		followInfo,
		followMode,
		followOverride,
		followView,
		itemFollowJoint,
		type FollowMode
	} from '../lib/compose/follow.ts';
	import { extendable } from './movePricing.ts';
	import { redrawItem } from './redrawItem.ts';
	import { itemFixSpec } from './itemFix.ts';
	import { seeded, itemClipDrawn } from './itemGeneration.ts';
	import { clipFitOffers, fitPriceLabel } from './itemFitLabels.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import { app, showUsdFunding } from '../lib/app.svelte.ts';
	import { tierDecision } from '../lib/pixellab/plans.ts';
	import TierNotice from './TierNotice.svelte';
	import PoseIssues from './PoseIssues.svelte';
	import GenerationDetails from './GenerationDetails.svelte';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { movePlan } from './apiPlans.ts';
	import ApiPeek from './ApiPeek.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Sprite from './Sprite.svelte';
	import SpritePreview, { type SpriteView } from './SpritePreview.svelte';
	import {
		launchUnifiedEditor,
		unifiedFrameLaunchIntent,
		unifiedCompositeFrameIntent
	} from './unifiedEditorLaunch.svelte.ts';
	import PreviewActions from './PreviewActions.svelte';
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
	import ToolRow from './ToolRow.svelte';
	import BodyFittingReview from './BodyFittingReview.svelte';
	import GroupIcon from './GroupIcon.svelte';
	import {
		HEALTH_LABEL,
		cropAll,
		healthOf,
		itemAcceptWaits,
		itemFrameGaps,
		itemPreviewFrames,
		plainReasonMessage,
		qaReasonMessages,
		refitNotes,
		unfitText,
		uniqueBy
	} from './model.ts';
	import { defaultFrontOrder, layerRuleChoices, slotLabelMessage } from './slots.ts';
	import {
		ui,
		doc,
		store,
		view,
		wear,
		toast,
		toggleHide,
		toggleUntuck,
		toggleTwoHanded,
		setFollow,
		otherHandOf,
		itemHiders,
		showHiddenItem,
		showFrame,
		moveLayer,
		itemLayerNeighbors,
		itemLayerPosition,
		placedOutfit,
		pausePreview,
		placedOutfitFrames,
		resetLayer,
		removeItem,
		isDemo,
		openNewItem,
		openItemGeneration,
		openCopyForSelf,
		copyDemo,
		moveItemToSlot,
		withKey,
		generationPurchase,
		activeStoredProject,
		openProject,
		startMove,
		queueMoves,
		characterItemJobs,
		pendingMoves,
		moving,
		settingUp,
		matchItemPalette,
		acceptItemIssues,
		shared,
		copyFromSource,
		restoreFromDesign,
		removeExtraParts,
		openPendingWork,
		openFrames,
		framesBlocked,
		bodyFittingReviewEnabled
	} from './state.svelte.ts';
	import {
		ArrowUp,
		ArrowDown,
		Check,
		ChevronLeft,
		ChevronRight,
		CopyPlus,
		Ellipsis,
		EyeOff,
		Frame,
		Grid2x2,
		Maximize,
		Palette,
		Brush,
		RefreshCw,
		RotateCcw,
		Scissors,
		TriangleAlert,
		WandSparkles,
		Wrench
	} from './icons.ts';

	type Tone = 'warn' | 'ok' | 'neutral';

	let { id }: { id: string } = $props();
	const m = $derived(store.project?.manifest);
	const slotName = (key: string) => displayMessage(slotLabelMessage(m, key));
	const number = (value: number) =>
		formatNumber(value, { useGrouping: false, maximumFractionDigits: 20 });
	const formatList = (parts: (string | number)[]) => {
		const values = parts.map((part) => (typeof part === 'number' ? number(part) : part));
		return getLocale() === 'en' && values.length > 1
			? values.slice(0, -1).join(', ') + ' and ' + values.at(-1)
			: intl('ListFormat', undefined, getLocale()).format(values);
	};
	const directionName = (id: string) => {
		const direction = m?.rig.directions.find((entry) => entry.id === id);
		return direction ? displayDirectionInSentence(direction.id) : id;
	};
	const moveRefs = $derived(m?.rig.animations ?? []);
	const it = $derived(m?.items.find((i) => i.id === id));
	const on = $derived(!!it && doc.items[it.slot] === it.id && !doc.drafts[it.slot]);
	const health = $derived(m && it ? healthOf(m, it) : 'demo');

	// Details looks at its own move and facing, starting from the stage's: reviewing another view here leaves the outfit
	// the player was comparing on the stage as it was.
	const resumed = untrack(() => (resume?.id === id ? resume : null));
	resume = null;
	let scopeAnim = $state(resumed?.anim ?? untrack(() => ui.anim));
	let scopeDir = $state<DirectionName>(resumed?.dir ?? untrack(() => ui.dir));
	const anim = $derived(
		m?.rig.animations.find((a) => a.id === scopeAnim) ??
			m?.rig.animations.find((a) => a.id === ui.anim) ??
			m?.rig.animations[0]
	);
	const animId = $derived(anim?.id ?? ui.anim);
	const facing = $derived<DirectionName>(
		m?.rig.directions.some((direction) => direction.id === scopeDir)
			? scopeDir
			: (m?.rig.directions[0]?.id ?? ui.dir)
	);
	const sourceDir = $derived(m?.rig.directions.find((d) => d.id === facing)?.mirrorOf ?? facing);
	// Outfit turns its own preview: turning it never moves the view a paid fix in Quality would change.
	let outfitDir = $state<DirectionName>(resumed?.outfitDir ?? untrack(() => ui.dir));
	const outfitFacing = $derived<DirectionName>(
		m?.rig.directions.some((direction) => direction.id === outfitDir)
			? outfitDir
			: (m?.rig.directions[0]?.id ?? ui.dir)
	);
	function turnOutfit(step: 1 | -1) {
		const all = m?.rig.directions ?? [];
		const at = all.findIndex((direction) => direction.id === outfitFacing);
		if (all.length) outfitDir = all[(at + step + all.length) % all.length].id;
	}
	const moveName = $derived(displayMove(animId, moveRefs));
	const made = $derived(m ? moveDirs(m, animId) : []);

	// ---------- preview ----------
	// One shared crop across every frame and direction, rather than resizing the strip on each playback tick.
	const previews = $derived(view.project && it ? itemPreviewFrames(view.project, it, animId) : []);
	const frameIndex = $derived(previews.length ? ui.frame % previews.length : 0);
	const strip = $derived(previews[frameIndex] ?? []);
	/** Whether the item has its own (or mirrored) artwork in a direction and playback frame of the shown move. */
	const drawnAt = (
		direction: { id: DirectionName; mirrorOf?: DirectionName },
		frame: number,
		clip = animId
	) => {
		const cell = m?.rig.animations.find((a) => a.id === clip)?.frames[frame]?.cell;
		return (
			cell != null &&
			!!it?.layers.some((layer) => {
				const cells = layer.cells?.[clip];
				return !!(cells?.[direction.id] ?? cells?.[direction.mirrorOf ?? direction.id])?.[cell];
			})
		);
	};
	const directions = $derived(m?.rig.directions.filter((d) => made.includes(d.id)) ?? []);
	const k = $derived(
		strip.length
			? Math.max(1, Math.floor(Math.min(60 / strip[0].w, 64 / strip[0].h, 6) * ui.dpr))
			: 1
	);
	// Short landscape keeps the strip low so the sections start above the fold.
	const tile = $derived(ui.size === 'landscape' ? 40 : 64);
	/** The full-size viewer: the item's own frames or the outfit with it on, in a move of its own (it starts on the window's
	 *  and its picker changes only the viewer). */
	let viewer = $state<{
		kind: 'item' | 'outfit';
		anim: string;
		view: string;
		frame: number;
	} | null>(null);
	let resumeViewerPlayback: (() => void) | undefined;
	$effect(() => () => resumeViewerPlayback?.());
	function showViewer(shown: NonNullable<typeof viewer>) {
		resumeViewerPlayback = pausePreview();
		viewer = shown;
	}
	function closeViewer() {
		viewer = null;
		resumeViewerPlayback?.();
		resumeViewerPlayback = undefined;
	}
	function openViewer(directionId: string) {
		const shown = { kind: 'item' as const, anim: animId, view: directionId, frame: frameIndex };
		return () => showViewer(shown);
	}
	let outfitActions = $state<PreviewActions>();
	function outfitEditIntent(clip: string, facing: string, occurrence: number, isolated = false) {
		const placed = view.project && !framesBlocked() ? placedOutfit(view.project, id) : null;
		if (!placed) return;
		return unifiedCompositeFrameIntent(
			store.project,
			{
				...placed,
				isolatedItem: isolated ? placed.it : undefined,
				revealSlot: isolated || doc.items[placed.it.slot] !== id ? placed.it.slot : undefined
			},
			{ projectId: doc.id, clip, facing, occurrence, tool: 'pencil' },
			store.exportRecord,
			id
		);
	}
	const viewerViews = $derived.by((): SpriteView[] => {
		if (!viewer || !m || !it || !view.project) return [];
		const clip = viewer.anim;
		if (viewer.kind === 'outfit') {
			void doc.rev;
			const rows = placedOutfitFrames(it.id, clip);
			return m.rig.directions.map((direction, index) => ({
				id: direction.id,
				label: displayDirection(direction.id),
				frames: rows.map((row) => row[index] ?? null)
			}));
		}
		const rows = itemPreviewFrames(view.project, it, clip);
		const drawn = moveDirs(m, clip);
		return m.rig.directions
			.filter((direction) => drawn.includes(direction.id))
			.map((direction) => ({
				id: direction.id,
				label: displayDirection(direction.id),
				frames: rows.map((row, index) =>
					drawnAt(direction, index, clip)
						? (row[m.rig.directions.indexOf(direction)] ?? null)
						: null
				)
			}));
	});

	// ---------- visibility ----------
	const hiders = $derived(it ? itemHiders(it.slot) : []);
	const hiddenNow = $derived(on && hiders.length > 0);

	// ---------- coverage and missing moves ----------
	const gaps = $derived(m && it ? coverageGaps(m, it) : []);
	const frameGaps = $derived(store.project && it ? itemFrameGaps(store.project, it) : []);
	const moveGaps = $derived(
		frameGaps.filter(({ clip }) => clip === animId).map(({ direction }) => direction)
	);
	const record = $derived(activeStoredProject());
	const fitting = $derived(bodyFittingReviewEnabled() ? record?.bodyFitting : undefined);
	const carriedFit = $derived(m && fitting && it && boundCarriedFit(m, fitting, it));
	const fittingScopes = $derived(
		m && fitting && it && carriedFit ? unresolvedFittingScopes(m, fitting, it) : []
	);
	const displayedHealth = $derived(
		m && it && carriedFit ? healthOf(m, { ...it, baseHash: m.rig.baseHash }) : health
	);
	let reviewingFitting = $state(false);
	async function closeFittingReview() {
		reviewingFitting = false;
		await tick();
		if (!fittingScopes.length)
			sections.quality?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
	}
	const redo = $derived(setupRedoMoves(record));
	const offerAccess = (offer: { specs: MoveSpec[] } | null) =>
		itemOfferAccess(m, offer?.specs ?? [], record);
	const tierBlocked = (required: number) =>
		tierDecision(app.balance, { required }).kind === 'required';
	// Work already running for this item stays visible in the list instead of leaving a lower count with no explanation.
	const pendingMoveIds = $derived(
		m && it ? [...new Set(pendingMoves(doc.id, it.id).map((spec) => spec.id))] : []
	);
	// Of those, the ones being drawn now; the rest wait their turn.
	const drawingMoveIds = $derived(
		characterItemJobs(doc.id, $queue.jobs)
			.filter((job) => job.item === it?.id && job.status === 'drawing')
			.map((job) => job.clip)
	);
	const savedDrawing = $derived(currentItemDrawing());
	let picked = $state<ItemDrawing | undefined>(resumed?.choice);
	const choice = $derived(picked ?? savedDrawing);
	let overrides = $state<Partial<Record<string, ItemDrawing>>>(resumed?.overrides ?? {});
	const fitsByMove = $derived.by(() => {
		if (!m || !it || isDemo()) return [];
		const { id: itemId } = it;
		return m.rig.animations.flatMap(({ id }) => {
			if (pendingMoveIds.includes(id)) return [];
			const fits = clipFitOffers(m!, itemId, id, { redo, images: store.project?.images, record });
			return Object.values(fits).some((offer) => offer?.specs.length || offer?.error)
				? [{ id, fits }]
				: [];
		});
	});
	// Moves whose views were all kept without poses get no offer; they are named so the player knows to make them again.
	const unposedMoves = $derived(
		m && it && !isDemo() ? unposedItemMoves(m, it.id, currentItemDrawing(), redo) : []
	);
	const moveOffers = $derived(
		new Map(fitsByMove.map(({ id, fits }) => [id, fits[overrides[id] ?? choice]]))
	);
	const fitRows = $derived(new Map(fitsByMove.map(({ id, fits }) => [id, fits])));
	const refitMoves = $derived.by(() => {
		const target = m && it && !isDemo() && extendable(m, it.id);
		if (!target || !m) return new Set<string>();
		return new Set(
			m.rig.animations
				.filter(
					(clip) =>
						clip.id !== target.standing &&
						!pendingMoveIds.includes(clip.id) &&
						moveDirs(m!, clip.id).some(
							(dir) => target.dressed?.[dir] && clip.sources?.[dir]?.motion !== 'imported-rest'
						)
				)
				.map((clip) => clip.id)
		);
	});
	const eligible = $derived(
		fitsByMove.filter(({ id }) => moveOffers.get(id)?.gens != null).map(({ id }) => id)
	);
	// The staged move starts picked when it is missing, else the first one: a selection never spends, and the button names
	// the total before anything is bought.
	let chosen = $state<string[] | null>(resumed?.chosen ?? null);
	const selected = $derived(
		(chosen ?? (eligible.includes(ui.anim) ? [ui.anim] : eligible.slice(0, 1))).filter((id) =>
			eligible.includes(id)
		)
	);
	const selectedSpecs = $derived(selected.flatMap((id) => moveOffers.get(id)?.specs ?? []));
	const missingOffer = $derived(
		m && selectedSpecs.length ? itemMoveOffer(m, selectedSpecs, redo, record) : null
	);
	const missingAccess = $derived(offerAccess(missingOffer));
	const missingTier = $derived(missingAccess.minimumTier);
	function toggleMove(id: string, checked: boolean) {
		chosen = checked ? [...selected, id] : selected.filter((move) => move !== id);
	}
	function generateMoves() {
		if (
			!it ||
			!missingOffer?.specs.length ||
			missingOffer.gens == null ||
			missingAccess.error ||
			tierBlocked(missingTier)
		)
			return;
		const projectId = doc.id,
			approved = stableStringify(missingOffer.specs),
			tier = missingTier,
			saved = {
				...viewResume(),
				chosen: [...selected],
				choice,
				overrides: $state.snapshot(overrides)
			};
		const current = () => doc.id === projectId && ui.selected === saved.id;
		const proceed = async () => {
			if (!current()) return;
			const {
				rec,
				project: { manifest, images }
			} = await loadProject(projectId);
			if (!current()) return;
			const pending = new Set(pendingMoves(projectId, saved.id).map((spec) => spec.id));
			const redo = setupRedoMoves(rec);
			const freshSpecs = saved.chosen.flatMap((id) => {
				if (pending.has(id)) return [];
				const fits = clipFitOffers(manifest, saved.id, id, { redo, images, record: rec });
				return fits[saved.overrides?.[id] ?? saved.choice ?? currentItemDrawing()]?.specs ?? [];
			});
			const fresh = itemMoveOffer(manifest, freshSpecs, redo, rec);
			const access = itemOfferAccess(manifest, fresh.specs, rec);
			if (
				stableStringify(fresh.specs) !== approved ||
				access.minimumTier !== tier ||
				access.error
			) {
				await openProject(projectId, { quiet: true });
				if (current()) reviewAgain(saved);
				return;
			}
			ui.sheet = 'move';
			await queueMoves(projectId, seeded(fresh.specs));
		};
		withKey(
			() => void proceed().catch((error) => toast(errorMessage(error), { tone: 'warning', error })),
			tier,
			generationPurchase(
				`${it.name} · ${formatList(selected.map((id) => displayMove(id, moveRefs)))}`,
				Math.ceil(missingOffer.gens)
			)
		);
	}
	// ---------- moves without frames: follow the slot's joint (joint-follow.md) ----------
	// Read through `m`: a slot's settings are edited in place, so the slot object alone would not change.
	const slotOf = () => (m && it ? m.slots.find((s) => s.id === it.slot) : undefined);
	const joint = $derived(m && it ? itemFollowJoint(m, it) : undefined);
	const followByDefault = $derived(m ? followDefault(slotOf()) : 'off');
	const following = $derived(m && it ? followMode(m, it) : 'off');
	/** Read through `m`: a commit edits the item in place, so `it` alone would not change. */
	const followChosen = $derived(m && it ? it.follow !== undefined : false);
	const followable = $derived(!!joint);
	/** The part whose angle a turned item takes: the forearm or lower leg for hands and feet, else the head or body. */
	const bone = $derived(
		joint?.startsWith('hand')
			? 'forearm'
			: joint?.startsWith('foot')
				? 'lowerLeg'
				: joint === 'head'
					? 'head'
					: 'body'
	);
	const chooseFollow = (mode: FollowMode) =>
		it && setFollow(it.id, followOverride(mode, followByDefault));
	const followed = $derived(
		store.project && it && followable ? followInfo(followView(store.project)).get(it.id) : undefined
	);
	/** The item's gaps as Play mode shows it: views it follows its joint in are not missing. */
	const shownGaps = $derived.by(() => {
		if (!followed || !store.project || !it) return frameGaps;
		const view = followView(store.project);
		const shown = view.manifest.items.find((item) => item.id === it!.id);
		return shown ? itemFrameGaps(view, shown) : frameGaps;
	});
	/** Moves whose every missing view follows the joint. One with a view it cannot follow names its hidden views instead. */
	const followedClips = $derived(
		new Set(
			followed?.cells
				.map((key) => key.split('/')[0])
				.filter((clip) => !shownGaps.some((gap) => gap.clip === clip))
		)
	);
	const hiddenViews = (clip: string, directions: string[]) =>
		followed
			? directions.filter((direction) =>
					shownGaps.some((gap) => gap.clip === clip && gap.direction === direction)
				)
			: directions;
	const partlyFollowed = (clip: string) =>
		!!followed?.cells.some((key) => key.startsWith(`${clip}/`));

	// Every move and State the body has, with the directions this item lacks there (same rules as clipMissingItems).
	const clips = $derived(
		m && it
			? playbackClips(m.rig.animations).flatMap(({ key, kind }) => {
					const drawn = itemClipDrawn(m, it!.id, key);
					if (drawn == null) return [];
					const missing = frameGaps
						.filter(({ clip }) => clip === key)
						.map(({ direction }) => direction);
					return [
						{
							id: key,
							kind,
							name: displayMove(key, moveRefs),
							drawn,
							missing,
							none:
								!drawn &&
								!it!.layers.some((layer) =>
									Object.values(layer.cells?.[key] ?? {}).some((row) => row?.some(Boolean))
								)
						}
					];
				})
			: []
	);
	/** Moves the item has no frames in: the viewer's picker says so instead of opening an empty view. */
	const noFrames = $derived(
		new Map(clips.filter((clip) => clip.none).map((clip) => [clip.id, t('itemPane.clipNoFrames')]))
	);
	const incomplete = $derived(clips.filter((clip) => !clip.drawn).length);
	const completeArtwork = (clip: (typeof clips)[number]) =>
		followedClips.has(clip.id) || (clip.drawn && !clip.missing.length);
	const incompleteArtwork = $derived(clips.filter((clip) => !completeArtwork(clip)).length);
	const freeFrames = $derived(it ? (shared.free[it.id] ?? 0) : 0);
	const copyOffer = $derived(!!freeFrames && !!it?.copiedFrom && !isDemo());
	// Standing views this item lacks that its own saved designs can fill for free, whatever move is shown.
	const restorable = $derived(
		m && it && !isDemo() ? restorableViews(m, it).map((key) => key.split('/')[1]) : []
	);
	// Saved frames with parts past the standing design (or lone white hem px), which items made before that cleanup keep.
	const extraFrames = $derived(
		store.project && it && !isDemo()
			? extraPartsMoves(store.project, it.id).reduce((n, move) => n + move.frames, 0)
			: 0
	);
	let removingExtra = $state(false);
	// A copy without its own standing design cannot be extended to more moves: only an item made for this character can.
	const remakeOnly = $derived(!!m && !!it?.copiedFrom && !extendable(m, it.id));
	// An own item without a saved design to pose has no way onto its missing moves: a new version for this character does.
	const newVersion = $derived(
		!!m &&
			!!it &&
			!isDemo() &&
			!!incomplete &&
			!!it.prompt &&
			!it.copiedFrom &&
			!extendable(m, it.id)
	);

	// ---------- quality and one-view fixes ----------
	const localFrameTarget = $derived.by(() => {
		const project = store.project;
		if (!project || isDemo() || framesBlocked()) return;
		// Playback can repeat or reorder the source cells.
		const cell = anim?.frames[frameIndex]?.cell;
		if (cell === undefined) return;
		const target = { itemId: id, clip: animId, facing, cell };
		return target;
	});
	const unifiedItemIntent = $derived.by((): UnifiedEditorIntent | undefined => {
		if (!localFrameTarget) return;
		return unifiedFrameLaunchIntent(
			store.project,
			{
				...localFrameTarget,
				projectId: doc.id,
				occurrence: frameIndex,
				tool: 'pencil'
			},
			store.exportRecord
		);
	});
	function openUnifiedItem(tool: 'pencil' | 'move') {
		if (!unifiedItemIntent) return;
		const { projectId } = unifiedItemIntent;
		const { playing, frame } = ui;
		if (
			launchUnifiedEditor({ ...unifiedItemIntent, tool }, undefined, () => {
				if (doc.id !== projectId) return;
				ui.frame = frame;
				ui.playing = playing;
			})
		)
			ui.playing = false;
	}
	function itemEditIntent(clip: string, facing: string, occurrence: number) {
		return outfitEditIntent(clip, facing, occurrence, true);
	}
	const repairSpec = $derived(itemFixSpec(m, id, animId, sourceDir));
	const repairOffer = $derived(
		m && repairSpec ? itemMoveOffer(m, [repairSpec], redo, record) : null
	);
	const redrawOffer = $derived(
		m && repairSpec
			? itemMoveOffer(m, [itemFixSpec(m, id, animId, sourceDir, 'redraw')!], redo, record)
			: null
	);
	// Fixing a facing that others mirror updates those too.
	/** Every facing a fix of the chosen view changes: the drawn view and the facings mirrored from it. */
	const mirrorFacings = $derived([
		sourceDir,
		...(m?.rig.directions.filter((d) => d.mirrorOf === sourceDir).map((d) => d.id) ?? [])
	]);
	const fixChoices = $derived(
		[
			{
				id: 'repair',
				icon: Wrench,
				label: t('itemPane.repairView', { direction: directionName(facing) }),
				feature: t('itemPane.repairFeature'),
				offer: repairOffer,
				help: t('itemPane.repairHelp')
			},
			{
				id: 'redraw',
				icon: WandSparkles,
				label: t('itemPane.redrawView', { direction: directionName(facing) }),
				feature: t('itemPane.redrawFeature'),
				offer: redrawOffer,
				help: t('itemPane.redrawHelp')
			}
		].map((choice) => {
			const spec = choice.offer?.specs[0],
				requests =
					m && spec
						? movePlan(record ?? { manifest: m }, spec).filter((call) => call.method === 'POST')
								.length
						: 0,
				repairGens = repairOffer?.gens,
				redrawGens = redrawOffer?.gens;
			// Several requests, and how the redraw compares with the repair, are said before anything is bought.
			const notes = [
				choice.help,
				requests > 1
					? t(choice.id === 'repair' ? 'itemPane.repairRequests' : 'itemPane.redrawRequests', {
							count: requests,
							n: number(requests)
						})
					: '',
				choice.id === 'redraw' &&
				repairGens != null &&
				redrawGens != null &&
				redrawGens !== repairGens
					? t(redrawGens < repairGens ? 'itemPane.redrawSaves' : 'itemPane.redrawCostsMore', {
							count: Math.abs(Math.ceil(repairGens) - Math.ceil(redrawGens)),
							n: number(Math.abs(Math.ceil(repairGens) - Math.ceil(redrawGens)))
						})
					: ''
			];
			const access = offerAccess(choice.offer);
			return {
				...choice,
				help: notes.filter(Boolean).join(' '),
				tier: access.minimumTier,
				error: access.error
			};
		})
	);
	const repairInProgress = () =>
		(!!moving.spec && !moving.done) || (!!settingUp.spec && !settingUp.done);
	const repairBusy = $derived(repairInProgress());
	// Free local accepts wait only for work on this character that changes this item or its rig (itemAcceptWaits).
	const acceptWait = $derived(it ? itemAcceptWaits(it.id, doc.id, moving, settingUp) : undefined);
	const acceptWaits = $derived(!!acceptWait);
	function repairFrames(offer: typeof repairOffer, tier: number) {
		if (!m || !it || !offer?.specs[0] || offer.gens == null || repairBusy || tierBlocked(tier))
			return;
		const projectId = doc.id,
			approved = $state.snapshot(offer.specs[0]),
			redraw = approved.redrawItem,
			saved = viewResume(),
			direction = sourceDir;
		const proceed = async () => {
			const returnSheet = ui.sheet;
			const current = () =>
				doc.id === projectId &&
				ui.selected === saved.id &&
				ui.sheet === returnSheet &&
				!repairInProgress();
			if (!current()) return;
			// Connect replaces this component. Rebuild from saved inputs and the current account, rather than this
			// window's last rendered offer.
			const { rec, project } = await loadProject(projectId);
			if (!current()) return;
			const { manifest } = project;
			const item = manifest?.items.find((entry) => entry.id === saved.id);
			const next = itemFixSpec(
				manifest,
				saved.id,
				approved.id,
				direction,
				redraw ? 'redraw' : 'repair'
			);
			const latestRedo = setupRedoMoves(rec);
			const fresh = manifest && next ? itemMoveOffer(manifest, [next], latestRedo, rec) : null;
			const cell = item?.layers[0]?.cell ?? manifest?.rig.cell;
			if (
				!manifest ||
				!cell ||
				!next ||
				!fresh?.specs.length ||
				fresh.gens !== offer.gens ||
				moveMinimumTier(manifest, next, rec) !== tier ||
				!itemMoveReviewMatches(manifest, approved, latestRedo, rec) ||
				(approved.preferTierOneRepair !== next.preferTierOneRepair &&
					stableStringify(
						repairGridPlan(cell, approved.frames, approved.preferTierOneRepair, redraw)
					) !==
						stableStringify(repairGridPlan(cell, next.frames, next.preferTierOneRepair, redraw)))
			) {
				await openProject(projectId, { quiet: true });
				if (current()) reviewAgain(saved);
				return;
			}
			void startMove(projectId, seeded([approved])[0]);
			ui.sheet = 'move';
		};
		withKey(
			() => void proceed().catch((error) => toast(errorMessage(error), { tone: 'warning', error })),
			tier,
			generationPurchase(
				`${it.name} · ${moveName} · ${formatList(mirrorFacings.map(directionName))}`,
				Math.ceil(offer.gens)
			)
		);
	}
	let colorPlan = $state<ItemPaletteRepairPlan | null>(null);
	let colorBusy = $state(false);
	let colorError = $state<Message | string>('');
	let colorDone = $state<{ pixels: number; frames: number }>();
	const colorScope = $derived(`${doc.id}|${it?.id ?? ''}|${animId}|${sourceDir}`);
	$effect(() => {
		void colorScope;
		colorError = '';
		colorDone = undefined;
	});
	$effect(() => {
		const projectId = doc.id,
			itemId = it?.id,
			clip = anim?.id,
			dir = sourceDir;
		void doc.rev;
		let current = true;
		colorPlan = null;
		if (!isDemo() && itemId && clip)
			void itemPaletteRepairPlan(projectId, itemId, clip, dir)
				.then((plan) => {
					if (current) colorPlan = plan;
				})
				.catch(() => {});
		return () => {
			current = false;
		};
	});
	async function matchColors() {
		if (!colorPlan || !it || !anim || colorBusy) return;
		const projectId = doc.id,
			itemId = it.id,
			clip = anim.id,
			dir = sourceDir,
			reviewed = $state.snapshot(colorPlan);
		const sameView = () =>
			doc.id === projectId && it?.id === itemId && anim?.id === clip && sourceDir === dir;
		colorBusy = true;
		colorError = '';
		colorDone = undefined;
		try {
			await matchItemPalette(projectId, itemId, clip, dir, reviewed);
			if (sameView())
				colorDone = { pixels: reviewed.changedPixels, frames: reviewed.changedFrames.length };
		} catch (e) {
			if (sameView()) colorError = errorMessage(e);
		} finally {
			colorBusy = false;
		}
	}
	// The pending-work notice explains a disabled action, so it shows only while one it covers is actually waiting.
	// Names the work the notice is about: the accept's own reason, else the running move or setup a repair waits for.
	const blockingWork = $derived(
		acceptWait ??
			(settingUp.spec && !settingUp.done
				? { setup: true as const }
				: moving.spec && !moving.done
					? { move: moving.spec.id, stopped: false }
					: undefined)
	);
	const pendingBlocks = $derived(
		(repairBusy && (!!repairSpec || !!colorPlan)) ||
			(acceptWaits && (it?.qa?.status === 'warn' || it?.qa?.status === 'fail'))
	);
	const designReasons = $derived(
		uniqueBy(
			(it?.designWarnings ?? []).flatMap((reason) => reason.split('; ')).map(plainReasonMessage),
			displayMessage
		).map(displayMessage)
	);
	const notes = $derived(
		m && it ? refitNotes(m, it, t, { direction: directionName, list: formatList }) : []
	);
	// A re-fit's checks were measured on the source body; its fit notes replace them. An unfitted copy keeps its source's
	// pixels, so the source's findings (a grip in the wrong hand) still describe them.
	const reasons = $derived(
		it?.qa && !it.refit
			? qaReasonMessages(
					it.qa,
					SLOTS.find((s) => s.id === it.slot)?.class === 'held',
					it.route === 'skeleton-pose' && it,
					m?.rig
				).map(displayMessage)
			: []
	);
	const findings = $derived(
		(displayedHealth === 'look' ||
			displayedHealth === 'unfitted' ||
			displayedHealth === 'accepted') &&
			reasons.length
	);
	// A re-fit's issues are its fit, which only a new item for this body fixes: nothing to accept.
	const canAccept = $derived(
		!isDemo() &&
			!!it &&
			!it.refit &&
			!it.unfitted &&
			health === 'look' &&
			(it.qa?.status === 'warn' || it.qa?.status === 'fail')
	);
	let acceptingIssues = $state(false);
	let acceptanceError = $state<Message | string>('');
	// The moves an item with checks to accept is missing frames in: it can be kept without them, never with partial frames.
	const keepWithout = $derived(m && it ? gapMoves(m, it) : []);
	// Never without the move the item is designed or anchored from: those gaps take the paid redraw.
	const keepRefusal = $derived(m && it ? keepWithoutRefusal(m, it, keepWithout) : undefined);
	async function acceptIssues(withoutGaps = false) {
		if (!it || acceptingIssues) return;
		const projectId = doc.id,
			itemId = it.id,
			reviewed = $state.snapshot(it),
			without = withoutGaps ? [...keepWithout] : undefined;
		acceptingIssues = true;
		acceptanceError = '';
		try {
			await acceptItemIssues(projectId, itemId, reviewed, without);
		} catch (error) {
			if (doc.id === projectId && it?.id === itemId) acceptanceError = errorMessage(error);
		} finally {
			acceptingIssues = false;
		}
	}
	const hasFixTools = $derived(!isDemo() && (!!repairSpec || !!colorPlan));
	// Any one-view tool (colors, repair, redraw) also changes the facings mirrored from the chosen view.
	const mirrored = $derived(
		hasFixTools && !!m?.rig.directions.some((d) => d.mirrorOf === sourceDir)
	);
	const hasQuality = $derived(
		!!designReasons.length || !!findings || !!notes.length || canAccept || health === 'accepted'
	);

	// ---------- outfit: layer order and hiding ----------
	const ladder = $derived(m && it ? defaultFrontOrder(m, it) : []);
	const customOrder = $derived.by(() => {
		void doc.rev;
		return (
			JSON.stringify(
				m?.slots
					.find((slot) => slot.id === it?.slot)
					?.zOverrides?.filter((rule) => rule.layer === 'fg') ?? []
			) !== JSON.stringify(ladder)
		);
	});
	let onlyDir = $state(false);
	const neighbors = $derived(it ? itemLayerNeighbors(it.id, animId, outfitFacing, onlyDir) : null);
	const layerPosition = $derived(
		it ? itemLayerPosition(it.id, animId, outfitFacing, onlyDir) : null
	);
	// The outfit preview shows the frame where the last step made a difference, else the first one.
	let witness = $state(0);
	$effect(() => {
		void animId;
		void outfitFacing;
		witness = 0;
	});
	const layerName = (entry?: { name: string; slot: string; back: boolean; itemId: string }) => {
		if (!entry || !m) return '';
		const twin = equippedNames.filter((name) => name === entry.name).length > 1;
		const name = twin
			? t('itemPane.layerWithSlot', { name: entry.name, slot: slotName(entry.slot) })
			: entry.name;
		return entry.back ? t('itemPane.layerBack', { name }) : name;
	};
	const equippedNames = $derived(
		m ? Object.values(doc.items).flatMap((id) => m.items.find((x) => x.id === id)?.name ?? []) : []
	);
	let forwardButton = $state<HTMLButtonElement>();
	let backwardButton = $state<HTMLButtonElement>();
	let wearButton = $state<HTMLButtonElement>();
	async function stepLayer(step: 1 | -1) {
		if (!it) return;
		const shown = moveLayer(it.id, step, onlyDir, animId, outfitFacing, ladder);
		if (shown != null) witness = shown;
		await tick();
		// Keep the keyboard on a usable layer control when a step reaches an end.
		const moved = step > 0 ? forwardButton : backwardButton;
		if (moved?.disabled) {
			const other = step > 0 ? backwardButton : forwardButton;
			(other && !other.disabled ? other : wearButton)?.focus({ preventScroll: true });
		}
	}
	async function resetOrder() {
		if (!it) return;
		resetLayer(it.id, ladder);
		witness = 0;
		await tick();
		(forwardButton && !forwardButton.disabled
			? forwardButton
			: backwardButton && !backwardButton.disabled
				? backwardButton
				: wearButton
		)?.focus({ preventScroll: true });
	}
	const otherHand = $derived(m && it ? otherHandOf(m, it.slot) : undefined);
	// The project manifest is raw state: an edit to an item's or slot's fields is announced by `bump()` through doc.rev.
	const hides = $derived.by(() => {
		void doc.rev;
		return m && it ? hidesOf(m, it) : [];
	});
	const ruleChoices = $derived.by(() => {
		void doc.rev;
		return m && it ? layerRuleChoices(m, it) : { hide: [], untuck: [] };
	});
	// The opposite hand, custom categories assigned to it included, is the Two-handed switch's, not a hiding choice.
	const hideChoices = $derived(ruleChoices.hide);
	const hideCount = $derived(
		hideChoices.filter((slot) => hides.includes(slot)).length +
			(m && it && twoHanded(m, it) ? 1 : 0)
	);
	const tucks = $derived(ruleChoices.untuck);
	// The slots this item still trims; one shown whole under it is not "partly covered".
	const trimmed = $derived.by(() => {
		void doc.rev;
		return tucks.filter((slot) => !it?.untucks?.includes(slot));
	});

	// ---------- header ----------
	const generating = $derived(pendingMoveIds.length > 0);
	// One status, most urgent first: fit, review, running work, missing artwork, then the settled states.
	const status = $derived.by((): { label: string; tone: Tone } | null => {
		if (fittingScopes.length) return { label: t('imageEditor.fitting.pending'), tone: 'warn' };
		if (displayedHealth === 'unfitted')
			return { label: displayMessage(HEALTH_LABEL.unfitted), tone: 'warn' };
		if (displayedHealth === 'look')
			return { label: displayMessage(HEALTH_LABEL.look), tone: 'warn' };
		if (generating) return { label: t('itemPane.statusGenerating'), tone: 'neutral' };
		if (displayedHealth === 'stale')
			return { label: displayMessage(HEALTH_LABEL.stale), tone: 'warn' };
		if (incompleteArtwork) return { label: t('itemPane.statusIncomplete'), tone: 'warn' };
		if (displayedHealth === 'demo') return null;
		return {
			label: displayMessage(HEALTH_LABEL[displayedHealth]),
			tone: displayedHealth === 'clean' ? 'ok' : 'neutral'
		};
	});

	// ---------- sections ----------
	let open = $state<Record<Section, boolean>>(
		resumed?.open ??
			untrack(() => {
				// Open the section that explains the most pressing issue. An unfitted item already has an action in its notice.
				const first: Section | '' = newVersion
					? 'moves'
					: fittingScopes.length
						? 'quality'
						: displayedHealth === 'unfitted'
							? ''
							: (!strip.length && fitsByMove.length > 0) || restorable.length > 0 || copyOffer
								? 'moves'
								: displayedHealth === 'look'
									? 'quality'
									: incompleteArtwork > 0
										? 'moves'
										: '';
				return {
					moves: first === 'moves',
					quality: first === 'quality',
					outfit: false,
					about: false
				};
			})
	);
	const outfitFrames = $derived.by(() => {
		void doc.rev;
		return it && open.outfit ? placedOutfitFrames(it.id, animId) : [];
	});
	const outfitOccurrence = $derived(outfitFrames.length ? witness % outfitFrames.length : 0);
	const outfitIntent = $derived(
		open.outfit ? outfitEditIntent(animId, outfitFacing, outfitOccurrence) : undefined
	);
	const outfitCell = $derived(
		outfitFrames.length && m
			? (outfitFrames[outfitOccurrence]?.[
					m.rig.directions.findIndex((direction) => direction.id === outfitFacing)
				] ?? null)
			: null
	);
	const outfitK = $derived(
		outfitCell ? Math.max(1, Math.ceil((112 / Math.max(outfitCell.w, outfitCell.h)) * ui.dpr)) : 1
	);
	const sections = $state<Partial<Record<Section, HTMLDetailsElement>>>({});
	let body = $state<HTMLElement>();
	const scroller = () => body?.closest<HTMLElement>('.sheet-body');
	$effect(() => {
		if (resumed && body) scroller()?.scrollTo({ top: resumed.scroll });
	});
	function viewResume(): NonNullable<typeof resume> {
		return {
			id,
			anim: animId,
			dir: facing,
			outfitDir: outfitFacing,
			open: $state.snapshot(open),
			scroll: scroller()?.scrollTop ?? 0,
			choice: picked,
			overrides: $state.snapshot(overrides)
		};
	}
	/** Hand over to a sheet that comes back here, remembering where the window was. */
	function leaveFor(go: () => void) {
		resume = viewResume();
		go();
	}
	function reviewAgain(saved: NonNullable<typeof resume>) {
		if (ui.sheet !== 'item') {
			resume = saved;
			ui.sheet = 'item';
		}
		toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
	}
	async function reveal(section: Section) {
		open[section] = true;
		await tick();
		const element = sections[section];
		element?.scrollIntoView({ block: 'start', behavior: 'smooth' });
		element?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
	}
	// One callout for a consequence the header and sections do not already say (failed checks open Quality instead), with a
	// link to where it is handled.
	const callout = $derived.by(
		(): {
			text: string;
			tone: 'warn' | 'info';
			action?: { label: string; run: () => void };
		} | null => {
			if (!m || !it) return null;
			if (it.unfitted) {
				// The New item sheet that opens prices the remake before anything is spent; without it, the text says what to do.
				const remake = !isDemo() && !!it.prompt;
				return {
					tone: 'warn',
					text:
						unfitText(m, it.copiedFrom?.name ?? t('studioModel.anotherCharacter'), it.unfitted, t) +
						(isDemo() || remake ? '' : ' ' + t('itemPane.remakeToFit', { name: m.name })),
					action: remake
						? {
								label: openerLabel(t('itemMenu.remake')),
								run: () => openCopyForSelf(it)
							}
						: undefined
				};
			}
			if (moveGaps.length)
				return {
					tone: 'warn',
					text:
						(followedClips.has(animId)
							? t('itemPane.moveFollowed', { move: moveName })
							: t('itemPane.moveGaps', {
									move: moveName,
									directions: formatList(hiddenViews(animId, moveGaps).map(directionName))
								})) +
						(remakeOnly && !isDemo() && !freeFrames
							? ' ' + t('itemPane.remakeFits', { name: m.name })
							: ''),
					// No link when Moves & States is already open below.
					action:
						isDemo() || open.moves
							? undefined
							: { label: t('itemPane.reviewMissingMoves'), run: () => void reveal('moves') }
				};
			if (displayedHealth === 'stale') return { tone: 'warn', text: t('itemPane.staleNote') };
			return null;
		}
	);

	// ---------- menu ----------
	let confirmRemove = $state(false);
	let pickingSlot = $state(false);
</script>

<ObjectWindow
	title={it?.name ?? t('studio.titleItem')}
	className="item-detail"
	kind={it ? slotName(it.slot) : t('studio.titleItem')}
	status={status ? { ...status, busy: generating } : undefined}
	menuLabel={t('itemPane.itemActions')}
	onmenutoggle={(open) => {
		if (!open) pickingSlot = false;
	}}
	onclose={() => (ui.sheet = null)}
>
	{#snippet icon()}
		<!-- The category's icon, as on its Wardrobe rail. -->
		{#if it}<GroupIcon group={it.slot} surface="inline" />{/if}
	{/snippet}
	{#snippet scope()}
		<!-- The move scopes the whole window (views, fixes, outfit), so it stays in the fixed header while the body scrolls. -->
		{#if m && playbackClips(m.rig.animations).length > 1}<label class="item-move">
				<span class="sr">{t('itemPane.previewMove')}</span>
				<select
					class="bu-input input"
					value={animId}
					onchange={(event) => (scopeAnim = event.currentTarget.value)}
				>
					{#each playbackClips(m.rig.animations) as clip (clip.key)}
						<option value={clip.key}>{displayMove(clip.key, moveRefs)}</option>
					{/each}
				</select>
			</label>{/if}
	{/snippet}
	{#snippet menu(close)}
		<!-- The tile menu's actions, without View and edit: one menu for the item wherever its ⋮ opens. -->
		{#if m && it}<ItemActions
				{m}
				{it}
				inDetails
				label={t('itemPane.itemActions')}
				bind:picking={pickingSlot}
				act={(fn) => {
					close();
					fn();
				}}
				leave={leaveFor}
				onmove={(target) => void moveItemToSlot(it.id, target, { showDestination: true })}
				ondelete={() => (confirmRemove = true)}
			/>{/if}
	{/snippet}
	{#snippet footer()}
		{#if it}
			<button
				bind:this={wearButton}
				class="bu-action btn item-wear"
				data-variant={on ? 'outline' : 'primary'}
				data-item-wear-toggle
				data-trail="itemPane.wear"
				onclick={() => wear(it!.id)}
			>
				{on ? t('common.takeOff') : t('common.wear')}
			</button>
		{/if}
	{/snippet}
	{#snippet developer()}
		<ApiPeek
			targets={[
				...(m && it && !copyOffer && missingOffer
					? [
							{
								scope: 'item-missing-move',
								label: t('itemPane.drawForMoves'),
								plan: missingOffer.specs.flatMap((spec) =>
									movePlan(record ?? { manifest: m }, spec)
								)
							}
						]
					: []),
				...(!isDemo() && repairSpec
					? [
							{
								scope: 'item-repair',
								label: t('itemPane.repairView', { direction: directionName(facing) }),
								plan:
									repairOffer?.specs[0] && m
										? movePlan(record ?? { manifest: m }, repairOffer.specs[0])
										: []
							},
							{
								scope: 'item-redraw',
								label: t('itemPane.redrawView', { direction: directionName(facing) }),
								plan:
									redrawOffer?.specs[0] && m
										? movePlan(record ?? { manifest: m }, redrawOffer.specs[0])
										: []
							}
						]
					: [])
			]}
			copyId={it?.id}
		/>
	{/snippet}

	{#if m && it && view.project}
		<div class="item-body" bind:this={body}>
			<!-- Preview: every facing of the chosen move; any view opens full size. -->
			<FacingStrip
				label={t('itemPane.availableDirectionsFor', { name: it.name })}
				{directions}
				image={(direction) => strip[m.rig.directions.indexOf(direction)]}
				drawn={(direction) => drawnAt(direction, frameIndex)}
				name={it.name}
				{tile}
				{k}
				empty={t('itemPane.previewUnavailable')}
				onopen={openViewer}
				pause={pausePreview}
				edit={isDemo() ? undefined : (facing) => itemEditIntent(animId, facing, frameIndex)}
			/>

			{#if hiders.length}
				<div class="hidden-row">
					<EyeOff size={16} aria-hidden="true" />
					<span
						>{hiddenNow
							? t('itemPane.hiddenByItem', { name: formatList(hiders.map((hider) => hider.name)) })
							: t('itemPane.hiddenWhenWorn', {
									names: formatList(hiders.map((hider) => hider.name))
								})}</span
					>
					{#if hiddenNow}<button
							class="bu-action btn plain"
							data-variant="quiet"
							data-trail="itemPane.stopHiding"
							onclick={() => {
								showHiddenItem(it.slot);
								// The row goes away: keep the keyboard in the body, on where hiding is set.
								sections.outfit?.querySelector<HTMLElement>('summary')?.focus();
							}}
							>{t('itemPane.stopHiding', {
								names: formatList(hiders.map((hider) => hider.name))
							})}</button
						>{/if}
				</div>
			{/if}

			{#if callout}
				<p
					class="bu-notice item-callout"
					data-size="compact"
					data-tone={callout.tone === 'warn' ? 'warning' : 'neutral'}
					role="status"
				>
					{#if callout.tone === 'warn'}<TriangleAlert size={16} aria-hidden="true" />{/if}<span
						>{callout.text}</span
					>
					{#if callout.action}
						{@const action = callout.action}
						<button
							class="bu-action btn plain callout-link"
							data-variant="quiet"
							data-trail="itemPane.calloutAction"
							onclick={() => action.run()}>{action.label}</button
						>
					{/if}
				</p>
			{/if}
			{#if !isDemo() && pendingBlocks}
				<p class="bu-notice" data-size="compact" data-tone="neutral" role="status">
					{blockingWork && 'setup' in blockingWork
						? t('itemPane.waitsForSetup')
						: t(blockingWork?.stopped ? 'itemPane.waitsForStoppedMove' : 'itemPane.waitsForMove', {
								move: displayMove(blockingWork?.move ?? '', moveRefs)
							})}
					<button
						class="bu-action btn plain callout-link"
						data-variant="quiet"
						data-trail="itemPane.viewPendingWork"
						onclick={() => void openPendingWork({ flows: true })}
						>{openerLabel(t('deleteSheet.viewPendingWork'))}<SurfaceChevron /></button
					>
				</p>
			{/if}

			<div class="item-sections">
				<!-- Moves & States: what artwork the item has, and adding what it lacks. -->
				{#if clips.length}
					<WindowSection
						label={t('itemPane.movesSection')}
						state={generating
							? { text: t('itemPane.statusGenerating'), tone: 'neutral' }
							: incompleteArtwork
								? {
										text: t('itemPane.clipsIncomplete', {
											count: incompleteArtwork,
											n: number(incompleteArtwork)
										}),
										tone: 'warn'
									}
								: { text: t('itemPane.complete'), tone: 'ok' }}
						bind:element={sections.moves}
						bind:open={open.moves}
					>
						<div class="window-body">
							{#if restorable.length || copyOffer || newVersion}
								<div class="tool-list">
									{#if newVersion}<ToolRow
											{...{
												icon: RefreshCw,
												label: t('itemMenu.newVersion'),
												detail: t('itemPane.newVersionDetail', { name: it.name }),
												aside: '',
												opens: true,
												trail: 'itemPane.newVersion',
												onclick: () => redrawItem(it)
											}}
										/>{/if}
									{#if restorable.length}<ToolRow
											{...{
												icon: RotateCcw,
												label: t('itemPane.restoreStanding', { count: restorable.length }),
												detail: t('itemPane.restoreStandingHint', {
													count: restorable.length,
													directions: formatList(restorable.map(directionName))
												}),
												aside: t('common.free'),
												disabled: !!shared.adding,
												trail: 'itemPane.restoreStanding',
												onclick: () => restoreFromDesign(it.id)
											}}
										/>{/if}
									{#if copyOffer && it.copiedFrom}<ToolRow
											{...{
												icon: RotateCcw,
												label: t('itemPane.copyFrom', { name: it.copiedFrom.name }),
												detail: t('itemPane.copyFrames', {
													from: it.copiedFrom.name,
													name: m.name,
													count: freeFrames,
													n: number(freeFrames)
												}),
												aside: t('common.free'),
												disabled: !!shared.adding,
												trail: 'itemPane.copyFromSource',
												onclick: () => copyFromSource(it.id)
											}}
										/>{/if}
								</div>
							{/if}
							{#each unposedMoves as { note }, i (i)}<p
									class="bu-notice"
									data-size="compact"
									data-tone="warning"
								>
									{displayNestedMessage(note)}
								</p>{/each}
							{#if !copyOffer && fitsByMove.some( ({ fits }) => Object.values(fits).some((offer) => offer?.specs.length) )}
								<ItemFitPicker
									value={choice}
									rows={fitsByMove
										.filter(({ id }) => !selected.length || selected.includes(id))
										.map(({ id, fits }) => ({ name: displayMove(id, moveRefs), fits }))}
									onpick={(value) => {
										picked = value;
										overrides = {};
									}}
								/>
							{/if}
							<fieldset class="clip-list">
								<legend class="sr">{t('itemPane.movesSection')}</legend>
								{#if eligible.length > 2 && !copyOffer}
									{@const all = eligible.every((id) => selected.includes(id))}
									<button
										type="button"
										class="bu-action btn plain select-all"
										data-variant="quiet"
										data-trail="itemPane.selectAllMoves"
										onclick={() => (chosen = all ? [] : [...eligible])}
										>{t(all ? 'itemPane.clearSelection' : 'itemPane.selectAllMoves')}</button
									>
								{/if}
								<!-- Moves, then states, each saying how many already have this item's artwork. -->
								{#each [{ kind: 'move', title: t('experience.tabMoves') }, { kind: 'state', title: t('experience.tabStates') }] as group (group.kind)}
									{@const rows = clips.filter((clip) => clip.kind === group.kind)}
									{#if rows.length}
										<div
											class="clip-group"
											role="group"
											aria-labelledby="clips-{group.kind}-{it.id}"
										>
											<h4 class="clip-group-head" id="clips-{group.kind}-{it.id}">
												{group.title}<small
													>{t('itemPane.groupReady', {
														ready: number(rows.filter(completeArtwork).length),
														count: number(rows.length)
													})}</small
												>
											</h4>
											{#each rows as clip (clip.id)}{@render clipRow(clip)}{/each}
										</div>
									{/if}
								{/each}
								{#snippet clipRow(clip: (typeof clips)[number])}
									{@const offer = moveOffers.get(clip.id)}
									{@const fits = fitRows.get(clip.id)}
									{@const method = overrides[clip.id] ?? choice}
									{@const pickable = !copyOffer && eligible.includes(clip.id)}
									{@const pending = pendingMoveIds.includes(clip.id)}
									{@const ready = completeArtwork(clip)}
									{@const detail = pending
										? t('activity.inProgress')
										: followedClips.has(clip.id)
											? t('itemPane.clipFollowed')
											: ready
												? ''
												: clip.none && !partlyFollowed(clip.id)
													? t('itemPane.clipNoFrames')
													: t('itemPane.clipMissingViews', {
															directions: formatList(
																hiddenViews(clip.id, clip.missing).map(directionName)
															)
														})}
									{#if pickable}
										<label class="clip-row bu-check" data-missing>
											<input
												type="checkbox"
												checked={selected.includes(clip.id)}
												onchange={(event) => toggleMove(clip.id, event.currentTarget.checked)}
											/>
											<span class="clip-text"><span>{clip.name}</span><small>{detail}</small></span>
										</label>
									{:else}
										<div class="clip-row" data-missing={!ready || undefined}>
											<span class="clip-mark" aria-hidden="true"
												>{#if pending}<Ring
														size={16}
														value={drawingMoveIds.includes(clip.id) ? undefined : 0}
													/>{:else if ready}<Check
														size={16}
														strokeWidth={2.5}
													/>{:else}<TriangleAlert size={16} />{/if}</span
											>
											<span class="clip-text"
												><span>{clip.name}</span>{#if detail}<small>{detail}</small
													>{/if}{#if offer?.error}<small>{displayMessage(offer.error)}</small
													>{/if}</span
											>
										</div>
									{/if}
									{#if fits && !copyOffer && Object.values(fits).some((option) => option?.specs.length)}
										<div class="clip-method">
											<ItemFitPicker
												value={method}
												rows={[{ name: clip.name, fits }]}
												label={clip.name}
												triggerText={fitPriceLabel(offer ?? null, method)}
												onpick={(value) => (overrides[clip.id] = value)}
											/>
										</div>
									{:else if clip.drawn && refitMoves.has(clip.id) && clip.id !== DEFAULT_MOVE}
										<div class="clip-method">
											<button
												class="bu-action btn small"
												data-variant="quiet"
												onclick={() => {
													ui.returnTo = null;
													openItemGeneration(clip.id, [it!.id], true);
												}}>{openerLabel(t('itemGeneration.fitAgain'))}<SurfaceChevron /></button
											>
										</div>
									{/if}
								{/snippet}
							</fieldset>
							{#if followable}
								<section class="follow-rules" aria-labelledby="follow-{it.id}">
									<h4 id="follow-{it.id}">{t('itemPane.followHeading')}</h4>
									<div
										class="bu-segmented follow-choice"
										role="radiogroup"
										aria-labelledby="follow-{it.id}"
									>
										{#each [false, true] as on (on)}
											<label class="bu-segment">
												<input
													type="radio"
													name="follow-{it.id}"
													checked={(following !== 'off') === on}
													data-trail="itemPane.follow"
													onchange={() =>
														chooseFollow(
															on ? (followByDefault === 'off' ? 'move' : followByDefault) : 'off'
														)}
												/>
												<span class="bu-segment-face"
													>{on
														? t(`itemPane.followJoint.${joint!}`)
														: t('itemPane.followHide')}</span
												>
											</label>
										{/each}
									</div>
									{#if following !== 'off'}
										<label class="switch-row bu-check">
											<span>{t(`itemPane.turnWith.${bone}`)}</span>
											<input
												class="bu-switch"
												type="checkbox"
												role="switch"
												checked={following === 'turn'}
												data-trail="itemPane.followTurn"
												onchange={(event) =>
													chooseFollow(event.currentTarget.checked ? 'turn' : 'move')}
											/>
										</label>
									{/if}
									<p class="faint small">
										{t(following === 'off' ? 'itemPane.followHideNote' : 'itemPane.followNote')}
										{#if following !== 'off' && clips.some((clip) => !clip.drawn && !followedClips.has(clip.id))}{t(
												'itemPane.followUnavailable'
											)}{/if}
										{#if followChosen}<button
												type="button"
												class="bu-action btn plain callout-link"
												data-variant="quiet"
												data-trail="itemPane.followReset"
												onclick={() => setFollow(it.id, undefined)}
												>{t('itemPane.followReset')}</button
											>{/if}
									</p>
								</section>
							{/if}
							{#if isDemo() && incomplete}
								<!-- Why nothing here can be picked: the demo never spends; its copy can. -->
								<p class="bu-notice demo-missing" data-size="compact" data-tone="neutral">
									<span>{t('itemPane.demoMissing')}</span>
									<button
										class="bu-action btn plain callout-link"
										data-variant="quiet"
										data-trail="itemPane.editDemoCopy"
										onclick={() => {
											const itemId = id;
											void copyDemo().then(
												() => {
													// The copy is now open: carry on in its copy of this item, where its frames can be drawn.
													ui.selected = itemId;
													ui.sheet = 'item';
												},
												(error) => toast(errorMessage(error), { tone: 'danger', error })
											);
										}}>{t('demoCopyRow.editACopy')}</button
									>
								</p>
							{/if}
							{#if eligible.length && !copyOffer}
								{#if missingOffer?.error || (missingAccess.error && !missingTier)}<p
										class="bu-notice"
										data-size="compact"
										data-tone="warning"
										role="status"
									>
										{missingOffer?.error ? displayMessage(missingOffer.error) : missingAccess.error}
									</p>{/if}
								{#each missingOffer?.unposed ?? [] as note, i (i)}
									<p class="bu-notice" data-size="compact" data-tone="warning">
										{displayNestedMessage(note)}
									</p>
								{/each}
								<PoseIssues issues={missingOffer?.poseIssues ?? []} />
								{#if missingTier}<TierNotice
										id="item-missing-tier"
										minimumTier={missingTier}
										feature={t('itemPane.makingMoreMoves')}
									/>{/if}
								<div class="paid-action">
									<p class="muted small" id="item-missing-help">
										{selected.length ? t('itemPane.drawMovesHelp') : t('itemPane.drawMovesSelect')}
										{#if missingOffer?.gens && !tierBlocked(missingTier) && showUsdFunding()}
											{t('tierNotice.usdFunding')}
										{/if}
									</p>
									<button
										class="bu-action btn"
										data-variant="primary"
										disabled={missingOffer?.gens == null || !!missingAccess.error}
										aria-describedby={tierBlocked(missingTier)
											? 'item-missing-tier'
											: 'item-missing-help'}
										data-trail="itemPane.generateMoves"
										onclick={generateMoves}
									>
										{selected.length
											? t('itemPane.generateMoves', {
													count: selected.length,
													n: number(selected.length)
												})
											: t('itemPane.generateMovesNone')}
										{#if missingOffer?.gens != null}<span class="cost"
												>{t('moves.estimate', { gens: number(Math.ceil(missingOffer.gens)) })}</span
											>{/if}
									</button>
								</div>
							{/if}
						</div>
					</WindowSection>
				{/if}

				<!-- Quality: what the checks found, accepting it, and fixing one view. -->
				{#if hasQuality || hasFixTools || !isDemo()}
					<WindowSection
						label={t('itemPane.qualitySection')}
						state={displayedHealth === 'look' || displayedHealth === 'unfitted'
							? { text: displayMessage(HEALTH_LABEL[displayedHealth]), tone: 'warn' }
							: extraFrames
								? { text: t('itemPane.extraParts'), tone: 'warn' }
								: displayedHealth === 'accepted'
									? { text: displayMessage(HEALTH_LABEL.accepted), tone: 'neutral' }
									: !fittingScopes.length && it.qa?.status === 'pass'
										? { text: t('itemPane.passed'), tone: 'ok' }
										: undefined}
						bind:element={sections.quality}
						bind:open={open.quality}
					>
						<div class="window-body">
							{#if fittingScopes.length}
								<div class="tool-list">
									<ToolRow
										icon={Grid2x2}
										label={t('imageEditor.fitting.review')}
										detail={t('imageEditor.fitting.detail')}
										aside={t('common.free')}
										opens
										trail="itemPane.reviewFitting"
										onclick={() => (reviewingFitting = true)}
									/>
								</div>
							{/if}
							{#if designReasons.length && !it.refit}
								<div class="finding-group">
									<h4>{t('itemPane.acceptedAppearanceWarnings')}</h4>
									<ul class="findings">
										{#each designReasons as reason (reason)}<li>
												<TriangleAlert size={14} aria-hidden="true" />{reason}
											</li>{/each}
									</ul>
								</div>
							{/if}
							{#if findings}
								<div class="finding-group">
									<h4>{t('itemPane.artworkFindings')}</h4>
									<ul class="findings">
										{#each reasons as reason (reason)}<li>
												<TriangleAlert size={14} aria-hidden="true" />{reason}
											</li>{/each}
									</ul>
								</div>
							{/if}
							{#if notes.length}
								<div class="finding-group">
									<p class="small" id="refit-{it.id}">
										{t('itemPane.refitIntro', {
											from: it.copiedFrom?.name ?? t('studioModel.anotherCharacter')
										})}
									</p>
									<ul class="findings" aria-labelledby="refit-{it.id}">
										{#each notes as note (note.text)}<li>
												<button
													class="bu-action btn plain finding-link"
													data-variant="quiet"
													title={t('itemPane.titleShowThisFrame')}
													data-trail="itemPane.showFitFrame"
													onclick={() => {
														// A fit is judged on the body: show the frame on the stage, which the sheet covers.
														showFrame(note.anim, note.dir, note.frame);
														ui.sheet = null;
													}}><TriangleAlert size={14} aria-hidden="true" />{note.text}</button
												>
											</li>{/each}
									</ul>
								</div>
							{/if}
							{#if !isDemo() && it.prompt && !it.unfitted && (it.refit || remakeOnly)}
								<!-- A re-fit's issues are its fit: a new item for this body fixes them, priced in the sheet that opens. -->
								<div class="tool-list">
									<ToolRow
										{...{
											icon: RefreshCw,
											label: openerLabel(t('itemMenu.remake')),
											detail: t('itemPane.remakeFits', { name: m.name }),
											aside: '',
											opens: true,
											trail: 'itemPane.remake',
											onclick: () => openCopyForSelf(it)
										}}
									/>
								</div>
							{/if}
							{#if canAccept}
								<div class="accept">
									{#if gaps.length && keepRefusal}
										<!-- Says why it cannot be kept as it is: the missing frames are the way on. -->
										<p class="small">
											{displayMessage(errorMessage(keepRefusal))}
											<button
												class="bu-action btn plain callout-link"
												data-variant="quiet"
												data-trail="itemPane.reviewMissingMoves"
												onclick={() => void reveal('moves')}
												>{t('itemPane.reviewMissingMoves')}</button
											>
										</p>
									{:else}
										<p class="faint small">{t('itemPane.checksFoundIssuesNoPaidRetryWas')}</p>
										<div class="tool-list">
											<ToolRow
												{...{
													icon: Check,
													label: gaps.length
														? t('itemPane.keepWithoutNamed', {
																moves: formatList(
																	keepWithout.map((move) => displayMove(move, moveRefs))
																)
															})
														: t('itemPane.acceptAsIs'),
													detail: gaps.length
														? t('itemPane.keepWithoutMovesDetail', {
																moves: formatList(
																	keepWithout.map((move) => displayMove(move, moveRefs))
																)
															})
														: t('itemPane.acceptsTheCurrentArtworkWithoutSpendingCredits'),
													aside: t('common.free'),
													disabled: acceptingIssues || acceptWaits,
													trail: 'itemPane.accept',
													onclick: () => void acceptIssues(!!gaps.length)
												}}
											/>
										</div>
									{/if}
									{#if acceptanceError}<p
											class="bu-notice"
											data-size="compact"
											data-tone="danger"
											role="alert"
										>
											{displayMessage(acceptanceError)}<ReportButton error={acceptanceError} />
										</p>{/if}
								</div>
							{:else if displayedHealth === 'accepted'}
								<p class="muted small">{t('itemPane.youAcceptedThisArtworkWithItsRecorded')}</p>
							{/if}

							<div class="tool-list">
								{#if extraFrames}<ToolRow
										{...{
											icon: Scissors,
											label: t('itemPane.removeExtraParts'),
											detail: t('itemPane.removeExtraPartsDetail', { count: extraFrames }),
											aside: t('common.free'),
											disabled: removingExtra || !!shared.adding,
											trail: 'itemPane.removeExtraParts',
											onclick: async () => {
												removingExtra = true;
												try {
													await removeExtraParts(it.id);
												} finally {
													removingExtra = false;
												}
											}
										}}
									/>{/if}
								<ToolRow
									{...{
										icon: Grid2x2,
										label: t('fixFrames.open'),
										detail: t('itemPane.fixFramesDetail', { move: moveName }),
										aside: t('common.free'),
										opens: true,
										trail: 'itemPane.fixFrames',
										onclick: () => leaveFor(() => openFrames(it.id, animId, 'item'))
									}}
								/>
								{#if unifiedItemIntent}
									<ToolRow
										icon={Brush}
										label={t('imageEditor.unified.open')}
										aside=""
										opens
										trail="itemPane.unifiedItem"
										onclick={() => openUnifiedItem('pencil')}
									/>
									<ToolRow
										icon={Frame}
										label={t('imageEditor.unified.alignItem')}
										aside=""
										opens
										trail="itemPane.unifiedAlignment"
										onclick={() => openUnifiedItem('move')}
									/>
								{/if}
							</div>
							{#if hasFixTools}<div class="fix-view">
									<div class="fix-head">
										<h4>{t('itemPane.fixOneView', { move: moveName })}</h4>
										{#if !isDemo() && m.rig.directions.length > 1}
											<label class="fix-facing">
												<span>{t('itemPane.facing')}</span>
												<select
													class="bu-input input"
													value={facing}
													onchange={(event) =>
														(scopeDir = event.currentTarget.value as DirectionName)}
												>
													{#each m.rig.directions as direction (direction.id)}
														<option value={direction.id}>{displayDirection(direction.id)}</option>
													{/each}
												</select>
											</label>
										{/if}
									</div>
									<!-- The heading names the view; a mirrored facing also updates the facings drawn from it. -->
									{#if mirrored}<p class="faint small" id="item-fix-scope">
											{t('itemPane.updateNoteMirrors', {
												move: moveName,
												directions: formatList(mirrorFacings.map((id) => directionName(id)))
											})}
										</p>{/if}
									<!-- Free first: the item's own colors and hand edits, then the paid redraws of this view. -->
									<div class="tool-list">
										{#if !isDemo() && colorPlan}<ToolRow
												{...{
													icon: Palette,
													label: colorBusy
														? t('itemPane.matchingColors')
														: t('itemPane.matchViewColors', { direction: directionName(facing) }),
													detail: t('itemPane.matchColorsDetail', {
														pixels: t('itemPane.pixels', {
															count: colorPlan.changedPixels,
															n: number(colorPlan.changedPixels)
														}),
														frames: t('itemPane.frames', {
															count: colorPlan.changedFrames.length,
															n: number(colorPlan.changedFrames.length)
														})
													}),
													aside: t('common.free'),
													disabled: colorBusy || repairBusy,
													describedby: mirrored ? 'item-fix-scope' : undefined,
													trail: 'itemPane.matchColors',
													onclick: () => void matchColors()
												}}
											/>{/if}
										{#if !isDemo() && repairSpec}
											{#each fixChoices as choice (choice.id)}
												<ToolRow
													{...{
														icon: choice.icon,
														label: choice.label,
														detail:
															choice.offer?.gens && !tierBlocked(choice.tier) && showUsdFunding()
																? `${choice.help} ${t('tierNotice.usdFunding')}`
																: choice.help,
														aside:
															choice.offer?.gens == null
																? t('common.unavailable')
																: t('moves.estimate', {
																		gens: number(Math.ceil(choice.offer.gens))
																	}),
														paid: true,
														disabled: repairBusy || choice.offer?.gens == null || !!choice.error,
														describedby: tierBlocked(choice.tier)
															? `item-${choice.id}-tier`
															: mirrored
																? 'item-fix-scope'
																: undefined,
														trail: 'itemPane.fixView',
														onclick: () => repairFrames(choice.offer, choice.tier)
													}}
												/>
											{/each}
										{/if}
									</div>
									{#if !isDemo() && repairSpec}
										{#each fixChoices as choice (choice.id)}
											{#if choice.offer?.error || (choice.error && !choice.tier)}<p
													class="bu-notice"
													data-size="compact"
													data-tone="warning"
													role="status"
												>
													{choice.offer?.error ? displayMessage(choice.offer.error) : choice.error}
												</p>{/if}
											{#if choice.tier}<TierNotice
													id={`item-${choice.id}-tier`}
													minimumTier={choice.tier}
													feature={choice.feature}
												/>{/if}
										{/each}
									{/if}
									{#if colorError}<p class="bu-notice" data-size="compact" data-tone="danger">
											<TriangleAlert size={14} />{displayMessage(colorError)}<ReportButton
												error={colorError}
											/>
										</p>{/if}
									{#if colorDone}<p
											class="bu-notice"
											data-size="compact"
											data-tone="neutral"
											role="status"
										>
											{t('itemPane.colorsMatched', {
												pixels: t('itemPane.pixels', {
													count: colorDone.pixels,
													n: number(colorDone.pixels)
												}),
												frames: t('itemPane.frames', {
													count: colorDone.frames,
													n: number(colorDone.frames)
												})
											})}
										</p>{/if}
								</div>{/if}
						</div>
					</WindowSection>
				{/if}

				<!-- Outfit: how the item sits with the rest of the outfit. -->
				<WindowSection
					label={t('itemPane.outfitSection')}
					state={hiddenNow
						? { text: t('itemPane.hiddenState'), tone: 'warn' }
						: hideCount
							? {
									text: t('itemPane.hidesCount', { count: hideCount, n: number(hideCount) }),
									tone: 'neutral'
								}
							: undefined}
					bind:element={sections.outfit}
					bind:open={open.outfit}
				>
					<!-- The outfit preview stays beside every control here, so each change shows where it is made. -->
					<div class="window-body outfit-body">
						{#if otherHand}
							<!-- First: how the item is held (functional), before how the outfit is layered and drawn. Free and instant: a two-handed item takes both hands (wearing it takes the other hand's item off). -->
							<section class="hide-rules hand-rules">
								{#if !isDemo() && it.prompt}
									<!-- The same description drawn for the other hand, two-handed or not (a hand switch); the New item sheet prices it first. -->
									<div class="tool-list">
										<ToolRow
											{...{
												icon: CopyPlus,
												label: openerLabel(
													t('itemMenu.makeForSlot', { slot: slotName(otherHand) })
												),
												detail: t('itemPane.makeForSlotDetail', { slot: slotName(otherHand) }),
												aside: '',
												opens: true,
												trail: 'itemPane.makeForOtherHand',
												onclick: () =>
													openNewItem(otherHand, { slot: otherHand, prompt: it.prompt })
											}}
										/>
									</div>
								{/if}
								<label class="switch-row bu-check">
									<span>{t('itemMenu.twoHanded')}</span>
									<input
										class="bu-switch"
										type="checkbox"
										role="switch"
										checked={twoHanded(m, it)}
										data-trail="itemPane.twoHanded"
										onchange={() => toggleTwoHanded(it.id)}
									/>
								</label>
								<p class="faint small">
									{t('itemPane.twoHandedNote', { slot: slotName(otherHand) })}
								</p>
							</section>
						{/if}
						<section class="layer-order" aria-labelledby="layer-order-{it.id}">
							<PreviewActions bind:this={outfitActions} />
							<div class="layer-preview">
								<button
									class="layer-art bu-action"
									data-variant="quiet"
									aria-haspopup={outfitIntent ? 'menu' : 'dialog'}
									aria-label={outfitIntent
										? t('wardrobe.moreOptionsForName', {
												name: t('itemPane.openOutfit', { name: it.name })
											})
										: t('itemPane.openOutfit', { name: it.name })}
									data-trail="itemPane.openOutfit"
									disabled={!outfitCell}
									onclick={(event) => {
										const shown = {
											kind: 'outfit' as const,
											anim: animId,
											view: outfitFacing,
											frame: outfitOccurrence
										};
										const label = t('itemPane.openOutfit', { name: it.name });
										outfitActions?.show(event.currentTarget, {
											label,
											enlarge: () => showViewer(shown),
											intent: outfitIntent,
											pause: pausePreview
										});
									}}
								>
									<span class="layer-checker" aria-hidden="true"></span>
									{#if outfitCell}<Sprite
											img={outfitCell}
											k={outfitK}
											fitToBox
											label={on || hiddenNow
												? t('itemPane.outfitPreview', {
														name: it.name,
														direction: directionName(outfitFacing)
													})
												: t('itemPane.outfitPreviewUnworn', {
														name: it.name,
														direction: directionName(outfitFacing)
													})}
										/>{/if}
									<span class="view-enlarge" aria-hidden="true"
										>{#if outfitIntent}<Ellipsis size={14} />{:else}<Maximize
												size={14}
											/>{/if}</span
									>
								</button>
								{#if m.rig.directions.length > 1}
									<div class="layer-turn">
										<button
											class="bu-action btn plain icon"
											data-variant="quiet"
											aria-label={t('itemPane.turnLeft')}
											title={t('itemPane.turnLeft')}
											data-trail="itemPane.turnLeft"
											onclick={() => turnOutfit(-1)}
											><ChevronLeft size={18} aria-hidden="true" /></button
										>
										<!-- Every facing's label stacked in one cell, hidden but the shown one, so the arrows never move. -->
										<span class="layer-facing"
											>{#each m.rig.directions as direction (direction.id)}<span
													class="layer-facing-sizer"
													aria-hidden="true"
													>{t('itemPane.facingLabel', {
														direction: directionName(direction.id)
													})}</span
												>{/each}<span aria-live="polite"
												>{t('itemPane.facingLabel', {
													direction: directionName(outfitFacing)
												})}</span
											></span
										>
										<button
											class="bu-action btn plain icon"
											data-variant="quiet"
											aria-label={t('itemPane.turnRight')}
											title={t('itemPane.turnRight')}
											data-trail="itemPane.turnRight"
											onclick={() => turnOutfit(1)}
											><ChevronRight size={18} aria-hidden="true" /></button
										>
									</div>
								{/if}
							</div>
							<div class="layer-controls">
								<div class="layer-head">
									<h4 id="layer-order-{it.id}">
										{t('itemPane.slotLayerOrder', { slot: slotName(it.slot) })}
									</h4>
									{#if layerPosition}<span
											class="layer-rank"
											title={t('itemPane.layerPositionHint', {
												position: number(layerPosition.position),
												count: number(layerPosition.count)
											})}
											><span aria-hidden="true"
												>{t('itemPane.layerPosition', {
													position: number(layerPosition.position),
													count: number(layerPosition.count)
												})}</span
											><span class="sr"
												>{t('itemPane.layerPositionHint', {
													position: number(layerPosition.position),
													count: number(layerPosition.count)
												})}</span
											></span
										>{/if}
								</div>
								<!-- Reset (only when there is an order to undo), then down and up as icons: the words would not fit a phone
									 beside each other, and the arrows read in this row. -->
								<div class="layer-actions">
									{#if customOrder}<button
											class="bu-action btn icon"
											data-variant="outline"
											aria-label={t('itemPane.resetOrder')}
											title={t('itemPane.resetOrder')}
											data-trail="itemPane.resetOrder"
											onclick={() => void resetOrder()}
											><RotateCcw size={18} aria-hidden="true" /></button
										>{/if}
									<button
										bind:this={backwardButton}
										class="bu-action btn icon"
										data-variant="outline"
										aria-label={t('itemPane.sendBackward')}
										title={t('itemPane.sendBackward')}
										disabled={!neighbors?.behind || hiddenNow}
										data-trail="itemPane.sendBackward"
										onclick={() => void stepLayer(-1)}
										><ArrowDown size={18} aria-hidden="true" /></button
									>
									<button
										bind:this={forwardButton}
										class="bu-action btn icon"
										data-variant="outline"
										aria-label={t('itemPane.bringForward')}
										title={t('itemPane.bringForward')}
										disabled={!neighbors?.ahead || hiddenNow}
										data-trail="itemPane.bringForward"
										onclick={() => void stepLayer(1)}
										><ArrowUp size={18} aria-hidden="true" /></button
									>
								</div>
								<p class="layer-position muted small" aria-live="polite">
									{#if hiddenNow}{t('itemPane.layerHiddenHint')}{:else}
										{#if neighbors?.behind}<span
												>{t('itemPane.inFrontOf', { name: layerName(neighbors.behind) })}</span
											>{/if}
										{#if neighbors?.behind && neighbors?.ahead}<span aria-hidden="true">
												·
											</span>{/if}
										{#if neighbors?.ahead}<span
												>{t('itemPane.behind', { name: layerName(neighbors.ahead) })}</span
											>{/if}
										{#if !neighbors?.behind && !neighbors?.ahead}{t(
												'itemPane.layerNothingToCross'
											)}{/if}
									{/if}
								</p>
								<!-- Part of the order: which facings a step changes, and what that covers, indented under it. -->
								<div class="layer-option">
									<label class="switch-row bu-check">
										<span
											>{t('itemPane.onlyFacing', { direction: directionName(outfitFacing) })}</span
										>
										<input class="bu-switch" type="checkbox" role="switch" bind:checked={onlyDir} />
									</label>
									<p class="faint small layer-scope">
										{onlyDir
											? t('itemPane.layerScopeFacing', {
													slot: slotName(it.slot),
													direction: directionName(outfitFacing)
												})
											: t('itemPane.layerScope', { slot: slotName(it.slot) })}
									</p>
								</div>
							</div>
						</section>
						{#if hideChoices.length}
							<section class="hide-rules" aria-labelledby="hide-rules-{it.id}">
								<h4 id="hide-rules-{it.id}">{t('itemPane.whenWornHide')}</h4>
								<div class="switch-list" role="group" aria-labelledby="hide-rules-{it.id}">
									{#each hideChoices as slot (slot)}
										<label class="switch-row bu-check">
											<span>{slotName(slot)}</span>
											<input
												class="bu-switch"
												type="checkbox"
												role="switch"
												checked={hides.includes(slot)}
												onchange={() => toggleHide(it.id, slot)}
											/>
										</label>
									{/each}
								</div>
								<p class="faint small">
									{#if !on}{t('itemPane.hideRulesLater', { name: it.name })}{/if}
									{#if trimmed.length}{t('itemPane.tuckNote', {
											slots: formatList(trimmed.map(slotName))
										})}{/if}
								</p>
								{#if tucks.length}<div class="switch-list">
										{#each tucks as slot (slot)}
											<label class="switch-row bu-check">
												<span>{t('itemPane.showWholeUnder', { slot: slotName(slot) })}</span>
												<input
													class="bu-switch"
													type="checkbox"
													role="switch"
													checked={!!it.untucks?.includes(slot)}
													onchange={() => toggleUntuck(it.id, slot)}
												/>
											</label>
										{/each}
									</div>{/if}
							</section>
						{/if}
					</div>
				</WindowSection>

				<!-- Stowed look: held items only; what the item looks like on the back while the character is stowed. -->
				{#if handSide(m, it.slot) && !it.variantOf}<StowedLookSection item={it} />{/if}

				<!-- About: how it was made, then the raw numbers one level deeper. -->
				<WindowSection
					label={t('itemPane.aboutSection')}
					bind:element={sections.about}
					bind:open={open.about}
				>
					<div class="window-body">
						<GenerationDetails {m} {it} />
						<WindowSection nested label={t('itemPane.technicalDetails')}>
							<div class="window-body">
								<dl class="kv">
									<dt>{t('itemPane.iD')}</dt>
									<dd class="mono">{it.id}</dd>
									<dt>{t('itemPane.slot')}</dt>
									<dd>{it.slot} · {it.layers.map((l) => `${l.id} z${l.z}`).join(', ')}</dd>
									{#if it.route}<dt>{t('itemPane.route')}</dt>
										<dd>
											{it.route}{it.key
												? ` · ${t('itemPane.chromaKey', { color: displayKey(it.key) })}`
												: ''}
										</dd>{/if}
									{#if it.qa}
										<dt>{t('itemPane.qA')}</dt>
										<dd>{t(`itemPane.qaStatus.${it.qa.status}`)}</dd>
										{#if it.qa.rawKeyReviewFrames}<dt>{t('itemPane.rawBodyDifferences')}</dt>
											<dd>
												{t('itemPane.rawKeyReviewFramesFramesHaveNewBodyColoredPixels', {
													rawKeyReviewFrames: number(it.qa.rawKeyReviewFrames)
												})}
											</dd>{/if}
										{#if it.qa.inherited}<dt>{t('itemPane.partialChecks')}</dt>
											<dd>
												{it.qa.inherited.summary
													? t('itemPane.copiedChecksCoverWholeMovesTotalsMay')
													: t('itemPane.someMovesHaveNotBeenChecked')}
											</dd>{/if}
										{#if it.qa.unmeasured}
											<dt>{t('itemPane.measurements')}</dt>
											<dd>{t('itemPane.reusedCellsWereNotMeasuredByPixelLab')}</dd>
										{:else}
											<dt>{t('itemPane.keyKept')}</dt>
											<dd>
												{t('itemPane.minimum', {
													value: number(it.qa.minKeyKept),
													threshold: number(0.97)
												})}
											</dd>
											<dt>{t('itemPane.keyOutside')}</dt>
											<dd>
												{t('itemPane.maximum', {
													value: number(it.qa.maxKeyOutside),
													threshold: number(0.02)
												})}
											</dd>
											<dt>{t('itemPane.area')}</dt>
											<dd>
												{t('itemPane.areaStats', {
													ratio: number(it.qa.minAreaRatio),
													cv: number(it.qa.maxAreaCV)
												})}
											</dd>
											<dt>{t('itemPane.paletteDrift')}</dt>
											<dd>
												{t('itemPane.maximum', {
													value: number(it.qa.maxPaletteDist),
													threshold: number(15)
												})}
											</dd>
											<dt>{t('itemPane.edgePx')}</dt>
											<dd>{number(it.qa.clipPx)}</dd>
											{#if it.qa.handedness}<dt>{t('itemPane.hands')}</dt>
												<dd>{t(`itemPane.handedness.${it.qa.handedness}`)}</dd>{/if}
										{/if}
										<dt>{t('itemPane.reRolls')}</dt>
										<dd>{number(it.qa.rerolls)}</dd>
									{/if}
									{#if frameGaps.length}<dt>{t('itemPane.missingFrames')}</dt>
										<dd>
											{frameGaps.map(({ clip, direction }) => `${clip}/${direction}`).join(', ')}
										</dd>{/if}
								</dl>
							</div>
						</WindowSection>
					</div>
				</WindowSection>
			</div>
		</div>
	{/if}
	{#if confirmRemove && it}
		{@const target = it}
		<ConfirmDialog
			title={t('common.deleteNamed', { name: target.name })}
			action={t('common.moveToTrash')}
			oncancel={() => (confirmRemove = false)}
			onconfirm={() => {
				const id = target.id,
					land = itemSuccessor(id);
				confirmRemove = false;
				void removeItem(id).then(land, (error) =>
					toast(errorMessage(error), { tone: 'danger', error })
				);
			}}><p>{t('common.deleteRecoverable')}</p></ConfirmDialog
		>
	{/if}

	{#if reviewingFitting && it}
		<BodyFittingReview
			itemId={it.id}
			itemName={it.name}
			baseline={record}
			project={store.project}
			scopes={fittingScopes}
			onclose={closeFittingReview}
		/>
	{/if}
	{#if viewer && it && m}
		<SpritePreview
			title={viewer.kind === 'outfit' ? t('itemPane.outfitTitle', { name: it.name }) : it.name}
			views={viewerViews}
			view={viewer.view}
			frame={viewer.frame}
			durations={m.rig.animations.find((clip) => clip.id === viewer?.anim)?.frames.map((f) => f.ms)}
			moves={{
				clips: playbackClips(m.rig.animations),
				moveRefs,
				selected: viewer.anim,
				unavailable: viewer.kind === 'item' ? noFrames : undefined,
				onselect: (key) => {
					if (viewer) viewer = { ...viewer, anim: key };
				}
			}}
			edit={isDemo()
				? undefined
				: (facing, occurrence) => {
						if (!viewer) return;
						const resolve = viewer.kind === 'outfit' ? outfitEditIntent : itemEditIntent;
						return resolve(viewer.anim, facing, occurrence);
					}}
			onclose={closeViewer}
		/>
	{/if}
</ObjectWindow>

<style>
	/* Every grid here keeps its column to the sheet's width, so long rows wrap instead of widening the sheet. */
	.item-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	.item-wear {
		min-width: 140px;
		min-height: 44px;
	}

	/* One glyph for the strip, docked in its corner: any facing opens full size. Not a control; it lights up while a
	   facing is hovered or focused. */
	.view-enlarge {
		position: absolute;
		inset-block-start: 8px;
		inset-inline-end: 8px;
		display: grid;
		color: var(--text-3);
		pointer-events: none;
		transition: color var(--dur);
	}
	.hidden-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		font-size: var(--fs-sm);
		color: var(--text-2);
	}
	.hidden-row .btn {
		max-width: 100%;
		height: auto;
		white-space: normal;
		text-align: start;
		margin-inline-start: auto;
		min-height: 44px;
	}
	.item-callout {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
	}
	.demo-missing {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
	}
	.demo-missing > span {
		flex: 1 1 16rem;
	}
	.item-callout > span {
		flex: 1 1 16rem;
	}
	/* A character's name can be long: the link wraps instead of widening the sheet. */
	.callout-link {
		max-width: 100%;
		height: auto;
		white-space: normal;
		overflow-wrap: anywhere;
		text-align: start;
		min-height: 36px;
		padding-inline: 8px;
		font-size: var(--fs-sm);
		color: var(--accent-text, var(--accent));
	}

	/* Sections: one row each, chevron, name, state on the right (as in the API calls popover). */
	.item-sections {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		border-block-start: 1px solid var(--bu-line);
	}
	h4 {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
	}

	/* Tool rows: what it does on the left, what it costs on the right. */
	.tool-list {
		display: grid;
		border: 1px solid var(--bu-line);
		border-radius: 8px;
		overflow: hidden;
	}
	/* Moves & States */
	.clip-list {
		display: grid;
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.clip-group {
		display: grid;
		min-width: 0;
	}
	.clip-group + .clip-group {
		margin-block-start: 16px;
	}
	/* The group's name, with how many of its moves or states already have the item's artwork at the far end. */
	.clip-group-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
		margin: 0;
		padding-block-end: 6px;
		border-block-end: 1px solid var(--bu-line);
		font-size: 14px;
		font-weight: 600;
	}
	.clip-group-head small {
		font-size: 12px;
		font-weight: 400;
		color: var(--text-2);
	}
	.select-all {
		justify-self: end;
		min-height: 36px;
		font-size: var(--fs-sm);
	}
	.clip-row {
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		padding: 4px 0;
		border-block-end: 1px solid var(--bu-line);
	}
	.clip-row:last-child {
		border-block-end: 0;
	}
	.clip-mark {
		display: grid;
		place-items: center;
		color: var(--ok);
	}
	.clip-row[data-missing] .clip-mark {
		color: var(--warn);
	}
	.clip-text {
		display: grid;
		min-width: 0;
	}
	.clip-text small {
		color: var(--text-2);
		font-size: var(--fs-sm);
	}
	.clip-row[data-missing] .clip-text small {
		color: var(--warn);
	}
	.clip-method {
		margin-inline-start: 32px;
		min-width: 0;
	}
	.paid-action {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.paid-action p {
		flex: 1 1 12rem;
		margin: 0;
	}
	.paid-action .btn {
		margin-inline-start: auto;
		min-height: 44px;
	}

	/* Quality */
	.finding-group {
		display: grid;
		gap: 6px;
	}
	.findings {
		display: grid;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--fs-sm);
	}
	.findings li {
		display: flex;
		gap: 8px;
		align-items: flex-start;
	}
	.findings li > :global(svg) {
		flex: none;
		margin-block-start: 2px;
		color: var(--warn);
	}
	/* A note can be long: it wraps instead of widening the section. */
	.finding-link {
		width: 100%;
		max-width: 100%;
		min-width: 0;
		height: auto;
		white-space: normal;
		overflow-wrap: anywhere;
		justify-content: start;
		gap: 8px;
		min-height: 36px;
		text-align: start;
		font-size: var(--fs-sm);
	}
	.finding-link > :global(svg) {
		color: var(--warn);
	}
	.accept {
		display: grid;
		gap: 8px;
	}
	.fix-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.fix-facing {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--fs-sm);
		color: var(--text-2);
	}
	.fix-facing select {
		inline-size: var(--bu-select-fit, auto);
		min-height: 36px;
		padding-block: 4px;
		font-size: var(--fs-sm);
	}
	@media (pointer: coarse) {
		.fix-facing select {
			min-height: 44px;
			font-size: 16px;
		}
	}
	.fix-view {
		display: grid;
		gap: 8px;
	}

	/* Outfit */
	.outfit-body {
		grid-template-columns: auto minmax(0, 1fr);
		column-gap: 16px;
		align-items: start;
	}
	.outfit-body > :global(*) {
		grid-column: 2;
	}
	/* Its preview and controls join the body's grid: the preview spans the rows and stays in view while they scroll. */
	.outfit-body > .layer-order {
		display: contents;
	}
	.layer-preview {
		grid-column: 1;
		grid-row: 1 / span 4;
		position: sticky;
		top: 8px;
		display: grid;
		justify-items: center;
		gap: 4px;
	}
	/* The outfit fills one fixed box, framed once for every frame and facing, so turning never resizes it. The whole box
	   opens it full size, as a facing tile does. */
	.layer-art {
		position: relative;
		display: grid;
		place-items: center;
		width: 120px;
		height: 120px;
		padding: 12px;
		border-radius: var(--r-card);
		overflow: hidden;
		cursor: zoom-in;
	}
	/* The transparency checker fills the whole box; only the art keeps a margin. It sits under the art, so the press is
	   shown by the art itself. */
	.layer-checker {
		position: absolute;
		inset: 0;
		background: repeating-conic-gradient(var(--check-a) 0 25%, var(--check-b) 0 50%) 0 0 / 12px 12px;
	}
	.layer-art:active:not(:disabled) :global(.sprite-box) {
		transform: scale(0.96);
	}
	/* Hover and press tint the whole box with the theme's action tints, as on the facing tiles (the checker covers the
	   button's own background, so the tint sits on top). */
	.layer-art::after {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		transition: background-color var(--dur);
	}
	.layer-art:hover:not(:disabled)::after {
		background-color: var(--bu-action-hover);
	}
	.layer-art:active:not(:disabled)::after {
		background-color: var(--bu-action-press);
	}
	.layer-art :global(.sprite-box) {
		position: relative;
		transition: transform var(--dur);
	}
	.layer-art:disabled {
		cursor: default;
	}
	.layer-art :global(.sprite-box) {
		width: 100%;
		height: 100%;
	}
	/* The item's place in the outfit's stack, counted from the back, beside the heading. */
	.layer-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	.layer-rank {
		color: var(--text-2);
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.layer-art:is(:hover, :focus-visible) .view-enlarge {
		color: var(--text);
	}
	/* Turning the outfit preview, as on a turntable; the facing it shows is named between the arrows. */
	.layer-turn {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.layer-facing {
		display: grid;
		font-size: var(--fs-xs, 12px);
		color: var(--text-2);
		text-align: center;
		white-space: nowrap;
	}
	.layer-facing > * {
		grid-area: 1 / 1;
	}
	.layer-facing-sizer {
		visibility: hidden;
	}
	.layer-controls {
		grid-column: 2;
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	/* The order buttons and what the item sits between end at the trailing edge, under the item's place in the stack. */
	.layer-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
	}
	.layer-actions .btn {
		min-height: 44px;
	}
	.layer-actions .btn.icon {
		width: 44px;
		padding: 0;
	}
	.layer-position {
		margin: 0;
		min-height: 1.4em;
		text-align: end;
	}
	/* The facing switch and its note belong to the layer order above: a hairline at the left marks them as its option. */
	.layer-option {
		display: grid;
		gap: 8px;
		padding-inline-start: 12px;
		border-inline-start: 2px solid var(--bu-line);
	}
	.layer-scope {
		margin: -4px 0 0;
	}
	.switch-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 44px;
		font-size: var(--fs-sm);
	}
	.follow-rules {
		display: grid;
		gap: 8px;
	}
	.follow-choice {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.follow-choice .bu-segment {
		min-width: 0;
	}
	.hide-rules {
		display: grid;
		gap: 4px;
		padding-block-start: 12px;
		border-block-start: 1px solid var(--bu-line);
	}
	/* The hand settings open the column: a line below them instead of above. */
	.hand-rules {
		padding-block: 0 12px;
		border-block-start: 0;
		border-block-end: 1px solid var(--bu-line);
	}
	.hide-rules p:empty {
		display: none;
	}
	.switch-list {
		display: grid;
	}
	@media (max-width: 420px) {
		.outfit-body {
			grid-template-columns: minmax(0, 1fr);
		}
		.outfit-body > :global(*),
		.layer-preview,
		.layer-controls {
			grid-column: 1;
		}
		/* One column: the outfit preview still comes first. */
		.layer-preview {
			order: -1;
			grid-row: auto;
			position: relative;
			top: auto;
			justify-self: center;
		}
	}
</style>
