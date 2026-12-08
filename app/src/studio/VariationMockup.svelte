<script lang="ts">
	import { t } from 'svelte-whisper/svelte';
	import { tick } from 'svelte';
	import { composeCell, rigFrame } from '../lib/compose/compose.ts';
	import Sheet from './Sheet.svelte';
	import Sprite from './Sprite.svelte';
	import { ChevronLeft, Shirt, X } from './icons.ts';
	import { crop } from './model.ts';
	import { ui, view } from './state.svelte.ts';
	import {
		addMockupLayer,
		mockup,
		mockText,
		mockupDirection,
		mockupLayer,
		variations
	} from './variationMockup.svelte.ts';

	let { close, inline = false }: { close: () => void; inline?: boolean } = $props();
	const windowed = $derived(mockup.layout === 'sheet' || mockup.layout === 'screen');
	const direction = $derived(mockupDirection());
	const pose = $derived(mockText(direction === 'east' ? 'east' : 'south'));
	const free = $derived(mockup.scenario === 'eastStill');
	const east = $derived(mockup.scenario === 'eastWalk');
	const partial = $derived(mockup.scenario === 'partial');
	const selected = $derived(mockText(variations[mockup.selected]));
	const cost = $derived(east ? 3 : 19);
	const coverage = $derived(mockText(east ? 'eastCoverage' : 'fullCoverage'));
	const thumbs = $derived(
		variations.map((_, index) => {
			const layer = mockupLayer(index);
			return layer ? crop(layer) : null;
		})
	);
	const character = $derived.by(() => {
		const project = view.project;
		if (!windowed || !project) return null;
		const frame = rigFrame(project.manifest.rig);
		const body = composeCell(project, view.items, 'walk', direction, 0, frame);
		const layer = mockup.step === 'prompt' || mockup.baseline ? null : mockupLayer(mockup.selected);
		return layer ? addMockupLayer(body, frame, layer) : body;
	});
	let name = $state('');
	let reviewHeading = $state<HTMLElement>();
	let actionButton = $state<HTMLButtonElement>();
	async function advance() {
		mockup.step =
			mockup.step === 'prompt'
				? 'try'
				: mockup.step === 'review'
					? 'ready'
					: mockup.step === 'ready' || free
						? 'used'
						: 'review';
		mockup.baseline = false;
		await tick();
		reviewHeading?.focus();
	}
	async function restart() {
		mockup.step = 'prompt';
		await tick();
		actionButton?.focus();
	}
</script>

{#snippet panel()}
	<div class={['fitting', { inline }]}>
		{#if !windowed}
			<div class="fitting-head">
				{#if mockup.layout === 'wardrobe'}
					<button type="button" class="bu-action" data-variant="quiet" onclick={close}>
						<ChevronLeft size={16} />
						{t('experience.tabWardrobe')}
					</button>
				{/if}
				<h3 class="bu-section-title">{mockText('title')}</h3>
				{#if inline}<button
						type="button"
						class="bu-action close-inline"
						data-variant="quiet"
						aria-label={mockText('closeTryOn')}
						title={mockText('closeTryOn')}
						onclick={close}><X size={16} /></button
					>{/if}
			</div>
		{/if}
		{#if windowed}
			<div class="fitting-art">
				<Sprite
					img={character}
					k={mockup.layout === 'screen' ? 6 : 4}
					limit={mockup.layout === 'screen' ? 384 : 240}
					label={mockup.baseline ? mockText('current') : selected}
				/>
				<p class="small muted">{pose}</p>
			</div>
		{/if}
		<div class="fitting-content">
			<p class="small muted sample-note">{mockText('sample')}</p>
			{#if mockup.step === 'prompt'}
				<h3 tabindex="-1" bind:this={reviewHeading}>{mockText('promptTitle')}</h3>
				<label>
					<span class="small">{mockText('promptLabel')}</span>
					<input class="bu-input input" bind:value={name} placeholder={mockText('promptExample')} />
				</label>
				<p class="small muted">{mockText('promptNote', { pose })}</p>
			{:else if mockup.step === 'review'}
				<h3 tabindex="-1" bind:this={reviewHeading}>
					{mockText('finish', { name: selected })}
				</h3>
				<p>{coverage}</p>
				<p class="small muted">{mockText('preserve')}</p>
			{:else if mockup.step === 'ready' || mockup.step === 'used'}
				<h3 tabindex="-1" bind:this={reviewHeading}>
					{mockText(mockup.step === 'ready' ? 'ready' : 'used', {
						name: selected
					})}
				</h3>
				<p class="small muted">{mockText('simulation')}</p>
			{:else}
				<div class="fitting-context">
					<p class="small muted" tabindex="-1" bind:this={reviewHeading}>
						{windowed ? mockText('batchCount', { count: partial ? 5 : 6 }) : pose}
					</p>
					<button
						type="button"
						class="bu-action baseline"
						data-variant="quiet"
						aria-pressed={mockup.baseline}
						onclick={() => (mockup.baseline = !mockup.baseline)}
					>
						{mockText('current')}
					</button>
				</div>
				<div class="candidates" role="group" aria-label={mockText('title')}>
					{#each variations.slice(0, partial ? 5 : 6) as variant, index (variant)}
						<button
							type="button"
							class="bu-tile candidate"
							data-selected={(mockup.selected === index && !mockup.baseline) || undefined}
							aria-pressed={mockup.selected === index && !mockup.baseline}
							onclick={() => {
								mockup.selected = index;
								mockup.baseline = false;
							}}
						>
							<span class="bu-tile-art" aria-hidden="true">
								{#if thumbs[index]}
									<Sprite img={thumbs[index]} k={3} limit={42} label="" />
								{:else}
									<Shirt size={20} />
								{/if}
							</span>
							<span class="bu-tile-label">{mockText(variant)}</span>
						</button>
					{/each}
				</div>
				{#if !inline && !windowed}<button
						type="button"
						class="bu-action"
						data-variant="quiet"
						onclick={restart}>{mockText('showPrompt')}</button
					>{/if}
				{#if partial}<p class="bu-notice small" role="status">
						{mockText('partialNote')}
					</p>{/if}
			{/if}
			{#if inline}{@render actions()}{/if}
		</div>
	</div>
{/snippet}

{#snippet actions()}
	<div class="fitting-actions">
		{#if mockup.step === 'try'}
			<p class="small muted">
				{selected} · {free ? mockText('allCovered') : coverage}
			</p>
		{/if}
		{#if mockup.step === 'review' || mockup.step === 'used'}
			<button
				type="button"
				class="bu-action"
				data-variant="quiet"
				onclick={() => (mockup.step = 'try')}>{mockText('backToVariants')}</button
			>
		{:else if mockup.step === 'try' && (inline || windowed)}
			<button type="button" class="bu-action" data-variant="quiet" onclick={restart}
				>{mockText('showPrompt')}</button
			>
		{/if}
		{#if mockup.step !== 'used'}
			<button
				type="button"
				class="bu-action"
				data-variant="primary"
				bind:this={actionButton}
				onclick={advance}
			>
				{#if mockup.step === 'prompt'}{mockText('generate')}
				{:else if mockup.step === 'review'}{mockText('finishCost', { cost })}
				{:else if mockup.step === 'ready' || free}{mockText('use')}
				{:else}{mockText('reviewCost', { cost })}{/if}
			</button>
		{/if}
	</div>
{/snippet}

{#if windowed}
	<Sheet
		title={mockText('title')}
		wide
		screen={mockup.layout === 'screen'}
		className={mockup.layout === 'screen' ? 'character-sheet' : ''}
		onclose={close}
	>
		{@render panel()}
		{#snippet footer()}{@render actions()}{/snippet}
	</Sheet>
{:else if inline}
	{@render panel()}
{:else}
	<div class="panel-list equipment-scroll">{@render panel()}</div>
	<div class="fitting-pinned">{@render actions()}</div>
{/if}

<style>
	.fitting {
		min-width: 0;
		padding: 8px 4px;
	}
	.fitting.inline {
		margin-block: 4px 12px;
	}
	.fitting-head,
	.fitting-context,
	.fitting-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.fitting-head h3,
	.fitting p,
	.fitting-actions p {
		margin: 0;
	}
	.fitting-context {
		justify-content: space-between;
	}
	.fitting-content {
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	.fitting-content h3 {
		margin: 8px 0 0;
	}
	.fitting-content label {
		display: grid;
		gap: 4px;
	}
	.candidates {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}
	.candidate {
		min-width: 0;
		height: 74px;
		padding: 4px;
		font-size: 12px;
	}
	.close-inline {
		margin-inline-start: auto;
	}
	.fitting-actions {
		justify-content: flex-end;
	}
	.fitting-pinned {
		flex: none;
		padding: 4px 4px 8px;
	}
	.fitting-actions p {
		flex-basis: 100%;
	}
	.fitting-actions button,
	.baseline {
		min-height: 44px;
	}
	.fitting-art {
		display: grid;
		justify-items: center;
		align-content: center;
		min-width: 0;
	}
	.fitting:has(.fitting-art) {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		align-items: center;
		gap: 12px 20px;
	}
	:global(.sheet.character-sheet) .fitting:has(.fitting-art) {
		width: min(100%, 980px);
		margin-inline: auto;
	}
	@media (max-width: 760px) {
		.inline .candidates {
			grid-auto-flow: column;
			grid-auto-columns: minmax(72px, 30%);
			grid-template-columns: none;
			overflow-x: auto;
			padding: 3px;
		}
	}
	@media (max-width: 360px) {
		.fitting:not(:has(.fitting-art)) .fitting-context {
			order: 1;
		}
		.fitting:not(:has(.fitting-art)) :is(.sample-note, .fitting-context p) {
			display: none;
		}
		.fitting:not(:has(.fitting-art)) .candidates {
			grid-auto-flow: column;
			grid-auto-columns: minmax(72px, 30%);
			grid-template-columns: none;
			overflow-x: auto;
			padding: 3px;
		}
	}
	@media (max-width: 600px) {
		.fitting:has(.fitting-art) {
			grid-template-columns: minmax(0, 1fr);
		}
		.fitting-art :global(.sprite-box) {
			max-height: 172px;
		}
		.fitting-art :global(canvas) {
			max-width: 172px;
			max-height: 172px;
		}
		:global(.sheet.character-sheet) .fitting:has(.fitting-art) {
			min-height: min(70dvh, 570px);
			grid-template-rows: minmax(180px, 1fr) auto;
		}
		:global(.sheet.character-sheet) .fitting-art :global(.sprite-box),
		:global(.sheet.character-sheet) .fitting-art :global(canvas) {
			max-width: 256px;
			max-height: 256px;
		}
	}
</style>
