<script lang="ts">
	import { message } from '../lib/message.ts';
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import { Maximize, Minimize } from './icons.ts';
	import { toast } from './state.svelte.ts';

	/** `row`: More's fallback entry, used only when the top bar has no room left for the button. */
	let { row = false, onactivate }: { row?: boolean; onactivate?: () => void } = $props();
	let available = $state(false);
	let active = $state(false);
	let pending = $state(false);
	const label = $derived(
		active ? t('fullscreenButton.exitFullScreen') : t('fullscreenButton.enterFullScreen')
	);

	onMount(() => {
		const display = matchMedia('(display-mode: fullscreen)');
		const sync = () => {
			active = !!document.fullscreenElement;
			// Manifest fullscreen (and browser fullscreen) cannot be exited with exitFullscreen().
			available =
				active ||
				(!!document.fullscreenEnabled &&
					typeof document.documentElement.requestFullscreen === 'function' &&
					typeof document.exitFullscreen === 'function' &&
					!display.matches);
		};
		sync();
		document.addEventListener('fullscreenchange', sync);
		display.addEventListener('change', sync);
		return () => {
			document.removeEventListener('fullscreenchange', sync);
			display.removeEventListener('change', sync);
		};
	});

	async function toggle() {
		if (pending) return;
		onactivate?.();
		pending = true;
		const exiting = !!document.fullscreenElement;
		try {
			if (exiting) await document.exitFullscreen();
			// Include the entire app, including native dialogs and popovers outside the scene.
			else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
		} catch (error) {
			toast(
				exiting
					? message('fullscreenButton.couldNotExitFullScreenTryYour')
					: message('fullscreenButton.couldNotEnterFullScreenTryAgain'),
				{ tone: 'danger', error }
			);
		} finally {
			pending = false;
		}
	}
</script>

{#if available && row}
	<button
		class="row bu-action mobile-fullscreen"
		data-trail="more.fullscreen"
		data-variant="quiet"
		disabled={pending}
		onclick={toggle}
		>{#if active}<Minimize size={18} />{:else}<Maximize size={18} />{/if}<span class="row-name"
			>{label}</span
		></button
	>
{:else if available}
	<button
		class="bu-action header-fullscreen"
		data-trail="toolbar.fullscreen"
		data-variant="quiet"
		aria-label={label}
		title={label}
		disabled={pending}
		onclick={toggle}
	>
		{#if active}<Minimize size={20} />{:else}<Maximize size={20} />{/if}
	</button>
{/if}

<style>
	.header-fullscreen {
		min-width: 44px;
		flex: none;
	}
</style>
