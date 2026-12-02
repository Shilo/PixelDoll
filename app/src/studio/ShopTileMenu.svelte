<script lang="ts">
	import { t } from 'svelte-whisper';
	import { popoverFocus } from './experience/focus.ts';
	import { Pencil, Plus, Trash2 } from './icons.ts';
	import ItemTileMore from './ItemTileMore.svelte';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import TileMarks, { type Mark } from './TileMarks.svelte';
	import { swallowTilePress } from './tilePress.ts';

	let {
		id,
		name,
		add,
		marks = [],
		onedit,
		ontrash
	}: {
		id?: string;
		name: string;
		add?: { label: string; run: () => void };
		marks?: Mark[];
		ontrash: () => void;
		onedit?: () => void;
	} = $props();
	const menuId = $props.id();
	let expanded = $state(false);
	let menu: HTMLElement;
	$effect(() => {
		if (expanded) return swallowTilePress(() => menu);
	});
</script>

<ItemTileMore {id} {name} aria-expanded={expanded} popovertarget={menuId} />
<div
	id={menuId}
	bind:this={menu}
	popover
	class="menu item-menu bu-popover-anchor"
	data-placement="bottom-end"
	ontoggle={(event) => {
		expanded = event.newState === 'open';
		popoverFocus(event);
	}}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		<TileMarks {marks} list />
		<div
			role="menu"
			tabindex="-1"
			aria-label={t('wardrobe.moreOptionsForName', { name })}
			onkeydown={(event) => {
				if (event.key === 'Tab') menu.hidePopover();
			}}
		>
			{#if add}
				<button
					class="row bu-action"
					data-variant="quiet"
					type="button"
					role="menuitem"
					onclick={() => {
						menu.hidePopover();
						add?.run();
					}}><Plus size={16} aria-hidden="true" />{add.label}</button
				>
			{/if}
			{#if onedit}
				<button
					class="row bu-action"
					data-variant="quiet"
					type="button"
					role="menuitem"
					onclick={() => {
						menu.hidePopover();
						onedit?.();
					}}><Pencil size={16} aria-hidden="true" />{t('bulkEdit.edit')}</button
				>
			{/if}
			<button
				class="row bu-action"
				data-variant="quiet"
				type="button"
				role="menuitem"
				onclick={() => {
					menu.hidePopover();
					ontrash();
				}}><Trash2 size={16} aria-hidden="true" />{openerLabel(t('common.moveToTrash'))}</button
			>
		</div>
	</div>
</div>
