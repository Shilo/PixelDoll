<script lang="ts">
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { untrack } from 'svelte';
	import { t } from 'svelte-whisper';
	import Sheet from './Sheet.svelte';
	import ItemGenerationList, {
		quoteRows,
		type ItemGenerationRow
	} from './ItemGenerationList.svelte';
	import ItemFitPicker from './ItemFitPicker.svelte';
	import ItemGenerationFooter from './ItemGenerationFooter.svelte';
	import { displayMove } from './displayMove.ts';
	import { clipMissingItems, pickedOffers, seeded } from './itemGeneration.ts';
	import { clipFitOffers } from './itemFitLabels.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import { doc, pendingMoves, queueMoves, store, ui, withKey } from './state.svelte.ts';
	import { setupRedoMoves } from '../lib/rig/setup.ts';
	import { unposedItemMoves } from './create.ts';
	import { displayNestedMessage } from '../lib/i18n.ts';
	import type { ItemDrawing } from '../lib/rig/rig.ts';

	// Equipment for a saved move or State, chosen together after the fact (its row menu in Moves or States).
	const projectId = untrack(() => doc.id);
	const clipId = untrack(() => ui.itemGeneration);
	const refit = untrack(() => ui.itemGenerationRefit);
	const initialItems = untrack(() => [...ui.itemGenerationChosen]);
	const project = $derived(doc.id === projectId ? store.project : null);
	const manifest = $derived(project?.manifest);
	const name = $derived(displayMove(clipId, manifest?.rig.animations ?? []));
	let selected = $state<string[]>(initialItems);
	const savedDrawing = $derived(currentItemDrawing());
	let picked = $state<ItemDrawing>();
	const choice = $derived(picked ?? savedDrawing);
	let overrides = $state<Partial<Record<string, ItemDrawing>>>({});
	let list = $state<HTMLDivElement>();
	const busyFor = (itemId: string) =>
		pendingMoves(projectId, itemId).some((spec) => spec.id === clipId);
	const candidates = $derived(
		manifest
			? refit
				? manifest.items.filter((item) => initialItems.includes(item.id))
				: clipMissingItems(manifest, clipId)
			: []
	);
	const rows = $derived.by((): ItemGenerationRow[] => {
		if (!manifest) return [];
		return candidates.map((item) => {
			if (busyFor(item.id)) return { item, offer: null, note: t('itemGeneration.inProgress') };
			const fits = clipFitOffers(manifest, item.id, clipId, {
				redo: setupRedoMoves(store.exportRecord),
				images: project?.images,
				replaceItemFrames: refit ? true : undefined
			});
			return { item, fits, offer: fits[overrides[item.id] ?? choice] };
		});
	});
	// Views kept without poses get no equipment: name them once instead of skipping them silently.
	const unposedNotes = $derived.by(() => {
		const offered = rows.find(({ offer }) => offer?.unposed.length)?.offer?.unposed;
		if (offered || !manifest) return offered ?? [];
		const redo = setupRedoMoves(store.exportRecord);
		const entry = rows
			.flatMap(({ item }) => unposedItemMoves(manifest, item.id, currentItemDrawing(), redo))
			.find((unposed) => unposed.move === clipId);
		return entry ? [entry.note] : [];
	});
	const { chosen, gens: total, specs, reviewsInTurn } = $derived(pickedOffers(rows, selected));
	const access = $derived(itemOfferAccess(manifest, specs));
	const available = $derived(
		rows.some(({ fits }) => fits && Object.values(fits).some((offer) => offer?.specs.length))
	);

	function generate() {
		if (ui.waitingForTab || !specs.length || access.error) return;
		const approved = $state.snapshot(specs);
		withKey(() => {
			// Connecting or another tab's handoff can take a while: skip items queued or finished meanwhile, so a stale
			// request cannot stop the rest of the batch.
			const missing = new Set(candidates.map((item) => item.id));
			const fresh = approved.filter(
				(spec) => spec.items.every((id) => missing.has(id)) && !spec.items.some(busyFor)
			);
			if (doc.id !== projectId || !fresh.length) return;
			void queueMoves(projectId, seeded(fresh));
			ui.sheet = 'move';
		}, access.minimumTier);
	}
	let focused = false;
	$effect(() => {
		// Focus the first item that can be chosen once the rows are in, and only then: later updates leave focus alone.
		if (focused || !list || !available) return;
		focused = true;
		untrack(() => list?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
	});
</script>

{#snippet foot()}
	<ItemGenerationFooter
		count={chosen.length}
		name={chosen.length === 1 ? chosen[0].item.name : undefined}
		replace={refit ? name : undefined}
		gens={total}
		disabled={!!ui.waitingForTab || !specs.length || !!access.error}
		onsubmit={generate}
		note={reviewsInTurn ? t('itemGeneration.reviewsInTurn') : undefined}
	/>
{/snippet}

<Sheet
	title={t('itemGeneration.title', { move: name })}
	back={ui.returnTo === 'clip' ? () => (ui.sheet = 'clip') : undefined}
	backTo={ui.returnTo === 'clip' ? name : undefined}
	onclose={() => (ui.sheet = null)}
	footer={available ? foot : undefined}
>
	{#if !manifest}
		<p class="notice small">{t('moveSheet.checkpoint.changed')}</p>
	{:else if !rows.length}
		<p class="notice small">{t('itemGeneration.allDrawn', { move: name })}</p>
	{:else}
		<p class="muted small note">
			{refit
				? t('itemGeneration.refitNote')
				: t(available ? 'moveSheet.checkpoint.chooseFor' : 'itemGeneration.noneAvailable', {
						move: name
					})}
		</p>
		{#if available}
			<ItemFitPicker
				value={choice}
				rows={quoteRows(rows, selected)}
				running={Object.keys(overrides).length
					? [...new Set(chosen.flatMap(({ offer }) => offer?.methods ?? []))]
					: undefined}
				disabled={!!ui.waitingForTab}
				onpick={(value) => {
					picked = value;
					overrides = {};
				}}
			/>
		{/if}
		{#if project}<ItemGenerationList
				{project}
				{rows}
				{choice}
				{overrides}
				onpick={(id, value) => (overrides[id] = value)}
				bind:selected
				bind:list
				disabled={!!ui.waitingForTab}
				label={t('moveSheet.checkpoint.titleItems')}
			/>{/if}
		{#if access.error}<p class="notice warn small" role="status">{access.error}</p>{/if}
		{#each unposedNotes as note, i (i)}<p class="notice warn small">
				{displayNestedMessage(note)}
			</p>{/each}
	{/if}
</Sheet>

<style>
	.note {
		margin-block: 0 10px;
	}
</style>
