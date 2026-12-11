<script lang="ts">
	// The facing group of a stage bar: Preview's playback bar and a creation screen's source bar.
	import { t } from 'whisper-i18n/svelte';
	import type { DirectionName } from '../../lib/store/manifest.ts';
	import {
		displayDirection,
		displayDirectionInSentence,
		displayDirectionShort
	} from '../displayDirection.ts';
	let {
		directions,
		selected,
		cycle,
		onface
	}: {
		directions: readonly DirectionName[];
		selected: DirectionName;
		/** Too narrow for a button per direction: one button steps through them, so the bar stays one row. */
		cycle: boolean;
		onface: (direction: DirectionName) => void;
	} = $props();
</script>

{#if cycle}
	<button
		class="bu-action facing-cycle"
		data-trail="playback.nextDirection"
		data-variant="direction"
		aria-label={t('experience.facing', { direction: displayDirection(selected) })}
		title={t('experience.nextDirection', { direction: displayDirection(selected) })}
		onclick={() =>
			onface(directions[(directions.indexOf(selected) + 1) % directions.length] ?? directions[0])}
		>{displayDirectionShort(selected)}</button
	>
{:else}
	<div class="facing-buttons" role="group" aria-label={t('common.direction')}>
		{#each directions as direction (direction)}<button
				class="bu-action"
				data-variant="direction"
				aria-pressed={selected === direction}
				data-trail="playback.direction"
				aria-label={t('stage.faceId', { id: displayDirectionInSentence(direction) })}
				onclick={() => onface(direction)}>{displayDirectionShort(direction)}</button
			>{/each}
	</div>
{/if}
