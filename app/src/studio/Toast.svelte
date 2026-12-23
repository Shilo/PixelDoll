<script lang="ts">
	import { desktopOffer } from './desktopOffer.svelte.ts';
	import { Notice } from '@shilo/bronze-ui/svelte';
	import { Cloud } from '@lucide/svelte';
	import { onDestroy, tick, untrack } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { studioInUse } from './audio.svelte.ts';
	import { ui, activateToast, dismissToast, pauseToasts, resumeToasts } from './state.svelte.ts';
	import { experience, experienceLayout } from './experience/state.svelte.ts';
	import { restoreTrigger } from './experience/focus.ts';
	import { updateNotice } from './updateNotice.svelte.ts';
	import PwaNotice from './PwaNotice.svelte';
	import { pwa } from '../lib/pwa.ts';
	import ToastNotice from './ToastNotice.svelte';
	import {
		snoozeCloudSyncReminder,
		stopCloudSyncReminders,
		storageWarning,
		storageWarningCopy
	} from './cloudSyncReminder.svelte.ts';
	import BackupNoticeActions from './BackupNoticeActions.svelte';

	let {
		cloudReminder = false,
		backingUp = $bindable(false)
	}: { cloudReminder?: boolean; backingUp?: boolean } = $props();
	let host = $state<HTMLDivElement>();
	let hidden = $state(document.hidden);
	let away = $state(!studioInUse());
	const showUpdate = $derived(updateNotice.visible && !updateNotice.aboutOpen);
	const toasts = $derived(
		ui.toasts.filter(
			(toast) =>
				(!toast.afterUpdate || !updateNotice.visible) &&
				(toast.tone === 'danger' || !ui.sheet || toast.sheet === ui.sheet)
		)
	);
	$effect(() => {
		void toasts;
		void showUpdate;
		void showCloudReminder;
		const dismiss = t('toast.dismiss');
		const remindLater = t('cloudSync.reminder.later');
		for (const button of host?.querySelectorAll('.bu-notice-dismiss') ?? []) {
			const reminder = button.closest('.cloud-reminder');
			button.setAttribute('aria-label', reminder ? remindLater : dismiss);
			if (reminder) button.setAttribute('title', remindLater);
		}
	});
	let focusFrom: HTMLElement | null = null;
	let hovered = $state(false),
		focused = $state(false);
	$effect(() => {
		const phase = updateNotice.phase;
		if (!updateNotice.visible || $pwa.reloading) return;
		if (updateNotice.aboutOpen || hovered || focused || away) {
			updateNotice.pause(phase);
			return;
		}
		// The clock survives sheet remounts. Only readiness or a new release starts a fresh window.
		const timer = setTimeout(() => updateNotice.expire(phase), updateNotice.delay(phase));
		return () => clearTimeout(timer);
	});
	function restoreNoticeFocus() {
		if (host?.contains(document.activeElement)) restoreTrigger(focusFrom);
	}
	function dismissCloudReminder(permanently: boolean) {
		restoreNoticeFocus();
		if (permanently) stopCloudSyncReminders();
		else snoozeCloudSyncReminder();
	}
	$effect(() => {
		// Another tab or window stops the countdown: an Undo noticed on return is still there.
		if (away) pauseToasts('away');
		else resumeToasts('away');
	});
	$effect(() => {
		// A notice can leave before pointerleave/focusout. The others and new ones must not inherit that pause.
		void toasts;
		hovered = !!host?.matches(':hover');
		focused = !!host?.contains(document.activeElement);
		if (!hovered) resumeToasts('pointer');
		if (!focused) resumeToasts('focus');
	});
	$effect.pre(() => {
		// A notice that is dismissed, used or replaced can take the keyboard with it.
		void toasts;
		if (!untrack(() => host)?.contains(document.activeElement)) return;
		void tick().then(() => {
			if (document.activeElement === document.body) restoreTrigger(focusFrom);
		});
	});
	let viewportWidth = $state(innerWidth),
		viewportHeight = $state(innerHeight);
	// Inside a sheet: under its header (title and close), centered over the sheet and above its bottom edge.
	let sheetBox = $state<{ top: number; left: number; right: number; bottom: number } | null>(null);
	$effect(() => {
		const dialog = host?.closest('dialog');
		if (!dialog) return void (sheetBox = null);
		const measure = () => {
			const box = dialog.getBoundingClientRect(),
				head = dialog.querySelector('.sheet-head')?.getBoundingClientRect();
			sheetBox = {
				top: Math.max(16, (head ?? box).bottom + 8),
				left: box.left,
				right: box.right,
				bottom: box.bottom
			};
		};
		measure();
		// The sheet slides in and resizes with its content; follow it.
		const observer = new ResizeObserver(measure);
		observer.observe(dialog);
		dialog.addEventListener('transitionend', measure);
		return () => {
			observer.disconnect();
			dialog.removeEventListener('transitionend', measure);
		};
	});
	// Under the top bar, centered over the stage column (the whole width over a sheet or in short landscape), at most
	// 420 px wide, and never down over the phone's equipment sheet or Preview's playback bar.
	const place = $derived.by(() => {
		if (sheetBox)
			return {
				top: sheetBox.top,
				center: (sheetBox.left + sheetBox.right) / 2,
				room: sheetBox.right - sheetBox.left - 32,
				height: Math.min(viewportHeight * 0.45, sheetBox.bottom - 12 - sheetBox.top)
			};
		const g = experienceLayout(viewportWidth, viewportHeight),
			studio = experience.screen !== 'characters',
			bottom = Math.min(
				studio && g.sheet ? g.sheetTop - 12 : g.h - 16,
				studio && !g.panelOnly && experience.mode === 'preview' ? g.playbackTop - 12 : Infinity
			);
		return {
			top: g.toastTop,
			center: (g.column.l + g.column.r) / 2,
			room: g.column.r - g.column.l - 2 * g.edge,
			height: Math.min(g.h * 0.45, bottom - g.toastTop)
		};
	});
	// In a very short window, wait for room to read the reminder and reach its choices without covering playback.
	const showCloudReminder = $derived(
		cloudReminder && !ui.toasts.length && !updateNotice.visible && !hidden && place.height >= 84
	);
	let cloudReminderScrolls = $state(false);
	$effect(() => {
		const region = host;
		const notice = showCloudReminder && region?.querySelector('.cloud-reminder');
		if (!region || !notice) return;
		const measure = () => (cloudReminderScrolls = region.scrollHeight > region.clientHeight);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(region);
		observer.observe(notice);
		return () => observer.disconnect();
	});
	onDestroy(() => {
		resumeToasts('pointer');
		resumeToasts('focus');
		resumeToasts('away');
	});
</script>

{#snippet cloudIndicator()}<Cloud size={20} />{/snippet}

<svelte:document
	onvisibilitychange={() => {
		hidden = document.hidden;
		away = !studioInUse();
	}}
/>
<svelte:window
	bind:innerWidth={viewportWidth}
	bind:innerHeight={viewportHeight}
	onfocus={() => (away = !studioInUse())}
	onblur={() => (away = !studioInUse())}
/>
{#if showUpdate || toasts.length || showCloudReminder}
	<div
		class="toast bu-toast-region"
		class:cloud-reminder-region={showCloudReminder}
		class:cloud-reminder-controls-only={showCloudReminder && !cloudReminderScrolls}
		data-placement="top"
		style:--bu-toast-top={sheetBox
			? `${place.top}px`
			: `calc(${place.top}px + var(--scene-viewport-top, 0px))`}
		style:--bu-toast-center="{place.center}px"
		style:--bu-toast-room="{place.room}px"
		style:--bu-toast-height="{Math.max(44, place.height)}px"
		bind:this={host}
		role="presentation"
		onpointerenter={() => {
			hovered = true;
			pauseToasts('pointer');
		}}
		onpointerleave={() => {
			hovered = false;
			resumeToasts('pointer');
		}}
		onfocusin={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node))
				focusFrom = e.relatedTarget as HTMLElement | null;
			focused = true;
			pauseToasts('focus');
		}}
		onfocusout={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node)) {
				focused = false;
				resumeToasts('focus');
			}
		}}
	>
		{#each toasts as toast (toast.kind)}
			<ToastNotice
				{toast}
				onactivate={() => activateToast(toast.id)}
				ondismiss={() => dismissToast(toast.id)}
			/>
		{/each}
		{#if showUpdate}<PwaNotice ondismiss={restoreNoticeFocus} />{/if}
		{#if showCloudReminder}
			<Notice
				class="bu-toast cloud-reminder"
				tone={storageWarning() ? 'warning' : 'info'}
				indicator={cloudIndicator}
				ondismiss={() => dismissCloudReminder(false)}
			>
				<span class="cloud-reminder-message" role="status"
					>{t(
						!storageWarning()
							? 'cloudSync.reminder.body'
							: storageWarningCopy() === 'keep'
								? 'cloudSync.reminder.claudeBrowserKeep'
								: storageWarningCopy() === 'newWork'
									? 'cloudSync.reminder.claudeBrowserNewWork'
									: storageWarningCopy() === 'looks'
										? 'cloudSync.reminder.claudeBrowserLooks'
										: desktopOffer()
											? 'cloudSync.reminder.claudeBrowserDesktop'
											: 'cloudSync.reminder.claudeBrowser'
					)}</span
				>
				<BackupNoticeActions
					bind:pending={backingUp}
					atRisk={storageWarning()}
					onstop={() => dismissCloudReminder(true)}
				/>
			</Notice>
		{/if}
	</div>
{/if}

<style>
	.cloud-reminder-controls-only,
	:global(.studio-app:has(.scene-zoom)) .cloud-reminder-region {
		pointer-events: none;
	}
	.cloud-reminder-controls-only :global(button),
	:global(.studio-app:has(.scene-zoom)) .cloud-reminder-region :global(button) {
		pointer-events: auto;
	}
	.toast:has(:global(.backup-notice-actions)) {
		inline-size: min(var(--bu-toast-max, 420px), var(--bu-toast-room));
	}
	.toast :global(.bu-toast.cloud-reminder) {
		align-items: flex-start;
	}
	.toast :global(.bu-toast.cloud-reminder > .bu-notice-dismiss) {
		position: absolute;
		inset-block-start: var(--bu-space-1);
		inset-inline-end: var(--bu-space-1);
		margin: 0;
	}
	.cloud-reminder-message {
		display: flow-root;
	}
	.cloud-reminder-message::before {
		content: '';
		float: inline-end;
		inline-size: 44px;
		block-size: 36px;
	}
	.toast :global(.bu-toast.cloud-reminder > .bu-notice-dismiss) {
		min-inline-size: 44px;
		min-block-size: 44px;
	}
	/* The zoom toolbar shares the reminder's top-right corner on short or narrow screens. */
	:global(.studio-app:has(.scene-zoom))
		.toast
		:global(.bu-toast.cloud-reminder > .bu-notice-dismiss) {
		inset-block: auto var(--bu-space-3);
		inset-inline-end: var(--bu-space-3);
	}
	:global(.studio-app:has(.scene-zoom)) .cloud-reminder-message::before {
		display: none;
	}
	:global(.studio-app:has(.scene-zoom)) .toast :global(.cloud-reminder .backup-notice-actions) {
		margin-inline-end: 44px;
	}
	@media (max-width: 420px) {
		.toast :global(.bu-toast.cloud-reminder) {
			gap: var(--bu-space-2);
			padding-inline: var(--bu-space-3);
		}
	}
</style>
