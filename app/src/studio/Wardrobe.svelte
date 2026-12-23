<script lang="ts" module>
	import { SvelteMap } from 'svelte/reactivity';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	// Survives tab switches (the list unmounts) so returning to Wardrobe keeps the reader's place, for the same character
	// and only while no other view has picked a different category meanwhile.
	let memory: { id: string; open: number; group: string; scroll: number } | null = null;
	// Keep placements across Wardrobe tab switches, for this Studio session.
	const tileOrders = new SvelteMap<string, ReadonlyMap<string, number>>();
</script>

<script lang="ts">
	import { formatNumber, formatPercent, getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import { message, type Message } from '../lib/message.ts';
	// One continuous list of every equipment category with sticky headers, and a slot rail that follows and drives it.
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { boundCarriedFit, unresolvedFittingScopes } from '../lib/frames/body-fit-record.ts';
	import { equipped, handSide, hiddenSlots, twoHanded } from '../lib/compose/compose.ts';
	import { experience } from './experience/state.svelte.ts';
	import { gearFeedback } from './experience/gearFeedback.ts';
	import { edgeFade, scrollToTop, stickyFade, Ring } from '@shilo/bronze-ui/svelte';
	import { scrollToSection, sectionInView, stickyTopOf } from './sectionScroll.ts';
	import {
		HEALTH_LABEL,
		healthOf,
		missingFramesNote,
		notShownIn,
		shownMissingNote,
		unfitText
	} from './model.ts';
	import { itemKey } from '../lib/equipment/copy.ts';
	import { outfitOnlyItem } from '../lib/equipment/outfit-items.ts';
	import { matchesSearch } from '../lib/search/match.ts';
	import { ownedItemKeys, type SharedItem } from '../lib/equipment/shared.ts';
	import TileMarks, { sortMarks, type Mark } from './TileMarks.svelte';
	import type { CellKey, Item, Manifest } from '../lib/store/manifest.ts';
	import {
		categories,
		shownCategories,
		slotBusyMessage,
		slotDef,
		slotLabelMessage,
		slotUseMessages
	} from './slots.ts';
	import { slotDrag } from './slotDrag.ts';
	import { displayNestedMessage } from './nestedMessage.ts';
	import { sharedItemsHidden } from './wardrobeVisibility.svelte.ts';
	import { createFavoriteSearch } from './searchVisibility.svelte.ts';
	import { contextMenu } from '../lib/input/contextMenu.ts';
	import {
		ui,
		activeStoredProject,
		bodyEditorEnabled,
		doc,
		store,
		view,
		gens,
		wear,
		wearDraft,
		clearSlots,
		genOf,
		genProgress,
		openNewItem,
		openImport,
		randomize,
		randomizeGroup,
		groupRandomChoices,
		shared,
		sharedKey,
		addShared,
		previewShared,
		sharedPreviews,
		trashItem,
		trashWardrobeSelection,
		itemSlotTargets,
		moveItemToSlot,
		busySlots,
		slotUseHere,
		moveSlot,
		hideSlot,
		showSlot,
		showSlotAt,
		toast,
		isDemo,
		pendingMoves,
		characterItemJobs
	} from './state.svelte.ts';
	import { displayMove } from './displayMove.ts';
	import { extendable } from './movePricing.ts';
	import { hasOtherWays } from './itemFitLabels.ts';
	import { queue } from '../lib/pixellab/queue.ts';
	import { app } from '../lib/app.svelte.ts';
	import { draftActivity, tryOnActivity } from './activityStatus.svelte.ts';
	import { generationStatus } from './generationStatus.ts';
	import { appearanceStatus } from './appearanceStatus.ts';
	import type { AppearanceAttempt } from './appearanceEdit.ts';
	import { openAppearance, openGenerationReview } from './state.svelte.ts';
	import { listSpacerHeight, watchListSpacer } from './listSpacer.ts';
	import Thumb from './Thumb.svelte';
	import VariationMockup from './VariationMockup.svelte';
	import VariationFolderMockup from './VariationFolderMockup.svelte';
	import type { FolderStyle } from './variationMockup.svelte.ts';
	import Sprite from './Sprite.svelte';
	import GroupIcon from './GroupIcon.svelte';
	import { SLOT_ICON_SIZES } from './slotIcons.ts';
	import SharedThumb from './SharedThumb.svelte';
	import { croppedThumbnail } from './experience/thumbnails.svelte.ts';
	import ItemMenu from './ItemMenu.svelte';
	import ItemTileFrame from './ItemTileFrame.svelte';
	import ItemTileMore from './ItemTileMore.svelte';
	import ItemChoiceMenu from './ItemChoiceMenu.svelte';
	import {
		activeItemVariationComparison,
		draftCount,
		itemVariationBatches,
		itemVariationSaving,
		canBulkKeepLook,
		keepItemVariations
	} from './itemVariations.svelte.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import TileEditBar from './TileEditBar.svelte';
	import TileSelectionMark from './TileSelectionMark.svelte';
	import { TileSelection } from './tileSelection.svelte.ts';
	import ListSearch from './ListSearch.svelte';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import ItemDrafts from './ItemDrafts.svelte';
	import {
		itemSuccessor,
		popoverFocus,
		replaceOpeners,
		visibleInViewport
	} from './experience/focus.ts';
	import {
		focusTile,
		revealTile,
		singleEnter,
		tileButtons,
		tileFocus
	} from './experience/tileFocus.ts';
	import type { ItemFavorites } from './itemFavorites.svelte.ts';
	import {
		ArrowDown,
		ArrowUp,
		Ban,
		Briefcase,
		Check,
		ChevronRight,
		CircleAlert,
		CopyPlus,
		EllipsisVertical,
		Eye,
		EyeOff,
		GripVertical,
		Import,
		ListChecks,
		Pencil,
		PersonStanding,
		Plus,
		RotateCcw,
		Shuffle
	} from './icons.ts';

	const artSize = 78;
	const outcomeFormatters = { render: displayNestedMessage, formatNumber };
	let {
		initialScroll,
		favorites,
		hideEquippedForTryOn,
		fitting = false,
		closeFitting,
		folderTreatment
	}: {
		initialScroll?: number;
		favorites: ItemFavorites;
		hideEquippedForTryOn: boolean;
		fitting?: boolean;
		closeFitting?: () => void;
		folderTreatment?: FolderStyle;
	} = $props();
	const m = $derived(store.project?.manifest);
	const bodyFitting = $derived(
		bodyEditorEnabled() ? activeStoredProject()?.bodyFitting : undefined
	);
	const tryingOn = $derived(ui.tryOnCharacter === doc.id);
	const overviewLabel = $derived(t(tryingOn ? 'experience.tabShop' : 'wardrobe.equippedTitle'));
	const tryOnPreview = $derived(tryingOn ? activeItemVariationComparison() : undefined);
	const tryOnItem = $derived(
		tryOnPreview?.project.manifest.items.find((item) => item.id === tryOnPreview.item)
	);
	const equippedCount = $derived(
		m ? equipped(m, doc.items).filter((item) => item.id !== m.rig.baseItem).length : 0
	);
	const overviewStatus = $derived(
		tryingOn
			? tryOnItem && t('itemDrafts.tryingOnName', { name: tryOnItem.name })
			: equippedCount
				? t('wardrobe.wornCount', { count: equippedCount, n: formatNumber(equippedCount) })
				: undefined
	);
	let shop = $state<ReturnType<typeof ItemDrafts>>();
	const tryOnHeader = $derived(shop?.headerState());
	let overviewMenu = $state<HTMLElement>();
	let overviewSource = $state<HTMLElement | null>(null);
	let slotSource = $state<HTMLElement | null>(null);
	let overviewMenuOpen = $state(false);
	const closeOverviewMenu = () => overviewMenu?.hidePopover();
	function shuffleOverview(withColors: boolean) {
		if (tryingOn) void shop?.shuffleLook(withColors);
		else randomize(withColors);
	}
	$effect(() => {
		// These can change from shortcuts or other Studio panels without a click outside the menu.
		void doc.id;
		void tryingOn;
		void searching;
		untrack(closeOverviewMenu);
	});
	let overviewHeight = $state(0);
	function overviewKeys(node: HTMLElement) {
		const keydown = (event: KeyboardEvent) => shop?.handleEscape(event);
		node.addEventListener('keydown', keydown);
		return () => node.removeEventListener('keydown', keydown);
	}

	function editEscape(event: KeyboardEvent) {
		if (
			event.key !== 'Escape' ||
			event.defaultPrevented ||
			event.repeat ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			document.fullscreenElement ||
			ui.sheet ||
			document.querySelector('dialog:modal, :popover-open') ||
			(event.target instanceof HTMLElement &&
				event.target.closest('input, textarea, select, [contenteditable]'))
		)
			return;
		if (!edit.active) return;
		if (tryingOn && event.target instanceof Element && event.target.closest('.equipped-section'))
			shop?.handleEscape(event);
		event.preventDefault();
	}

	const formatList = (parts: string[]) =>
		intl('ListFormat', { type: 'unit' }, getLocale()).format(parts);
	let list = $state<HTMLElement>();
	let rail = $state<HTMLElement>();
	let query = $state('');
	const favoritesOnly = $derived.by(() => searchVisibility.active);
	let spacer = $state(0);
	const lastWardrobeSection = (scroller: HTMLElement) =>
		scroller.querySelector<HTMLElement>('.not-shown') ??
		scroller.querySelector<HTMLElement>('section[data-group]:last-of-type');
	let notShownCurrent = $state(false);
	/** Equipped, above the first slot, is what the list shows at its top: its rail entry is current until a slot is. */
	let equippedCurrent = $state(false);
	// The group the list itself last reported; any other change to ui.group came from elsewhere and scrolls to it.
	// Mount decides the first position (restore or show), so neither effect below acts on the initial values.
	let reported = untrack(() => ui.group);
	let reportedOpen = untrack(() => ui.wardrobeOpenRevision);
	let suppressSpy = false,
		spyFrame = 0;
	// The tile last brought into view, so a selection is revealed once (when it changes or its tile first appears).
	let revealed = untrack(() => ({ open: ui.wardrobeOpenRevision, key: ui.selected }));
	let menuFor = $state(''),
		menuOpen = $state(false);
	const seen = new SvelteSet<string>();
	const hidden = $derived(m ? hiddenSlots(m, equipped(m, doc.items)) : new Set<string>());
	/** Status words for a saved item: warnings (needs a look, made for another body, missing frames) and whether another
	 * worn item hides it. */
	function statusOf(it: NonNullable<typeof m>['items'][number]) {
		const carried = m && bodyFitting && boundCarriedFit(m, bodyFitting, it);
		const h = m ? healthOf(m, carried ? { ...it, baseHash: m.rig.baseHash } : it) : 'demo';
		return {
			fitting: !!(
				m &&
				bodyFitting &&
				carried &&
				unresolvedFittingScopes(m, bodyFitting, it).length
			),
			look: h === 'look' || h === 'stale' ? displayMessage(HEALTH_LABEL[h]) : '',
			unfit:
				h === 'unfitted' && m
					? unfitText(
							m,
							it.copiedFrom?.name ?? t('studioModel.anotherCharacter'),
							it.unfitted ?? [],
							t
						)
					: '',
			missing: store.project ? displayMessage(shownMissingNote(store.project, it)) : '',
			hidden: doc.items[it.slot] === it.id && hidden.has(it.slot),
			// Worn, but the move Preview shows has no frame of it in any view: its tile is pressed while the stage shows
			// nothing, and a tap to bring it back would take it off.
			unseen: view.items[it.slot] === it.id && offMove(it)
		};
	}
	/** Preview's move has no frame of the item in any view, so the stage would not show it there: its tile dims, worn
	 * or not, so a move's usable items can be scanned at a glance. */
	const offMove = (it: NonNullable<typeof m>['items'][number]) =>
		!!store.project && experience.mode === 'preview' && notShownIn(store.project, it, ui.anim);
	let choice = $state<ItemChoiceMenu>(),
		choiceFor = $state(''),
		choiceOpen = $state(false);
	/** A tile dimmed because Preview's move or State has no frame of its item (worn or not) opens a menu to draw it there
	 *  or wear it, instead of wearing it at once; copies without their own design, the demo and items already queued for
	 *  it keep the direct tap. */
	const choosable = (it: NonNullable<typeof m>['items'][number]) =>
		!!m &&
		!isDemo() &&
		!!extendable(m, it.id) &&
		!pendingMoves(doc.id, it.id).some((spec) => spec.id === ui.anim);
	/** Pricing runs only on the tap (it is too slow for every render): no offer here (no joints for this move) wears.
	 *  `around` runs the wear, now or from the menu's Wear row (the Equipped picker keeps the list in place). */
	function tapDimmed(
		it: NonNullable<typeof m>['items'][number],
		tile: HTMLElement,
		around: (change: () => void) => void = (change) => change()
	) {
		if (
			m &&
			hasOtherWays(m, [it.id], ui.anim, {
				images: store.project?.images,
				record: activeStoredProject()
			})
		)
			choice?.show(it.id, tile, around);
		else around(() => wear(it.id));
	}
	/** Items being drawn on a saved move or State: their tiles show a ring and the share done (the one drawing now) or Queued. */
	const itemJobs = $derived(characterItemJobs(doc.id, $queue.jobs));
	const jobOf = (id: string) =>
		itemJobs.find((job) => job.item === id && job.status === 'drawing') ??
		itemJobs.find((job) => job.item === id);
	const wornMark: Mark = $derived({
		kind: 'worn',
		label: t('wardrobe.wearing'),
		text: t('wardrobe.wearingNote')
	});
	const unfitMark = (text: string): Mark => ({
		kind: 'unfitted',
		label: t('wardrobe.notFitted'),
		text
	});
	/** Moves an item has no art for here (it hides in them once worn). */
	const missingMark = (missing: string): Mark | false =>
		!!missing && {
			kind: 'missing',
			label: missing,
			text: t('wardrobe.missingNote', { coverage: missing })
		};
	/** Every corner icon an own item's tile shows, each with the words its tooltip and ⋮ menu give. */
	function marksOf(it: NonNullable<typeof m>['items'][number]): Mark[] {
		const st = statusOf(it);
		const from = it.copiedFrom?.name;
		const worn = view.items[it.slot] === it.id;
		const hiddenForTryOn = worn && hideEquippedForTryOn;
		return sortMarks([
			worn && wornMark,
			favorites.has(it.id) && {
				kind: 'favorite',
				label: t('wardrobe.favorite'),
				text: t('wardrobe.favorite')
			},
			!!from && {
				kind: 'copied',
				label: t('wardrobe.copiedFrom', { from }),
				text: t('wardrobe.copiedFree', { from })
			},
			!!st.unfit && unfitMark(st.unfit),
			(st.fitting || !!st.look) && {
				kind: 'check',
				label: formatList(
					[st.fitting ? t('imageEditor.fitting.pending') : '', st.look].filter(Boolean)
				),
				text: [
					st.fitting ? t('wardrobe.statusNote', { status: t('imageEditor.fitting.pending') }) : '',
					st.fitting ? t('imageEditor.fitting.detail') : '',
					st.look ? t('wardrobe.statusNote', { status: st.look }) : ''
				]
					.filter(Boolean)
					.join(' ')
			},
			missingMark(st.missing),
			hiddenForTryOn
				? {
						kind: 'hidden',
						label: t('wardrobe.hiddenForTryOn'),
						text: t('wardrobe.hiddenForTryOn')
					}
				: st.hidden
					? {
							kind: 'hidden',
							label: t('itemPane.hiddenByAnotherItem'),
							text: t('wardrobe.hiddenNote')
						}
					: st.unseen && {
							kind: 'hidden',
							label: t('wardrobe.notShownInMove'),
							text: t('wardrobe.notShownInMoveNote')
						},
			!!m &&
				twoHanded(m, it) && {
					kind: 'twoHanded',
					label: t('itemMenu.twoHanded'),
					text: t('wardrobe.twoHandedNote')
				}
		]);
	}
	/** An accessible tile name: the item, then what its icons say (a worn tile says so with aria-pressed), then any
	 * status shown only by dimming. */
	const tileName = (name: string, marks: Mark[], ...extra: (string | undefined)[]) =>
		formatList([
			name,
			...[
				...marks.filter((mark) => mark.kind !== 'worn').map((mark) => mark.label),
				...extra.filter((text): text is string => !!text)
			].map((label) => (getLocale() === 'en' ? label[0].toLowerCase() + label.slice(1) : label))
		]);
	async function toggleFavorite(id: string) {
		const land = favoritesOnly && favorites.has(id) ? itemSuccessor(id) : undefined;
		if (favorites.toggle(id)) await land?.();
	}
	const menuItem = $derived(m?.items.find((i) => i.id === menuFor));
	const sharedHidden = $derived(sharedItemsHidden(doc.id));
	// The manifest can publish a saved copy before the background offer list catches up.
	const ownedKeys = $derived(ownedItemKeys(doc.id, m ?? null));
	const visibleShared = $derived.by(() => {
		const active = Object.values(sharedPreviews.slots).map(({ entry }) => entry);
		const offers = sharedHidden
			? []
			: shared.items.filter((x) => !ownedKeys.has(itemKey(x.item, x.sourceId)));
		const byKey = new Map(active.map((entry) => [sharedKey(entry), entry]));
		const visible = offers.map((entry) => {
			const key = sharedKey(entry),
				worn = byKey.get(key);
			byKey.delete(key);
			return worn ?? entry;
		});
		return [...visible, ...byKey.values()];
	});
	function isPreviewing(entry: SharedItem) {
		const preview = sharedPreviews.slots[entry.item.slot];
		return !!preview && sharedKey(preview.entry) === sharedKey(entry);
	}
	const menuShared = $derived(visibleShared.find((x) => sharedKey(x) === menuFor));
	const menuGeneration = $derived(genOf(menuFor));
	// A menu whose generation or shared item is gone (finished, or added from another tab) closes rather than stay empty.
	$effect(() => {
		if (
			menuOpen &&
			((menuFor.startsWith('gen:') && !menuGeneration) ||
				(menuFor.startsWith('shared:') && !menuShared))
		)
			document.getElementById('item-menu')?.hidePopover();
	});
	let now = $state(Date.now());
	onMount(() => {
		const timer = window.setInterval(() => (now = Date.now()), 15_000);
		return () => window.clearInterval(timer);
	});
	function openMenu(wrap: HTMLElement) {
		const more = wrap.querySelector<HTMLButtonElement>('.tile-more');
		if (!more) return;
		document.getElementById('item-menu')?.hidePopover();
		// A click runs the same path as the ⋮ itself, so the popover anchors to it and focus returns there.
		more.focus({ preventScroll: true });
		more.click();
	}

	const making = $derived(
		new Set(gens.filter((x) => x.draft.rigId === doc.id).map((x) => itemKey(x.input)))
	);
	/** The hand a category holds with, from its own definition (a built-in that holds nothing yet uses its default). */
	const sideOf = (key: string) => {
		const def = m && slotDef(m, key);
		return def ? handSide({ slots: [def] } as Manifest, key) : undefined;
	};
	const own = $derived(
		(m ? shownCategories(m, busySlots(m)) : []).map((c) => {
			const key = c.key,
				side = sideOf(key);
			const items = m ? m.items.filter((i) => i.slot === key && !outfitOnlyItem(i)) : [];
			const pending = gens.filter((x) => x.draft.rigId === doc.id && x.input.slot === key);
			const others = visibleShared.filter(
				(x) => x.item.slot === key && (x.fit !== 'remake' || !making.has(itemKey(x.item)))
			);
			return {
				key,
				label: displayMessage(slotLabelMessage(m, key)),
				items,
				pending,
				others,
				worn: !!view.items[key],
				// a two-handed item worn in the other hand holds this one too
				holder:
					m && side
						? m.items.find(
								(i) =>
									view.items[i.slot] === i.id &&
									!!sideOf(i.slot) &&
									sideOf(i.slot) !== side &&
									twoHanded(m, i)
							)
						: undefined,
				fromOthers: ''
			};
		})
	);
	/** Other characters' items in their own categories this character doesn't have: listed under the source's name, so they
	 *  can be worn. Wearing one adds the category here (copySlotPlan); until then it is not part of this character. */
	const fromOthers = $derived.by(() => {
		if (!m) return [];
		const known = new Set(categories(m).map((c) => c.key));
		const groups: Record<string, SharedItem[]> = {};
		for (const x of visibleShared) {
			if (known.has(x.item.slot) || x.item.slot === 'body') continue;
			// One that can't be worn here would only offer making it, in a category this character doesn't have.
			if (x.fit === 'remake') continue;
			(groups[x.item.slot] ??= []).push(x);
		}
		return Object.entries(groups).map(([key, others]) => {
			const names = [...new Set(others.map((x) => x.sourceName))];
			return {
				key,
				label: displayMessage(slotLabelMessage(others[0].source, key)),
				items: [] as Item[],
				pending: [] as typeof gens,
				others,
				worn: !!view.items[key],
				choices: 0,
				holder: undefined as Item | undefined,
				fromOthers: t('wardrobe.fromOthers', { sources: formatList(names), name: m.name })
			};
		});
	});
	const sections = $derived([...own, ...fromOthers]);
	/** Slots with something on, drafts included: what the Equipped reset takes off in one Undo step. */
	const wornSlots = $derived(sections.filter((s) => s.worn).map((s) => s.key));
	const lookCount = $derived(
		itemVariationBatches().reduce((sum, batch) => sum + batch.candidates.length, 0)
	);
	const overviewCountWidth = $derived(
		Math.max(2, formatNumber(Math.max(wornSlots.length, lookCount)).length) + 'ch'
	);
	/** What a slot wears now, for its Equipped cell, including shared previews from the stage view. */
	function wornIn(key: string) {
		const draft = doc.drafts[key];
		if (draft) {
			const result = store.results[draft];
			const frame = result?.thumbnail;
			return {
				name: gens.find((g) => g.draft.spec.id === draft)?.input.name ?? '',
				project: result?.preview,
				item: result?.preview?.manifest.items.find((it) => it.id === draft),
				thumbnail: frame ? croppedThumbnail(frame) : null
			};
		}
		const item = view.project?.manifest.items.find((i) => i.id === view.items[key]);
		return item ? { name: item.name, project: view.project, item, thumbnail: null } : null;
	}
	const uid = $props.id();
	const equippedTitle = `${uid}-equipped`;
	const tryOnTitle = `${uid}-try-on`;
	const tryOnWork = $derived(tryOnActivity());
	/** What a work dot in this panel tells a screen reader. */
	const workNote = (work: 'busy' | 'stopped') => `${uid}-work-${work}`;
	const overviewStatusId = `${uid}-overview-status`;
	const overviewPanel = `${uid}-overview`;
	const overviewMenuId = `${uid}-overview-menu`;
	const keyboardHint = `${uid}-wardrobe-keys`;
	let equippedGrid = $state<HTMLElement>();
	let equippedFocus = $state('');
	const canBrowseSlot = (key: string) => pickerSections.some((section) => section.key === key);
	const equippedEntry = $derived.by(() => {
		// Edit disables slots with nothing to select, and a disabled slot cannot be the grid's Tab stop.
		const open = own.filter((slot) => canBrowseSlot(slot.key));
		return open.find((slot) => slot.key === equippedFocus) ?? open[0];
	});
	let equippedColumns = $state(1);
	function measureEquipped(grid: HTMLElement) {
		const update = () => {
			// The resolved auto-fill tracks include their pixel widths. Use those exact tracks for the accessible rows.
			const tracks = getComputedStyle(grid).gridTemplateColumns;
			if (tracks && tracks !== 'none') equippedColumns = tracks.trim().split(/\s+/).length;
		};
		const observer = new ResizeObserver(update);
		observer.observe(grid);
		update();
		return () => observer.disconnect();
	}
	const equippedRows = $derived(
		Array.from({ length: Math.ceil(own.length / equippedColumns) }, (_, row) =>
			own.slice(row * equippedColumns, (row + 1) * equippedColumns)
		)
	);
	$effect.pre(() => {
		void equippedRows;
		const grid = equippedGrid;
		const focused = document.activeElement;
		if (!(focused instanceof HTMLButtonElement) || !grid?.contains(focused)) return;
		const slot = focused.dataset.equippedSlot;
		void tick().then(() => {
			// A resize or slot edit can move the button to a different rendered row.
			if (document.activeElement !== document.body || !grid.isConnected || grid.inert) return;
			const target =
				tileButtons(grid).find((button) => button.dataset.equippedSlot === slot) ??
				grid.querySelector<HTMLButtonElement>('button[tabindex="0"]');
			if (target) focusTile(target);
			else
				grid
					.closest('section')
					?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')
					?.focus();
		});
	});
	$effect(() => {
		void equippedRows;
		const grid = equippedGrid;
		if (!grid) return;
		// The slot picker and a dimmed item's menu hang from a slot, which may now be another element.
		replaceOpeners((opener) => {
			const slot = opener.dataset.equippedSlot;
			const cell =
				slot && grid.querySelector<HTMLElement>(`[data-equipped-slot="${CSS.escape(slot)}"]`);
			if (cell) revealTile(cell);
			return cell || null;
		});
	});
	let picker = $state<HTMLElement>();
	let pickerFor = $state(''),
		pickerProject = $state(''),
		pickerOpen = $state(false);
	const closePicker = () => picker?.hidePopover();
	function pickerFocusTarget() {
		return (
			picker?.querySelector<HTMLElement>(
				edit.active ? '[aria-checked="true"]:enabled' : '[aria-pressed="true"]'
			) ?? picker?.querySelector<HTMLElement>('button:enabled')
		);
	}
	/** The picker's tile grid is as wide as the list's, so its tiles are the same size; it follows a resize while open. */
	const fitPicker = () => {
		const grid = list?.querySelector<HTMLElement>('section[data-own] .slot-tiles');
		if (grid) picker?.style.setProperty('--picker-tiles', `${grid.clientWidth}px`);
	};
	$effect(() => {
		if (!pickerOpen || !list) return;
		const observer = new ResizeObserver(fitPicker);
		observer.observe(list);
		return () => observer.disconnect();
	});
	/** A change made from the picker is shown in place: the selection it makes is not revealed in the list below. Only that
	 *  change's own selection is spared (tick resolves once the reveal effect has seen it). */
	let inPlace = false;
	function keepInPlace(change: () => void) {
		const active = document.activeElement;
		const focused = picker?.contains(active) ? active : null;
		inPlace = true;
		change();
		// The open picker marks its current slot. Do not leave a timed wear mark behind on dismissal.
		gearFeedback.clear();
		void tick().then(() => {
			inPlace = false;
			if (
				focused &&
				!focused.isConnected &&
				document.activeElement === document.body &&
				picker?.matches(':popover-open')
			)
				pickerFocusTarget()?.focus({ preventScroll: true });
		});
	}
	/** Anchor a dimmed item's choices to its tile so the native popover nests inside the picker. */
	function pick(it: Item, tile: HTMLElement, chooses: boolean) {
		if (chooses) {
			tile.focus({ preventScroll: true });
			tapDimmed(it, tile, keepInPlace);
		} else keepInPlace(() => wear(it.id));
	}

	type Section = (typeof sections)[number];
	const sectionHasGear = (s: Section) =>
		s.items.length > 0 || s.pending.length > 0 || s.others.length > 0 || s.worn;
	const wardrobeKey = (key: string) => JSON.stringify([doc.id, key]);
	const offerTileKey = (item: Item, sourceId: string) => 'offer:' + itemKey(item, sourceId);
	/** Edited copies still being made or waiting for a review, by the item they come from. */
	const itemCopies = $derived(
		new Map(
			store.projects
				.find(({ id }) => id === doc.id)
				?.copies?.flatMap((attempt) =>
					attempt.target.itemId ? [[attempt.target.itemId, attempt] as const] : []
				)
		)
	);
	function tilesFor(section: Section) {
		const order = tileOrders.get(wardrobeKey(section.key));
		const items = section.items.flatMap((item) => {
			const offer = item.copiedFrom && offerTileKey(item, doc.id);
			const key = 'own:' + item.id;
			const position = offer && order?.has(offer) && !order.has(key) ? offer : key;
			const attempt = itemCopies.get(item.id);
			return [
				{ kind: 'own' as const, key, position, item },
				...(attempt
					? [{ kind: 'copy' as const, key: 'copy:' + attempt.id, position, item, attempt }]
					: [])
			];
		});
		const drafts = section.pending.map((gen) => {
			const key = 'draft:' + gen.draft.spec.id;
			return { kind: 'draft' as const, key, position: key, gen };
		});
		const offers = section.others.map((entry) => ({
			kind: 'shared' as const,
			key: sharedKey(entry),
			position: offerTileKey(entry.item, entry.sourceId),
			entry
		}));
		const tiles = [...items, ...drafts, ...offers];
		if (order)
			tiles.sort(
				(a, b) => (order.get(a.position) ?? order.size) - (order.get(b.position) ?? order.size)
			);
		return tiles;
	}
	let sharedMenuOpener: HTMLButtonElement | undefined;
	// A saved copy takes over its offer's position and starts with its visible artwork already enabled.
	async function keepShared(entry: SharedItem) {
		if (shared.adding) return;
		const opener = sharedMenuOpener;
		const fromPicker = opener && picker?.contains(opener);
		if (fromPicker && pickerOpen) {
			closePicker();
			list
				?.querySelector<HTMLElement>(`[data-equipped-slot="${CSS.escape(entry.item.slot)}"]`)
				?.focus({ preventScroll: true });
		}
		const section = sections.find((s) => s.key === entry.item.slot);
		if (section && !isDemo())
			tileOrders.set(
				wardrobeKey(section.key),
				// An item and its edited copy share one position.
				new Map(
					[...new Set(tilesFor(section).map((tile) => tile.position))].map((at, i) => [at, i])
				)
			);
		const item = await addShared(entry);
		if (!item || fromPicker || !opener) return;
		await tick();
		if (!opener.isConnected && document.activeElement === document.body)
			list?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(item.id)}"]`)?.focus({
				preventScroll: true
			});
	}
	/** This character's slots Wardrobe doesn't show, listed under Not shown at the bottom. */
	const notShown = $derived(
		m
			? categories(m)
					.filter((c) => !own.some((s) => s.key === c.key))
					.map((c) => ({ ...c, label: displayMessage(slotLabelMessage(m, c.key)) }))
			: []
	);
	/** Search and Favorites narrow the same list and rail without changing their order. */
	const searching = $derived(query.trim() !== '');
	const edit = new TileSelection();
	const focusAfterEdit = () =>
		[
			list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'),
			rail?.querySelector<HTMLElement>('button[aria-current="true"]'),
			document.getElementById('customization-tab-wardrobe')
		].find(visibleInViewport);
	const editableItems = $derived(
		new Set(
			m?.items
				.filter(
					(item) =>
						item.id !== m?.rig.baseItem &&
						!outfitOnlyItem(item) &&
						!jobOf(item.id) &&
						!pendingMoves(doc.id, item.id).length &&
						!itemCopies.has(item.id)
				)
				.map((item) => item.id)
		)
	);
	const selectedBySlot = $derived.by(() => {
		const counts = new Map<string, number>();
		if (!edit.active || !edit.ids.size) return counts;
		for (const item of m?.items ?? []) {
			if (editableItems.has(item.id) && edit.ids.has(item.id))
				counts.set(item.slot, (counts.get(item.slot) ?? 0) + 1);
		}
		return counts;
	});
	const editableLooks = $derived.by(() => {
		const ids = new Map<string, string>();
		for (const batch of itemVariationBatches())
			for (const candidate of batch.candidates)
				if (candidate.discardable && !itemVariationSaving(candidate.id))
					ids.set(candidate.id, batch.id);
		return ids;
	});
	const keepableLooks = $derived.by(() => {
		const ready = new Map<string, string>();
		for (const batch of itemVariationBatches())
			for (const candidate of batch.candidates)
				if (canBulkKeepLook(candidate)) ready.set(candidate.id, batch.id);
		return ready;
	});
	let keeping = $state(false);
	async function keepLooks(ids: readonly string[]) {
		if (keeping) return;
		const looks = new Map(
			ids.flatMap((id) => {
				const batch = keepableLooks.get(id);
				return batch ? [[id, batch] as const] : [];
			})
		);
		if (!looks.size) return;
		const project = doc.id;
		keeping = true;
		try {
			const { kept, failures } = await keepItemVariations(looks);
			if (doc.id === project) for (const id of kept) edit.ids.delete(id);
			const added = kept.length
				? message('itemDrafts.added', {
						name: t('bulkEdit.itemCount', { count: kept.length, n: formatNumber(kept.length) })
					})
				: undefined;
			if (failures.length)
				toast(errorMessage(failures[0]), { title: added, tone: 'danger', error: failures[0] });
			else if (added) toast(added, { tone: 'success' });
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			keeping = false;
		}
	}

	const editable = $derived(new Set([...editableItems, ...editableLooks.keys()]));
	const worn = $derived(new Set(Object.values(view.items).filter((id): id is string => !!id)));
	let editProject = '';
	const editAnchorItem =
		'[data-trail="wardrobe.item"], .equipped-section :is([data-tile], [data-equipped-slot]), [data-show-slot]';
	let editScrollAnchor: HTMLElement | undefined;
	$effect(() => {
		if (edit.active && doc.id !== editProject) {
			editScrollAnchor = undefined;
			edit.end();
		}
	});
	function changeEditMode(change: () => void, source?: HTMLElement | null) {
		const scroller = list;
		const project = doc.id;
		const tab = tryingOn;
		let anchor: HTMLElement | undefined;
		let offset = 0;
		if (scroller?.scrollTop) {
			const viewport = scroller.getBoundingClientRect();
			const isVisible = (node: HTMLElement) => {
				const box = node.getBoundingClientRect();
				return (
					!node.closest('[inert]') &&
					box.height > 0 &&
					box.bottom > viewport.top &&
					box.top < viewport.bottom
				);
			};
			// Empty, New, and generation tiles leave the grid in Edit. Use a tile that survives
			// the switch, or the section itself when the viewport only shows a heading or empty row.
			anchor =
				source && scroller.contains(source) && isVisible(source)
					? source
					: (Array.from(scroller.querySelectorAll<HTMLElement>(editAnchorItem)).find(isVisible) ??
						Array.from(
							scroller.querySelectorAll<HTMLElement>(':scope > :is(.slot-section, .not-shown)')
						).find(isVisible));
			if (anchor) {
				const top = anchor.getBoundingClientRect().top - viewport.top;
				// If the visible rows disappear entirely, land on their heading instead of the next slot.
				offset = anchor.matches(editAnchorItem) ? top : Math.max(0, top);
			}
		}
		change();
		if (!scroller || !anchor) return;
		const element = anchor;
		const editing = edit.active;
		const stillCurrent = () =>
			list === scroller &&
			doc.id === project &&
			tryingOn === tab &&
			edit.active === editing &&
			scroller.contains(element);
		void tick().then(async () => {
			if (!stillCurrent()) return;
			const last = lastWardrobeSection(scroller);
			if (last) {
				const height = listSpacerHeight(scroller, last);
				if (spacer !== height) {
					// Update the bottom scroll limit before restoring an anchor near the end of the list.
					spacer = height;
					await tick();
					if (!stillCurrent()) return;
				}
			}
			const viewport = scroller.getBoundingClientRect();
			const bounds = element.getBoundingClientRect();
			// The toolbar shortens the list. Keep a touch target visible even if the old offset no longer fits.
			const visibleOffset = Math.min(
				offset,
				viewport.height - Math.min(44, bounds.height, viewport.height)
			);
			scroller.scrollTo({
				top: scroller.scrollTop + bounds.top - viewport.top - visibleOffset,
				behavior: 'instant'
			});
		});
		return element;
	}
	function beginEdit(opener: HTMLElement | null) {
		if (isDemo() || edit.active) return;
		closePicker();
		editProject = doc.id;
		const section = opener?.closest<HTMLElement>('section[data-group]');
		const tile = opener?.closest<HTMLElement>('.tile-wrap');
		const source =
			opener?.closest<HTMLElement>(editAnchorItem) ??
			tile?.querySelector<HTMLElement>(editAnchorItem) ??
			opener?.closest<HTMLElement>('.not-shown');
		editScrollAnchor = changeEditMode(
			() =>
				edit.start(() =>
					opener?.isConnected
						? opener
						: opener?.id
							? document.getElementById(opener.id)
							: (tile?.querySelector<HTMLElement>('.tile-more') ??
								section?.querySelector<HTMLElement>('.section-more'))
				),
			source
		);
	}
	async function trashSelected(ids: readonly string[]) {
		const looks = new Map<string, string[]>();
		const items = [];
		for (const id of ids) {
			const batch = editableLooks.get(id);
			if (!batch) items.push(id);
			else {
				const group = looks.get(batch) ?? [];
				group.push(id);
				looks.set(batch, group);
			}
		}
		await trashWardrobeSelection(items, looks);
	}
	function setQuery(value: string) {
		query = value;
		if (value.trim() && ui.tryOnCharacter === doc.id) ui.tryOnCharacter = '';
	}
	function createInCategory(key: string) {
		// Show the full list so the result can appear even if it does not match the filters.
		if (favoritesOnly) favorites.setOnly(false);
		setQuery('');
		openNewItem(key);
	}
	const favoriteTotal = $derived(
		own.reduce((count, s) => count + s.items.filter((it) => favorites.has(it.id)).length, 0)
	);
	const filteredSections = $derived.by(() => {
		if (!searching && !favoritesOnly) return sections;
		return sections
			.map((s) => {
				if (favoritesOnly)
					s = {
						...s,
						items: s.items.filter((it) => favorites.has(it.id)),
						pending: [],
						others: []
					};
				if (!searching) return s;
				// A category's own name keeps all of it, so typing "shirt" shows the whole Shirt category.
				if (matchesSearch([s.label], query)) return s;
				return {
					...s,
					items: s.items.filter((it) =>
						matchesSearch(
							[it.name, itemCopies.has(it.id) ? t('appearance.editedSuffix') : '', s.label],
							query
						)
					),
					pending: s.pending.filter((x) => matchesSearch([x.input.name, s.label], query)),
					others: s.others.filter((x) => matchesSearch([x.item.name, s.label, x.sourceName], query))
				};
			})
			.filter((s) => s.items.length + s.pending.length + s.others.length > 0);
	});
	// Select all reaches beyond Favorites, so the picker can still review those selections.
	const pickerSections = $derived(
		edit.active ? own.filter((s) => s.items.some((item) => editableItems.has(item.id))) : own
	);
	const pickerEntry = $derived(pickerSections.find((s) => s.key === pickerFor));
	$effect(() => {
		if (
			pickerOpen &&
			(!pickerEntry ||
				searching ||
				tryingOn ||
				doc.id !== pickerProject ||
				ui.sheet ||
				experience.creation)
		)
			closePicker();
	});
	const filteredNotShown = $derived(
		favoritesOnly
			? []
			: searching
				? notShown.filter((c) => matchesSearch([c.label], query))
				: notShown
	);
	const searchTotal = $derived(
		sections.reduce((n, s) => n + s.items.length + s.pending.length + s.others.length, 0)
	);
	const searchShown = $derived(
		filteredSections.reduce((n, s) => n + s.items.length + s.pending.length + s.others.length, 0)
	);
	// The summary counts Not shown as one row: a hidden slot can match a category word without being a searchable item.
	const summaryTotal = $derived(
		favoritesOnly ? favoriteTotal : searchTotal + (notShown.length ? 1 : 0)
	);
	const summaryShown = $derived(searchShown + (filteredNotShown.length ? 1 : 0));
	const searchVisibility = createFavoriteSearch({
		favorites: () => favorites,
		favoriteTotal: () => favoriteTotal,
		element: () => list,
		total: () => searchTotal,
		query: () => query,
		reserve: () => spacer,
		// Only Empty and New tiles: nothing to search, so never show the field even though the slots scroll.
		canSearch: () => searchTotal > 0
	});
	$effect(() => {
		// An item picked on the stage shows its tile even when the search or Favorites filter hides it.
		const key = ui.wardrobeUnfilter;
		if (!key) return;
		ui.wardrobeUnfilter = '';
		// The saved choice, not favoritesOnly: a panel still opening has no layout, so its filter reads as off.
		untrack(() => {
			if (favorites.only && !favorites.has(key)) favorites.setOnly(false);
		});
		void tick().then(() => {
			if (
				ui.selected === key &&
				searching &&
				!list?.querySelector(`[data-tile="${CSS.escape(key)}"]`)
			)
				setQuery('');
		});
	});
	// A query belongs to the character whose items it filters.
	$effect(() => {
		void doc.id;
		query = '';
	});
	/** Every corner icon another character's item shows here, each with the words its tooltip and ⋮ menu give. */
	function sharedMarks(x: SharedItem): Mark[] {
		if (!m) return [];
		const missing = x.fit === 'remake' ? '' : sharedMissing(x);
		return sortMarks([
			{
				kind: 'shared',
				label:
					x.fit === 'remake'
						? t('wardrobe.source', { from: x.sourceName })
						: t('wardrobe.sourceFree', { from: x.sourceName }),
				text: t('wardrobe.sourceNote', { from: x.sourceName })
			},
			x.fit === 'remake' && {
				kind: 'blocked',
				label: t('wardrobe.cannotWear'),
				text: t('wardrobe.cannotWearNote', { name: m.name })
			},
			x.fit === 'unfitted' && unfitMark(unfitText(m, x.sourceName, x.notes ?? [], t)),
			x.fit === 'refit' && {
				kind: 'check',
				label: t('wardrobe.checkFit'),
				text: t('wardrobe.checkFitNote', { from: x.sourceName })
			},
			missingMark(missing),
			// A copy keeps the item's hand rule, so it is held as it would be here.
			twoHanded(m, x.item) && {
				kind: 'twoHanded',
				label: t('itemMenu.twoHanded'),
				text: t('wardrobe.twoHandedNote')
			}
		]);
	}
	/** Moves the item has no art for here, worded like an own item's missing frames (it hides in them once worn). */
	const sharedMissing = (x: SharedItem) =>
		m ? displayMessage(missingFramesNote(m, { ...x.item, coverage: x.cells as CellKey[] })) : '';
	const sectionId = (id: string) => `wardrobe-${id.replace(/\s+/g, '-').toLowerCase()}`;

	function remember() {
		if (list)
			memory = {
				id: doc.id,
				open: ui.wardrobeOpenRevision,
				group: ui.group,
				scroll: list.scrollTop
			};
	}
	function spy() {
		spyFrame = 0;
		// A small scroll can leave the same trigger under the mouse. Verify only
		// that trigger, never claim a different one exposed by scrolling.
		if (pointingAt && !pointingAt.matches(':hover')) pointingAt = undefined;
		if (list && focusedSlot) {
			const active = document.activeElement;
			const cell = active && equippedGrid?.contains(active) && active.getBoundingClientRect();
			if (
				!cell ||
				cell.bottom <= stickyTopOf(list) ||
				cell.top >= list.getBoundingClientRect().bottom
			)
				focusedSlot = '';
		}
		if (!list || suppressSpy) return;
		// A category is current once its section reaches the bottom of the sticky header.
		const current = sectionInView(
			list,
			list.querySelectorAll<HTMLElement>('[data-group]:not([hidden])'),
			(section) => section.dataset.group,
			sections[0]?.key ?? ui.group
		);
		const notShownSection = list.querySelector<HTMLElement>('.not-shown:not([hidden])');
		notShownCurrent =
			!!notShownSection && notShownSection.getBoundingClientRect().top <= stickyTopOf(list);
		const firstSlot = list.querySelector<HTMLElement>('section[data-group]:not([hidden])');
		equippedCurrent =
			!!list.querySelector('.equipped-section:not([hidden])') &&
			!!firstSlot &&
			firstSlot.getBoundingClientRect().top > stickyTopOf(list);
		if (current !== ui.group) {
			reported = current;
			ui.group = current;
		}
		remember();
	}
	const scrolled = () => (spyFrame ||= requestAnimationFrame(spy));
	let previousOrder = '';
	let restoreAnchor: { element: HTMLElement; top: number; key: string } | null = null;
	let revealReordered = '';
	$effect.pre(() => {
		const order = own.map((slot) => slot.key).join('\0');
		const changed = previousOrder && order !== previousOrder;
		previousOrder = order;
		const anchor = restoreAnchor;
		restoreAnchor = null;
		const moved = revealReordered;
		revealReordered = '';
		if (!changed || !list || (!moved && untrack(() => ui.group !== reported))) return;
		const top = list.scrollTop;
		void tick().then(() => {
			if (!list) return;
			const element = anchor?.element.isConnected
				? anchor.element
				: anchor &&
					list.querySelector<HTMLElement>(`[data-slot-button="${CSS.escape(anchor.key)}"]`);
			list.scrollTo({
				top:
					anchor && element
						? list.scrollTop + element.getBoundingClientRect().top - anchor.top
						: top,
				behavior: 'instant'
			});
			if (moved) {
				const button = list.querySelector<HTMLElement>(`[data-slot-button="${CSS.escape(moved)}"]`);
				const rect = button?.getBoundingClientRect();
				const box = list.getBoundingClientRect();
				if (rect && (rect.top < box.top || rect.bottom > box.bottom)) {
					void show(moved, true);
					button?.focus({ preventScroll: true });
				}
			}
			spy();
		});
	});
	/** `top`: the first slot rests at the very top of the list (opening a character), above it Equipped; any other request
	 *  for the first slot brings its own header to the top. */
	async function show(id: string, instant = false, top = false) {
		const section = list?.querySelector<HTMLElement>(`[data-group="${CSS.escape(id)}"]`);
		if (!list || !section) return;
		notShownCurrent = false;
		// Equipped stays current only where the list rests at its very top (a character just opened).
		equippedCurrent = top && id === sections[0]?.key && !!list.querySelector('.equipped-section');
		reported = id;
		ui.group = id;
		// Only opening a character rests the first slot at the very top, under Equipped; a jump to it lands at its header.
		const first = top && id === sections[0]?.key;
		if (instant) {
			void scrollToSection(list, section, { first, instant: true });
			remember();
			return;
		}
		// The spy stays off until the smooth scroll really ends, so passing categories never re-select the rail.
		suppressSpy = true;
		try {
			await scrollToSection(list, section, { first });
		} finally {
			suppressSpy = false;
			remember();
		}
	}
	/** Bring Equipped back to the top of the list, smoothly like a slot. */
	async function showEquipped(event: MouseEvent) {
		const section = list?.querySelector<HTMLElement>('.equipped-section');
		if (!list || !section) return;
		equippedCurrent = true;
		notShownCurrent = false;
		if (event.isTrusted && event.detail === 0) {
			list.scrollTop = 0;
			const target = tryingOn
				? section.querySelector<HTMLElement>('.shop:not([hidden]) button:not(:disabled)')
				: equippedGrid?.querySelector<HTMLElement>('button[tabindex="0"]');
			if (target?.matches('.item-tile')) focusTile(target);
			else
				(target ?? section.querySelector<HTMLElement>('[role=tab][aria-selected=true]'))?.focus();
			spy();
			return;
		}
		suppressSpy = true;
		try {
			await scrollToTop(list, section);
		} finally {
			suppressSpy = false;
			spy();
		}
	}
	$effect(() => {
		if (!tryingOn || !list) return;
		// The Adjust frame shortcut can open Try on while the list is looking at a lower category.
		const scroller = list;
		queueMicrotask(async () => {
			if (!tryingOn || list !== scroller) return;
			query = '';
			await tick();
			if (tryingOn && list === scroller) {
				scroller.scrollTop = 0;
				spy();
			}
		});
	});
	/** Bring a tile fully into view below its category's sticky header, focus ring included. */
	function reveal(key: string) {
		const tile = list?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(key)}"]`);
		if (!tile) return false;
		if (revealTile(tile)) remember();
		return true;
	}
	$effect(() => {
		// Another view (a missing-frames link, a new item, a review) picked a category: bring it to the top.
		const id = ui.group;
		const open = ui.wardrobeOpenRevision;
		if (id !== reported || open !== reportedOpen) {
			const opened = open !== reportedOpen;
			reportedOpen = open;
			void tick().then(() => show(id, true, opened));
		}
	});
	$effect(() => {
		// A selection made anywhere (a tile, Random, a new draft, a review) shows its whole tile once it exists.
		const key = ui.selected;
		const open = ui.wardrobeOpenRevision;
		void sections;
		if (slotMenuOpen) return;
		if (!key) {
			revealed = { open, key };
			return;
		}
		if (untrack(() => revealed.open === open && revealed.key === key)) return;
		if (inPlace) {
			revealed = { open, key };
			return;
		}
		void tick().then(() => {
			if (ui.wardrobeOpenRevision === open && ui.selected === key && reveal(key))
				revealed = { open, key };
		});
	});
	$effect(() => {
		// Keep the current slot visible in a rail that scrolls.
		const id = ui.group;
		rail
			?.querySelector(
				notShownCurrent
					? '[data-not-shown]'
					: equippedCurrent
						? '[data-rail-equipped]'
						: `[data-rail="${CSS.escape(id)}"]`
			)
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
	$effect(() => {
		void sections;
		// The list's last element changes with a query too, so the spacer follows the rows on screen.
		void filteredSections;
		void notShown.length;
		void filteredNotShown.length;
		void notShownOpen;
		if (list && !untrack(() => sections.some((slot) => slot.key === ui.group))) {
			if (suppressSpy) list.scrollTo({ top: list.scrollTop, behavior: 'instant' });
			suppressSpy = false;
			scrolled();
		}
		if (!list) return;
		const last = lastWardrobeSection(list);
		if (last) return watchListSpacer(list, last, (height) => (spacer = height));
	});
	onMount(() => {
		const group = ui.group;
		const open = ui.wardrobeOpenRevision;
		const restored = initialScroll;
		void tick().then(() => {
			if (!list) return;
			if (tryingOn) list.scrollTop = 0;
			else if (restored !== undefined) list.scrollTop = restored;
			else if (memory?.id === doc.id && memory.open === open && memory.group === group)
				list.scrollTop = memory.scroll;
			else {
				void show(group, true, true);
				// A selection in the category just shown (a reviewed item) is revealed in it; one elsewhere stays put.
				const tile = list.querySelector(`[data-tile="${CSS.escape(ui.selected)}"]`);
				if (tile?.closest(`[data-group="${CSS.escape(group)}"]`) && reveal(ui.selected))
					revealed = { open, key: ui.selected };
			}
			spy();
		});
		return () => {
			cancelAnimationFrame(spyFrame);
		};
	});
	// Item art renders once a tile comes near the list's viewport; the list can hold many categories.
	const lazyArt = (key: string) => (node: HTMLElement) => {
		// Untracked: another tile becoming visible must not rebuild every tile's observer.
		if (untrack(() => seen.has(key))) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					seen.add(key);
					io.disconnect();
				}
			},
			{ root: node.closest('.section-list'), rootMargin: '100% 0px' }
		);
		io.observe(node);
		return () => io.disconnect();
	};

	// ---------- slots: each header opens its slot's menu and drags to reorder; Not shown lists the rest ----------
	let announce = $state.raw<Message>();
	const announcement = $derived.by(() => {
		if (!announce) return '';
		const vars = Object.fromEntries(
			Object.entries(announce.vars ?? {}).map(([name, value]) => [
				name,
				typeof value === 'number' ? formatNumber(value) : value
			])
		);
		return displayNestedMessage({ ...announce, vars });
	});
	const notShownMenuKey = '$not-shown';
	let slotMenu = $state<HTMLElement>();
	let slotFor = $state(''),
		slotMenuOpen = $state(false),
		notShownOpen = $state(false);
	const slotAt = $derived(own.findIndex((s) => s.key === slotFor));
	let pointingAt = $state.raw<HTMLButtonElement>();
	const hoveredSlot = $derived(pointingAt?.dataset.equippedSlot ?? pointingAt?.dataset.lookSlot);
	let focusedSlot = $state('');
	function leaveOverview() {
		focusedSlot = '';
		pointingAt = undefined;
	}
	// A picker closing or a list scrolling can expose a different button under
	// the mouse. Only a real mouse move or press can claim a trigger.
	function slotHover(node: HTMLButtonElement) {
		function point(event: PointerEvent) {
			if (event.pointerType !== 'mouse' || edit.active) return;
			if (event.type === 'pointerdown' ? event.button === 0 : !event.buttons) pointingAt = node;
		}
		function leave() {
			if (pointingAt === node) pointingAt = undefined;
		}
		node.addEventListener('pointerdown', point);
		node.addEventListener('pointermove', point);
		node.addEventListener('pointerleave', leave);
		return () => {
			node.removeEventListener('pointerdown', point);
			node.removeEventListener('pointermove', point);
			node.removeEventListener('pointerleave', leave);
			leave();
		};
	}
	function pressElsewhere(event: PointerEvent) {
		// A primary mouse press on a trigger will claim it again at the target.
		if (event.pointerType === 'mouse') pointingAt = undefined;
		else leaveOverview();
	}
	// Only deliberate slot interactions point at the character. Scrolling the list
	// also changes the current category, but never requests a mark.
	$effect(() => {
		if (
			edit.active ||
			ui.tab !== 'wardrobe' ||
			ui.sheet ||
			experience.mode !== 'preview' ||
			!experience.previewPanelOpen ||
			experience.creation
		) {
			leaveOverview();
			return;
		}
		let pinned = '';
		if (tryingOn) pinned = tryOnHeader?.inspectionSlot ?? '';
		else if (pickerOpen) pinned = doc.id === pickerProject ? pickerFor : '';
		else if (slotMenuOpen) pinned = slotAt >= 0 ? slotFor : '';
		const slot = pinned || hoveredSlot || (!tryingOn && focusedSlot);
		if (!slot) return;
		gearFeedback.inspect(slot, !!pinned);
		return () => {
			gearFeedback.inspect('');
		};
	});
	const slotEntry = $derived(
		sections.find((slot) => slot.key === slotFor) ??
			notShown.find((slot) => slot.key === slotFor) ??
			(slotFor === notShownMenuKey
				? { key: notShownMenuKey, label: t('wardrobe.notShown') }
				: undefined)
	);
	const slotCustom = $derived(!!m && categories(m).some((c) => c.key === slotFor && c.custom));
	/** Why a slot can't be hidden now (it holds items or attempts), or '' when it is empty. */
	function hideBlock(key: string, label: string) {
		const use = slotUseHere(key);
		return displayMessage(
			slotBusyMessage(
				label,
				use,
				'hideWardrobe',
				intl('ListFormat', undefined, getLocale()).format(slotUseMessages(use).map(displayMessage)),
				use.stopped ? t('studioSlots.busy.dismissStopped') : ''
			)
		);
	}
	const slotHideBlock = $derived(slotAt >= 0 ? hideBlock(slotFor, own[slotAt].label) : '');
	// A slot gone from the list (hidden or deleted elsewhere, undo) closes its menu rather than act on a ghost.
	$effect(() => {
		if (slotMenuOpen && !slotEntry) slotMenu?.hidePopover();
	});
	const closeSlotMenu = () => slotMenu?.hidePopover();
	function selectSlotMenu(key: string) {
		if (slotMenuOpen && slotFor !== key) closeSlotMenu();
		slotFor = key;
	}
	function openSlotMenu(key: string, element: HTMLElement) {
		closeSlotMenu();
		slotFor = key;
		element.focus({ preventScroll: true });
		slotMenu?.showPopover({ source: element });
	}
	async function settle(key: string) {
		await tick();
		spy();
		const button = list?.querySelector<HTMLElement>(`[data-slot-button="${CSS.escape(key)}"]`);
		const box = list?.getBoundingClientRect();
		const rect = button?.getBoundingClientRect();
		const visible = box && rect && rect.top >= box.top && rect.bottom <= box.bottom;
		const focus = visible
			? button
			: list?.querySelector<HTMLElement>(`[data-slot-button="${CSS.escape(ui.group)}"]`);
		focus?.focus({ preventScroll: true });
	}
	function moveTo(key: string, to: number, revealMoved = false) {
		if (revealMoved && own[to]?.key !== key) revealReordered = key;
		try {
			moveSlot(key, to);
		} catch (e) {
			revealReordered = '';
			toast(errorMessage(e));
			return;
		}
		announce = message('wardrobe.slotMoved', {
			label: slotLabelMessage(m, key),
			position: to + 1,
			total: own.length
		});
		void settle(key);
	}
	async function hide(key: string) {
		const label = slotLabelMessage(m, key);
		if (hideBlock(key, displayMessage(label))) return;
		closeSlotMenu();
		const problem = await hideSlot(key).catch(errorMessage);
		if (problem) {
			toast(problem);
			return;
		}
		announce = message('wardrobe.slotHidden', { label });
		await tick();
		list?.querySelector<HTMLElement>('.not-shown-toggle')?.focus({ preventScroll: true });
	}
	async function showHidden(key: string, to?: number) {
		const label = slotLabelMessage(m, key);
		const index = notShown.findIndex((slot) => slot.key === key);
		const next = notShown[index + 1]?.key ?? notShown[index - 1]?.key;
		const anchor = to === undefined && list?.querySelector<HTMLElement>('.not-shown-toggle');
		if (anchor && list) {
			list.scrollTo({ top: list.scrollTop, behavior: 'instant' });
			restoreAnchor = { element: anchor, top: anchor.getBoundingClientRect().top, key };
		}
		try {
			if (to === undefined) showSlot(key);
			else showSlotAt(key, to);
		} catch (e) {
			restoreAnchor = null;
			toast(errorMessage(e));
			return;
		}
		await tick();
		const at = own.findIndex((s) => s.key === key);
		announce = message('wardrobe.slotShown', {
			label,
			position: at + 1,
			total: own.length
		});
		if (to !== undefined) void settle(key);
		else {
			const focus = next
				? list?.querySelector<HTMLElement>(`[data-show-slot="${CSS.escape(next)}"]`)
				: list?.querySelector<HTMLElement>(`[data-slot-button="${CSS.escape(key)}"]`);
			focus?.focus({ preventScroll: true });
		}
	}
	async function toggleNotShown() {
		const top = list?.scrollTop;
		notShownOpen = !notShownOpen;
		await tick();
		if (list && top !== undefined) list.scrollTo({ top, behavior: 'instant' });
		spy();
	}
	async function showNotShown() {
		notShownOpen = true;
		await tick();
		const section = list?.querySelector<HTMLElement>('.not-shown');
		if (!list || !section) return;
		list.scrollTo({ top: section.offsetTop, behavior: 'instant' });
		suppressSpy = false;
		spy();
	}
	/** Edit a custom slot, or start a custom copy of a built-in, in the Slots sheet. */
	function openSlotSettings(key: string) {
		closeSlotMenu();
		ui.slotTarget = key;
		ui.sheet = 'slots';
	}
	function addSlot() {
		ui.slotTarget = null;
		ui.sheet = 'slots';
	}

	// Dragging (slotDrag recognizes the gesture): the target is the header boundary nearest the pointer, measured on the
	// sections' own layout rather than where sticky headers appear, and nothing moves until the drop.
	type DragSource = { key: string; label: string; hidden: boolean; rail?: boolean; item?: Item };
	const EDGE = 48,
		MAX_SPEED = 14,
		/** How far past the first or last shown slot a drop still counts. */
		SLACK = 24,
		/** Half the gap between sections, where the drop line sits. */
		GAP = 8;
	/** `hides`: an empty list slot (not a rail tab, which is too easy to drop by accident) hides on Not shown. */
	let drag = $state<{
		source: DragSource;
		line: number | null;
		hides: boolean;
		overHide: boolean;
	} | null>(null);
	let itemDrop = $state('');
	const itemTargets = $derived(
		m && drag?.source.item ? itemSlotTargets(m, drag.source.item).map(({ key }) => key) : []
	);
	let armed = $state('');
	let armedItem = $state('');
	let pointer = $state({ x: 0, y: 0 });
	let dragFrame = 0;
	let dragPreview = $state<HTMLElement>();
	function itemDropTarget() {
		const hit = document.elementFromPoint(pointer.x, pointer.y);
		const section = hit?.closest<HTMLElement>('section[data-own]');
		const tab = hit?.closest<HTMLElement>('[data-rail][data-sortable]');
		const key =
			section && list?.contains(section)
				? section.dataset.group
				: tab && rail?.contains(tab)
					? tab.dataset.rail
					: undefined;
		return key && itemTargets.includes(key) ? key : '';
	}
	async function moveTileFromMenu(id: string, target: string) {
		const surface = list;
		if (!(await moveItemToSlot(id, target, { showDestination: true })) || surface !== list) return;
		await tick();
		if (surface !== list) return;
		const tile = list?.querySelector<HTMLElement>(
			`section[data-group="${CSS.escape(target)}"] [data-tile="${CSS.escape(id)}"]`
		);
		tile?.focus({ preventScroll: true });
		if (tile) reveal(id);
	}
	/** Whether the pointer is over Not shown in the list, where a dragged list slot is hidden. */
	function overNotShown(source: DragSource) {
		if (source.rail || source.item || source.hidden || !list) return false;
		const box = list.getBoundingClientRect();
		const rect = list.querySelector<HTMLElement>('.not-shown')?.getBoundingClientRect();
		const { x, y } = pointer;
		return (
			!!rect &&
			x >= rect.left &&
			x <= rect.right &&
			y >= Math.max(rect.top, box.top) &&
			y <= Math.min(rect.bottom, box.bottom)
		);
	}
	/** Where a drop at the pointer would land: the shown index, and the drop line's offset in the list. */
	function dropTarget(source: DragSource): { to: number; line: number } | null {
		// A filtered list shows a subset of the slots, so the gap under the pointer no longer names a place in the whole
		// list: no reordering while searching. Not shown still takes a drop, since hiding needs no index.
		if (searching || favoritesOnly) return null;
		if (source.rail) {
			if (!rail) return null;
			const box = rail.getBoundingClientRect();
			if (
				pointer.x < box.left ||
				pointer.x > box.right ||
				pointer.y < box.top ||
				pointer.y > box.bottom
			)
				return null;
			const tabs = [...rail.querySelectorAll<HTMLElement>('[data-sortable]')];
			const fixed = rail.querySelector<HTMLElement>('[data-not-shown]')?.getBoundingClientRect();
			if (fixed && pointer.y >= fixed.top) return null;
			const last = tabs.at(-1)?.getBoundingClientRect();
			if (!last || pointer.y > last.bottom + SLACK) return null;
			const gap = tabs.findIndex((tab) => {
				const rect = tab.getBoundingClientRect();
				return pointer.y < rect.top + rect.height / 2;
			});
			const index = gap < 0 ? tabs.length : gap;
			const from = own.findIndex((slot) => slot.key === source.key);
			if (from < 0 || index === from || index === from + 1) return null;
			const line =
				(tabs[index]?.getBoundingClientRect().top ?? last.bottom) - box.top + rail.scrollTop;
			return {
				to: index < from ? index : index - 1,
				line: Math.max(2, line - (index === tabs.length ? 2 : 0))
			};
		}
		if (!list) return null;
		const box = list.getBoundingClientRect(),
			{ x, y } = pointer;
		if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
		const at = y - box.top + list.scrollTop;
		const excluded = list.querySelector<HTMLElement>('.not-shown');
		if (excluded && at >= excluded.offsetTop) return null;
		// Equipped, above the first slot, reads as the top of the list: a slot dropped there moves first.
		for (const section of list.querySelectorAll<HTMLElement>(
			'section:not([data-own], .equipped-section)'
		))
			if (at >= section.offsetTop && at <= section.offsetTop + section.offsetHeight) return null;
		const shown = [...list.querySelectorAll<HTMLElement>('section[data-own]')];
		const bounds = shown.map((el) => el.offsetTop);
		const last = shown.at(-1);
		const end = last
			? last.offsetTop + last.offsetHeight
			: (list.querySelector<HTMLElement>('.not-shown')?.offsetTop ?? list.scrollHeight);
		if (last) bounds.push(end);
		else bounds.push(0);
		const top = list.querySelector('.equipped-section') ? 0 : bounds[0] - SLACK;
		if (at < top || at > end + SLACK) return null;
		let gap = 0;
		bounds.forEach((b, i) => {
			if (Math.abs(b - at) < Math.abs(bounds[gap] - at)) gap = i;
		});
		if (!last) gap = 0;
		const line = gap ? bounds[gap] - GAP : bounds[0] + 2;
		if (source.hidden) return { to: gap, line };
		const from = own.findIndex((s) => s.key === source.key);
		if (from < 0 || gap === from || gap === from + 1) return null;
		return { to: gap < from ? gap : gap - 1, line };
	}
	function dragStep() {
		if (!drag || !list) return;
		const surface =
			drag.source.rail ||
			(drag.source.item && rail?.contains(document.elementFromPoint(pointer.x, pointer.y)))
				? rail
				: list;
		if (!surface) return;
		const box = surface.getBoundingClientRect(),
			{ x, y } = pointer;
		// Continuous edge scroll: every frame while the pointer rests near (or past) an edge over the list.
		if (x >= box.left && x <= box.right) {
			const speed =
				y < box.top + EDGE
					? -MAX_SPEED * Math.min(1, (box.top + EDGE - y) / EDGE)
					: y > box.bottom - EDGE
						? MAX_SPEED * Math.min(1, (y - (box.bottom - EDGE)) / EDGE)
						: 0;
			if (speed) surface.scrollTop += speed;
		}
		if (drag.source.item) itemDrop = itemDropTarget();
		else {
			drag.line = dropTarget(drag.source)?.line ?? null;
			drag.overHide = drag.hides && overNotShown(drag.source);
		}
		dragFrame = requestAnimationFrame(dragStep);
	}
	function dragOptions(source: DragSource) {
		return {
			allowStart: () => !favoritesOnly && !edit.active,
			armed: (value: boolean) => {
				if (source.item) {
					armedItem = value ? source.item.id : '';
					return;
				}
				if (value) armed = source.key;
				else if (armed === source.key) armed = '';
			},
			start: () => {
				armed = '';
				closeSlotMenu();
				if (source.item) document.getElementById('item-menu')?.hidePopover();
				// Stop a smooth scroll still bringing a slot to the top; the drag scrolls the list from here.
				list?.scrollTo({ top: list.scrollTop, behavior: 'instant' });
				drag = {
					source,
					line: null,
					hides:
						!source.item &&
						!source.rail &&
						!source.hidden &&
						!hideBlock(source.key, displayMessage(slotLabelMessage(m, source.key))),
					overHide: false
				};
				void tick().then(() => {
					if (drag) dragPreview?.showPopover();
				});
				announce = source.item
					? message('wardrobe.dragItem', { name: source.item.name })
					: message(source.rail ? 'wardrobe.dragInRail' : 'wardrobe.dragInList', {
							label: slotLabelMessage(m, source.key)
						});
				cancelAnimationFrame(dragFrame);
				dragFrame = requestAnimationFrame(dragStep);
			},
			move: (x: number, y: number) => {
				pointer = { x, y };
			},
			end: (commit: boolean) => {
				cancelAnimationFrame(dragFrame);
				const itemTarget = commit && source.item && drag ? itemDropTarget() : '';
				const target = commit && drag && !source.item ? dropTarget(drag.source) : null;
				const hideDrop = commit && !!drag && overNotShown(drag.source);
				dragPreview?.hidePopover();
				drag = null;
				itemDrop = '';
				armed = '';
				if (source.item) {
					if (itemTarget) void moveItemToSlot(source.item.id, itemTarget);
					else announce = message('wardrobe.dragCanceled');
					return;
				}
				if (hideDrop) {
					const block = hideBlock(source.key, displayMessage(slotLabelMessage(m, source.key)));
					if (block) toast(block);
					else void hide(source.key);
					return;
				}
				if (!target) {
					announce = commit
						? message('wardrobe.slotUnmoved', { label: slotLabelMessage(m, source.key) })
						: message('wardrobe.dragCanceled');
					return;
				}
				if (source.hidden) void showHidden(source.key, target.to);
				else {
					moveTo(source.key, target.to, !source.rail);
					if (source.rail)
						void tick().then(() =>
							rail
								?.querySelector<HTMLElement>(`[data-rail="${CSS.escape(source.key)}"]`)
								?.focus({ preventScroll: true })
						);
				}
			}
		};
	}
	onMount(() => () => {
		cancelAnimationFrame(dragFrame);
		// Stop tracking the anchors as their controls leave the page.
		closePicker();
		closeOverviewMenu();
	});
	// A filter can remove rows under anything anchored to them: close the slot and item menus, drop an armed tile and
	// cancel a drag (the same reset its own end(false) does). A category filtered out of the list would leave the rail
	// on nothing, so the rail moves to the first one still shown. That is only the grouping state: show() and reveal()
	// need a section or tile that a query may have removed, and scrolling while typing would move the field's list.
	let searched = untrack(() => query);
	let filtered = untrack(() => favoritesOnly);
	let matchedFavorites: string | undefined;
	$effect(() => {
		const matching = favoritesOnly
			? JSON.stringify(filteredSections.map((s) => [s.key, s.items.map((it) => it.id)]))
			: undefined;
		if (query === searched && favoritesOnly === filtered && matching === matchedFavorites) return;
		searched = query;
		filtered = favoritesOnly;
		matchedFavorites = matching;
		closeSlotMenu();
		document.getElementById('item-menu')?.hidePopover();
		armed = '';
		armedItem = '';
		if (untrack(() => drag)) {
			cancelAnimationFrame(dragFrame);
			dragPreview?.hidePopover();
			drag = null;
			itemDrop = '';
			announce = message('wardrobe.dragCanceled');
		}
		const shown = untrack(() => filteredSections);
		const group = untrack(() => ui.group);
		// The Not shown section leaves with the rows that matched it, so the rail (and its only current tab) must not
		// keep pointing there.
		const notShownHere =
			untrack(() => notShownCurrent) && untrack(() => filteredNotShown.length) > 0;
		if (!notShownHere) notShownCurrent = false;
		// Equipped leaves the list while searching and returns when the query clears: measure again once it renders.
		equippedCurrent = false;
		void tick().then(scrolled);
		const first = shown[0]?.key;
		if (first && !notShownHere && !shown.some((s) => s.key === group)) {
			reported = first;
			ui.group = first;
		}
	});
</script>

<!-- One slot's tiles (Empty, its items, drafts and other characters' offers, or New): the same tiles in the list and in
	 the Equipped picker, menus included. `picked`: a choice wears in place. -->
{#snippet editMenuItem(close: () => void, source: HTMLElement | null)}
	{#if !edit.active && !isDemo()}
		<button
			class="row bu-action"
			data-variant="quiet"
			role="menuitem"
			onclick={() => {
				close();
				beginEdit(source);
			}}><ListChecks size={16} aria-hidden="true" />{t('bulkEdit.select')}</button
		>
	{/if}
{/snippet}

{#snippet slotTiles(s: Section, picked: boolean)}
	{@const editing = edit.active}
	{@const lower = getLocale() === 'en' ? s.label.toLowerCase() : s.label}
	{@const hasGear = sectionHasGear(s)}
	<div
		class="slot-tiles"
		data-rows
		data-tile-nav
		role="group"
		aria-label={t('wardrobe.labelItems', { label: s.label })}
		aria-describedby={keyboardHint}
		{@attach tileFocus}
	>
		{#if !editing && (picked || !favoritesOnly) && hasGear}
			<button
				class="bu-tile item-tile"
				data-variant="empty"
				data-row="empty:{s.key}"
				data-trail="wardrobe.empty"
				aria-pressed={!s.worn}
				aria-label={t('wardrobe.emptyLower', { lower })}
				onclick={() => (picked ? keepInPlace(() => clearSlots(s.key)) : clearSlots(s.key))}
				><span class="bu-tile-art tile-art" aria-hidden="true"><Ban size={26} /></span
				>{@render tileCaption(t('wardrobe.empty'), false)}{#if !s.worn}<span
						class="tile-marks"
						aria-hidden="true"
						><span class="bu-tile-check" title={t('wardrobe.titleNothingWornHere')}><Check /></span
						></span
					>{/if}</button
			>
		{/if}
		{#snippet ownedTile(it: Item, artKey: string)}
			{@const on = view.items[it.slot] === it.id}
			{@const marks = marksOf(it)}
			{@const shownHidden = marks.some((x) => x.kind === 'hidden')}
			{@const away = !shownHidden && offMove(it)}
			{@const chooses = offMove(it) && choosable(it)}
			{@const job = jobOf(it.id)}
			{@const jobMove = job && displayMove(job.clip, m?.rig.animations ?? [])}
			<!-- The ⋮ is a sibling of the tile, never nested in it; right-click and Shift+F10 open the same menu. -->
			<div
				class="tile-wrap hover-actions"
				role="none"
				{@attach (node) =>
					untrack(() =>
						slotDrag(node, {
							...dragOptions({ key: s.key, label: it.name, hidden: false, item: it }),
							menu: openMenu,
							allowStart: (target) =>
								target instanceof Element &&
								!edit.active &&
								!!target.closest('.item-tile') &&
								!!m &&
								itemSlotTargets(m, it).length > 0
						})
					)}
			>
				<button
					class="bu-tile item-tile"
					data-selected={(editing
						? edit.ids.has(it.id)
						: ui.selected === it.id || armedItem === it.id) || undefined}
					data-item-armed={armedItem === it.id || undefined}
					data-tile={it.id}
					data-trail="wardrobe.item"
					data-dim={shownHidden || away || undefined}
					role={editing ? 'checkbox' : undefined}
					aria-checked={editing ? edit.ids.has(it.id) : undefined}
					aria-pressed={editing ? undefined : on}
					disabled={editing && !editableItems.has(it.id)}
					aria-haspopup={!editing && chooses ? 'menu' : undefined}
					aria-expanded={!editing && chooses ? choiceOpen && choiceFor === it.id : undefined}
					aria-label={tileName(
						it.name,
						marks,
						editing && on ? wornMark.label : undefined,
						away ? t('wardrobe.notShownInMove') : undefined,
						job?.status === 'drawing'
							? t('wardrobe.itemDrawing', {
									move: jobMove!,
									percent: formatPercent(job.percent / 100)
								})
							: job
								? t('wardrobe.itemQueued', { move: jobMove! })
								: undefined
					)}
					onclick={(event) =>
						editing
							? edit.toggle(it.id)
							: picked
								? pick(it, event.currentTarget, chooses)
								: chooses
									? tapDimmed(it, event.currentTarget)
									: wear(it.id)}
				>
					<span class="bu-tile-art tile-art" aria-hidden="true" {@attach lazyArt(artKey)}
						>{#if view.project && seen.has(artKey)}<Thumb
								project={view.project}
								item={it}
							/>{/if}{#if job}<Ring
								size={24}
								value={job.status === 'drawing' ? job.percent : 0}
								class="generation-ring"
							/>{/if}</span
					>{@render tileCaption(
						it.name,
						true,
						job
							? `${job.status === 'drawing' ? formatPercent(job.percent / 100) : t('generation.status.queued')} · ${jobMove}`
							: undefined
					)}
					{#if editing}<TileSelectionMark checked={edit.ids.has(it.id)} />{:else}<TileMarks
							{marks}
						/>{/if}
				</button>
				{#if !editing}<ItemTileMore
						name={it.name}
						popovertarget="item-menu"
						aria-expanded={menuOpen && menuFor === it.id}
						data-trail="wardrobe.itemMenu"
						onclick={() => {
							// The same ⋮ toggles the menu closed; another tile's ⋮ reopens it for that tile.
							if (menuOpen && menuFor !== it.id)
								document.getElementById('item-menu')?.hidePopover();
							menuFor = it.id;
						}}
					/>{/if}
			</div>
		{/snippet}
		{#snippet copyTile(it: Item, attempt: AppearanceAttempt)}
			{@const progress = appearanceStatus(attempt, $queue.jobs)}
			{@const status = displayMessage(progress.text)}
			{@const name = `${it.name} ${t('appearance.editedSuffix')}`}
			<button
				class="bu-tile item-tile"
				data-tile="copy:{attempt.id}"
				data-trail="wardrobe.reviewCopy"
				aria-label={t('wardrobe.generationTile', { name, status })}
				aria-haspopup="dialog"
				onclick={() => {
					if (picked) closePicker();
					openAppearance(doc.id, it.id);
				}}
			>
				<span class="bu-tile-art tile-art" aria-hidden="true"
					>{#if view.project}<Thumb
							project={view.project}
							item={it}
						/>{/if}{#if progress.running}<Ring size={24} class="generation-ring" />{/if}</span
				>{@render tileCaption(name, true, status)}
				{#if !progress.running}<TileMarks
						marks={[{ kind: 'check', label: status, text: status }]}
					/>{/if}
			</button>
		{/snippet}
		{#snippet draftTile(x: (typeof gens)[number])}
			{@const p = genProgress(x, $queue.jobs)}
			{@const info = generationStatus(
				x,
				$queue.jobs,
				now,
				!!app.key,
				$queue.paused,
				outcomeFormatters
			)}
			{@const status = displayMessage(info.text)}
			{@const on = doc.drafts[x.draft.spec.slot] === x.draft.spec.id}
			{@const preview = store.results[x.draft.spec.id]?.preview}
			{@const previewItem = preview?.manifest.items.find((it) => it.id === x.draft.spec.id)}
			{@const firstFrame = store.results[x.draft.spec.id]?.thumbnail}
			{@const thumbnail = firstFrame ? croppedThumbnail(firstFrame) : null}
			{@const draftArtSize = x.phase === 'running' ? 12 : artSize}
			<!-- a draft tile wears the draft like a saved item (display only, while it loads or awaits review) -->
			<div
				class="tile-wrap hover-actions"
				role="none"
				oncontextmenu={(event) => {
					event.preventDefault();
					openMenu(event.currentTarget);
				}}
			>
				<button
					class="bu-tile item-tile"
					data-selected={ui.selected === `gen:${x.draft.spec.id}` || undefined}
					data-tile="gen:{x.draft.spec.id}"
					data-trail="wardrobe.generation"
					aria-label={x.phase === 'running'
						? t('wardrobe.generationTileRunning', {
								name: x.input.name,
								percent: formatPercent(p.pct / 100),
								status
							})
						: on
							? t('wardrobe.generationTileWearing', { name: x.input.name, status })
							: t('wardrobe.generationTile', { name: x.input.name, status })}
					aria-pressed={x.phase === 'running' ? on : undefined}
					aria-haspopup={x.phase !== 'running' ? 'dialog' : undefined}
					onclick={() => {
						if (x.phase !== 'running') {
							if (picked) closePicker();
							void openGenerationReview(x.draft.spec.id);
						} else if (picked) keepInPlace(() => wearDraft(x.draft.spec.id));
						else wearDraft(x.draft.spec.id);
					}}
					onkeydown={(event) => {
						if (event.key === 'F10' && event.shiftKey) {
							event.preventDefault();
							openMenu(event.currentTarget.parentElement!);
						}
					}}
				>
					<span class="bu-tile-art tile-art" aria-hidden="true">
						<span
							class={['generation-artwork', { generating: x.phase === 'running' }]}
							style:--draft-art-size="{draftArtSize}px"
						>
							{#if thumbnail}<Sprite img={thumbnail} k={1} fitToBox label={x.input.name} />
							{:else if preview && previewItem}<Thumb project={preview} item={previewItem} />
							{:else if x.phase === 'failed'}<CircleAlert size={24} />
							{:else if x.phase !== 'running'}<GroupIcon group={s.key} surface="thumbnail" />{/if}
						</span>
						{#if x.phase === 'running'}<Ring size={24} value={p.pct} class="generation-ring" />{/if}
					</span>
					{#if x.phase === 'running'}<span
							class="generation-percent bu-muted small num"
							aria-hidden="true">{formatPercent(p.pct / 100)}</span
						>{/if}
					{@render tileCaption(x.input.name, true, status)}
					<TileMarks
						marks={sortMarks([
							on && wornMark,
							info.attention && { kind: 'check', label: status, text: status }
						])}
					/>
				</button>
				{#if x.phase === 'running'}<span
						class="sr"
						role="progressbar"
						aria-label={t('wardrobe.nameProgress', { name: x.input.name })}
						aria-valuenow={p.pct}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuetext={t('wardrobe.generationProgress', {
							percent: formatPercent(p.pct / 100),
							status
						})}
					></span>{/if}
				<button
					class="bu-tile-more tile-more hover-actions-button"
					popovertarget="item-menu"
					aria-haspopup="menu"
					aria-expanded={menuOpen && menuFor === 'gen:' + x.draft.spec.id}
					data-trail="wardrobe.generationMenu"
					title={t('wardrobe.titleOptions')}
					aria-label={t('wardrobe.moreOptionsForName', { name: x.input.name })}
					onclick={() => {
						if (menuOpen && menuFor !== 'gen:' + x.draft.spec.id)
							document.getElementById('item-menu')?.hidePopover();
						menuFor = 'gen:' + x.draft.spec.id;
					}}><EllipsisVertical size={18} /></button
				>
			</div>
		{/snippet}
		{#snippet sharedTile(x: SharedItem, artKey: string)}
			{@const key = sharedKey(x)}
			{@const adding = shared.adding === key || sharedPreviews.pending[x.item.slot] === key}
			{@const previewing = isPreviewing(x)}
			{@const remake = x.fit === 'remake'}
			{@const opensMenu = !picked || remake}
			{@const marks = sharedMarks(x)}
			<!-- A shared tile previews the target fit. Saving belongs to the contextual action. -->
			<ItemTileFrame onmenu={openMenu}>
				<button
					class="bu-tile item-tile shared-tile"
					data-selected={ui.selected === key || undefined}
					aria-pressed={remake ? undefined : previewing}
					data-tile={key}
					data-trail="wardrobe.sharedItem"
					data-dim={remake || undefined}
					aria-label={tileName(
						x.item.name,
						marks,
						previewing ? t('wardrobe.sharedPreviewOnly') : ''
					)}
					aria-busy={adding}
					aria-haspopup={opensMenu ? 'menu' : undefined}
					aria-expanded={opensMenu ? menuOpen && menuFor === key : undefined}
					popovertarget={opensMenu ? 'item-menu' : undefined}
					onclick={(event) => {
						if (!opensMenu) {
							void previewShared(x, { mark: false });
							return;
						}
						// The tile participates in native light dismissal during a long press.
						// Route activation through ⋯ to keep the same anchor and focus for every gesture.
						event.preventDefault();
						openMenu(event.currentTarget.parentElement!);
					}}
				>
					<span class="bu-tile-art tile-art" aria-hidden="true" {@attach lazyArt(artKey)}
						>{#if seen.has(artKey)}<SharedThumb entry={x} />{/if}</span
					>{@render tileCaption(
						x.item.name,
						true,
						previewing ? t('wardrobe.sharedPreviewOnly') : undefined
					)}
					<TileMarks {marks} />
				</button>
				<ItemTileMore
					name={x.item.name}
					popovertarget="item-menu"
					aria-expanded={menuOpen && menuFor === key}
					data-trail="wardrobe.sharedItemMenu"
					onclick={(event) => {
						if (menuOpen && menuFor !== key) document.getElementById('item-menu')?.hidePopover();
						menuFor = key;
						sharedMenuOpener = event.currentTarget;
						if (!remake && !picked) void previewShared(x);
					}}
				/>
			</ItemTileFrame>
		{/snippet}
		{#each tilesFor(s) as tile (tile.key)}
			{#if tile.kind === 'own'}
				{@render ownedTile(
					tile.item,
					tile.position === tile.key ? tile.item.id : wardrobeKey(tile.position)
				)}
			{:else if !editing && tile.kind === 'copy'}
				{@render copyTile(tile.item, tile.attempt)}
			{:else if !editing && tile.kind === 'draft'}
				{@render draftTile(tile.gen)}
			{:else if !editing && tile.kind === 'shared'}
				{@render sharedTile(tile.entry, wardrobeKey(tile.position))}
			{/if}
		{/each}
		{#if !picked && s.key === 'legs' && folderTreatment && !searching && !favoritesOnly}
			<VariationFolderMockup treatment={folderTreatment} />
		{/if}
		{#if !editing && !hasGear && !s.fromOthers}
			<button
				class="bu-tile item-tile"
				data-variant="add"
				data-trail="wardrobe.newItemTile"
				aria-label={t('wardrobe.newLowerItem', { lower })}
				onclick={() => {
					if (picked) closePicker();
					openNewItem(s.key);
				}}
				><span class="bu-tile-art tile-art" aria-hidden="true"><Plus size={26} /></span
				>{@render tileCaption(t('common.new'), false)}</button
			>
		{/if}
	</div>
{/snippet}

{#snippet wornArt(on: ReturnType<typeof wornIn>, key: string)}
	{#if on?.thumbnail}<Sprite
			img={on.thumbnail}
			k={1}
			fitToBox
			label={on.name}
		/>{:else if on?.item && on.project}<Thumb
			project={on.project}
			item={on.item}
		/>{:else}<GroupIcon group={key} surface="thumbnail" />{/if}
{/snippet}

{#snippet tileCaption(name: string, item = true, status?: string)}
	<!-- Accents can reach into the preceding line's descenders at the compact line height. -->
	<span
		class="tile-caption"
		class:generation-caption={status !== undefined}
		class:with-diacritics={/\p{M}/u.test((name + (status ?? '')).normalize('NFD'))}
	>
		{#if status !== undefined}<span class="generation-time bu-muted small num" aria-hidden="true"
				>{status}</span
			>{/if}
		<span class={['bu-tile-label', { 'tile-name': item }]}>{name}</span>
	</span>
{/snippet}

<svelte:window
	onkeydowncapture={(event) => {
		if (pointingAt && !event.repeat && !event.isComposing) {
			if (event.key !== 'Escape' || pointingAt.ariaExpanded !== 'true') pointingAt = undefined;
		}
		editEscape(event);
	}}
	onblur={leaveOverview}
	onpointerdowncapture={pressElsewhere}
/>

{#if m && view.project}
	<div
		class="wardrobe"
		data-favorites-only={favoritesOnly || undefined}
		style:--wardrobe-art-size="{artSize}px"
		{@attach singleEnter}
	>
		<ListSearch
			bind:value={() => query, setQuery}
			{favoritesOnly}
			label={t('search.wardrobe')}
			total={searchTotal}
			clearLabel={t('search.clear')}
			summary={t('search.results', { count: summaryShown, total: summaryTotal })}
			shown={searchVisibility.visible}
			{favoriteTotal}
			onToggleFavorites={(value) => favorites.setOnly(value)}
			onSearchLayout={searchVisibility.setLayoutVisible}
		/>
		{#if edit.active}
			<TileEditBar
				selection={edit}
				eligible={editable}
				looks={editableLooks}
				keepable={keepableLooks}
				{keeping}
				onkeep={keepLooks}
				{worn}
				ontrash={trashSelected}
				ondone={() => {
					closePicker();
					changeEditMode(() => void edit.finish(focusAfterEdit), editScrollAnchor);
					editScrollAnchor = undefined;
				}}
			/>
		{/if}
		<span class="sr" id={keyboardHint}>{t('wardrobe.tileKeyboard')}</span>
		<div class="wardrobe-panes">
			<div
				class={[
					'section-list equipment-scroll',
					{ 'try-on-list': tryingOn, 'editing-list': edit.active }
				]}
				id="wardrobe-list"
				data-tile-scroll
				bind:this={list}
				style:--try-on-header-height={overviewHeight + 'px'}
				onscroll={scrolled}
				{@attach stickyFade({ inside: 6, outside: 10 })}
			>
				{#if !searching}
					<section
						class="slot-section equipped-section"
						aria-labelledby={tryingOn ? tryOnTitle : equippedTitle}
					>
						<div
							class="bu-section-head wardrobe-section-head overview-head"
							role="group"
							aria-label={overviewLabel}
							data-current={equippedCurrent || undefined}
							bind:clientHeight={overviewHeight}
							{@attach overviewKeys}
							oncontextmenu={(event) => {
								const source = event.currentTarget.querySelector<HTMLElement>(
									'[data-trail="wardrobe.overviewMore"]'
								);
								if (!source || edit.active) return;
								event.preventDefault();
								if (!overviewMenuOpen) overviewMenu?.showPopover({ source });
							}}
						>
							<div class="overview-tabs" role="tablist" aria-label={t('experience.tabWardrobe')}>
								<button
									id={equippedTitle}
									type="button"
									class="bu-action overview-tab"
									data-variant="tab"
									role="tab"
									aria-selected={!tryingOn}
									aria-controls={overviewPanel}
									tabindex={tryingOn ? -1 : 0}
									onclick={() => (ui.tryOnCharacter = '')}
									><span class="bu-tab-label bu-section-title"
										><PersonStanding size={SLOT_ICON_SIZES.header} aria-hidden="true" />{t(
											'wardrobe.equippedTitle'
										)}</span
									></button
								>
								<button
									id={tryOnTitle}
									type="button"
									class="bu-action overview-tab"
									data-variant="tab"
									role="tab"
									aria-selected={tryingOn}
									aria-controls={overviewPanel}
									tabindex={tryingOn ? 0 : -1}
									data-trail="wardrobe.tryOn"
									data-activity={tryOnWork}
									aria-describedby={tryOnWork && workNote(tryOnWork)}
									onclick={() => (ui.tryOnCharacter = doc.id)}
									><span class="bu-tab-label bu-section-title"
										><Briefcase size={SLOT_ICON_SIZES.header} aria-hidden="true" />{t(
											'experience.tabShop'
										)}</span
									></button
								>
							</div>
							<div
								inert={edit.active}
								hidden={edit.active}
								class="overview-actions"
								data-try-on-header={tryingOn || undefined}
								style:--overview-count-width={overviewCountWidth}
							>
								{#if tryingOn}
									{#if tryOnHeader}
										{#if lookCount}
											<span class="bu-section-count">
												<span aria-hidden="true">{formatNumber(lookCount)}</span>
												<span class="sr">{draftCount(lookCount)}</span>
											</span>
										{/if}
										<button
											type="button"
											class="bu-action section-action"
											data-variant="quiet"
											data-tip-anchor={!tryOnHeader.hasEmptyTile ? 'add-drafts-header' : undefined}
											data-trail="shop.newDraftsHeader"
											aria-label={t('itemDrafts.newPreviews')}
											disabled={!tryOnHeader.canCreate}
											title={t('itemDrafts.newPreviews')}
											onclick={() => shop?.openCreate()}><Plus size={18} /></button
										>
									{/if}
								{:else}
									{#if wornSlots.length}
										<span class="bu-section-count"
											><span aria-hidden="true">{formatNumber(wornSlots.length)}</span><span
												class="sr"
												>{t('wardrobe.wornCount', {
													count: wornSlots.length,
													n: formatNumber(wornSlots.length)
												})}</span
											></span
										>
									{/if}
									<button
										class="bu-action section-action"
										data-variant="quiet"
										aria-label={t('newItem.title')}
										title={t('newItem.title')}
										data-trail="wardrobe.equippedNewItem"
										onclick={() => openNewItem(own[0]?.key ?? 'head', { wear: true })}
										><Plus size={18} /></button
									>
								{/if}
								<button
									type="button"
									class="bu-action section-action section-more"
									data-variant="quiet"
									data-trail="wardrobe.overviewMore"
									popovertarget={overviewMenuId}
									aria-haspopup="menu"
									aria-expanded={overviewMenuOpen}
									aria-label={t('experience.moreActionsFor', { name: overviewLabel })}
									title={t('experience.moreActionsFor', { name: overviewLabel })}
									{@attach contextMenu((source) => overviewMenu?.showPopover({ source }))}
									><EllipsisVertical size={18} /></button
								>
							</div>
						</div>
						<div
							class="overview-content"
							id={overviewPanel}
							role="tabpanel"
							aria-labelledby={tryingOn ? tryOnTitle : equippedTitle}
						>
							{#if tryingOn}
								<div class="shop">
									{#if isDemo()}
										<p>{t('itemDrafts.shopDemo')}</p>
										<DemoCopyRow id={doc.id} close={() => {}} menuItem={false} />
									{:else}
										{#key doc.id}<ItemDrafts
												bind:this={shop}
												{slotHover}
												{edit}
												onedit={beginEdit}
												onkeep={keepLooks}
												{keeping}
											/>{/key}
									{/if}
								</div>
							{/if}
							<!-- One fixed tile per shown slot: equipping changes the tile and leaves the grid steady. -->
							<div
								class="equipped-slots"
								inert={tryingOn}
								role="grid"
								aria-label={t('wardrobe.equippedTitle')}
								aria-describedby={keyboardHint}
								bind:this={equippedGrid}
								data-tile-nav
								{@attach measureEquipped}
								{@attach tileFocus}
							>
								{#each equippedRows as row, index (index)}
									<div class="equipped-row" role="row">
										{#each row as s (s.key)}
											{@const on = tryingOn ? null : wornIn(s.key)}
											{@const canBrowse = canBrowseSlot(s.key)}
											{@const selectedCount = selectedBySlot.get(s.key)}
											{@const selectionStatus = `${uid}-equipped-${s.key}-selection`}
											{@const wornName =
												on && t('wardrobe.equippedSlotWorn', { label: s.label, name: on.name })}
											{@const unavailable = !canBrowse
												? t('bulkEdit.noSelectableItems')
												: undefined}
											{@const description = edit.active
												? [
														wornName,
														unavailable,
														selectedCount &&
															t('bulkEdit.selected', { n: formatNumber(selectedCount) })
													]
														.filter(Boolean)
														.join('. ')
												: undefined}
											<div role="gridcell">
												<button
													class="bu-tile item-tile equipped-slot"
													tabindex={equippedEntry?.key === s.key ? 0 : -1}
													onfocus={(e) => {
														equippedFocus = s.key;
														if (!pickerOpen && e.currentTarget.matches(':focus-visible'))
															focusedSlot = s.key;
													}}
													onblur={() => (focusedSlot = '')}
													{@attach slotHover}
													data-variant={on ? undefined : 'empty'}
													data-equipped-slot={s.key}
													data-trail="wardrobe.equippedSlot"
													popovertarget={canBrowse ? 'equipped-picker' : undefined}
													aria-haspopup={canBrowse ? 'dialog' : undefined}
													aria-expanded={canBrowse ? pickerOpen && pickerFor === s.key : undefined}
													disabled={!canBrowse}
													aria-describedby={description ? selectionStatus : undefined}
													aria-label={edit.active
														? t('wardrobe.labelItems', { label: s.label })
														: wornName || t('wardrobe.equippedSlotEmpty', { label: s.label })}
													title={unavailable ?? on?.name}
													onclick={() => {
														equippedFocus = s.key;
														fitPicker();
														// The same cell toggles the picker closed; another cell reopens it for its slot.
														if (pickerOpen && pickerFor !== s.key) closePicker();
														pickerFor = s.key;
														pickerProject = doc.id;
													}}
													><span class="bu-tile-art tile-art" aria-hidden="true"
														>{#if !tryingOn}{@render wornArt(on, s.key)}{/if}</span
													>{@render tileCaption(s.label, false)}{#if selectedCount}
														<span class="color-tile-dot" aria-hidden="true"></span>
													{/if}{#if description}
														<span class="sr" id={selectionStatus}>{description}</span>
													{/if}</button
												>
											</div>
										{/each}
									</div>
								{/each}
							</div>
						</div>
					</section>
				{/if}
				{#each filteredSections as s (s.key)}
					{@const lower = getLocale() === 'en' ? s.label.toLowerCase() : s.label}
					{@const count = s.fromOthers ? s.others.length : s.items.length + s.pending.length}
					{@const selectedCount = selectedBySlot.get(s.key)}
					{@const selectionStatus = `${sectionId(s.key)}-selection`}
					<section
						class="slot-section"
						data-group={s.key}
						data-own={!s.fromOthers || undefined}
						id={sectionId(s.key)}
						aria-labelledby="{sectionId(s.key)}-title"
					>
						<div
							class="bu-section-head wardrobe-section-head"
							data-current={(drag?.source.item
								? itemDrop === s.key
								: !notShownCurrent && !equippedCurrent && ui.group === s.key) || undefined}
							data-slot-head={!s.fromOthers || undefined}
							data-armed={armed === s.key || undefined}
							data-dragged={(!drag?.source.item && drag?.source.key === s.key) || undefined}
						>
							{#if s.fromOthers}<GroupIcon group={s.key} surface="header" />{/if}
							<h3
								class="bu-section-title"
								id="{sectionId(s.key)}-title"
								aria-label={s.label}
								aria-describedby={selectedCount ? selectionStatus : undefined}
							>
								{#if selectedCount}
									<span class="selected-section-title">
										<span class="section-menu-name">{s.label}</span>
										<span class="color-tile-dot" aria-hidden="true"></span>
									</span>
									<span class="sr" id={selectionStatus}
										>{t('bulkEdit.selected', { n: formatNumber(selectedCount) })}</span
									>
								{:else if s.fromOthers || edit.active}{s.label}{:else}<button
										class="bu-action section-menu"
										aria-label={s.label}
										aria-describedby={count ? `${sectionId(s.key)}-count` : undefined}
										data-slot-button={s.key}
										data-trail="wardrobe.slotMenu"
										popovertarget="slot-menu"
										aria-haspopup="menu"
										aria-expanded={slotMenuOpen && slotFor === s.key}
										onclick={() => selectSlotMenu(s.key)}
										oncontextmenu={(e) => {
											e.preventDefault();
											if (!armed && !drag && !(slotMenuOpen && slotFor === s.key))
												e.currentTarget.click();
										}}
										{@attach (node) =>
											untrack(() =>
												slotDrag(node, dragOptions({ key: s.key, label: s.label, hidden: false }))
											)}
										><span class="slot-drag-icon"
											><GroupIcon group={s.key} surface="header" /><GripVertical
												class="slot-grip"
											/></span
										><span class="section-menu-name">{s.label}</span>{#if count}<span
												class="bu-section-count"
												id={`${sectionId(s.key)}-count`}
												><span aria-hidden="true">{formatNumber(count)}</span><span class="sr"
													>{t('wardrobe.itemCount', { count, n: formatNumber(count) })}</span
												></span
											>{/if}</button
									>{/if}
							</h3>
							{#if s.fromOthers && count}<span class="bu-section-count"
									><span aria-hidden="true">{formatNumber(count)}</span><span class="sr"
										>{t('wardrobe.itemCount', { count, n: formatNumber(count) })}</span
									></span
								>{/if}
							{#if !edit.active && (!isDemo() || !s.fromOthers)}
								{#if !s.fromOthers}<button
										class="bu-action section-action"
										data-variant="quiet"
										data-tip-anchor="new-item"
										data-trail="wardrobe.newItem"
										aria-label={t('wardrobe.newLowerItem', { lower })}
										title={t('wardrobe.newLowerItem', { lower })}
										onclick={() => createInCategory(s.key)}><Plus size={18} /></button
									>{/if}
								<button
									class="bu-action section-action section-more"
									data-variant="quiet"
									data-trail="wardrobe.slotMore"
									popovertarget="slot-menu"
									aria-haspopup="menu"
									aria-expanded={slotMenuOpen && slotFor === s.key}
									aria-label={t('experience.moreActionsFor', { name: s.label })}
									title={t('experience.moreActionsFor', { name: s.label })}
									{@attach contextMenu((button) => openSlotMenu(s.key, button))}
									onclick={() => selectSlotMenu(s.key)}><EllipsisVertical size={18} /></button
								>
							{/if}
						</div>
						<div class="section-body">
							{#if s.fromOthers}<p class="section-note faint small">{s.fromOthers}</p>{/if}
							{#if s.holder}<p class="section-note faint small">
									{t('wardrobe.heldBy', { name: s.holder.name })}
								</p>{/if}
							{#if fitting && s.key === 'legs' && closeFitting}<VariationMockup
									inline
									close={closeFitting}
								/>{/if}
							{@render slotTiles(s, false)}
						</div>
					</section>
				{/each}
				{#if (searching || favoritesOnly) && !filteredSections.length && !filteredNotShown.length}
					<p class="muted">
						{favoritesOnly && !favoriteTotal
							? t('wardrobe.noFavorites')
							: t('wardrobe.noMatchingItems')}
					</p>
				{/if}
				{#if !own.length}<p class="faint small no-slots">
						{t('wardrobe.noSlotsAreShownShowOneBelow')}
					</p>{/if}
				{#if filteredNotShown.length}
					<div class="not-shown">
						<div class="bu-section-head wardrobe-section-head">
							<button
								class="bu-action not-shown-toggle"
								data-active={(drag ? drag.overHide : notShownCurrent) || undefined}
								data-variant="quiet"
								aria-expanded={notShownOpen}
								aria-controls="wardrobe-not-shown"
								data-trail="wardrobe.notShown"
								onclick={() => void toggleNotShown()}
								><EyeOff size={16} strokeWidth={1.7} aria-hidden="true" /><span
									class="bu-section-title">{t('wardrobe.notShown')}</span
								><span class="bu-section-count not-shown-count"
									>{formatNumber(filteredNotShown.length)}</span
								><ChevronRight
									class="not-shown-chevron"
									size={16}
									strokeWidth={1.7}
									aria-hidden="true"
								/></button
							>
							{#if !edit.active && !isDemo()}
								<button
									class="bu-action section-action section-more"
									data-variant="quiet"
									aria-label={t('experience.moreActionsFor', { name: t('wardrobe.notShown') })}
									popovertarget="slot-menu"
									aria-haspopup="menu"
									aria-expanded={slotMenuOpen && slotFor === notShownMenuKey}
									onclick={() => selectSlotMenu(notShownMenuKey)}
									{@attach contextMenu((node) => openSlotMenu(notShownMenuKey, node))}
									><EllipsisVertical size={18} /></button
								>
							{/if}
						</div>
						<div id="wardrobe-not-shown" hidden={!notShownOpen}>
							<p class="faint small not-shown-note" id="wardrobe-not-shown-note">
								{t('wardrobe.dragASlotOrTapItsEye')}
							</p>
							<ul class="not-shown-list" aria-describedby="wardrobe-not-shown-note">
								{#each filteredNotShown as c (c.key)}
									<li
										class="not-shown-row"
										data-armed={armed === c.key || undefined}
										data-dragged={drag?.source.key === c.key || undefined}
										{@attach (node) =>
											untrack(() =>
												slotDrag(node, {
													...dragOptions({ key: c.key, label: c.label, hidden: true }),
													menu: (element) =>
														openSlotMenu(
															c.key,
															element.querySelector<HTMLButtonElement>('[data-show-slot]')!
														)
												})
											)}
									>
										<button
											class="bu-action not-shown-slot"
											aria-label={t('slotsSheet.showLabel', { label: c.label })}
											data-show-slot={c.key}
											data-trail="wardrobe.showHiddenSlot"
											popovertarget="slot-menu"
											aria-haspopup="menu"
											aria-expanded={slotMenuOpen && slotFor === c.key}
											onclick={(event) => {
												event.preventDefault();
												void showHidden(c.key);
											}}
											><span class="slot-drag-icon"
												><GroupIcon group={c.key} surface="inline" /><GripVertical
													class="slot-grip"
												/></span
											>
											<span class="not-shown-name">{c.label}</span><Eye
												size={18}
												aria-hidden="true"
											/></button
										>
									</li>
								{/each}
							</ul>
						</div>
					</div>
				{/if}
				{#if shared.framesError}<p
						class="bu-notice"
						data-size="compact"
						data-tone="warning"
						role="alert"
					>
						{displayNestedMessage(shared.framesError)}
					</p>{/if}
				{#if !sharedHidden && shared.error}<p
						class="bu-notice"
						data-size="compact"
						data-tone="warning"
						role="alert"
					>
						{displayNestedMessage(shared.error)}
					</p>{/if}
				{#if !sharedHidden && shared.skipped}<p class="faint small">
						{t('wardrobe.someItemsFromOtherCharactersCouldnT')}
					</p>{/if}
				<div class="list-spacer" style:height="{spacer}px" aria-hidden="true"></div>
				{#if drag?.line != null && !drag.source.rail}<div
						class="bu-separator slot-drop-line"
						style:top="{drag.line}px"
						aria-hidden="true"
					></div>{/if}
			</div>
			<div
				class="bu-popover-anchor slot-drag-preview"
				data-positioned
				popover="manual"
				bind:this={dragPreview}
				style:left="{pointer.x + 16}px"
				style:--drag-x="{pointer.x + 16}px"
				style:top="{Math.max(8, pointer.y - (drag?.source.item ? 84 : 64))}px"
				aria-hidden="true"
			>
				<div class="bu-popover-surface bu-floating slot-drag-label">
					{#if drag?.source.item}
						<span class="drag-item-art"
							><Thumb project={view.project} item={drag.source.item} box={48} /></span
						>
						<span class="drag-item-caption">
							<span class="bu-tile-label">{drag.source.label}</span>
							{#if itemDrop}<small>{displayMessage(slotLabelMessage(m, itemDrop))}</small>{/if}
						</span>
					{:else}
						<GripVertical size={18} />{drag?.source.label}
					{/if}
				</div>
			</div>
			<div
				id={overviewMenuId}
				class="menu bu-popover-anchor"
				data-placement="bottom-end"
				popover
				role="menu"
				aria-label={t('experience.actionsFor', { name: overviewLabel })}
				bind:this={overviewMenu}
				onfocusout={(event) => {
					const to = event.relatedTarget;
					if (
						overviewMenuOpen &&
						to instanceof HTMLElement &&
						!event.currentTarget.contains(to) &&
						!(to.getAttribute('popovertarget') === overviewMenuId && to.matches(':active'))
					)
						closeOverviewMenu();
				}}
				ontoggle={(event) => {
					overviewMenuOpen = event.newState === 'open';
					const scrolledAway = event.currentTarget.hasAttribute('data-scrolled-away');
					if (overviewMenuOpen)
						overviewSource = event.source instanceof HTMLElement ? event.source : null;
					popoverFocus(event);
					if (!overviewMenuOpen) shop?.revealShuffledLook(!scrolledAway);
				}}
			>
				<PopoverArrow />
				<div class="menu-surface bu-popover-surface bu-floating">
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						data-trail="wardrobe.randomLook"
						aria-disabled={(tryingOn && !tryOnHeader?.canShuffle) || undefined}
						onclick={() => shuffleOverview(false)}
						><Shuffle size={16} aria-hidden="true" />{t(
							tryingOn ? 'wardrobe.tryRandomLook' : 'common.randomLook'
						)}</button
					>
					<button
						class="row bu-action"
						data-variant="quiet"
						role="menuitem"
						data-trail="wardrobe.randomLookAndColors"
						aria-disabled={(tryingOn && !tryOnHeader?.canShuffleWithColors) || undefined}
						onclick={() => shuffleOverview(true)}
						><Shuffle size={16} aria-hidden="true" />{t(
							tryingOn ? 'wardrobe.tryRandomLookAndColors' : 'wardrobe.randomLookAndColors'
						)}</button
					>
					{#if tryingOn}
						<button
							class="row bu-action"
							data-variant="quiet"
							role="menuitem"
							data-trail="wardrobe.takeOffLook"
							aria-disabled={!tryOnHeader?.canTakeOff || undefined}
							onclick={() => {
								if (!tryOnHeader?.canTakeOff) return;
								closeOverviewMenu();
								shop?.takeOffLook();
							}}><RotateCcw size={16} aria-hidden="true" />{t('common.takeOff')}</button
						>
					{:else}
						<button
							class="row bu-action"
							data-variant="quiet"
							role="menuitem"
							data-trail="wardrobe.takeOffAll"
							aria-disabled={!wornSlots.length || undefined}
							onclick={() => {
								if (!wornSlots.length) return;
								closeOverviewMenu();
								clearSlots(wornSlots);
							}}><RotateCcw size={16} aria-hidden="true" />{t('wardrobe.takeOffAll')}</button
						>
					{/if}
					{@render editMenuItem(closeOverviewMenu, overviewSource)}
				</div>
			</div>
			<!-- One shared slot menu, anchored to the header that opened it (like the item menu). -->
			<div
				id="slot-menu"
				class="menu bu-popover-anchor"
				popover
				role="menu"
				aria-label={slotEntry
					? t('wardrobe.slotLabel', { label: slotEntry.label })
					: t('wardrobe.slot')}
				bind:this={slotMenu}
				onfocusout={(e) => {
					const to = e.relatedTarget;
					if (
						slotMenuOpen &&
						to instanceof HTMLElement &&
						!slotMenu?.contains(to) &&
						!to.matches('[popovertarget="slot-menu"]:active')
					)
						closeSlotMenu();
				}}
				ontoggle={(e) => {
					slotMenuOpen = e.newState === 'open';
					leaveOverview();
					if (slotMenuOpen) slotSource = e.source instanceof HTMLElement ? e.source : null;
					if (slotMenuOpen)
						e.currentTarget.dataset.placement = e.source?.matches('.section-more')
							? 'bottom-end'
							: 'bottom-start';
					popoverFocus(e);
				}}
			>
				<PopoverArrow />
				<div class="menu-surface bu-popover-surface bu-floating">
					{#if slotEntry && slotFor !== notShownMenuKey && !sections.some((s) => s.key === slotFor && s.fromOthers)}
						{@const s = slotEntry}
						{#if slotAt < 0}
							<button
								class="row bu-action"
								data-variant="quiet"
								role="menuitem"
								data-trail="slotMenu.show"
								onclick={() => {
									closeSlotMenu();
									void showHidden(s.key);
								}}><Eye size={16} aria-hidden="true" />{t('wardrobe.showSlot')}</button
							>
						{:else}
							{@const canImport = !isDemo() && !favoritesOnly}
							{#if !favoritesOnly}
								{@const actions = own[slotAt]}
								{@const lower = getLocale() === 'en' ? s.label.toLowerCase() : s.label}
								<button
									class="row bu-action"
									data-variant="quiet"
									role="menuitem"
									data-trail="wardrobe.randomSlot"
									aria-disabled={!groupRandomChoices(s.key).length || undefined}
									onclick={() => randomizeGroup(s.key)}
									><Shuffle size={16} aria-hidden="true" />{t('wardrobe.randomLowerItem', {
										lower
									})}</button
								>
								<button
									class="row bu-action"
									data-variant="quiet"
									role="menuitem"
									data-trail="wardrobe.randomSlotAndColor"
									aria-disabled={!groupRandomChoices(s.key, true).length || undefined}
									onclick={() => randomizeGroup(s.key, true)}
									><Shuffle size={16} aria-hidden="true" />{t('wardrobe.randomLowerItemAndColor', {
										lower
									})}</button
								>
								<button
									class="row bu-action"
									data-variant="quiet"
									role="menuitem"
									data-trail="wardrobe.takeOffSlot"
									aria-disabled={!actions?.worn || undefined}
									onclick={() => {
										if (!actions?.worn) return;
										closeSlotMenu();
										clearSlots(s.key);
									}}
									><RotateCcw size={16} aria-hidden="true" />{t('wardrobe.takeOffLower', {
										lower
									})}</button
								>
							{/if}
							{#if canImport}
								<button
									class="row bu-action"
									data-variant="quiet"
									role="menuitem"
									data-trail="slotMenu.import"
									onclick={() => {
										closeSlotMenu();
										openImport('items', undefined, s.key);
									}}
									><Import size={16} aria-hidden="true" />{openerLabel(
										t('itemImport.title')
									)}<SurfaceChevron /></button
								>
							{/if}
							{#if !favoritesOnly}<hr />{/if}
							<button
								class="row bu-action"
								data-variant="quiet"
								role="menuitem"
								aria-disabled={slotAt === 0 || undefined}
								data-trail="slotMenu.moveUp"
								onclick={() => {
									if (slotAt === 0) return;
									closeSlotMenu();
									moveTo(s.key, slotAt - 1);
								}}><ArrowUp size={16} aria-hidden="true" />{t('wardrobe.moveUp')}</button
							>
							<button
								class="row bu-action"
								data-variant="quiet"
								role="menuitem"
								aria-disabled={slotAt === own.length - 1 || undefined}
								data-trail="slotMenu.moveDown"
								onclick={() => {
									if (slotAt === own.length - 1) return;
									closeSlotMenu();
									moveTo(s.key, slotAt + 1);
								}}><ArrowDown size={16} aria-hidden="true" />{t('wardrobe.moveDown')}</button
							>
							<button
								class="row bu-action"
								data-variant="quiet"
								role="menuitem"
								aria-disabled={!!slotHideBlock || undefined}
								data-trail="slotMenu.hide"
								onclick={() => void hide(s.key)}
								><EyeOff size={16} aria-hidden="true" /><span class="row-name"
									>{t('wardrobe.hideSlot')}{#if slotHideBlock}<small class="row-reason"
											>{slotHideBlock}</small
										>{/if}</span
								></button
							>
							<hr />
						{/if}
						<button
							class="row bu-action"
							data-variant="quiet"
							role="menuitem"
							data-trail="slotMenu.settings"
							onclick={() => openSlotSettings(s.key)}
							>{#if slotCustom}<Pencil size={16} aria-hidden="true" />{openerLabel(
									t('wardrobe.editSlot')
								)}{:else}<CopyPlus size={16} aria-hidden="true" />{openerLabel(
									t('wardrobe.makeACustomCopy')
								)}{/if}<SurfaceChevron /></button
						>
					{/if}
					{@render editMenuItem(closeSlotMenu, slotSource)}
				</div>
			</div>
			<!-- One shared slot picker, its arrow on the Equipped cell that opened it (like the slot menu). -->
			<div
				id="equipped-picker"
				class="menu bu-popover-anchor equipped-picker"
				data-placement="bottom"
				popover
				role="dialog"
				aria-label={pickerEntry
					? t('wardrobe.labelItems', { label: pickerEntry.label })
					: undefined}
				bind:this={picker}
				onbeforetoggle={(e) => {
					if (e.newState === 'closed' && hoveredSlot !== pickerFor) gearFeedback.inspect('');
				}}
				onfocusout={(e) => {
					// Tab or Shift+Tab out of the picker closes it, like the menus; outside clicks are the popover's light dismiss.
					const to = e.relatedTarget;
					// A press on a cell moves focus there first; its own click toggles the picker. A tile's own menu opened from
					// the picker stays over it.
					if (
						pickerOpen &&
						to instanceof HTMLElement &&
						!picker?.contains(to) &&
						!to.matches('[popovertarget="equipped-picker"]:active') &&
						!to.closest('#item-menu, #item-choice')
					)
						closePicker();
				}}
				ontoggle={(e) => {
					pickerOpen = e.newState === 'open';
					focusedSlot = '';
					// The scrollbar's room is kept whether or not many tiles scroll, and added to the width, so the picker
					// always fits as many tiles per row as the list.
					const surface = picker?.querySelector<HTMLElement>('.menu-surface');
					if (pickerOpen && surface) {
						const style = getComputedStyle(surface);
						const gutter =
							surface.offsetWidth -
							surface.clientWidth -
							parseFloat(style.borderLeftWidth) -
							parseFloat(style.borderRightWidth);
						picker?.style.setProperty('--picker-gutter', `${Math.max(0, gutter)}px`);
					}
					popoverFocus(e, false);
					// In Edit, focus a selected item or the first available checkbox. Otherwise focus what is worn.
					const slot = pickerFor;
					if (pickerOpen)
						requestAnimationFrame(() => {
							if (!picker?.matches(':popover-open') || pickerFor !== slot) return;
							pickerFocusTarget()?.focus();
						});
				}}
			>
				<PopoverArrow />
				<div class="menu-surface bu-popover-surface bu-floating" data-tile-scroll>
					{#if pickerEntry && pickerOpen}{@render slotTiles(pickerEntry, true)}{/if}
				</div>
			</div>
			<p class="sr" aria-live="polite">{announcement}</p>
			<span hidden id={workNote('busy')}>{t('experience.tabWorkRunning')}</span>
			<span hidden id={workNote('stopped')}>{t('experience.tabWorkAttention')}</span>
			<!-- Always mounted: a ⋮ click opens it in the same task, before the chosen item renders into it. -->
			<ItemMenu
				id={menuFor}
				entry={menuShared}
				onedit={!edit.active && !isDemo() ? beginEdit : undefined}
				onkeep={(entry) => void keepShared(entry)}
				marks={menuShared ? sharedMarks(menuShared) : menuItem ? marksOf(menuItem) : []}
				generation={menuGeneration}
				generationInfo={menuGeneration
					? generationStatus(
							menuGeneration,
							$queue.jobs,
							now,
							!!app.key,
							$queue.paused,
							outcomeFormatters
						)
					: undefined}
				onremove={(id) => void trashItem(id, itemSuccessor(id))}
				onmove={(id, target) => void moveTileFromMenu(id, target)}
				favorite={favorites.has(menuFor)}
				ontogglefavorite={(id) => void toggleFavorite(id)}
				bind:open={menuOpen}
			/>
			<ItemChoiceMenu
				bind:this={choice}
				bind:itemId={choiceFor}
				bind:open={choiceOpen}
				onedit={!edit.active && !isDemo() ? beginEdit : undefined}
			/>
			<!-- Navigation over the list's sections (not tabs): arrows move along it like the other rails (Studio.svelte). -->
			<div class="slot-rail-column">
				<nav
					class="slot-rail bu-scroll-hidden bu-edge-fade"
					aria-label={t('wardrobe.equipmentSlots')}
					bind:this={rail}
					{@attach edgeFade({ axis: 'y', size: 24 })}
				>
					<ul class="slot-rail-list" data-arrows>
						{#if !searching}<li>
								<!-- Always first and never sortable: Equipped is not a slot. -->
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-rail-equipped
									data-trail="wardrobe.railEquipped"
									data-filled={(tryingOn ? !!tryOnPreview : equippedCount > 0) || undefined}
									aria-current={equippedCurrent ? 'true' : undefined}
									aria-describedby={overviewStatus ? overviewStatusId : undefined}
									tabindex={equippedCurrent ? 0 : -1}
									onclick={(event) => void showEquipped(event)}
									>{#if tryingOn}<Briefcase size={24} aria-hidden="true" />{:else}<PersonStanding
											size={24}
											aria-hidden="true"
										/>{/if}<span class="bu-rail-label">{overviewLabel}</span><i
										class="bu-rail-dot"
										aria-hidden="true"
									></i></button
								>
								{#if overviewStatus}<span class="sr" id={overviewStatusId}>{overviewStatus}</span
									>{/if}
							</li>{/if}
						{#each filteredSections as s (s.key)}{@const work = s.fromOthers
								? undefined
								: draftActivity(s.key)}
							<li>
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-activity={work}
									aria-describedby={work && workNote(work)}
									data-rail={s.key}
									data-trail="wardrobe.railSlot"
									popovertarget={!s.fromOthers ? 'slot-menu' : undefined}
									data-sortable={!s.fromOthers || undefined}
									data-armed={armed === s.key || undefined}
									data-dragged={(!drag?.source.item && drag?.source.key === s.key) || undefined}
									data-filled={s.worn || undefined}
									aria-current={!notShownCurrent && !equippedCurrent && ui.group === s.key
										? 'true'
										: undefined}
									aria-label={s.worn ? t('wardrobe.equipped', { label: s.label }) : s.label}
									aria-haspopup={!s.fromOthers ? 'menu' : undefined}
									aria-expanded={!s.fromOthers ? slotMenuOpen && slotFor === s.key : undefined}
									tabindex={!notShownCurrent && !equippedCurrent && ui.group === s.key ? 0 : -1}
									onclick={(event) => {
										event.preventDefault();
										if (!s.fromOthers && !tryingOn && !edit.active) gearFeedback.tap(s.key);
										// Studio activates the rail's arrow steps with a synthetic click. Enter or Space
										// is the actual jump into the chosen section, with focus on its first tile.
										if (event.isTrusted && event.detail === 0) {
											void show(s.key, true);
											const section = document.getElementById(sectionId(s.key));
											const grid = section?.querySelector<HTMLElement>('[data-tile-nav]');
											const first = grid && tileButtons(grid)[0];
											if (first) focusTile(first);
											else section?.querySelector<HTMLElement>('.section-menu')?.focus();
										} else void show(s.key);
									}}
									{@attach (node) =>
										s.fromOthers
											? undefined
											: untrack(() =>
													slotDrag(node, {
														...dragOptions({
															key: s.key,
															label: s.label,
															hidden: false,
															rail: true
														}),
														menu: (element) => openSlotMenu(s.key, element)
													})
												)}
									><span class="slot-drag-icon"
										><GroupIcon group={s.key} surface="rail" /><GripVertical
											class="slot-grip"
										/></span
									><span class="bu-rail-label">{s.label}</span><i
										class="bu-rail-dot"
										aria-hidden="true"
									></i></button
								>
							</li>
						{/each}
						{#if filteredNotShown.length}<li>
								<button
									class="bu-action slot-tab"
									data-variant="rail"
									data-not-shown
									data-trail="wardrobe.railNotShown"
									aria-current={notShownCurrent ? 'true' : undefined}
									tabindex={notShownCurrent ||
									!filteredSections.some((slot) => slot.key === ui.group)
										? 0
										: -1}
									aria-label={t('wardrobe.notShownLengthSlots', {
										length: formatNumber(filteredNotShown.length)
									})}
									onclick={() => void showNotShown()}
									><EyeOff size={24} aria-hidden="true" /><span class="bu-rail-label"
										>{t('wardrobe.notShown')}</span
									></button
								>
							</li>{/if}
					</ul>
					{#if drag?.source.rail && drag.line != null}<div
							class="bu-separator slot-drop-line"
							style:top="{drag.line}px"
							aria-hidden="true"
						></div>{/if}
				</nav>
				<!-- Outside the scrolling tabs, so it never scrolls away. -->
				<div class="slot-rail-footer">
					<button
						class="bu-action slot-tab slot-add"
						data-trail="wardrobe.addSlot"
						data-variant="rail"
						aria-label={t('slotsSheet.titleAddSlot')}
						aria-haspopup="dialog"
						title={t('slotsSheet.titleAddSlot')}
						onclick={addSlot}
						><Plus size={24} aria-hidden="true" /><span class="bu-rail-label"
							>{t('wardrobe.addSlot')}</span
						></button
					>
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.equipped-row {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
	}

	.wardrobe[data-favorites-only] :is(.section-menu, .slot-tab[data-sortable]) {
		cursor: pointer;
	}

	/* Leave room for Bronze's focus outlines inside the scroll viewport in every sticky header. */
	.wardrobe-section-head {
		padding-block: 6px;
	}
	.try-on-list {
		scroll-padding-block-start: var(--try-on-header-height);
	}
	@media (max-width: 340px) and (orientation: portrait) {
		/* The list's focus padding already separates the overview actions from the slot rail. */
		.wardrobe-panes {
			column-gap: 0;
		}
	}
	@media (max-width: 430px) and (max-height: 650px) and (orientation: portrait) {
		.try-on-list,
		.editing-list {
			scroll-padding-block-start: 0;
		}
		/* Leave room to reveal a look below the wrapped header with the stage controls visible. */
		.try-on-list .overview-head,
		.editing-list .wardrobe-section-head {
			position: relative;
			inset-block-start: auto;
		}
	}
	.overview-actions[hidden] {
		display: none;
	}
	.overview-head {
		flex-wrap: wrap;
		row-gap: 2px;
	}
	.overview-tabs,
	.overview-actions {
		display: flex;
		align-items: center;
	}
	/* The space between the two tabs belongs to them, so their targets meet. */
	.overview-tabs {
		--overview-tab-gap: 16px;
		flex-wrap: wrap;
		min-width: 0;
		margin-inline: calc(var(--overview-tab-gap) / -2);
	}
	.overview-tab {
		min-height: 44px;
		padding-inline: calc(var(--overview-tab-gap) / 2);
	}
	.overview-tab :global(svg) {
		flex: none;
	}
	.overview-content {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	.overview-content > :global(*) {
		grid-area: 1 / 1;
	}
	@media (max-height: 650px) and (orientation: portrait) {
		.shop {
			--wardrobe-art-size: 44px;
		}
	}
	/* Keep the slot grid in layout so its wrapped rows set Try on's minimum height. Only the active tab draws its art. */
	.equipped-slots[inert] {
		visibility: hidden;
	}
	.overview-actions {
		/* Reserve both action targets and the count so switching tabs cannot rewrap the header. */
		min-inline-size: calc(88px + max(3ch, var(--overview-count-width)) + 8px);
		justify-content: flex-end;
		margin-inline-start: auto;
	}
	.overview-head .overview-actions .bu-section-count {
		margin-inline-start: 0;
	}
	.overview-head .overview-actions .bu-section-count > [aria-hidden='true'] {
		display: inline;
	}
	.wardrobe-section-head[data-slot-head] {
		column-gap: 2px;
	}
	.selected-section-title {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-inline-size: 100%;
		vertical-align: top;
	}
	.wardrobe-section-head :is(.section-menu, .overview-tab) {
		column-gap: 6px;
	}
	.wardrobe-section-head .section-menu {
		margin-block: 0;
	}
	.wardrobe-section-head .bu-section-count:not(.not-shown-count) {
		padding-inline-end: 8px;
	}
	@container wardrobe-list (max-width: 290px) {
		.overview-head {
			column-gap: 0;
		}
		.overview-tabs {
			--overview-tab-gap: 12px;
		}
		.overview-actions {
			min-inline-size: calc(88px + var(--overview-count-width));
		}
		.overview-head .overview-actions .bu-section-count {
			padding-inline-end: 0;
		}
	}
	@container wardrobe-list (max-width: 300px) {
		.overview-head .overview-actions {
			min-inline-size: 88px;
		}
		.overview-head .overview-actions .bu-section-count {
			position: absolute;
			padding: 0;
		}
		.overview-head .overview-actions .bu-section-count > [aria-hidden='true'] {
			display: none;
		}
	}
	@container wardrobe-list (max-width: 265px) {
		.overview-tab :global(svg) {
			display: none;
		}
	}
	.wardrobe-section-head .section-action {
		margin: 0;
	}
	/* Keep the native tab stops and return-focus targets while removing the idle actions from the row. */
	@media (hover: hover) and (pointer: fine) {
		:global(.experience:not(.phone-layout))
			.slot-section:not(
				:hover,
				:has(
					:focus-visible,
					.section-more[aria-expanded='true'],
					.section-action[data-tip-revealed]
				)
			)
			> .wardrobe-section-head {
			& .section-action {
				position: absolute;
				inset-inline-end: 0;
				clip-path: inset(50%);
				pointer-events: none;
			}
			/* On a narrow desktop dock, the count has room once the actions are out of the flow. */
			&:not(:has(> .overview-tabs)) .bu-section-count > [aria-hidden='true'] {
				display: inline;
			}
		}
	}
	.not-shown-toggle > :global(svg) {
		flex: none;
	}

	.item-tile[data-tile] {
		user-select: none;
		-webkit-touch-callout: none;
	}

	.drag-item-caption {
		display: grid;
		min-inline-size: 0;
	}
	.drag-item-art {
		display: grid;
		place-items: center;
		inline-size: 48px;
		block-size: 48px;
		flex: none;
	}
</style>
