<script lang="ts">
	import { onMount } from 'svelte';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import SettingsItemButton from '../../studio/SettingsItemButton.svelte';
	import { DESKTOP_RENDERER_ABI, invoke } from '../native.ts';

	let { disabled = false }: { disabled?: boolean } = $props();
	const uid = $props.id();
	let status = $state<
		'checkingAiAccess' | 'accessUnknown' | 'aiAccessOn' | 'aiAccessOff' | 'aiAccessUpdateRequired'
	>('checkingAiAccess');
	let opening = $state(false);
	let openFailed = $state(false);
	let checking = false;

	async function refresh() {
		if (checking) return;
		checking = true;
		try {
			const build = await invoke<{ rendererAbi?: number }>('desktop_build');
			if (build?.rendererAbi !== DESKTOP_RENDERER_ABI) {
				status = 'aiAccessUpdateRequired';
				openFailed = false;
				return;
			}
			status = (await invoke<boolean>('desktop_enabled')) ? 'aiAccessOn' : 'aiAccessOff';
		} catch {
			status = 'accessUnknown';
		} finally {
			checking = false;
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

	onMount(() => void refresh());
</script>

<svelte:window onfocus={refresh} />

<div class="access-status">
	<p class="bu-muted" id="{uid}-access" role="status">
		{text(status)}
	</p>
	<SettingsItemButton
		data-setting="connect-ai-apps"
		aria-describedby="{uid}-access"
		disabled={disabled ||
			opening ||
			status === 'checkingAiAccess' ||
			status === 'aiAccessUpdateRequired'}
		onclick={openSettings}>{text('openAiSettings')}</SettingsItemButton
	>
	{#if openFailed && status !== 'aiAccessUpdateRequired'}<p role="alert">
			{text('openAiSettingsFailed')}
		</p>{/if}
</div>

<style>
	.access-status {
		display: grid;
		gap: 0.5rem;
	}
	.access-status p {
		margin: 0;
	}
</style>
