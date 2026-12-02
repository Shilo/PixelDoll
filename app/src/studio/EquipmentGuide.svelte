<script lang="ts">
	// How to get a paper doll's equipment out of PixelLab, as numbered steps around PixelLab's Export step and an example
	// of its menu. Each screen gives its own first and last steps, because the way to the character and the drop differ.
	import type { Snippet } from 'svelte';
	import { t } from 'svelte-whisper';
	import RichMessage from './RichMessage.svelte';
	import { assetUrl } from '../lib/assets.ts';

	let { first, last }: { first: Snippet; last: Snippet } = $props();
</script>

<details class="equipment-guide">
	<summary>{t('import.equipment.instructions')}</summary>
	<!-- PixelLab's own menu names stay in English like its website. -->
	{#snippet exportLabel()}<b>Export</b>{/snippet}
	{#snippet equipmentLabel()}<b>Equipment spritesheets (ZIP)</b>{/snippet}
	<ol class="small">
		<li>{@render first()}</li>
		<li>
			<RichMessage
				key="import.equipment.steps.export"
				slots={{ export: exportLabel, equipment: equipmentLabel }}
			/>
		</li>
		<li>{@render last()}</li>
	</ol>
	<figure>
		<figcaption class="faint small">{t('import.equipment.example')}</figcaption>
		<img
			src={assetUrl('guides/pixellab-equipment-export.png')}
			width="293"
			height="285"
			alt={t('import.equipment.menuImage')}
			loading="lazy"
		/>
	</figure>
</details>

<style>
	ol {
		display: grid;
		gap: 4px;
		margin: 8px 0;
		padding-inline-start: 20px;
		list-style: decimal;
	}
	/* A framed picture with a caption, so PixelLab's buttons in it don't read as controls here. */
	figure {
		display: grid;
		justify-items: center;
		gap: 8px;
		margin: 0;
		padding: 10px 12px 14px;
		border-radius: var(--r-ctl);
		background: var(--bg-hover);
	}
	figcaption {
		justify-self: start;
	}
	img {
		display: block;
		max-width: 100%;
		height: auto;
		pointer-events: none;
		user-select: none;
	}
</style>
