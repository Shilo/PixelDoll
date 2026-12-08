<script lang="ts" generics="A">
	import { untrack, type Snippet } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { Notice } from '@shilo/bronze-ui/svelte';
	import { LoaderCircle } from '../icons.ts';
	import {
		emptyLiveToasts,
		nextLiveToastWake,
		nextLiveToasts,
		type LiveToastSpec,
		type LiveToastState
	} from './liveToasts.ts';

	// The live views' stage notifications (liveToasts.ts): one row each, stacked upward, each fading out on its own time.
	// A row's optional action is data the host renders with `action`, so this stays free of what the actions do.
	let { toasts, action }: { toasts: readonly LiveToastSpec<A>[]; action: Snippet<[A]> } = $props();
	let shown = $state.raw<LiveToastState<A>>(emptyLiveToasts());
	// The row whose action has the pointer or focus: nothing expires meanwhile.
	let hovered = $state<string | null>(null),
		focused = $state<string | null>(null);
	let clock = $state(0);
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	$effect(() => {
		void clock;
		const now = performance.now();
		const next = nextLiveToasts(
			untrack(() => shown),
			toasts,
			now,
			!!(hovered || focused)
		);
		shown = next;
		const wait = nextLiveToastWake(next, now);
		if (wait === null) return;
		const timer = setTimeout(() => clock++, wait);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		// A row or action that leaves under the pointer or with focus fires no leave event.
		const keys = new Set(shown.shown.filter((toast) => toast.action).map((toast) => toast.key));
		if (hovered && !keys.has(hovered)) hovered = null;
		if (focused && !keys.has(focused)) focused = null;
	});
</script>

<div class="live-toasts">
	{#each shown.shown as toast (toast.key)}
		<div
			class="live-toast-row"
			in:fly={{ y: 8, duration: still ? 0 : 160 }}
			out:fade={{ duration: still ? 0 : 400 }}
		>
			<Notice
				class="live-toast"
				size="compact"
				tone={toast.tone}
				live
				indicator={toast.busy ? spinner : undefined}
			>
				<span class="live-toast-text">{toast.text}</span>
				{#if toast.action}<span
						class="live-toast-action"
						role="presentation"
						onpointerenter={() => (hovered = toast.key)}
						onpointerleave={() => (hovered = null)}
						onfocusin={() => (focused = toast.key)}
						onfocusout={() => (focused = null)}>{@render action(toast.action)}</span
					>{/if}
			</Notice>
		</div>
	{/each}
</div>

{#snippet spinner()}<LoaderCircle size={16} class="spin" aria-hidden="true" />{/snippet}

<style>
	.live-toasts {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		max-width: 100%;
	}
	.live-toast-row {
		max-width: 100%;
	}
	/* One row of text and its action, wrapping under it when narrow. */
	.live-toast-row :global(.bu-notice-content > div) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}
	.live-toast-row :global(.spin) {
		animation: spin 1.2s linear infinite;
	}
	.live-toast-text {
		overflow-wrap: anywhere;
	}
	/* The stack lets pointers through to the stage; only actions take them. */
	.live-toast-action {
		display: inline-flex;
		pointer-events: auto;
	}
	.live-toast-action:empty {
		display: none;
	}
</style>
