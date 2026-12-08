<script lang="ts">
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import { repository } from '../lib/repository.ts';
	import { browserDesktopPlatforms, desktopRelease } from '../lib/desktopReleases.ts';
	import { browserModelContext, browserToolsEnabled } from '../lib/renderer.ts';
	import Help from './Help.svelte';
	import PromptLine from './PromptLine.svelte';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import { Download, ExternalLink } from './icons.ts';

	let { disabled = false }: { disabled?: boolean } = $props();
	const uid = $props.id();

	let registered = $state(0);
	let enabled = $state(browserToolsEnabled());
	let failed = $state(false);
	let saving = $state(false);
	let installUrl = $state<string>();
	const supported = !!browserModelContext();

	onMount(() => {
		const controller = new AbortController();
		void desktopRelease(browserDesktopPlatforms(navigator), controller.signal)
			.then((release) => {
				if (!controller.signal.aborted) installUrl = release?.url;
			})
			.catch((error) => {
				if (!controller.signal.aborted)
					console.warn('PixelDoll could not load the desktop download.', error);
			});
		const update = () => {
			registered = Number(document.documentElement.dataset.webmcp) || 0;
			enabled = browserToolsEnabled();
			failed = ['unavailable', '0'].includes(document.documentElement.dataset.webmcp ?? '');
		};
		const observer = new MutationObserver(update);
		observer.observe(document.documentElement, { attributeFilter: ['data-webmcp'] });
		update();
		return () => {
			controller.abort();
			observer.disconnect();
		};
	});

	async function changeTools(next: boolean) {
		saving = true;
		failed = false;
		try {
			const { setBrowserToolsEnabled } = await import('./browserAiApps.ts');
			await setBrowserToolsEnabled(next);
		} catch {
			failed = true;
		} finally {
			enabled = browserToolsEnabled();
			saving = false;
		}
	}
</script>

<div class="ai-apps">
	<div class="intro">
		<p class="bu-muted" id="{uid}-desktop">{t('aiApps.desktop')}</p>
		<Help title={t('aiApps.title')} text={t('aiApps.help')} iconOnly />
	</div>
	{#if installUrl}
		<SettingsItemButton
			data-setting="connect-ai-apps"
			aria-describedby="{uid}-desktop {uid}-library {uid}-external"
			{disabled}
			onclick={() => window.open(installUrl, '_blank', 'noopener,noreferrer')}
		>
			<Download size={18} aria-hidden="true" />
			<span class="row-name">{t('aiApps.install')}</span>
			<ExternalLink size={16} aria-hidden="true" />
		</SettingsItemButton>
		<span id="{uid}-external" hidden>{t('noticeLink.opensInANewTab')}</span>
		<p class="bu-muted small" id="{uid}-library">{t('aiApps.library')}</p>
	{/if}
	<div class="browser-tools">
		{#if supported}
			<SettingsItemToggle
				setting="browser-ai-tools"
				checked={enabled}
				disabled={disabled || saving}
				aria-describedby="{uid}-browser"
				onchange={(event) => void changeTools(event.currentTarget.checked)}
			>
				<strong>{t('aiApps.browserTools')}</strong>
			</SettingsItemToggle>
			<p class="bu-muted" id="{uid}-browser">{t('aiApps.browserConsent')}</p>
			{#if enabled && registered}
				<p role="status">{t('aiApps.tab', { count: registered })}</p>
				<div class="first-prompt">
					<p class="small">{t('aiApps.firstPrompt')}</p>
					<PromptLine text={t('aiApps.prompt')} />
				</div>
			{:else if failed}
				<p role="status">{t('aiApps.browserFailed')}</p>
			{/if}
		{:else}
			<p class="small">{t('aiApps.browserSetup')}</p>
			<p class="small flag">{t('aiApps.browserFlag')}</p>
			<a
				class="small"
				href={`${repository}/blob/main/docs/agent-integration.md#use-ai-with-a-browser-tab`}
				target="_blank"
				rel="noopener noreferrer">{t('aiApps.browserExperimental')}</a
			>
		{/if}
	</div>
</div>

<style>
	.ai-apps,
	.browser-tools,
	.first-prompt {
		display: grid;
		gap: 8px;
	}
	.ai-apps {
		gap: 12px;
	}
	.ai-apps p {
		margin: 0;
	}
	.intro {
		display: flex;
		align-items: start;
		gap: 4px;
	}
	.intro p {
		flex: 1;
	}
	.first-prompt {
		margin-top: 8px;
	}
	.first-prompt > p {
		font-weight: 600;
	}
	.flag {
		overflow-wrap: anywhere;
	}
</style>
