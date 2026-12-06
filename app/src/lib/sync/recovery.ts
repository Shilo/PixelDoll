import { stableStringify } from '../image/hash.ts';
import { retainItemQa } from '../items/qa-summary.ts';
import { restoreMove, retainItemMoves, retainMoveMetadata } from '../rig/moves.ts';
import { clipKind } from '../runtime/timeline.js';
import type { Item } from '../store/manifest.ts';
import { restoreRemoved, type DressedRecord, type StoredProject } from '../store/project.ts';

export type RecoveryPart = { kind: 'item' | 'state'; id: string; name: string };

export function recoveryParts(before: StoredProject, current: StoredProject): RecoveryPart[] {
	const items = new Set(current.manifest.items.map(({ id }) => id));
	const clips = new Set(current.manifest.rig.animations.map(({ id }) => id));
	return [
		...before.manifest.items
			.filter(({ id }) => id !== before.manifest.rig.baseItem && !items.has(id))
			.map(({ id, name }) => ({ kind: 'item' as const, id, name })),
		...before.manifest.rig.animations
			.filter((clip) => clipKind(clip) === 'state' && !clips.has(clip.id))
			.map(({ id, name }) => ({ kind: 'state' as const, id, name: name ?? id }))
	];
}

function artOnSharedClips(current: StoredProject, before: StoredProject) {
	const live = current.manifest.rig;
	const old = before.manifest.rig;
	const oldClips = new Map(old.animations.map((clip) => [clip.id, clip]));
	const ids = live.animations.filter(({ id }) => oldClips.has(id)).map(({ id }) => id);
	const geometry = (rig: typeof live) => [
		rig.cell,
		rig.pivot,
		rig.directions,
		rig.artOffset,
		rig.baseItem,
		rig.template,
		rig.view
	];
	if (!ids.length || stableStringify(geometry(live)) !== stableStringify(geometry(old))) return;
	const model = (project: StoredProject) => {
		const { rig, items } = project.manifest;
		const base = items.find(({ id }) => id === rig.baseItem);
		const byId = new Map(rig.animations.map((clip) => [clip.id, clip]));
		return ids.map((id) => {
			const clip = byId.get(id)!;
			return [
				clip.cells,
				clip.kind,
				clip.source,
				clip.sources,
				Object.fromEntries(
					Object.entries(rig.anchors ?? {}).flatMap(([key, track]) =>
						track?.[id] === undefined ? [] : [[key, track[id]]]
					)
				),
				Object.fromEntries(
					Object.entries(project.skeletons ?? {}).filter(([key]) => key.split('/', 1)[0] === id)
				),
				base?.layers.map((layer) => [
					layer.id,
					layer.cells?.[id],
					layer.sheets?.[id],
					layer.sourceSheets?.[id]
				])
			];
		});
	};
	// Adding or deleting a State changes the aggregate base hash. Compare actual shared
	// body rows so that recovering that State works, while older art for a redrawn rig does not.
	if (stableStringify(model(current)) === stableStringify(model(before))) return ids;
}

export async function restoreRecoveryPart(
	current: StoredProject,
	before: StoredProject,
	part: Pick<RecoveryPart, 'kind' | 'id'>
): Promise<StoredProject | undefined> {
	if (!recoveryParts(before, current).some(({ kind, id }) => kind === part.kind && id === part.id))
		return;
	const shared = artOnSharedClips(current, before);
	if (!shared) return;
	if (part.kind === 'state') {
		const liveItems = new Map(current.manifest.items.map((item) => [item.id, item]));
		const otherClips = new Set(
			before.manifest.rig.animations.filter(({ id }) => id !== part.id).map(({ id }) => id)
		);
		const layerRows = (layer: Item['layers'][number]) =>
			shared.map((id) => [layer.cells?.[id], layer.sheets?.[id], layer.sourceSheets?.[id]]);
		for (const item of before.manifest.items) {
			const withoutState = structuredClone(item);
			retainItemMoves(withoutState, otherClips);
			if (stableStringify(withoutState) === stableStringify(item)) continue;
			const live = liveItems.get(item.id);
			if (
				!live ||
				item.slot !== live.slot ||
				item.variantOf !== live.variantOf ||
				item.layers.some((layer) => {
					const target = live.layers.find(({ id }) => id === layer.id);
					return (
						!target || stableStringify(layerRows(target)) !== stableStringify(layerRows(layer))
					);
				})
			)
				return;
		}
		// Let the shared restore reattach the State's poses even when the live record has no pose table.
		if (before.skeletons) current.skeletons ??= {};
		const source = structuredClone(before);
		Object.assign(source, retainMoveMetadata(before, new Set([part.id])));
		for (const item of source.manifest.items)
			retainItemQa(item, (key) => key.split('/', 1)[0] === part.id);
		const result = await restoreMove(current, source, part.id);
		return result === 'restored' ? current : undefined;
	}

	const item = before.manifest.items.find(({ id }) => id === part.id)!;
	if (item.variantOf && !current.manifest.items.some(({ id }) => id === item.variantOf)) return;
	const source = structuredClone(before) as DressedRecord;
	const restored = source.manifest.items.find(({ id }) => id === part.id)!;
	const savedMaterials = source.manifest.materials.filter(({ owner }) => owner === item.id);
	const liveMaterials = new Set(current.manifest.materials.map(({ id }) => id));
	const restoredMaterials = new Set(savedMaterials.map(({ id }) => id));
	if (
		savedMaterials.some(
			({ id, linkTo }) =>
				liveMaterials.has(id) ||
				(linkTo && !liveMaterials.has(linkTo) && !restoredMaterials.has(linkTo))
		)
	)
		return;
	const clips = new Set(current.manifest.rig.animations.map(({ id }) => id));
	if (restored.frameEdits)
		restored.frameEdits = restored.frameEdits.filter(({ anim }) => clips.has(anim));
	if (restored.paletteRepairs)
		restored.paletteRepairs = restored.paletteRepairs.filter(({ anim }) => clips.has(anim));
	// Keep the full historical order while leaving the live outfit, category and material links untouched.
	const result = restoreRemoved(current as DressedRecord, source, {
		itemIds: [part.id],
		preserveCurrent: true
	});
	return result.items === 1 ? current : undefined;
}
