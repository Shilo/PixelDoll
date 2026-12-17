<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import { onMount, tick } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { repository } from '../lib/repository.ts';
	import {
		browserDesktopPlatforms,
		desktopOs,
		desktopRelease,
		type DesktopRelease
	} from '../lib/desktopReleases.ts';
	import { browserModelContext, browserToolsEnabled } from '../lib/renderer.ts';
	import Help from './Help.svelte';
	import PromptLine from './PromptLine.svelte';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import { Download, Monitor, RotateCcw } from './icons.ts';

	let { disabled = false }: { disabled?: boolean } = $props();
	const uid = $props.id();

	/** The app opens or comes to the front for any pixeldoll:// link other than a sign-in's return. */
	const OPEN_LINK = 'pixeldoll://open';
	const installHelp = `${repository}/blob/main/docs/user-guide.md#install-pixeldoll-desktop`;
	const os = desktopOs(browserDesktopPlatforms(navigator));
	const downloadLabel = {
		windows: 'aiApps.downloadWindows',
		mac: 'aiApps.downloadMac',
		linux: 'aiApps.downloadLinux'
	} as const;

	let registered = $state(0);
	let enabled = $state(browserToolsEnabled());
	let failed = $state(false);
	let saving = $state(false);
	let release = $state<
		| { state: 'checking' }
		| { state: 'ready'; found: DesktopRelease & { download: string } }
		// No desktop release is published yet, so nothing can be downloaded or opened.
		| { state: 'none' }
		// A release is published without an installer for this computer; its page may still list other files.
		| { state: 'missing'; url: string }
		| { state: 'failed' }
	>({ state: 'checking' });
	let controller: AbortController | undefined;
	let row = $state<HTMLElement>();
	const found = $derived(release.state === 'ready' ? release.found : undefined);
	/** One status line stays mounted, so screen readers announce each change of state. */
	const status = $derived(
		!os
			? ''
			: release.state === 'checking'
				? t('aiApps.checking')
				: release.state === 'failed'
					? t('aiApps.failed')
					: release.state === 'none'
						? t('aiApps.notYet')
						: release.state === 'missing'
							? t('aiApps.noInstaller')
							: ''
	);
	const supported = !!browserModelContext();

	async function loadRelease() {
		controller?.abort();
		const current = (controller = new AbortController());
		release = { state: 'checking' };
		try {
			const next = await desktopRelease(browserDesktopPlatforms(navigator), current.signal);
			if (current.signal.aborted) return;
			if (next === undefined) release = { state: 'none' };
			else if (!next?.download)
				release = { state: 'missing', url: next?.url ?? `${repository}/releases` };
			else release = { state: 'ready', found: { ...next, download: next.download } };
		} catch (error) {
			if (current.signal.aborted) return;
			console.warn('PixelDoll could not load the desktop download.', error);
			release = { state: 'failed' };
		}
	}

	/** Try again leaves while it checks, so focus waits on the row and moves to what replaces it, if still there. */
	async function retry() {
		row?.focus();
		await loadRelease();
		await tick();
		if (row && document.activeElement === row)
			row.querySelector<HTMLElement>('[data-reveal-focus]')?.focus();
	}

	onMount(() => {
		if (os) loadRelease();
		const update = () => {
			registered = Number(document.documentElement.dataset.webmcp) || 0;
			enabled = browserToolsEnabled();
			failed = ['unavailable', '0'].includes(document.documentElement.dataset.webmcp ?? '');
		};
		const observer = new MutationObserver(update);
		observer.observe(document.documentElement, { attributeFilter: ['data-webmcp'] });
		update();
		return () => {
			controller?.abort();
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
	<div class="desktop" data-setting="connect-ai-apps" tabindex="-1" bind:this={row}>
		<p
			class={['status', release.state === 'checking' && 'checking', !status && 'empty']}
			role="status"
		>
			{#if os && release.state === 'checking'}
				<Ring size={18} />
			{/if}
			{status}
		</p>
		{#if !os}
			<p>{t('aiApps.desktopOnly')}</p>
		{:else if release.state === 'failed'}
			<SettingsItemButton {disabled} onclick={retry} data-reveal-focus>
				<RotateCcw size={18} aria-hidden="true" />
				<span class="row-name">{t('common.tryAgain')}</span>
			</SettingsItemButton>
			<a class="small" href="{repository}/releases" target="_blank" rel="noopener noreferrer"
				>{t('aiApps.viewReleases')}</a
			>
		{:else if found}
			<a
				class="bu-action settings-link"
				data-variant="primary"
				data-reveal-focus
				href={found.download}
				aria-describedby="{uid}-desktop {uid}-version"
			>
				<Download size={18} aria-hidden="true" />
				<span class="row-name">{t(downloadLabel[os])}</span>
			</a>
		{/if}
		<!-- Open waits for the release check: with no release for this computer there is nothing installed to open, but a
		     failed check may hide one already installed. -->
		{#if os && release.state !== 'checking' && release.state !== 'none' && release.state !== 'missing'}
			<a class="bu-action settings-link" data-variant="outline" href={OPEN_LINK}>
				<Monitor size={18} aria-hidden="true" />
				<span class="row-name">{t('aiApps.open')}</span>
			</a>
		{/if}
		<p class="small links">
			{#if found}
				<span id="{uid}-version">{t('aiApps.version', { version: found.version })}</span>
			{/if}
			{#if found || release.state === 'missing'}
				<!-- With no installer for this computer, a retry lands on the other systems' downloads. -->
				<a
					data-reveal-focus={release.state === 'missing' || undefined}
					href={found?.url ?? (release.state === 'missing' ? release.url : undefined)}
					target="_blank"
					rel="noopener noreferrer">{t('aiApps.otherDownloads')}</a
				>
			{/if}
			{#if release.state !== 'none' && release.state !== 'failed'}<a
					href={installHelp}
					target="_blank"
					rel="noopener noreferrer">{t('aiApps.installHelp')}</a
				>{/if}
		</p>
		{#if os && release.state !== 'none'}
			<p class="bu-muted small">{t('aiApps.library')}</p>
		{/if}
	</div>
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
	.desktop,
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
	/* Matches SettingsItemButton, as a link: downloads and app launches are addresses, not actions. */
	.settings-link {
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: 10px;
		inline-size: 100%;
		height: auto;
		min-height: 44px;
		padding: 8px 12px;
		white-space: normal;
		overflow-wrap: anywhere;
		text-align: start;
		text-decoration: none;
	}
	.settings-link :global(svg) {
		flex: none;
	}
	.settings-link .row-name {
		flex: 1;
	}
	/* Empty, the status line keeps its place for announcements without taking a row. */
	.status.empty {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.checking {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
	}
	.browser-tools {
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.first-prompt > p {
		font-weight: 600;
	}
	.flag {
		overflow-wrap: anywhere;
	}
</style>
