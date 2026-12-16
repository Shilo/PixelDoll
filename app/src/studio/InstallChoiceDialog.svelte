<script lang="ts">
	// Which app to install: the web app now, or PixelDoll Desktop for AI apps. See installChoice.svelte.ts.
	import { t } from 'whisper-i18n/svelte';
	import { installApp } from '../lib/pwa.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { closeInstallChoice } from './installChoice.svelte.ts';
	import { openSettings } from './settingsNavigation.svelte.ts';
</script>

<ConfirmDialog
	title={t('installChoice.title')}
	action={t('installChoice.webApp')}
	oncancel={closeInstallChoice}
	onconfirm={() => {
		closeInstallChoice();
		void installApp();
	}}
>
	<p>{t('installChoice.body')}</p>
	<!-- Installing is not destructive, so it takes the ordinary primary look, not the alert's warning one. -->
	{#snippet actionButton(label, disabled, activate)}
		<button
			class="bu-btn"
			data-variant="primary"
			data-trail="installChoice.webApp"
			{disabled}
			onclick={activate}>{label}</button
		>
	{/snippet}
	{#snippet problemAction()}
		<button
			class="bu-btn"
			data-trail="installChoice.desktop"
			onclick={() => {
				closeInstallChoice();
				openSettings('ai-apps');
			}}>{t('installChoice.desktop')}</button
		>
	{/snippet}
</ConfirmDialog>
