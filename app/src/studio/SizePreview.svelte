<script lang="ts">
	import { ui } from './state.svelte.ts';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import RichMessage from './RichMessage.svelte';
	import { displayDirection } from './displayDirection.ts';
	let {
		body,
		frame,
		fourLegged = false,
		side
	}: {
		body: number;
		frame: number;
		fourLegged?: boolean;
		side?: { direction: 'east' | 'west'; angle: number; label: string };
	} = $props();
	const bodySize = $derived(body ? formatNumber(body) : '—');
	const frameSize = $derived(frame ? formatNumber(frame) : '—');
	let canvas: HTMLCanvasElement;
	$effect(() => {
		void ui.theme;
		const ctx = canvas.getContext('2d')!;
		const cell = Math.max(32, Math.min(256, frame || 80)),
			size = Math.max(1, Math.min(cell, body || 64));
		canvas.width = canvas.height = cell;
		ctx.clearRect(0, 0, cell, cell);
		ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--bu-muted').trim();
		const u = size / 16,
			x = Math.floor((cell - size) / 2),
			y = Math.max(0, cell - size - 4);
		const rect = (a: number, b: number, w: number, h: number) =>
			ctx.fillRect(
				x + Math.round(a * u),
				y + Math.round(b * u),
				Math.max(1, Math.round(w * u)),
				Math.max(1, Math.round(h * u))
			);
		if (fourLegged) {
			// Always in profile, where an animal reads at any size: turned west with the side facing, else east.
			ctx.save();
			if (side?.direction === 'west') {
				ctx.translate(cell, 0);
				ctx.scale(-1, 1);
			}
			rect(11, 1, 1, 3);
			rect(11, 3, 4, 4);
			rect(14, 5, 2, 2);
			rect(9, 5, 4, 5);
			rect(2, 7, 11, 4);
			rect(0, 6, 3, 2);
			for (const leg of [2, 4.5, 9, 11.5]) rect(leg, 10, 1.5, 6);
			ctx.restore();
			return;
		}
		if (side) {
			const angle = (side.angle * Math.PI) / 180,
				across = Math.sin(angle),
				forward = Math.cos(angle);
			ctx.save();
			if (side.direction === 'west') {
				ctx.translate(cell, 0);
				ctx.scale(-1, 1);
			}
			// Project the same body proportions around the same floor and center at each angle.
			const part = (width: number, depth: number, offset: number, y: number, height: number) => {
				const span = width * across + depth * forward;
				rect(8 + offset - span / 2, y, span, height);
			};
			part(2, 1.7, -4 * across - forward, 6, 6);
			part(2, 1.7, -2 * across - forward, 11, 5);
			part(6, 3.2, 0, 6, 5);
			part(2, 1.7, 2 * across + forward, 11, 5);
			part(2, 1.7, 4 * across + forward, 6, 6);
			part(4, 3.8, 0, 1, 4);
			// Keep a small nose in silhouette so the direction reads even at the smallest body size.
			part(1, 1, 2 * across + 1.9 * forward, 2.6, 1);
			ctx.restore();
			return;
		}
		rect(6, 1, 4, 4);
		rect(5, 6, 6, 5);
		rect(3, 6, 2, 6);
		rect(11, 6, 2, 6);
		rect(5, 11, 2, 5);
		rect(9, 11, 2, 5);
	});
</script>

<div
	class="size-guide"
	role="img"
	aria-label={[
		t('sizePreview.label', { body: bodySize, frame: frameSize }),
		side && displayDirection(side.direction),
		side?.label
	]
		.filter(Boolean)
		.join(' · ')}
>
	<div class="preview-box"><canvas bind:this={canvas}></canvas></div>
	<div class="sizes">
		{#snippet bodyMeasure()}<b>{t('sizePreview.bodyMeasure', { size: bodySize })}</b>{/snippet}
		{#snippet frameMeasure()}<b>{t('sizePreview.frameMeasure', { size: frameSize })}</b>{/snippet}
		<span><RichMessage key="sizePreview.body" slots={{ measure: bodyMeasure }} /></span>
		<span><RichMessage key="sizePreview.frame" slots={{ measure: frameMeasure }} /></span>
	</div>
</div>

<style>
	.size-guide {
		height: 130px;
		display: grid;
		grid-template-columns: minmax(0, 128px) 88px;
		align-items: start;
		gap: 12px;
		padding-top: 2px;
	}
	.preview-box {
		width: 100%;
		aspect-ratio: 1;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		background: repeating-conic-gradient(var(--bg-hover) 0% 25%, var(--bg-side) 0% 50%) 50% / 16px
			16px;
	}
	canvas {
		display: block;
		width: 100%;
		height: 100%;
		image-rendering: pixelated;
	}
	.sizes {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		color: var(--text-3);
		font-size: var(--fs-sm);
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
	}
	.sizes > span {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	b {
		color: var(--text-2);
		font-weight: 400;
		white-space: nowrap;
	}
</style>
