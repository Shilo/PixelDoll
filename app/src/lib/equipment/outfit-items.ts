import type { Item, Manifest, Preset } from '../store/manifest.ts';

/** Authoring marker on artwork retained by a saved outfit. */
export const outfitOnlyItem = (item: Item) => 'outfitOnly' in item && item.outfitOnly === true;

export function usedOutfitItems(manifest: Manifest, current?: Pick<Preset, 'items'>): Item[] {
	const used = new Set(
		[...manifest.presets, ...(current ? [current] : [])].flatMap(({ items }) =>
			Object.values(items)
		)
	);
	return manifest.items.filter((item) => outfitOnlyItem(item) && used.has(item.id));
}

/** Keep the artwork of every live look until the last outfit or current look releases it. */
export function pruneOutfitItems(manifest: Manifest, current?: Pick<Preset, 'items'>) {
	const used = new Set(usedOutfitItems(manifest, current).map(({ id }) => id));
	const removed = new Set(
		manifest.items.filter((item) => outfitOnlyItem(item) && !used.has(item.id)).map(({ id }) => id)
	);
	if (!removed.size) return;
	manifest.items = manifest.items.filter(({ id }) => !removed.has(id));
	manifest.materials = manifest.materials.filter(({ owner }) => !removed.has(owner));
}
