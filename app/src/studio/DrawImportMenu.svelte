<script lang="ts">
	// Your own art instead of a generation: bring it in from a file (the usual way), from PixelLab where offered, or draw
	// it on the drawing surface (drawing.svelte.ts).
	import { t } from 'whisper-i18n/svelte';
	import { Brush, FileArchive, Grid2x2, Scissors } from './icons.ts';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { popoverFocus } from './experience/focus.ts';
	let {
		id,
		label,
		ondraw,
		onextract,
		onimport,
		onpixellab
	}: {
		id: string;
		label: string;
		ondraw?: () => void;
		onextract?: (files: readonly File[]) => void;
		onimport: () => void;
		/** Read existing PixelLab artwork for this creation flow. */
		onpixellab?: () => void;
	} = $props();
	let menu: HTMLElement;
	let extractionInput = $state<HTMLInputElement>();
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
		{#if onextract}
			<button
				type="button"
				class="row bu-action"
				data-variant="quiet"
				role="menuitem"
				data-trail="drawing.extract"
				onclick={() => choose(() => extractionInput?.click())}
				><Scissors size={18} aria-hidden="true" /><span class="row-name"
					>{openerLabel(t('drawing.extractFromImage'))}</span
				><SurfaceChevron /></button
			>
		{/if}
	</div>
</div>
{#if onextract}
	<input
		bind:this={extractionInput}
		type="file"
		accept="image/png"
		multiple
		hidden
		onchange={(event) => {
			const input = event.currentTarget;
			const files = Array.from(input.files ?? []);
			input.value = '';
			if (files.length) onextract?.(files);
		}}
	/>
{/if}

<style>
	.row > :global(svg:first-child) {
		flex: none;
	}
</style>
