<script lang="ts">
	// One seamless strip for every facing. Editing actions are attached to the exact thumbnail, and
	// a missing image still opens the original viewer for the same facing. With `editLabel`, the strip has no viewer:
	// every facing opens the image editor itself, which `onopen` launches.
	import { t } from 'svelte-whisper/svelte';
	import type { Img } from '../lib/image/png.ts';
	import type { RigDirection } from '../lib/store/manifest.ts';
	import { displayDirection } from './displayDirection.ts';
	import { Brush, Ellipsis, ImageOff, Maximize } from './icons.ts';
	import Sprite from './Sprite.svelte';
	import PreviewActions from './PreviewActions.svelte';
	import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';

	let {
		label,
		directions,
		image,
		drawn,
		name,
		artLabel,
		tile,
		k,
		empty,
		onopen,
		edit,
		editLabel,
		flag,
		pause
	}: {
		/** The strip's accessible name. */
		label: string;
		directions: readonly RigDirection[];
		/** The facing's art at the shown frame, when it has any. */
		image: (direction: RigDirection) => Img | null | undefined;
		drawn: (direction: RigDirection) => boolean;
		/** What is shown, for each facing's accessible name. */
		name: string;
		/** A facing's art name in place of "{name} facing {id}". */
		artLabel?: (direction: RigDirection['id']) => string;
		tile: number;
		k: number;
		/** Said in place of the strip when there are no facings to show. */
		empty: string;
		onopen: (direction: RigDirection['id']) => () => void;
		edit?: (direction: RigDirection['id']) => UnifiedEditorIntent | undefined;
		/** Each facing's accessible name when `onopen` opens the image editor rather than a viewer. */
		editLabel?: (direction: RigDirection['id']) => string;
		/** A short warning under a facing's name, such as a check that flagged it. */
		flag?: (direction: RigDirection['id']) => string | undefined;
		pause?: () => () => void;
	} = $props();
	let actions: PreviewActions;
	const entries = $derived(
		directions.map((direction) => {
			const has = drawn(direction);
			const art = image(direction);
			return {
				direction,
				has,
				art,
				intent: has && art ? edit?.(direction.id) : undefined,
				warning: flag?.(direction.id)
			};
		})
	);
</script>

<section class="facing-strip" aria-label={label}>
	<div
		class="window-views"
		style:--cols={Math.min(4, directions.length || 1)}
		style:--tile="{tile}px"
	>
		{#each entries as { direction, has, art, intent, warning } (direction.id)}
			{@const title =
				artLabel?.(direction.id) ??
				t('itemPane.labelNameFacingId', { name, id: displayDirection(direction.id) })}
			{@const more = t('wardrobe.moreOptionsForName', { name: title })}
			<button
				class="window-view bu-action"
				data-variant="quiet"
				data-missing={!has || undefined}
				data-edit={editLabel ? '' : undefined}
				aria-haspopup={intent ? 'menu' : 'dialog'}
				aria-label={editLabel
					? editLabel(direction.id)
					: has
						? intent
							? more
							: t('itemPane.openSprite', { title })
						: t('itemPane.openMissingView', { direction: displayDirection(direction.id) })}
				title={editLabel ? t('imageEditor.unified.open') : undefined}
				onclick={(event) =>
					actions.show(event.currentTarget, {
						label: more,
						enlarge: onopen(direction.id),
						intent,
						facing: direction.id,
						pause
					})}
			>
				<span class="view-art" aria-hidden="true">
					{#if has && art}<Sprite img={art} {k} limit={tile} label={title} />{:else}<span
							class="view-missing"
							title={t('itemPane.missingView')}><ImageOff size={24} strokeWidth={1.5} /></span
						>{/if}
				</span>
				<span class="view-caption">{displayDirection(direction.id)}</span>
				{#if warning}<span class="view-flag">{warning}</span>{/if}
			</button>
		{/each}
		{#if directions.length}<span class="view-enlarge" aria-hidden="true"
				>{#if editLabel}<Brush size={14} />{:else if entries.some(({ intent }) => intent)}<Ellipsis
						size={14}
					/>{:else}<Maximize size={14} />{/if}</span
			>{:else}<p class="muted small preview-empty">{empty}</p>{/if}
	</div>
</section>
<PreviewActions bind:this={actions} />

<style>
	.facing-strip {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 6px;
	}
	/* The facings touch: one seamless strip where every point opens a view, so no gap can swallow a tap. Its corners clip
	   the hover of the corner tiles. */
	.window-views {
		position: relative;
		display: grid;
		grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
		background: var(--stage);
		border-radius: var(--r-card);
		overflow: hidden;
	}
	.window-view {
		display: grid;
		grid-template-rows: var(--tile, 64px) auto;
		justify-items: center;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding: 12px 4px 8px;
		border-radius: 0;
		font-size: var(--fs-sm);
		color: var(--text-2);
		cursor: zoom-in;
	}
	.window-view:is([aria-haspopup='menu'], [data-edit]) {
		cursor: pointer;
	}
	/* Inside the strip, so its clipped corners keep the whole ring. */
	.window-view:focus-visible {
		outline-offset: -2px;
	}
	/* Pressing sinks the art a little: the theme's hover shows the target, this shows the press. */
	.window-view:active .view-art {
		transform: scale(0.94);
	}
	.view-art {
		display: grid;
		place-items: center;
		width: 100%;
		height: var(--tile, 64px);
		transition: transform var(--dur);
	}
	/* A decorative affordance for the strip. Each facing has its own button. */
	.view-enlarge {
		position: absolute;
		inset-block-start: 8px;
		inset-inline-end: 8px;
		display: grid;
		color: var(--text-3);
		pointer-events: none;
		transition: color var(--dur);
	}
	.window-views:has(.window-view:is(:hover, :focus-visible)) .view-enlarge {
		color: var(--text);
	}
	/* A facing with no frames: just a missing-image icon where its art would be, so the strip keeps one rhythm. */
	.view-missing {
		display: grid;
		place-items: center;
		color: var(--text-3);
	}
	.window-view[data-missing] .view-caption {
		color: var(--warn);
	}
	.view-flag {
		max-width: 100%;
		color: var(--warn);
		overflow-wrap: anywhere;
		text-align: center;
	}
	.view-caption {
		max-width: 100%;
		overflow-wrap: anywhere;
		text-align: center;
	}
	.preview-empty {
		grid-column: 1 / -1;
		margin: 0;
		padding: 16px 8px;
		text-align: center;
	}
</style>
