<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import { queue } from '../lib/pixellab/queue.ts';
	import { otherQueueTab, refreshTabGuidance } from './tabGuidance.svelte.ts';

	const owner = $derived(otherQueueTab());
	let request = $state<string>();
	let failed = $state<'tabGuidance.unavailable' | 'tabGuidance.ownerChanged'>();
	let focusedDialog: HTMLDialogElement | null = null;
	let retry: ReturnType<typeof setInterval> | undefined;
	let timeout: ReturnType<typeof setTimeout> | undefined;
	let mounted = true;
	let attempt = 0;

	function cancel() {
		attempt++;
		clearInterval(retry);
		clearTimeout(timeout);
		if (request) queue.cancelEditHandoff(request);
		request = undefined;
	}

	async function start() {
		const starting = ++attempt;
		const target = owner;
		failed = undefined;
		await refreshTabGuidance();
		if (starting !== attempt || !mounted || request || !target) return;
		if (owner !== target) {
			failed = 'tabGuidance.ownerChanged';
			return;
		}
		const id = crypto.randomUUID();
		if (!queue.requestEditHandoff(target, id)) {
			failed = 'tabGuidance.unavailable';
			return;
		}
		request = id;
		const deadline = performance.now() + 8000;
		retry = setInterval(async () => {
			await refreshTabGuidance();
			// The next request targets the owner originally named in the warning.
			if (request === id && performance.now() < deadline && owner === target)
				queue.requestEditHandoff(target, id);
		}, 500);
		timeout = setTimeout(() => {
			cancel();
			failed = owner && owner === target ? 'tabGuidance.unavailable' : 'tabGuidance.ownerChanged';
		}, 8000);
	}

	onDestroy(() => {
		const dialog = focusedDialog;
		mounted = false;
		cancel();
		if (dialog)
			queueMicrotask(() => {
				if (!dialog.open || dialog.contains(document.activeElement)) return;
				const heading = document.getElementById(dialog.getAttribute('aria-labelledby') ?? '');
				if (!heading || !dialog.contains(heading)) return;
				if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
				heading.focus({ preventScroll: true });
			});
	});
</script>

<svelte:window onpagehide={cancel} />

{#if (owner && queue.canRequestEditHandoff) || request}
	<button
		type="button"
		class="bu-btn"
		data-trail="tabGuidance.continueHere"
		onfocus={(event) => (focusedDialog = event.currentTarget.closest('dialog'))}
		onblur={(event) => {
			if (event.relatedTarget) focusedDialog = null;
		}}
		onclick={() => (request ? cancel() : void start())}
		>{t(request ? 'activity.cancelRequest' : 'tabGuidance.continueHere')}</button
	>
{/if}
{#if request || failed}
	<p class="bu-muted" role="status">
		{t(failed ?? 'tabGuidance.waiting')}
	</p>
{/if}
