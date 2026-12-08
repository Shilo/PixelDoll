<script lang="ts">
	import TabHandoff from './TabHandoff.svelte';
	import { displayTabError, displayTabMessage, queueTabBlock } from './tabGuidance.svelte.ts';
	import SurfaceChevron from './SurfaceChevron.svelte';
	import { openerLabel } from './openerLabel.ts';
	import { t } from 'svelte-whisper/svelte';
	import { errorMessage } from '../lib/i18n.ts';
	import type { Message } from '../lib/message.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { rowOf, successorFocus } from './experience/focus.ts';
	import {
		blockedByWork,
		ui,
		doc,
		store,
		deletionBlocked,
		openPendingWork,
		removeProject
	} from './state.svelte.ts';
	let busy = $state(false),
		error = $state<string | Message>('');
	const id = $derived(ui.deleting || doc.id);
	const reason = $derived(deletionBlocked(id));
	// Like a sheet, a deletion in progress holds browser Back and app updates until it settles.
	$effect(() => {
		ui.sheetBusy = busy;
		return () => {
			ui.sheetBusy = false;
		};
	});
	async function remove() {
		if (busy || reason) return;
		busy = true;
		error = '';
		try {
			const land = successorFocus(rowOf(id));
			await removeProject(id);
			ui.sheet = null;
			await land();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}
</script>

{#snippet handoff()}<TabHandoff />{/snippet}
{#snippet viewPending()}
	<button
		class="bu-btn"
		data-trail="delete.viewPendingWork"
		onclick={() => void openPendingWork({ projectId: id, flows: true })}
		>{openerLabel(t('deleteSheet.viewPendingWork'))}<SurfaceChevron /></button
	>
{/snippet}

<ConfirmDialog
	title={t('common.deleteNamed', {
		name: store.projects.find((project) => project.id === id)?.name ?? t('deleteSheet.character')
	})}
	action={t('common.moveToTrash')}
	busyAction={t('common.movingToTrash')}
	{busy}
	problem={error ? displayTabMessage(error) : displayTabError(reason)}
	problemAction={queueTabBlock(reason) ? handoff : blockedByWork(reason) ? viewPending : undefined}
	blocked={!!reason}
	oncancel={() => (ui.sheet = ui.returnTo === 'details' && ui.details === id ? 'details' : null)}
	onconfirm={() => void remove()}
	><p>
		{t('deleteSheet.itsOutfitsAndChangesAreRemovedFrom')}
	</p></ConfirmDialog
>
