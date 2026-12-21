<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import DeleteRow from './DeleteRow.svelte';
	import { openingTrigger, outsideClosedMenus, popoverFocus } from './experience/focus.ts';
	import { ListChecks, Pencil, Plus } from './icons.ts';
	import ItemTileMore from './ItemTileMore.svelte';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import TileMarks, { type Mark } from './TileMarks.svelte';
	import { swallowTilePress } from './tilePress.ts';

	let {
		id,
		name,
		add,
		onextract,
		keepAll,
		marks = [],
		onedit,
		ontrash
	}: {
		id?: string;
		name: string;
		add?: { label: string; run: () => void };
		onextract?: (opener: HTMLElement | null) => void;
		keepAll?: { label: string; disabled: boolean; run: () => void };
		marks?: Mark[];
		ontrash: () => void;
		onedit?: (opener: HTMLElement | null) => void;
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
			{#if onextract}
				<button
					class="row bu-action"
					data-variant="quiet"
					role="menuitem"
					type="button"
					onclick={(event) => {
						const target = event.currentTarget;
						menu.hidePopover();
						onextract?.(outsideClosedMenus(target));
					}}><Pencil size={16} aria-hidden="true" />{openerLabel(t('drawing.extractLook'))}</button
				>
			{/if}
			{#if keepAll}
				<button
					class="row bu-action"
					data-variant="quiet"
					type="button"
					role="menuitem"
					aria-disabled={keepAll.disabled || undefined}
					onclick={() => {
						if (!keepAll || keepAll.disabled) return;
						menu.hidePopover();
						keepAll.run();
					}}><Plus size={16} aria-hidden="true" />{keepAll.label}</button
				>
			{/if}
			{#if onedit}
				<button
					class="row bu-action"
					data-variant="quiet"
					type="button"
					role="menuitem"
					onclick={() => {
						const opener = openingTrigger();
						menu.hidePopover();
						onedit?.(opener);
					}}><ListChecks size={16} aria-hidden="true" />{t('bulkEdit.select')}</button
				>
			{/if}
			{#if add || onextract || keepAll || onedit}
				<hr class="bu-separator" />
			{/if}
			<DeleteRow
				opens
				class="bu-action"
				label={t('itemMenu.labelDeleteItem')}
				onclick={() => {
					menu.hidePopover();
					ontrash();
				}}
			/>
		</div>
	</div>
</div>
