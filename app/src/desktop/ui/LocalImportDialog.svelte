<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';

	let {
		answer,
		kind
	}: {
		answer: (file: File | null) => void;
		kind: 'character' | 'backup';
	} = $props();
	const titles = {
		backup: 'librarySettings.review',
		character: 'import.importCharacter'
	} as const;
	const action = $derived(t(kind === 'backup' ? 'openWorkspace.chooseZip' : 'import.chooseZip'));
	let input: HTMLInputElement;
</script>

<ConfirmDialog
	title={t(titles[kind])}
	{action}
	onconfirm={() => input.click()}
	oncancel={() => answer(null)}
>
	<p>{t('desktop.requestFrom', { app: t('desktop.genericRequester') })}</p>
	{#if kind === 'backup'}
		<p>{t('librarySettings.restoreHint')}</p>
	{:else}
		<p>{t('import.dropNote')}</p>
		<p>{t('import.note')}</p>
	{/if}
	<input
		bind:this={input}
		type="file"
		hidden
		accept=".zip,application/zip"
		aria-label={kind === 'character' ? t('import.characterZip') : action}
		onchange={(event) => {
			if (event.isTrusted) answer(event.currentTarget.files?.item(0) ?? null);
		}}
		oncancel={() => answer(null)}
	/>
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
