<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { repository } from '../../lib/repository.ts';
	import { app, refreshBalance } from '../../lib/app.svelte.ts';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import PixelLabUsage from '../../studio/PixelLabUsage.svelte';
	import { checkDesktopUpdate, type DesktopBuild } from '../desktopUpdates.ts';
	import { invoke, selectDesktopRendererAbi, type DesktopRendererBuild } from '../native.ts';
	import { desktopDispatcherFailure } from '../studioWork.ts';

	let { disabled = false }: { disabled?: boolean } = $props();
	const uid = $props.id();
	let status = $state<
		'checkingAiAccess' | 'accessUnknown' | 'aiAccessOn' | 'aiAccessOff' | 'aiAccessUpdateRequired'
	>('checkingAiAccess');
	const displayStatus = $derived(
		$desktopDispatcherFailure === 'incompatible'
			? 'aiAccessUpdateRequired'
			: $desktopDispatcherFailure === 'disconnected' && status !== 'aiAccessUpdateRequired'
				? 'accessUnknown'
				: status
	);
	let opening = $state(false);
	let openFailed = $state(false);
	let releaseUrl = $state<string>();
	let checking = false;
	const lifetime = new AbortController();

	async function refresh() {
		if (checking) return;
		checking = true;
		try {
			const build = await invoke<DesktopRendererBuild & DesktopBuild>('desktop_build');
			if (build.brokerAvailable === false) {
				status = 'accessUnknown';
				return;
			}
			if (
				$desktopDispatcherFailure === 'incompatible' ||
				selectDesktopRendererAbi(build) === undefined ||
				typeof build.rendererGeneration !== 'string'
			) {
				const needsLink = status !== 'aiAccessUpdateRequired';
				status = 'aiAccessUpdateRequired';
				openFailed = false;
				if (needsLink) await findDesktopRelease(build);
				return;
			}
			releaseUrl = undefined;
			status = (await invoke<boolean>('desktop_enabled')) ? 'aiAccessOn' : 'aiAccessOff';
		} catch {
			status = 'accessUnknown';
		} finally {
			checking = false;
		}
	}

	async function findDesktopRelease(build: DesktopBuild) {
		try {
			const result = await checkDesktopUpdate(build, lifetime.signal);
			if (result.kind === 'available') releaseUrl = result.url;
		} catch {
			// The installation guide remains reachable when the release feed is unavailable.
		}
	}

	async function openSettings() {
		opening = true;
		openFailed = false;
		try {
			await invoke('desktop_show', { settings: true });
		} catch {
			openFailed = true;
		} finally {
			opening = false;
		}
	}

	onMount(() => {
		void refresh();
		if (app.key) void refreshBalance();
		return () => lifetime.abort();
	});
</script>

<svelte:window onfocus={refresh} />

<div class="access-status">
	<p class="bu-muted" id="{uid}-access" role="status">
		{text(displayStatus)}
	</p>
	{#if displayStatus === 'aiAccessUpdateRequired'}
		<SettingsItemButton
			data-setting="connect-ai-apps"
			aria-describedby="{uid}-access"
			onclick={() =>
				window.open(
					releaseUrl ?? `${repository}/blob/main/docs/user-guide.md#install-pixeldoll-desktop`,
					'_blank',
					'noopener,noreferrer'
				)}>{releaseUrl ? text('desktopUpdateDownload') : t('toolbar.userGuide')}</SettingsItemButton
		>
	{:else}
		<SettingsItemButton
			data-setting="connect-ai-apps"
			aria-describedby="{uid}-access"
			disabled={disabled || opening || status === 'checkingAiAccess'}
			onclick={openSettings}>{text('openAiSettings')}</SettingsItemButton
		>
	{/if}
	{#if openFailed && displayStatus !== 'aiAccessUpdateRequired'}<p role="alert">
			{text('openAiSettingsFailed')}
		</p>{/if}
</div>
{#if app.key}<PixelLabUsage detailed />{/if}

<style>
	.access-status {
		display: grid;
		gap: 0.5rem;
	}
	.access-status p {
		margin: 0;
	}
</style>
