<!-- The live views' actions. Touch shows a thumb cluster at the stage's lower right: the Attack stick with Jump, Fly,
     Sprint, Mount and Stow on an arc around it (config.ts MOTION.actions). A slot is empty while its action is not
     offered: Fly on a mount that cannot fly, Mount for a character that rides nothing, Stow without a held item. A mouse
     shows a compact icon bar there, with shortcut tooltips.
     Nothing here ever takes keyboard focus: Space (and W or Up in Side-scroller), V, Shift, E and F stay the stage's
     (gameAction.ts). Jump and Attack last while held; Fly, Sprint, Mount and Stow toggle. A press in the middle of a jump
     does nothing, without dimming the buttons on every jump.
     Each shows its press whichever input acts: touch, the mouse (a right press attacks) or the keyboard (`held`). -->
<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { gameAction } from '../../lib/input/gameAction.ts';
	import type { JoystickSnapshot } from '../../lib/input/joystick.ts';
	import StickControl from '../../lib/input/StickControl.svelte';
	import TouchActionButton from '../../lib/input/TouchActionButton.svelte';
	import { ArrowBigUp, Backpack, Bird, ChevronsRight, PawPrint, Sword } from '../icons.ts';
	import { actionArc, actionBox, CLUSTER_BOTTOM, scaledActions } from './actionArc.ts';
	import { MOTION } from './config.ts';

	let {
		touch,
		side,
		held,
		mounted,
		mountable = true,
		mountAttacks = false,
		sprinting,
		stowable,
		stowed,
		scale = 1,
		onattack,
		flying,
		onattackrelease,
		onstick,
		onjump,
		onjumprelease,
		onfly,
		onsprint,
		onmount,
		onstow
	}: {
		touch: boolean;
		/** Side-scroller, where W and Up jump too. */
		side: boolean;
		/** Attack, Jump and Shift held by any input, including the Move stick's lift and a right mouse press. */
		held: { attack: boolean; jump: boolean; shift: boolean };
		mounted: boolean;
		/** The character rides something (mount-link.ts ridesMount), so Mount shows; its slot stays empty otherwise. */
		mountable?: boolean;
		/** Attack is the mount's own now, so its button says so. */
		mountAttacks?: boolean;
		/** Whether Fly is on; null hides it, for a character set not to fly or a mount without a flight animation. */
		flying: boolean | null;
		/** The Sprint toggle's state (Shift sprints without it). */
		sprinting: boolean;
		/** A held item is equipped, so Stow shows; `stowed` is the shared Stow flag (R). */
		stowable: boolean;
		stowed: boolean;
		/** The touch cluster's uniform scale: below 1 on stages too short for it (actionArc.ts actionScale). */
		scale?: number;
		/** Attack held along the travel or facing: the desktop button, or the stick tapped by assistive technology. */
		onattack: () => void;
		onattackrelease: () => void;
		/** The touch Attack stick's every press, drag and release. */
		onstick: (snapshot: JoystickSnapshot, starting: boolean) => void;
		onjump: () => void;
		onjumprelease: () => void;
		onfly: () => void;
		onsprint: () => void;
		onmount: () => void;
		onstow: () => void;
	} = $props();
	const attack = $derived(t(mountAttacks ? 'liveViews.mountAttack' : 'liveViews.attack')),
		jump = $derived(t('liveViews.jump')),
		fly = $derived(t('liveViews.fly')),
		sprint = $derived(t('liveViews.sprint')),
		mount = $derived(t('liveViews.mount')),
		stow = $derived(t('liveViews.stow'));
	const actions = $derived(scaledActions(scale)),
		stick = $derived(actions.stick),
		radius = $derived(stick.base / 2),
		arc = $derived(actionArc(actions)),
		{ width, height } = $derived(actionBox(actions));
	/** A button's place in the cluster, measured from the cluster's lower right like the stick itself. */
	const place = ({ size, x, y }: { size: number; x: number; y: number }) =>
		`right: ${radius - x - size / 2}px; bottom: ${radius - y - size / 2}px;`;
</script>

{#if touch}
	<div
		class="game-touch"
		role="group"
		aria-label={t('liveViews.actions')}
		style:--cluster-w="{width}px"
		style:--cluster-h="{height}px"
		style:--cluster-bottom="{CLUSTER_BOTTOM}px"
	>
		<div class="stick-place">
			<StickControl
				label={attack}
				size={stick}
				deadZone={MOTION.joystick.deadZone}
				active={held.attack}
				onchange={onstick}
				onactivate={() => {
					onattack();
					onattackrelease();
				}}><Sword aria-hidden="true" /></StickControl
			>
		</div>
		<div class="button-place" style={place(arc.jump)}>
			<TouchActionButton
				label={jump}
				size={arc.jump.size}
				active={held.jump}
				onactivate={onjump}
				onrelease={onjumprelease}><ArrowBigUp aria-hidden="true" /></TouchActionButton
			>
		</div>
		{#if flying !== null}
			<div class="button-place" style={place(arc.fly)}>
				<TouchActionButton label={fly} size={arc.fly.size} pressed={flying} onactivate={onfly}
					><Bird aria-hidden="true" /></TouchActionButton
				>
			</div>
		{/if}
		<div class="button-place" style={place(arc.sprint)}>
			<TouchActionButton
				label={sprint}
				size={arc.sprint.size}
				pressed={sprinting}
				active={held.shift}
				onactivate={onsprint}><ChevronsRight aria-hidden="true" /></TouchActionButton
			>
		</div>
		{#if mountable}
			<div class="button-place" style={place(arc.mount)}>
				<TouchActionButton
					label={mount}
					size={arc.mount.size}
					pressed={mounted}
					onactivate={onmount}><PawPrint aria-hidden="true" /></TouchActionButton
				>
			</div>
		{/if}
		{#if stowable}
			<div class="button-place" style={place(arc.stow)}>
				<TouchActionButton label={stow} size={arc.stow.size} pressed={stowed} onactivate={onstow}
					><Backpack aria-hidden="true" /></TouchActionButton
				>
			</div>
		{/if}
	</div>
{:else}
	<div class="game-bar bu-floating" role="group" aria-label={t('liveViews.actions')}>
		<button
			type="button"
			class="bu-action"
			data-variant="quiet"
			aria-label={attack}
			data-trail="game.attack"
			data-active={held.attack ? '' : undefined}
			aria-keyshortcuts="E"
			title={t('liveViews.withShortcut', { action: attack, key: t('liveViews.attackKeys') })}
			{@attach gameAction(
				() => onattack(),
				() => onattackrelease()
			)}><Sword size={18} aria-hidden="true" /></button
		>
		<button
			type="button"
			class="bu-action"
			data-variant="quiet"
			aria-label={jump}
			data-trail="game.jump"
			data-active={held.jump ? '' : undefined}
			aria-keyshortcuts={side ? 'Space W ArrowUp' : 'Space'}
			title={t('liveViews.withShortcut', {
				action: jump,
				key: side ? t('liveViews.jumpKeysSide') : t('liveViews.spaceKey')
			})}
			{@attach gameAction(
				() => onjump(),
				() => onjumprelease()
			)}><ArrowBigUp size={18} aria-hidden="true" /></button
		>
		{#if flying !== null}
			<button
				type="button"
				class="bu-action"
				data-variant="quiet"
				aria-label={fly}
				data-trail="game.fly"
				aria-pressed={flying}
				aria-keyshortcuts="V"
				title={t('liveViews.withShortcut', { action: fly, key: 'V' })}
				{@attach gameAction(() => onfly())}><Bird size={18} aria-hidden="true" /></button
			>
		{/if}
		<button
			type="button"
			class="bu-action"
			data-variant="quiet"
			aria-label={sprint}
			data-trail="game.sprint"
			aria-pressed={sprinting}
			data-active={held.shift ? '' : undefined}
			aria-keyshortcuts="Shift"
			title={t('liveViews.withShortcut', { action: sprint, key: t('liveViews.shiftKey') })}
			{@attach gameAction(() => onsprint())}><ChevronsRight size={18} aria-hidden="true" /></button
		>
		{#if mountable}
			<button
				type="button"
				class="bu-action"
				data-variant="quiet"
				aria-label={mount}
				data-trail="game.mount"
				aria-pressed={mounted}
				aria-keyshortcuts="F"
				title={t('liveViews.withShortcut', { action: mount, key: 'F' })}
				{@attach gameAction(() => onmount())}><PawPrint size={18} aria-hidden="true" /></button
			>
		{/if}
		{#if stowable}
			<button
				type="button"
				class="bu-action"
				data-variant="quiet"
				aria-label={stow}
				data-trail="game.stow"
				aria-pressed={stowed}
				aria-keyshortcuts="R"
				title={t('liveViews.withShortcut', { action: stow, key: 'R' })}
				{@attach gameAction(() => onstow())}><Backpack size={18} aria-hidden="true" /></button
			>
		{/if}
	</div>
{/if}

<style>
	/* Both sit at the stage's lower right, beside the side panel, clear of the notch and home indicator. */
	.game-touch,
	.game-bar {
		position: fixed;
		z-index: 4;
		/* Right-aligned with the zoom controls at the top right (layout.css .scene-zoom), clear of the notch. */
		right: calc(var(--stage-right) + max(var(--edge), env(safe-area-inset-right)));
		bottom: calc(var(--stage-bottom, 0px) + max(12px, env(safe-area-inset-bottom)));
	}
	.game-touch {
		bottom: calc(
			var(--stage-bottom, 0px) + max(var(--cluster-bottom), env(safe-area-inset-bottom))
		);
		inline-size: var(--cluster-w);
		block-size: var(--cluster-h);
		/* The cluster's empty corners let presses through to the stage, so movement can start anywhere. */
		pointer-events: none;
	}
	.stick-place,
	.button-place {
		position: absolute;
		display: grid;
		pointer-events: auto;
	}
	.stick-place {
		right: 0;
		bottom: 0;
	}
	.game-bar {
		bottom: calc(var(--stage-bottom, 0px) + 16px);
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px;
	}
	.game-bar .bu-action {
		min-inline-size: 40px;
		min-block-size: 40px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.game-bar .bu-action:is(:global([data-pressed]), [data-active]) {
		scale: 0.94;
	}
</style>
