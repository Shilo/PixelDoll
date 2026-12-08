<script lang="ts">
	import { ui } from '../state.svelte.ts';
	import { castStill } from './castMount.ts';
	import { thumbScale } from './thumbnails.svelte.ts';
	import { REFLECTION, drawReflection, reflectionCanvas, reflectionStyle } from './reflection.ts';
	let {
		id,
		size,
		floorY,
		horizon,
		focal
	}: {
		id: string;
		size: number;
		floorY: number;
		horizon: number;
		focal: number;
	} = $props();
	const still = $derived(castStill(id));
	const scale = $derived(thumbScale(size, still, ui.dpr));
	const groundRow = $derived(still ? still.frame.y + still.body.h - still.body.y : 0);
	const floor = $derived((groundRow - (still?.image?.h ?? 0)) * scale);
	const style = $derived(reflectionStyle(floorY, horizon, focal));
	const source = $derived(
		still?.image ? reflectionCanvas(still.image, groundRow, still.body.h) : null
	);
	const width = $derived((still?.image?.w ?? 0) * scale);
	const height = $derived(Math.max(0, groundRow * scale * style.compression));
	const backingWidth = $derived(Math.ceil(width * ui.dpr)),
		backingHeight = $derived(Math.ceil(height * ui.dpr));
	let canvas: HTMLCanvasElement;
	$effect(() => {
		// Size and draw together: a resize clears the canvas, and a still published by another effect in the same flush
		// would otherwise be drawn before a template attribute resize that wipes it.
		canvas.width = backingWidth;
		canvas.height = backingHeight;
		const context = canvas.getContext('2d')!;
		if (!REFLECTION.enabled || !REFLECTION.selection || !source) return;
		context.setTransform(ui.dpr, 0, 0, ui.dpr, 0, 0);
		drawReflection(context, source, { x: 0, y: -groundRow * scale, scale, groundRow }, style);
	});
</script>

<canvas
	bind:this={canvas}
	class="cast-reflection"
	aria-hidden="true"
	style:width="{backingWidth / ui.dpr}px"
	style:height="{backingHeight / ui.dpr}px"
	style:left="{(size - width) / 2}px"
	style:top="{floor}px"
></canvas>

<style>
	.cast-reflection {
		position: absolute;
		pointer-events: none;
		image-rendering: pixelated;
	}
</style>
