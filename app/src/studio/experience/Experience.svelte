<script lang="ts">
	import { applyRiderPose, setStowed, showMount } from '../mountPreview.ts';
	import SurfaceChevron from '../SurfaceChevron.svelte';
	import { openerLabel } from '../openerLabel.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { displayMessage, displayNestedMessage } from '../../lib/i18n.ts';
	import { ridesMount } from '../../lib/rig/mount-link.ts';
	import { message } from '../../lib/message.ts';
	import { tabActivity, workTabs } from '../activityStatus.svelte.ts';
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { contextMenu } from '../../lib/input/contextMenu.ts';
	import { cellImg } from '../../lib/compose/compose.ts';
	import Toolbar from '../Toolbar.svelte';
	import { openSettings, settingsNavigation } from '../settingsNavigation.svelte.ts';
	import CharacterActions from '../CharacterActions.svelte';
	import CharacterName from '../CharacterName.svelte';
	import PhonePanel from '../PhonePanel.svelte';
	import {
		mockup,
		mockText,
		mockupDirection,
		mockupLayer,
		variationMockupEnabled
	} from '../variationMockup.svelte.ts';
	import {
		activeEmptyItemSlot,
		activeItemVariationComparison,
		endItemVariationComparison,
		refreshItemVariations
	} from '../itemVariations.svelte.ts';
	import StageSidebar from './StageSidebar.svelte';
	import WorldStage from './WorldStage.svelte';
	import MissingItemsFit from '../MissingItemsFit.svelte';
	import PopoverArrow from '../PopoverArrow.svelte';
	import CharacterThumb from './CharacterThumb.svelte';
	import EditedCopyRow from './EditedCopyRow.svelte';
	import ListSearch from '../ListSearch.svelte';
	import { createSearchVisibility } from '../searchVisibility.svelte.ts';
	import { matchesSearch } from '../../lib/search/match.ts';
	import Sprite from '../Sprite.svelte';
	import { CREATE_STEPS } from '../characterConfig.ts';
	import CastCarousel from './CastCarousel.svelte';
	import PlaybackPicker from './PlaybackPicker.svelte';
	import { lookClipThumbnail } from '../moveThumbnails.ts';
	import ZoomControls from './ZoomControls.svelte';
	import { modifiedWheel, sceneZoom } from './sceneZoom.ts';
	import { sceneArtFits, sceneCamera, zoomCeiling } from './zoom.ts';
	import { castStill, pairHoldsItem } from './castMount.ts';
	import { watchSizes } from '../watchSizes.ts';
	import { stills, groundedThumb, thumbScale } from './thumbnails.svelte.ts';
	import { castPose } from './carousel.ts';
	import { floorRing, RING_GAP } from './floorRing.ts';
	import {
		ui,
		doc,
		activeStoredProject,
		store,
		creates,
		openProject,
		openingProjectId,
		reviewFailedCreate,
		refreshProjects,
		characterName,
		showStanding,
		toast,
		view,
		matchStateColors,
		leaveCreation
	} from '../state.svelte.ts';
	import { stateColorDrift } from '../../lib/dress/stateColors.ts';
	import {
		experience,
		customize as enterCustomize,
		characters,
		sharedZoom,
		setMode,
		setPanelOpen,
		panelIsOpen,
		experienceLayout,
		creatingCharacter,
		type CreationFlow,
		type WorldMode
	} from './state.svelte.ts';
	import { panelSettings, watchPanelSettings } from './panelSettings.svelte.ts';
	import { panelSwipe } from './panelSwipe.ts';
	import StageLoading from './StageLoading.svelte';
	import { WORLDS, worldArt } from './config.ts';
	import { heroScale, placeStillWorld, slideStage, PLAYBACK_BUTTON } from './geometry.ts';
	import {
		ArrowLeft,
		Backpack,
		ChevronDown,
		ChevronLeft,
		ChevronRight,
		Play,
		Pause,
		Grid2x2,
		PawPrint,
		PersonStanding,
		TriangleAlert
	} from '../icons.ts';
	import { displayDirection } from '../displayDirection.ts';
	import FacingButtons from './FacingButtons.svelte';
	import SourceBar from '../creation/SourceBar.svelte';
	import UnbornStage from '../creation/UnbornStage.svelte';
	import Lazy from '../Lazy.svelte';
	import { displayMove } from '../displayMove.ts';
	import { playbackClips } from '../../lib/runtime/timeline.js';
	import { pixelSize } from '../model.ts';
	import { popoverFocus } from './focus.ts';
	import { MOVEMENT_KEYS } from './movement.ts';
	import type { DirectionName, Item } from '../../lib/store/manifest.ts';
	import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
	import { app } from '../../lib/app.svelte.ts';
	let {
		preparing,
		restoringCharacter,
		creationReady,
		creationFlows
	}: {
		preparing: boolean;
		restoringCharacter: boolean;
		/** False holds a creation screen's panel on a spinner, while startup reads the attempt New character reopens on. */
		creationReady: boolean;
		/** Loads each creation flow's panel out of the startup bundle. */
		creationFlows: Record<
			CreationFlow,
			() => Promise<{ default: import('svelte').Component<{ compact: boolean }> }>
		>;
	} = $props();
	const creating = $derived(experience.screen === 'creation');
	// New character stands on Characters' stage, not in the Studio's shell.
	const characterCreation = $derived(creatingCharacter());
	// Creation lays out above the phone keyboard, including when iOS scrolls the visual viewport under it.
	// Pinch zoom is excluded so the user can pan the enlarged scene.
	let visibleTop = $state(0);
	$effect(() => {
		const visible = window.visualViewport;
		if (!creating || !visible) return;
		const read = () => {
			const zoomed = visible.scale > 1.01;
			experience.visibleHeight = zoomed ? 0 : visible.height;
			visibleTop = zoomed ? 0 : Math.max(0, visible.offsetTop);
		};
		read();
		visible.addEventListener('resize', read);
		visible.addEventListener('scroll', read);
		return () => {
			visible.removeEventListener('resize', read);
			visible.removeEventListener('scroll', read);
			experience.visibleHeight = 0;
			visibleTop = 0;
		};
	});
	let search = $state('');
	let rows = $state<HTMLDivElement>();
	let castDirection = $state(1);
	let characterActions: CharacterActions;
	let actionCharacter = $state<{ id: string; name: string } | undefined>();
	function showCharacterActions(source: HTMLElement, id = doc.id, at?: DOMRect) {
		const project = store.projects.find((project) => project.id === id);
		if (ui.sheet || !project) return;
		actionCharacter = project;
		characterActions.show(source, at);
	}
	let selection = $state<HTMLDivElement>();
	let missing = $state.raw<{ clip: string; direction: DirectionName; items: Item[] } | null>(null);
	let coveragePopover = $state<HTMLElement>();
	let selectionCaptionHeight = $state(0);
	const watchCaption = (node: HTMLElement) =>
		watchSizes([node], () => (selectionCaptionHeight = node.offsetHeight));
	let viewportWidth = $state(1280),
		viewportHeight = $state(720);
	let rail = $state<HTMLElement>();
	type ScrollPositions = {
		project: string;
		tab: typeof ui.tab;
		offsets: { top: number; left: number }[];
	};
	let hiddenScroll = $state.raw<ScrollPositions>();
	let previewContext:
		{ project: string; tab: typeof ui.tab; scroll: ScrollPositions | undefined } | undefined;
	const wardrobeScroll = $derived(
		hiddenScroll?.project === doc.id && hiddenScroll?.tab === 'wardrobe'
			? hiddenScroll.offsets[0]?.top
			: undefined
	);
	const panelOpen = $derived(panelIsOpen());
	/** Open, or still sliding out after a close. */
	const panelShown = $derived(panelOpen || experience.panelClosing);
	onMount(watchPanelSettings);
	const m = $derived(store.project?.manifest);
	const sourceDirections = $derived.by(() => {
		const project = store.project;
		const source = experience.frozen;
		if (!project || !source) return [];
		if (source.original) return [...source.original.keys()];
		const { rig, items } = project.manifest;
		const layer = items.find(({ id }) => id === rig.baseItem)?.layers[0];
		const cell = rig.animations.find(({ id }) => id === source.clip)?.frames[source.frame]?.cell;
		return layer && cell !== undefined
			? rig.directions
					.map(({ id }) => id)
					.filter((id) => cellImg(project, layer, source.clip, id, cell))
			: [];
	});
	$effect(() => {
		const source = experience.frozen;
		if (source && sourceDirections.length && !sourceDirections.includes(source.direction))
			source.direction = sourceDirections[0];
	});
	// The F shortcut belongs to a keyboard, so only a hovering pointer (a desktop mouse) gets the hint.
	const hoverPointer = new MediaQuery('(hover: hover) and (pointer: fine)');
	/** The Stow toggle shows, and R on selection works, only while a held item is equipped (experience.stowed is shared
	 *  with selection and Play). */
	const stowable = $derived(!!view.project && pairHoldsItem(view.project, view.items));
	const stowLabel = $derived(t('liveViews.stow'));
	// Show mount puts this character on its mount, unless it rides nothing (mount-link.ts).
	const ridden = $derived.by(() => {
		void doc.rev;
		return experience.mountShown && ridesMount(m?.rig.mount);
	});
	const mountTitle = $derived(
		ridden ? t('toolbar.titleMountSettingsMounted') : t('toolbar.mountSettings')
	);
	const clips = $derived(playbackClips(m?.rig.animations ?? []));
	const moveRefs = $derived(m?.rig.animations ?? []);
	const selectedMove = $derived(m?.rig.animations.find((animation) => animation.id === ui.anim));
	// A State saved before States were matched to the body's colors: recolors miss most of it (stateColors.ts).
	const colorDrift = $derived(
		!!store.project &&
			doc.id.startsWith('rig-') &&
			selectedMove?.kind === 'state' &&
			stateColorDrift(store.project, selectedMove.id)
	);
	let matchingColors = $state(false);
	const problems = $derived((missing?.items.length ?? 0) + (colorDrift ? 1 : 0));
	// A shown mount has its own gait, so Play/Pause stays useful even over a single-frame move.
	const canPlay = $derived(
		(experience.presentation === 'animation' &&
			selectedMove?.frames.some((frame) => frame.cell !== selectedMove.frames[0]?.cell)) ||
			ridden
	);
	const name = $derived(characterName());
	const query = $derived(search);
	const saved = $derived(store.projects.filter((p) => !p.dev));
	const allPending = $derived(
		creates.filter(
			(run) =>
				!run.projectId && !store.projects.some((project) => project.id === run.spec.projectId)
		)
	);
	// Nothing has opened yet, so there is no character or empty list to show.
	const opening = $derived(!m && !doc.error);
	const list = $derived(saved.filter((p) => matchesSearch([p.name], query)));
	const pending = $derived(allPending.filter((run) => matchesSearch([run.spec.name], query)));
	// Copies with a new look on their way to becoming characters. Item copies show in the Wardrobe.
	const allCopies = $derived(
		saved.flatMap(({ id, name, copies = [] }) =>
			copies
				.filter(({ target }) => !target.itemId)
				.map((attempt) => ({ id, name: t('appearance.titleOf', { name }), attempt }))
		)
	);
	const copies = $derived(allCopies.filter(({ name }) => matchesSearch([name], query)));
	const searchTotal = $derived(saved.length + allPending.length + allCopies.length);
	const searchVisibility = createSearchVisibility({
		element: () => rows,
		total: () => searchTotal,
		query: () => query
	});
	$effect(() => {
		if (
			experience.screen === 'characters' &&
			ui.sheet !== 'export' &&
			search &&
			list.length &&
			!doc.loading &&
			!list.some((p) => p.id === doc.id)
		)
			void openProject(list[0].id);
	});
	const index = $derived(list.findIndex((p) => p.id === doc.id));
	const neighbors = $derived(
		index < 0
			? []
			: list.length > 1
				? [-1, 0, 1]
						.filter((n) => !(list.length === 2 && n === 1))
						.map((offset) => ({
							offset,
							p: list[(Math.max(0, index) + offset + list.length) % list.length]
						}))
				: list.map((p) => ({ offset: 0, p }))
	);
	const movesOff = $derived(
		message(ridden ? 'experience.movesOffMounted' : 'experience.movesOffWalking')
	);
	// Wardrobe, Moves and States carry a dot for this character's work there, red when some failed (activityStatus.svelte.ts);
	// disabled Moves and States leave theirs to More.
	const tabWork = $derived({
		wardrobe: tabActivity('wardrobe'),
		moves: tabActivity('moves'),
		states: tabActivity('states')
	});
	// While a tab is on screen and usable, More's dot leaves its work to it: not without a panel, under a sheet or on
	// another screen, and not Moves or States outside Preview, where they are disabled.
	$effect(() => {
		const shown = experience.screen === 'studio' && panelOpen && !ui.sheet,
			clips = shown && experience.mode === 'preview';
		Object.assign(workTabs, { wardrobe: shown, moves: clips, states: clips });
		return () => Object.assign(workTabs, { wardrobe: false, moves: false, states: false });
	});
	const mockupAvailable = $derived(variationMockupEnabled && doc.id === 'fixture:s2');
	$effect(() => {
		if (experience.screen !== 'studio' || doc.loading) return;
		const projectId = doc.id;
		void ui.tab;
		untrack(() => {
			const record = store.exportRecord;
			if (record?.id === projectId) void refreshItemVariations(projectId, record);
		});
	});
	const mockFitting = $derived(
		mockupAvailable &&
			experience.mode === 'preview' &&
			panelOpen &&
			ui.tab === 'wardrobe' &&
			(mockup.layout === 'inline' || mockup.layout === 'wardrobe' || mockup.layout === 'shop') &&
			mockup.step !== 'prompt'
			? {
					direction: mockupDirection(),
					layer: mockup.baseline ? null : mockupLayer(mockup.selected)
				}
			: undefined
	);
	const comparison = $derived(activeItemVariationComparison());
	const realFitting = $derived(
		(!ui.sheet || (ui.sheet === 'settings' && settingsNavigation.section === 'mount')) &&
			!(mockupAvailable && mockup.layout === 'shop')
			? comparison
			: undefined
	);
	let comparisonCharacter = '';
	$effect(() => {
		const next = doc.id;
		if (comparisonCharacter && next !== comparisonCharacter) untrack(endItemVariationComparison);
		comparisonCharacter = next;
	});
	let playbackBar = $state<HTMLDivElement>();
	// Show equipped lives on the Preview comparison bar; the live views always wear the look over the outfit.
	const hideEquippedForTryOn = $derived(
		!!realFitting && experience.mode === 'preview' && !experience.showEquippedItems
	);
	async function showEquipped() {
		endItemVariationComparison();
		await tick();
		playbackBar?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
	}
	// The live views play a Try on look like worn gear instead of posing it still.
	const liveTryOn = $derived(experience.mode === 'preview' ? undefined : realFitting);
	const fitting = $derived(
		realFitting ? { ...realFitting, solo: hideEquippedForTryOn } : mockFitting
	);
	const tabs = $derived([
		['wardrobe', 'experience.tabWardrobe'],
		['colors', 'experience.tabColors'],
		['outfits', 'experience.tabOutfits'],
		['moves', 'experience.tabMoves'],
		['states', 'experience.tabStates']
	] as const);
	// Stow joins the playback bar while a held item is equipped, so the bar goes compact sooner rather than wrap.
	const playbackExtra = $derived(stowable ? PLAYBACK_BUTTON : 0);
	const emptySlot = $derived(creating ? experience.slotMark?.slot : activeEmptyItemSlot());
	const itemCreation = $derived(
		experience.creation?.flow === 'item' || experience.creation?.flow === 'looks'
	);
	const g = $derived(
		experienceLayout(viewportWidth, viewportHeight, undefined, undefined, playbackExtra)
	);
	let panelProgress = $state<number | null>(null);
	let panelFit = $state.raw<{ open: typeof g; closed: typeof g }>();
	const closedLayout = $derived(
		experienceLayout(viewportWidth, viewportHeight, false, undefined, playbackExtra)
	);
	const stageLayout = $derived(
		panelProgress === null || g.panelOnly ? g : slideStage(g, closedLayout, panelProgress)
	);
	const inputLayout = $derived(panelOpen || g.panelOnly ? g : closedLayout);
	$effect.pre(() => {
		if (g.panelOnly && document.activeElement?.closest('.experience-stage')) {
			void tick().then(() => {
				document.getElementById('customization-toggle')?.focus({ preventScroll: true });
			});
		}
	});
	// The cast is drawn from 64 px frames whose bodies stand about 50 px tall and 48 px wide.
	const castScale = $derived(heroScale(g, 50, 48));
	const castSize = $derived(64 * castScale);
	const castSpan = $derived(
		Math.max(
			...list.map(({ id }) => {
				const art = groundedThumb(castSize, castStill(id), ui.dpr);
				return (2 * Math.max(-art.l, art.r)) / castSize;
			}),
			0.01
		)
	);
	// New character's guide stands at the size Characters shows its hero.
	const heroHeight = $derived(
		experience.screen === 'characters' || characterCreation
			? 50 * castScale * castPose(0, g.stage.r - g.stage.l, castSize, castSpan).scale
			: 50 * castScale
	);
	const baseWorld = $derived(placeStillWorld(stageLayout, worldArt(ui.theme)));
	const selectionArt = $derived.by(() => {
		const width = g.stage.r - g.stage.l;
		const hero = groundedThumb(castSize, selectedStill, ui.dpr);
		return neighbors.map(({ offset, p }) => {
			const art = groundedThumb(castSize, castStill(p.id), ui.dpr);
			const pose = castPose(offset, width, castSize, castSpan, { hero, side: art });
			const bottom = g.feet.y + pose.y;
			return {
				offset,
				box: {
					l: g.stage.l + width / 2 + pose.x + art.l * pose.scale,
					r: g.stage.l + width / 2 + pose.x + art.r * pose.scale,
					t: bottom + art.t * pose.scale,
					b: bottom + art.b * pose.scale
				}
			};
		});
	});
	const selectedStill = $derived(
		castStill(neighbors.find(({ offset }) => !offset)?.p.id ?? doc.id)
	);
	const selectionFocus = $derived.by(() => {
		const size = castSize;
		const pose = castPose(0, g.stage.r - g.stage.l, size, castSpan);
		const art = groundedThumb(size, selectedStill, ui.dpr);
		const place = (point: { x: number; y: number }) => ({
			x: (g.stage.l + g.stage.r) / 2 + pose.x + point.x * pose.scale,
			y: g.feet.y + pose.y + point.y * pose.scale
		});
		return { ground: place({ x: 0, y: 0 }), center: place({ x: 0, y: art.center }) };
	});
	// The selected character's fit in CSS px per art px, exactly as its thumbnail draws it: the shared zoom is absolute,
	// and the camera multiplies this fit by the shown scale / fit.
	const selectionFit = $derived.by(() => {
		const size = castSize;
		return (
			thumbScale(size, selectedStill, ui.dpr) *
			groundedThumb(size, selectedStill, ui.dpr).scale *
			castPose(0, g.stage.r - g.stage.l, size, castSpan).scale
		);
	});
	const selectionZoom = $derived(sharedZoom('characters', selectionFit));
	const selectionCaptionGap = $derived.by(() => {
		const ring = floorRing(
			selectedStill?.body.w ?? 64,
			selectedStill?.body.h ?? 50,
			selectionFit,
			1,
			g.feet.y - baseWorld.eye,
			baseWorld.scale * worldArt(ui.theme).focal,
			ui.dpr
		);
		return Math.max(14, ring.ry - ring.rise + ring.stroke / 2 + RING_GAP);
	});
	const selectionListTop = $derived(
		Math.max(
			g.listTop,
			list.length ? g.feet.y + selectionCaptionGap + selectionCaptionHeight + RING_GAP : 0
		)
	);
	const selectionClearance = $derived({
		l: g.stage.l,
		r: g.stage.r,
		t: g.headerBottom + 16,
		b: g.sheet ? selectionListTop : g.h
	});
	$effect(() => {
		if (experience.screen !== 'characters') return;
		const fit = selectionFit;
		untrack(() => {
			if (experience.zoomFits.characters !== fit) experience.zoomFits.characters = fit;
			const ceiling = zoomCeiling(experience.zoomCeiling, fit);
			if (ceiling !== experience.zoomCeiling) experience.zoomCeiling = ceiling;
		});
	});
	const selectionCamera = $derived(
		sceneCamera({
			value: selectionZoom.scale / selectionFit,
			anchor: selectionFocus.ground,
			center: selectionFocus.center,
			framing: { ...selectionClearance, b: Math.min(selectionClearance.b, g.feet.y) },
			backdrop: baseWorld,
			plate: worldArt(ui.theme),
			viewport: { l: 0, t: 0, r: g.w, b: g.h }
		})
	);
	const culledOffsets = $derived(
		selectionCamera.value > 1
			? selectionArt
					.filter(
						({ offset, box }) => offset && !sceneArtFits(box, selectionCamera, selectionClearance)
					)
					.map(({ offset }) => offset)
			: []
	);
	const activeCamera = $derived(
		experience.screen === 'characters'
			? selectionCamera
			: characterCreation
				? undefined
				: experience.sceneCamera
	);
	const world = $derived(activeCamera?.backdrop ?? baseWorld);
	// The automatic fit needs no controls; they appear once the person zooms, mainly to reset it.
	// Preview's zoom, read from the shared state rather than its last drawn frame, so its controls follow input at once.
	const previewZoom = $derived(sharedZoom('studio', experience.zoomFits.studio));
	function changeZoom(scale: number | null) {
		const fromControls = document.activeElement?.closest('.scene-zoom');
		experience.sceneZoom = scale;
		// Returning to the fit hides the controls, so keyboard focus moves to the scene they zoomed.
		if (fromControls)
			void tick().then(() => {
				if (document.querySelector('.scene-zoom')) return;
				(experience.screen === 'characters'
					? selection
					: document.querySelector<HTMLElement>('.world-stage')
				)?.focus({ preventScroll: true });
			});
	}
	const sceneIsZoomed = $derived(
		activeCamera &&
			activeCamera.value !== 1 &&
			(experience.screen === 'characters' || experience.mode === 'preview')
	);
	const px = (n: number) => `${Math.round(n * 100) / 100}px`;
	const vars = $derived(
		[
			['--edge', g.edge],
			['--header-top', g.top],
			['--header-row', g.row],
			['--header-bottom', g.headerBottom],
			['--rail', g.rail],
			['--rail-top', g.railTop],
			['--sheet-height', g.sheetHeight],
			['--stage-left', stageLayout.stage.l],
			['--stage-right', stageLayout.w - stageLayout.stage.r],
			['--stage-top', stageLayout.stage.t],
			['--stage-bottom', stageLayout.h - stageLayout.stage.b],
			['--feet-x', stageLayout.feet.x],
			['--feet-y', stageLayout.feet.y],
			['--playback-top', stageLayout.playbackTop],
			['--playback-height', g.playbackHeight],
			['--list-top', selectionListTop],
			['--world-w', world.scale * worldArt(ui.theme).width],
			['--world-h', world.scale * worldArt(ui.theme).height],
			['--world-x', world.x],
			['--world-y', world.y]
		]
			.map(
				([k, v]) =>
					`${k}:${typeof k === 'string' && k.startsWith('--world-') && sceneIsZoomed ? `${v}px` : px(v as number)}`
			)
			.join(';')
	);
	// The offline banner lives outside the scene: just above the playback bar on Customize, above Customize on a
	// phone's cast list, else at the bottom left of the stage (beside a left panel), clear of the caption, actions and
	// toasts. A stage too narrow to keep it clear of the caption's Previous and Next (BANNER_ROOM, a long locale's banner)
	// puts it above Customize instead.
	const BANNER_ROOM = 360;
	const bannerAboveCustomize = $derived(
		experience.screen === 'characters' &&
			!g.sheet &&
			(g.stage.r - g.stage.l) / 2 - 80 < g.edge + BANNER_ROOM
	);
	const bannerBottom = $derived(
		creating && g.sheet
			? g.h - g.sheetTop + 8
			: characterCreation
				? 12
				: experience.screen !== 'characters'
					? stageLayout.h - stageLayout.playbackTop + 8
					: g.sheet
						? g.edge + 56
						: bannerAboveCustomize
							? g.edge + 60
							: 12
	);
	/** The source bar takes the playback bar's slot on side panels in windows over 600 px tall (spec: stage bar). */
	const sourceBar = $derived(creating && !g.sheet && g.h > 600);
	/** A short creation panel draws the compact receipt: one text row and the button. */
	const compactCreation = $derived(
		g.h <= 600 ||
			(g.sheet ? (g.panelOnly ? g.h - g.headerBottom : g.sheetHeight) : g.h - g.railTop) < 420
	);
	$effect(() => {
		const root = document.documentElement.style;
		root.setProperty(
			'--scene-banner-bottom',
			`${bannerBottom + Math.max(0, viewportHeight - g.h - visibleTop)}px`
		);
		root.setProperty('--scene-viewport-top', `${visibleTop}px`);
		root.setProperty(
			'--scene-banner-left',
			bannerAboveCustomize ? 'auto' : `${stageLayout.stage.l + g.edge}px`
		);
		root.setProperty('--scene-banner-right', bannerAboveCustomize ? `${g.edge}px` : 'auto');
		root.setProperty(
			'--scene-banner-width',
			`${Math.max(0, stageLayout.stage.r - stageLayout.stage.l - 2 * g.edge)}px`
		);
		root.setProperty('--scene-edge', `${g.edge}px`);
		// The New character screen lines its own bar up with this one (Full screen and More stay put).
		root.setProperty('--scene-header-top', `${g.top}px`);
		root.setProperty('--scene-header-row', `${g.row}px`);
	});
	onMount(() => () => {
		const root = document.documentElement.style;
		root.removeProperty('--scene-banner-bottom');
		root.removeProperty('--scene-viewport-top');
		root.removeProperty('--scene-banner-left');
		root.removeProperty('--scene-banner-right');
		root.removeProperty('--scene-banner-width');
		root.removeProperty('--scene-edge');
		root.removeProperty('--scene-header-top');
		root.removeProperty('--scene-header-row');
	});
	const background = $derived(
		WORLDS[ui.theme].backgrounds[
			characterCreation
				? 'creation'
				: experience.screen === 'characters'
					? 'selection'
					: experience.mode
		]
	);
	async function pick(id: string, activate = true, side?: number) {
		// Keep the selected export target while the sheet's lazy module loads.
		if (ui.sheet === 'export') return;
		resetWheel();
		// Before any character has opened, a pick replaces the one startup is opening.
		if (doc.loading && (m || id === openingProjectId())) return;
		if (id === doc.id) {
			if (activate) customize();
		} else {
			const distance =
				(list.findIndex((project) => project.id === id) - Math.max(0, index) + list.length) %
				list.length;
			// A clicked card turns the way its side suggests, like the arrows; the character list keeps the
			// shorter route.
			castDirection = Math.sign(side || 0) || (distance <= list.length / 2 ? 1 : -1);
			await openProject(id);
		}
	}
	function next(delta: number) {
		if (ui.sheet === 'export') return;
		resetWheel();
		if (list.length < 2 || doc.loading) return;
		castDirection = Math.sign(delta);
		void openProject(list[(Math.max(0, index) + delta + list.length) % list.length].id);
	}
	function selectionKey(e: KeyboardEvent) {
		if (e.target !== selection || ui.sheet || e.ctrlKey || e.metaKey || e.altKey || e.repeat)
			return;
		const k = e.key.toLowerCase();
		if (MOVEMENT_KEYS.has(k)) {
			e.preventDefault();
			next(['a', 'w', 'arrowleft', 'arrowup'].includes(k) ? -1 : 1);
		} else if (k === 'enter' && list.length) {
			e.preventDefault();
			customize();
		} else if (k === 'f') {
			// F shows or hides the mount, as in every character view.
			e.preventDefault();
			showMount(!experience.mountShown);
		} else if (k === 'r' && stowable) {
			// R puts held items away, as in every character view, while the selected character holds one.
			e.preventDefault();
			setStowed(!experience.stowed);
		}
	}
	onMount(() => {
		window.addEventListener('wheel', wheel, { passive: false });
		window.addEventListener('beforetoggle', openingPopover, true);
		return () => {
			window.removeEventListener('wheel', wheel);
			window.removeEventListener('beforetoggle', openingPopover, true);
		};
	});
	let wheelAmount = 0,
		lastWheelAt = -Infinity,
		wheelDirection = 0,
		wheelTargetDirection = 1,
		wheelIntent = 0,
		wheelContext = '';
	let wheelTarget = $state(''),
		customizeRequested = $state('');
	function customize() {
		customizeRequested = wheelTarget || openingProjectId() || doc.id;
	}
	function resetWheel() {
		wheelAmount = wheelDirection = 0;
		wheelIntent++;
		lastWheelAt = -Infinity;
		wheelTarget = '';
		customizeRequested = '';
	}
	function openingPopover(e: Event) {
		if (e instanceof ToggleEvent && e.newState === 'open') resetWheel();
	}
	$effect(() => {
		const context = [experience.screen, ui.sheet, search, ...list.map((p) => p.id)].join('\0');
		if (context !== wheelContext) {
			wheelContext = context;
			resetWheel();
		}
	});
	$effect(() => {
		if (doc.loading || openingProjectId()) return;
		if (!wheelTarget || wheelTarget === doc.id) {
			if (customizeRequested) {
				const target = customizeRequested;
				customizeRequested = '';
				if (
					doc.id === target &&
					m &&
					list.length &&
					experience.screen === 'characters' &&
					!ui.sheet
				) {
					// Customize opens on the standing move, also for the character already shown, or mounted on its Riding pose.
					showStanding();
					applyRiderPose();
					enterCustomize();
				}
			}
			return;
		}
		const target = wheelTarget,
			intent = wheelIntent,
			direction = wheelTargetDirection;
		const frame = requestAnimationFrame(() => {
			castDirection = direction;
			void openProject(target).then(() => {
				if (wheelIntent === intent) wheelTarget = '';
			});
		});
		return () => cancelAnimationFrame(frame);
	});
	// A plain wheel zooms the scene (sceneZoom); a wheel turned while Ctrl or Cmd is held steps through the characters
	// anywhere on this screen, instead of zooming the page.
	function wheel(e: WheelEvent) {
		if (
			experience.screen !== 'characters' ||
			list.length < 2 ||
			ui.sheet ||
			!modifiedWheel(e) ||
			e.altKey ||
			e.shiftKey ||
			document.querySelector(':popover-open')
		) {
			resetWheel();
			return;
		}
		if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
			resetWheel();
			return;
		}
		e.preventDefault();
		const now = performance.now(),
			delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
		if (now - lastWheelAt > 500 || Math.sign(delta) !== wheelDirection) wheelAmount = 0;
		lastWheelAt = now;
		wheelDirection = Math.sign(delta);
		wheelAmount += delta;
		const stepDistance = 200,
			steps = Math.trunc(wheelAmount / stepDistance);
		if (!steps) return;
		wheelAmount -= steps * stepDistance;
		const distance = Math.max(1 - list.length, Math.min(list.length - 1, steps));
		const start = Math.max(
			0,
			list.findIndex((p) => p.id === (wheelTarget || doc.id))
		);
		wheelIntent++;
		wheelTargetDirection = Math.sign(distance);
		wheelTarget = list[(start + distance + list.length) % list.length].id;
		if (customizeRequested) customizeRequested = wheelTarget;
	}
	function panel(id: typeof ui.tab) {
		document
			.querySelectorAll<HTMLElement>('[popover]:popover-open')
			.forEach((el) => el.hidePopover());
		ui.tab = id;
		hiddenScroll = undefined;
	}
	const scrollers = () => rail?.querySelectorAll<HTMLElement>('.equipment-scroll, .slot-rail-list');
	const readPanelScroll = () =>
		panelOpen
			? {
					project: doc.id,
					tab: ui.tab,
					offsets: Array.from(scrollers() ?? [], (node) => ({
						top: node.scrollTop,
						left: node.scrollLeft
					}))
				}
			: hiddenScroll;
	function restorePanelScroll() {
		void tick().then(() => {
			const scroll = hiddenScroll;
			if (!panelOpen || !scroll) return;
			hiddenScroll = undefined;
			if (scroll.project !== doc.id || scroll.tab !== ui.tab) return;
			scrollers()?.forEach((node, i) => {
				if (scroll.offsets[i]) node.scrollTo({ ...scroll.offsets[i], behavior: 'instant' });
			});
		});
	}
	function leavePanelFocus() {
		const focused = document.activeElement;
		rail?.querySelectorAll<HTMLElement>('[popover]:popover-open').forEach((el) => el.hidePopover());
		if (rail?.contains(focused) || rail?.contains(document.activeElement))
			document.getElementById('customization-toggle')?.focus({ preventScroll: true });
	}
	// The rail, stage and controls share the same clock, including when a second press reverses the slide.
	let panelMotion: Animation | undefined;
	/** The open progress at the motion's first and last keyframes: a whole slide runs 0 to 1, a drag's settle less. */
	let panelRange = { from: 0, to: 1 };
	/** A drag holding the panel: its open progress, and where it stood when the drag took it. */
	let panelDrag: { origin: number; progress: number } | null = null;
	let panelSettle = 0;
	const reducedMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
	function motionProgress() {
		const progress = panelMotion?.effect?.getComputedTiming().progress;
		return progress == null ? null : panelRange.from + (panelRange.to - panelRange.from) * progress;
	}
	function samplePanel() {
		const progress = motionProgress();
		if (progress !== null) panelProgress = progress;
	}
	const dockEdge = $derived(g.sheet ? 'bottom' : panelSettings.side);
	/** The rail slid `1 - progress` of its size into its dock edge and clipped to its own box. */
	function slideFrame(progress: number) {
		const hidden = `${(1 - progress) * 100}%`;
		if (dockEdge === 'left')
			return { translate: `-${hidden} 0`, clipPath: `inset(0 0 0 ${hidden})` };
		if (dockEdge === 'right')
			return { translate: `${hidden} 0`, clipPath: `inset(0 ${hidden} 0 0)` };
		return { translate: `0 ${hidden}`, clipPath: `inset(0 0 ${hidden} 0)` };
	}
	const panelSize = () =>
		!rail ? 0 : dockEdge === 'bottom' ? rail.offsetHeight : rail.offsetWidth;
	/** A CSS time in ms: the built theme may write the token in seconds (`140ms` minifies to `.14s`). */
	function timeMs(value: string) {
		const match = value.trim().match(/^([\d.]+)(ms|s)$/i);
		if (!match) return 0;
		const time = Number(match[1]);
		return match[2]?.toLowerCase() === 'ms' ? time : time * 1000;
	}
	function capturePanelFit() {
		// Keep the Preview endpoints stable when the playback bar remeasures during the slide.
		if (!panelFit && !g.sheet && experience.mode === 'preview')
			panelFit = { open: g, closed: closedLayout };
	}
	/** The coordinated slide's full length in ms: Bronze's duration, which is 0 under reduced motion. The scene moves
	 *  farther than the rail controls, so it gets a little more time in both directions. */
	const slideDuration = () =>
		rail ? timeMs(getComputedStyle(rail).getPropertyValue('--bu-duration')) * 1.5 : 0;
	function animatePanel(from: number, to: number, timing: KeyframeAnimationOptions) {
		const motion = rail!.animate([slideFrame(from), slideFrame(to)], timing);
		panelRange = { from, to };
		panelMotion = motion;
		motion.onfinish = () => {
			if (panelMotion === motion) stopPanelMotion();
		};
		armPanelSettle(motion);
		return motion;
	}
	/** Carries the panel from a released or interrupted position to its resting place, fast first like a fling. */
	function settlePanel(from: number, open: boolean) {
		const to = open ? 1 : 0;
		const duration = slideDuration() * Math.abs(to - from);
		if (!rail || !(duration > 0)) return stopPanelMotion();
		experience.panelClosing = !open;
		if (!g.panelOnly) {
			panelProgress = from;
			capturePanelFit();
		}
		animatePanel(from, to, { duration, easing: 'cubic-bezier(0, 0, 0.2, 1)' });
	}
	/** Follows a drag `travel` px toward the dock edge, taking over a slide that is still opening. */
	function dragPanel(travel: number) {
		const size = panelSize();
		if (!size) return;
		if (!panelDrag) {
			const origin = motionProgress() ?? 1;
			stopPanelMotion();
			panelDrag = { origin, progress: origin };
		}
		const progress = Math.min(1, Math.max(0, panelDrag.origin - travel / size));
		panelDrag.progress = progress;
		Object.assign(rail!.style, slideFrame(progress));
		if (!g.panelOnly) {
			panelProgress = progress;
			capturePanelFit();
		}
	}
	function releasePanel(close: boolean) {
		if (!panelDrag) return;
		// Closing goes through the toggle, so focus and scroll are kept as for a press; its slide starts from the drag.
		if (close) togglePanel();
		else slidePanel(true);
	}
	function dropPanelDrag() {
		panelDrag = null;
		rail?.style.removeProperty('translate');
		rail?.style.removeProperty('clip-path');
	}
	function slidePanel(open: boolean) {
		if (panelDrag) {
			const { progress } = panelDrag;
			dropPanelDrag();
			return settlePanel(progress, open);
		}
		if (panelMotion) {
			// A slide that ended without its finish event reaching us (a backgrounded tab or occluded window can pause
			// or discard a Web Animation) is over: settle it, then start this press's own slide rather than reverse a
			// dead one, which would leave the panel shown but inert.
			if (panelMotion.playState === 'finished' || panelMotion.playState === 'idle')
				stopPanelMotion();
			else if (panelRange.from !== 0 || panelRange.to !== 1) {
				// Reversing a drag's settle would stop where the drag let go; carry on from here instead.
				const from = motionProgress() ?? (open ? 0 : 1);
				stopPanelMotion();
				return settlePanel(from, open);
			} else {
				experience.panelClosing = !open;
				if (panelProgress !== null) capturePanelFit();
				panelMotion.reverse();
				panelMotion.play();
				armPanelSettle(panelMotion);
				return;
			}
		}
		const duration = slideDuration();
		if (!rail || !(duration > 0)) return;
		const motion = animatePanel(0, 1, { duration, easing: 'ease-in-out' });
		if (!open) motion.reverse();
		experience.panelClosing = !open;
		if (!g.panelOnly) {
			panelProgress = open ? 0 : 1;
			capturePanelFit();
		}
	}
	/** Settles a slide whose finish event never arrives, so a paused or discarded animation cannot leave the panel
	 *  shown and inert. The fallback is longer than any slide, including one reversed partway. */
	function armPanelSettle(motion: Animation) {
		clearTimeout(panelSettle);
		const duration = Number(motion.effect?.getTiming().duration) || 0;
		panelSettle = window.setTimeout(() => {
			if (panelMotion !== motion) return;
			// finish() can fail on a discarded animation; the panel must settle either way.
			try {
				motion.finish();
			} finally {
				stopPanelMotion();
			}
		}, duration + 100);
	}
	/** Ends a slide at once when the layout changes under it (a resize, dock or screen change) or the screen unmounts.
	 *  Synchronous, so a press before the cancel event starts a new slide rather than reversing the canceled one. */
	function stopPanelMotion() {
		clearTimeout(panelSettle);
		panelSettle = 0;
		dropPanelDrag();
		panelProgress = null;
		panelFit = undefined;
		const motion = panelMotion;
		panelMotion = undefined;
		experience.panelClosing = false;
		motion?.cancel();
	}
	$effect(() => {
		void dockEdge;
		void experience.screen;
		void viewportWidth;
		void viewportHeight;
		void reducedMotion.current;
		return stopPanelMotion;
	});
	let previousPanelOpen: boolean | undefined;
	$effect.pre(() => {
		// Animate the resolved visibility before rendering it, including changes from outside the toolbar.
		const open = experience.screen === 'studio' ? panelOpen : undefined;
		const previous = previousPanelOpen;
		previousPanelOpen = open;
		if (open !== undefined && previous !== undefined && open !== previous)
			untrack(() => slidePanel(open));
	});
	function togglePanel() {
		const next = !panelOpen;
		if (!next) {
			hiddenScroll = readPanelScroll();
			leavePanelFocus();
		}
		setPanelOpen(next);
		if (next) restorePanelScroll();
	}
	/** The sheet's grabber and the panel's tab row both drag the panel into its dock edge. */
	const panelSwipeOptions = {
		get edge() {
			return dockEdge;
		},
		get enabled() {
			return panelOpen;
		},
		get size() {
			return panelSize();
		},
		onmove: dragPanel,
		onrelease: releasePanel
	};
	function changeMode(mode: WorldMode, pointer = '') {
		if (experience.mode === mode) return;
		if (experience.mode === 'preview') {
			previewContext = { project: doc.id, tab: ui.tab, scroll: readPanelScroll() };
			const touch = pointer ? pointer !== 'mouse' : matchMedia('(pointer: coarse)').matches;
			experience.livePanelOpen =
				panelSettings.autoHide && touch && (g.sheet || g.short) ? false : null;
			if (experience.livePanelOpen === false) {
				hiddenScroll = previewContext.scroll;
				leavePanelFocus();
			}
			if (ui.tab === 'moves' || ui.tab === 'states') panel('wardrobe');
		} else if (mode === 'preview') {
			experience.livePanelOpen = null;
			if (previewContext?.project === doc.id) {
				ui.tab = previewContext.tab;
				hiddenScroll = previewContext.scroll;
			}
			previewContext = undefined;
		}
		setMode(mode);
		if (mode === 'preview') restorePanelScroll();
	}
	function showMissingItem(item: Item) {
		if (!missing) return;
		coveragePopover?.hidePopover();
		ui.group = item.slot;
		ui.tab = 'wardrobe';
		ui.tryOnCharacter = '';
		ui.selected = item.id;
		if (ui.anim !== missing.clip) {
			ui.anim = missing.clip;
			ui.frame = 0;
		}
		ui.dir = missing.direction;
		ui.sheet = 'item';
	}
	$effect(() => {
		if (experience.mode !== 'preview' && (ui.tab === 'moves' || ui.tab === 'states'))
			ui.tab = 'wardrobe';
	});
	let previousScreen = experience.screen;
	$effect(() => {
		const screen = experience.screen;
		if (screen === 'characters') {
			experience.livePanelOpen = null;
			previewContext = undefined;
			hiddenScroll = undefined;
		}
		// A creation screen places focus itself, and returns it to its opener when it closes (CreationPanel).
		const fromCreation = previousScreen === 'creation';
		previousScreen = screen;
		void tick().then(() => {
			if (!ui.sheet && screen !== 'creation' && !fromCreation)
				(screen === 'characters'
					? selection
					: document.querySelector<HTMLElement>('.world-stage')
				)?.focus({ preventScroll: true });
		});
	});

	function back(e: KeyboardEvent) {
		// Let the browser use Escape to leave fullscreen without also leaving the character.
		if (e.key === 'Escape' && document.fullscreenElement) return;
		if (
			e.repeat ||
			!['Escape', 'Backspace'].includes(e.key) ||
			ui.sheet ||
			e.defaultPrevented ||
			e.ctrlKey ||
			e.metaKey ||
			e.altKey
		)
			return;
		const target = e.target as HTMLElement;
		const creationEscape = creating && e.key === 'Escape' && !e.isComposing;
		const sliderEscape = creationEscape && target.matches('.creation-rail input[type=range]');
		if (!sliderEscape && target.closest('input,textarea,select,[contenteditable]')) {
			// A creation screen can open with the caret in its description, so Escape there steps out of the field
			// first (the next Escape leaves) instead of doing nothing; mid-typing it never leaves at once.
			if (
				creationEscape &&
				target.matches(
					'.creation-rail :is(textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file]))'
				)
			) {
				document.getElementById('creation-title')?.focus();
				e.preventDefault();
			}
			return;
		}
		const popover = document.querySelector<HTMLElement>(
			'[popover]:popover-open:not(:has([popover]:popover-open))'
		);
		if (popover) {
			if (e.key === 'Backspace') {
				popover.hidePopover();
				e.preventDefault();
			}
			return;
		}
		// Backspace on ordinary controls stays native; the focused world owns Back.
		if (e.key === 'Backspace') return;
		if (creating) {
			leaveCreation();
			e.preventDefault();
		} else if (experience.screen === 'studio') {
			characters();
			e.preventDefault();
		}
	}
	$effect(() => {
		void doc.id;
		void search;
		void tick().then(() => {
			const row = document.querySelector<HTMLElement>('.character-row[aria-pressed="true"]');
			if (row?.getClientRects().length) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		});
	});
</script>

<svelte:window onkeydown={back} bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />
<div
	class="experience"
	class:selection={experience.screen === 'characters'}
	class:sheet-layout={g.sheet}
	class:short-layout={g.short}
	class:phone-layout={g.phone}
	class:compact-playback={g.compactPlayback}
	class:panel-only={g.panelOnly}
	class:panel-left={!g.sheet && panelSettings.side === 'left'}
	class:panel-open={creating || (experience.screen === 'studio' && panelShown)}
	class:creation={creating}
	style:--world-image="url('{background}')"
	style={vars}
	style:height={creating && g.h < viewportHeight ? `${g.h}px` : undefined}
	style:translate={visibleTop ? `0 ${visibleTop}px` : undefined}
>
	<div class="scene-backdrop" aria-hidden="true"></div>
	<div class="scene-reading" style:--panel-progress={panelProgress} aria-hidden="true"></div>
	<Toolbar
		{preparing}
		selectionAvailable={index >= 0}
		{panelOpen}
		panelSide={dockEdge}
		onpanel={togglePanel}
		onmode={changeMode}
		oncharacteractions={showCharacterActions}
	/>
	<CharacterActions
		id={actionCharacter?.id ?? ''}
		name={actionCharacter?.name ?? ''}
		bind:this={characterActions}
	/>
	{#if workspaceCopy}<div class="workspace-banner bu-floating" role="status">
			{t(
				app.key && !app.keyRejected
					? 'studio.titleWorkspaceCopy'
					: 'experience.workspaceCopyPixelLabOff'
			)}
		</div>{/if}
	{#if restoringCharacter}
		{@const sheetShown = g.sheet && !g.panelOnly && panelShown && experience.screen === 'studio'}
		<StageLoading area={{ l: 0, r: g.w, t: g.stage.t, b: sheetShown ? g.sheetTop : g.h }} />
		{#if sheetShown}
			<!-- The panel's surface, so a phone's stage does not end in an empty block. -->
			<div class="equipment-rail" aria-hidden="true"><span class="sheet-handle"></span></div>
		{/if}
	{:else if experience.screen === 'characters'}
		<!-- Keyboard focus on this game region scopes selection shortcuts. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			class="selection-world bu-focus"
			inert={ui.sheet === 'export'}
			{@attach (node) =>
				sceneZoom(node, {
					get zoom() {
						return selectionZoom;
					},
					get stored() {
						return experience.sceneZoom;
					},
					get enabled() {
						return !ui.sheet;
					},
					onchange: changeZoom,
					onswipe: next,
					modifiedWheel: 'pass'
				})}
			data-scene-zoom={selectionZoom.scale}
			data-scene-fit={selectionZoom.fit}
			data-scene-min={selectionZoom.min}
			data-scene-max={selectionZoom.max}
			role="application"
			aria-label={t('experience.characterSelectionWASDOrArrowsSelectEnter')}
			tabindex="0"
			bind:this={selection}
			onkeydown={selectionKey}
		>
			<CastCarousel
				entries={neighbors}
				context={list.map((project) => project.id).join('\0')}
				size={castSize}
				span={castSpan}
				direction={castDirection}
				{name}
				zoom={selectionCamera.value}
				cameraX={selectionCamera.anchor.x - g.stage.l}
				cameraRise={g.feet.y - selectionCamera.anchor.y}
				cameraOffset={selectionCamera.offset}
				{culledOffsets}
				floorHorizon={baseWorld.eye - g.feet.y}
				floorFocal={baseWorld.scale * worldArt(ui.theme).focal}
				select={pick}
				oncharacteractions={showCharacterActions}
			/>
			{#if opening}<StageLoading
					area={list.length || pending.length || copies.length
						? {
								l: g.stage.l,
								r: g.stage.r,
								t: g.headerBottom,
								b: g.sheet ? selectionListTop : g.h
							}
						: { l: 0, r: g.w, t: g.headerBottom, b: g.h }}
				/>{/if}
			<div
				class="selected-caption"
				{@attach watchCaption}
				style:top="{g.feet.y + selectionCaptionGap}px"
			>
				{#if opening}
					<!-- The spinner above says it; a character's name shows once it is known. -->
				{:else if list.length}
					<!-- The heading sits beside the menu button: a heading is not allowed inside a button. -->
					<h2 class="sr">{name}</h2>
					<button
						class="selected-name project-btn"
						data-trail="characters.characterMenu"
						{@attach contextMenu(showCharacterActions)}
						popovertarget="project-menu"
						onclick={() => void refreshProjects()}
						><span class="selected-name-text"><CharacterName id={doc.id} {name} /></span>
						<ChevronDown size={16} aria-hidden="true" /></button
					>
					{#if list.length > 1}<div class="selected-step">
							<button
								class="bu-action"
								data-variant="quiet"
								aria-label={t('experience.previousCharacter')}
								data-trail="characters.previous"
								onclick={() => next(-1)}><ChevronLeft size={18} /></button
							><span class="num">{Math.max(0, index) + 1} / {list.length}</span><button
								class="bu-action"
								data-variant="quiet"
								aria-label={t('experience.nextCharacter')}
								data-trail="characters.next"
								onclick={() => next(1)}><ChevronRight size={18} /></button
							>
						</div>{/if}
				{:else if !pending.length && !copies.length}
					<p class="selected-name-text">{t('experience.noMatchingCharacters')}</p>
				{/if}
			</div>
		</div>
		{#if selectionZoom.zoomed}
			<div class="scene-zoom-controls">
				<ZoomControls zoom={selectionZoom} onchange={changeZoom} />
			</div>
		{/if}
		<StageSidebar
			kind="characters"
			label={t('experience.yourCharacters')}
			inert={preparing || ui.sheet === 'export'}
		>
			{#snippet header()}{#if searchVisibility.visible}<div class="cast-search">
						<ListSearch
							flush
							bind:value={search}
							label={t('experience.searchCharacters')}
							total={searchTotal}
							clearLabel={t('search.clear')}
							summary={t('search.results', {
								count: list.length + pending.length + copies.length,
								total: searchTotal
							})}
						/>
					</div>{/if}
			{/snippet}
			<div class="character-rows" data-rows bind:this={rows}>
				{#each pending as run (run.id)}
					{@const spec = run.spec}
					{@const step = CREATE_STEPS.findIndex((stage) => stage.id === run.progress?.step)}
					{@const createProgress = Math.max(0, step)}
					{@const createStatus = run.error
						? t('generation.status.needsAttention')
						: step < 0
							? t('activity.state.queued')
							: displayMessage(CREATE_STEPS[step].label)}
					<div class="character-row pending-character">
						<span class="character-thumbnail" aria-hidden="true">
							{#if run.views[0]}
								<Sprite img={run.views[0].img} k={1} limit={64} label={spec.name} />
							{:else}<PersonStanding size={24} />{/if}
						</span>
						<span>
							<strong>{spec.name}</strong>
							<small class="character-sizes">
								{#if spec.frame}<span
										>{t('characterFacts.frame', {
											measure: pixelSize({ w: spec.frame, h: spec.frame })
										})} ·</span
									>{/if}
								<span>{t('export.count.directions', { count: spec.directions?.length ?? 0 })}</span>
							</small>
							{#if run.error}
								<button
									class="bu-action btn sm"
									data-variant="quiet"
									data-trail="characters.reviewFailedCreate"
									onclick={() =>
										run.running ? (ui.sheet = 'activity') : reviewFailedCreate(run.id)}
								>
									{openerLabel(createStatus)}<SurfaceChevron />
								</button>
							{:else}
								<small class="pending-character-status">{createStatus}</small>
								<progress
									class="bu-progress"
									value={createProgress}
									max={CREATE_STEPS.length}
									aria-label={t('wardrobe.nameProgress', { name: spec.name })}
									aria-valuetext={createStatus}
								></progress>
							{/if}
						</span>
					</div>
				{/each}
				{#each copies as copy (copy.attempt.id)}<EditedCopyRow {...copy} />{/each}
				{#each list as p (p.id)}
					{@const still = stills.get(p.id)}
					{@const facts = p.facts ?? still?.facts}
					<CharacterActions id={p.id} name={p.name}>
						<button
							class="bu-action character-row"
							data-variant="row"
							aria-pressed={p.id === doc.id}
							data-trail="characters.pick"
							onclick={() => pick(p.id)}
							><CharacterThumb id={p.id} name={p.name} trim /><span
								><strong><CharacterName id={p.id} name={p.name} /></strong>{#if facts}
									<small class="character-sizes">
										{#if still?.bodySize}<span
												>{t('characterFacts.body', { measure: pixelSize(still.bodySize) })}</span
											>{/if}
										<span
											>{still?.bodySize ? '· ' : ''}{t('characterFacts.frame', {
												measure: facts.frame
											})}</span
										>
									</small>
									<small class="character-counts"
										>{#each facts.counts as fact, index (fact.key)}<span class="character-fact"
												>{index ? ' · ' : ''}{displayMessage(fact)}</span
											>{/each}</small
									>
								{/if}</span
							></button
						>
					</CharacterActions>
				{/each}
			</div>
			{#snippet footer()}
				{#if m}<button
						class="bu-action customize-action"
						data-trail="characters.customize"
						data-variant="primary"
						onclick={customize}
						aria-label={t('experience.customizeName', { name })}
						title={t('experience.customizeName', { name })}
						aria-busy={doc.loading || !!openingProjectId() || !!wheelTarget}
						disabled={!list.length}
						><span>{t('experience.customizeName', { name })}</span><ChevronRight
							size={16}
						/></button
					>{/if}
			{/snippet}</StageSidebar
		>
	{:else if characterCreation}
		<!-- Characters' world with the character being made on it. The measurement under the guide returns to its controls. -->
		<div class="selection-world creation-world" inert={g.panelOnly}>
			{#if experience.unborn}<UnbornStage
					place={g}
					oninspect={experience.creation?.inspect}
					subject={experience.unborn}
					hero={heroHeight}
				/>{/if}
		</div>
	{:else}
		<div class="experience-stage" inert={g.panelOnly}>
			<WorldStage
				place={stageLayout}
				fitting={liveTryOn || creating ? undefined : fitting}
				tryOn={creating ? undefined : liveTryOn}
				{emptySlot}
				{sourceDirections}
				{inputLayout}
				{panelFit}
				{panelProgress}
				onframe={panelProgress === null ? undefined : samplePanel}
				stageRoom={g.stage.r - g.stage.l - 2 * g.edge}
				onmode={changeMode}
				oncharacteractions={(source, at) => showCharacterActions(source, doc.id, at)}
				bind:missing
			/>
		</div>
		{#if experience.zoomFits.studio && experience.sceneZoom !== null}
			<div class="scene-zoom-controls">
				<ZoomControls zoom={previewZoom} onchange={changeZoom} />
			</div>
		{/if}
		{#if creating && experience.creation?.customStart && !g.panelOnly}
			<div class="workspace-banner bu-floating override-label">
				{experience.creation.customStart}
			</div>
		{/if}
		{#if sourceBar && m && experience.frozen && (!itemCreation || sourceDirections.length > 1)}
			<!-- The playback bar's slot, reporting its height, so the hero stands where Preview put it. -->
			<div class="experience-playback" bind:offsetHeight={experience.playbackHeight}>
				<SourceBar
					oninspect={experience.creation?.inspect}
					item={itemCreation}
					onframe={experience.creation?.selectFrame}
					manifest={m}
					bind:frozen={experience.frozen}
					directions={sourceDirections}
					cycle={g.cycleFacing}
					label={t(
						itemCreation
							? 'creation.pose'
							: experience.creation?.flow === 'move'
								? 'moveSheet.startFrom.label'
								: 'stateCapture.source'
					)}
				/>
			</div>
		{:else if creating && !g.panelOnly && experience.frozen && sourceDirections.length > 1}
			<div class="source-cycle bu-floating">
				<FacingButtons
					directions={sourceDirections}
					selected={experience.frozen.direction}
					cycle
					onface={(direction) => {
						if (experience.frozen) experience.frozen.direction = direction;
					}}
				/>
			</div>
		{:else if experience.mode === 'preview' && m && !creating}
			<div class="experience-playback" bind:offsetHeight={experience.playbackHeight}>
				<div
					class="playback-bar bu-floating"
					class:comparison-bar={!!realFitting}
					bind:this={playbackBar}
					role="toolbar"
					aria-label={t('stage.previewControls')}
				>
					{#if realFitting}
						{@const candidate = realFitting.project.manifest.items.find(
							(item) => item.id === realFitting.item
						)}
						<button
							class="bu-action"
							data-variant="quiet"
							aria-label={t('itemDrafts.backToEquipped')}
							title={t('itemDrafts.backToEquipped')}
							onclick={showEquipped}><ArrowLeft size={16} aria-hidden="true" /></button
						>
						<span class="playback-sep" aria-hidden="true"></span>
						{@const lookTitle = t('itemDrafts.tryingOnName', { name: candidate?.name ?? '' })}
						<div class="comparison-details" role="status">
							<strong title={lookTitle}>{lookTitle}</strong>
							<span class="small bu-muted"
								>{displayMove(realFitting.clip, moveRefs)} · {displayDirection(
									realFitting.direction
								)}</span
							>
						</div>
						<span class="playback-sep" aria-hidden="true"></span>
						<button
							class="bu-action"
							data-variant="quiet"
							aria-label={t('itemDrafts.showEquippedItems')}
							aria-pressed={experience.showEquippedItems}
							title={t('itemDrafts.showEquippedItems')}
							onclick={() => (experience.showEquippedItems = !experience.showEquippedItems)}
							><PersonStanding size={16} aria-hidden="true" /></button
						>
						{@render mountButton(true)}
					{:else if mockFitting}
						<span class="small"
							>{mockText(mockFitting.direction === 'east' ? 'east' : 'south')}</span
						>
					{:else}
						{#if canPlay}
							<button
								class="bu-action"
								data-variant="quiet"
								aria-label={ui.playing ? t('common.pause') : t('common.play')}
								data-trail="playback.play"
								onclick={() => (ui.playing = !ui.playing)}
								>{#if ui.playing}<Pause size={18} />{:else}<Play size={18} />{/if}</button
							>
						{/if}
						<PlaybackPicker
							{clips}
							{moveRefs}
							selected={ui.anim}
							compact={g.compactPlayback}
							thumbnail={(key) =>
								view.project &&
								lookClipThumbnail(
									view.project,
									view.items,
									key,
									ui.dir,
									activeStoredProject()?.bodyFitting
								)}
							onselect={(clip) => {
								ui.anim = clip;
								ui.frame = 0;
							}}
						/>
						<!-- Beside the move it is about, where it also never adds a row of its own. -->
						{#if problems}
							{@const coverageLabel =
								missing && !colorDrift
									? t('experience.missingEquippedFrames', {
											count: missing.items.length,
											n: formatNumber(missing.items.length)
										})
									: t('experience.previewProblems', { count: problems, n: formatNumber(problems) })}
							<button
								class="bu-action playback-problems"
								data-variant="quiet"
								aria-label={coverageLabel}
								title={coverageLabel}
								popovertarget="preview-coverage"
								data-trail="playback.problems"
								><TriangleAlert size={16} /><span>{formatNumber(problems)}</span></button
							>
							<div
								id="preview-coverage"
								class="menu preview-coverage bu-popover-anchor"
								data-placement="top-end"
								popover
								bind:this={coveragePopover}
								ontoggle={popoverFocus}
							>
								<PopoverArrow />
								<div class="menu-surface bu-popover-surface bu-floating">
									{#if missing}
										<p class="menu-sec">
											{t('experience.missingFramesForMove', {
												move: displayMove(missing.clip, moveRefs),
												direction: displayDirection(missing.direction)
											})}
										</p>
										{#each missing.items as item (item.id)}
											{@const saved = m.items.find((i) => i.id === (item.variantOf ?? item.id))}
											{#if saved}<button
													class="row bu-action"
													data-variant="quiet"
													data-trail="playback.showMissingItem"
													onclick={() => showMissingItem(saved)}
													>{item.name}<ChevronRight size={16} aria-hidden="true" /></button
												>
											{:else}<p class="menu-sec">{item.name}</p>{/if}
										{/each}
										<MissingItemsFit
											clip={missing.clip}
											items={[
												...new Set(
													missing.items
														.map((item) => item.variantOf ?? item.id)
														.filter((id) => m.items.some((saved) => saved.id === id))
												)
											]}
											onopen={() => coveragePopover?.hidePopover()}
										/>
									{/if}
									{#if colorDrift && selectedMove}
										{@const stateName = displayMove(selectedMove.id, moveRefs)}
										<p class="menu-sec">{t('stateColors.drift', { name: stateName })}</p>
										<button
											class="row bu-action"
											data-variant="quiet"
											disabled={matchingColors}
											data-trail="playback.matchColors"
											onclick={async () => {
												coveragePopover?.hidePopover();
												matchingColors = true;
												try {
													await matchStateColors(selectedMove.id, stateName);
												} finally {
													matchingColors = false;
												}
											}}
											>{t('stateColors.match')}<span class="cost">{t('common.free')}</span></button
										>
									{/if}
								</div>
							</div>
						{/if}
						{#if experience.presentation !== 'animation'}<span class="small muted playback-still"
								>{experience.presentation === 'unavailable'
									? t('common.unavailable')
									: t('experience.still')}</span
							>{/if}
						<span class="playback-sep" aria-hidden="true"></span>
						<FacingButtons
							directions={m.rig.directions.map((d) => d.id)}
							selected={ui.dir}
							cycle={g.cycleFacing || (g.cycleManyFacings && m.rig.directions.length > 4)}
							onface={(direction) => (ui.dir = direction)}
						/>
						<span class="playback-sep" aria-hidden="true"></span>
						<button
							class="bu-action playback-inspect"
							data-trail="playback.inspect"
							data-variant="quiet"
							aria-label={t('experience.inspect')}
							title={t('experience.inspect')}
							onclick={() => (ui.sheet = 'inspect')}><Grid2x2 size={16} /></button
						>
						{@render mountButton(false)}
						{#if stowable}<button
								class="bu-action playback-stow"
								data-trail="playback.stow"
								data-variant="quiet"
								aria-label={stowLabel}
								aria-pressed={experience.stowed}
								aria-keyshortcuts="R"
								title={hoverPointer.current
									? t('liveViews.withShortcut', { action: stowLabel, key: 'R' })
									: stowLabel}
								onclick={() => setStowed(!experience.stowed)}
								><Backpack size={16} aria-hidden="true" /></button
							>{/if}
					{/if}
				</div>
			</div>
		{/if}
		<StageSidebar
			kind="studio"
			label={t('experience.customization')}
			hidden={!panelShown || creating}
			inert={!panelOpen || creating}
			bind:element={rail}
		>
			{#snippet header()}
				{#if g.sheet}<span
						class="sheet-handle"
						aria-hidden="true"
						{@attach (node) => panelSwipe(node, panelSwipeOptions)}
					></span>{/if}
				<div
					class="equipment-modes panel-index"
					role="tablist"
					aria-label={t('experience.customizationPanels')}
					{@attach (node) => panelSwipe(node, panelSwipeOptions)}
				>
					<!-- Moves stays in place in the live views, aria-disabled: there movement picks idle or walk. It stays in the Tab
				     order so keyboard and screen reader users reach its reason (arrows step past it, Studio.svelte). -->
					{#each tabs as [id, label] (id)}{@const off =
							(id === 'moves' || id === 'states') && experience.mode !== 'preview'}{@const work =
							!off && id in tabWork ? tabWork[id as keyof typeof tabWork] : undefined}<button
							class="bu-action"
							data-variant="tab"
							role="tab"
							id="customization-tab-{id}"
							data-trail="panel.tab"
							aria-selected={ui.tab === id}
							aria-controls="customization-panel"
							aria-disabled={off || undefined}
							aria-describedby={[off && 'moves-tab-note', work && `tab-work-${work}`]
								.filter(Boolean)
								.join(' ') || undefined}
							data-activity={work}
							title={off ? displayMessage(movesOff) : undefined}
							tabindex={ui.tab === id || off ? 0 : -1}
							onclick={() => {
								if (off) toast(movesOff);
								else panel(id);
							}}><span class="bu-tab-label">{t(label)}</span></button
						>{/each}
				</div>
				<span class="sr" id="moves-tab-note">{displayMessage(movesOff)}</span>
				<span hidden id="tab-work-busy">{t('experience.tabWorkRunning')}</span>
				<span hidden id="tab-work-stopped">{t('experience.tabWorkAttention')}</span>
			{/snippet}
			<PhonePanel {wardrobeScroll} {mockupAvailable} {hideEquippedForTryOn} />
		</StageSidebar>
	{/if}
	{#if creating && experience.creation && !restoringCharacter}
		<!-- The Studio's panel box with a creation flow in it. It cannot close: no toggle, handle or swipe. The Studio's
			     panel stays mounted (hidden) under it, so its tab and scroll are as they were on return. Opening a flow again
			     (an import's Make new) starts it afresh. -->
		<StageSidebar kind="creation">
			{#key experience.creation}<Lazy
					load={creationFlows[experience.creation.flow]}
					sheet={false}
					onLoadError={leaveCreation}
					ready={creationReady}
					pending={creationLoading}
					compact={compactCreation}
				/>{/key}
		</StageSidebar>
	{/if}
	{#if doc.error && experience.screen === 'characters'}
		<p class="experience-error" role="alert">{displayNestedMessage(doc.error)}</p>
	{/if}
</div>

{#snippet creationLoading()}<StageLoading />{/snippet}

{#snippet mountButton(comparisonMode: boolean)}
	<button
		class="bu-action mount-toggle"
		class:playback-mount={!comparisonMode}
		data-trail="playback.mount"
		data-variant="quiet"
		aria-label={t('toolbar.mountSettings')}
		aria-haspopup="dialog"
		aria-keyshortcuts="F"
		data-active={ridden || undefined}
		title={hoverPointer.current
			? t('liveViews.withShortcut', { action: mountTitle, key: 'F' })
			: mountTitle}
		onclick={() => openSettings('mount')}><PawPrint size={16} aria-hidden="true" /></button
	>
{/snippet}

<style>
	.comparison-bar {
		flex-wrap: nowrap;
	}
	.comparison-bar > .playback-sep {
		flex: none;
	}
	.comparison-details {
		display: grid;
		min-width: 0;
		flex: 1 1 180px;
		padding-inline: 4px;
		text-align: start;
		line-height: 1.2;
	}
	.comparison-details > * {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pending-character > .character-thumbnail {
		width: 64px;
		flex: none;
	}
	.pending-character > span:last-child {
		flex: 1;
		padding-block: 4px;
	}
	.pending-character-status {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.character-row:has(.character-sizes) > span:last-child {
		line-height: 1.1;
	}
	.character-row > span > .character-sizes {
		display: flex;
		flex-wrap: wrap;
		flex-shrink: 0;
		column-gap: 4px;
	}
	.source-cycle {
		position: absolute;
		top: calc(var(--stage-top) + 4px);
		right: calc(var(--stage-right) + var(--edge));
		z-index: 2;
	}
	/* Leave the zoom bar its 50px row and 8px on either side, as in WorldStage's compact clearance. */
	.scene-zoom-controls ~ .source-cycle {
		top: calc(var(--stage-top) + 66px);
	}
	.source-cycle :global(button) {
		min-width: 44px;
		min-height: 44px;
	}
	.workspace-banner.override-label {
		right: auto;
		left: calc(var(--stage-left) + var(--edge));
		max-width: calc(100% - var(--stage-left) - var(--stage-right) - 100px);
	}
	.workspace-banner {
		position: absolute;
		z-index: 6;
		top: calc(var(--stage-top) + 8px);
		right: calc(var(--stage-right) + var(--edge));
		padding: 4px 10px;
		font-size: var(--fs-sm);
		pointer-events: none;
	}
</style>
