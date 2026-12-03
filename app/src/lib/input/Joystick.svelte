<!-- Presentation only: draws a Joystick snapshot at its client-coordinate origin. Input stays with the host surface.
     A track with a lift lane (JoystickLift) shows the lane as a raised roof the thumb climbs into, and an optional marker
     that rides just above the thumb, where a thumb coming from below leaves it in view at any throw. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { JoystickAxis, JoystickSize, JoystickSnapshot } from './joystick.ts';
	let {
		snapshot,
		size,
		axis = 'xy',
		lift = 0,
		class: className = '',
		marker
	}: {
		snapshot: JoystickSnapshot;
		size: JoystickSize;
		axis?: JoystickAxis;
		/** The lift lane's depth in CSS px (JoystickLift.enter); 0 draws none. */
		lift?: number;
		class?: string;
		/** What the lane does, such as a Jump icon; shown only with a lane. */
		marker?: Snippet;
	} = $props();
</script>

{#if snapshot.origin}<div
		class="joystick bu-gesture-track {className}"
		class:horizontal={axis === 'x'}
		class:lifted={snapshot.lifted}
		data-axis={axis}
		style:left="{Math.round(snapshot.origin.x)}px"
		style:top="{Math.round(snapshot.origin.y)}px"
		style:--joystick-base="{size.base}px"
		style:--joystick-thumb="{size.thumb}px"
		style:--joystick-stroke="{size.stroke}px"
		style:--joystick-lift="{lift}px"
		style:--joystick-climb={lift ? Math.min(1, -snapshot.offset.y / lift) : 0}
		aria-hidden="true"
	>
		{#if lift}<span class="joystick-roof"></span>{#if marker}<span
					class="joystick-marker"
					style:translate="{snapshot.offset.x}px {snapshot.offset.y}px">{@render marker()}</span
				>{/if}{/if}
		<span
			class="joystick-thumb bu-gesture-thumb"
			style:transform="translate({snapshot.offset.x}px, {snapshot.offset.y}px)"
		></span>
	</div>{/if}

<style>
	.joystick {
		position: fixed;
		box-sizing: border-box;
		width: var(--joystick-base);
		height: var(--joystick-base);
		translate: -50% -50%;
		border-width: var(--joystick-stroke);
		display: grid;
		place-items: center;
		pointer-events: none;
		animation: joystick-in var(--bu-duration) ease-out;
	}
	/* Side-scrolling: a groove exactly as tall as the thumb inside its stroke, so the thumb fills it. */
	.joystick.horizontal {
		height: calc(var(--joystick-thumb) + 2 * var(--joystick-stroke));
	}
	.joystick-thumb {
		box-sizing: border-box;
		width: var(--joystick-thumb);
		height: var(--joystick-thumb);
		border-width: var(--joystick-stroke);
	}
	/* The lane stands on the track's top edge, as deep as the climb that lifts, so the thumb touches its top exactly when it
	   lifts. It stays empty until then. */
	.joystick-roof {
		position: absolute;
		box-sizing: border-box;
		inset-inline: calc(-1 * var(--joystick-stroke));
		bottom: calc(100% + var(--joystick-stroke));
		height: var(--joystick-lift);
		--joystick-edge: var(--bu-gesture-track-border);
		border: var(--joystick-stroke) solid var(--joystick-edge);
		border-bottom: none;
		border-radius: calc(var(--joystick-thumb) / 2 + var(--joystick-stroke))
			calc(var(--joystick-thumb) / 2 + var(--joystick-stroke)) 0 0;
	}
	/* The walls carry on down to the track's middle beside its round ends. Each is masked off inside the end's outer
	   circle, where the track's own stroke takes over, so the two meet without a gap or a doubled stroke. */
	.joystick-roof::before,
	.joystick-roof::after {
		--end: calc(var(--joystick-thumb) / 2 + var(--joystick-stroke));
		content: '';
		position: absolute;
		top: 100%;
		width: var(--joystick-stroke);
		height: var(--end);
		background: var(--joystick-edge);
		mask: radial-gradient(
			circle var(--end) at var(--joystick-end-x) var(--end),
			transparent calc(var(--end) - 0.5px),
			#000 calc(var(--end) + 0.5px)
		);
	}
	.joystick-roof::before {
		--joystick-end-x: var(--end);
		left: calc(-1 * var(--joystick-stroke));
	}
	.joystick-roof::after {
		--joystick-end-x: calc(var(--joystick-stroke) - var(--end));
		right: calc(-1 * var(--joystick-stroke));
	}
	.lifted .joystick-roof {
		--joystick-edge: var(--bu-accent);
		background: var(--bu-gesture-track);
	}
	/* Centered 16 px above the thumb's top edge: inside the lane at rest, above it once lifted. */
	.joystick-marker {
		position: absolute;
		left: 50%;
		top: calc(50% - var(--joystick-thumb) / 2 - 16px);
		display: grid;
		transform: translate(-50%, -50%);
		color: var(--bu-text);
		opacity: calc(0.55 + 0.45 * var(--joystick-climb));
	}
	.joystick-marker :global(svg) {
		inline-size: 16px;
		block-size: 16px;
	}
	.lifted .joystick-marker {
		color: var(--bu-accent);
		opacity: 1;
	}
	@keyframes joystick-in {
		from {
			opacity: 0;
			scale: 0.92;
		}
	}
</style>
