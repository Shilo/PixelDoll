<script lang="ts">
	import { ownerTabTitle } from './tabGuidance.svelte.ts';
	// The More menu: one instance at a time, in the top bar or in the New character screen's own bar while that
	// screen covers it (a modal makes everything outside it inert), so Full screen and More are always in reach.
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import LanguagePicker from './LanguagePicker.svelte';
	import { openSettings, SETTINGS_KEYS } from './settingsNavigation.svelte.ts';
	import KeyShortcut, { ariaShortcut } from './KeyShortcut.svelte';
	import { formatNumber, t } from 'whisper-i18n/svelte';
	import { app } from '../lib/app.svelte.ts';
	import { repository } from '../lib/repository.ts';
	import { browserModelContext, isDesktop } from '../lib/renderer.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';
	import Plug from '@lucide/svelte/icons/plug';
	import { popoverFocus } from './experience/focus.ts';
	import { experience } from './experience/state.svelte.ts';
	import { setStowed } from './mountPreview.ts';
	import { pairHoldsItem } from './experience/castMount.ts';
	import { activeItemVariationComparison } from './itemVariations.svelte.ts';
	import { showTipsAgain, tipsEnabled } from './tips/tips.svelte.ts';
	import DemoCopyRow from './DemoCopyRow.svelte';
	import PopoverArrow from './PopoverArrow.svelte';
	import FullscreenButton from './FullscreenButton.svelte';
	import AudioSettingsButton from './AudioSettingsButton.svelte';
	import { hasEnabledAudio } from './audio.svelte.ts';
	import MenuDisclosure from './MenuDisclosure.svelte';
	import WardrobeVisibility from './WardrobeVisibility.svelte';
	import AffiliationNotice from './AffiliationNotice.svelte';
	import LibraryBackupButton from './LibraryBackupButton.svelte';
	import { downloadLibraryBackupWithFeedback } from './downloadLibraryBackup.ts';
	import PixelLabUsage from './PixelLabUsage.svelte';
	import { keepHeight } from './keepHeight.ts';
	import { queue } from '../lib/pixellab/queue.ts';
	import { installApp, pwa, requestUpdate, requestInstallHelp } from '../lib/pwa.ts';
	import { browserDesktopPlatforms } from '../lib/desktopReleases.ts';
	import { sharedItemsHidden } from './wardrobeVisibility.svelte.ts';
	import { historyText } from './historyText.ts';
	import { activityStatus } from './activityStatus.svelte.ts';
	import { releaseNews } from './releaseNews.svelte.ts';
	import ReleaseNewsDot from './ReleaseNewsDot.svelte';
	import { cloudSyncNeedsAttention } from './cloudSyncAttention.svelte.ts';
	import { ui, doc, store, undo, redo, view } from './state.svelte.ts';
	import {
		Archive,
		MonitorDown,
		AppWindow,
		BookOpen,
		Sparkles,
		Bug,
		ExternalLink,
		CircleHelp,
		Lightbulb,
		RefreshCw,
		Share2,
		Settings2,
		KeyRound,
		Redo2,
		Undo2,
		Activity,
		Download,
		Grid2x2,
		PawPrint,
		Backpack,
		Shirt
	} from './icons.ts';

	/** `creator`: the New character screen, which has no character actions to move here. */
	let {
		context = 'screen',
		selectionExportDisabled = true
	}: { context?: 'screen' | 'creator'; selectionExportDisabled?: boolean } = $props();
	const studio = $derived(experience.screen === 'studio' && context === 'screen');
	const characters = $derived(experience.screen === 'characters' && context === 'screen');
	const hasToolbarOverflow = $derived(studio || characters || experience.screen === 'creation');
	/** The browser's own web app: never inside PixelDoll Desktop or a backup opened as a copy. */
	const webAppInstall = import.meta.env.PROD && !workspaceCopy && !isDesktop();
	/** PixelDoll Desktop is offered on a computer's browser, installed web app included; phones have none. */
	const onComputer =
		!workspaceCopy && !isDesktop() && browserDesktopPlatforms(navigator).length > 0;
	/** A browser with WebMCP runs AI apps itself, so only other computer browsers are sent to PixelDoll Desktop. */
	const recommendDesktop = onComputer && !browserModelContext();
	const m = $derived(store.project?.manifest);
	const exportDisabled = $derived(characters ? selectionExportDisabled : !m);
	const undoText = $derived(historyText('undo'));
	const redoText = $derived(historyText('redo'));
	const activity = $derived(activityStatus.elsewhere);
	const activityDescriptionId = $props.id();
	const closeOptions = () => document.getElementById('experience-options')?.hidePopover();
</script>

<div
	id="experience-options"
	class="menu options-menu bu-popover-anchor"
	data-placement="bottom-end"
	popover
	ontoggle={(event) => popoverFocus(event)}
>
	<PopoverArrow />
	<div class="menu-surface bu-popover-surface bu-floating">
		<button
			class="row bu-action"
			data-variant="quiet"
			aria-haspopup="dialog"
			data-trail="more.connect"
			onclick={() => {
				closeOptions();
				ui.sheet = 'connect';
			}}
			{@attach keepHeight}
		>
			{#if app.key && !app.keyRejected}
				<PixelLabUsage compact />
			{:else}
				<KeyRound size={18} />
				<span class="row-name"
					>{openerLabel(
						t(app.keyRejected ? 'connectSheet.reconnect' : 'connectSheet.titleConnectPixelLab')
					)}</span
				>
				<SurfaceChevron />
			{/if}
		</button>
		<hr />
		<button
			class="row bu-action"
			data-variant="quiet"
			aria-haspopup="dialog"
			aria-keyshortcuts={ariaShortcut(SETTINGS_KEYS)}
			data-trail="more.settings"
			onclick={() => {
				closeOptions();
				openSettings();
			}}
			><Settings2 size={18} aria-hidden="true" /><span class="row-name"
				>{openerLabel(t('export.sheet.settings'))}</span
			>{#if cloudSyncNeedsAttention()}<span class="attention-dot" aria-hidden="true"></span><span
					class="sr">{t('cloudSync.attention')}</span
				>{/if}<KeyShortcut keys={SETTINGS_KEYS} class="row-aside faint small" /><SurfaceChevron
			/></button
		>
		{#if !workspaceCopy && (isDesktop() || browserModelContext())}
			<button
				class="row bu-action"
				data-variant="quiet"
				data-ai-apps-help
				data-trail="more.aiApps"
				aria-haspopup="dialog"
				onclick={() => {
					closeOptions();
					openSettings('ai-apps');
				}}
			>
				<Plug size={18} aria-hidden="true" />
				<span class="row-name">{t('aiApps.title')}</span>
				<SurfaceChevron />
			</button>
		{/if}
		<LanguagePicker />
		<MenuDisclosure sectionKey="more-wardrobe-settings" label={t('toolbar.wardrobeSettings')}>
			{#snippet icon()}<Shirt size={18} aria-hidden="true" />{/snippet}
			{#snippet aside()}
				{#if sharedItemsHidden(doc.id)}
					<span class="row-aside wardrobe-status faint small">{t('toolbar.ownItemsOnly')}</span>
				{/if}
			{/snippet}
			<WardrobeVisibility />
		</MenuDisclosure>
		{#if hasToolbarOverflow}<hr
				class={{ 'mobile-sep': !(studio && doc.id.startsWith('fixture:')) }}
			/>{/if}
		<!-- Character actions: demo editing and actions moved from the toolbar on smaller screens. -->
		{#if studio}<DemoCopyRow id={doc.id} close={closeOptions} menuItem={false} />{/if}
		{#if studio}<button
				class="row bu-action mobile-undo"
				data-trail="more.undo"
				data-variant="quiet"
				disabled={!undoText}
				onclick={() => {
					closeOptions();
					undo();
				}}><Undo2 size={18} /><span class="row-name">{undoText ?? t('common.undo')}</span></button
			>{/if}
		{#if studio}<button
				class="row bu-action mobile-redo"
				data-trail="more.redo"
				data-variant="quiet"
				disabled={!redoText}
				onclick={() => {
					closeOptions();
					redo();
				}}><Redo2 size={18} /><span class="row-name">{redoText ?? t('common.redo')}</span></button
			>{/if}
		{#if studio}<button
				class="row bu-action mobile-share"
				data-trail="more.share"
				data-variant="quiet"
				disabled={!m}
				onclick={() => {
					closeOptions();
					document.getElementById('share-popover')?.showPopover();
				}}
				><Share2 size={18} /><span class="row-name">{openerLabel(t('common.share'))}</span
				><SurfaceChevron /></button
			>{/if}
		{#if studio || characters}<button
				class="row bu-action mobile-export"
				data-trail="more.export"
				data-variant="quiet"
				aria-haspopup="dialog"
				disabled={exportDisabled}
				onclick={() => {
					if (exportDisabled) return;
					closeOptions();
					ui.sheet = 'export';
				}}
				><Download size={18} /><span class="row-name">{openerLabel(t('toolbar.export'))}</span
				><SurfaceChevron /></button
			>{/if}
		{#if hasToolbarOverflow}<FullscreenButton row onactivate={closeOptions} />{/if}
		{#if hasToolbarOverflow && hasEnabledAudio()}<AudioSettingsButton
				row
				onactivate={closeOptions}
			/>{/if}
		<!-- Narrow phones move Inspect here from the playback bar so its controls keep full-size targets. -->
		{#if studio && experience.mode === 'preview' && !activeItemVariationComparison()}<button
				class="row bu-action mobile-inspect"
				data-trail="more.inspect"
				data-variant="quiet"
				aria-label={t('experience.inspect')}
				disabled={!m}
				onclick={() => {
					closeOptions();
					ui.sheet = 'inspect';
				}}
				><Grid2x2 size={18} /><span class="row-name">{openerLabel(t('experience.inspect'))}</span
				><SurfaceChevron /></button
			>{/if}
		{#if studio && experience.mode === 'preview'}<button
				class="row bu-action mobile-mount"
				data-trail="more.mountSettings"
				data-variant="quiet"
				aria-haspopup="dialog"
				disabled={!m}
				onclick={() => {
					closeOptions();
					openSettings('mount');
				}}
				><PawPrint size={18} /><span class="row-name"
					>{openerLabel(t('toolbar.mountSettings'))}</span
				><SurfaceChevron /></button
			>{/if}
		<!-- Compact Preview bars move Stow here. A try-on comparison always shows the hand look, so Stow is not offered there. -->
		{#if studio && !activeItemVariationComparison() && experience.mode === 'preview' && view.project && pairHoldsItem(view.project, view.items)}<button
				class="row bu-action mobile-stow"
				data-trail="more.stow"
				data-variant="quiet"
				aria-pressed={experience.stowed}
				onclick={() => {
					closeOptions();
					setStowed(!experience.stowed);
				}}><Backpack size={18} /><span class="row-name">{t('liveViews.stow')}</span></button
			>{/if}
		<hr />
		{#if !workspaceCopy}
			<LibraryBackupButton menu onbackup={downloadLibraryBackupWithFeedback} />
		{/if}
		<button
			class="row bu-action"
			data-variant="quiet"
			data-trail="more.activity"
			aria-describedby={activity ? activityDescriptionId : undefined}
			onclick={() => {
				closeOptions();
				ui.sheet = 'activity';
			}}
			><Activity size={18} /><span class="row-name">{openerLabel(t('activity.title'))}</span
			>{#if $queue.role === 'follower'}
				{@const title = ownerTabTitle()}
				<span class="faint small"
					>{title ? t('toolbar.tabTitle', { title }) : t('toolbar.otherTab')}</span
				>
			{/if}{#if activity}
				<span class="attention-dot" data-activity={activity} aria-hidden="true"></span>
				<span id={activityDescriptionId} hidden
					>{t(
						activity === 'stopped' ? 'toolbar.activityAttention' : 'toolbar.activityRunning'
					)}</span
				>
			{/if}{#if activityStatus.stopped}<span class="badge danger"
					>{formatNumber(activityStatus.stopped)}</span
				>{:else if activityStatus.active}<span class="badge accent"
					>{formatNumber(activityStatus.active)}</span
				>{/if}<SurfaceChevron /></button
		>
		{#if workspaceCopy}
			<button
				class="row bu-action"
				data-variant="quiet"
				aria-haspopup="dialog"
				data-trail="more.workspaceActivity"
				onclick={() => {
					closeOptions();
					ui.sheet = 'workspaceReport';
				}}
				><Archive size={18} /><span class="row-name"
					>{openerLabel(t('workspace.activityTitle'))}</span
				><SurfaceChevron /></button
			>
		{/if}
		<hr />
		<!-- App actions: installation, updates, and help. On a computer, PixelDoll Desktop comes first unless the browser has
		     WebMCP (otherwise AI apps connect only to Desktop); the browser's web app is named apart so the two are never taken for each other. -->
		<!-- Not gated on a published installer: checking would fetch the release feed on every start. Until a release
		     ships it leads to AI apps, which says so; the AI apps row above opens the same page. -->
		{#if recommendDesktop}
			<button
				class="row bu-action"
				data-variant="quiet"
				aria-haspopup="dialog"
				data-trail="more.getDesktop"
				onclick={() => {
					closeOptions();
					openSettings('ai-apps');
				}}
				><MonitorDown size={18} /><span class="row-name">{openerLabel(t('aiApps.getDesktop'))}</span
				><SurfaceChevron /></button
			>
		{/if}
		{#if webAppInstall && !$pwa.installed && ($pwa.installable || $pwa.installing)}
			<button
				class="row bu-action"
				data-variant="quiet"
				disabled={$pwa.installing}
				data-trail="more.install"
				aria-labelledby="install-web-app-label"
				aria-describedby={recommendDesktop ? 'install-web-app-notice' : undefined}
				onclick={() => {
					closeOptions();
					void installApp();
				}}
				><AppWindow size={18} /><span class="row-name"
					><span id="install-web-app-label">{t('pwaRuntime.installWebApp')}</span
					>{#if recommendDesktop}<span id="install-web-app-notice" class="row-reason bu-muted"
							>{t('pwaRuntime.webAppNotice')}</span
						>{/if}</span
				></button
			>
		{/if}
		{#if $pwa.available}<button
				class="row bu-action"
				data-variant="quiet"
				disabled={!$pwa.ready && !$pwa.reloadOnly}
				data-trail="more.update"
				onclick={() => requestUpdate()}
				><RefreshCw size={18} /><span class="row-name"
					>{t('toolbar.updateToVVersion', { version: $pwa.available.version })}</span
				></button
			>{/if}
		<button
			class="row bu-action"
			data-variant="quiet"
			popovertarget="help-options"
			data-trail="more.help"
			aria-controls="help-options"
		>
			<CircleHelp size={18} aria-hidden="true" />
			<span class="row-name">{openerLabel(t('toolbar.help'))}</span>
			<SurfaceChevron />
		</button>
		<div
			id="help-options"
			class="menu bu-popover-anchor"
			data-placement="bottom-end"
			popover
			role="group"
			aria-label={t('toolbar.help')}
			ontoggle={(event) => popoverFocus(event)}
		>
			<PopoverArrow />
			<div class="menu-surface bu-popover-surface bu-floating">
				{#if !workspaceCopy}
					<button
						class="row bu-action"
						data-variant="quiet"
						aria-haspopup="dialog"
						disabled={releaseNews.blocked}
						onclick={() => {
							document.getElementById('help-options')?.hidePopover();
							closeOptions();
							releaseNews.open();
						}}
					>
						<Sparkles size={18} aria-hidden="true" />
						<span class="row-name">{t('releaseNews.title')}</span>
						<ReleaseNewsDot />
						<SurfaceChevron />
					</button>
				{/if}
				{#if tipsEnabled}<button
						class="row bu-action"
						data-variant="quiet"
						data-trail="more.showTips"
						onclick={() => {
							closeOptions();
							showTipsAgain();
						}}
						><Lightbulb size={18} aria-hidden="true" /><span class="row-name"
							>{t('tips.showAgain')}</span
						></button
					>{/if}
				<a
					class="row bu-action"
					data-variant="quiet"
					href={`${repository}/blob/main/docs/user-guide.md`}
					data-trail="more.userGuide"
					target="_blank"
					rel="noopener"
					onclick={closeOptions}
					><BookOpen size={18} /><span class="row-name">{t('toolbar.userGuide')}</span><ExternalLink
						size={16}
						aria-hidden="true"
					/></a
				>
				<a
					class="row bu-action"
					data-variant="quiet"
					href={`${repository}/issues/new?template=problem-report.yml`}
					target="_blank"
					rel="noreferrer"
					aria-labelledby="problem-report-label"
					data-trail="more.reportProblem"
					aria-describedby="problem-report-notice"
					onclick={closeOptions}
				>
					<Bug size={18} aria-hidden="true" />
					<span class="row-name">
						<span id="problem-report-label">{t('toolbar.reportProblem')}</span>
						<span id="problem-report-notice" class="row-reason bu-muted"
							>{t('toolbar.reportProblemNotice')}</span
						>
					</span>
					<ExternalLink size={16} aria-hidden="true" />
				</a>
				{#if webAppInstall}
					<button
						class="row bu-action"
						data-variant="quiet"
						aria-haspopup="dialog"
						data-trail="more.installHelp"
						onclick={requestInstallHelp}
					>
						<AppWindow size={18} /><span class="row-name"
							>{openerLabel(t('pwaRuntime.webAppInstallHelp'))}</span
						>
						<SurfaceChevron />
					</button>
				{/if}
			</div>
		</div>
		<!-- Attribution footer: keep this below the app links. -->
		<AffiliationNotice />
	</div>
</div>

<style>
	/* A spilled-over group with no rows rendered (no fullscreen API, audio off) would otherwise double the divider below it. */
	#experience-options hr.mobile-sep:has(+ hr) {
		display: none !important;
	}
	.attention-dot {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--bu-accent);
	}
	.attention-dot[data-activity='stopped'] {
		background: var(--bu-danger);
	}
	@container (max-width: 300px) {
		.wardrobe-status {
			display: none;
		}
	}
</style>
