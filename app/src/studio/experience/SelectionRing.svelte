<script lang="ts">
	import { ui } from '../state.svelte.ts';
	import { castPose } from './carousel.ts';
	import { floorRing } from './floorRing.ts';
	import { castStill } from './castMount.ts';
	import { groundedThumb, thumbScale } from './thumbnails.svelte.ts';
	let {
		size,
		span = 1,
		width,
		zoom = 1,
		floorHorizon,
		floorFocal,
		id,
		offset = 0,
		heroId = id
	}: {
		size: number;
		span?: number;
		width: number;
		zoom?: number;
		floorHorizon: number;
		floorFocal: number;
		id: string;
		/** Places from the selected character. A neighbor's ring shows only while the button before it is pointed at. */
		offset?: number;
		heroId?: string;
	} = $props();
	const still = $derived(castStill(id));
	const art = $derived(groundedThumb(size, still, ui.dpr));
	const pose = $derived(
		castPose(offset, width, size, span, {
			hero: groundedThumb(size, castStill(heroId), ui.dpr),
			side: art
		})
	);
	const scale = $derived(thumbScale(size, still, ui.dpr) * art.scale * pose.scale);
	const ring = $derived(
		floorRing(
			still?.body.w ?? 64,
			still?.body.h ?? 50,
			scale,
			zoom,
			pose.y - floorHorizon,
			floorFocal,
			ui.dpr
		)
	);
	const halfStroke = $derived(ring.stroke / 2);
</script>

<svg
	class={offset ? 'neighbor-ring' : 'selection-ring'}
	aria-hidden="true"
	data-selected-id={offset ? undefined : id}
	data-ring-rx={ring.rx}
	data-ring-ry={ring.ry}
	data-ring-rise={ring.rise}
	data-ring-stroke={ring.stroke}
	data-ring-left={-ring.rx - halfStroke}
	data-ring-right={ring.rx + halfStroke}
	data-ring-top={-ring.rise - ring.ry - halfStroke}
	data-ring-bottom={-ring.rise + ring.ry + halfStroke}
	width={2 * (ring.rx + halfStroke)}
	height={2 * (ring.ry + halfStroke)}
	style:bottom="{ring.rise - ring.ry - halfStroke - pose.y}px"
	style:margin-left="{pose.x - ring.rx - halfStroke}px"
>
	<ellipse
		cx={ring.rx + halfStroke}
		cy={ring.ry + halfStroke}
		rx={ring.rx}
		ry={ring.ry}
		stroke-width={ring.stroke}
	/>
</svg>

<style>
	.selection-ring,
	.neighbor-ring {
		position: absolute;
		left: 50%;
		z-index: 0;
		fill: none;
		stroke: var(--bu-accent);
		opacity: 0.85;
		pointer-events: none;
	}
	/* The preview lineup marks a facing under the pointer the same way (WorldStage.svelte). */
	.neighbor-ring {
		opacity: 0;
	}
	:global(.cast-character:focus-visible) + .neighbor-ring {
		opacity: 0.3;
	}
	@media (hover: hover) and (pointer: fine) {
		:global(.cast-character:hover) + .neighbor-ring {
			opacity: 0.3;
		}
	}
</style>
