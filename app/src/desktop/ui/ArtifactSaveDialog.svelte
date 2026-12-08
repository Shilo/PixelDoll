<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';

	let {
		filename,
		recovery,
		clientName,
		choose,
		cancel
	}: {
		filename: string;
		recovery?: boolean;
		clientName?: string;
		choose: () => void;
		cancel: () => void;
	} = $props();
	let choosing = $state(false);
</script>

<ConfirmDialog
	title={t('desktop.artifactSaveTitle')}
	action={t('desktop.artifactChooseLocation')}
	busy={choosing}
	onconfirm={() => {
		choosing = true;
		choose();
	}}
	oncancel={cancel}
>
	<p><strong><bdi>{filename}</bdi></strong></p>
	{#if clientName && clientName !== 'AI app'}
		<p>{t('desktop.clientReported')} <bdi>{clientName}</bdi></p>
	{:else}
		<p>{t('desktop.requestFrom', { app: t('desktop.genericRequester') })}</p>
	{/if}
	{#if recovery}<p>{t('desktop.artifactRecovery')}</p>{/if}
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
