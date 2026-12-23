<script lang="ts">
	import { t, type WhisperKey } from 'whisper-i18n/svelte';

	import { message } from '../lib/message.ts';

	import { playbackClips } from '../lib/runtime/timeline.js';

	import { displayMove } from './displayMove.ts';

	import { chosenClip, liveClips, type LiveRole } from './experience/liveRoles.ts';
	import { BREATHING, canBreathe, parseDerivedClipId } from '../lib/rig/derivedClips.ts';
	import { buildPresentation, withDerivedClips } from './experience/presentation.ts';
	import { automaticPlay } from './experience/automaticPlay.ts';

	import FlyPicker from './FlyPicker.svelte';
	import { Wind } from './icons.ts';
	import Help from './Help.svelte';

	import NumberStepper from './NumberStepper.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';

	import {
		chooseLiveLayering,
		chooseLiveRole,
		currentLiveLayering
	} from './experience/liveViews.ts';

	import PlaybackPicker from './experience/PlaybackPicker.svelte';

	import { experience } from './experience/state.svelte.ts';
	import { panelSettings, setPanelSettings } from './experience/panelSettings.svelte.ts';

	import { lookClipThumbnail } from './moveThumbnails.ts';

	import { doc, store, toast, ui, view } from './state.svelte.ts';

	const moves = $derived(store.project?.manifest.rig.animations ?? []);
	/** The art Play mode plays, so Automatic names the clip that actually plays. */
	const availability = $derived(view.project ? buildPresentation(view.project) : undefined);

	const clips = $derived(playbackClips(moves));

	const layering = $derived(currentLiveLayering(doc.id));

	const waistLabel = $props.id();

	const choices = $derived(experience.liveRoles[doc.id]);

	const roles: { role: LiveRole; label: WhisperKey }[] = [
		{ role: 'idle', label: 'liveViews.idle' },

		{ role: 'walk', label: 'liveViews.walk' },
		{ role: 'run', label: 'liveViews.run' },
		{ role: 'jump', label: 'liveViews.jump' },
		{ role: 'attack', label: 'liveViews.attack' },

		{ role: 'attackUp', label: 'liveViews.attackUp' },

		{ role: 'attackDown', label: 'liveViews.attackDown' }
	];

	/** Automatic names the clip it plays now, so people see what a choice replaces. */

	function automatic(role: LiveRole) {
		if (role === 'attackUp' || role === 'attackDown') return t('liveViews.sameAsAttack');
		const clips = liveClips(moves, { ...choices, [role]: undefined });
		const a = availability && withDerivedClips(availability, clips);
		const play = automaticPlay(clips, role, (id) =>
			a
				? !!a.animations.get(id)?.size
				: moves.some((move) => move.id === (parseDerivedClipId(id)?.source ?? id))
		);
		if (play.kind === 'still') return t('liveViews.automaticStill');
		if (play.kind === 'hold') return t('liveViews.automaticHold');
		const clip = displayMove(play.clip, moves);
		if (play.kind === 'faster') return t('liveViews.automaticFaster', { clip });
		if (play.kind === 'made')
			return t(
				play.recipe === 'jump' ? 'liveViews.automaticAsJump' : 'liveViews.automaticAsAttack',
				{ clip }
			);
		return t('liveViews.automaticClip', { clip });
	}

	function setLayering(on: boolean, waist: number) {
		if (doc.id && !chooseLiveLayering(doc.id, { on, waist }))
			toast(message('liveViews.notSaved'), { tone: 'warning' });
	}

	function choose(role: LiveRole, clip: string) {
		if (!doc.id) return;

		if (!chooseLiveRole(doc.id, role, clip))
			toast(message('liveViews.notSaved'), { tone: 'warning' });
	}
</script>

<SettingsItemToggle
	setting="panel-auto-hide"
	checked={panelSettings.autoHide}
	aria-describedby="studio-panel-auto-hide-help"
	onchange={(event) => {
		if (!setPanelSettings({ autoHide: event.currentTarget.checked }))
			toast(message('studioPanel.notSaved'), { tone: 'warning' });
	}}
>
	<span class="row-name">{t('studioPanel.autoHide')}</span>
</SettingsItemToggle>
<p class="bu-muted small auto-hide-help" id="studio-panel-auto-hide-help">
	{t('studioPanel.autoHideHelp')}
</p>

{#if doc.id}
	<p class="bu-muted small animation-help">{t('liveViews.animationHelp')}</p>

	{#each roles as { role, label } (role)}
		{#if role === 'attackUp'}
			<h4 class="small side-heading">{t('toolbar.viewSide')}</h4>
		{/if}

		<div data-setting="live-{role}" tabindex="-1">
			<PlaybackPicker
				settings
				{clips}
				moveRefs={moves}
				selected={chosenClip(moves, choices, role) ?? ''}
				label={t(label)}
				automatic={automatic(role)}
				extra={role === 'idle' && canBreathe(moves)
					? { key: BREATHING, label: t('liveViews.breathing'), icon: Wind }
					: undefined}
				thumbnail={(key) =>
					view.project && lookClipThumbnail(view.project, view.items, key, ui.dir)}
				onselect={(clip) => choose(role, clip)}
			/>
		</div>

		{#if role === 'jump' && view.project}
			<div data-setting="live-fly" tabindex="-1">
				<FlyPicker characterId={doc.id} project={view.project} items={view.items} />
			</div>
		{/if}

		{#if role === 'attack'}
			<SettingsItemToggle
				tooltip={t('liveViews.layeringHelp')}
				checked={layering.on}
				onchange={(event) => setLayering(event.currentTarget.checked, layering.waist)}
			>
				<span class="row-name">{t('liveViews.walkWhileAttacking')}</span>
			</SettingsItemToggle>

			{#if layering.on}
				<div class="layering" data-setting="live-waist">
					<div class="layering-head">
						<span id={waistLabel}>{t('liveViews.waist')}</span>

						<Help iconOnly title={t('liveViews.waist')} text={t('liveViews.waistHelp')} />
					</div>

					<div class="layering-controls">
						<button
							class="bu-action btn layering-auto"
							data-variant="outline"
							aria-pressed={layering.waist === 0}
							onclick={() => setLayering(true, 0)}>{t('create.form.auto')}</button
						>

						<NumberStepper
							value={layering.waist}
							min={-4}
							max={4}
							suffix="px"
							labelledby={waistLabel}
							decreaseLabel={t('liveViews.raiseWaist')}
							increaseLabel={t('liveViews.lowerWaist')}
							onchange={(waist) => setLayering(true, waist)}
						/>
					</div>
				</div>
			{/if}
		{/if}
	{/each}

	<p class="bu-muted small">{t('liveViews.sideAttackHelp')}</p>

	<section class="controls" aria-labelledby="live-controls">
		<h4 id="live-controls" class="small">{t('liveViews.controls')}</h4>

		<p class="bu-muted small">{t('liveViews.hintTopDown')}</p>

		<p class="bu-muted small">{t('liveViews.hintSide')}</p>

		<p class="bu-muted small">{t('liveViews.hintTouch')}</p>

		<p class="bu-muted small">{t('liveViews.flyHelp')}</p>
	</section>
{:else}
	<p class="bu-muted">{t('liveViews.openCharacter')}</p>
{/if}

<style>
	.auto-hide-help {
		margin: -2px 0 16px;
	}
	.layering {
		display: grid;

		gap: 8px;
	}

	.layering-head,
	.layering-controls {
		display: flex;

		align-items: center;

		gap: 8px;
	}

	.layering-controls {
		flex-wrap: wrap;
	}

	.layering-auto {
		min-block-size: 44px;
	}

	.animation-help {
		margin: 0;
	}

	.side-heading {
		margin: 8px 0 0;
	}

	.controls {
		display: grid;

		gap: 4px;

		margin-top: 8px;
	}

	.controls :is(h4, p) {
		margin: 0;
	}
	h4 {
		font-weight: 600;
	}
</style>
