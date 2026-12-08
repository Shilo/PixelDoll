<script lang="ts">
	import { untrack } from 'svelte';
	import { currentItemDrawing } from './settingsDefaults.svelte.ts';
	import { t } from 'svelte-whisper/svelte';
	import { formDrafts } from './formDrafts.ts';
	import Sheet from './Sheet.svelte';
	import ItemGenerationList, {
		quoteRows,
		type ItemGenerationRow
	} from './ItemGenerationList.svelte';
	import ItemFitPicker from './ItemFitPicker.svelte';
	import ItemGenerationFooter from './ItemGenerationFooter.svelte';
	import { displayMove } from './displayMove.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { pickedOffers, seeded } from './itemGeneration.ts';
	import { savedClipItemGeneration } from './savedClipItemGeneration.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import {
		activeStoredProject,
		doc,
		generationPurchase,
		openItemGeneration,
		openProject,
		queueMoves,
		store,
		toast,
		ui,
		withKey
	} from './state.svelte.ts';
	import { displayNestedMessage, errorMessage } from '../lib/i18n.ts';
	import type { ItemDrawing } from '../lib/rig/rig.ts';
	import { loadProject } from '../lib/store/project.ts';
	import { message } from '../lib/message.ts';
	import { stableStringify } from '../lib/image/hash.ts';

	// Equipment for a saved move or State, chosen together from its View and edit window.
	const projectId = untrack(() => doc.id);
	const clipId = untrack(() => ui.itemGeneration);
	const refit = untrack(() => ui.itemGenerationRefit);
	const initialItems = untrack(() => [...ui.itemGenerationChosen]);
	const project = $derived(doc.id === projectId ? store.project : null);
	const manifest = $derived(project?.manifest);
	const name = $derived(displayMove(clipId, manifest?.rig.animations ?? []));
	const draft = untrack(() =>
		formDrafts.itemGeneration?.projectId === projectId &&
		formDrafts.itemGeneration.clipId === clipId
			? formDrafts.itemGeneration
			: undefined
	);
	if (draft) formDrafts.itemGeneration = undefined;
	let selected = $state<string[]>(draft?.selected ?? initialItems);
	let picked = $state<ItemDrawing | undefined>(draft?.choice);
	const choice = $derived(picked ?? currentItemDrawing());
	let overrides = $state<Partial<Record<string, ItemDrawing>>>(draft?.overrides ?? {});
	let list = $state<HTMLDivElement>();
	const refitItems = refit ? initialItems : undefined;
	const generation = $derived(
		savedClipItemGeneration(project, projectId, clipId, { choice, overrides, refitItems })
	);
	const rows: ItemGenerationRow[] = $derived(
		generation.rows.map(({ item, offer, fits, pending }) => ({
			item,
			offer,
			fits,
			note: pending ? t('itemGeneration.inProgress') : undefined
		}))
	);
	const { available, unposedNote, unavailableReason } = $derived(generation);
	const { chosen, gens: total, specs, reviewsInTurn } = $derived(pickedOffers(rows, selected));
	const access = $derived(itemOfferAccess(manifest, specs, activeStoredProject(projectId)));

	function generate() {
		if (ui.waitingForTab || !specs.length || access.error) return;
		const ids = chosen.map(({ item }) => item.id);
		const approved = stableStringify(specs);
		const options = { choice, overrides: $state.snapshot(overrides), refitItems };
		const minimumTier = access.minimumTier;
		const back = ui.returnTo;
		const proceed = async () => {
			if (doc.id !== projectId) return;
			const { rec, project } = await loadProject(projectId);
			if (doc.id !== projectId) return;
			const fresh = pickedOffers(
				savedClipItemGeneration(project, projectId, clipId, options, rec).rows,
				ids
			);
			const freshAccess = itemOfferAccess(project.manifest, fresh.specs, rec);
			if (
				stableStringify(fresh.specs) !== approved ||
				freshAccess.minimumTier !== minimumTier ||
				freshAccess.error
			) {
				await openProject(projectId, { quiet: true });
				if (doc.id !== projectId) return;
				formDrafts.itemGeneration = {
					projectId,
					clipId,
					selected: ids,
					choice: options.choice,
					overrides: options.overrides
				};
				ui.returnTo = back;
				openItemGeneration(clipId, refitItems ?? ids, refit);
				toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
				return;
			}
			ui.sheet = 'move';
			await queueMoves(projectId, seeded(fresh.specs));
		};
		withKey(
			() => void proceed().catch((error) => toast(errorMessage(error), { tone: 'warning', error })),
			minimumTier,
			generationPurchase(`${formatList(chosen.map(({ item }) => item.name))} · ${name}`, total)
		);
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
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			{t('moveSheet.checkpoint.changed')}
		</p>
	{:else if !rows.length}
		<p class="bu-notice" data-size="compact" data-tone="neutral">
			{t('itemGeneration.allDrawn', { move: name })}
		</p>
	{:else}
		<p class="muted small note">
			{#if refit}{t('itemGeneration.refitNote')}
			{:else if available}{t('moveSheet.checkpoint.chooseFor', { move: name })}
			{:else if unavailableReason}{displayNestedMessage(unavailableReason)}
			{:else}{t('itemGeneration.noneAvailable', { move: name })}{/if}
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
		{#if access.error}<p class="bu-notice" data-size="compact" data-tone="warning" role="status">
				{access.error}
			</p>{/if}
		{#if unposedNote}<p class="bu-notice" data-size="compact" data-tone="warning">
				{displayNestedMessage(unposedNote)}
			</p>{/if}
	{/if}
</Sheet>

<style>
	.note {
		margin-block: 0 10px;
	}
</style>
