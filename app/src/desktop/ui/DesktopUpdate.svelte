<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { ExternalLink, RefreshCw } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import { invoke, listenDesktop, type DesktopRendererBuild } from '../native.ts';
	import {
		checkDesktopUpdate,
		type DesktopBuild,
		type DesktopUpdateResult
	} from '../desktopUpdates.ts';

	let { build }: { build: DesktopBuild & DesktopRendererBuild } = $props();
	// Newer shells restart from here; older ones only offer it in their separate settings window.
	const hosted = $derived(build.rendererFeatures?.includes('hosted-ai-settings') === true);
	let status = $state<'current' | 'unavailable' | 'failed'>();
	let checking = $state(false);
	let update = $state<{ version: string; url: string }>();
	let ready = $state<string>();
	let settingsError = $state(false);
	let restarting = $state(false);
	let restartFailed = $state(false);
	let pending: Promise<DesktopUpdateResult> | undefined;
	let poll: ReturnType<typeof setTimeout> | undefined;
	const lifetime = new AbortController();
	onMount(() => {
		void check(true);
		const subscription = hosted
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
		restarting = true;
		restartFailed = false;
		try {
			// The shell rechecks the staged update, then asks this window to save and restart.
			await invoke('desktop_authorize_update_restart');
		} catch (error) {
			restartFailed = true;
			if (error === 'update_changed' || error === 'update_unavailable') await check(true);
		} finally {
			restarting = false;
		}
	}

	async function openUpdateSettings() {
		settingsError = false;
		try {
			await invoke('desktop_show', { settings: true });
		} catch {
			settingsError = true;
		}
	}
</script>

{#if ready}
	<span role="status" class="bu-muted">{text('desktopUpdateAvailable', { version: ready })}</span>
	{#if hosted}
		<SettingsItemButton aria-disabled={restarting || undefined} onclick={restart}>
			<RefreshCw size={18} aria-hidden="true" />
			{text(restarting ? 'desktopCheckingForUpdates' : 'desktopRestartToUpdate')}
		</SettingsItemButton>
		{#if restartFailed}<span role="alert">{text('desktopRestartFailed')}</span>{/if}
	{:else}
		<SettingsItemButton onclick={openUpdateSettings}>
			<RefreshCw size={18} aria-hidden="true" />
			{text('desktopOpenUpdateSettings')}
		</SettingsItemButton>
		{#if settingsError}<span role="alert">{text('openAiSettingsFailed')}</span>{/if}
	{/if}
{:else}
	<SettingsItemButton aria-disabled={checking || undefined} onclick={() => check()}>
		<RefreshCw size={18} aria-hidden="true" />
		{text(checking ? 'desktopCheckingForUpdates' : 'desktopCheckForUpdates')}
	</SettingsItemButton>
	<span role="status" class={['bu-muted', { sr: !update && !status }]}>
		{#if update}
			{text('desktopUpdateAvailable', { version: update.version })}
		{:else if status === 'current'}
			{t('versionRow.upToDate')}
		{:else if status === 'unavailable'}
			{text('desktopUpdateUnavailable')}
		{:else if status === 'failed'}
			{t('versionRow.updateFailed')}
		{/if}
	</span>
	{#if update}
		<SettingsItemButton onclick={openRelease}>
			<ExternalLink size={18} aria-hidden="true" />
			{text('desktopUpdateDownload')}
		</SettingsItemButton>
	{/if}
{/if}
