<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';

	// An AI app asks for a folder. Only the user's own click here opens the picker or the browser's permission prompt, so
	// the user always sees who asked and why before choosing.
	let {
		title,
		action,
		subject,
		help,
		reason,
		clientName,
		choose,
		cancel
	}: {
		title: string;
		action: string;
		/** What the folder is for, such as the character's name. */
		subject?: string;
		help: string;
		reason: string;
		clientName?: string;
		choose: () => void;
		cancel: () => void;
	} = $props();
	let choosing = $state(false);
</script>

<ConfirmDialog
	{title}
	{action}
	busy={choosing}
	onconfirm={() => {
		choosing = true;
		choose();
	}}
	oncancel={cancel}
>
	{#if subject}<p><strong><bdi>{subject}</bdi></strong></p>{/if}
	{#if clientName && clientName !== 'AI app'}
		<p>{t('desktop.clientReported')} <bdi>{clientName}</bdi></p>
	{:else}
		<p>{t('desktop.requestFrom', { app: t('desktop.genericRequester') })}</p>
	{/if}
	<p><strong>{t('desktop.purposeProvided')}</strong> <bdi>{reason}</bdi></p>
	<p class="bu-muted">{help}</p>
	{#snippet actionButton(label, disabled, activate)}
		<button
			type="button"
			class="bu-btn"
			data-variant="primary"
			{disabled}
			onclick={(event) => {
				if (event.isTrusted) activate();
			}}
		>
			{label}
		</button>
	{/snippet}
</ConfirmDialog>

<style>
	p {
		overflow-wrap: anywhere;
	}
</style>
