<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { ChevronLeft, ChevronRight } from '../icons.ts';
	let {
		id,
		label,
		selected,
		count,
		frames = false,
		children
	}: {
		id: string;
		label: string;
		selected: string | number;
		count: number;
		frames?: boolean;
		children: Snippet;
	} = $props();
	let strip = $state<HTMLDivElement>();
	let width = $state(0);
	// Reserve both arrows together. Deciding from the outer width avoids a loop when they appear.
	const minimum = $derived(frames ? 56 : 80);
	const paged = $derived(width > 0 && count * minimum > width);
	const arrow = 44;
	const columns = $derived(Math.max(1, Math.floor((width - (paged ? 2 * arrow : 0)) / minimum)));
	let before = $state(false),
		after = $state(false);
	function measure() {
		if (!strip) return;
		before = strip.scrollLeft > 1;
		after = strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1;
	}
	// Only move this row. Restoring a draft must not scroll the whole sidebar.
	function reveal() {
		const tile = strip?.querySelector('[aria-checked=true]');
		if (!strip) return;
		if (!tile) return measure();
		const box = strip.getBoundingClientRect(),
			checked = tile.getBoundingClientRect();
		const delta =
			checked.left < box.left ? checked.left - box.left : Math.max(0, checked.right - box.right);
		if (delta) strip.scrollBy({ left: delta, behavior: 'instant' });
		measure();
	}
	$effect(() => {
		void selected;
		void count;
		if (!strip) return;
		const observer = new ResizeObserver(reveal);
		observer.observe(strip);
		for (const child of strip.children) observer.observe(child);
		reveal();
		return () => observer.disconnect();
	});
	function page(sign: number) {
		if (!strip) return;
		const step = (strip.firstElementChild?.getBoundingClientRect().width ?? 0) + 8;
		strip.scrollBy({ left: sign * step * columns });
	}
</script>

<div
	class="choice-row"
	class:frames
	bind:clientWidth={width}
	style:--columns={columns}
	style:--arrow-width="{arrow}px"
>
	{#if paged}
		<button
			type="button"
			class="bu-action"
			data-variant="quiet"
			data-trail="creation.previous"
			aria-label={t('import.previousPage')}
			aria-controls={id}
			aria-disabled={!before}
			onclick={() => page(-1)}><ChevronLeft size={18} /></button
		>
	{/if}
	<div
		class="choices"
		class:bu-frame-strip={frames}
		{id}
		role="radiogroup"
		aria-label={label}
		bind:this={strip}
		onscroll={measure}
	>
		{@render children()}
	</div>
	{#if paged}
		<button
			type="button"
			class="bu-action"
			data-variant="quiet"
			data-trail="creation.next"
			aria-label={t('import.nextPage')}
			aria-controls={id}
			aria-disabled={!after}
			onclick={() => page(1)}><ChevronRight size={18} /></button
		>
	{/if}
</div>

<style>
	.frames {
		justify-content: space-between;
	}
	.frames .choices {
		max-width: calc(var(--columns) * 56px);
	}
	.frames .choices :global(.bu-frame) {
		width: 48px;
		height: 48px;
		flex: none;
		scroll-snap-align: start;
	}

	.choice-row {
		display: flex;
		align-items: stretch;
		min-width: 0;
		margin-inline: -4px;
	}
	.choice-row > button {
		flex: 0 0 var(--arrow-width);
		padding: 0;
	}
	.choices {
		flex: 1;
		display: flex;
		align-items: stretch;
		gap: 8px;
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
		overscroll-behavior-inline: contain;
		padding: 4px;
		scroll-snap-type: x proximity;
		scroll-padding: 4px;
	}
	.choices:not(.bu-frame-strip) > :global(*) {
		flex: 1 0 calc((100% + 8px) / var(--columns) - 8px);
		min-width: 0;
		max-width: 140px;
		scroll-snap-align: start;
	}
	.choices :global(.bu-tile-label) {
		white-space: normal;
		overflow-wrap: anywhere;
	}
</style>
