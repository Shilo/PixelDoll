<script lang="ts">
	import type { Snippet } from 'svelte';
	// An item's actions, the same rows in the same order wherever its ⋮ opens: its Wardrobe tile (with View and edit
	// first) and its View and edit window (without). Grouped: open it, make new art from it (free, then priced in the sheet
	// that opens), organize it; like every object's menu it ends with Rename, Download ZIP and Move to Trash. Rare setup and
	// frame fixes live in the window's sections, next to what they change (docs/design/menus-and-details.md).
	import { tick } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import type { Item, Manifest } from '../lib/store/manifest.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { canEditItemAppearance } from './appearanceSource.ts';
	import DeleteRow from './DeleteRow.svelte';
	import OpenInEditorRow from './OpenInEditorRow.svelte';
	import RenameRow from './RenameRow.svelte';
	import { downloadItemZip } from './download.svelte.ts';
	import { navigateMenu } from './experience/focus.ts';
	import GroupIcon from './GroupIcon.svelte';
	import { HEALTH_LABEL, healthOf, missingFramesNote, shownMissingNote } from './model.ts';
	import { extendable } from './movePricing.ts';
	import { openerLabel } from './openerLabel.ts';
	import { canRecolor, recolorItem } from './recolorItem.ts';
	import { slotLabelMessage } from './slots.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { editorLock, itemEditIntent } from './unifiedEditorLaunch.svelte.ts';
	import {
		doc,
		store,
		ui,
		isDemo,
		itemSlotTargets,
		openAppearance,
		openCopyForSelf,
		openNewItem,
		openRename
	} from './state.svelte.ts';
	import {
		ArrowRightLeft,
		ChevronLeft,
		Download,
		Eye,
		Palette,
		RefreshCw,
		Sparkles,
		Star
	} from './icons.ts';

	let {
		m,
		it,
		inDetails = false,
		labelledby,
		label,
		picking = $bindable(false),
		act,
		leave = (go) => go(),
		onmove,
		favorite,
		ontogglefavorite,
		ondelete,
		select
	}: {
		m: Manifest;
		it: Item;
		/** Opened from the item's details window: no Details row, and the sheets it opens return there. */
		inDetails?: boolean;
		labelledby?: string;
		label?: string;
		/** Move to slot shows its slots in place of the rows. */
		picking?: boolean;
		/** Closes the menu, then runs the action. */
		act: (action: () => void) => void;
		/** Wraps opening a sheet that returns here (the details window keeps its place). */
		leave?: (go: () => void) => void;
		onmove: (target: string) => void;
		favorite?: boolean;
		ontogglefavorite?: () => void;
		ondelete: () => void;
		/** Select…, which starts choosing several items in the list the menu opened from. */
		select?: Snippet;
	} = $props();

	let root = $state<HTMLElement>();
	const back = $derived(inDetails ? ('item' as const) : undefined);
	const targets = $derived(itemSlotTargets(m, it));
	const recolorable = $derived(canRecolor(m, it.id));
	const appearanceEditable = $derived(canEditItemAppearance(m, it));
	const remakeOnly = $derived(!!it.copiedFrom && !extendable(m, it.id));
	// Checked without following playback; the row opens on the stage's frame when it is chosen.
	const editLock = $derived(
		editorLock(doc.id) || (itemEditIntent(it.id) ? '' : t('imageEditor.unified.unavailable'))
	);
	async function showTargets(show: boolean) {
		picking = show;
		await tick();
		root?.querySelector<HTMLElement>(show ? '[data-move-target]' : '[data-move-trigger]')?.focus();
	}
	// What Details has for the player to review (checks, fit, missing frames): its row shows a dot and describes the reason
	// (its name stays "Details…"), pointing to where the tile's warning is dealt with. The demo has nothing to act on.
	const attentionId = $props.id();
	const attention = $derived.by(() => {
		if (inDetails || isDemo()) return '';
		const health = healthOf(m, it);
		if (health === 'look' || health === 'stale' || health === 'unfitted')
			return displayMessage(HEALTH_LABEL[health]);
		const missing = store.project ? shownMissingNote(store.project, it) : missingFramesNote(m, it);
		return missing ? displayMessage(missing) : '';
	});
</script>

<div class="item-actions" bind:this={root}>
	{#if picking}
		<div
			class="move-targets"
			role="menu"
			aria-label={t('wardrobe.moveItemTo')}
			tabindex="-1"
			onkeydown={(event) => {
				if (event.key !== 'Escape') {
					navigateMenu(event.currentTarget, event);
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				void showTargets(false);
			}}
		>
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				tabindex={-1}
				data-trail="itemActions.moveBack"
				onclick={() => void showTargets(false)}
			>
				<ChevronLeft size={16} aria-hidden="true" />{t('wardrobe.moveItemBack')}
			</button>
			{#each targets as target (target.key)}
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					tabindex={-1}
					data-move-target
					data-trail="itemActions.moveTo"
					onclick={() => act(() => onmove(target.key))}
				>
					<GroupIcon group={target.key} surface="inline" />
					<span class="move-target-name">{displayMessage(slotLabelMessage(m, target.key))}</span>
				</button>
			{/each}
		</div>
	{:else}
		<div role="menu" aria-labelledby={labelledby} aria-label={label}>
			{#if !inDetails}<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					aria-describedby={attention ? attentionId : undefined}
					data-trail="itemActions.details"
					onclick={() =>
						act(() => {
							ui.selected = it.id;
							ui.sheet = 'item';
						})}
					><Eye size={16} aria-hidden="true" />{openerLabel(
						t('common.detailsMenu')
					)}{#if attention}<span class="details-dot" aria-hidden="true"></span><span
							id={attentionId}
							hidden>{attention}</span
						>{/if}<SurfaceChevron /></button
				>{/if}
			<OpenInEditorRow
				class="bu-action"
				trail="itemActions.openEditor"
				locked={editLock}
				{act}
				resolve={() => itemEditIntent(it.id, { facing: ui.dir, frame: ui.frame, clip: ui.anim })}
			/>
			<hr class="bu-separator" />
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="itemActions.recolor"
				aria-disabled={!recolorable || undefined}
				onclick={() => {
					if (recolorable) act(() => recolorItem(it.id));
				}}><Palette size={16} aria-hidden="true" />{t('itemPane.recolor')}<SurfaceChevron /></button
			>
			{#if !isDemo() && !it.variantOf}<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					aria-haspopup="dialog"
					data-trail="itemActions.appearance"
					aria-disabled={!appearanceEditable || undefined}
					onclick={() => {
						if (appearanceEditable) act(() => leave(() => openAppearance(doc.id, it.id, back)));
					}}
					><Sparkles size={16} aria-hidden="true" />{t('appearance.action')}<SurfaceChevron
					/></button
				>{/if}
			{#if !isDemo()}
				<!-- The New item sheet that opens next prices the attempt before anything is spent. -->
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="itemActions.remake"
					aria-disabled={!it.prompt || undefined}
					onclick={() => {
						if (!it.prompt) return;
						act(() =>
							remakeOnly
								? openCopyForSelf(it)
								: openNewItem(it.slot, { slot: it.slot, prompt: it.prompt })
						);
					}}
					><RefreshCw size={16} aria-hidden="true" />{openerLabel(
						remakeOnly ? t('itemMenu.remake') : t('itemMenu.createVariant')
					)}<SurfaceChevron /></button
				>
			{/if}
			<hr class="bu-separator" />
			{#if ontogglefavorite}<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					data-trail="itemActions.favorite"
					onclick={() => act(ontogglefavorite)}
					><Star size={16} aria-hidden="true" />{favorite
						? t('wardrobe.removeFavorite')
						: t('wardrobe.addFavorite')}</button
				>{/if}
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-move-trigger
				data-trail="itemActions.move"
				aria-disabled={!targets.length || undefined}
				onclick={() => {
					if (targets.length) void showTargets(true);
				}}
			>
				<ArrowRightLeft size={16} aria-hidden="true" />{openerLabel(
					t('wardrobe.moveItemTo')
				)}<SurfaceChevron />
			</button>
			{@render select?.()}
			{#if !it.variantOf}<RenameRow
					trail="itemActions.rename"
					class="bu-action"
					locked={isDemo() ? t('itemMenu.demoRenameLocked') : ''}
					onclick={() => act(() => leave(() => openRename(doc.id, { itemId: it.id, back })))}
				/>{/if}
			<button
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="itemActions.download"
				onclick={() => act(() => void downloadItemZip(it.id))}
				><Download size={16} aria-hidden="true" />{t('common.downloadZip')}</button
			>
			<hr class="bu-separator" />
			<DeleteRow
				opens
				trail="itemActions.delete"
				class="bu-action"
				label={t('itemMenu.labelDeleteItem')}
				locked={isDemo() ? t('itemMenu.demoDeleteLocked') : ''}
				onclick={() => act(ondelete)}
			/>
		</div>
	{/if}
</div>

<style>
	.item-actions {
		display: contents;
	}
	.move-targets {
		max-block-size: min(48dvh, 22rem);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.move-target-name {
		flex: 1;
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* Same 6px dot as the Wardrobe tabs and More, in the tile badge's warning color, at the trailing edge just before the
	   chevron (the dot takes the chevron's auto margin). */
	.details-dot {
		flex: none;
		width: 6px;
		height: 6px;
		margin-inline-start: auto;
		border-radius: 50%;
		background: var(--warn);
	}
	.details-dot ~ :global(svg[data-surface-chevron]) {
		margin-inline-start: 8px;
	}
</style>
