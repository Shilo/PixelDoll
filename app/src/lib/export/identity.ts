import { tuckedId } from '../compose/compose.ts';
import { stowedId } from '../compose/stow.ts';
import { BASE_EXPORT_ID, projectItemExportIds } from '../store/identity.ts';
import type { Layer, Manifest, Project } from '../store/manifest.ts';
import { exportSlotIds, exportSlotName } from '../items/slots.ts';
import { playbackClips } from '../runtime/timeline.js';

export function projectExportIdentity(
	project: Project,
	publicItems = projectItemExportIds(project.manifest.items, project.manifest.rig.baseItem)
): Project {
	const source = project.manifest;
	const clips = playbackClips(source.rig.animations);
	const manifest: Manifest = structuredClone(source);
	const clipIds = new Map(clips.map(({ id, key }) => [key, id]));
	const clipId = (id: string) => clipIds.get(id) ?? id;
	const scoped = <Key extends string>(key: Key): Key => {
		const slash = key.indexOf('/');
		return (slash < 0 ? clipId(key) : clipId(key.slice(0, slash)) + key.slice(slash)) as Key;
	};
	const keyed = <Value>(values: Record<string, Value>) =>
		Object.fromEntries(Object.entries(values).map(([key, value]) => [scoped(key), value]));
	const layerImages =
		project.layerImages && new Map<Layer, Map<string, import('../image/png.ts').Img>>();
	if (layerImages)
		for (const [itemIndex, item] of source.items.entries())
			for (const [layerIndex, layer] of item.layers.entries()) {
				const images = project.layerImages?.get(layer);
				if (images) layerImages.set(manifest.items[itemIndex].layers[layerIndex], images);
			}
	const ids = new Map(publicItems);
	ids.set(source.rig.baseItem, BASE_EXPORT_ID);
	const mapId = (id: string) => ids.get(id) ?? id;
	for (const item of source.items) {
		if (!item.variantOf) continue;
		const covers = item.underAll ?? (item.under ? [item.under] : []);
		ids.set(
			item.id,
			item.stowed
				? stowedId(mapId(item.variantOf))
				: tuckedId(mapId(item.variantOf), covers.map(mapId).sort())
		);
	}
	const materialIds = new Map<string, string>();
	const materialCounts = new Map<string, number>();
	for (const material of manifest.materials) {
		const owner = mapId(material.owner);
		const index = (materialCounts.get(owner) ?? 0) + 1;
		materialCounts.set(owner, index);
		const id = `${owner}_${index}`;
		materialIds.set(material.id, id);
		material.id = id;
		material.owner = owner;
	}
	for (const material of manifest.materials)
		if (material.linkTo !== undefined) material.linkTo = materialIds.get(material.linkTo);
	for (const item of manifest.items) {
		item.id = mapId(item.id);
		delete item.exportId;
		item.materials = item.materials.flatMap((id) => materialIds.get(id) ?? []);
		if (item.paletteRepairs) {
			item.paletteRepairs = item.paletteRepairs.flatMap((repair) => {
				const materialId = materialIds.get(repair.materialId);
				return materialId === undefined ? [] : [{ ...repair, materialId }];
			});
		}
		if (item.variantOf) item.variantOf = mapId(item.variantOf);
		if (item.under) item.under = mapId(item.under);
		if (item.underAll) item.underAll = item.underAll.map(mapId).sort();
		if (item.standing) item.standing = clipId(item.standing);
		if (item.coverage) item.coverage = item.coverage.map(scoped);
		if (item.pending) item.pending = item.pending.map(scoped);
		if (item.anchorCell) item.anchorCell = scoped(item.anchorCell);
		if (item.baseCut) item.baseCut = keyed(item.baseCut);
		for (const layer of item.layers) {
			if (layer.cells) layer.cells = keyed(layer.cells);
			if (layer.sheets) layer.sheets = keyed(layer.sheets);
			if (layer.sourceSheets) layer.sourceSheets = keyed(layer.sourceSheets);
		}
		for (const note of [
			...(item.refit ?? []),
			...(item.unfitted ?? []),
			...(item.frameEdits ?? []),
			...(item.paletteRepairs ?? [])
		])
			if (note.anim) note.anim = clipId(note.anim);
		for (const entry of item.provenance) entry.produced = entry.produced.map(scoped);
		if (item.qa) {
			item.qa.cells = keyed(item.qa.cells ?? {});
			item.qa.clips = keyed(item.qa.clips ?? {});
			if (item.qa.inherited) item.qa.inherited.clips = item.qa.inherited.clips.map(scoped);
		}
	}
	for (const [index, entry] of clips.entries()) {
		manifest.rig.animations[index].id = entry.id;
		manifest.rig.animations[index].kind = entry.kind;
		delete manifest.rig.animations[index].exportId;
	}
	for (const anchor of Object.keys(manifest.rig.anchors ?? {}) as (keyof NonNullable<
		Manifest['rig']['anchors']
	>)[]) {
		const track = manifest.rig.anchors?.[anchor];
		if (track) manifest.rig.anchors![anchor] = keyed(track);
	}
	for (const slot of manifest.slots)
		for (const override of slot.zOverrides ?? [])
			if (override.anim) override.anim = clipId(override.anim);
	manifest.rig.baseItem = BASE_EXPORT_ID;
	const slotIds = exportSlotIds(source.slots);
	const slotId = (id: string) => slotIds.get(id) ?? exportSlotName(id);
	const slotList = (ids: string[] | undefined) => ids?.map(slotId);
	for (const slot of manifest.slots) {
		delete slot.profile;
		delete slot.origin;
		slot.id = slotId(slot.id);
		if (slot.hides) slot.hides = slotList(slot.hides);
		if (slot.clips) slot.clips = slotList(slot.clips);
	}
	for (const item of manifest.items) {
		item.slot = slotId(item.slot);
		if (item.hides) item.hides = slotList(item.hides);
		if (item.untucks) item.untucks = slotList(item.untucks);
	}
	for (const preset of manifest.presets) {
		preset.items = Object.fromEntries(
			Object.entries(preset.items).map(([slot, id]) => [
				slotId(slot),
				id === null ? null : mapId(id)
			])
		);
		preset.items[slotId('body')] = BASE_EXPORT_ID;
		preset.variants = Object.fromEntries(
			Object.entries(preset.variants).flatMap(([id, variant]) => {
				const materialId = materialIds.get(id);
				return materialId === undefined ? [] : [[materialId, variant]];
			})
		);
	}
	return { ...project, manifest, layerImages };
}
