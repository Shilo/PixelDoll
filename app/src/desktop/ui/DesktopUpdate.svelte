<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { ExternalLink, RefreshCw } from '../../studio/icons.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import {
		checkDesktopUpdate,
		type DesktopBuild,
		type DesktopUpdateResult
	} from '../desktopUpdates.ts';

	let { build }: { build: DesktopBuild } = $props();
	let status = $state<'current' | 'unavailable' | 'failed'>();
	let checking = $state(false);
	let update = $state<{ version: string; url: string }>();
	let pending: Promise<DesktopUpdateResult> | undefined;
	const lifetime = new AbortController();
	onMount(() => {
		void check(true);
		return () => lifetime.abort();
	});

	async function check(quiet = false) {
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
</script>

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
