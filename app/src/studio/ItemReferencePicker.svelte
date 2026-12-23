<script lang="ts">
	// The character's own items as the picture for a new one, so a matching set needs no exported file.
	import { t } from 'whisper-i18n/svelte';
	import { outfitOnlyItem } from '../lib/equipment/outfit-items.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import { referenceFile, type ReferenceSize } from '../lib/image/reference.ts';
	import type { Item } from '../lib/store/manifest.ts';
	import { navigateMenu, popoverFocus } from './experience/focus.ts';
	import { ChevronDown } from './icons.ts';
	import { crop, itemReferenceFrame, thumbCells } from './model.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import { slotLabelMessage } from './slots.ts';
	import { doc, store, toast, view } from './state.svelte.ts';
	import Thumb from './Thumb.svelte';

	let {
		max,
		disabled,
		onfiles
	}: { max: ReferenceSize; disabled: boolean; onfiles: (files: File[]) => void } = $props();
	const menuId = $props.id();
	let menu = $state<HTMLElement>();
	let expanded = $state(false);
	const m = $derived(store.project?.manifest);
	/** Items with art, what the character wears first: a new item most often joins that outfit. */
	const items = $derived.by(() => {
		void doc.rev;
		if (!m) return [];
		const worn = (item: Item) => Number(doc.items[item.slot] === item.id);
		return m.items
			.filter(
				(item) =>
					item.id !== m.rig.baseItem &&
					item.status === 'accepted' &&
					!outfitOnlyItem(item) &&
					!thumbCells(m, item).next().done
			)
			.sort((a, b) => worn(b) - worn(a));
	});
	/** As shown in the Wardrobe, chosen colors included. A held item can use a larger frame than the new one: its empty
	 *  edges go, so its pixels keep their size where they fit. */
	async function pick(item: Item) {
		menu?.hidePopover();
		const project = view.recolored;
		const frame = project && itemReferenceFrame(project, item);
		if (!frame) return;
		const art = frame.w > max.width || frame.h > max.height ? crop(frame) : frame;
		try {
			onfiles([await referenceFile(art ?? frame, item.name)]);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		}
	}
</script>

{#if items.length}
	<button
		type="button"
		class="bu-action btn plain own-items"
		data-variant="quiet"
		popovertarget={disabled ? undefined : menuId}
		aria-disabled={disabled}
		aria-haspopup="menu"
		data-trail="reference.yourItems"
		>{t('referenceField.yourItems')}<ChevronDown size={14} aria-hidden="true" /></button
	>
	<div
		id={menuId}
		class="menu own-items-menu bu-popover-anchor"
		data-placement="bottom-end"
		popover
		role="menu"
		aria-label={t('referenceField.matchItem')}
		tabindex={-1}
		bind:this={menu}
		ontoggle={(event) => {
			expanded = event.newState === 'open';
			popoverFocus(event);
		}}
		onkeydown={(event) => {
			if (event.key === 'Tab')
				requestAnimationFrame(() => {
					if (menu?.matches(':popover-open')) menu.hidePopover();
				});
			navigateMenu(event.currentTarget, event);
		}}
	>
		<PopoverArrow />
		<div class="menu-surface bu-popover-surface bu-floating">
			<div class="menu-sec" aria-hidden="true">{t('referenceField.matchItem')}</div>
			{#each items as item (item.id)}
				<button
					type="button"
					class="row own-item bu-action"
					data-variant="quiet"
					role="menuitem"
					tabindex={-1}
					data-trail="reference.pickItem"
					onclick={() => void pick(item)}
				>
					<span class="own-art" aria-hidden="true"
						>{#if expanded && view.recolored}<Thumb
								project={view.recolored}
								{item}
								box={32}
							/>{/if}</span
					>
					<span class="own-name">{item.name}</span>
					<small class="faint">{displayMessage(slotLabelMessage(m, item.slot))}</small>
				</button>
			{/each}
		</div>
	</div>
{/if}

<style>
	.own-items-menu .own-item {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 44px;
		padding: 4px 10px;
		font-size: inherit;
		text-align: start;
	}
	.own-art {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
	}
	.own-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.own-item small {
		flex: none;
	}
</style>
