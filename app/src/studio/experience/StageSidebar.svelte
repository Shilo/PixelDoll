<script lang="ts">
	import type { Snippet } from 'svelte';

	// The same dock becomes a sheet in portrait. The middle child owns scrolling so lists
	// can keep their virtualized rows, sticky headings and scroll position while hidden.
	let {
		kind,
		label,
		element = $bindable(),
		hidden = false,
		inert = false,
		header,
		children,
		footer
	}: {
		kind: 'characters' | 'studio' | 'creation';
		label?: string;
		element?: HTMLElement;
		hidden?: boolean;
		inert?: boolean;
		header?: Snippet;
		children: Snippet;
		footer?: Snippet;
	} = $props();
</script>

<svelte:element
	this={kind === 'creation' ? 'section' : 'aside'}
	bind:this={element}
	id={kind === 'studio' ? 'customization-rail' : undefined}
	class={[
		'stage-sidebar',
		kind === 'characters' ? 'library' : 'equipment-rail',
		{ 'creation-rail': kind === 'creation' }
	]}
	aria-label={label}
	aria-labelledby={kind === 'creation' ? 'creation-title' : undefined}
	{hidden}
	{inert}
>
	{#snippet contents()}
		{@render header?.()}
		{@render children()}
		{@render footer?.()}
	{/snippet}
	{#if kind === 'characters'}
		<div class="cast-library">{@render contents()}</div>
	{:else}
		{@render contents()}
	{/if}
</svelte:element>
