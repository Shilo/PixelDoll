<script lang="ts">
	// A creation screen's stage bar in the playback bar's slot: the frozen source's name, a frame stepper and the facings.
	// It reads and writes the presentation override (experience.frozen), never the Studio's playback state, and the flow's
	// own source controls (New state's Pose section) share that same override, so both stay in step.
	import { tick } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import type { Manifest } from '../../lib/store/manifest.ts';
	import type { DirectionName } from '../../lib/rig/rig.ts';
	import type { FrozenFrame } from '../experience/state.svelte.ts';
	import FacingButtons from '../experience/FacingButtons.svelte';
	import { displayMove } from '../displayMove.ts';
	import { ChevronLeft, ChevronRight } from '../icons.ts';
	let {
		oninspect,
		singleRow,
		item,
		onframe,
		manifest,
		frozen = $bindable(),
		directions,
		cycle,
		label
	}: {
		oninspect?: () => void;
		singleRow: boolean;
		item: boolean;
		onframe?: (index: number) => void;
		manifest: Manifest;
		frozen: FrozenFrame;
		directions: DirectionName[];
		/** The stage is too narrow for a button per facing (geometry.ts cycleFacing). */
		cycle: boolean;
		/** The bar's name: what the frozen frame is to the flow (New state's Source, New item's Pose). */
		label: string;
	} = $props();
	const subject = $derived(
		frozen.original
			? t('moveSheet.startFrom.savedSource')
			: displayMove(frozen.clip, manifest.rig.animations)
	);
	const frames = $derived(
		!onframe || frozen.original
			? 1
			: (manifest.rig.animations.find(({ id }) => id === frozen.clip)?.frames.length ?? 1)
	);
	let previous = $state<HTMLButtonElement>();
	let next = $state<HTMLButtonElement>();
	// Reaching either end disables the pressed arrow, so focus moves to the other one instead of being lost.
	async function step(delta: number) {
		const at = Math.max(0, Math.min(frames - 1, frozen.frame + delta));
		onframe?.(at);
		await tick();
		if (at <= 0) next?.focus();
		else if (at >= frames - 1) previous?.focus();
	}
</script>

<div
	class="playback-bar bu-floating source-bar"
	class:single-row={singleRow}
	role="group"
	aria-label={label}
>
	{#if !item}
		{#if oninspect}
			<button
				type="button"
				class="source-name bu-action"
				data-variant="value"
				data-trail="creation.inspect"
				onclick={oninspect}
				title={label + ' · ' + subject}
				aria-label={label + ' · ' + subject}><span>{subject}</span></button
			>
		{:else}<strong class="source-name">{subject}</strong>{/if}
	{/if}
	{#if frames > 1}
		<span class="playback-sep" aria-hidden="true"></span>
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			data-trail="sourceBar.previous"
			aria-label={t('stage.previousFrame')}
			disabled={frozen.frame === 0}
			bind:this={previous}
			onclick={() => step(-1)}><ChevronLeft size={20} /></button
		>
		<span class="source-frame" aria-live="polite"
			>{t('stage.framePosition', { frame: frozen.frame + 1, total: frames })}</span
		>
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			data-trail="sourceBar.next"
			aria-label={t('stage.nextFrame')}
			disabled={frozen.frame >= frames - 1}
			bind:this={next}
			onclick={() => step(1)}><ChevronRight size={20} /></button
		>
	{/if}
	<!-- Even a single saved source needs its facing identified during a redraw. -->
	{#if directions.length}
		{#if !item}<span class="playback-sep" aria-hidden="true"></span>{/if}
		<FacingButtons
			{directions}
			selected={frozen.direction}
			{cycle}
			onface={(direction) => (frozen.direction = direction)}
		/>
	{/if}
</div>

<style>
	.source-name {
		min-width: 0;
		max-width: 220px;
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	.source-name span,
	strong.source-name {
		padding-inline: 8px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.source-frame {
		padding-inline: 4px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
</style>
