<script lang="ts">
	// Import items from a ZIP: opened by a ZIP dropped on the Wardrobe, a category's Import items, or New item's Import items
	// link, which Back returns to. Make new opens New item filled in from an item of another body.
	import { t } from 'whisper-i18n/svelte';
	import ImportItemsPane from './ImportItemsPane.svelte';
	import ImportFoot from './ImportFoot.svelte';
	import { ItemImporter } from './itemImporter.svelte.ts';
	import Sheet from './Sheet.svelte';
	import { experience } from './experience/state.svelte.ts';
	import { categories } from './slots.ts';
	import { freeItemName } from '../lib/equipment/copy.ts';
	import type { SharedItem } from '../lib/equipment/shared.ts';
	import { openNewItem, store, takeImport, ui } from './state.svelte.ts';

	const opening = takeImport('items');
	const importer = new ItemImporter();
	if (opening?.files) void importer.read(opening.files);
	$effect(() => () => {
		importer.gone = true;
	});
	// Read once: over New item, Back returns to it.
	const overCreation = experience.screen === 'creation';
	/** An item of another body, made new here: New item, filled in from it (a name in use as "Name 2"), in its own
	 *  category when this character has one, else the category the import was opened from. */
	function makeFrom(entry: SharedItem) {
		const manifest = store.project?.manifest;
		const own = !!manifest && categories(manifest).some((c) => c.key === entry.item.slot);
		openNewItem(own ? entry.item.slot : (opening?.group ?? ui.group), {
			prompt: entry.item.prompt,
			name: freeItemName(
				entry.item.name,
				(manifest?.items ?? []).filter((it) => it.slot !== 'body' && !it.variantOf)
			)
		});
	}
</script>

<Sheet
	title={t('itemImport.title')}
	className="import-items-sheet importing"
	locked={importer.busy && !!importer.review}
	onclose={() => (ui.sheet = null)}
	back={overCreation ? () => (ui.sheet = null) : undefined}
	backTo={t('newItem.title')}
	footer={importer.ready ? importFoot : undefined}
>
	<ImportItemsPane {importer} onmake={makeFrom} />
</Sheet>

{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length}
		onimport={() => void importer.save()}
	/>
{/snippet}
