// The names the stowed look tools share, apart from stowFacts.ts so reading an item never loads the generator. The paid
// drawing is pose_equipment with stowed true, not a tool of its own: the Full list is at VS Code's 128-tool limit.
import type { Item, Manifest } from '../../lib/store/manifest.ts';

export const STOW_TOOL = 'pose_equipment';
/** How an agent names the paid drawing in a sentence. */
export const STOW_CALL = 'pose_equipment with stowed true';

/** Whether an item sits in a hand slot: only those can be stowed. */
export const heldItem = (m: Manifest, item: Pick<Item, 'slot'>) =>
	m.slots.find((slot) => slot.id === item.slot)?.class === 'held';
