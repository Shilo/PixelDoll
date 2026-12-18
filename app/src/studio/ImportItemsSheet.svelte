<script lang="ts">
	// Import items from a ZIP dropped on the Wardrobe, a category's menu or either item creation screen.
	// Make new opens New item filled in from an item of another body.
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
	import { artName, canDraw, cancelLaunch, drawItem } from './drawing.svelte.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { slotLabelMessage } from './slots.ts';

	const opening = takeImport('items');
	// Pictures of the item open in the drawing surface, to line up on the character before it is added.
	const slot = opening?.group ?? ui.group;
	const importer = new ItemImporter((files) =>
		drawItem(
			slot,
			artName(files) || displayMessage(slotLabelMessage(store.project?.manifest, slot)),
			files
		)
	);
	if (opening?.files) void importer.read(opening.files);
	$effect(() => () => {
		importer.gone = true;
		cancelLaunch();
	});
	const origin = experience.creation?.flow;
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
	back={origin ? () => (ui.sheet = null) : undefined}
	backTo={t(origin === 'looks' ? 'itemDrafts.newPreviews' : 'newItem.title')}
	footer={importer.ready ? importFoot : undefined}
>
	<ImportItemsPane
		{importer}
		art={canDraw() ? t('drawing.itemArt') : undefined}
		onmake={makeFrom}
	/>
</Sheet>

{#snippet importFoot()}
	<ImportFoot
		busy={importer.busy}
		disabled={!importer.chosen.length}
		onimport={() => void importer.save()}
	/>
{/snippet}
