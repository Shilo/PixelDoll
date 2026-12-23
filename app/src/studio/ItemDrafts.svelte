<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { SvelteMap } from 'svelte/reactivity';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { app } from '../lib/app.svelte.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import { message } from '../lib/message.ts';
	import { live, queue } from '../lib/pixellab/queue.ts';
	import type { CellKey } from '../lib/store/manifest.ts';
	import { displayDirection } from './displayDirection.ts';
	import { canDraw, extractSavedLook } from './drawing.svelte.ts';
	import { selectedTab, successorFocus } from './experience/focus.ts';
	import { gearFeedback } from './experience/gearFeedback.ts';
	import { focusTile, tileButtons, tileFocus } from './experience/tileFocus.ts';
	import { experience, openCreation, panelIsOpen } from './experience/state.svelte.ts';
	import { croppedThumbnail } from './experience/thumbnails.svelte.ts';
	import { generationWorkStatus } from './generationStatus.ts';
	import GroupIcon from './GroupIcon.svelte';
	import Help from './Help.svelte';
	import { Ban, Briefcase, Plus } from './icons.ts';
	import ItemTileFrame, { openTileMenu } from './ItemTileFrame.svelte';
	import ItemTileProgress from './ItemTileProgress.svelte';
	import {
		acceptItemVariation,
		canBulkKeepLook,
		clearItemVariationPreview,
		currentDirectionFit,
		directionFits,
		directionFitVersion,
		itemVariationComparisonExit,
		itemVariationReviewPoses,
		itemVariationBatches,
		draftCount,
		lookPose,
		itemVariationSlots,
		itemVariationFinishQuote,
		itemVariationPreview,
		itemVariationSaving,
		openItemVariationFinish,
		previewItemVariation,
		itemVariationMaterials,
		randomItemVariationColors,
		savedLookExtraction,
		previewDirectionFit,
		previewEmptyItemSlot,
		saveDirectionFit,
		trashItemVariation,
		trashItemVariationBatch,
		tryOnFacing,
		type DirectionLookFit
	} from './itemVariations.svelte.ts';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import ShopTileMenu from './ShopTileMenu.svelte';
	import Sprite from './Sprite.svelte';
	import { slotLabel } from './slots.ts';
	import { doc, gens, store, toast, ui, view } from './state.svelte.ts';
	import Thumb from './Thumb.svelte';
	import TileMarks, { sortMarks, type Mark } from './TileMarks.svelte';
	import TileSelectionMark from './TileSelectionMark.svelte';
	import type { TileSelection } from './tileSelection.svelte.ts';
	import TrashDialog from './TrashDialog.svelte';

	let {
		slotHover,
		edit,
		onedit,
		onkeep,
		keeping
	}: {
		slotHover: Attachment<HTMLButtonElement>;
		edit: TileSelection;
		onedit: (opener: HTMLElement | null) => void;
		onkeep: (ids: readonly string[]) => Promise<void>;
		keeping: boolean;
	} = $props();
	type Batch = ReturnType<typeof itemVariationBatches>[number];
	type Candidate = Batch['candidates'][number];
	type FinishOffer = NonNullable<Awaited<ReturnType<typeof itemVariationFinishQuote>>>;

	const uid = $props.id();
	const keyboardHint = uid + '-look-keys';
	const folderId = (id: string) => uid + '-' + id;
	const panelId = (id: string) => folderId(id) + '-panel';
	const folderMenuId = (id: string) => folderId(id) + '-menu';
	const reviewLabel = (name: string, gens: number) =>
		t('itemDrafts.reviewFinish', { name, estimate: estimate(gens) });
	const batches = $derived(itemVariationBatches());
	const editableLook = (candidate: Candidate) =>
		candidate.discardable && !itemVariationSaving(candidate.id);

	let now = $state(Date.now());
	const pending = $derived(batches.some((item) => item.status === 'generating'));
	$effect(() => {
		if (!pending) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 15_000);
		return () => clearInterval(timer);
	});
	const canCreate = $derived(itemVariationSlots().length > 0);
	const showCreateTile = $derived(canCreate && batches.length === 0);
	const createLabel = $derived(t('itemDrafts.newPreviews'));
	let createCaptionBox = $state<DOMRectReadOnly>();
	let createLabelBox = $state<DOMRectReadOnly>();
	const shortLabel = $derived(
		createCaptionBox && createLabelBox && createLabelBox.width > createCaptionBox.width
	);
	const shuffleChoices = $derived(
		batches.flatMap((item) =>
			item.candidates.flatMap((candidate) => (candidate.image ? [{ item, candidate }] : []))
		)
	);
	const nextLooks = $derived(shuffleChoices.filter(({ candidate }) => candidate.id !== selectedId));
	const tileGap = 8;
	const minFolderWidth = 82;
	let gridWidth = $state(0);
	const columns = $derived(
		Math.max(1, Math.min(4, Math.floor((gridWidth + tileGap) / (minFolderWidth + tileGap))))
	);
	let createButton = $state<HTMLButtonElement>();
	let activeId = $state('');
	// Dismiss the choices without taking the look off the character. It can still be
	// compared with another piece of gear or tried in a live view.
	let collapsed = $state(false);
	const openId = $derived(collapsed ? '' : activeId);
	let handledComparisonExit = itemVariationComparisonExit();
	$effect(() => {
		const exit = itemVariationComparisonExit();
		if (exit === handledComparisonExit) return;
		handledComparisonExit = exit;
		untrack(() => currentOutfit());
	});
	let selectedId = $state('');
	let previewColors = $state.raw<ReturnType<typeof randomItemVariationColors>>();
	let shuffledId = $state('');
	let selectedPose = $state<CellKey>();
	let retainedFits = $state.raw<DirectionLookFit[]>([]);
	let fitDirection = $state('');
	let checkingFit = $state(false);
	let checkedFitVersion = $state<string>();
	const availableFits = $derived(retainedFits.filter(currentDirectionFit));
	const selectedFit = $derived(availableFits.find((fit) => fit.direction === fitDirection));
	const uncheckedFitText = $derived(t('itemDrafts.uncheckedFit'));
	const uncheckedFits = new SvelteMap<string, string>();
	const previewingId = $derived(itemVariationPreview()?.item);
	const wornMark: Mark = $derived({
		kind: 'worn',
		label: t('wardrobe.wearing'),
		text: t('wardrobe.wearingNote')
	});
	const emptyMark: Mark = $derived({
		kind: 'worn',
		label: t('wardrobe.empty'),
		text: t('wardrobe.titleNothingWornHere')
	});
	let empty = $state(false);
	let trash = $state<{ name: string; batchId: string; candidateId?: string }>();
	const trashLocked = $derived.by(() => {
		const target = trash;
		if (!target) return false;
		const folder = batches.find((item) => item.id === target.batchId);
		return target.candidateId
			? itemVariationSaving(target.candidateId) ||
					folder?.candidates.find((item) => item.id === target.candidateId)?.discardable === false
			: folder?.trashable === false ||
					folder?.candidates.some((item) => itemVariationSaving(item.id));
	});
	const batch = $derived(batches.find((item) => item.id === activeId));
	const fitVersion = $derived(batch?.originalPose ? directionFitVersion(batch.slot) : undefined);
	const activeIndex = $derived(batches.findIndex((item) => item.id === activeId));
	const entries = $derived.by(() => {
		const list: { kind: 'folder' | 'panel'; item: Batch }[] = [];
		const rowEnd = Math.min(
			batches.length - 1,
			(Math.floor(activeIndex / columns) + 1) * columns - 1
		);
		for (const [index, item] of batches.entries()) {
			list.push({ kind: 'folder', item });
			if (batch && openId && index === rowEnd) list.push({ kind: 'panel', item: batch });
		}
		return list;
	});
	const selected = $derived(batch?.candidates.find((item) => item.id === selectedId));
	const equippedId = $derived(batch && view.items[batch.slot]);
	const equipped = $derived(view.project?.manifest.items.find((item) => item.id === equippedId));
	const equippedName = $derived(
		equipped?.name ?? gens.find((gen) => gen.draft.spec.id === equippedId)?.input.name
	);
	const equippedFrame = $derived(equippedId ? store.results[equippedId]?.thumbnail : undefined);
	const reviewPoses = $derived(
		selected?.phase === 'complete' ? itemVariationReviewPoses(selected.id) : []
	);
	let finishOffer = $state<FinishOffer | null>(null);
	let pricing = $state(false);
	const addPrice = $derived(selected?.phase === 'complete' ? 0 : finishOffer?.gens);
	const canAdd = $derived(
		selected?.phase === 'complete' || (selected?.phase === 'preview' && !!finishOffer)
	);
	let busy = $state(false);
	// A folder stays open when the user scrolls down to the regular Wardrobe.
	// Release its marker then, without reading layout on each animation frame.
	let visiblePanel = $state('');
	function watchPanel(node: HTMLElement) {
		// On short screens the open folder's button can be all that fits below the header.
		const trigger = document.getElementById(folderId(openId));
		const visible = new Set<Element>();
		const observer = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) visible.add(entry.target);
				else visible.delete(entry.target);
			}
			if (node.isConnected) visiblePanel = visible.size ? node.id : '';
		});
		observer.observe(node);
		if (trigger) observer.observe(trigger);
		return () => {
			observer.disconnect();
			visiblePanel = '';
		};
	}
	// This is inline so it can scroll with the Wardrobe. Like the native Equipped
	// popover, wait for a click so a swipe or a press beginning inside can't dismiss it.
	let startedOutside = false;
	function dismissOutside(panel: HTMLElement) {
		function outside(event: Event) {
			const target = event.target;
			return (
				target instanceof Element &&
				!panel.contains(target) &&
				!target.closest('[data-item-draft-case], [data-try-on-header], [popover], dialog')
			);
		}
		function down(event: PointerEvent) {
			startedOutside = event.isPrimary && event.button === 0 && outside(event);
		}
		function click(event: MouseEvent) {
			if (event.detail && startedOutside && outside(event) && !edit.active && !ui.sheet) {
				collapsed = true;
			}
			startedOutside = false;
		}
		// Observe the click before a nested menu can consume an outside tile press.
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('click', click, true);
		return () => {
			startedOutside = false;
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('click', click, true);
		};
	}
	export function headerState() {
		const canAct = !edit.active && !busy;
		// Random look waits for the menu to close before scrolling the folder into view.
		// Until then the menu itself is inspecting the selected look.
		const revealing = shuffledId && shuffledId === selectedId;
		return {
			inspectionSlot:
				batch && openId && (revealing || visiblePanel === panelId(batch.id))
					? batch.slot
					: undefined,
			canCreate: !edit.active && canCreate,
			hasEmptyTile: showCreateTile,
			canShuffle: canAct && nextLooks.length > 0,
			canShuffleWithColors:
				canAct &&
				(nextLooks.length > 0 ||
					(shuffleChoices.length === 1 &&
						(previewColors?.materials ?? itemVariationMaterials(selectedId)).length > 0)),
			canTakeOff: canAct && (!!selected || (!!batch && empty && !!equippedName))
		};
	}
	export async function shuffleLook(withColors: boolean) {
		const { canShuffle, canShuffleWithColors } = headerState();
		if (!(withColors ? canShuffleWithColors : canShuffle)) return;
		const choices = nextLooks.length ? nextLooks : shuffleChoices;
		const { item, candidate } = choices[Math.floor(Math.random() * choices.length)];
		if (activeId !== item.id) selectedPose = undefined;
		activeId = item.id;
		collapsed = false;
		const colors = withColors
			? randomItemVariationColors(
					candidate.id,
					candidate.id === selectedId ? previewColors : undefined
				)
			: undefined;
		shuffledId = candidate.id;
		announcement = candidate.name;
		await choose(item, candidate, colors);
	}

	export function revealShuffledLook(scroll: boolean) {
		const id = shuffledId;
		shuffledId = '';
		// On short screens scrolling to the tile while the menu is open would hide its anchor.
		if (scroll && id && mounted && !edit.active && id === selectedId)
			document.getElementById(uid + '-tile-' + id)?.scrollIntoView({ block: 'start' });
	}
	export function takeOffLook() {
		if (headerState().canTakeOff) currentOutfit();
	}
	let announcement = $state('');
	let mounted = true;
	let request = 0;
	const estimate = (gens: number) => t('moves.estimate', { gens: formatNumber(gens) });
	const status = (value: Batch['status'] | Candidate['phase']) => {
		switch (value) {
			case 'generating':
			case 'finishing':
				return t('activity.generating');
			case 'stopped':
				return t('paidReview.state.failed');
			case 'complete':
			case 'ready':
				return t('paidReview.state.ready');
			case 'preview':
				return t('itemDrafts.preview');
		}
	};
	function candidateMarks(batch: Batch, candidate: Candidate): Mark[] {
		const unchecked = !!fitVersion && uncheckedFits.get(candidate.id) === fitVersion;
		const label = t('studioModel.health.look');
		return sortMarks([
			previewingId === candidate.id && wornMark,
			(unchecked || (!batch.originalPose && candidate.warning)) && {
				kind: 'check',
				label,
				text: unchecked ? uncheckedFitText : t('wardrobe.statusNote', { status: label })
			}
		]);
	}
	function currentOutfit(remove = false, compare = false) {
		request++;
		if (compare && selectedFit) ui.dir = tryOnFacing(selectedFit.direction);
		retainedFits = [];
		fitDirection = '';
		checkingFit = false;
		empty = remove || !equippedName;
		clearItemVariationPreview();
		if (remove && batch) previewEmptyItemSlot(batch.slot);
		else selectedPose = undefined;
		selectedId = '';
		previewColors = undefined;
		finishOffer = null;
		pricing = false;
	}
	async function closeCase(restoreFocus = true) {
		const opener = folderId(activeId);
		currentOutfit();
		activeId = '';
		collapsed = false;
		if (!restoreFocus) return;
		await tick();
		if (experience.screen !== 'studio') return;
		const tile = document.getElementById(opener) ?? createButton;
		if (!tile || !focusTile(tile)) selectedTab()?.focus();
	}
	onDestroy(() => {
		request++;
		mounted = false;
		clearItemVariationPreview();
	});
	async function toggleCase(item: Batch, event: MouseEvent) {
		if (item.status === 'generating') return;
		if (openId === item.id) {
			await closeCase();
			return;
		}
		if (activeId !== item.id) {
			activeId = item.id;
			currentOutfit();
		}
		collapsed = false;
		const opener = event.currentTarget;
		await tick();
		if (openId !== item.id) return;
		const panel = document.getElementById(panelId(item.id));
		if (event.detail === 0 && document.activeElement === opener) {
			const grid = panel?.querySelector<HTMLElement>('[data-tile-nav]');
			const tiles = grid ? tileButtons(grid) : [];
			const looks = tiles.filter((tile) => !tile.closest('.baseline-tile'));
			const target = looks.find((tile) => tile.ariaPressed === 'true') ?? looks[0] ?? tiles[0];
			if (target) {
				focusTile(target);
				return;
			}
		}
		panel?.querySelector('header')?.scrollIntoView({ block: 'nearest' });
	}
	function openFolderMenu(item: Batch, node: HTMLElement) {
		if (openId !== item.id) {
			openTileMenu(node.querySelector<HTMLButtonElement>(':scope > .tile-more'));
			return;
		}
		const more = document.getElementById(folderMenuId(item.id));
		if (!(more instanceof HTMLButtonElement)) return;
		more.scrollIntoView({ block: 'nearest' });
		openTileMenu(more);
	}
	async function moveToTrash() {
		if (!trash || trashLocked) return;
		const { batchId, candidateId } = trash;
		const land = successorFocus(
			document.getElementById(uid + '-tile-' + (candidateId ?? batchId)),
			() => document.getElementById(folderId(activeId)) ?? createButton ?? selectedTab()
		);
		if (candidateId) await trashItemVariation(batchId, candidateId);
		else await trashItemVariationBatch(batchId);
		trash = undefined;
		if (activeId === batchId) {
			if (!batches.some((entry) => entry.id === batchId)) {
				await closeCase(false);
			}
			if (selectedId === candidateId) currentOutfit();
		}
		await land();
	}
	export function openCreate() {
		if (headerState().canCreate) openCreation('looks', doc.id);
	}
	async function choose(batch: Batch, candidate: Candidate, colors?: typeof previewColors) {
		const chosenRequest = ++request;
		retainedFits = [];
		fitDirection = '';
		checkingFit = !!batch.originalPose;
		checkedFitVersion = batch.originalPose ? directionFitVersion(batch.slot) : undefined;
		selectedId = candidate.id;
		previewColors = colors;
		if (!selectedPose || !itemVariationReviewPoses(candidate.id).includes(selectedPose))
			selectedPose = batch.key as CellKey;
		pricing = candidate.phase === 'preview';
		if (!pricing) finishOffer = null;
		try {
			if (batch.originalPose) {
				clearItemVariationPreview();
				const fits = await directionFits(batch.id, candidate.id);
				if (chosenRequest === request) {
					retainedFits = fits.filter(currentDirectionFit);
					const fit = retainedFits[0];
					if (fit?.unchecked) uncheckedFits.set(candidate.id, fit.version);
					else uncheckedFits.delete(candidate.id);
					if (fit) selectFit(fit.direction);
				}
			} else previewItemVariation(batch.id, candidate.id, selectedPose, colors);
			if (pricing) {
				const offer = await itemVariationFinishQuote(batch.id, candidate.id);
				if (chosenRequest === request) finishOffer = offer;
			}
		} catch (error) {
			if (chosenRequest === request) {
				finishOffer = null;
				toast(errorMessage(error), { tone: 'danger', error });
			}
		} finally {
			if (chosenRequest === request) {
				pricing = false;
				checkingFit = false;
			}
		}
	}
	$effect(() => {
		if (!batch?.originalPose || !selected || busy || checkingFit) return;
		const current = directionFitVersion(batch.slot);
		if (current && current !== checkedFitVersion) {
			const folder = batch;
			const look = selected;
			untrack(() => void choose(folder, look, previewColors));
		}
	});
	function selectFit(direction: string) {
		const fit = availableFits.find((option) => option.direction === direction);
		fitDirection = fit && previewDirectionFit(fit, previewColors) ? fit.direction : '';
	}
	function addSelected(batch: Batch) {
		if (!selected || pricing || checkingFit || busy) return;
		if (batch.originalPose) {
			if (selectedFit) void add(batch, selected, selectedFit);
		} else if (canAdd) {
			if (addPrice === 0) void add(batch, selected);
			else if (finishOffer) openItemVariationFinish(batch.id, selected.id, finishOffer);
		}
	}
	function menuAdd(batch: Batch, candidate: Candidate) {
		if (!candidate.image || busy) return;
		const current = selectedId === candidate.id;
		if (current && (pricing || (batch.originalPose ? !selectedFit : !canAdd))) return;
		if (!batch.originalPose && candidate.phase !== 'complete' && candidate.phase !== 'preview')
			return;
		const label =
			batch.originalPose || candidate.phase === 'complete' || (current && addPrice === 0)
				? t('itemDrafts.keep')
				: current && addPrice
					? t('itemDrafts.finishShort', { estimate: estimate(addPrice) })
					: openerLabel(t('itemDrafts.finishAction'));
		return {
			label,
			run: async () => {
				if (selectedId === candidate.id) return addSelected(batch);
				const choosing = choose(batch, candidate);
				const selection = request;
				await choosing;
				if (
					mounted &&
					panelIsOpen() &&
					experience.screen === 'studio' &&
					!ui.sheet &&
					request === selection &&
					activeId === batch.id
				)
					addSelected(batch);
			}
		};
	}
	function extractLook(batch: Batch, candidate: Candidate, opener: HTMLElement | null) {
		if (busy || !panelIsOpen() || openId !== batch.id || edit.active || ui.sheet || ui.drawing)
			return;
		const source = savedLookExtraction(batch.id, candidate.id);
		if (!source) {
			toast(message('bulkEdit.changed'), { tone: 'warning' });
			return;
		}
		const comparison = request;
		void extractSavedLook(batch.slot, candidate.name, source, opener, () => {
			if (mounted && openId === batch.id && request === comparison) currentOutfit();
		});
	}
	function folderKeep(folder: Batch) {
		if (!folder.candidates.length || folder.originalPose) return;
		const ready = folder.candidates.filter(canBulkKeepLook);
		return {
			label: t(
				ready.length === folder.candidates.length ? 'bulkEdit.keepAll' : 'bulkEdit.keepReady'
			),
			disabled: !ready.length || busy || keeping,
			run: async () => {
				const row = document.getElementById(uid + '-tile-' + folder.id);
				const land = successorFocus(row, selectedTab);
				await onkeep(ready.map(({ id }) => id));
				await tick();
				if (
					mounted &&
					experience.screen === 'studio' &&
					panelIsOpen() &&
					!row?.isConnected &&
					document.activeElement === document.body
				)
					await land();
			}
		};
	}

	export function handleEscape(event: KeyboardEvent) {
		if (
			!openId ||
			event.key !== 'Escape' ||
			event.repeat ||
			event.defaultPrevented ||
			document.fullscreenElement ||
			ui.sheet ||
			document.querySelector(':popover-open, dialog:modal') ||
			(event.target as HTMLElement).closest('select')
		)
			return;
		event.preventDefault();
		void closeCase();
	}
	function shopShortcuts(node: HTMLElement) {
		gearFeedback.revealLook = (id) => {
			if (id !== selectedId || edit.active) return;
			startedOutside = false;
			collapsed = false;
		};
		node.addEventListener('keydown', handleEscape);
		return () => {
			gearFeedback.revealLook = undefined;
			node.removeEventListener('keydown', handleEscape);
		};
	}
	function ownsFocus() {
		return (
			!!openId &&
			(document.activeElement === document.body ||
				document.getElementById(panelId(openId))?.contains(document.activeElement))
		);
	}
	async function leaveSaved(batchId: string, id: string) {
		if (activeId !== batchId || selectedId !== id) return;
		if (batches.some((entry) => entry.id === batchId)) {
			currentOutfit();
			await tick();
			if (experience.screen === 'studio' && ownsFocus())
				document.getElementById(folderId(batchId))?.focus({ preventScroll: true });
			return;
		}
		await closeCase(ownsFocus());
	}
	$effect(() => {
		// Paid finishing and changes from another tab can remove the selection while this panel is open.
		if (busy || keeping || trash || !activeId || edit.active) return;
		const saved = store.project?.manifest.items.find((item) => item.id === selectedId);
		if (saved) {
			const batchId = activeId;
			untrack(() => void leaveSaved(batchId, saved.id));
		} else if (!batch) untrack(() => void closeCase(ownsFocus()));
		else if (selectedId && !selected) untrack(() => currentOutfit());
	});
	async function add(batch: Batch, candidate: Candidate, fit?: DirectionLookFit) {
		busy = true;
		try {
			if (fit) {
				await saveDirectionFit(fit);
				if (activeId === batch.id && selectedId === candidate.id)
					ui.dir = tryOnFacing(fit.direction);
			} else await acceptItemVariation(batch.id, candidate.id);
			announcement = t('itemDrafts.added', { name: candidate.name });
			await leaveSaved(batch.id, candidate.id);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			busy = false;
		}
	}
</script>

{#snippet folderPanel(batch: Batch)}
	{@const editing = edit.active}
	<section
		class="draft-case bu-floating hover-actions-section"
		id={panelId(batch.id)}
		data-item-draft-panel
		{@attach watchPanel}
		{@attach dismissOutside}
		aria-labelledby={folderId(batch.id)}
		style:--folder-arrow-position={((activeIndex % columns) + 0.5) / columns}
	>
		<PopoverArrow />
		<header class="folder-header">
			<h3 class="bu-section-title folder-title">
				<GroupIcon group={batch.slot} surface="header" />
				<span>{batch.name}</span>
			</h3>
			{#if !editing}
				<ShopTileMenu
					id={folderMenuId(batch.id)}
					name={batch.name}
					ontrash={() => (trash = { name: batch.name, batchId: batch.id })}
					{onedit}
					keepAll={folderKeep(batch)}
				/>
			{/if}
		</header>

		{#if batch.status !== 'ready'}
			<p class="muted small" role="status">
				{batch.reason ? displayMessage(batch.reason) : status(batch.status)}
			</p>
		{/if}
		<div
			class="slot-tiles"
			data-rows
			data-tile-nav
			role="group"
			aria-label={t('itemDrafts.previews')}
			aria-describedby={keyboardHint}
			{@attach tileFocus}
		>
			{#if !editing}<div class="baseline-tile" data-split={!!equippedName || undefined}>
					{#if equippedName}
						<button
							class="bu-tile item-tile baseline-equipped"
							type="button"
							aria-describedby={panelId(batch.id) + '-outfit'}
							aria-pressed={!selectedId && !empty}
							aria-disabled={busy || undefined}
							onclick={() => !busy && currentOutfit(false, true)}
						>
							<span class="bu-tile-art" aria-hidden="true">
								{#if equippedFrame}<Sprite
										img={croppedThumbnail(equippedFrame) ?? equippedFrame}
										k={1}
										fitToBox
										label=""
									/>
								{:else if equipped && view.project}<Thumb project={view.project} item={equipped} />
								{:else}<GroupIcon group={batch.slot} surface="thumbnail" />{/if}
							</span>
							<span class="tile-caption"><span class="bu-tile-label">{equippedName}</span></span>
							{#if !selectedId && !empty}<TileMarks marks={[wornMark]} />{/if}
						</button>
						<span class="sr" id={panelId(batch.id) + '-outfit'}
							>{t('itemDrafts.currentOutfit')}</span
						>
					{/if}
					<button
						class="bu-tile item-tile baseline-empty"
						type="button"
						data-variant="empty"
						aria-pressed={!selectedId && (empty || !equippedName)}
						aria-disabled={busy || undefined}
						onclick={() => !busy && currentOutfit(true, true)}
					>
						<span class="bu-tile-art" aria-hidden="true"><Ban size={equippedName ? 14 : 24} /></span
						>
						<span class="tile-caption"
							><span class="bu-tile-label">{t('wardrobe.empty')}</span></span
						>
						{#if !selectedId && (empty || !equippedName)}<TileMarks marks={[emptyMark]} />{/if}
					</button>
				</div>{/if}
			{#each batch.candidates as candidate (candidate.id)}
				{@const marks = candidateMarks(batch, candidate)}
				{@const warning = marks.find(({ kind }) => kind === 'check')}
				{@const readiness =
					editing &&
					(canBulkKeepLook(candidate)
						? t('paidReview.state.ready')
						: candidate.phase === 'preview'
							? t('bulkEdit.finishNeeded')
							: undefined)}
				{@const statusId = uid + '-keep-' + candidate.id}
				<ItemTileFrame id={uid + '-tile-' + candidate.id} tile={candidate.id}>
					<button
						class="bu-tile item-tile"
						type="button"
						role={editing ? 'checkbox' : undefined}
						aria-checked={editing ? edit.ids.has(candidate.id) : undefined}
						data-selected={(editing && edit.ids.has(candidate.id)) || undefined}
						aria-pressed={editing ? undefined : selectedId === candidate.id}
						aria-describedby={[
							warning ? uid + '-warning-' + candidate.id : '',
							readiness ? statusId : ''
						]
							.filter(Boolean)
							.join(' ') || undefined}
						disabled={editing ? !editableLook(candidate) : !candidate.image}
						aria-disabled={(!editing && busy) || undefined}
						onclick={() => {
							if (editing) edit.toggle(candidate.id);
							else if (!busy) void choose(batch, candidate);
						}}
					>
						<span class="bu-tile-art" aria-hidden="true">
							{#if candidate.image}<Sprite
									img={croppedThumbnail(candidate.image) ?? candidate.image}
									k={1}
									fitToBox
									label=""
								/>{/if}
						</span>
						<span class="tile-caption generation-caption">
							{#if !batch.originalPose && (candidate.phase === 'finishing' || candidate.phase === 'stopped')}
								<span class="generation-time bu-muted small">{status(candidate.phase)}</span>
							{/if}
							<span class="bu-tile-label tile-name">{candidate.name}</span>
							{#if readiness}<span
									id={statusId}
									class="generation-time bu-muted small"
									aria-hidden="true">{readiness}</span
								>{/if}
						</span>
						{#if editing}<TileSelectionMark checked={edit.ids.has(candidate.id)} />{:else}<TileMarks
								{marks}
							/>{/if}
						{#if warning}
							<span id={uid + '-warning-' + candidate.id} hidden>{warning.text}</span>
						{/if}
					</button>
					{#if !editing}<ShopTileMenu
							name={candidate.name}
							{marks}
							add={menuAdd(batch, candidate)}
							onextract={candidate.extractionFacing && !busy && canDraw()
								? (opener) => extractLook(batch, candidate, opener)
								: undefined}
							{onedit}
							ontrash={() =>
								(trash = { name: candidate.name, batchId: batch.id, candidateId: candidate.id })}
						/>{/if}
				</ItemTileFrame>
			{/each}
		</div>
		{#if selected?.phase === 'preview' && !pricing && !finishOffer}
			<p class="small muted" role="status">{t('itemDrafts.finishUnavailable')}</p>
		{/if}
		{#if selected && !editing}
			<div class="selection-actions" class:direction-review={batch.originalPose}>
				{#if selected && !batch.originalPose && reviewPoses.length > 1}
					<select
						class="bu-select"
						aria-label={t('generationDetails.settings.frame')}
						bind:value={selectedPose}
						onchange={() =>
							selected && previewItemVariation(batch.id, selected.id, selectedPose, previewColors)}
					>
						{#each reviewPoses as key (key)}
							<option value={key}>{lookPose(key, true)}</option>
						{/each}
					</select>
				{/if}
				{#if selected && batch.originalPose && availableFits.length > 1}
					<select
						class="bu-select"
						aria-label={t('itemDrafts.fitPreview')}
						value={fitDirection}
						disabled={busy || checkingFit}
						onchange={(event) => selectFit(event.currentTarget.value)}
					>
						<button type="button" class="fit-select-label">
							<selectedcontent></selectedcontent>
							<span class="fit-select-width" aria-hidden="true">
								{#each availableFits as fit (fit.direction)}
									<span>{displayDirection(tryOnFacing(fit.direction))}</span>
								{/each}
							</span>
						</button>
						{#each availableFits as fit (fit.direction)}
							<option value={fit.direction}>{displayDirection(tryOnFacing(fit.direction))}</option>
						{/each}
					</select>
				{:else if selectedFit?.unchecked}
					<Help title={t('studioModel.health.look')} text={uncheckedFitText} iconOnly warning />
				{/if}

				<button
					class="bu-action selection-action"
					class:pricing
					data-variant="primary"
					type="button"
					aria-busy={busy || pricing || checkingFit}
					aria-label={pricing
						? t('itemDrafts.finishAction')
						: addPrice
							? reviewLabel(selected.name, addPrice)
							: undefined}
					aria-disabled={busy ||
						pricing ||
						checkingFit ||
						(batch.originalPose ? !selectedFit : !canAdd)}
					onclick={() => addSelected(batch)}
				>
					<span class="quote">
						{!batch.originalPose && addPrice
							? t('itemDrafts.finishShort', { estimate: estimate(addPrice) })
							: t('itemDrafts.keep')}
					</span>
					{#if selected.phase === 'preview'}
						<span class="pending" aria-hidden="true"
							>{openerLabel(t('itemDrafts.finishAction'))}</span
						>
					{/if}
				</button>
			</div>
		{/if}
	</section>
{/snippet}

<span class="sr" id={keyboardHint}>{t('wardrobe.tileKeyboard')}</span>
{#if !batches.length && !canCreate}
	<p class="shop-note">{t('itemRoute.errors.variantSource')}</p>
{/if}
<div
	class="slot-tiles shop-tiles"
	data-rows
	data-tile-nav
	role="group"
	aria-label={t('experience.tabShop')}
	aria-describedby={keyboardHint}
	bind:clientWidth={gridWidth}
	style:--shop-columns={columns}
	style:--shop-gap="{tileGap}px"
	{@attach shopShortcuts}
	{@attach tileFocus}
>
	{#if showCreateTile}
		<button
			bind:this={createButton}
			class="bu-tile item-tile"
			type="button"
			data-variant="add"
			data-trail="shop.newDrafts"
			data-tip-anchor="add-drafts"
			aria-label={createLabel}
			title={createLabel}
			disabled={edit.active}
			onclick={openCreate}
		>
			<span class="bu-tile-art" aria-hidden="true"><Plus size={26} /></span>
			<span class="tile-caption create-caption" bind:contentRect={createCaptionBox}>
				<span class="bu-tile-label">{shortLabel ? t('common.new') : createLabel}</span>
				<span
					class="create-label-measure"
					aria-hidden="true"
					data-label={createLabel}
					bind:contentRect={createLabelBox}
				></span>
			</span>
		</button>
	{/if}
	{#each entries as entry (entry.kind + ':' + entry.item.id)}
		{#if entry.kind === 'panel'}
			{@render folderPanel(entry.item)}
		{:else}
			{@const item = entry.item}
			{@const selectedCount = edit.active
				? item.candidates.filter(
						(candidate) => editableLook(candidate) && edit.ids.has(candidate.id)
					).length
				: 0}
			{@const statusId = folderId(item.id) + '-status'}
			{@const selectionStatus = folderId(item.id) + '-selection'}
			{@const working = item.status === 'generating'}
			{@const job = working ? $queue.jobs.find((job) => job.id === item.receiptId) : undefined}
			{@const stopped = item.status === 'stopped' || (!!job && job.state !== 'done' && !live(job))}
			{@const progress =
				job?.state === 'done'
					? 100
					: job?.state === 'running'
						? Math.round(100 * Math.min(0.95, job.jobs[0]?.progress ?? 0.1))
						: 0}
			{@const count = formatNumber(working ? item.count : item.candidates.length)}
			{@const caption = stopped
				? status('stopped')
				: working
					? displayMessage(
							generationWorkStatus(
								job ? [job] : [],
								1,
								now,
								!!app.key,
								$queue.paused,
								message('generation.status.preparing')
							).text
						)
					: undefined}
			{@const covers = item.candidates
				.flatMap((candidate) =>
					candidate.image ? [{ id: candidate.id, image: candidate.image }] : []
				)
				.slice(0, 4)}
			{#snippet caseCaption()}
				<span
					class={[
						'tile-caption',
						{
							'generation-caption': !!caption,
							'case-caption': !stopped,
							'pending-caption': working,
							'with-diacritics': /\p{M}/u.test((item.name + (caption ?? '')).normalize('NFD'))
						}
					]}
					data-count={count}
					title={slotLabel(store.project?.manifest, item.slot)}
				>
					{#if caption}
						<span class="generation-time bu-muted small" id={stopped ? statusId : undefined}>
							{caption}
						</span>
					{/if}
					<span class="bu-tile-label tile-name">{item.name}</span>
					{#if !stopped}
						<span class="case-count bu-muted" aria-hidden="true">{count}</span>
						<span class="sr" id={statusId}>
							{draftCount(working ? item.count : item.candidates.length)}
						</span>
					{/if}
				</span>
			{/snippet}
			<ItemTileFrame
				id={uid + '-tile-' + item.id}
				tile={item.id}
				onmenu={(node) => {
					if (!edit.active) openFolderMenu(item, node);
				}}
			>
				<button
					id={folderId(item.id)}
					class="bu-tile item-tile"
					type="button"
					data-item-draft-case={item.id}
					data-look-slot={item.slot}
					{@attach slotHover}
					data-selected={openId === item.id || undefined}
					aria-label={item.name}
					aria-describedby={selectedCount ? `${statusId} ${selectionStatus}` : statusId}
					aria-expanded={openId === item.id}
					aria-disabled={working || undefined}
					title={working ? caption : undefined}
					aria-controls={openId === item.id ? panelId(item.id) : undefined}
					onclick={(event) => toggleCase(item, event)}
				>
					<span class="bu-tile-art case-art" aria-hidden="true" data-covers={covers.length}>
						{#each covers as cover (cover.id)}
							<Sprite img={croppedThumbnail(cover.image) ?? cover.image} k={1} fitToBox label="" />
						{:else}
							{#if !working || stopped}<Briefcase size={25} />{/if}
						{/each}
					</span>
					{#if !working}{@render caseCaption()}{/if}
					{#if selectedCount}
						<span class="color-tile-dot" aria-hidden="true"></span>
						<span class="sr" id={selectionStatus}
							>{t('bulkEdit.selected', { n: formatNumber(selectedCount) })}</span
						>
					{/if}
				</button>
				{#if working}
					{@render caseCaption()}
					{#if !stopped && caption}<ItemTileProgress
							name={item.name}
							pct={progress}
							status={caption}
						/>{/if}
				{/if}
				{#if !edit.active && openId !== item.id}
					<ShopTileMenu
						name={item.name}
						{onedit}
						keepAll={folderKeep(item)}
						ontrash={() => (trash = { name: item.name, batchId: item.id })}
					/>
				{/if}
			</ItemTileFrame>
		{/if}
	{/each}
</div>
{#if trash}
	<TrashDialog
		name={trash.name}
		body={t(trash.candidateId ? 'itemDrafts.trashDraftBody' : 'itemDrafts.trashFolderBody')}
		locked={trashLocked ? t('itemDrafts.trashPendingWork') : ''}
		onlocked={() => (ui.sheet = 'activity')}
		onconfirm={moveToTrash}
		oncancel={() => (trash = undefined)}
	/>
{/if}

<span class="sr" role="status">{announcement}</span>

<style>
	.create-caption {
		overflow: clip;
	}
	.create-label-measure {
		position: absolute;
		visibility: hidden;
		width: max-content;
	}
	.create-label-measure::before {
		content: attr(data-label);
	}
	.item-tile > .case-art {
		grid-template: minmax(0, 1fr) / minmax(0, 1fr);
		width: 100%;
		height: 100%;
		gap: 2px;
	}
	.case-art:is([data-covers='2'], [data-covers='3'], [data-covers='4']) {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.case-art:is([data-covers='3'], [data-covers='4']) {
		grid-template-rows: repeat(2, minmax(0, 1fr));
	}
	.case-art[data-covers='3'] > :global(:first-child) {
		grid-row: span 2;
	}
	.case-caption {
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: baseline;
		column-gap: 4px;
		padding-inline: 4px;
	}
	.pending-caption {
		position: absolute;
		inset-inline: 5px;
		inset-block-end: 5px;
		width: auto;
		font-size: calc(2rem / 3);
		line-height: 1.2;
		text-align: center;
		pointer-events: none;
	}
	.pending-caption .tile-name {
		overflow: hidden;
		font-size: inherit;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.case-caption .generation-time {
		grid-column: 1 / -1;
	}
	.case-caption .tile-name {
		grid-column: 2;
		grid-row: 2;
		text-align: center;
	}
	.case-count,
	.case-caption::before {
		font-variant-numeric: tabular-nums;
		grid-row: 2;
	}
	.case-count {
		grid-column: 3;
	}
	.case-caption::before {
		content: attr(data-count);
		visibility: hidden;
		grid-column: 1;
	}
	.slot-tiles.shop-tiles {
		grid-template-columns: repeat(var(--shop-columns), minmax(0, 1fr));
		gap: var(--shop-gap);
	}
	p {
		margin: 0;
	}
	.shop-note {
		margin-block: 4px 12px;
	}
	.draft-case {
		position: relative;
		container-type: inline-size;
		display: grid;
		grid-column: 1 / -1;
		min-width: 0;
		gap: 6px;
		margin-block-start: 2px;
		padding: 0 8px 8px;
	}
	.draft-case > :global(.bu-popover-arrow) {
		/* This inline panel positions the arrow from inside its border. */
		inset-block-start: -10px;
		inset-inline-start: calc(
			(100% + var(--shop-gap)) * var(--folder-arrow-position) - var(--shop-gap) / 2 - 6px
		);
	}
	.folder-header {
		display: flex;
		align-items: center;
		gap: 4px 8px;
	}
	.folder-header > :global(.tile-more) {
		flex: none;
		min-width: 44px;
		min-height: 44px;
	}
	.direction-review select {
		flex: 0 1 auto;
		min-inline-size: 36px;
		min-block-size: 44px;
		inline-size: max-content;
		field-sizing: fixed;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.fit-select-label,
	.fit-select-width {
		display: grid;
		min-inline-size: 0;
	}
	.fit-select-label > *,
	.fit-select-width > span {
		grid-area: 1 / 1;
	}
	/* Size the closed picker from every option while displaying only the selected label. */
	.fit-select-width {
		visibility: hidden;
		block-size: 0;
		overflow: hidden;
	}
	.fit-select-label selectedcontent {
		display: block;
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.selection-actions select {
		max-width: 100%;
	}
	.folder-title {
		display: flex;
		flex: 1 1 0;
		overflow: hidden;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.folder-title > span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.folder-title > :global(svg) {
		flex: none;
	}
	.selection-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 4px 8px;
		flex-wrap: wrap;
	}
	.selection-action {
		display: grid;
		place-items: center;
		flex: 0 1 auto;
		min-width: 0;
		min-height: 44px;
		max-width: 100%;
		padding-inline: 8px;
		font-size: inherit;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	/* Let both labels size the button. Disable immediately, but only show the
	   pending label and muted colors if the local price check takes a while. */
	.selection-action > span {
		grid-area: 1 / 1;
	}
	.selection-action.pricing .quote,
	.selection-action:not(.pricing) .pending {
		visibility: hidden;
	}
	.selection-action.pricing,
	.selection-action.pricing > span {
		transition-property: background-color, color, visibility;
		transition-delay: 120ms;
	}
	@starting-style {
		.selection-action.pricing {
			visibility: hidden;
		}
	}
	.baseline-tile[data-split] {
		display: grid;
		grid-template-rows: max(44px, calc(var(--wardrobe-art-size) - 24px)) 44px;
		gap: 2px;
	}
	.baseline-equipped {
		grid-template-rows: minmax(0, 1fr) var(--tile-caption-line);
		min-height: 44px;
	}
	.baseline-equipped > .bu-tile-art {
		height: 100%;
	}
	.baseline-tile[data-split] .baseline-empty {
		display: flex;
		flex-direction: row;
		justify-content: center;
		gap: 4px;
		min-height: 44px;
	}
	.baseline-tile[data-split] .baseline-empty > .bu-tile-art {
		height: auto;
	}
	.baseline-tile[data-split] .baseline-empty :is(.bu-tile-art, .tile-caption) {
		flex: none;
		width: auto;
		align-self: center;
	}
	.draft-case :global(.tile-wrap > .item-tile) {
		height: 100%;
	}
	.slot-tiles {
		grid-template-columns: repeat(auto-fill, minmax(max(82px, calc((100% - 24px) / 4)), 1fr));
	}
	@media (max-width: 360px) {
		.draft-case .slot-tiles {
			grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
		}
	}
</style>
