<script lang="ts">
	// A creation screen's frozen source: one radio tile per move or state the frame comes from, then a strip of that
	// source's frames (New state's Pose, New move's Start from). The flow keeps the choice in the presentation override,
	// which the source bar under the stage steps too, so both stay in step.
	import { t } from 'whisper-i18n/svelte';
	import type { Img } from '../../lib/image/png.ts';
	import Sprite from '../Sprite.svelte';
	import { croppedThumbnail } from '../experience/thumbnails.svelte.ts';
	let {
		id,
		label,
		tiles,
		selected,
		frames,
		frame,
		frameImage,
		disabled = false,
		onsource,
		onframe
	}: {
		/** Prefix of the groups' ids (`<id>-sources`, `<id>-frames`), which the flow's blockers and recap focus. */
		id: string;
		label: string;
		tiles: readonly { key: string; label: string; art: Img | null }[];
		/** The checked tile, or '' when none is (a redraw's own original starting frame). */
		selected: string;
		/** How many frames the strip shows; one or none shows no strip. */
		frames: number;
		frame: number;
		frameImage: (index: number) => Img | null;
		disabled?: boolean;
		onsource: (key: string) => void;
		onframe: (index: number) => void;
	} = $props();
</script>

<div class="field">
	<span class="label" id="{id}-source-label">{label}</span>
	<div id="{id}-sources" class="source-tiles" role="radiogroup" aria-labelledby="{id}-source-label">
		{#each tiles as tile, index (tile.key)}
			{@const checked = tile.key === selected}
			<button
				class="bu-tile source-tile"
				type="button"
				role="radio"
				aria-checked={checked}
				tabindex={checked || (!selected && !index) ? 0 : -1}
				aria-disabled={disabled}
				data-trail="creation.source"
				onclick={() => {
					if (!disabled) onsource(tile.key);
				}}
				><span class="bu-tile-art"
					>{#if tile.art}{@const cropped = croppedThumbnail(tile.art)}{#if cropped}<Sprite
								img={cropped}
								k={1}
								fitToBox
								label=""
							/>{/if}{/if}</span
				><span class="bu-tile-label">{tile.label}</span></button
			>
		{/each}
	</div>
</div>
{#if frames > 1}
	<div class="field">
		<span class="label" id="{id}-frame-label">{t('creation.frame')}</span>
		<div
			id="{id}-frames"
			class="bu-frame-strip frame-strip"
			role="radiogroup"
			aria-labelledby="{id}-frame-label"
		>
			{#each { length: frames }, index (index)}
				{@const checked = index === frame}
				{@const image = frameImage(index)}
				<button
					class="bu-frame"
					type="button"
					role="radio"
					aria-checked={checked}
					tabindex={checked ? 0 : -1}
					aria-disabled={disabled}
					aria-label={t('stage.framePosition', { frame: index + 1, total: frames })}
					data-trail="creation.frame"
					onclick={() => {
						if (!disabled) onframe(index);
					}}
					>{#if image}{@const cropped = croppedThumbnail(image)}{#if cropped}<Sprite
								img={cropped}
								k={1}
								fitToBox
								label=""
							/>{/if}{/if}</button
				>
			{/each}
		</div>
	</div>
{/if}

<style>
	/* Tiles at least 80 px wide, as many as fit. */
	.source-tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 8px;
		padding: 4px;
		margin: -4px;
	}
	.source-tile {
		height: 96px;
	}
	.frame-strip {
		margin-inline: -5px;
	}
	.frame-strip > :global(.bu-frame) {
		width: 48px;
		height: 48px;
	}
</style>
