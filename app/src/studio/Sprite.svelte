<script lang="ts">
	// Crisp pixel sprite: the backing store is k DEVICE px per sprite px (integer), CSS size = cell * k / devicePixelRatio,
	// so pixels stay even at DPR 1.25 / 1.5 too (D1 §3.6). The checker squares are 8 sprite px.
	import type { Img } from '../lib/image/png.ts';
	import { spriteScale } from './spriteScale.ts';
	import { ui } from './state.svelte.ts';
	let {
		img,
		k,
		w,
		h,
		limit,
		checker = false,
		checkerSize,
		fitToBox = false,
		label
	}: {
		img: Img | null;
		k: number;
		w?: number;
		h?: number;
		limit?: number;
		checker?: boolean;
		checkerSize?: number;
		fitToBox?: boolean;
		label: string;
	} = $props();
	const width = $derived(w ?? img?.w ?? 64),
		height = $derived(h ?? img?.h ?? 64);
	let canvas: HTMLCanvasElement;
	const src = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : null;
	$effect(() => {
		const g = canvas.getContext('2d')!;
		g.imageSmoothingEnabled = false;
		g.clearRect(0, 0, canvas.width, canvas.height);
		if (!img || !src) return;
		if (src.width !== img.w || src.height !== img.h) {
			src.width = img.w;
			src.height = img.h;
		}
		src
			.getContext('2d')!
			.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
		g.drawImage(src, 0, 0, img.w * k, img.h * k);
	});
	const px = $derived(k / ui.dpr);
	// Small UI thumbnails may shrink for display; their backing pixels and the stored/exported artwork stay intact.
	const shown = $derived(spriteScale(k, width, height, ui.dpr, limit));
</script>

<!-- An empty label marks a picture that only repeats the text beside it: screen readers skip it. -->
<span
	class="sprite-box"
	class:fit-box={fitToBox}
	role={label ? 'img' : undefined}
	aria-label={label || undefined}
	aria-hidden={label ? undefined : 'true'}
	><canvas
		bind:this={canvas}
		class="sprite"
		class:checker
		width={width * k}
		height={height * k}
		style:width={fitToBox ? '100%' : `${width * shown}px`}
		style:height={fitToBox ? '100%' : `${height * shown}px`}
		style:--chk="{checkerSize ?? 16 * px}px"
	></canvas></span
>

<style>
	/* Static thumbnails fill their art box with nearest-neighbor CSS scaling; stage sprites keep even device pixels. */
	.fit-box {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		min-width: 0;
		min-height: 0;
	}
	.fit-box > canvas {
		min-width: 0;
		min-height: 0;
		object-fit: contain;
	}
</style>
