<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { Check, Trash2 } from './icons.ts';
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
	$effect(() => {
		const available = eligible;
		if (!keeping) untrack(() => selection.retain(available));
	});
	const chosen = $derived([...selection.ids].filter((id) => keeping || eligible.has(id)));
	const chosenLooks = $derived(chosen.filter((id) => looks.has(id) || keepable.has(id)));
	const ready = $derived(chosenLooks.filter((id) => keepable.has(id)));
	const keepLabel = $derived(
		t(
			keeping
				? 'directionsSheet.saving'
				: ready.length === chosen.length
					? 'itemDrafts.keep'
					: 'bulkEdit.keepReady'
		)
	);
	const title = $derived(
		t('bulkEdit.itemCount', { count: target?.length ?? 0, n: formatNumber(target?.length ?? 0) })
	);
	const locked = $derived(target?.some((id) => !eligible.has(id)) ? t('bulkEdit.changed') : '');
	const allSelected = $derived(eligible.size > 0 && chosen.length === eligible.size);
	function toggleAll() {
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
		target = undefined;
		await tick();
		if (done) focusDone(done);
	}
</script>

<div class="edit-bar" role="group" aria-label={t('bulkEdit.edit')}>
	<span role="status">{t('bulkEdit.selected', { n: formatNumber(chosen.length) })}</span>
	<div class="edit-actions">
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			disabled={!eligible.size || keeping}
			onclick={toggleAll}
		>
			{t(allSelected ? 'bulkEdit.clearSelection' : 'bulkEdit.selectAll')}
		</button>
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			disabled={keeping}
			bind:this={done}
			{@attach focusDone}
			onclick={ondone}>{t('common.done')}</button
		>
		{#if chosenLooks.length || keeping}
			<button
				class="bu-btn"
				data-variant="primary"
				type="button"
				aria-label={keepLabel}
				title={keepLabel}
				aria-busy={keeping || undefined}
				disabled={!ready.length || keeping}
				onclick={keep}
				><Check size={16} aria-hidden="true" /><span class="action-label">{keepLabel}</span></button
			>
		{/if}
		<button
			class="bu-btn"
			data-variant="danger"
			type="button"
			aria-label={t('bulkEdit.trash')}
			disabled={!chosen.length || keeping}
			onclick={() => (target = chosen)}
			><Trash2 size={16} aria-hidden="true" /><span class="action-label">{t('bulkEdit.trash')}</span
			></button
		>
	</div>
</div>

{#if target}
	<TrashDialog
		name={title}
		body={t(target.some((id) => worn.has(id)) ? 'bulkEdit.restoreWorn' : 'bulkEdit.restore')}
		{locked}
		onconfirm={confirm}
		oncancel={() => (target = undefined)}
	/>
{/if}

<style>
	.edit-bar,
	.edit-actions {
		display: flex;
		align-items: center;
		gap: 4px 8px;
		flex-wrap: wrap;
	}
	.edit-bar {
		justify-content: space-between;
		padding-block: 4px;
		padding-inline: 4px;
	}
	.edit-actions {
		margin-inline-start: auto;
	}
	@media (max-width: 420px), (max-width: 1000px) and (max-height: 540px) {
		.edit-bar {
			padding-inline: 0;
		}
		.edit-bar,
		.edit-actions {
			column-gap: 4px;
		}
		.action-label {
			display: none;
		}
		button.bu-btn {
			inline-size: 44px;
			padding-inline: 0;
		}
	}
	button {
		min-block-size: 44px;
	}
</style>
