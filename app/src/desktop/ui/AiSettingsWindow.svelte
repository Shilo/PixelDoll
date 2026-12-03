<script lang="ts">
	import { onMount } from 'svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { invoke, listenDesktop } from '../native.ts';
	import ConnectAiApps from './ConnectAiApps.svelte';

	let updateVersion = $state<string>();
	let checking = $state(false);
	let failed = $state(false);

	async function updateStatus() {
		const status = await invoke<{ kind: string; version?: string }>('desktop_native_update', {
			retry: false
		});
		updateVersion = status.kind === 'ready' ? status.version : undefined;
	}

	function refreshStatus() {
		void updateStatus().catch((error) =>
			console.warn('PixelDoll desktop update status is unavailable.', error)
		);
	}

	onMount(() => {
		const subscription = listenDesktop(
			'pixeldoll-native-update-status',
			refreshStatus,
			'ai-settings'
		).catch((error) => console.warn('PixelDoll could not listen for desktop updates.', error));
		void subscription.then(refreshStatus);
		return () => {
			void subscription.then((unlisten) => unlisten?.());
		};
	});

	async function restart() {
		if (checking) return;
		checking = true;
		failed = false;
		try {
			await invoke('desktop_authorize_update_restart');
		} catch (error) {
			failed = true;
			if (error === 'update_changed' || error === 'update_unavailable') await updateStatus();
		} finally {
			checking = false;
		}
	}
</script>

<svelte:window onfocus={refreshStatus} />

<main>
	<h1>{text('aiApps')}</h1>
	{#if updateVersion}
		<p role="status">{text('desktopUpdateAvailable', { version: updateVersion })}</p>
		<SettingsItemButton disabled={checking} onclick={restart}>
			{text(checking ? 'desktopCheckingForUpdates' : 'desktopRestartToUpdate')}
		</SettingsItemButton>
	{/if}
	{#if failed}<p role="alert">{text('desktopRestartFailed')}</p>{/if}
	<ConnectAiApps standalone />
</main>

<style>
	main {
		display: grid;
		gap: 1.25rem;
		max-inline-size: 38rem;
		margin-inline: auto;
		padding: clamp(1rem, 4vw, 1.5rem);
		overflow-wrap: anywhere;
	}
</style>
