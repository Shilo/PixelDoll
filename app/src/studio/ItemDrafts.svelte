<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { formatNumber, t } from 'svelte-whisper';
	import { app } from '../lib/app.svelte.ts';
	import { errorMessage } from '../lib/i18n.ts';
	import { accountTier } from '../lib/pixellab/plans.ts';
	import type { DirectionName } from '../lib/rig/rig.ts';
	import type { CellKey } from '../lib/store/manifest.ts';
	import travelCase from '../ui/variation-case.png?url';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import { popoverFocus } from './experience/focus.ts';
	import { croppedThumbnail } from './experience/thumbnails.svelte.ts';
	import { CircleAlert, Plus, X } from './icons.ts';
	import {
		acceptItemVariation,
		clearItemVariationPreview,
		compareItemVariationOutfit,
		itemVariationReviewPoses,
		finishItemVariation,
		itemVariationBatches,
		itemVariationEligible,
		itemVariationFinishQuote,
		itemVariationQuote,
		previewItemVariation,
		startItemVariations,
		type ItemVariationInput
	} from './itemVariations.svelte.ts';
	import PopoverArrow from './PopoverArrow.svelte';
	import Sprite from './Sprite.svelte';
	import { store, toast } from './state.svelte.ts';

	let { slot, label, query }: { slot: string; label: string; query: string } = $props();
	type Batch = ReturnType<typeof itemVariationBatches>[number];
	type Candidate = Batch['candidates'][number];
	type FinishOffer = NonNullable<Awaited<ReturnType<typeof itemVariationFinishQuote>>>;

	const uid = $props.id();
	const caseId = uid + '-case';
	const createId = uid + '-create';
	const portrait = new MediaQuery('(max-width: 900px) and (orientation: portrait)');
	const placement = $derived(portrait.current ? 'bottom-start' : 'left-start');
	const batches = $derived(itemVariationBatches(slot, query, label));
	let panel = $state<HTMLElement>();
	let createButton = $state<HTMLButtonElement>();
	let activeId = $state('');
	let selectedId = $state('');
	let selectedPose = $state<CellKey>();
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
	let request = 0;
	let name = $state('');
	let prompt = $state('');
	let count = $state<number>();
	const singleQuote = $derived(itemVariationQuote({ slot, name: '', prompt: '', count: 1 }));
	const counts = $derived(singleQuote?.counts ?? [1]);
	const defaultCount = $derived.by(() => {
		const tier = Math.max(1, accountTier(app.balance) ?? 1);
		return (
			counts.findLast((candidate) => {
				const quote = itemVariationQuote({ slot, name: '', prompt: '', count: candidate });
				return quote && quote.tier <= tier;
			}) ?? 1
		);
	});
	const input: ItemVariationInput = $derived({
		slot,
		name: name.trim(),
		prompt: prompt.trim(),
		count: count ?? defaultCount
	});
	const quote = $derived(input.name && input.prompt ? itemVariationQuote(input) : null);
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
	function position(event: {
		currentTarget: HTMLElement;
		newState: string;
		source?: Element | null;
	}) {
		const element = event.currentTarget;
		const rail = portrait.current && element.closest('.equipment-rail')?.getBoundingClientRect();
		const dock = event.newState === 'open' && rail;
		if (dock) element.style.setProperty('--draft-deck', Math.max(0, dock.height - 16) + 'px');
		else element.style.removeProperty('--draft-deck');
		popoverFocus(event, false, dock ? new DOMRect(dock.left + 8, dock.top, 0, 0) : undefined);
	}
	function reposition() {
		requestAnimationFrame(() => {
			for (const id of [caseId, createId]) {
				const element = document.getElementById(id);
				if (element?.matches(':popover-open'))
					position({ currentTarget: element, newState: 'open' });
			}
		});
	}
	function currentOutfit(keepPose = false) {
		request++;
		if (keepPose) compareItemVariationOutfit();
		else clearItemVariationPreview();
		selectedPose = undefined;
		selectedId = '';
		finishOffer = null;
		reviewing = false;
		pricing = false;
	}
	function beforeCaseToggle(event: ToggleEvent) {
		if (event.newState !== 'closed') return;
		currentOutfit();
		activeId = '';
	}
	onDestroy(() => {
		if (activeId) currentOutfit();
		for (const id of [caseId, createId]) {
			const element = document.getElementById(id);
			if (element?.matches(':popover-open')) {
				element.hidePopover();
				position({ currentTarget: element, newState: 'closed' });
			}
		}
	});
	const focusHeading = (element: HTMLElement) =>
		element.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
	function panelToggle(event: ToggleEvent & { currentTarget: HTMLElement }) {
		position(event);
		const element = event.currentTarget;
		if (event.newState === 'open')
			requestAnimationFrame(() => {
				if (element.matches(':popover-open')) focusHeading(element);
			});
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
	async function review(show: boolean) {
		reviewing = show;
		await tick();
		if (panel?.matches(':popover-open')) focusHeading(panel);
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
		const grid = panel?.closest('.slot-tiles');
		panel?.hidePopover();
		await tick();
		const tile = grid?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`);
		(tile || grid?.querySelector<HTMLElement>('[data-item-draft-case]') || createButton)?.focus();
	}
	$effect(() => {
		if (busy || !activeId || !panel) return;
		const saved = store.project?.manifest.items.find((item) => item.id === selectedId);
		if (saved) {
			const batchId = activeId;
			untrack(() => void leaveSaved(batchId, saved.id));
		} else if (!batch && !selectedId) untrack(() => panel?.hidePopover());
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
		if (!quote || creating) return;
		const formPanel = (event.currentTarget as HTMLElement).closest<HTMLElement>('[popover]');
		const before = new Set(batches.map((entry) => entry.id));
		creating = true;
		try {
			if (!(await startItemVariations(input, quote))) return;
			name = '';
			prompt = '';
			count = undefined;
			if (formPanel?.matches(':popover-open')) {
				formPanel.hidePopover();
				await tick();
				const added = batches.find((entry) => !before.has(entry.id));
				if (added) document.getElementById(uid + '-' + added.id)?.focus();
			}
		} catch (error) {
			toast(errorMessage(error), { tone: 'danger', error });
		} finally {
			creating = false;
		}
	}
</script>

<svelte:window onresize={reposition} />

{#snippet closeButton(id: string)}
	<button
		class="bu-action icon"
		data-variant="quiet"
		type="button"
		aria-label={t('common.close')}
		popovertarget={id}
		popovertargetaction="hide"><X size={16} /></button
	>
{/snippet}

{#each batches as item (item.id)}
	{@const countText = draftCount(item.candidates.length)}
	{@const stateText = item.status === 'ready' ? countText : status(item.status)}
	<button
		id={uid + '-' + item.id}
		class="bu-tile item-tile"
		type="button"
		popovertarget={caseId}
		aria-expanded={activeId === item.id}
		data-item-draft-case
		onclick={() => {
			if (!panel?.matches(':popover-open')) activeId = item.id;
		}}
	>
		<span class="bu-tile-art case-art" aria-hidden="true"><img src={travelCase} alt="" /></span>
		<span
			class={[
				'tile-caption generation-caption',
				{ 'with-diacritics': /\p{M}/u.test((item.name + stateText).normalize('NFD')) }
			]}
		>
			<span class="generation-time bu-muted small">{stateText}</span>
			<span class="bu-tile-label tile-name">{item.name}</span>
		</span>
	</button>
{/each}

<div
	id={caseId}
	bind:this={panel}
	class={['bu-popover-anchor item-drafts', { docked: portrait.current }]}
	data-placement={placement}
	popover
	role="dialog"
	aria-labelledby={caseId + '-title'}
	onbeforetoggle={beforeCaseToggle}
	ontoggle={panelToggle}
>
	<PopoverArrow />
	<div class="bu-popover-surface bu-floating draft-surface">
		<header>
			<h3 id={caseId + '-title'} tabindex="-1">
				{reviewing && selected
					? t('itemDrafts.finish', { name: selected.name })
					: batch
						? t('itemDrafts.tryOn', { name: batch.name })
						: t('itemDrafts.previews')}
			</h3>
			{@render closeButton(caseId)}
		</header>
		{#if batch}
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
							data-variant="quiet"
							type="button"
							onclick={() => review(false)}
						>
							{t('common.back')}
						</button>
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
					<div class="pose-line">
						<p class="muted small">
							{batch.status === 'ready'
								? t('itemDrafts.sourcePose', { pose: pose(batch.key) })
								: status(batch.status)}
						</p>
						<button
							class="bu-action"
							data-variant="quiet"
							type="button"
							aria-pressed={!selected}
							disabled={busy}
							onclick={() => currentOutfit(true)}>{t('itemDrafts.currentOutfit')}</button
						>
					</div>
					{#if selected && reviewPoses.length > 1}
						<select
							class="bu-select"
							aria-label={t('generationDetails.settings.frame')}
							bind:value={selectedPose}
							onchange={() => selected && previewItemVariation(batch.id, selected.id, selectedPose)}
						>
							{#each reviewPoses as key (key)}<option value={key}>{pose(key)}</option>{/each}
						</select>
					{/if}
					{#if batch.candidates.length}
						<div class="draft-grid" role="group" aria-label={t('itemDrafts.previews')}>
							{#each batch.candidates as candidate (candidate.id)}
								{@const img = candidate.image
									? (croppedThumbnail(candidate.image) ?? candidate.image)
									: null}
								<button
									class="bu-tile draft-tile"
									type="button"
									aria-pressed={selectedId === candidate.id}
									disabled={!img || busy}
									onclick={() => choose(batch, candidate)}
								>
									<span class="bu-tile-art" aria-hidden="true">
										{#if img}<Sprite {img} k={3} limit={42} label="" />{/if}
									</span>
									<span class="bu-tile-label">{candidate.name}</span>
									{#if candidate.phase === 'finishing' || candidate.phase === 'stopped' || candidate.warning}
										<span class="small muted draft-status">
											{#if candidate.phase === 'finishing' || candidate.phase === 'stopped'}
												{status(candidate.phase)}
											{/if}
											{#if candidate.warning}
												<span class="draft-warning">
													<CircleAlert size={13} />{t('studioModel.health.look')}
												</span>
											{/if}
										</span>
									{/if}
								</button>
							{/each}
						</div>
					{/if}
					{#if selected}
						<div class="draft-actions">
							{#if selected.phase === 'complete' || (selected.phase === 'preview' && finishOffer?.gens === 0)}
								<button
									class="bu-action"
									type="button"
									data-variant="primary"
									disabled={busy}
									onclick={() => selected && add(batch, selected)}>{t('itemDrafts.addFree')}</button
								>
							{:else if pricing}
								<p class="small muted" role="status">{t('common.preparing')}</p>
							{:else if selected.phase === 'preview' && finishOffer}
								<button
									class="bu-action"
									type="button"
									data-variant="primary"
									disabled={busy}
									onclick={() => review(true)}
								>
									{t('itemDrafts.reviewFinish', {
										name: selected.name,
										estimate: estimate(finishOffer.gens)
									})}
								</button>
							{:else if selected.phase === 'preview'}
								<p class="small muted" role="status">{t('itemDrafts.finishUnavailable')}</p>
							{/if}
						</div>
					{/if}
				{/if}
			</div>
		{/if}
	</div>
</div>

{#if (!query.trim() && itemVariationEligible(slot)) || creating || createOpen}
	<button
		bind:this={createButton}
		class="bu-tile item-tile"
		type="button"
		data-variant="add"
		data-trail="wardrobe.newPreviews"
		popovertarget={createId}
	>
		<span class="bu-tile-art" aria-hidden="true"><Plus size={26} /></span>
		<span class="tile-caption"
			><span class="bu-tile-label">{t('itemDrafts.newPreviews')}</span></span
		>
	</button>
	<div
		id={createId}
		class={['bu-popover-anchor item-drafts', { docked: portrait.current }]}
		data-placement={placement}
		popover
		role="dialog"
		aria-labelledby={createId + '-title'}
		onbeforetoggle={(event) => (createOpen = event.newState === 'open')}
		ontoggle={panelToggle}
	>
		<PopoverArrow />
		<form class="bu-popover-surface bu-floating draft-surface" onsubmit={create}>
			<header>
				<h3 id={createId + '-title'} tabindex="-1">
					{t('itemDrafts.newInSlot', { slot: label })}
				</h3>
				{@render closeButton(createId)}
			</header>
			<div class="draft-scroll create">
				<label>
					{t('itemDrafts.itemName')}
					<input class="bu-input" bind:value={name} required />
				</label>
				<label>
					{t('common.prompt')}
					<textarea class="bu-input" bind:value={prompt} rows="2" required></textarea>
				</label>
				<label>
					{t('itemDrafts.quantity')}
					<select
						class="bu-select"
						value={input.count}
						onchange={(event) => (count = Number(event.currentTarget.value))}
					>
						{#each counts as amount (amount)}
							<option value={amount}>{formatNumber(amount)}</option>
						{/each}
					</select>
				</label>
				{#if quote}<p class="muted small">
						{t('itemDrafts.sourcePose', { pose: pose(quote.key) })}
					</p>{/if}
				<div class="draft-actions">
					<button
						class="bu-action"
						data-variant="primary"
						type="submit"
						disabled={!quote || creating}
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
	</div>
{/if}

<span class="sr" role="status">{announcement}</span>

<style>
	.case-art img {
		width: min(64px, 100%);
		height: auto;
	}
	.item-drafts {
		width: min(350px, calc(100vw - 16px));
	}
	.docked :global(.bu-popover-arrow) {
		visibility: hidden;
	}
	.docked .draft-surface {
		/* Keep the portrait deck below the stage. Floating UI also caps the surface to the viewport. */
		max-height: var(--draft-deck) !important;
	}
	.draft-surface {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	header {
		display: flex;
		flex: none;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		padding: 4px 12px;
	}
	header h3 {
		min-width: 0;
		margin: 0;
		font-size: 1rem;
		overflow-wrap: anywhere;
	}
	header button {
		flex: none;
		min-width: 44px;
		min-height: 44px;
	}
	.draft-scroll {
		display: grid;
		grid-auto-rows: max-content;
		gap: 8px;
		min-height: 0;
		overflow: auto;
		padding: 3px 12px 12px;
	}
	p {
		margin: 0;
	}
	.pose-line,
	.draft-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.pose-line {
		justify-content: space-between;
	}
	.draft-actions {
		justify-content: flex-end;
	}
	.draft-actions:empty {
		display: none;
	}
	:is(.draft-actions, .pose-line) button {
		min-height: 44px;
		max-width: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.draft-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		padding: 3px;
	}
	.draft-tile {
		min-width: 0;
		padding: 4px;
		font-size: 0.8rem;
	}
	.draft-tile .bu-tile-label {
		max-width: 100%;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.draft-tile .bu-tile-art {
		min-height: 42px;
	}
	.draft-warning {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
	}
	.draft-warning :global(svg) {
		flex: none;
	}
	.draft-status {
		max-width: 100%;
		overflow-wrap: anywhere;
	}
	.create label {
		display: grid;
		gap: 5px;
	}
	.create :is(input, textarea, select) {
		width: 100%;
	}
	@media (max-width: 360px) {
		.docked .draft-grid {
			grid-auto-flow: column;
			grid-auto-columns: minmax(74px, 31%);
			grid-template-columns: none;
			overflow-x: auto;
		}
	}
</style>
