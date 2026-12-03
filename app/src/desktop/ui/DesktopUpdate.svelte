<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { ExternalLink, RefreshCw } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import { errorMessage } from '../../lib/i18n.ts';
	import { displayNestedMessage } from '../../studio/nestedMessage.ts';
	import { prepareForUpdate, ui } from '../../studio/state.svelte.ts';
	import { settingsNavigation } from '../../studio/settingsNavigation.svelte.ts';
	import { fenceDesktopPageReload, invoke } from '../native.ts';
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
	let restarting = $state(false);
	let restartError = $state('');
	let pending: Promise<DesktopUpdateResult> | undefined;
	let poll: ReturnType<typeof setTimeout> | undefined;
	const lifetime = new AbortController();
	onMount(() => {
		void check(true);
		return () => {
			lifetime.abort();
			clearTimeout(poll);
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
					checking = false;
					return;
				}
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
		if (restarting || !build.rendererGeneration) return;
		restarting = true;
		restartError = '';
		let release: (() => Promise<unknown>) | undefined;
		let locked = false;
		try {
			release = await fenceDesktopPageReload();
			if (!release) throw 'update_busy';
			await prepareForUpdate(() => !lifetime.signal.aborted && !settingsNavigation.fromExport);
			if (lifetime.signal.aborted) return;
			ui.sheetBusy = locked = true;
			await invoke('desktop_restart_to_update', { rendererGeneration: build.rendererGeneration });
		} catch (error) {
			restartError =
				error === 'update_companion_running'
					? text('desktopUpdateCompanionRunning')
					: error === 'update_busy'
						? text('aiAccessWorkPending')
						: error === 'update_failed' || error === 'update_unavailable'
							? text('desktopRestartFailed')
							: displayNestedMessage(errorMessage(error));
		} finally {
			try {
				await release?.();
			} catch (error) {
				console.warn('PixelDoll could not release the desktop reload fence.', error);
			}
			if (locked) ui.sheetBusy = false;
			restarting = false;
		}
	}
</script>

{#if ready}
	<span role="status" class="bu-muted">{text('desktopUpdateAvailable', { version: ready })}</span>
	<SettingsItemButton aria-disabled={restarting || undefined} onclick={restart}>
		<RefreshCw size={18} aria-hidden="true" />
		{text(restarting ? 'desktopRestarting' : 'desktopRestartToUpdate')}
	</SettingsItemButton>
	{#if restartError}<span role="alert">{restartError}</span>{/if}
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
