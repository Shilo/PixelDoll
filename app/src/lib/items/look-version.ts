// What an unkept Try on look depends on, and how it follows its character's edits. The character store applies this to every
// write, so this module stays free of item generation.
import { sha256Sync, stableStringify } from '../image/hash.ts';
import { DEFAULT_MOVE, matchesStanding, rigArtworkVersion, type Rig } from '../rig/rig.ts';
import type { Slot } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { shopDirectionSource, type ShopBatch } from '../store/shop-batches.ts';
import { behaviorOf, requireSlot, retainSlotDirections, SLOTS } from './slots.ts';

export const bodyLayer = ({ manifest }: StoredProject) =>
	manifest.items.find((item) => item.id === manifest.rig.baseItem)?.layers[0];

export const slotVersion = (slot: Slot) => ({
	id: slot.id,
	behavior: behaviorOf(slot),
	class: slot.class,
	anchor: slot.anchor,
	band: slot.band,
	promptTemplate: slot.promptTemplate,
	z: slot.z,
	bgZ: slot.bgZ,
	clips: slot.clips,
	zOverrides: slot.zOverrides
});

/** Compare the category as it draws on these facings. Omitted and empty overrides draw identically. */
export function effectiveLookSlotVersion(slot: Slot, directions: Rig['directions']): string {
	const [effective] = retainSlotDirections([slot], directions);
	const version = slotVersion(effective);
	return stableStringify({
		...version,
		zOverrides: version.zOverrides?.length ? version.zOverrides : undefined
	});
}

const versionInput = (rec: StoredProject, slot: Slot) =>
	stableStringify({
		rig: rigArtworkVersion(rec.manifest.rig, rec.character),
		body: bodyLayer(rec)?.cells,
		skeletons: rec.skeletons,
		slot: slotVersion(slot)
	});

export const itemVariantVersionInput = (rec: StoredProject, slot: string) =>
	versionInput(rec, requireSlot(rec.manifest, slot));

export function refreshLookVersion(batch: ShopBatch, version: string) {
	const { version: old, requestHash } = batch.plan;
	batch.plan = { ...batch.plan, version };
	for (const { draft } of Object.values(batch.finishes)) {
		const stored = draft.variation?.plan;
		if (draft.variation && stored?.version === old && stored.requestHash === requestHash)
			draft.variation.plan = { ...stored, version };
	}
}

/** `rec` without its PixelLab link and the moves a batch's looks cannot depend on. Looks are drawn and finished on standing views
 *  (availableStandingCoverage), so that is every move of several frames and every still frame that does not show the
 *  standing view, unless one of the batch's plans or paid calls names it. */
function lookSource(rec: StoredProject, batch: ShopBatch): StoredProject {
	const { rig, items } = rec.manifest;
	const body = bodyLayer(rec);
	const named = JSON.stringify([batch.plan, batch.finishes]);
	const unrelated = new Set(
		rig.animations
			.filter(
				(clip) =>
					clip.id !== DEFAULT_MOVE &&
					!named.includes(`${JSON.stringify(clip.id).slice(0, -1)}/`) &&
					(clip.cells > 1 ||
						rig.directions.some(
							({ id, mirrorOf }) =>
								!mirrorOf &&
								rig.rest?.[id] &&
								!rig.rest[id].registrationOnly &&
								!matchesStanding(rig, clip, id, body?.cells?.[clip.id]?.[id]?.[0])
						))
			)
			.map(({ id }) => id)
	);
	const without = <T>(rows: Record<string, T> | undefined) =>
		rows &&
		Object.fromEntries(Object.entries(rows).filter(([key]) => !unrelated.has(key.split('/')[0])));
	const anchors = Object.entries(rig.anchors ?? {}).flatMap(([id, track]) => {
		const rows = without(track);
		return rows && Object.keys(rows).length ? [[id, rows]] : [];
	});
	const skeletons = without(rec.skeletons);
	return {
		...rec,
		character: undefined,
		skeletons: skeletons && Object.keys(skeletons).length ? skeletons : undefined,
		manifest: {
			...rec.manifest,
			rig: {
				...rig,
				baseHash: undefined,
				animations: rig.animations.filter(({ id }) => !unrelated.has(id)),
				anchors: anchors.length ? Object.fromEntries(anchors) : undefined
			} as unknown as Rig,
			items: items.map((item) =>
				item.id === rig.baseItem
					? { ...item, layers: [{ ...item.layers[0], cells: without(body?.cells) }] }
					: item
			)
		}
	} as StoredProject;
}

/** Carry Try on looks through an edit from `before` to `after`, so it never strands paid work: looks the edit cannot
 *  affect stay finishable, and the others keep the body they were made on (directionSource). Looks an edited equipment
 *  category outdates are left alone, since editing it back brings them back. */
export function carryTryOnLooks(before: StoredProject, after: StoredProject): void {
	for (const [id, batch] of Object.entries(after.itemVariations ?? {})) {
		const plan = batch.plan;
		if (!before.itemVariations?.[id] || !plan?.spec) continue;
		// Looks already kept on an earlier body still follow the character's PixelLab link.
		const was = { ...before, ...batch.directionSource };
		const slot = [...(was.manifest.slots ?? []), ...SLOTS].find(
			(entry) => entry.id === plan.spec.slot
		);
		if (!slot) continue;
		const version = () => {
			const source = { ...after, ...batch.directionSource };
			const current = [...source.manifest.slots, ...SLOTS].find((entry) => entry.id === slot.id);
			if (!current) return versionInput(source, slot);
			// Inserting a default category or saving an outfit can drop overrides for absent facings.
			// Update the raw fingerprint only when that leaves the category used by the look the same.
			const { directions } = source.manifest.rig;
			return versionInput(
				source,
				current === slot ||
					effectiveLookSlotVersion(slot, directions) ===
						effectiveLookSlotVersion(current, directions)
					? current
					: slot
			);
		};
		const old = versionInput(was, slot);
		// A version that does not match was outdated before this edit, or the edit already refreshed it.
		let next = version();
		if (next === old || sha256Sync(old) !== plan.version) continue;
		if (
			!batch.directionSource &&
			versionInput(lookSource(before, batch), slot) !== versionInput(lookSource(after, batch), slot)
		) {
			batch.directionSource = shopDirectionSource(before);
			next = version();
		}
		refreshLookVersion(batch, sha256Sync(next));
	}
}
