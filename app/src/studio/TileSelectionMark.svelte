<script lang="ts">
	import Square from '@lucide/svelte/icons/square';
	import Check from '@lucide/svelte/icons/check';

	let { checked }: { checked: boolean } = $props();
</script>

<span class="selection-mark" data-checked={checked || undefined} aria-hidden="true">
	{#if checked}<Check size={18} strokeWidth={3} />{:else}<Square size={19} />{/if}
</span>

<style>
	.selection-mark {
		position: absolute;
		inset-block-start: 5px;
		inset-inline-end: 5px;
		pointer-events: none;
		line-height: 0;
	}
	.selection-mark[data-checked] {
		background: var(--bu-accent);
		color: var(--bu-on-accent);
		border-radius: calc(var(--bu-radius-control) / 2);
	}
	.selection-mark :global(svg) {
		inline-size: 18px;
		block-size: 18px;
	}
</style>
