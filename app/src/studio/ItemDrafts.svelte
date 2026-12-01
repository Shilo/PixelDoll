<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { app } from '../lib/app.svelte.ts';
	import { errorMessage } from '../lib/i18n.ts';
	import { defaultItemVariantCount } from '../lib/items/variations.ts';
	import { accountTier } from '../lib/pixellab/plans.ts';
	import type { DirectionName } from '../lib/rig/rig.ts';
	import type { CellKey } from '../lib/store/manifest.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { popoverFocus, selectedTab, successorFocus } from './experience/focus.ts';
	import { croppedThumbnail } from './experience/thumbnails.svelte.ts';
	import {
		ArrowLeft,
		Ban,
		ChevronRight,
		CircleAlert,
		EllipsisVertical,
		FolderOpen,
		Plus,
		Shirt,
		Trash2
	} from './icons.ts';
	import {
		acceptItemVariation,
		clearItemVariationPreview,
		compareItemVariationBatch,
		itemVariationReviewPoses,
		finishItemVariation,
		itemVariationBatches,
		itemVariationEligible,
		itemVariationFinishQuote,
		itemVariationQuote,
		previewItemVariation,
		startItemVariations,
		trashItemVariation,
		trashItemVariationBatch,
		type ItemVariationInput
	} from './itemVariations.svelte.ts';
	import { itemNameFrom } from './model.ts';
	import { openerLabel } from './openerLabel.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import type { EnhanceSpec } from './promptEnhance.ts';
	import PromptField from './PromptField.svelte';
	import Sprite from './Sprite.svelte';
	import { slotLabel } from './slots.ts';
	import { store, toast, ui } from './state.svelte.ts';
	import TrashDialog from './TrashDialog.svelte';

	let { slot, label, categoryPicker }: { slot: string; label: string; categoryPicker: Snippet } =
		$props();
	type Batch = ReturnType<typeof itemVariationBatches>[number];
	type Candidate = Batch['candidates'][number];
	type FinishOffer = NonNullable<Awaited<ReturnType<typeof itemVariationFinishQuote>>>;

	const uid = $props.id();
	const caseId = uid + '-case';
	const reviewLabel = (name: string, gens: number) =>
		t('itemDrafts.reviewFinish', { name, estimate: estimate(gens) });
	const createId = uid + '-create';
	const batches = $derived(itemVariationBatches());
	let panel = $state<HTMLElement>();
	let createButton = $state<HTMLButtonElement>();
	let activeId = $state('');
	let selectedId = $state('');
	let selectedPose = $state<CellKey>();
	let empty = $state(false);
	let trash = $state<{ name: string; batchId: string; candidateId?: string }>();
	const trashLocked = $derived.by(() => {
		const target = trash;
		if (!target) return false;
		const folder = batches.find((item) => item.id === target.batchId);
		return target.candidateId
			? folder?.candidates.find((item) => item.id === target.candidateId)?.discardable === false
			: folder?.trashable === false;
	});
	const batch = $derived(batches.find((item) => item.id === activeId));
	const selected = $derived(batch?.candidates.find((item) => item.id === selectedId));
	const reviewPoses = $derived(
		selected?.phase === 'complete' ? itemVariationReviewPoses(selected.id) : []
	);
	let finishOffer = $state<FinishOffer | null>(null);
	let pricing = $state(false);
	let reviewing = $state(false);
	let busy = $state(false);
	let creating = $state(false);
	let createOpen = $state(false);
	let announcement = $state('');
	let mounted = true;
	let request = 0;
	let name = $state('');
	let prompt = $state('');
	let count = $state<number>();
	let enhancing = $state(false);
	let advanced = $state(false);
	const choices = $derived.by(() => {
		if (!createOpen) return [];
		const quoteAt = (count: number) => itemVariationQuote({ slot, name: '', prompt: '', count });
		const single = quoteAt(1);
		return (single?.counts ?? []).flatMap((count) => {
			const price = count === 1 ? single : quoteAt(count);
			return price ? [{ ...price, count }] : [];
		});
	});
	const defaultCount = $derived(defaultItemVariantCount(choices, accountTier(app.balance)));
	const choiceIndex = $derived.by(() => {
		const selected = choices.findIndex((choice) => choice.count === count);
		return selected >= 0 ? selected : choices.findIndex((choice) => choice.count === defaultCount);
	});
	const quote = $derived(choices[choiceIndex]);
	const suggestedName = $derived(itemNameFrom(prompt) || label);
	const input: ItemVariationInput = $derived({
		slot,
		name: name.trim() || suggestedName,
		prompt: prompt.trim(),
		count: quote?.count ?? 1
	});
	const cell = $derived(store.project?.manifest.rig.cell);
	const enhanceSpec = $derived<EnhanceSpec | null>(
		cell
			? { kind: 'item', width: cell.w, height: cell.h, view: store.project?.manifest.rig.view }
			: null
	);
	const promptLimit = 600;
	const promptId = createId + '-prompt';
	const countId = createId + '-count';
	const costId = createId + '-cost';
	const enhanceScope = `item-draft-enhance:${crypto.randomUUID()}`;
	const estimate = (gens: number) => t('moves.estimate', { gens: formatNumber(gens) });
	const draftCount = (count: number) => t('itemDrafts.count', { count, n: formatNumber(count) });
	const status = (value: Batch['status'] | Candidate['phase']) => {
		switch (value) {
			case 'generating':
			case 'finishing':
				return t('activity.generating');
			case 'stopped':
				return t('paidReview.state.failed');
			case 'complete':
			case 'ready':
				return t('paidReview.state.ready');
			case 'preview':
				return t('itemDrafts.preview');
		}
	};
	function pose(key: string) {
		const [move, direction, frame] = key.split('/') as [string, DirectionName, string];
		return t('moveSheet.frameLabel', {
			move: displayMove(move, store.project?.manifest.rig.animations),
			direction: displayDirection(direction),
			number: formatNumber(Number(frame) + 1)
		});
	}
	function currentOutfit(compare = false, remove = false) {
		request++;
		empty = remove;
		if (compare) compareItemVariationBatch(activeId, remove);
		else clearItemVariationPreview();
		selectedPose = undefined;
		selectedId = '';
		finishOffer = null;
		reviewing = false;
		pricing = false;
	}
	async function closeCase() {
		const opener = uid + '-' + activeId;
		currentOutfit();
		activeId = '';
		await tick();
		(document.getElementById(opener) ?? createButton ?? selectedTab())?.focus();
	}
	onDestroy(() => {
		mounted = false;
		clearItemVariationPreview();
	});
	const focusHeading = (element: HTMLElement) =>
		element.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
	async function openCase(item: Batch) {
		activeId = item.id;
		currentOutfit(true);
		await tick();
		if (!panel) return;
		focusHeading(panel);
		panel.scrollIntoView({ block: 'nearest' });
	}
	async function moveToTrash() {
		if (!trash || trashLocked) return;
		const { batchId, candidateId } = trash;
		const land = successorFocus(
			document.getElementById(uid + '-tile-' + (candidateId ?? batchId)),
			() => panel?.querySelector<HTMLElement>('h3') ?? createButton ?? selectedTab()
		);
		if (candidateId) await trashItemVariation(batchId, candidateId);
		else await trashItemVariationBatch(batchId);
		trash = undefined;
		if (activeId === batchId) {
			if (!batches.some((entry) => entry.id === batchId)) {
				await closeCase();
				return;
			}
			if (selectedId === candidateId) currentOutfit(true);
		}
		await land();
	}
	async function openCreate() {
		createOpen = true;
		await tick();
		document.getElementById(createId + '-title')?.focus();
	}
	async function closeCreate() {
		createOpen = false;
		await tick();
		createButton?.focus();
	}
	async function choose(batch: Batch, candidate: Candidate) {
		const chosenRequest = ++request;
		selectedId = candidate.id;
		selectedPose = batch.key as CellKey;
		finishOffer = null;
		reviewing = false;
		pricing = candidate.phase === 'preview';
		try {
			previewItemVariation(batch.id, candidate.id);
			if (pricing) {
				const offer = await itemVariationFinishQuote(batch.id, candidate.id);
				if (chosenRequest === request) finishOffer = offer;
			}
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			if (chosenRequest === request) pricing = false;
		}
	}
	function stepBack() {
		if (createOpen) void closeCreate();
		else if (reviewing) void review(false);
		else void closeCase();
	}
	function shopEscape(node: HTMLElement) {
		function back(event: KeyboardEvent) {
			if (
				event.key !== 'Escape' ||
				event.repeat ||
				event.defaultPrevented ||
				document.fullscreenElement ||
				ui.sheet ||
				document.querySelector(':popover-open, dialog:modal') ||
				(event.target as HTMLElement).closest('select')
			)
				return;
			event.preventDefault();
			stepBack();
		}
		node.addEventListener('keydown', back);
		return () => node.removeEventListener('keydown', back);
	}
	async function review(show: boolean) {
		reviewing = show;
		await tick();
		if (panel) focusHeading(panel);
	}
	async function finish(batch: Batch, candidate: Candidate, offer: FinishOffer) {
		busy = true;
		try {
			await finishItemVariation(batch.id, candidate.id, offer);
			if (store.project?.manifest.items.some((item) => item.id === candidate.id))
				await leaveSaved(batch.id, candidate.id);
			else if (activeId === batch.id && selectedId === candidate.id) await review(false);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			busy = false;
		}
	}
	async function leaveSaved(batchId: string, id: string) {
		if (activeId !== batchId || selectedId !== id) return;
		currentOutfit();
		if (batches.some((entry) => entry.id === batchId)) {
			await review(false);
			return;
		}
		await closeCase();
	}
	$effect(() => {
		if (busy || trash || !activeId || !panel) return;
		const saved = store.project?.manifest.items.find((item) => item.id === selectedId);
		if (saved) {
			const batchId = activeId;
			untrack(() => void leaveSaved(batchId, saved.id));
		} else if (!batch) untrack(() => void closeCase());
		else if (selectedId && !selected) untrack(() => currentOutfit(true));
	});
	async function add(batch: Batch, candidate: Candidate) {
		busy = true;
		try {
			await acceptItemVariation(batch.id, candidate.id);
			announcement = t('itemDrafts.added', { name: candidate.name });
			await leaveSaved(batch.id, candidate.id);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			busy = false;
		}
	}
	async function create(event: SubmitEvent) {
		event.preventDefault();
		if (!quote || !input.prompt || creating || enhancing) return;
		creating = true;
		try {
			await startItemVariations(
				input,
				quote,
				(id) => void created(id),
				(preparing) => {
					if (mounted) creating = preparing;
				}
			);
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			creating = false;
		}
	}
	async function created(id: string) {
		if (!mounted) return;
		name = '';
		prompt = '';
		count = undefined;
		advanced = false;
		if (!createOpen) return;
		await closeCreate();
		document.getElementById(uid + '-' + id)?.focus();
	}
</script>

{#snippet trashMenu(name: string, batchId: string, candidateId?: string)}
	{@const menuId = uid + '-options-' + (candidateId ?? batchId)}
	<button
		class="bu-tile-more tile-more"
		type="button"
		popovertarget={menuId}
		aria-label={t('wardrobe.moreOptionsForName', { name })}><EllipsisVertical size={16} /></button
	>
	<div
		id={menuId}
		popover
		class="bu-popover-anchor"
		data-placement="bottom-end"
		ontoggle={(event) => popoverFocus(event)}
	>
		<PopoverArrow />
		<div class="bu-popover-surface bu-floating">
			<button
				class="bu-action"
				data-variant="quiet"
				type="button"
				onclick={(event) => {
					event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
					trash = { name, batchId, candidateId };
				}}><Trash2 size={16} />{openerLabel(t('common.moveToTrash'))}</button
			>
		</div>
	</div>
{/snippet}

{#if !batch && !createOpen}
	{#if !batches.length}
		<p class="shop-note">{t(slot ? 'itemDrafts.shopEmpty' : 'itemRoute.errors.variantSource')}</p>
	{/if}
	<div class="slot-tiles" data-rows>
		{#if itemVariationEligible(slot)}
			<button
				bind:this={createButton}
				class="bu-tile item-tile"
				type="button"
				data-variant="add"
				data-trail="shop.newDrafts"
				onclick={openCreate}
			>
				<span class="bu-tile-art" aria-hidden="true"><Plus size={26} /></span>
				<span class="tile-caption"
					><span class="bu-tile-label">{t('itemDrafts.newPreviews')}</span></span
				>
			</button>
		{/if}
		{#each batches as item (item.id)}
			<div class="tile-wrap" id={uid + '-tile-' + item.id} data-tile={item.id}>
				<button
					id={uid + '-' + item.id}
					class="bu-tile item-tile"
					type="button"
					data-item-draft-case
					onclick={() => openCase(item)}
				>
					<span class="bu-tile-art case-art" aria-hidden="true">
						{#each item.candidates
							.filter((candidate) => candidate.image)
							.slice(0, 3) as candidate (candidate.id)}
							{#if candidate.image}<Sprite
									img={croppedThumbnail(candidate.image) ?? candidate.image}
									k={2}
									limit={27}
									label=""
								/>{/if}
						{:else}
							<FolderOpen size={25} />
						{/each}
					</span>
					<span
						class="tile-caption generation-caption"
						title={slotLabel(store.project?.manifest, item.slot)}
					>
						<span class="generation-time bu-muted small">
							{item.status === 'ready' ? draftCount(item.candidates.length) : status(item.status)}
						</span>
						<span class="bu-tile-label tile-name">{item.name}</span>
					</span>
				</button>
				{@render trashMenu(item.name, item.id)}
			</div>
		{/each}
	</div>
{:else if batch}
	<section
		class="draft-case"
		id={caseId}
		bind:this={panel}
		aria-labelledby={caseId + '-title'}
		{@attach shopEscape}
	>
		<header class="shop-header">
			<button
				class="bu-action icon"
				data-variant="quiet"
				type="button"
				aria-label={t('common.back')}
				onclick={stepBack}
			>
				<ArrowLeft size={18} />
			</button>
			<h3 id={caseId + '-title'} tabindex="-1">
				{reviewing && selected ? t('itemDrafts.finish', { name: selected.name }) : batch.name}
			</h3>
		</header>
		<div class="draft-scroll">
			{#if reviewing && selected && finishOffer}
				<p class="muted small">{t('itemDrafts.sourcePose', { pose: pose(batch.key) })}</p>
				<p>{t('moves.frames', { count: finishOffer.frames })}</p>
				<p class="muted small">{t('itemDrafts.preserve')}</p>
				{#if selected.warning}
					<p class="draft-warning"><CircleAlert size={16} />{t('studioModel.health.look')}</p>
				{/if}
				<div class="draft-actions">
					<button
						class="bu-action"
						data-variant="primary"
						type="button"
						disabled={busy || selected.phase === 'finishing'}
						onclick={() => selected && finishOffer && finish(batch, selected, finishOffer)}
					>
						{busy || selected.phase === 'finishing'
							? status('finishing')
							: t('itemDrafts.generateFrames', { estimate: estimate(finishOffer.gens) })}
					</button>
				</div>
			{:else}
				{#if batch.status !== 'ready'}
					<p class="muted small" role="status">{status(batch.status)}</p>
				{/if}
				{#if batch.candidates.length}
					<div class="slot-tiles" data-rows role="group" aria-label={t('itemDrafts.previews')}>
						{#each [false, true] as remove (remove)}
							<button
								class="bu-tile item-tile"
								type="button"
								data-variant="empty"
								aria-pressed={!selectedId && empty === remove}
								disabled={busy}
								onclick={() => currentOutfit(true, remove)}
							>
								<span class="bu-tile-art" aria-hidden="true">
									{#if remove}<Ban size={24} />{:else}<Shirt size={24} />{/if}
								</span>
								<span class="tile-caption"
									><span class="bu-tile-label">
										{remove ? t('wardrobe.empty') : t('itemDrafts.currentOutfit')}
									</span></span
								>
							</button>
						{/each}
						{#each batch.candidates as candidate (candidate.id)}
							<div class="tile-wrap" id={uid + '-tile-' + candidate.id} data-tile={candidate.id}>
								<button
									class="bu-tile item-tile"
									type="button"
									aria-pressed={selectedId === candidate.id}
									disabled={!candidate.image || busy}
									onclick={() => choose(batch, candidate)}
								>
									<span class="bu-tile-art" aria-hidden="true">
										{#if candidate.image}<Sprite
												img={croppedThumbnail(candidate.image) ?? candidate.image}
												k={3}
												limit={65}
												label=""
											/>{/if}
									</span>
									<span class="tile-caption generation-caption">
										{#if candidate.phase === 'finishing' || candidate.phase === 'stopped' || candidate.warning}
											<span class="generation-time bu-muted small">
												{candidate.phase === 'finishing' || candidate.phase === 'stopped'
													? status(candidate.phase)
													: t('studioModel.health.look')}
											</span>
										{/if}
										<span class="bu-tile-label tile-name">{candidate.name}</span>
									</span>
								</button>
								{@render trashMenu(candidate.name, batch.id, candidate.id)}
							</div>
						{/each}
					</div>
				{/if}
			{/if}
			{#if selected && reviewPoses.length > 1}
				<select
					class="bu-select"
					aria-label={t('generationDetails.settings.frame')}
					bind:value={selectedPose}
					onchange={() => selected && previewItemVariation(batch.id, selected.id, selectedPose)}
				>
					{#each reviewPoses as key (key)}
						<option value={key}>{pose(key)}</option>
					{/each}
				</select>
			{/if}
			{#if selected?.phase === 'preview' && !pricing && !finishOffer}
				<p class="small muted" role="status">{t('itemDrafts.finishUnavailable')}</p>
			{/if}
		</div>
		{#if !reviewing && selected}
			<div class="selection-action">
				{#if selected.phase === 'complete' || (selected.phase === 'preview' && finishOffer?.gens === 0)}
					<button
						class="bu-action"
						data-variant="primary"
						type="button"
						aria-label={t('itemDrafts.addFree')}
						disabled={busy}
						onclick={() => selected && add(batch, selected)}
					>
						{t('itemDrafts.addShort')}
					</button>
				{:else if pricing}
					<span class="sr" role="status">{t('common.preparing')}</span>
				{:else if selected.phase === 'preview' && finishOffer}
					<button
						class="bu-action"
						data-variant="primary"
						type="button"
						aria-label={reviewLabel(selected.name, finishOffer.gens)}
						disabled={busy}
						onclick={() => review(true)}
					>
						{t('itemDrafts.finishShort', { estimate: estimate(finishOffer.gens) })}
					</button>
				{/if}
			</div>
		{/if}
	</section>
{:else if createOpen}
	<form id={createId} {@attach shopEscape} onsubmit={create} aria-labelledby={createId + '-title'}>
		<header class="shop-header">
			<button
				class="bu-action icon"
				data-variant="quiet"
				type="button"
				aria-label={t('common.back')}
				onclick={stepBack}
			>
				<ArrowLeft size={18} />
			</button>
			<h3 id={createId + '-title'} tabindex="-1">{t('itemDrafts.newPreviews')}</h3>
		</header>
		<div class="draft-scroll create">
			{@render categoryPicker()}

			{#if quote}
				<div class="pose-line">
					<label for={countId}>{t('itemDrafts.quantity')}</label>
					<span aria-hidden="true">{formatNumber(quote.count)}</span>
				</div>
				<input
					id={countId}
					class="bu-focus draft-count"
					type="range"
					min={0}
					max={choices.length - 1}
					step={1}
					value={choiceIndex}
					aria-valuetext={formatNumber(quote.count)}
					aria-describedby={costId}
					disabled={creating || choices.length < 2}
					oninput={(event) => (count = choices[event.currentTarget.valueAsNumber]?.count)}
				/>
				<p id={costId} class="pose-line muted small">
					<span
						>{t(quote.count === 1 ? 'itemDrafts.editAnimationPro' : 'itemDrafts.inpaintPro')}</span
					>
					<span>{estimate(quote.gens)}</span>
				</p>
				{#if quote.tier > Math.max(1, accountTier(app.balance) ?? 1)}
					<p class="muted small">{t('tierNotice.requiredTitle', { tier: quote.tier })}</p>
				{/if}
				<p class="muted small">
					{t('itemDrafts.sourcePose', { pose: pose(quote.key) })}
				</p>
			{/if}
			<div class="draft-prompt">
				<label for={promptId}>{t('common.prompt')}</label>
				<PromptField
					id={promptId}
					value={prompt}
					onvalue={(text) => (prompt = text)}
					spec={enhanceSpec}
					activity={{ scope: enhanceScope, label: t('create.form.enhancePrompt') }}
					bind:busy={enhancing}
					disabled={creating}
					maxOutput={promptLimit}
					maxlength={promptLimit}
					rows={2}
				/>
			</div>
			<details class="disclosure" bind:open={advanced}>
				<summary><ChevronRight size={14} />{t('common.advanced')}</summary>
				<div>
					<label class="draft-name">
						{t('itemDrafts.itemName')}
						<input
							class="bu-input"
							bind:value={name}
							placeholder={suggestedName}
							disabled={creating}
						/>
					</label>
				</div>
			</details>
			<div class="draft-actions">
				<button
					class="bu-action"
					data-variant="primary"
					type="submit"
					disabled={!quote || !input.prompt || creating || enhancing}
				>
					{creating
						? t('common.preparing')
						: quote
							? t('itemDrafts.generateCost', { estimate: estimate(quote.gens) })
							: t('itemDrafts.generate')}
				</button>
			</div>
		</div>
	</form>
{/if}

{#if trash}
	<TrashDialog
		name={trash.name}
		body={t(trash.candidateId ? 'itemDrafts.trashDraftBody' : 'itemDrafts.trashFolderBody')}
		locked={trashLocked ? t('itemDrafts.trashPendingWork') : ''}
		onlocked={() => (ui.sheet = 'activity')}
		onconfirm={moveToTrash}
		oncancel={() => (trash = undefined)}
	/>
{/if}

<span class="sr" role="status">{announcement}</span>

<style>
	.case-art {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1px;
	}
	.case-art > :global(*) {
		min-width: 0;
		max-width: 33%;
	}
	.shop-header {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-block-end: 6px;
	}
	.shop-header h3 {
		min-width: 0;
		margin: 0;
		font-size: 1rem;
		overflow-wrap: anywhere;
	}
	.shop-header button {
		flex: none;
		min-width: 44px;
		min-height: 44px;
	}
	.draft-scroll {
		display: grid;
		gap: 8px;
		min-width: 0;
		padding-block-end: 4px;
	}
	p {
		margin: 0;
	}
	.pose-line {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
	}
	.draft-count {
		min-height: 44px;
		accent-color: var(--bu-accent);
	}
	.draft-prompt {
		min-width: 0;
		display: grid;
		gap: 5px;
	}
	.shop-note {
		margin-block: 4px 12px;
	}
	.draft-case {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-rows: auto minmax(0, 1fr);
		height: 100%;
		align-items: center;
		column-gap: 6px;
	}
	.draft-case .shop-header {
		grid-area: 1 / 1;
		margin-block-end: 0;
	}
	.draft-case .shop-header h3 {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.draft-case .draft-scroll {
		grid-area: 2 / 1 / auto / -1;
		align-self: stretch;
		align-content: start;
		min-height: 0;
		overflow: auto;
		padding: 6px 3px 4px;
	}
	.selection-action {
		grid-area: 1 / 2;
	}
	.selection-action button {
		min-height: 44px;
		max-width: min(46vw, 160px);
		padding-inline: 8px;
		font-size: 0.85rem;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.slot-tiles {
		grid-template-columns: repeat(auto-fill, minmax(max(82px, calc((100% - 24px) / 4)), 1fr));
	}
	@media (max-width: 360px) {
		.draft-case .slot-tiles {
			grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
		}
	}

	.draft-actions {
		display: flex;
		justify-content: flex-end;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.draft-actions button {
		min-height: 44px;
		max-width: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.draft-warning {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.create label {
		display: grid;
		gap: 5px;
	}
	.create input {
		width: 100%;
	}
</style>
