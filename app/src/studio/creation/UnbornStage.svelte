<script lang="ts">
	// New character's subject on Characters' stage, in place of the cast: an original silhouette at the
	// chosen body size (or the attached reference image) on Characters' feet line, as tall as Characters stands a finished
	// character, with its facings on the floor (filled drawn, hollow mirrored) and a display-only nameplate where Characters
	// shows the selected name. The measurement below the name returns to the direction choices.
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import type { Layout } from '../experience/geometry.ts';
	import type { UnbornSubject } from '../experience/state.svelte.ts';
	import { displayDirection } from '../displayDirection.ts';
	import { formatList } from '../displayDirectionProblem.ts';
	import { bodyScale, facingMark, paintedScale, unbornPlacement } from './unborn.ts';
	import { paintedPixels } from '../experience/bounds.ts';
	import { drawSizeGuide, guideFacing } from './sizeGuide.ts';
	import { ui } from '../state.svelte.ts';
	import { canvasLift } from '../../lib/rig/reframe.ts';
	import { FLOOR } from '../../lib/rig/normalize.ts';
	let {
		place,
		subject,
		hero,
		oninspect
	}: { oninspect?: () => void; place: Layout; subject: UnbornSubject; hero: number } = $props();
	// The made character's standing frame, cropped to its painted pixels so its feet stand on the line.
	const made = $derived.by(() => {
		const image = subject.made,
			bounds = image && paintedPixels(image);
		if (!image || !bounds) return;
		const width = bounds.right - bounds.left,
			height = bounds.bottom - bounds.top;
		const data = new ImageData(width, height);
		for (let row = 0; row < height; row++)
			data.data.set(
				image.data.subarray(
					((bounds.top + row) * image.w + bounds.left) * 4,
					((bounds.top + row) * image.w + bounds.right) * 4
				),
				row * width * 4
			);
		return data;
	});
	const fit = $derived(
		made
			? unbornPlacement(place, paintedScale(hero, made.height), made)
			: unbornPlacement(
					place,
					bodyScale(hero, subject.body),
					subject.reference ?? { width: subject.body, height: subject.body }
				)
	);
	let madeCanvas = $state<HTMLCanvasElement>();
	$effect(() => {
		if (!madeCanvas || !made) return;
		madeCanvas.width = made.width;
		madeCanvas.height = made.height;
		madeCanvas.getContext('2d')!.putImageData(made, 0, 0);
	});
	const direction = $derived(subject.side?.direction ?? guideFacing(subject.facings));
	let guide = $state<HTMLCanvasElement>();
	$effect(() => {
		void ui.theme;
		if (guide)
			drawSizeGuide(
				guide,
				subject.body,
				direction,
				subject.side?.angle ?? 0,
				getComputedStyle(guide).color
			);
	});
	const label = $derived(
		made
			? subject.name || t('creationSettings.character')
			: formatList(
					[
						t('sizePreview.label', {
							body: formatNumber(subject.body),
							frame: formatNumber(subject.frame)
						}),
						!subject.reference && displayDirection(direction),
						subject.side?.label
					].filter((part): part is string => !!part)
				)
	);
	const ringWidth = $derived(2 * (fit.rx + 12)),
		ringHeight = $derived(2 * (fit.ry + 12));
	const frameBox = $derived.by(() => {
		if (!subject.frameGuide || subject.frame < subject.body || made || subject.reference) return;
		const size = subject.frame * fit.scale;
		const left = (fit.width - size) / 2;
		const below =
			Math.min(FLOOR, subject.frame - subject.body) + canvasLift(subject.body, subject.frame);
		const top = fit.height + below * fit.scale - size;
		if (
			fit.top + top < place.headerBottom + 8 ||
			fit.top + top + size > place.stage.b ||
			fit.left + left < place.stage.l + place.edge ||
			fit.left + left + size > place.stage.r - place.edge
		)
			return;
		return { left, top, size };
	});
	// The nameplate stands where Characters shows the selected name, under the ring; sheets have none (the Name field and
	// the receipt carry it there).
	const plate = $derived(!place.sheet && !place.panelOnly);
</script>

<div
	class="unborn"
	role="img"
	aria-label={label}
	style:left="{fit.left}px"
	style:top="{fit.top}px"
	style:width="{fit.width}px"
	style:height="{fit.height}px"
>
	{#if frameBox}
		<svg
			class="unborn-frame"
			aria-hidden="true"
			width={frameBox.size}
			height={frameBox.size}
			viewBox="0 0 {subject.frame} {subject.frame}"
			style:left="{frameBox.left}px"
			style:top="{frameBox.top}px"
		>
			<rect width={subject.frame} height={subject.frame} vector-effect="non-scaling-stroke" />
			{#each { length: Math.floor((subject.frame - 1) / 8) }, index (index)}
				{@const step = (index + 1) * 8}
				<path d="M{step} 0 v2 M0 {step} h2" vector-effect="non-scaling-stroke" />
			{/each}
		</svg>
	{/if}
	<svg
		class="unborn-ring"
		aria-hidden="true"
		width={ringWidth}
		height={ringHeight}
		viewBox="{-ringWidth / 2} {-ringHeight / 2} {ringWidth} {ringHeight}"
		style:left="{fit.width / 2 - ringWidth / 2}px"
		style:top="{fit.height - ringHeight / 2}px"
	>
		<ellipse cx="0" cy="0" rx={fit.rx} ry={fit.ry} />
		{#each subject.facings as facing (facing.id)}
			{@const mark = facingMark(facing.id, fit.rx, fit.ry)}
			<path
				class={facing.mirrored ? 'mirrored' : 'drawn'}
				d="M7 0 L-5 -5.5 L-5 5.5 Z"
				transform="translate({mark.x} {mark.y}) rotate({mark.rotate})"
			/>
		{/each}
	</svg>
	{#if made}
		<canvas class="unborn-art made" bind:this={madeCanvas}></canvas>
	{:else if subject.reference}
		<img class="unborn-art" src={subject.reference.url} alt="" />
	{:else}
		{#if fit.top + (frameBox?.top ?? 0) >= place.headerBottom + 36}
			<span class="guide-label label" style:bottom="calc(100% + {12 - (frameBox?.top ?? 0)}px)"
				>{t('creation.sizeGuide')} · {displayDirection(direction)}</span
			>
		{/if}
		<canvas class="unborn-art guide" bind:this={guide}></canvas>
	{/if}
</div>
{#if plate}
	{#if subject.name || !oninspect || place.short}
		<p
			class="unborn-name selected-name-text"
			class:bu-muted={!subject.name}
			aria-hidden="true"
			style:top="{place.feet.y + fit.ry + 14}px"
		>
			{subject.name || t('create.sheet.title')}
		</p>
	{/if}
	{#if oninspect && !place.short}
		<div class="unborn-info" style:top="{place.feet.y + fit.ry + (subject.name ? 50 : 16)}px">
			<button
				class="bu-action"
				data-variant="value"
				type="button"
				data-trail="creation.inspect"
				onclick={oninspect}
			>
				{t('export.count.directions', { count: subject.facings.length })} · {t(
					'sizePreview.bodyMeasure',
					{ size: formatNumber(subject.body) }
				)}
			</button>
		</div>
	{/if}
{/if}

<style>
	.unborn-info {
		position: absolute;
		left: var(--stage-left);
		right: var(--stage-right);
		z-index: 2;
		display: flex;
		justify-content: center;
	}
	.unborn-info button {
		min-height: 40px;
	}

	.unborn {
		position: absolute;
		z-index: 1;
		pointer-events: none;
	}
	.unborn-art {
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
		image-rendering: pixelated;
		object-fit: contain;
		object-position: bottom;
	}
	.guide {
		color: var(--bu-text);
		opacity: 0.68;
		image-rendering: pixelated;
	}
	.guide-label {
		position: absolute;
		left: 50%;
		transform: translateX(-50%);
		white-space: nowrap;
	}
	.unborn-ring {
		position: absolute;
		overflow: visible;
	}
	.unborn-frame {
		position: absolute;
		overflow: visible;
		fill: none;
		stroke: var(--bu-muted);
		stroke-opacity: 0.65;
	}
	.unborn-ring ellipse {
		fill: none;
		stroke: var(--bu-muted);
		stroke-opacity: 0.45;
		stroke-width: 1.5;
	}
	.unborn-ring path {
		stroke: var(--bu-text);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}
	.unborn-ring .drawn {
		fill: var(--bu-text);
	}
	.unborn-ring .mirrored {
		fill: none;
	}
	.unborn-name {
		position: absolute;
		z-index: 2;
		left: var(--stage-left);
		right: var(--stage-right);
		margin: 0;
		padding-inline: var(--edge);
		text-align: center;
		pointer-events: none;
	}
</style>
