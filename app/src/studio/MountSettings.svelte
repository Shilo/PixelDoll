<script lang="ts">
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { getLocale, t } from 'whisper-i18n/svelte';
	import { intl } from 'whisper-i18n';
	import { errorMessage, message } from '../lib/message.ts';
	import { mountId, NO_MOUNT } from '../lib/rig/mount-link.ts';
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
		setMountLegs
	} from './experience/riderPose.ts';
	import type { MountLegMode } from './experience/mountLegs.ts';
	import PlaybackPicker from './experience/PlaybackPicker.svelte';
	import { ArrowRight, Bird, Footprints, PawPrint, Sword, TriangleAlert } from './icons.ts';
	import { mountAttackClip, mountCanFly } from './experience/characterMount.ts';
	import { resolveMount } from './experience/mountSource.ts';
	import FlyPicker from './FlyPicker.svelte';
	import MountPicker from './MountPicker.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { mountChoices } from './mountLink.svelte.ts';
	import { applyRiderPose, showMount } from './mountPreview.ts';
	import { lookClipThumbnail } from './moveThumbnails.ts';
	import MountPreview from './MountPreview.svelte';
	import SettingsItemSegmented from './SettingsItemSegmented.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import {
		choosePlay,
		doc,
		openProject,
		saveMountLink,
		store,
		toast,
		ui,
		view
	} from './state.svelte.ts';

	const manifest = $derived(store.project?.manifest);
	const moves = $derived(manifest?.rig.animations ?? []);
	const clips = $derived(playbackClips(moves).filter((clip) => clip.key !== DEFAULT_MOVE));
	const poses = $derived(riderPoseOptions(manifest));
	// The project is raw state that a saved choice changes in place, so doc.rev marks the change.
	const pose = $derived.by(() => {
		void doc.rev;
		return activeRiderPose(manifest);
	});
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

	const link = $derived.by(() => {
		void doc.rev;
		return manifest?.rig.mount?.character;
	});
	const mountAttacks = $derived.by(() => {
		void doc.rev;
		return manifest?.play?.mountAttacks;
	});
	const selected = $derived(mountId(link ? { character: link } : undefined));
	// It rides nothing: the rows that seat it on a mount have nothing to change.
	const walks = $derived(selected === NO_MOUNT);
	const linked = $derived(view.project ? resolveMount(view.project) : null);
	const target = $derived(
		linked?.kind === 'character' && linked.mount.id === selected && selected !== doc.id
			? linked.mount
			: undefined
	);
	let switchMount = $state<{ id: string; name: string; rider: string }>();
	let opening = $state(false);
	const switchReady = $derived(
		!!switchMount && target?.id === switchMount.id && doc.id === switchMount.rider
	);
	function cancelMountSwitch() {
		switchMount = undefined;
		if (target) return;
		void tick().then(() =>
			document
				.querySelector<HTMLButtonElement>('dialog[open] [data-setting="mount-character"]')
				?.focus()
		);
	}
	async function openMount() {
		const request = switchMount;
		if (!request || opening || !switchReady) return;
		opening = true;
		try {
			await openProject(request.id, {
				keepCurrentOnError: true,
				canOpen: () =>
					doc.id === request.rider && target?.id === request.id && ui.sheet === 'settings'
			});
			if (doc.id === request.id && ui.sheet === 'settings') ui.sheet = null;
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			opening = false;
			switchMount = undefined;
		}
	}
	const characters = $derived(mountChoices(linked));
	const canFly = $derived(
		linked?.kind === 'character' && mountCanFly(linked.mount.project, linked.mount.roles)
	);
	const canAttack = $derived(
		linked?.kind === 'character' &&
			!!mountAttackClip(linked.mount.project.manifest.rig.animations, linked.mount.roles)
	);
	const attackers = $derived([
		{ value: 'rider', label: t('toolbar.rider') },
		{ value: 'mount', label: t('toolbar.mount') }
	] as const);
	// The row stays enabled while a choice saves: disabling it would drop the focus the closing menu just returned to it.
	let linking = false;
	// Choosing a mount means wanting to see the character on it, and No mount (NO_MOUNT) to see it on foot. Preview
	// takes up or gives back the Riding pose either way.
	function chooseMount(id: string) {
		if (!doc.id || linking) return;
		// No mount leaves Show mount as it is: that shows every other character on its mount.
		const show = () => {
			if (!experience.mountShown && id !== NO_MOUNT) showMount(true);
			else applyRiderPose();
		};
		if (id === selected) return show();
		linking = true;
		saveMountLink(doc.id, { character: id })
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
		if (doc.id) void choosePlay(doc.id, (play) => ({ ...play, ridingPose: clip }));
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
			<div class={['mount-choice', { 'has-target': target }]}>
				<MountPicker {selected} {characters} ownId={doc.id} onselect={chooseMount} />
				{#if target}
					<button
						type="button"
						class="bu-action open-mount"
						data-variant="outline"
						data-trail="mountPicker.openCharacter"
						aria-label={t('toolbar.openMount', { name: target.name })}
						title={t('toolbar.openMount', { name: target.name })}
						onclick={() => {
							if (target && doc.id)
								switchMount = { id: target.id, name: target.name, rider: doc.id };
						}}><ArrowRight size={18} aria-hidden="true" /></button
					>
				{/if}
			</div>
			{#if walks}<p class="bu-muted small no-mount">{t('toolbar.noMountHelp')}</p>{/if}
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
						mountName={linked.mount.name}
					/>
				{/key}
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
		{/if}
		{#if canAttack}
			<SettingsItemSegmented
				label={t('toolbar.attackWith')}
				setting="mount-attack"
				options={attackers}
				value={mountAttacks ? 'mount' : 'rider'}
				onselect={(value) =>
					choosePlay(doc.id, (play) => ({
						...play,
						mountAttacks: value === 'mount' || undefined
					}))}
			>
				{#snippet icon()}<Sword size={18} aria-hidden="true" />{/snippet}
			</SettingsItemSegmented>
		{/if}
		{#if linked?.kind === 'missing' || linked?.kind === 'unreadable'}
			<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				<TriangleAlert size={14} aria-hidden="true" />{linked.kind === 'missing'
					? t('toolbar.mountGone')
					: t('toolbar.mountUnread')}
			</p>
		{/if}
	{/snippet}
	{#snippet poseControls(automaticClip: string | null)}
		{#if doc.id && !walks}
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
{#if !walks}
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
{/if}
{#if switchMount}
	<ConfirmDialog
		title={t('toolbar.openMountConfirm', { name: switchMount.name })}
		action={t('create.sheet.openCharacter')}
		busyAction={t('openWorkspace.opening')}
		busy={opening}
		blocked={!switchReady}
		problem={!opening && !switchReady ? t('toolbar.mountMissing') : ''}
		onconfirm={() => void openMount()}
		oncancel={cancelMountSwitch}
	>
		{#snippet actionButton(label, disabled, activate)}
			<button
				class="bu-btn"
				data-variant="primary"
				data-trail="confirm.accept"
				type="button"
				{disabled}
				onclick={activate}
			>
				{label}
			</button>
		{/snippet}
	</ConfirmDialog>
{/if}

<style>
	.mount-choice.has-target {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 44px;
		gap: 4px;
	}
	.open-mount {
		display: grid;
		place-items: center;
		padding: 0;
		min-height: 44px;
	}
	.riding-pose {
		display: grid;
		gap: 6px;
	}
	.no-mount {
		margin: 0;
	}
	.riding-pose .bu-notice {
		margin: 0;
	}
</style>
