<script lang="ts">
	import { message } from '../lib/message.ts';
	import { t } from 'svelte-whisper/svelte';
	import { copyDemo, doc, openProject, toast, ui } from './state.svelte.ts';
	import { Copy } from './icons.ts';
	let {
		id,
		close,
		menuItem = true
	}: { id: string; close: () => void; menuItem?: boolean } = $props();
	let busy = $state(false);
	async function editCopy() {
		if (busy) return;
		busy = true;
		close();
		try {
			if (doc.id !== id) await openProject(id);
			if (doc.id !== id || doc.loading || doc.error) return;
			const copyId = await copyDemo();
			if (doc.id !== copyId) return;
			// The demo's View and edit window would hide the copy it just opened.
			if (ui.sheet === 'details') ui.sheet = null;
			toast(message('demoCopyRow.openedYourEditableCopyOfTheDemo'));
		} catch (error) {
			toast(message('state.couldNotCopyTheDemoReason', { reason: (error as Error).message }), {
				tone: 'danger',
				error
			});
		} finally {
			busy = false;
		}
	}
</script>

{#if id.startsWith('fixture:')}
	<button
		type="button"
		class="row bu-action"
		data-variant="quiet"
		data-trail="demo.editCopy"
		role={menuItem ? 'menuitem' : undefined}
		disabled={busy || (doc.id === id && doc.loading)}
		onclick={editCopy}
	>
		<Copy size={18} aria-hidden="true" /><span class="row-name">{t('demoCopyRow.editACopy')}</span>
	</button>
{/if}
