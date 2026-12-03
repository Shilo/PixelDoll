import { stableStringify } from '../image/hash.ts';
import { handSide, oppositeHands, twoHanded } from '../runtime/paperdoll.js';
import type { Item, Manifest, Slot } from '../store/manifest.ts';
import { putItem } from './items.ts';
import { behaviorOf, retargetLayerDepth, slotLadder } from './slots.ts';

/** Drawing settings that must agree before the saved design can be used in another paid request. */
const drawingProfile = (slot: Slot) =>
	stableStringify({
		behavior: behaviorOf(slot),
		class: slot.class,
		anchor: slot.anchor,
		band: !!slot.band,
		back: slot.bgZ != null
	});

const drawnForSlot = (item: Item, source: Slot, target: Slot) => {
	const profile = item.drawnFor ?? drawingProfile(source);
	return profile === drawingProfile(target) ? undefined : profile;
};

export function changesItemDrawing(manifest: Manifest, item: Item, target: Slot) {
	const source = manifest.slots.find(({ id }) => id === item.slot);
	return !!source && !!drawnForSlot(item, source, target);
}

export function canRelocateItem(manifest: Manifest, item: Item, target?: Slot) {
	const source = manifest.slots.find((slot) => slot.id === item.slot);
	if (
		item.status !== 'accepted' ||
		item.pending?.length ||
		item.id === manifest.rig.baseItem ||
		item.variantOf ||
		!source ||
		source.class === 'base' ||
		!item.layers.some((layer) => layer.role === 'fg')
	)
		return false;
	return !target || (target.class !== 'base' && !target.required && target.id !== item.slot);
}

export function relocateWornItem(
	items: Record<string, string | null>,
	id: string,
	from: string,
	to: string,
	{ replace = false } = {}
) {
	if (items[from] !== id) return false;
	items[from] = null;
	if (replace || items[to] == null) items[to] = id;
	return true;
}

export function relocateItem(manifest: Manifest, item: Item, target: Slot): Item | undefined {
	const source = manifest.slots.find((slot) => slot.id === item.slot);
	if (!source || !canRelocateItem(manifest, item, target)) return;
	const layers = item.layers.map((layer) => ({
		...layer,
		// A destination without a back depth places existing back artwork behind the base.
		z: retargetLayerDepth(layer, source, target)
	}));
	const next = { ...item, slot: target.id, layers };
	const drawnFor = drawnForSlot(item, source, target);
	if (!drawnFor) delete next.drawnFor;
	else next.drawnFor = drawnFor;
	if (next.hides) next.hides = next.hides.filter((slot) => slot !== target.id);
	const sourceHand = handSide(manifest, source.id);
	const targetHand =
		target.class === 'held' ? (target.anchor === 'hand_l' ? 'left' : 'right') : undefined;
	if (sourceHand && sourceHand !== targetHand && twoHanded(manifest, item)) {
		const canonical = sourceHand === 'left' ? 'main_hand' : 'off_hand';
		const previous = new Set([canonical, ...oppositeHands(manifest, source.id)]);
		next.hides = (next.hides ?? source.hides ?? []).filter((slot) => !previous.has(slot));
		if (targetHand) next.hides.push(targetHand === 'left' ? 'main_hand' : 'off_hand');
		else next.twoHandedOutsideSlot = true;
	}
	if (targetHand && next.twoHandedOutsideSlot) {
		const opposite = targetHand === 'left' ? 'main_hand' : 'off_hand';
		next.hides = [...new Set([...(next.hides ?? target.hides ?? []), opposite])];
		delete next.twoHandedOutsideSlot;
	}
	if (next.untucks) {
		next.untucks = next.untucks.filter((slot) => slot !== target.id);
		if (!next.untucks.length) delete next.untucks;
	}
	putItem(manifest, next, slotLadder(manifest.rig));
	for (const outfit of manifest.presets)
		relocateWornItem(outfit.items, item.id, item.slot, target.id);
	return next;
}
