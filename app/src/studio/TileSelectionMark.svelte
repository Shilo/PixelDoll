<script lang="ts">
	import Square from '@lucide/svelte/icons/square';
	import SquareCheck from '@lucide/svelte/icons/square-check';

	let { checked }: { checked: boolean } = $props();
</script>

<span class={['selection-mark', checked ? 'bu-tile-check' : 'bu-muted']} aria-hidden="true">
	{#if checked}<SquareCheck size={19} />{:else}<Square size={19} />{/if}
</span>

<style>
	.selection-mark {
		position: absolute;
		inset-block-start: 5px;
		inset-inline-end: 5px;
		pointer-events: none;
		line-height: 0;
	}
	.selection-mark :global(svg) {
		inline-size: 18px;
		block-size: 18px;
	}
</style>
