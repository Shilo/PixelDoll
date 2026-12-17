<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { onMount } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { ExternalLink, RefreshCw } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { invoke, listenDesktop } from '../native.ts';
	import { desktopRestarting } from '../restartUpdate.ts';
	import {
		checkDesktopUpdate,
		type DesktopBuild,
		type DesktopUpdateResult
	} from '../desktopUpdates.ts';

	let { build }: { build: DesktopBuild } = $props();
	let status = $state<'current' | 'unavailable' | 'failed'>();
	let checking = $state(false);
	let update = $state<{ version: string; url: string }>();
	let ready = $state<string>();
	let authorizingRestart = $state(false);
	const restarting = $derived(authorizingRestart || $desktopRestarting);
	let restartFailed = $state(false);
	let pending: Promise<DesktopUpdateResult> | undefined;
	let poll: ReturnType<typeof setTimeout> | undefined;
	const lifetime = new AbortController();
	onMount(() => {
		void check(true);
		const subscription = build.nativeUpdater
			? listenDesktop('pixeldoll-native-update-status', () => {
					if (!checking) void check(true);
				}).catch((error) => console.warn('PixelDoll could not listen for desktop updates.', error))
			: undefined;
		return () => {
			lifetime.abort();
			clearTimeout(poll);
			void subscription?.then((unlisten) => unlisten?.());
		};
	});

	async function check(quiet = false, continuing = false) {
		if (build.nativeUpdater) {
			if (checking && !continuing) return;
			clearTimeout(poll);
			checking = !quiet;
			if (!quiet) status = undefined;
			try {
				const result = await invoke<
					{ kind: 'ready'; version: string } | { kind: 'checking' | NonNullable<typeof status> }
				>('desktop_native_update', { retry: !quiet && !continuing });
				if (lifetime.signal.aborted) return;
				if (result.kind === 'checking') {
					clearTimeout(poll);
					poll = setTimeout(() => void check(quiet, true), 1000);
					return;
				}
				if (result.kind === 'ready') {
					ready = result.version;
					update = undefined;
					checking = false;
					return;
				}
				ready = undefined;
				if (result.kind === 'current') {
					if (!quiet) status = result.kind;
					checking = false;
					return;
				}
			} catch (error) {
				console.warn('PixelDoll native update status is unavailable.', error);
			}
			checking = false;
			if (lifetime.signal.aborted) return;
		}
		if (checking) return;
		if (!quiet) {
			checking = true;
			update = undefined;
			status = undefined;
		}
		try {
			const result = await (pending ??= checkDesktopUpdate(build, lifetime.signal));
			if (lifetime.signal.aborted) return;
			if (result.kind === 'available') update = result;
			else if (!quiet) status = result.kind;
		} catch {
			if (!quiet && !lifetime.signal.aborted) status = 'failed';
		} finally {
			pending = undefined;
			if (!quiet) checking = false;
		}
	}

	function openRelease() {
		if (update) window.open(update.url, '_blank', 'noopener,noreferrer');
	}

	async function restart() {
		if (restarting) return;
		authorizingRestart = true;
		restartFailed = false;
		try {
			// The shell rechecks the staged update, then asks this window to save and restart.
			await invoke('desktop_authorize_update_restart');
		} catch (error) {
			restartFailed = true;
			if (error === 'update_changed' || error === 'update_unavailable') await check(true);
		} finally {
			authorizingRestart = false;
		}
	}
</script>

{#if ready}
	<span role="status" class="bu-muted"
		>{t('desktop.desktopUpdateAvailable', { version: ready })}</span
	>
	<SettingsItemButton aria-disabled={restarting || undefined} onclick={restart}>
		{#if restarting}<Ring size={18} />{:else}<RefreshCw size={18} aria-hidden="true" />{/if}
		{t(restarting ? 'desktop.desktopRestarting' : 'desktop.desktopRestartToUpdate')}
	</SettingsItemButton>
	{#if restartFailed}<span role="alert">{t('desktop.desktopRestartFailed')}</span>{/if}
{:else}
	<SettingsItemButton aria-disabled={checking || undefined} onclick={() => check()}>
		{#if checking}<Ring size={18} />{:else}<RefreshCw size={18} aria-hidden="true" />{/if}
		{t(checking ? 'desktop.desktopCheckingForUpdates' : 'desktop.desktopCheckForUpdates')}
	</SettingsItemButton>
	<span role="status" class={['bu-muted', { sr: !update && !status }]}>
		{#if update}
			{t('desktop.desktopUpdateAvailable', { version: update.version })}
		{:else if status === 'current'}
			{t('versionRow.upToDate')}
		{:else if status === 'unavailable'}
			{t('desktop.desktopUpdateUnavailable')}
		{:else if status === 'failed'}
			{t('versionRow.updateFailed')}
		{/if}
	</span>
	{#if update}
		<SettingsItemButton onclick={openRelease}>
			<ExternalLink size={18} aria-hidden="true" />
			{t('desktop.desktopUpdateDownload')}
		</SettingsItemButton>
	{/if}
{/if}
