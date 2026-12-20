<script lang="ts">
	// One character's Fly choice as a mount (liveRoles.ts MOUNT_ROLES): Play mode edits the open character's, Mount
	// settings the chosen mount's. Both save it with that character's Play choices, so all its riders fly the same.
	import { t } from 'whisper-i18n/svelte';
	import { message } from '../lib/message.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import type { Preset, Project } from '../lib/store/manifest.ts';
	import { displayMove } from './displayMove.ts';
	import { automaticFlight, flightChoice } from './experience/characterMount.ts';
	import { NO_FLIGHT } from './experience/liveRoles.ts';
	import { chooseLiveRole } from './experience/liveViews.ts';
	import PlaybackPicker from './experience/PlaybackPicker.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { Bird } from './icons.ts';
	import { lookClipThumbnail } from './moveThumbnails.ts';
	import { toast, ui } from './state.svelte.ts';

	let {
		characterId,
		project,
		items,
		bodyFitting,
		label
	}: {
		characterId: string;
		project: Project;
		items: Preset['items'];
		/** The fitting its own Studio draws it with, so thumbnails match. */
		bodyFitting?: Parameters<typeof lookClipThumbnail>[4];
		label: string;
	} = $props();

	const moves = $derived(project.manifest.rig.animations);
	// Standing is one held pose, never a way to fly.
	const clips = $derived(playbackClips(moves).filter((clip) => clip.key !== DEFAULT_MOVE));
	const choices = $derived(experience.liveRoles[characterId]);
	const selected = $derived(flightChoice(moves, choices) ?? '');
	// Automatic names the clip it flies with, or says it finds none: Fly never falls back to a ground clip.
	const automatic = $derived.by(() => {
		const clip = automaticFlight(moves, choices);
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
	{label}
	{automatic}
	off={{ key: NO_FLIGHT, label: t('liveViews.noFlight') }}
	thumbnail={(key) => lookClipThumbnail(project, items, key, ui.dir, bodyFitting)}
	onselect={choose}
/>
