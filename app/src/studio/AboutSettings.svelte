<script lang="ts">
	import SettingsItemButton from './SettingsItemButton.svelte';
	import AffiliationNotice from './AffiliationNotice.svelte';
	import { pixifulVersion } from 'pixiful';
	import { onMount } from 'svelte';
	import { t } from 'svelte-whisper';
	import { message } from '../lib/message.ts';
	import { repository } from '../lib/repository.ts';
	import {
		Copy,
		Download,
		ExternalLink,
		GitCommitHorizontal,
		Github,
		RefreshCw,
		Sparkles
	} from './icons.ts';
	import { checkForUpdate, pwa, requestUpdate } from '../lib/pwa.ts';
	import { updateNotice } from './updateNotice.svelte.ts';
	import PendingIndicator from './PendingIndicator.svelte';
	import { PRE_RELEASE } from './previewNotice.ts';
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

	const hasCommit = /^[a-f0-9]{7,40}$/i.test(__APP_COMMIT__);
	const commitUrl = `${repository}/commit/${__APP_COMMIT__}`;
	const pixiful = `Pixiful ${pixifulVersion}`;
	const id = $props.id();
	const externalHint = `${id}-external`;
	const statusId = `${id}-update-status`;
	const modeKey = import.meta.env.DEV
		? 'versionRow.development'
		: PRE_RELEASE
			? 'versionRow.preRelease'
			: undefined;
	const version = $derived(t('toolbar.version', { version: __APP_VERSION__ }));
	const mode = $derived(modeKey ? t(modeKey) : undefined);
	const ready = $derived($pwa.ready ? $pwa.available : null);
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

	function handleUpdate() {
		if (ready) requestUpdate('about');
		else if (!checking) void checkForUpdate();
	}

	async function copyDetails() {
		try {
			await navigator.clipboard.writeText(
				[
					'PixelDoll',
					desktopBuild ? t('desktop.studioVersion', { version: __APP_VERSION__ }) : version,
					desktopBuild ? t('desktop.desktopVersion', { version: desktopBuild.version }) : undefined,
					mode,
					pixiful,
					repository,
					hasCommit ? commitUrl : undefined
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
			<strong>PixelDoll</strong>
			{#if desktopBuild}
				<span class="bu-muted"
					>{t('desktop.desktopVersion', { version: desktopBuild.version })}</span
				>
				<span class="bu-muted">{t('desktop.studioVersion', { version: __APP_VERSION__ })}</span>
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
				aria-labelledby={statusId + '-action'}
				aria-describedby={updateStatus ? statusId : undefined}
				aria-disabled={checking || undefined}
				aria-haspopup={ready ? 'dialog' : undefined}
				onclick={handleUpdate}
			>
				{#if ready}
					<Download size={18} aria-hidden="true" />
				{:else if checking}
					<span class="update-indicator" aria-hidden="true"><PendingIndicator /></span>
				{:else}
					<RefreshCw size={18} aria-hidden="true" />
				{/if}
				<span class="update-label">
					<span id={statusId + '-action'}>{updateAction}</span>
					{#if updateStatus}<span id={statusId} class="bu-muted bu-small">{updateStatus}</span>{/if}
				</span>
			</SettingsItemButton>
			<span class="sr" role="status"
				>{ready ? updateAction : updateStatus || (checking ? updateAction : '')}</span
			>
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
		{#if hasCommit}
			<SettingsItemButton
				aria-describedby={externalHint}
				onclick={() => window.open(commitUrl, '_blank', 'noopener,noreferrer')}
			>
				<GitCommitHorizontal size={18} aria-hidden="true" />
				<span class="row-name">{t('versionRow.viewCommit')}</span>
				<span class="bu-muted bu-number">{__APP_COMMIT__.slice(0, 7)}</span>
				<ExternalLink size={16} aria-hidden="true" />
			</SettingsItemButton>
		{/if}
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
