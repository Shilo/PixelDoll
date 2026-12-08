import { hasCompleteCells, missingDirections, missingFrames } from '../../lib/dress/dress.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Item, Manifest } from '../../lib/store/manifest.ts';
import { extendable } from '../movePricing.ts';

/** What fills a facing an item lacks on a move: posing it (pose_equipment), making the item again because it has no
 *  saved design to pose from, or first drawing the body's own frames for that facing. 'followed' is not a gap people
 *  see: joint follow already shows the item there from its Standing art (approximate frames), as Play mode and every
 *  export do, and posing it only replaces those with drawn frames. */
export type GapFix = 'pose' | 'remake' | 'bodyMissing' | 'followed';

/** The one remedy for an item without a saved design (a demo, copied or older item), wherever pose_equipment refuses it
 *  or a coverage gap names it: pose_equipment can neither pose nor fix it, so it is made again to replace it, as Studio's
 *  Redraw item does. */
export const remakeReason = (item: { id: string; name: string; slot?: string }, moveId: string) =>
	`"${item.name}" has no saved design to pose from (a demo, copied or older item), so pose_equipment cannot pose or fix it on ${moveId}. Only if the user wants that: make it again with create_item${item.slot ? ` in slot ${item.slot}` : ''} from its saved prompt, with replaces and referenceItem ${item.id} (paid). Keeping the new item swaps it into every outfit and moves the old one to Trash; then pose it with pose_equipment.`;

/** The facings an item lacks drawn frames for on a move, grouped by what fills them. Empty when it has every frame. Pass
 *  `shown`, followView's manifest (what Play mode and exports draw), to tell followed facings apart; without it every gap counts as missing. */
export function coverageGaps(m: Manifest, item: Item, moveId: string, shown?: Manifest) {
	const base = m.items.find(({ id }) => id === m.rig.baseItem);
	const shownItem = shown?.items.find(({ id }) => id === item.id);
	const posable = !!extendable(m, item.id);
	const gaps = new Map<GapFix, DirectionName[]>();
	for (const dir of missingDirections(m, item, moveId)) {
		const fix: GapFix =
			!base || missingFrames(m, base, moveId, dir).length
				? 'bodyMissing'
				: shown && shownItem && hasCompleteCells(shown, shownItem, moveId, dir)
					? 'followed'
					: posable
						? 'pose'
						: 'remake';
		gaps.set(fix, [...(gaps.get(fix) ?? []), dir]);
	}
	return gaps;
}
