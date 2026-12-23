<script lang="ts">
	import SurfaceHeader from './SurfaceHeader.svelte';
	import { t } from 'whisper-i18n/svelte';
	import { ExternalLink } from './icons.ts';
	import { onMount, tick } from 'svelte';
	import {
		pwa,
		startPwa,
		setPwaActions,
		applyUpdate,
		retryUpdateReload,
		prepareUpdateInNewTab,
		installApp
	} from '../lib/pwa.ts';
	import { errorMessage } from '../lib/i18n.ts';
	import { displayPwaError } from './pwaText.ts';
	import { displayNestedMessage } from './nestedMessage.ts';
	import { message, type Message } from '../lib/message.ts';
	import { prepareForUpdate, updateBlocked } from './state.svelte.ts';
	import { updateNotice } from './updateNotice.svelte.ts';
	import { settingsNavigation } from './settingsNavigation.svelte.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { openingTrigger, restoreTrigger } from './experience/focus.ts';
	import { app } from '../lib/app.svelte.ts';
	import { isHostedDesktop } from '../lib/renderer.ts';
	import {
		openStartupUpdateWindow,
		claimStartupUpdate,
		assertStartupUpdate,
		markStartupUpdateReload,
		StartupUpdateCancelled
	} from '../lib/startup-update.ts';

	let dialog: HTMLDialogElement;
	let mode = $state<'update' | 'install' | null>(null);
	let reloadOnly = $state(false);
	let busy = $state(false),
		error = $state<Message | string>('');
	let reloadStalled = $state(false);
	let installWarning = $state<HTMLParagraphElement>();
	let updateUrl = $state(''),
		updateLink = $state<HTMLAnchorElement>();
	let from: HTMLElement | null = null;
	let prepareDesktopRecovery = prepareForUpdate;
	const ios =
		/iPad|iPhone|iPod/.test(navigator.userAgent) ||
		(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	async function show(next: 'update' | 'install', source?: 'about') {
		if (busy || mode) return;
		from = next === 'update' ? openingTrigger() : (document.activeElement as HTMLElement | null);
		if (next === 'install' && from?.closest('#experience-options'))
			from = document.querySelector('[popovertarget="experience-options"]');
		document
			.querySelectorAll<HTMLElement>('[popover]:popover-open')
			.forEach((el) => el.hidePopover());
		error = '';
		updateUrl = '';
		mode = next;
		await tick();
		if (mode !== next) return;
		dialog.showModal();
		// Start on the title unless a failed install opened this recovery view.
		if (next === 'install' && installWarning) installWarning.focus();
		else dialog.querySelector<HTMLElement>('.sheet-title')?.focus({ preventScroll: true });
		if (next === 'update') {
			reloadOnly = $pwa.reloadOnly;
			const allowAbout = () =>
				source === 'about' && updateNotice.aboutOpen && !settingsNavigation.fromExport;
			if (isHostedDesktop()) prepareDesktopRecovery = () => prepareForUpdate(allowAbout);
			const reason = updateBlocked(allowAbout);
			if (reason) {
				error = reason;
				return;
			}
			if (!$pwa.ready && !reloadOnly) {
				error = message('pwaRuntime.stillDownloading');
				return;
			}
			busy = true;
			try {
				await applyUpdate(() => prepareForUpdate(allowAbout));
			} catch (e) {
				error = errorMessage(e);
				busy = false;
			}
		}
	}
	function close() {
		if (busy) return;
		dialog.close();
		mode = null;
		if (isHostedDesktop()) prepareDesktopRecovery = prepareForUpdate;
		restoreTrigger(from);
	}
	$effect(() => (mode ? claimSheetExit({ alert: true, close }) : undefined));
	$effect(() => {
		if (!$pwa.reloading) {
			reloadStalled = false;
			return;
		}
		// A slow or cancelled browser navigation can leave the old page alive indefinitely.
		const timer = setTimeout(() => (reloadStalled = true), 15_000);
		return () => clearTimeout(timer);
	});
	function focusReload(button: HTMLButtonElement) {
		// Tab can leave focus on the body while every modal control is disabled.
		button.focus({ preventScroll: true });
	}
	function retryReload() {
		error = '';
		try {
			retryUpdateReload();
		} catch (cause) {
			// Keep the old page locked: the previous navigation can still finish.
			error = errorMessage(cause);
		}
	}
	async function updateInNewTab() {
		if (busy || !$pwa.ready) return;
		busy = true;
		error = '';
		try {
			if (isHostedDesktop()) {
				await applyUpdate(prepareDesktopRecovery, undefined, 'fresh-navigation');
				return;
			}
			const url = await prepareUpdateInNewTab();
			// Some browsers expire the click permission while preparing the release. Offer a direct link in that case.
			const tab = navigator.userActivation?.isActive === false ? null : window.open(url, '_blank');
			busy = false;
			if (tab) {
				tab.opener = null;
				close();
			} else {
				updateUrl = url;
				await tick();
				updateLink?.focus();
			}
		} catch (e) {
			error = errorMessage(e);
			busy = false;
		}
	}
	async function install() {
		const installed = await installApp();
		if (mode !== 'install') return;
		if (installed) close();
		else if ($pwa.installError) {
			await tick();
			if (mode === 'install') installWarning?.focus();
		}
	}
	function validateAutomatic() {
		assertStartupUpdate();
		if (mode || (app.key && !app.remembered) || updateBlocked()) throw new StartupUpdateCancelled();
	}
	$effect(() => {
		if (
			!import.meta.env.PROD ||
			!$pwa.available ||
			!$pwa.ready ||
			mode ||
			(app.key && !app.remembered) ||
			updateBlocked()
		)
			return;
		if (!claimStartupUpdate()) return;
		let committed = false;
		void applyUpdate(prepareForUpdate, {
			validate: validateAutomatic,
			beforeReload: () => {
				validateAutomatic();
				markStartupUpdateReload();
				dialog.showModal();
				mode = 'update';
				busy = true;
				committed = true;
			}
		}).catch((cause) => {
			if (cause instanceof StartupUpdateCancelled) return;
			const reason = errorMessage(cause);
			if (committed) {
				error = reason;
				busy = false;
			} else
				pwa.update((s) => ({
					...s,
					error: message('pwaRuntime.automaticPaused', { reason })
				}));
		});
	});
	onMount(() => {
		if (import.meta.env.PROD) openStartupUpdateWindow();
		const stop = startPwa();
		const off = setPwaActions(
			(source) => {
				void show('update', source);
			},
			() => {
				void show('install');
			}
		);
		// With Close disabled, native Tab can focus BODY outside the modal. Shield global Studio shortcuts there too.
		const shield = (event: Event) => {
			if (dialog.open && (!(event.target instanceof Node) || !dialog.contains(event.target))) {
				event.stopImmediatePropagation();
				if (event.cancelable) event.preventDefault();
			}
		};
		window.addEventListener('keydown', shield, true);
		window.addEventListener('wheel', shield, { capture: true, passive: false });
		return () => {
			window.removeEventListener('keydown', shield, true);
			window.removeEventListener('wheel', shield, true);
			off();
			stop();
		};
	});
</script>

<dialog
	bind:this={dialog}
	class="sheet center pwa-dialog"
	aria-labelledby="pwa-dialog-title"
	aria-describedby="pwa-dialog-description"
	onkeydown={(e) => e.stopPropagation()}
	onwheel={(e) => e.stopPropagation()}
	oncancel={(e) => {
		e.preventDefault();
		close();
	}}
>
	{#if mode}
		<SurfaceHeader
			title={mode === 'install'
				? t('pwaRuntime.webAppInstallHelp')
				: busy
					? t('pwaRuntime.updatingPixelDoll')
					: updateUrl
						? t('pwaRuntime.updateReady')
						: t('pwaRuntime.updatePaused')}
			titleId="pwa-dialog-title"
			locked={busy}
			onclose={close}
		/>
		<div class="sheet-body" id="pwa-dialog-description">
			{#if mode === 'install'}
				{#if $pwa.installable || $pwa.installing}
					<p>{t('pwaRuntime.yourBrowserIsReadyToInstallPixelDoll')}</p>
					<button
						class="bu-action"
						data-variant="primary"
						disabled={$pwa.installing}
						onclick={install}>{t('pwaRuntime.installWebApp')}</button
					>
				{/if}
				{#if $pwa.installError}<p role="alert" tabindex="-1" bind:this={installWarning}>
						{displayNestedMessage($pwa.installError)}
					</p>{/if}
				{#if !$pwa.installable && !$pwa.installing && !$pwa.installed}
					<p>
						{t('pwaRuntime.aBrowserInstallPromptIsnTAvailable')}
					</p>
					{#if ios}<p>
							{t('pwaRuntime.onIPhoneOrIPadOpenPixelDollIn')}
						</p>
					{:else}<p>
							{t('pwaRuntime.ifYourBrowserOffersInstallAppAdd')}
						</p>{/if}
				{/if}
				<p>
					{t('pwaRuntime.savedCharactersDressingRecoloringDeviceImportAnd')}
				</p>
				<p role="status">
					{$pwa.offlineReady
						? t('pwaRuntime.appFilesAreReadyForOfflineLaunches')
						: $pwa.reloadOnly
							? t('pwaRuntime.offlineLaunchNeedsConnection')
							: t('pwaRuntime.offlineFilesAreNotReadyYetKeep')}
				</p>
				{#if $pwa.error && !$pwa.reloadOnly}<p role="status">{displayPwaError($pwa.error)}</p>{/if}
			{:else if updateUrl}
				<p role="status">{t('pwaRuntime.openTheUpdatedAppInANew')}</p>
				<a
					bind:this={updateLink}
					class="bu-action"
					data-variant="primary"
					href={updateUrl}
					target="_blank"
					rel="noopener"
					onclick={close}
					>{t('pwaRuntime.openUpdatedApp')}<ExternalLink size={16} aria-hidden="true" /></a
				>
			{:else if error && !reloadStalled}
				<p role="alert">{displayNestedMessage(error)}</p>
				{#if !reloadOnly}
					{#if !isHostedDesktop()}
						<p>{t('pwaRuntime.updateNowOpensTheVerifiedVersionIn')}</p>
					{/if}
					<button
						type="button"
						class="bu-action"
						data-variant="primary"
						disabled={!$pwa.ready}
						onclick={updateInNewTab}>{t('pwaRuntime.updateNow')}</button
					>
				{/if}
			{:else}
				<p role="status">
					{reloadStalled
						? t('pwaNotice.reloadToUpdate')
						: $pwa.reloading
							? t('pwaNotice.readyToUpdateReloading')
							: t('pwaRuntime.preparingTheUpdateKeepThisTabOpen')}
				</p>
				{#if reloadStalled}
					{#if error}<p role="alert">{displayNestedMessage(error)}</p>{/if}
					<button
						{@attach focusReload}
						type="button"
						class="bu-action"
						data-variant="primary"
						onclick={retryReload}>{t('common.reload')}</button
					>
				{/if}
			{/if}
		</div>
	{/if}
</dialog>

<style>
	.pwa-dialog {
		max-width: min(32rem, calc(100vw - 32px));
	}
	.pwa-dialog .sheet-body {
		display: grid;
		gap: 12px;
	}
	.pwa-dialog p {
		margin: 0;
	}
</style>
