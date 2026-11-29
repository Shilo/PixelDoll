<script lang="ts" module>
	let selectionToReview: { projectId: string; clipId: string; selected: string[] } | undefined;
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { t } from 'svelte-whisper';
	import Sheet from './Sheet.svelte';
	import ItemGenerationList, { type ItemGenerationRow } from './ItemGenerationList.svelte';
	import ItemGenerationFooter from './ItemGenerationFooter.svelte';
	import { displayMove } from './displayMove.ts';
	import { formatList } from './displayDirectionProblem.ts';
	import { pickedOffers, seeded } from './itemGeneration.ts';
	import { savedClipItemGeneration } from './savedClipItemGeneration.ts';
	import { itemOfferAccess } from './itemOfferAccess.ts';
	import {
		doc,
		generationPurchase,
		queueMoves,
		store,
		toast,
		ui,
		withKey
	} from './state.svelte.ts';
	import { displayNestedMessage } from '../lib/i18n.ts';
	import { message } from '../lib/message.ts';
	import { stableStringify } from '../lib/image/hash.ts';

	// Equipment for a saved move or State, chosen together from its View and edit window.
	const projectId = untrack(() => doc.id);
	const clipId = untrack(() => ui.itemGeneration);
	const project = $derived(doc.id === projectId ? store.project : null);
	const manifest = $derived(project?.manifest);
	const name = $derived(displayMove(clipId, manifest?.rig.animations ?? []));
	let selected = $state<string[]>(
		untrack(() =>
			selectionToReview?.projectId === projectId && selectionToReview.clipId === clipId
				? selectionToReview.selected
				: []
		)
	);
	selectionToReview = undefined;
	let list = $state<HTMLDivElement>();
	const generation = $derived(savedClipItemGeneration(project, projectId, clipId));
	const rows: ItemGenerationRow[] = $derived(
		generation.rows.map(({ item, offer, pending }) => ({
			item,
			offer,
			note: pending ? t('itemGeneration.inProgress') : undefined
		}))
	);
	const { available, unposedNote, unavailableReason } = $derived(generation);
	const { chosen, gens: total, specs } = $derived(pickedOffers(rows, selected));
	const access = $derived(itemOfferAccess(manifest, specs));

	function generate() {
		if (ui.waitingForTab || !specs.length || access.error) return;
		const picked = chosen.map(({ item }) => item.id);
		const approved = stableStringify(specs);
		const minimumTier = access.minimumTier;
		withKey(
			() => {
				if (doc.id !== projectId) return;
				const fresh = pickedOffers(
					savedClipItemGeneration(store.project, projectId, clipId).rows,
					picked
				);
				const freshAccess = itemOfferAccess(store.project?.manifest, fresh.specs);
				if (!fresh.specs.length) return;
				if (
					stableStringify(fresh.specs) !== approved ||
					freshAccess.minimumTier !== minimumTier ||
					freshAccess.error
				) {
					selectionToReview = { projectId, clipId, selected: picked };
					ui.itemGeneration = clipId;
					ui.sheet = 'itemGeneration';
					toast(message('stateGeneration.changed'), { tone: 'warning', report: false });
					return;
				}
				void queueMoves(projectId, seeded(fresh.specs));
				ui.sheet = 'move';
			},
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
		gens={total}
		disabled={!!ui.waitingForTab || !specs.length || !!access.error}
		onsubmit={generate}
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
			{#if available}{t('moveSheet.checkpoint.chooseFor', { move: name })}
			{:else if unavailableReason}{displayNestedMessage(unavailableReason)}
			{:else}{t('itemGeneration.noneAvailable', { move: name })}{/if}
		</p>
		{#if project}<ItemGenerationList
				{project}
				{rows}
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
