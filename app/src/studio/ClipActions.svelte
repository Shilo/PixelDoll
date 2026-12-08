<script lang="ts">
	import { displayTabError, queueTabBlock } from './tabGuidance.svelte.ts';
	// A move or State row with its ⋮ (and right-click) menu: the shared move and State actions, and the Trash confirmation.
	import type { Snippet } from 'svelte';
	import { t } from 'svelte-whisper/svelte';
	import RowActions from './RowActions.svelte';
	import ClipMenu from './ClipMenu.svelte';
	import TrashDialog from './TrashDialog.svelte';
	import { selectedTab, successorFocus } from './experience/focus.ts';
	import { doc, openPendingWork, store } from './state.svelte.ts';
	import { blockedByWork } from './state.svelte.ts';
	import { moveDeletionBlocked, removeMove } from './moveActions.svelte.ts';
	import { gearTipCandidates, hasSavedClipItemGeneration } from './savedClipItemGeneration.ts';

	let {
		id,
		kind,
		name,
		children
	}: { id: string; kind: 'move' | 'state'; name: string; children: Snippet } = $props();
	let trashing = $state(false);
	let entry = $state<HTMLElement>();
	const lock = $derived(moveDeletionBlocked(id));
	const canFitGear = $derived(hasSavedClipItemGeneration(store.project, doc.id, id));
	$effect(() => {
		const row = entry;
		if (!row || kind !== 'move') return;
		// The tip may check the same row on every scroll frame. Only the offer's inputs invalidate it.
		gearTipCandidates.set(row, () => canFitGear);
		return () => {
			gearTipCandidates.delete(row);
		};
	});
</script>

<RowActions {name} key={id} bind:entry {children}>
	{#snippet actions(close)}<ClipMenu
			{id}
			{kind}
			{close}
			ontrash={() => (trashing = true)}
		/>{/snippet}
</RowActions>
{#if trashing}
	<TrashDialog
		{name}
		body={t(
			kind === 'state' ? 'savedActions.removeState' : 'savedActions.thisRemovesTheMoveFromTheBody'
		)}
		locked={displayTabError(lock)}
		allowHandoff={queueTabBlock(lock)}
		onlocked={blockedByWork(lock)
			? () =>
					void openPendingWork({
						projectId: doc.id,
						flows: !!lock && lock.translation.key !== 'moveRemoval.resolveDrafts'
					})
			: undefined}
		oncancel={() => (trashing = false)}
		onconfirm={async () => {
			const land = successorFocus(entry, selectedTab);
			await removeMove(id);
			trashing = false;
			await land();
		}}
	/>
{/if}
