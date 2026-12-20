<script lang="ts">
	// Your own art instead of a generation: bring it in from a file (the usual way), from PixelLab where offered, or draw
	// it on the drawing surface (drawing.svelte.ts).
	import { t } from 'whisper-i18n/svelte';
	import { Brush, FileArchive, Grid2x2 } from './icons.ts';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { popoverFocus } from './experience/focus.ts';
	let {
		id,
		label,
		ondraw,
		onimport,
		onpixellab
	}: {
		id: string;
		label: string;
		ondraw?: () => void;
		onimport: () => void;
		/** Read existing PixelLab artwork for this creation flow. */
		onpixellab?: () => void;
	} = $props();
	let menu: HTMLElement;
	function choose(action: () => void) {
		menu.hidePopover();
		action();
	}
</script>

<div
	{id}
	class="menu bu-popover-anchor"
	data-placement="bottom-start"
	popover
	bind:this={menu}
	role="menu"
	aria-label={label}
	ontoggle={popoverFocus}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		<button
			type="button"
			class="row bu-action"
			data-variant="quiet"
			role="menuitem"
			data-trail="drawing.fromFile"
			onclick={() => choose(onimport)}
			><FileArchive size={18} aria-hidden="true" /><span class="row-name"
				>{openerLabel(t('newCharacterButton.fromFile'))}</span
			><SurfaceChevron /></button
		>
		{#if onpixellab}
			<button
				type="button"
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="drawing.fromPixelLab"
				onclick={() => choose(() => onpixellab?.())}
				><Grid2x2 size={18} aria-hidden="true" /><span class="row-name"
					>{openerLabel(t('newCharacterButton.fromPixelLab'))}</span
				><SurfaceChevron /></button
			>
		{/if}
		{#if ondraw}
			<hr class="bu-separator" />
			<button
				type="button"
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="drawing.open"
				onclick={() => choose(() => ondraw?.())}
				><Brush size={18} aria-hidden="true" /><span class="row-name"
					>{openerLabel(t('drawing.drawNew'))}</span
				><SurfaceChevron /></button
			>
		{/if}
	</div>
</div>

<style>
	.row > :global(svg:first-child) {
		flex: none;
	}
</style>
