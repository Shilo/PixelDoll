import { variantCovers } from '../compose/compose.ts';
import { boundCarriedFit, type BodyFitting } from '../frames/body-fit-record.ts';
import type { Item, Manifest, Preset } from '../store/manifest.ts';
import { detachExportPalettes } from './palette-projection.ts';

interface BodyFittingProjection {
	manifest: Manifest;
	excludedItems: Pick<Item, 'id' | 'name'>[];
	affectedOutfits: (Pick<Preset, 'id' | 'name'> & { itemIds: string[] })[];
}

/** Project the unscoped editable manifest before validating, composing, or baking engine assets. */
export function projectBodyFittingForExport(
	source: Manifest,
	fitting?: BodyFitting
): BodyFittingProjection {
	const excludedItems: BodyFittingProjection['excludedItems'] = [];
	const affectedOutfits: BodyFittingProjection['affectedOutfits'] = [];
	if (!fitting) return { manifest: source, excludedItems, affectedOutfits };

	const { baseItem, baseHash } = source.rig;
	const removed = new Set<string>();
	const compatible = new Set<string>();
	for (const item of source.items) {
		if (item.id === baseItem || item.variantOf) continue;
		const carries = fitting.carried.filter(({ itemId }) => itemId === item.id);
		if (!carries.length) continue;
		const fit = boundCarriedFit(source, fitting, item);
		// A changed hash alone does not resolve pending fitting. Keep exclusion until review
		// explicitly updates the record, even if a different writer already advanced the hash.
		if (carries.some(({ pending }) => pending.length > 0) || (!fit && item.baseHash === baseHash)) {
			removed.add(item.id);
			excludedItems.push({ id: item.id, name: item.name });
		} else if (fit && item.baseHash !== baseHash) compatible.add(item.id);
	}
	// Variants are derived art. Drop outdated variants so preparation can bake them against this body.
	const variants = source.items.filter((item) => item.variantOf);
	let previousSize: number;
	do {
		previousSize = removed.size;
		for (const item of variants)
			if (
				item.baseHash !== baseHash ||
				removed.has(item.variantOf!) ||
				variantCovers(item).some((id) => removed.has(id))
			)
				removed.add(item.id);
	} while (removed.size > previousSize);
	if (!removed.size && !compatible.size)
		return { manifest: source, excludedItems, affectedOutfits };

	const manifest = structuredClone(source);
	manifest.items = manifest.items.filter(({ id }) => !removed.has(id));
	for (const item of manifest.items) if (compatible.has(item.id)) item.baseHash = baseHash;
	const owners = new Set(manifest.items.map(({ id }) => id));
	const runtimeOwners = new Set(
		manifest.items.filter((item) => item.baseHash === baseHash).map(({ id }) => id)
	);
	detachExportPalettes(manifest, owners, { runtimeOwners, preserveEmpty: true });
	if (removed.size) {
		const removedMaterials = new Set(
			manifest.materials.filter(({ owner }) => removed.has(owner)).map(({ id }) => id)
		);
		manifest.materials = manifest.materials.filter(({ id }) => !removedMaterials.has(id));
		for (const preset of manifest.presets) {
			const itemIds = new Set<string>();
			for (const [slot, id] of Object.entries(preset.items)) {
				if (id === null || !removed.has(id)) continue;
				delete preset.items[slot];
				itemIds.add(id);
			}
			for (const id of removedMaterials) delete preset.variants[id];
			if (itemIds.size)
				affectedOutfits.push({ id: preset.id, name: preset.name, itemIds: [...itemIds] });
		}
	}
	return { manifest, excludedItems, affectedOutfits };
}
