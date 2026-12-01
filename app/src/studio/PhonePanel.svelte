<script lang="ts">
	// Customization content for the desktop rail and the phone sheet: one tab at a time. A character ZIP dropped on Wardrobe,
	// Moves or States opens New item, New move or New State on its Import page.
	import { t } from 'svelte-whisper';
	import { tick } from 'svelte';
	import VariationMockup from './VariationMockup.svelte';
	import { setMode } from './experience/state.svelte.ts';
	import {
		layouts,
		folderStyles,
		type FolderStyle,
		scenarios,
		mockup,
		mockText,
		loadMockupArtwork,
		type Layout
	} from './variationMockup.svelte.ts';
	import { doc, isDemo, openImport, store, ui, type ImportKind } from './state.svelte.ts';
	import Wardrobe from './Wardrobe.svelte';
	import ItemShop from './ItemShop.svelte';
	import ColorSections from './ColorSections.svelte';
	import Moves from './Moves.svelte';
	import Outfits from './Outfits.svelte';
	import { FileArchive } from './icons.ts';
	import { fileDrop } from './fileDrop.ts';
	import { createItemFavorites } from './itemFavorites.svelte.ts';
	let {
		wardrobeScroll,
		mockupAvailable = false
	}: { wardrobeScroll?: number; mockupAvailable?: boolean } = $props();
	let layoutPicker = $state<HTMLSelectElement>();
	let artworkFailed = $state(false);
	let folder = $state<FolderStyle>();
	const treatment = $derived(mockup.layout === 'inline' ? folder : undefined);
	function pickLayout(choice: Layout | FolderStyle) {
		folder = folderStyles.find((style) => style === choice);
		const layout = folder ? 'inline' : (choice as Layout);
		mockup.layout = layout;
		mockup.step = folder ? 'prompt' : 'try';
		mockup.baseline = false;
		if (layout === 'off') {
			if (ui.tab === 'shop') ui.tab = 'wardrobe';
			return;
		}
		setMode('preview');
		ui.tab = layout === 'shop' ? 'shop' : 'wardrobe';
		if (layout === 'inline') {
			ui.group = 'legs';
			ui.wardrobeOpenRevision++;
		}
	}
	$effect(() => {
		if (mockupAvailable && mockup.layout !== 'off')
			void loadMockupArtwork().catch(() => (artworkFailed = true));
	});
	function dismissMockup() {
		mockup.layout = 'off';
		void tick().then(() => layoutPicker?.focus());
	}
	const favorites = createItemFavorites(() => doc.id);

	const TAB_IMPORTS: Partial<Record<typeof ui.tab, ImportKind>> = {
		wardrobe: 'items',
		moves: 'moves',
		states: 'states'
	};
	const HINTS = {
		items: 'importDrop.items',
		moves: 'importDrop.moves',
		states: 'importDrop.states'
	} as const;
	const kind = $derived(isDemo() || !store.project ? undefined : TAB_IMPORTS[ui.tab]);
	let dragging = $state(false);
	const drop = fileDrop(
		() => !kind,
		(active) => (dragging = active),
		(files) => {
			if (kind) openImport(kind, files);
		}
	);
	// Listeners, not attributes: the tab panel stays a plain container for assistive technology.
	function dropZone(node: HTMLElement) {
		const events = [
			['dragenter', drop.enter],
			['dragleave', drop.leave],
			['dragover', drop.over],
			['drop', drop.drop]
		] as const;
		for (const [name, listener] of events) node.addEventListener(name, listener);
		return () => {
			for (const [name, listener] of events) node.removeEventListener(name, listener);
		};
	}
</script>

<div
	class="customize-panel"
	id="customization-panel"
	role="tabpanel"
	aria-labelledby="customization-tab-{ui.tab}"
	{@attach dropZone}
>
	{#if mockupAvailable}
		<div class="mockup-controls">
			<label class="small">
				<span>{mockText('layout')}</span>
				<select
					class="bu-select"
					aria-label={mockText('layout')}
					bind:this={layoutPicker}
					value={treatment ?? mockup.layout}
					onchange={(event) => pickLayout(event.currentTarget.value as Layout | FolderStyle)}
				>
					{#each [layouts[0], ...folderStyles, ...layouts.slice(1)] as layout (layout)}<option
							value={layout}>{mockText(layout)}</option
						>{/each}
				</select>
			</label>
			{#if mockup.layout !== 'off'}
				<label class="small">
					<span>{mockText('scenario')}</span>
					<select
						class="bu-select"
						aria-label={mockText('scenario')}
						bind:value={mockup.scenario}
						onchange={() => {
							mockup.step = treatment ? 'prompt' : 'try';
							mockup.baseline = false;
							mockup.selected = 2;
						}}
					>
						{#each scenarios as scenario (scenario)}<option value={scenario}
								>{mockText(scenario)}</option
							>{/each}
					</select>
				</label>
			{/if}
		</div>
		{#if artworkFailed}<p class="small" role="alert">{mockText('artworkFailed')}</p>{/if}
	{/if}
	{#if mockupAvailable && ((ui.tab === 'shop' && mockup.layout === 'shop') || (ui.tab === 'wardrobe' && mockup.layout === 'wardrobe'))}
		<VariationMockup close={dismissMockup} />
	{:else if ui.tab === 'shop'}
		{#key doc.id}<ItemShop />{/key}
	{:else if ui.tab === 'wardrobe'}
		<Wardrobe
			initialScroll={wardrobeScroll}
			{favorites}
			fitting={mockupAvailable && mockup.layout === 'inline' && !treatment}
			folderTreatment={mockupAvailable ? treatment : undefined}
			closeFitting={dismissMockup}
		/>
	{:else if ui.tab === 'outfits'}
		<Outfits />
	{:else if ui.tab === 'colors'}
		<ColorSections {favorites} />
	{:else}
		<Moves
			kind={ui.tab === 'states' ? 'state' : 'move'}
			onaddstate={isDemo()
				? undefined
				: () => {
						ui.stateCaptureMove = '';
						ui.sheet = 'stateCapture';
					}}
		/>
	{/if}
	{#if mockupAvailable && (mockup.layout === 'sheet' || mockup.layout === 'screen')}
		<VariationMockup close={dismissMockup} />
	{/if}
	{#if dragging && kind}<div class="drop-hint" role="status">
			<FileArchive size={28} aria-hidden="true" /><strong>{t(HINTS[kind])}</strong>
		</div>{/if}
</div>

<style>
	.customize-panel {
		position: relative;
	}
	.mockup-controls {
		display: flex;
		align-items: end;
		gap: 4px 8px;
		flex-wrap: wrap;
		padding-block: 4px 8px;
	}
	.mockup-controls label {
		display: grid;
		gap: 2px;
		min-width: 0;
		flex: 1 1 125px;
	}
	.mockup-controls select {
		min-height: 36px;
		max-width: 100%;
		width: 100%;
	}
	@media (max-width: 360px) {
		.mockup-controls {
			position: fixed;
			inset: calc(var(--stage-top) + 4px) var(--edge) auto;
			z-index: 1;
			padding: 0;
		}
		.mockup-controls label > span {
			display: none;
		}
	}
	/* Over the tab while a file is dragged across it: what dropping here does. Pointer events pass to the panel, which
	   keeps the drag. */
	.drop-hint {
		position: absolute;
		inset: 8px;
		z-index: 5;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 10px;
		padding: 16px;
		text-align: center;
		border: 2px dashed var(--accent);
		border-radius: var(--bu-radius-panel);
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		backdrop-filter: blur(2px);
		pointer-events: none;
	}
</style>
