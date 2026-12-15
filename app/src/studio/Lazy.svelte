<script lang="ts">
	// A component whose code loads the first time it shows (sheets, the generation card), not at startup. A failed chunk load
	// says so and, for a sheet, closes it instead of leaving an invisible sheet open.
	import type { Component, Snippet } from 'svelte';
	import { ui, toast } from './state.svelte.ts';
	import { lazy } from '../lib/lazy.ts';
	import { errorMessage } from '../lib/message.ts';
	type AnyComponent = Component<any>; // each component has its own props
	let {
		load,
		sheet = true,
		onLoadError,
		pending,
		ready = true,
		...props
	}: {
		load: () => Promise<{ default: AnyComponent }>;
		sheet?: boolean;
		onLoadError?: () => void;
		pending?: Snippet;
		/** False keeps `pending` in place after the code loads, until what the component needs is ready. */
		ready?: boolean;
		[prop: string]: unknown;
	} = $props();
	let Loaded = $state.raw<AnyComponent>();
	$effect(() => {
		let live = true;
		lazy(load).then(
			(m) => {
				if (live) Loaded = m.default;
			},
			(error: unknown) => {
				if (!live) return;
				if (onLoadError) onLoadError();
				else if (sheet) ui.sheet = null;
				toast(errorMessage(error), { tone: 'danger', error });
			}
		);
		return () => {
			live = false;
		};
	});
</script>

{#if Loaded && ready}<Loaded {...props} />{:else}{@render pending?.()}{/if}
