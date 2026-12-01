<script module lang="ts">
	export function openTileMenu(more: HTMLButtonElement | null | undefined) {
		if (!more || more.getAttribute('aria-expanded') === 'true') return;
		more.focus({ preventScroll: true });
		more.click();
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { contextMenu } from '../lib/input/contextMenu.ts';

	let {
		id,
		tile,
		onmenu,
		children
	}: {
		id?: string;
		tile?: string;
		onmenu?: (node: HTMLElement) => void;
		children: Snippet;
	} = $props();

	function open(node: HTMLElement) {
		if (onmenu) onmenu(node);
		else openTileMenu(node.querySelector<HTMLButtonElement>(':scope > .tile-more'));
	}
</script>

<div {id} data-tile={tile} class="tile-wrap hover-actions" {@attach contextMenu(open)}>
	{@render children()}
</div>

<style>
	.tile-wrap {
		user-select: none;
		-webkit-touch-callout: none;
	}
</style>
