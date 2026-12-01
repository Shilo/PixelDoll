<script lang="ts">
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import Sprite from './Sprite.svelte';
	import PopoverArrow from './PopoverArrow.svelte';
	import { FolderOpen, Plus, X, Layers2, Shirt } from './icons.ts';
	import { popoverFocus } from './experience/focus.ts';
	import { crop } from './model.ts';
	import {
		mockup,
		mockupLayer,
		mockText,
		variations,
		type FolderStyle
	} from './variationMockup.svelte.ts';
	import travelCase from '../ui/variation-case.png?url';
	import chest from '../ui/variation-chest.png?url';

	let { treatment }: { treatment: FolderStyle } = $props();
	type Batch = { id: number; name: string; candidates: number[] };
	type Finished = { id: number; name: string; index: number };
	const prefix = $props.id();
	const portrait = new MediaQuery('(max-width: 900px) and (orientation: portrait)');
	const placement = $derived(portrait.current ? 'bottom-start' : 'left-start');
	let batches = $state<Batch[]>([
		{ id: 1, name: mockText('trailPants'), candidates: [0, 1, 2, 3] },
		{ id: 2, name: mockText('patchedPants'), candidates: [4] }
	]);
	let finished = $state<Finished[]>([]);
	let nextId = 3;
	let open = $state<number | null>(null);
	let selected = $state<number | null>(null);
	let finishedPreview = $state<number | null>(null);
	let phase = $state<'choose' | 'review' | 'ready'>('choose');
	let name = $state('');
	let quantity = $state(3);
	let announcement = $state('');
	const free = $derived(mockup.scenario === 'eastStill');
	const east = $derived(mockup.scenario === 'eastWalk');
	const pose = $derived(mockText(free || east ? 'east' : 'south'));
	const cost = $derived(east ? 3 : 19);
	const thumbnails = $derived(
		variations.map((_, index) => {
			const img = mockupLayer(index);
			return img ? crop(img) : null;
		})
	);
	const textOf = (index: number) => mockText(variations[index]);
	const countOf = (n: number) => mockText(n === 1 ? 'oneDraft' : 'draftCount', { n });
	const popoverId = (id: number) => prefix + '-batch-' + id;
	const tileId = (id: number) => prefix + '-tile-' + id;

	function baseline() {
		mockup.step = 'prompt';
		mockup.baseline = false;
		finishedPreview = null;
	}
	function preview(index: number) {
		mockup.selected = index;
		mockup.step = 'try';
		mockup.baseline = false;
	}
	function choose(index: number) {
		selected = index;
		preview(index);
	}
	function position(
		event: { currentTarget: HTMLElement; newState: string; source?: Element | null },
		focusFirst = false
	) {
		const panel = event.currentTarget;
		const rail = panel.closest('.equipment-rail')?.getBoundingClientRect();
		const docked = portrait.current && event.newState === 'open' && rail;
		if (docked) panel.style.setProperty('--folder-deck', Math.max(0, rail.height - 16) + 'px');
		else panel.style.removeProperty('--folder-deck');
		const anchor = docked ? new DOMRect(rail.left + 8, rail.top, 0, 0) : undefined;
		popoverFocus(event, focusFirst, anchor);
	}
	function reposition() {
		requestAnimationFrame(() => {
			const visible = document.getElementById(popoverId(open ?? 0));
			if (visible?.matches(':popover-open')) position({ currentTarget: visible, newState: 'open' });
		});
	}
	function toggleBatch(event: ToggleEvent & { currentTarget: HTMLElement }, batch: Batch) {
		const panel = event.currentTarget;
		position(event);
		if (event.newState === 'open') {
			open = batch.id;
			selected = null;
			phase = 'choose';
			baseline();
			requestAnimationFrame(() => {
				if (panel.matches(':popover-open')) panel.querySelector<HTMLElement>('h3')?.focus();
			});
		} else if (open === batch.id) {
			open = null;
			baseline();
		}
	}
	async function openPhase(batch: Batch, next: typeof phase) {
		phase = next;
		await tick();
		document.getElementById(popoverId(batch.id))?.querySelector<HTMLElement>('h3')?.focus();
	}
	async function addToWardrobe(batch: Batch, index: number) {
		const label = textOf(index);
		const id = nextId++;
		finished.push({ id, name: label, index });
		batch.candidates = batch.candidates.filter((candidate) => candidate !== index);
		selected = null;
		phase = 'choose';
		baseline();
		announcement = mockText('sampleAdded', { name: label });
		if (batch.candidates.length) {
			await openPhase(batch, 'choose');
		} else {
			document.getElementById(popoverId(batch.id))?.hidePopover();
			batches = batches.filter((entry) => entry.id !== batch.id);
			open = null;
			await tick();
			document.getElementById(tileId(id))?.focus();
		}
	}
	async function createBatch(event: SubmitEvent) {
		event.preventDefault();
		const batch = {
			id: nextId++,
			name: name.trim() || mockText('trailPants'),
			candidates: variations.slice(0, quantity).map((_, index) => index)
		};
		document.getElementById(popoverId(0))?.hidePopover();
		batches.push(batch);
		name = '';
		await tick();
		document.getElementById(tileId(batch.id))?.focus();
		announcement = mockText('sampleCreated', { name: batch.name });
	}
</script>

<svelte:window onresize={reposition} />

{#snippet art(index: number)}
	{#if thumbnails[index]}<Sprite img={thumbnails[index]} k={3} limit={42} label="" />{/if}
{/snippet}

{#each batches as batch (batch.id)}
	<button
		id={tileId(batch.id)}
		class="bu-tile item-tile"
		type="button"
		popovertarget={popoverId(batch.id)}
		aria-expanded={open === batch.id}
		aria-label={mockText('openBatch', {
			name: batch.name,
			count: countOf(batch.candidates.length)
		})}
	>
		<span class="bu-tile-art folder-art" aria-hidden="true">
			{#if treatment === 'case'}<img src={travelCase} alt="" />
			{:else if treatment === 'chest'}<img src={chest} alt="" />
			{:else if treatment === 'swatches'}<Layers2 size={33} />
			{:else}<FolderOpen size={35} />{/if}
		</span>
		<span class="bu-tile-label small">{batch.name}</span>
		<span class="small muted folder-count">{countOf(batch.candidates.length)}</span>
	</button>
	<div
		id={popoverId(batch.id)}
		class={['bu-popover-anchor mock-folder', { docked: portrait.current }]}
		data-placement={placement}
		popover
		role="dialog"
		aria-labelledby={popoverId(batch.id) + '-title'}
		ontoggle={(event) => toggleBatch(event, batch)}
	>
		<PopoverArrow />
		<div class="bu-popover-surface bu-floating folder-surface">
			<header>
				<h3 id={popoverId(batch.id) + '-title'} tabindex="-1">
					{phase === 'review' && selected !== null
						? mockText('finish', { name: textOf(selected) })
						: phase === 'ready' && selected !== null
							? mockText('ready', { name: textOf(selected) })
							: mockText('tryBatch', { name: batch.name })}
				</h3>
				<button
					type="button"
					class="bu-action icon"
					data-variant="quiet"
					aria-label={mockText('closeTryOn')}
					popovertarget={popoverId(batch.id)}
					popovertargetaction="hide"><X size={16} /></button
				>
			</header>
			<div class="folder-scroll">
				{#if phase === 'choose'}
					<div class="pose-line">
						<p class="muted small">{pose}</p>
						<button
							type="button"
							class="bu-action"
							data-variant="quiet"
							aria-pressed={selected !== null && mockup.step === 'prompt'}
							onclick={baseline}>{mockText('current')}</button
						>
					</div>
					<div class="draft-grid" role="group" aria-label={mockText('itemDrafts')}>
						<button
							type="button"
							class="bu-tile baseline-tile"
							aria-pressed={selected !== null && mockup.step === 'prompt'}
							onclick={baseline}
						>
							<span class="bu-tile-art" aria-hidden="true"><Shirt size={22} /></span>
							<span class="bu-tile-label">{mockText('current')}</span>
						</button>
						{#each batch.candidates as index (index)}
							<button
								class="bu-tile draft-tile"
								type="button"
								data-selected={(selected === index && mockup.step !== 'prompt') || undefined}
								aria-pressed={selected === index && mockup.step !== 'prompt'}
								onclick={() => choose(index)}
							>
								<span class="bu-tile-art" aria-hidden="true">{@render art(index)}</span>
								<span class="bu-tile-label">{textOf(index)}</span>
							</button>
						{/each}
					</div>
				{:else if phase === 'review'}
					<p>{mockText(east ? 'eastCoverage' : 'fullCoverage')}</p>
					<p class="muted small">{mockText('preserve')}</p>
				{:else}
					<p class="muted small">{mockText('sampleReady')}</p>
				{/if}
			</div>
			<footer>
				<p class="muted small">{mockText('sample')}</p>
				{#if selected !== null}
					{@const index = selected}
					{#if phase === 'ready' || free}
						<button
							type="button"
							class="bu-action"
							data-variant="primary"
							onclick={() => void addToWardrobe(batch, index)}
							>{mockText(free ? 'addFree' : 'addWardrobe')}</button
						>
					{:else if phase === 'review'}
						<button
							type="button"
							class="bu-action"
							data-variant="quiet"
							onclick={() => void openPhase(batch, 'choose')}>{mockText('backToVariants')}</button
						>
						<button
							type="button"
							class="bu-action"
							data-variant="primary"
							onclick={() => void openPhase(batch, 'ready')}
							>{mockText('finishCost', { cost })}</button
						>
					{:else}
						<button
							type="button"
							class="bu-action"
							data-variant="primary"
							onclick={() => void openPhase(batch, 'review')}
							>{mockText('finishChoice', { name: textOf(index), cost })}</button
						>
					{/if}
				{:else}
					<p class="small">{mockText('chooseDraft')}</p>
				{/if}
			</footer>
		</div>
	</div>
{/each}

{#each finished as item (item.id)}
	<button
		id={tileId(item.id)}
		type="button"
		class="bu-tile item-tile"
		data-selected={finishedPreview === item.id || undefined}
		aria-pressed={finishedPreview === item.id}
		onclick={() => {
			if (finishedPreview === item.id) baseline();
			else {
				finishedPreview = item.id;
				preview(item.index);
			}
		}}
	>
		<span class="bu-tile-art" aria-hidden="true">{@render art(item.index)}</span>
		<span class="bu-tile-label small">{item.name}</span>
	</button>
{/each}

<button class="bu-tile item-tile" data-variant="add" type="button" popovertarget={popoverId(0)}>
	<span class="bu-tile-art" aria-hidden="true"><Plus size={25} /></span>
	<span class="bu-tile-label small">{mockText('newPreviews')}</span>
</button>
<div
	id={popoverId(0)}
	class={['bu-popover-anchor mock-folder', { docked: portrait.current }]}
	data-placement={placement}
	popover
	role="dialog"
	aria-label={mockText('newPreviews')}
	ontoggle={(event) => position(event, true)}
>
	<PopoverArrow />
	<form class="bu-popover-surface bu-floating folder-surface" onsubmit={createBatch}>
		<header><h3>{mockText('newPreviews')}</h3></header>
		<div class="folder-scroll create">
			<label
				>{mockText('itemName')}
				<input class="bu-input" bind:value={name} placeholder={mockText('trailPants')} /></label
			>
			<label
				>{mockText('quantity')}
				<select class="bu-select" bind:value={quantity}>
					{#each [1, 3, 6] as n (n)}<option value={n}>{n}</option>{/each}
				</select>
			</label>
			<p class="small muted">{pose}</p>
		</div>
		<footer>
			<p class="small muted">{mockText('sample')}</p>
			<button class="bu-action" data-variant="primary" type="submit">{mockText('generate')}</button>
		</footer>
	</form>
</div>
<span class="sr" aria-live="polite">{announcement}</span>

<style>
	.folder-art img {
		width: 64px;
		height: 64px;
	}
	.folder-count {
		font-size: 11px;
	}
	.mock-folder {
		width: min(350px, calc(100vw - 16px));
	}
	.docked :global(.bu-popover-arrow) {
		visibility: hidden;
	}
	.docked .folder-surface {
		/* The dock must keep the stage clear even when the generic anchor can grow upward. */
		max-height: var(--folder-deck) !important;
	}
	.folder-surface {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	header,
	footer {
		display: flex;
		align-items: center;
		flex: none;
		flex-wrap: wrap;
		gap: 4px 8px;
		padding: 8px 12px;
	}
	header {
		justify-content: space-between;
	}
	header h3 {
		flex: 1;
		min-width: 0;
		font-size: 16px;
		margin: 0;
	}
	header button {
		min-width: 44px;
		min-height: 44px;
	}
	footer {
		justify-content: flex-end;
	}
	footer button {
		min-height: 44px;
		max-width: 100%;
		white-space: normal;
		text-align: start;
	}
	footer p:first-child {
		margin-inline-end: auto;
	}
	.folder-scroll {
		min-height: 0;
		overflow: auto;
		padding: 2px 12px 8px;
	}
	p {
		margin: 0;
	}
	.pose-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.draft-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		padding: 3px;
	}
	.draft-tile {
		min-width: 0;
		height: 72px;
		padding: 4px;
		font-size: 12px;
	}
	.baseline-tile {
		display: none;
	}
	@media (max-width: 360px) {
		.docked header,
		.docked footer {
			padding-block: 3px;
		}
		.docked .pose-line {
			display: none;
		}
		.docked .baseline-tile {
			display: flex;
		}
		.docked .draft-grid {
			grid-auto-flow: column;
			grid-auto-columns: minmax(74px, 31%);
			grid-template-columns: none;
			overflow-x: auto;
		}
		.docked :is(.draft-tile, .baseline-tile) {
			height: 61px;
		}
	}
	.create,
	.create label {
		display: grid;
		gap: 5px;
	}
	.create {
		gap: 10px;
	}
</style>
