import { app } from '../lib/app.svelte.ts';
import { canPoseItem } from '../lib/items/items.ts';
import { accountTier } from '../lib/pixellab/plans.ts';
import type { DirectionName, Manifest } from '../lib/store/manifest.ts';
import type { MoveSpec } from './create.ts';

/** Repair keeps the design and changes only the item area (Inpaint V3); redraw is a new attempt (Edit Images V2). */
export type ItemFix = 'repair' | 'redraw';
export const ITEM_FIXES: readonly ItemFix[] = ['repair', 'redraw'];

/** The paid fix of one saved item's frames on one move, for one drawn (not mirrored) direction: null when the item has
 *  no saved design to pose there or the move has no poses in that direction. Studio's Quality tools and the agent's
 *  pose_equipment fix both price it with itemMoveOffer. */
export function itemFixSpec(
	manifest: Manifest | undefined,
	itemId: string,
	clipId: string,
	direction: DirectionName,
	fix: ItemFix = 'repair'
): MoveSpec | null {
	const item = manifest?.items.find((entry) => entry.id === itemId);
	const clip = manifest?.rig.animations.find((entry) => entry.id === clipId);
	if (
		!clip ||
		!manifest ||
		!item ||
		!canPoseItem(manifest, item, [direction]) ||
		!item.key ||
		!item.dressed?.[direction] ||
		clip.sources?.[direction]?.keypoints?.length !== clip.cells
	)
		return null;
	return {
		id: clip.id,
		frames: clip.cells,
		items: [item.id],
		dirs: [direction],
		itemMethod: 'grid',
		...(fix === 'redraw'
			? { redrawItem: true }
			: { preferTierOneRepair: (accountTier(app.balance) ?? 1) < 2 ? true : undefined }),
		itemsOnly: true,
		seed: 0
	};
}
