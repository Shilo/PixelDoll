<script lang="ts">
	import { desktopText as text } from '../../locales/desktop/index.ts';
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
	title={text('artifactSaveTitle')}
	action={text('artifactChooseLocation')}
	busy={choosing}
	onconfirm={() => {
		choosing = true;
		choose();
	}}
	oncancel={cancel}
>
	<p><strong><bdi>{filename}</bdi></strong></p>
	{#if clientName && clientName !== 'AI app'}
		<p>{text('clientReported')} <bdi>{clientName}</bdi></p>
	{:else}
		<p>{text('requestFrom', { app: text('genericRequester') })}</p>
	{/if}
	{#if recovery}<p>{text('artifactRecovery')}</p>{/if}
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
