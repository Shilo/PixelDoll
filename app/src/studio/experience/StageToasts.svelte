<script lang="ts">
	import { untrack } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { Notice } from '@shilo/bronze-ui/svelte';
	import { emptyStageToasts, nextStageToastWake, nextStageToasts } from './stageToasts.ts';

	// The stage's notifications in every view (stageToasts.ts): each message shows once, stacked upward, and fades on its own time.
	// Mount a new instance (a {#key}) to show every message again.
	let { messages }: { messages: readonly string[] } = $props();
	let toasts = $state.raw(emptyStageToasts());
	let clock = $state(0);
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	$effect(() => {
		void clock;
		const now = performance.now();
		const next = nextStageToasts(
			untrack(() => toasts),
			messages,
			now
		);
		toasts = next;
		const wait = nextStageToastWake(next, now);
		if (wait === null) return;
		const timer = setTimeout(() => clock++, wait);
		return () => clearTimeout(timer);
	});
</script>

<div class="stage-toasts">
	{#each toasts.shown as toast (toast.text)}
		<div
			class="stage-toast-row"
			in:fly={{ y: 8, duration: still ? 0 : 160 }}
			out:fade={{ duration: still ? 0 : 400 }}
		>
			<Notice class="stage-toast" size="compact" tone="info" live>
				<span class="stage-toast-text">{toast.text}</span>
			</Notice>
		</div>
	{/each}
</div>

<style>
	.stage-toasts {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		max-width: 100%;
	}
	.stage-toast-row {
		max-width: 100%;
	}
	.stage-toast-text {
		overflow-wrap: anywhere;
	}
</style>
