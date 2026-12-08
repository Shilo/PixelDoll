<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper/svelte';
	import { ListChecks, ListMinus, Trash2 } from './icons.ts';
	import type { TileSelection } from './tileSelection.svelte.ts';
	import TrashDialog from './TrashDialog.svelte';

	let {
		selection,
		eligible,
		looks,
		keepable,
		keeping,
		onkeep,
		worn,
		ontrash,
		ondone
	}: {
		selection: TileSelection;
		eligible: ReadonlySet<string>;
		looks: ReadonlyMap<string, string>;
		keepable: ReadonlyMap<string, string>;
		keeping: boolean;
		onkeep: (ids: readonly string[]) => Promise<void>;
		worn: ReadonlySet<string>;
		ontrash: (ids: readonly string[]) => Promise<void>;
		ondone: () => void;
	} = $props();

	let target = $state.raw<string[]>();
	let fromSelectAll = $state(false);
	$effect(() => {
		const available = eligible;
		if (!keeping) untrack(() => selection.retain(available));
	});
	const chosen = $derived([...selection.ids].filter((id) => keeping || eligible.has(id)));
	const chosenLooks = $derived(chosen.filter((id) => looks.has(id) || keepable.has(id)));
	const ready = $derived(chosenLooks.filter((id) => keepable.has(id)));
	const onlySomeReady = $derived(ready.length > 0 && ready.length < chosen.length);
	const keepShort = $derived(
		onlySomeReady
			? t('bulkEdit.keepCount', { n: formatNumber(ready.length) })
			: t('itemDrafts.keep')
	);
	const keepLabel = $derived(
		keeping ? t('directionsSheet.saving') : ready.length ? keepShort : t('bulkEdit.keepReady')
	);

	const title = $derived(
		t('bulkEdit.itemCount', { count: target?.length ?? 0, n: formatNumber(target?.length ?? 0) })
	);
	const locked = $derived(target?.some((id) => !eligible.has(id)) ? t('bulkEdit.changed') : '');
	const allSelected = $derived(eligible.size > 0 && chosen.length === eligible.size);
	const selectLabel = $derived(t(allSelected ? 'bulkEdit.clearSelection' : 'bulkEdit.selectAll'));
	const countNumber = $derived(formatNumber(chosen.length));
	const countLabel = $derived(t('bulkEdit.selected', { n: countNumber }));
	function toggleAll() {
		fromSelectAll = !allSelected;
		if (allSelected) selection.ids.clear();
		else for (const id of eligible) selection.ids.add(id);
	}
	let done = $state<HTMLButtonElement>();

	function focusDone(node: HTMLButtonElement) {
		node.focus({ preventScroll: true });
	}

	async function keep() {
		await onkeep(ready);
		await tick();
		if (done) focusDone(done);
	}

	async function confirm() {
		if (!target?.length || locked) return;
		const ids = target;
		await ontrash(ids);
		for (const id of ids) selection.ids.delete(id);
		if (!selection.ids.size) fromSelectAll = false;
		target = undefined;
		await tick();
		if (done) focusDone(done);
	}
</script>

<div class="edit-bar" role="group" aria-label={t('bulkEdit.edit')}>
	<div class="edit-selection">
		<span class="edit-count" role="status" title={countLabel}>
			<span class="count-text">{countLabel}</span>
			<span class="count-number" aria-hidden="true">{countNumber}</span>
		</span>
		<button
			class="bu-action selection-toggle"
			data-variant="quiet"
			type="button"
			disabled={!eligible.size || keeping}
			aria-label={selectLabel}
			title={allSelected ? selectLabel : t('bulkEdit.selectAllScope')}
			onclick={toggleAll}
		>
			<span class="selection-icon" aria-hidden="true">
				{#if allSelected}<ListMinus size={18} />{:else}<ListChecks size={18} />{/if}
			</span>
			<span class="action-label">{selectLabel}</span>
		</button>
	</div>
	<div class="edit-actions">
		{#if chosenLooks.length}
			<button
				class="bu-btn"
				data-variant="primary"
				type="button"
				aria-label={keepLabel}
				title={keepLabel}
				aria-busy={keeping || undefined}
				disabled={!ready.length || keeping}
				onclick={keep}><span class="keep-label">{keeping ? keepLabel : keepShort}</span></button
			>
		{/if}
		<button
			class="bu-btn"
			data-variant="danger"
			type="button"
			aria-label={t('bulkEdit.trash')}
			title={t('bulkEdit.trash')}
			disabled={!chosen.length || keeping}
			onclick={() => (target = chosen)}
			><Trash2 size={16} aria-hidden="true" /><span class="action-label">{t('bulkEdit.trash')}</span
			></button
		>
		<button
			class="bu-action done"
			data-variant="quiet"
			type="button"
			disabled={keeping}
			bind:this={done}
			{@attach focusDone}
			onclick={ondone}>{t('common.done')}</button
		>
	</div>
</div>

{#if target}
	<TrashDialog
		name={title}
		body={t(target.some((id) => worn.has(id)) ? 'bulkEdit.restoreWorn' : 'bulkEdit.restore') +
			(fromSelectAll ? ' ' + t('bulkEdit.selectAllScope') : '')}
		{locked}
		onconfirm={confirm}
		oncancel={() => (target = undefined)}
	/>
{/if}

<style>
	.edit-bar,
	.edit-selection,
	.edit-actions {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.edit-bar {
		container: edit-bar / inline-size;
		padding-block: 4px;
	}
	.edit-selection {
		container: edit-selection / inline-size;
		flex: 1;
		min-inline-size: 0;
	}
	.edit-count,
	.keep-label,
	.action-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.edit-selection button,
	.edit-actions {
		flex: none;
	}
	.selection-icon {
		display: none;
	}
	.count-number {
		display: none;
	}
	.done {
		margin-inline-start: 4px;
	}
	button {
		min-inline-size: 44px;
		min-block-size: 44px;
		white-space: nowrap;
	}
	.selection-toggle .action-label {
		display: block;
		max-inline-size: 100px;
	}
	.keep-label {
		max-inline-size: 90px;
	}
	@container edit-bar (max-width: 420px) {
		button {
			padding-inline: 6px;
		}
		.selection-toggle,
		button[data-variant='danger'] {
			display: inline-grid;
			place-items: center;
			inline-size: 44px;
			padding-inline: 0;
		}
		.selection-icon {
			display: inline-flex;
		}
		.selection-toggle .action-label,
		.action-label {
			display: none;
		}
	}
	@container edit-selection (max-width: 118px) {
		.count-text {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.count-number {
			display: inline;
		}
	}
</style>
