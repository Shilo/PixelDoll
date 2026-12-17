<script lang="ts">
	import { t } from 'whisper-i18n/svelte';
	import { Notice, Ring } from '@shilo/bronze-ui/svelte';
	import { pwa, requestUpdate } from '../lib/pwa.ts';
	import { displayPwaError } from './pwaText.ts';
	import { updateNotice } from './updateNotice.svelte.ts';
	let { ondismiss }: { ondismiss: () => void } = $props();
	const actionable = $derived($pwa.ready || $pwa.reloadOnly);
	function dismiss() {
		ondismiss();
		updateNotice.dismiss();
	}
</script>

{#snippet pendingIndicator()}<Ring />{/snippet}

{#if $pwa.available && updateNotice.visible}
	<Notice
		class="bu-toast"
		title={t('toolbar.updateToVVersion', { version: $pwa.available.version })}
		tone="info"
		indicator={$pwa.reloading || (!actionable && !$pwa.error) ? pendingIndicator : undefined}
		live
		onactivate={actionable && !$pwa.reloading ? () => requestUpdate() : undefined}
		ondismiss={$pwa.reloading ? undefined : dismiss}
	>
		{#if $pwa.reloading}{t('pwaNotice.readyToUpdateReloading')}{:else if $pwa.reloadOnly}{t(
				'pwaNotice.reloadToUpdate'
			)}{:else if $pwa.ready}{t('pwaNotice.readyToUpdate')}{:else if !$pwa.error}{t(
				'pwaNotice.downloadingUpdate'
			)}{/if}
		{#if $pwa.error && !$pwa.reloading && !$pwa.reloadOnly}<span>{displayPwaError($pwa.error)}</span
			>{/if}
	</Notice>
{/if}
