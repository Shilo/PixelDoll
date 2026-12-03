<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { Trash2 } from './icons.ts';
	import type { TileSelection } from './tileSelection.svelte.ts';
	import TrashDialog from './TrashDialog.svelte';

	let {
		selection,
		kind,
		name,
		eligible,
		worn,
		ontrash,
		ondone
	}: {
		selection: TileSelection;
		kind: 'items' | 'looks' | 'folders';
		name?: string;
		eligible: readonly string[];
		worn?: string | null;
		ontrash: (ids: readonly string[]) => Promise<void>;
		ondone: () => void;
	} = $props();

	let target = $state.raw<string[]>();
	$effect(() => {
		const available = eligible;
		untrack(() => selection.retain(available));
	});
	const chosen = $derived(eligible.filter((id) => selection.ids.has(id)));
	const countKey = $derived(
		kind === 'items'
			? 'bulkEdit.itemCount'
			: kind === 'looks'
				? 'bulkEdit.lookCount'
				: 'bulkEdit.folderCount'
	);
	const scopeName = $derived(
		t(countKey, { count: target?.length ?? 0, n: formatNumber(target?.length ?? 0) })
	);
	const title = $derived(name ? t('bulkEdit.from', { selection: scopeName, name }) : scopeName);
	const locked = $derived(
		target?.some((id) => !eligible.includes(id)) ? t('bulkEdit.changed') : ''
	);

	function focusDone(node: HTMLButtonElement) {
		node.focus({ preventScroll: true });
		node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	async function confirm() {
		if (!target?.length || locked) return;
		const done = ondone;
		await ontrash(target);
		target = undefined;
		await tick();
		done();
	}
</script>

<div class="edit-bar" role="group" aria-label={t('bulkEdit.edit')}>
	<span role="status">{t('bulkEdit.selected', { n: formatNumber(chosen.length) })}</span>
	<div class="edit-actions">
		<button
			class="bu-action"
			data-variant="quiet"
			type="button"
			{@attach focusDone}
			onclick={ondone}>{t('common.done')}</button
		>
		<button
			class="bu-btn"
			data-variant="danger"
			type="button"
			aria-label={t('bulkEdit.trash')}
			disabled={!chosen.length}
			onclick={() => (target = chosen)}
			><Trash2 size={16} aria-hidden="true" /><span class="trash-label">{t('bulkEdit.trash')}</span
			></button
		>
	</div>
</div>

{#if target}
	<TrashDialog
		name={title}
		body={t(worn && target.includes(worn) ? 'bulkEdit.restoreWorn' : 'bulkEdit.restore')}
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
		.trash-label {
			display: none;
		}
		button[data-variant='danger'] {
			inline-size: 44px;
			padding-inline: 0;
		}
	}
	button {
		min-block-size: 44px;
	}
</style>
