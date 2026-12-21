<script lang="ts">
	import { Ring } from '@shilo/bronze-ui/svelte';
	import SettingsItemButton from './SettingsItemButton.svelte';
	import SettingsItemToggle from './SettingsItemToggle.svelte';
	import AffiliationNotice from './AffiliationNotice.svelte';
	import { pixifulVersion, pixifulVersionDetails } from 'pixiful/version';
	import { onMount } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import { appBuildDetails, appCommitUrl, appVersion } from '../lib/app-build.ts';
	import PixelDollLogo from './PixelDollLogo.svelte';
	import { message } from '../lib/message.ts';
	import { repository, termsUrl } from '../lib/repository.ts';
	import {
		AppWindow,
		Copy,
		Download,
		ExternalLink,
		FileText,
		GitCommitHorizontal,
		Github,
		RefreshCw,
		Shield,
		Sparkles
	} from './icons.ts';
	import { checkForUpdate, pwa, requestUpdate } from '../lib/pwa.ts';
	import {
		saveStartupUpdatePreference,
		startupUpdatePreference
	} from './startupUpdatePreference.ts';
	import { updateNotice } from './updateNotice.svelte.ts';
	import { toast } from './state.svelte.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import { releaseNews } from './releaseNews.svelte.ts';
	import ReleaseNewsDot from './ReleaseNewsDot.svelte';
	import { isDesktop } from '../lib/renderer.ts';
	import type { DesktopBuild } from '../desktop/desktopUpdates.ts';
	import type { DesktopRendererBuild } from '../desktop/native.ts';
	let desktopBuild = $state.raw<DesktopBuild & DesktopRendererBuild>();
	onMount(() => {
		if (!isDesktop() || workspaceCopy) return;
		void import('../desktop/native.ts')
			.then(({ invoke }) => invoke<DesktopBuild & DesktopRendererBuild>('desktop_build'))
			.then((build) => (desktopBuild = build))
			.catch(() => console.warn('PixelDoll desktop version is unavailable.'));
	});

	const pixiful = `Pixiful ${pixifulVersion}`;
	const id = $props.id();
	const externalHint = `${id}-external`;
	const statusId = `${id}-update-status`;
	const autoUpdateId = `${id}-auto-update`;
	const version = $derived(t('toolbar.version', { version: appVersion }));
	const mode = $derived(import.meta.env.DEV ? t('versionRow.development') : undefined);
	const ready = $derived($pwa.ready || $pwa.reloadOnly ? $pwa.available : null);
	const checking = $derived($pwa.checking && !ready);
	const updateAction = $derived(
		ready
			? t('toolbar.updateToVVersion', { version: ready.version })
			: checking
				? t('versionRow.checkingForUpdates')
				: t('versionRow.checkForUpdates')
	);
	const updateStatus = $derived.by(() => {
		if (ready) return '';
		if (!checking && $pwa.discovery === 'failed') return t('versionRow.updateFailed');
		if ($pwa.available)
			return $pwa.stagingFailed && !checking
				? t('versionRow.updateStuck')
				: t('versionRow.preparingUpdate', { version: $pwa.available.version });
		if (checking) return '';
		if ($pwa.discovery === 'checked') return t('versionRow.upToDate');
		return '';
	});

	onMount(updateNotice.showInAbout);

	function changeAutoUpdate(input: HTMLInputElement) {
		const saved = saveStartupUpdatePreference(input.checked);
		input.checked = $startupUpdatePreference;
		if (!saved) toast(message('versionRow.autoUpdateSaveFailed'), { tone: 'warning' });
	}

	function handleUpdate() {
		if (ready) requestUpdate('about');
		else if (!checking) void checkForUpdate();
	}

	async function copyDetails() {
		try {
			await navigator.clipboard.writeText(
				[
					appBuildDetails,
					desktopBuild ? t('desktop.desktopVersion', { version: desktopBuild.version }) : undefined,
					pixifulVersionDetails
				]
					.filter(Boolean)
					.join('\n')
			);
			toast(message('toolbar.copiedPrompt'));
		} catch {
			toast(message('versionRow.copyFailed'), { tone: 'warning' });
		}
	}
</script>

<div class="about-details">
	<div class="about-header">
		<div class="build-summary">
			<PixelDollLogo />
			{#if desktopBuild}
				<span class="bu-muted"
					>{t('desktop.desktopVersion', { version: desktopBuild.version })}</span
				>
				<span class="bu-muted">{t('desktop.studioVersion', { version: appVersion })}</span>
			{:else}
				<span class="bu-muted">{version}</span>
			{/if}
			{#if mode}<span class="bu-muted">{mode}</span>{/if}
			<span class="bu-muted">{pixiful}</span>
		</div>
		<button
			type="button"
			class="bu-action btn plain icon"
			data-variant="quiet"
			aria-label={t('versionRow.copyDetails')}
			title={t('versionRow.copyDetails')}
			onclick={copyDetails}
		>
			<Copy size={18} aria-hidden="true" />
		</button>
	</div>
	<p class="settings-description about-description">{t('versionRow.description')}</p>
	<AffiliationNotice />
	<div class="about-actions" data-setting="about" tabindex="-1">
		{#if desktopBuild && (!desktopBuild.testIsolation || desktopBuild.nativeUpdater)}
			{#await import('../desktop/ui/DesktopUpdate.svelte') then { default: DesktopUpdate }}
				<DesktopUpdate build={desktopBuild} />
			{/await}
		{/if}
		{#if $pwa.enabled}
			<SettingsItemButton
				data-reveal-focus
				aria-labelledby={statusId + '-action'}
				aria-describedby={updateStatus ? statusId : undefined}
				aria-disabled={checking || undefined}
				aria-haspopup={ready ? 'dialog' : undefined}
				onclick={handleUpdate}
			>
				{#if ready}
					<Download size={18} aria-hidden="true" />
				{:else if checking}
					<span class="update-indicator" aria-hidden="true"><Ring size={18} /></span>
				{:else}
					<RefreshCw size={18} aria-hidden="true" />
				{/if}
				<span class="update-label">
					<span id={statusId + '-action'}>{updateAction}</span>
					<span
						id={statusId}
						class="bu-muted bu-small"
						aria-hidden={updateStatus ? undefined : 'true'}>{updateStatus || '\u00a0'}</span
					>
				</span>
			</SettingsItemButton>
			<span class="sr" role="status"
				>{ready ? updateAction : updateStatus || (checking ? updateAction : '')}</span
			>
			{#if !workspaceCopy}
				<SettingsItemToggle
					setting="startup-auto-update"
					checked={$startupUpdatePreference}
					aria-labelledby={autoUpdateId}
					aria-describedby={autoUpdateId + '-help'}
					onchange={(event) => changeAutoUpdate(event.currentTarget)}
				>
					<AppWindow size={18} aria-hidden="true" />
					<span class="update-label">
						<span id={autoUpdateId}>{t('versionRow.autoUpdateOnStartup')}</span>
						<span id={autoUpdateId + '-help'} class="bu-muted bu-small"
							>{t('versionRow.autoUpdateOnStartupHelp')}</span
						>
					</span>
				</SettingsItemToggle>
			{/if}
		{/if}
		{#if !workspaceCopy}
			<SettingsItemButton
				aria-haspopup="dialog"
				disabled={releaseNews.blocked}
				onclick={releaseNews.open}
			>
				<Sparkles size={18} aria-hidden="true" />
				<span class="row-name">{t('releaseNews.title')}</span>
				<ReleaseNewsDot />
			</SettingsItemButton>
		{/if}
		<SettingsItemButton
			aria-describedby={externalHint}
			onclick={() => window.open(repository, '_blank', 'noopener,noreferrer')}
		>
			<Github size={18} />
			<span class="row-name">{t('versionRow.openSource')}</span>
			<span class="bu-muted">{new URL(repository).pathname.slice(1)}</span>
			<ExternalLink size={16} aria-hidden="true" />
		</SettingsItemButton>
		{#if appCommitUrl}
			<SettingsItemButton
				aria-describedby={externalHint}
				onclick={() => window.open(appCommitUrl, '_blank', 'noopener,noreferrer')}
			>
				<GitCommitHorizontal size={18} aria-hidden="true" />
				<span class="row-name">{t('versionRow.viewCommit')}</span>
				<span class="bu-muted bu-number">{__APP_COMMIT__.slice(0, 7)}</span>
				<ExternalLink size={16} aria-hidden="true" />
			</SettingsItemButton>
		{/if}
		<SettingsItemButton
			aria-describedby={externalHint}
			onclick={() =>
				window.open(new URL('privacy.html', document.baseURI), '_blank', 'noopener,noreferrer')}
		>
			<Shield size={18} aria-hidden="true" />
			<span class="row-name">{t('versionRow.privacy')}</span>
			<ExternalLink size={16} aria-hidden="true" />
		</SettingsItemButton>
		<SettingsItemButton
			aria-describedby={externalHint}
			onclick={() => window.open(termsUrl, '_blank', 'noopener,noreferrer')}
		>
			<FileText size={18} aria-hidden="true" />
			<span class="row-name">{t('versionRow.terms')}</span>
			<ExternalLink size={16} aria-hidden="true" />
		</SettingsItemButton>
		<span id={externalHint} hidden>{t('noticeLink.opensInANewTab')}</span>
	</div>
</div>

<style>
	.about-header {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: start;
		gap: 8px;
		margin-block-end: 12px;
	}
	.about-header > .btn {
		inline-size: 44px;
		block-size: 44px;
	}
	.build-summary {
		display: grid;
		gap: 4px;
		overflow-wrap: anywhere;
	}
	.about-actions {
		display: grid;
		gap: 8px;
		margin-block-start: 12px;
	}
	.update-indicator {
		display: grid;
		place-items: center;
		flex: none;
		inline-size: 18px;
	}
	.update-label {
		display: grid;
		flex: 1;
		min-inline-size: 0;
	}
	.about-description {
		margin-block: 0 8px;
	}
</style>
