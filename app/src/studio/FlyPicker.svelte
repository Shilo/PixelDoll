<script lang="ts">
	// One character's Fly animation, on foot and as a mount: Play mode edits the open character's, Mount settings the
	// chosen mount's. Both save it with that character's Play choices, so all its riders fly the same.
	import { t } from 'whisper-i18n/svelte';
	import { message } from '../lib/message.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import type { Preset, Project } from '../lib/store/manifest.ts';
	import { displayMove } from './displayMove.ts';
	import { automaticFlight, flightChoice, footFlight } from './experience/characterMount.ts';
	import { NO_FLIGHT } from './experience/liveRoles.ts';
	import { chooseLiveRole } from './experience/liveViews.ts';
	import PlaybackPicker from './experience/PlaybackPicker.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { Ban, Bird } from './icons.ts';
	import { lookClipThumbnail } from './moveThumbnails.ts';
	import { toast, ui } from './state.svelte.ts';

	let {
		characterId,
		project,
		items,
		bodyFitting,
		mountName
	}: {
		characterId: string;
		project: Project;
		items: Preset['items'];
		/** The fitting its own Studio draws it with, so thumbnails match. */
		bodyFitting?: Parameters<typeof lookClipThumbnail>[4];
		/** Its name, when shown to its rider for the mount it is: there Automatic without a flight animation stays on the
		 *  ground. */
		mountName?: string;
	} = $props();

	const moves = $derived(project.manifest.rig.animations);
	const clips = $derived(playbackClips(moves));
	const choices = $derived(experience.liveRoles[characterId]);
	const selected = $derived(flightChoice(moves, choices) ?? '');
	// Automatic names the clip it flies with. Without a flight animation a character on foot flies in Idle or
	// Standing, and a mount does not fly.
	const flight = $derived(automaticFlight(moves, choices));
	const automatic = $derived.by(() => {
		const clip =
			flight ??
			(mountName === undefined ? footFlight(moves, { ...choices, fly: undefined }) : undefined);
		return clip
			? t('liveViews.automaticClip', { clip: displayMove(clip, moves) })
			: t('liveViews.automaticNoFlight');
	});

	function choose(clip: string) {
		if (!chooseLiveRole(characterId, 'fly', clip))
			toast(message('liveViews.notSaved'), { tone: 'warning' });
	}
</script>

<PlaybackPicker
	settings
	icon={Bird}
	{clips}
	moveRefs={moves}
	{selected}
	label={t('liveViews.flyAnimation')}
	{automatic}
	extra={{ key: NO_FLIGHT, label: t('liveViews.noFlight'), icon: Ban }}
	thumbnail={(key) => lookClipThumbnail(project, items, key, ui.dir, bodyFitting)}
	onselect={choose}
/>
{#if !selected && !flight}
	<p class="bu-muted small">
		{mountName === undefined
			? t('liveViews.asMountHelp')
			: t('toolbar.mountFlyHelp', { name: mountName })}
	</p>
{/if}

<style>
	p {
		margin: 4px 0 0;
	}
</style>
