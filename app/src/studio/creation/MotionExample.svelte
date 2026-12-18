<script module lang="ts">
	import type { Skeleton } from '../../lib/rig/skeleton.ts';

	// A neutral, front-facing figure in a 64 px cell. The action supplies every change in pose.
	const joint = (x: number, y: number) => ({ x, y, z: 0 });
	const standing: Skeleton = {
		NOSE: joint(32, 15),
		NECK: joint(32, 22),
		'RIGHT SHOULDER': joint(25, 23),
		'RIGHT ELBOW': joint(23, 30),
		'RIGHT ARM': joint(22, 37),
		'LEFT SHOULDER': joint(39, 23),
		'LEFT ELBOW': joint(41, 30),
		'LEFT ARM': joint(42, 37),
		'RIGHT HIP': joint(28, 36),
		'RIGHT KNEE': joint(28, 45),
		'RIGHT LEG': joint(28, 55),
		'LEFT HIP': joint(36, 36),
		'LEFT KNEE': joint(36, 45),
		'LEFT LEG': joint(36, 55),
		'RIGHT EYE': joint(30, 14),
		'LEFT EYE': joint(34, 14),
		'RIGHT EAR': joint(28, 15),
		'LEFT EAR': joint(36, 15)
	};
</script>

<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { authoredPoses } from '../../lib/rig/poses.ts';
	import { Pause, Play } from '../icons.ts';

	let { action, name }: { action: string; name: string } = $props();
	const poses = $derived(authoredPoses(action, standing, 'south'));
	let playing = $state(false);
	let frame = $state(0);
	$effect(() => {
		if (!playing) return;
		const timer = setInterval(() => (frame = (frame + 1) % poses.length), 150);
		return () => clearInterval(timer);
	});
</script>

{#snippet figure(p: Skeleton)}
	{@const point = (id: string) => `${p[id].x},${p[id].y}`}
	<svg
		viewBox="0 0 64 64"
		aria-hidden="true"
		fill="currentColor"
		stroke="currentColor"
		stroke-width="5"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		<path
			d="M{point('RIGHT SHOULDER')} L{point('LEFT SHOULDER')} {point('LEFT HIP')} {point(
				'RIGHT HIP'
			)} Z"
		/>
		<circle cx={p.NOSE.x} cy={p.NOSE.y} r="6" stroke="none" />
		{#each ['LEFT', 'RIGHT'] as side (side)}
			<path
				fill="none"
				d="M{point(side + ' HIP')} L{point(side + ' KNEE')} {point(side + ' LEG')}"
			/>
			<path
				fill="none"
				stroke="var(--bu-accent)"
				d="M{point(side + ' SHOULDER')} L{point(side + ' ELBOW')} {point(side + ' ARM')}"
			/>
		{/each}
	</svg>
{/snippet}

<div class="example" role="group" aria-label={t('creation.motionExample')}>
	<button
		type="button"
		class="bu-action"
		data-variant="quiet"
		aria-label="{t(playing ? 'common.pause' : 'common.play')} · {t(
			'creation.motionExample'
		)} · {name}"
		onclick={() => (playing = !playing)}
	>
		{#if playing}<Pause size={16} />{:else}<Play size={16} />{/if}
		<span class="small">{t('creation.motionExample')} · {name}</span>
		<span class="strip">
			{@render figure(poses[frame])}
			{#each [1, 2, 3] as step (step)}
				{@render figure(poses[Math.round((step * (poses.length - 1)) / 3)])}
			{/each}
		</span>
	</button>
</div>

<style>
	.example button,
	.strip {
		display: flex;
		align-items: center;
	}
	.example button {
		width: 100%;
		gap: 8px;
		min-height: 44px;
		white-space: normal;
		text-align: start;
	}
	.small {
		max-width: 36%;
		overflow-wrap: anywhere;
	}
	.strip {
		flex: 1;
		min-width: 0;
	}
	.strip svg {
		width: 21%;
		max-height: 60px;
	}
	.strip svg:first-child {
		width: 37%;
		max-height: 68px;
		color: var(--bu-text);
	}
	.strip svg:not(:first-child) {
		color: var(--bu-muted);
	}
</style>
