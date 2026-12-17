<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { formatPercent, t } from 'whisper-i18n/svelte';

	let { name, pct, status }: { name: string; pct: number; status: string } = $props();
	const percent = $derived(formatPercent(pct / 100));
</script>

<span class="tile-progress" aria-hidden="true">
	<Ring size={24} value={pct} class="generation-ring" />
	<span class="generation-percent bu-muted small num">{percent}</span>
</span>
<span
	class="sr"
	role="progressbar"
	aria-label={t('wardrobe.nameProgress', { name })}
	aria-valuenow={pct}
	aria-valuemin={0}
	aria-valuemax={100}
	aria-valuetext={t('wardrobe.generationProgress', { percent, status })}
></span>

<style>
	.tile-progress {
		--ring-size: clamp(16px, calc(var(--wardrobe-art-size) - 28px), 24px);
		--percent-size: clamp(10px, calc(var(--wardrobe-art-size) - 40px), var(--fs-sm));
		position: absolute;
		inset-inline: 0;
		inset-block-start: 0;
		/* Center the ring on the tile artwork, including its border and padding. */
		height: calc(var(--wardrobe-art-size) + 10px);
		pointer-events: none;
		text-align: center;
	}
	.tile-progress > :global(.generation-ring) {
		inset: max(calc(7px + 1.2 * var(--percent-size)), calc(50% - var(--ring-size) / 2)) 0 auto;
		width: var(--ring-size);
		height: var(--ring-size);
		margin: 0 auto;
	}
	.tile-progress > .generation-percent {
		font-size: var(--percent-size);
	}
</style>
