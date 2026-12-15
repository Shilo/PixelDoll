<script lang="ts">
	import { onMount } from 'svelte';
	import { ImageOff } from './icons.ts';
	import { beginActivityCall, finishActivityCall } from '../lib/pixellab/activity.ts';
	import { previewUrls } from '../lib/pixellab/library.ts';
	import { t } from 'whisper-i18n/svelte';
	let {
		src,
		read,
		label = 'Character preview',
		activityScope
	}: {
		/** A public picture, read without the account token. */
		src?: string;
		/** Or a picture that needs a call of its own (a gallery image), which logs itself in Activity. */
		read?: (signal: AbortSignal) => Promise<Blob>;
		/** The English Activity label of a src download. */
		label?: string;
		activityScope?: string;
	} = $props();
	let frame: HTMLSpanElement;
	let source = $state<string | undefined>();
	let failed = $state(false),
		loaded = $state(false);
	let call = '';
	let status: number | null = null;
	function finish(ok: boolean) {
		if (call) {
			finishActivityCall(call, status, ok);
			call = '';
		}
		if (!ok) failed = true;
	}
	onMount(() => {
		const reads = new AbortController();
		let objectUrl: string | undefined;
		let started = false;
		async function download() {
			let response: Response | undefined;
			// A missing view answers 404: try the character's other standing views before giving up. Each try is its own
			// Activity entry, so the log names the image that actually loaded.
			for (const url of previewUrls(src ?? '')) {
				if (call) finishActivityCall(call, status, false);
				call = beginActivityCall(
					'GET',
					url,
					undefined,
					// Persisted activity records keep their English label; it is copied verbatim.
					{ label, background: true, activityScope },
					'download'
				);
				// Keep signed URLs intact while refreshing mutable artwork without cookies or the browser HTTP cache.
				response = await fetch(url, {
					credentials: 'omit',
					cache: 'no-store',
					signal: AbortSignal.any([reads.signal, AbortSignal.timeout(120_000)])
				});
				status = response.status;
				if (response.status !== 404) break;
			}
			if (!response?.ok) throw new Error('Preview download failed');
			return response.blob();
		}
		async function load() {
			try {
				const blob = await (read ? read(reads.signal) : download());
				if (reads.signal.aborted) return;
				objectUrl = URL.createObjectURL(blob);
				source = objectUrl;
			} catch {
				if (!reads.signal.aborted) finish(false);
			}
		}
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting) && !started) {
				started = true;
				void load();
				observer.disconnect();
			}
		});
		observer.observe(frame);
		return () => {
			observer.disconnect();
			reads.abort();
			if (call) {
				finishActivityCall(call, status, false);
				call = '';
			}
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	});
</script>

<span bind:this={frame} class="preview-frame" class:failed aria-busy={!loaded && !failed}>
	{#if source && !failed}<img
			src={source}
			width="48"
			height="48"
			alt=""
			referrerpolicy="no-referrer"
			hidden={!loaded}
			onload={() => {
				loaded = true;
				finish(true);
			}}
			onerror={() => finish(false)}
		/>{/if}
	{#if failed}<span
			class="preview-error faint"
			role="img"
			aria-label={t('apiPeek.previewUnavailable')}
			title={t('apiPeek.previewUnavailable')}><ImageOff size={20} aria-hidden="true" /></span
		>{/if}
</span>

<style>
	.preview-frame {
		display: inline-grid;
		align-items: center;
		width: 48px;
		height: 48px;
		flex: none;
	}
	img {
		width: 48px;
		height: 48px;
		object-fit: contain;
		image-rendering: pixelated;
		flex: none;
	}
	.preview-error {
		display: grid;
		place-items: center;
	}
</style>
