<!-- A round on-screen game button for touch, drawn like the Joystick: a gesture track ring around an icon. It acts on
     press and never takes focus (gameAction.ts). -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { gameAction } from './gameAction.ts';
	let {
		label,
		size = 56,
		pressed,
		active = false,
		onactivate,
		onrelease,
		children
	}: {
		label: string;
		/** Outer diameter in CSS px. Keep it 44 or more where the screen allows: the touch cluster goes smaller only on stages
		 *  too short for it (actionArc.ts actionScale), where a smaller button beats one under the header. */
		size?: number;
		/** A toggle's state, such as Mount; omit for a momentary action such as Jump. */
		pressed?: boolean;
		/** Shown pressed while another control performs this action, such as Jump while the Move stick lifts. */
		active?: boolean;
		onactivate: () => void;
		/** For an action that lasts while held, such as Jump repeating on each landing. */
		onrelease?: () => void;
		children: Snippet;
	} = $props();
</script>

<button
	type="button"
	class="touch-action bu-gesture-track"
	style:--touch-action-size="{size}px"
	tabindex="-1"
	aria-label={label}
	aria-pressed={pressed}
	data-active={active ? '' : undefined}
	{@attach gameAction(() => onactivate(), onrelease && (() => onrelease()))}
>
	{@render children()}
</button>

<style>
	.touch-action {
		box-sizing: border-box;
		inline-size: var(--touch-action-size);
		block-size: var(--touch-action-size);
		border-width: 2px;
		padding: 0;
		display: grid;
		place-items: center;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
		-webkit-tap-highlight-color: transparent;
		transition:
			scale var(--bu-duration) ease-out,
			border-color var(--bu-duration) ease-out,
			color var(--bu-duration) ease-out;
	}
	.touch-action :global(svg) {
		inline-size: 45%;
		block-size: 45%;
	}
	/* Touchdown uses the joystick thumb material until the finger lifts. */
	.touch-action:global([data-pressed]),
	.touch-action[data-active] {
		border-color: var(--bu-accent);
		color: var(--bu-accent);
		scale: 0.92;
		background: var(--bu-gesture-thumb);
	}
	/* Here the thumb is solid accent, so an accent icon would vanish. */
	@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
		.touch-action:global([data-pressed]),
		.touch-action[data-active] {
			color: var(--bu-on-accent);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.touch-action {
			transition: none;
		}
	}
</style>
