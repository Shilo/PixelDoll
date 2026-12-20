<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import { errorMessage, message } from '../lib/message.ts';
	import { DEFAULT_MOUNT, mountId } from '../lib/rig/mount-link.ts';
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
	import { resolveMount } from './experience/mountSource.ts';
	import FlyPicker from './FlyPicker.svelte';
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
	const link = $derived.by(() => {
		void doc.rev;
		return manifest?.rig.mount?.character;
	});
	const linked = $derived(view.project ? resolveMount(view.project) : null);
	const characters = $derived(mountChoices(linked));
	const canFly = $derived(
		linked?.kind === 'character' && mountCanFly(linked.mount.project, linked.mount.roles)
	);
	// The row stays enabled while a choice saves: disabling it would drop the focus the closing menu just returned to it.
	let linking = false;
	// Choosing a mount means wanting to see the character on it. The default mount saves no link (mount-link.ts).
	function chooseMount(id: string) {
		if (!doc.id || linking) return;
		const chosen = id === DEFAULT_MOUNT ? undefined : id;
		const show = () => experience.mountShown || showMount(true);
		if (chosen === link) return show();
		linking = true;
		saveMountLink(doc.id, chosen ? { character: chosen } : null)
			.then(show)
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
			checked={experience.mountShown}
			onchange={(event) => {
				showMount(event.currentTarget.checked);
			}}
		>
			<PawPrint size={18} aria-hidden="true" />
			<span class="row-name">{t('toolbar.showMount')}</span>
		</SettingsItemToggle>
		{#if doc.id}
			<MountPicker
				selected={mountId(link ? { character: link } : undefined)}
				{characters}
				ownId={doc.id}
				onselect={chooseMount}
			/>
		{/if}
		{#if linked?.kind === 'character'}
			<!-- The mount's own choice, kept here beside the preview where a mount that will not fly gets noticed. -->
			<div class="mount-fly" data-setting="mount-fly" tabindex="-1">
				<!-- A new mount closes an open menu, so a choice never lands on the mount that replaced it. -->
				{#key linked.mount.id}
					<FlyPicker
						characterId={linked.mount.id}
						project={linked.mount.project}
						items={linked.mount.items}
						bodyFitting={linked.mount.bodyFitting}
						label={t('toolbar.mountFly', { name: linked.mount.name })}
					/>
				{/key}
				<p class="bu-muted small">{t('toolbar.mountFlyHelp', { name: linked.mount.name })}</p>
			</div>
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
		{:else if linked?.kind === 'missing' || linked?.kind === 'unreadable'}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				<TriangleAlert size={14} aria-hidden="true" />{linked.kind === 'missing'
					? t('toolbar.mountGone')
					: t('toolbar.mountUnread')}
			</p>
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
{#if experience.mountShown && experience.mountLegIssue}
	<p class="bu-muted small">{experience.mountLegIssue}</p>
{/if}

<style>
	.riding-pose {
		display: grid;
		gap: 6px;
	}
	.mount-fly {
		display: grid;
		gap: 4px;
	}
	.mount-fly p {
		margin: 0;
	}
	.riding-pose .bu-notice {
		margin: 0;
	}
</style>
