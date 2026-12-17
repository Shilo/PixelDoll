<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import { errorMessage, message } from '../lib/message.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { playbackClips } from '../lib/runtime/timeline.js';
	import { displayDirectionInSentence } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { buildPresentation, itemsHiddenIn } from './experience/presentation.ts';
	import { experience } from './experience/state.svelte.ts';
	import {
		activeRiderPose,
		legsKept,
		riderPoseOptions,
		setFlying,
		setMountLegs,
		setRidingPose
	} from './experience/riderPose.ts';
	import type { MountLegMode } from './experience/mountLegs.ts';
	import PlaybackPicker from './experience/PlaybackPicker.svelte';
	import { Bird, Footprints, PawPrint, TriangleAlert } from './icons.ts';
	import { mountCanFly } from './experience/characterMount.ts';
	import { fitsTestSaddle } from './experience/mountPlacement.ts';
	import { resolveMount } from './experience/mountSource.ts';
	import MountPicker from './MountPicker.svelte';
	import { mountChoices } from './mountLink.svelte.ts';
	import { applyRiderPose, showMount } from './mountPreview.ts';
	import { lookClipThumbnail } from './moveThumbnails.ts';
	import MountPreview from './MountPreview.svelte';
	import SettingsItemSegmented from './SettingsItemSegmented.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import { doc, saveMountLink, store, toast, ui, view } from './state.svelte.ts';

	const manifest = $derived(store.project?.manifest);
	const moves = $derived(manifest?.rig.animations ?? []);
	const clips = $derived(playbackClips(moves).filter((clip) => clip.key !== DEFAULT_MOVE));
	const poses = $derived(riderPoseOptions(manifest));
	const pose = $derived(activeRiderPose(doc.id, manifest));
	const unavailable = $derived(
		new Map(
			poses
				.filter((option) => option.missing.length)
				.map((option) => [
					option.id,
					t('toolbar.riderPoseMissing', {
						directions: option.missing.map(displayDirectionInSentence).join(', ')
					})
				])
		)
	);
	// Items are drawn on Standing first, so a chosen pose may lack some; they hide while riding in it.
	const hidden = $derived.by(() => {
		if (!pose || !view.project) return '';
		const names = itemsHiddenIn(buildPresentation(view.project), view.items, pose).map(
			(item) => item.name
		);
		return names.length
			? intl('ListFormat', { type: 'conjunction' }, getLocale()).format(names)
			: '';
	});
	const legOptions = $derived([
		{ value: 'none', label: t('common.none') },
		{ value: 'far', label: t('toolbar.farLeg') },
		{ value: 'both', label: t('toolbar.bothLegs') }
	] as const);

	// The project is raw state that a saved link changes in place, so doc.rev marks the change.
	const linkedId = $derived.by(() => {
		void doc.rev;
		return manifest?.rig.mount?.character ?? '';
	});
	const linked = $derived(view.project ? resolveMount(view.project) : null);
	const characters = $derived(mountChoices(linked));
	const canFly = $derived(linked?.kind === 'character' && mountCanFly(linked.mount.project));
	const saddle = $derived(!view.project || fitsTestSaddle(view.project));
	// The row stays enabled while a choice saves: disabling it would drop the focus the closing menu just returned to it.
	let linking = false;
	function chooseMount(id: string) {
		if (!doc.id || linking) return;
		linking = true;
		saveMountLink(doc.id, id ? { character: id } : null)
			.then(() => {
				// Choosing a mount means wanting to see the character on it.
				if (id && !experience.testMount) showMount(true);
			})
			.catch((error: unknown) => toast(errorMessage(error), { tone: 'danger', error }))
			.finally(() => (linking = false));
	}
	function saved(ok: boolean) {
		if (!ok) toast(message('settings.mountNotSaved'), { tone: 'warning' });
	}
	// The F shortcut belongs to a keyboard, so only a hovering pointer (a desktop mouse) gets the hint.
	const hoverPointer = new MediaQuery('(hover: hover) and (pointer: fine)');
	function choosePose(clip: string) {
		if (!doc.id) return;
		saved(setRidingPose(doc.id, clip));
		applyRiderPose();
	}
</script>

<MountPreview>
	{#snippet visibility()}
		<SettingsItemToggle
			setting="show-mount"
			tooltip={hoverPointer.current
				? t('liveViews.withShortcut', { action: t('toolbar.showMount'), key: 'F' })
				: undefined}
			checked={experience.testMount}
			onchange={(event) => {
				showMount(event.currentTarget.checked);
			}}
		>
			<PawPrint size={18} aria-hidden="true" />
			<span class="row-name">{t('toolbar.showMount')}</span>
		</SettingsItemToggle>
		{#if doc.id}
			<MountPicker
				selected={linkedId}
				{characters}
				ownId={doc.id}
				{saddle}
				onselect={chooseMount}
			/>
		{/if}
		{#if canFly}
			<SettingsItemToggle
				setting="mount-flying"
				checked={experience.flying}
				onchange={(event) => saved(setFlying(event.currentTarget.checked))}
			>
				<Bird size={18} aria-hidden="true" />
				<span class="row-name">{t('toolbar.flying')}</span>
			</SettingsItemToggle>
		{:else if linked?.kind === 'character'}
			<p class="bu-muted small">{t('toolbar.flyingUnavailable', { name: linked.mount.name })}</p>
		{:else if linked?.kind === 'missing' || linked?.kind === 'unreadable'}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				<TriangleAlert size={14} aria-hidden="true" />{linked.kind === 'missing'
					? t('toolbar.mountGone')
					: t('toolbar.mountUnread')}
			</p>
		{:else if linked?.kind === 'saddle' && !saddle}
			<p class="bu-muted small">{t('toolbar.mountNeeded')}</p>
		{/if}
	{/snippet}
	{#snippet poseControls(automaticClip: string | null)}
		{#if doc.id}
			<div class="riding-pose" data-setting="riding-pose" tabindex="-1">
				<PlaybackPicker
					settings
					{clips}
					moveRefs={moves}
					selected={pose ?? ''}
					label={t('toolbar.riderPose')}
					automatic={automaticClip
						? t('liveViews.automaticClip', { clip: displayMove(automaticClip, moves) })
						: t('toolbar.riderPoseRide')}
					{unavailable}
					thumbnail={(key) =>
						view.project && lookClipThumbnail(view.project, view.items, key, ui.dir)}
					onselect={choosePose}
				/>
				{#if hidden}<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
						<TriangleAlert size={14} aria-hidden="true" />{t('toolbar.riderPoseHides', {
							items: hidden
						})}
					</p>{/if}
			</div>
		{/if}
	{/snippet}
</MountPreview>
<SettingsItemSegmented
	label={t('toolbar.hideLegs')}
	setting="hide-legs"
	options={legOptions}
	value={experience.mountLegs}
	disabled={legsKept(manifest, pose ?? null)}
	onselect={(value: MountLegMode) => saved(setMountLegs(value))}
>
	{#snippet icon()}<Footprints size={18} aria-hidden="true" />{/snippet}
</SettingsItemSegmented>
{#if experience.testMount && experience.mountLegIssue}
	<p class="bu-muted small">{experience.mountLegIssue}</p>
{/if}

<style>
	.riding-pose {
		display: grid;
		gap: 6px;
	}
	.riding-pose .bu-notice {
		margin: 0;
	}
</style>
