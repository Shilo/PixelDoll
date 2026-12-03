<script lang="ts">
	import { t } from 'svelte-whisper';
	import { desktopText as text } from '../../locales/desktop/index.ts';
	import ConfirmDialog from '../../studio/ConfirmDialog.svelte';
	import type { ImportKind } from '../../studio/state.svelte.ts';

	let {
		answer,
		kind,
		targetName
	}: {
		answer: (file: File | null) => void;
		kind: 'character' | 'backup' | ImportKind;
		targetName?: string;
	} = $props();
	const titles = {
		backup: 'librarySettings.review',
		character: 'import.importCharacter',
		items: 'itemImport.title',
		moves: 'moveImport.importMoves',
		states: 'moveImport.importStates'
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
	<p>{text('requestFrom', { app: text('genericRequester') })}</p>
	{#if kind === 'backup'}
		<p>{t('librarySettings.restoreHint')}</p>
	{:else if kind === 'character'}
		<p>{t('import.dropNote')}</p>
		<p>{t('import.note')}</p>
	{:else}
		<p>{targetName}</p>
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
