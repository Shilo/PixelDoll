import { missingDirections, missingFrames } from '../../lib/dress/dress.ts';
import type { DirectionName } from '../../lib/rig/rig.ts';
import type { Item, Manifest } from '../../lib/store/manifest.ts';
import { extendable } from '../movePricing.ts';

/** What fills a facing an item lacks on a move: posing it (pose_equipment), making the item again because it has no
 *  saved design to pose from, or first drawing the body's own frames for that facing. */
export type GapFix = 'pose' | 'remake' | 'bodyMissing';

/** The facings an item lacks on a move, grouped by what fills them. Empty when it has every frame. */
export function coverageGaps(m: Manifest, item: Item, moveId: string) {
	const base = m.items.find(({ id }) => id === m.rig.baseItem);
	const posable = !!extendable(m, item.id);
	const gaps = new Map<GapFix, DirectionName[]>();
	for (const dir of missingDirections(m, item, moveId)) {
		const fix: GapFix =
			!base || missingFrames(m, base, moveId, dir).length
				? 'bodyMissing'
				: posable
					? 'pose'
					: 'remake';
		gaps.set(fix, [...(gaps.get(fix) ?? []), dir]);
	}
	return gaps;
}
