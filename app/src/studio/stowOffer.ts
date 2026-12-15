// What the item details' "Stowed look" offers for a held item: its price, or why it cannot be drawn, localized at the
// button instead of thrown by the generator (lib/items/stow-generate.ts), and how a regenerated look keeps the facings a
// new call did not draw.
import { heldStanding, stowReach, type StowGap } from '../lib/compose/stow.ts';
import { stableStringify } from '../lib/image/hash.ts';
import { planStow, stowSource, StowError, type StowStop } from '../lib/items/stow-generate.ts';
import { errorMessage, message, type Message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import type { DirectionName, Item, ItemStow, Manifest, Project } from '../lib/store/manifest.ts';

/** The price of a full draw, and of drawing only the facings a saved look is missing (when some, not all, are), with
 *  where the look hides or is placed only approximately (stowReach): the saved look's, else a full draw's, said beside the
 *  price before paying. `views` are the facings a look is drawn in: those the saved look has art for, and the rest. */
export type StowOffer =
	| {
			gens: number;
			minimumTier: number;
			missing?: { dirs: DirectionName[]; gens: number };
			views: { drawn: DirectionName[]; missing: DirectionName[] };
			reach: { hidden: StowGap[]; approximate: string[] };
	  }
	| { error: Message | string };

const STOP_KEYS = {
	missing: 'itemPane.stow.errors.missing',
	notHeld: 'itemPane.stow.errors.notHeld',
	unfitted: 'itemPane.stow.errors.unfitted',
	stale: 'itemPane.stow.errors.stale',
	noArt: 'itemPane.stow.errors.noArt',
	frameHeight: 'itemPane.stow.errors.frameHeight',
	tooWide: 'itemPane.stow.errors.tooWide'
} as const satisfies Record<StowStop, string>;

/** The price of drawing item `itemId`'s stowed look on the saved character, or the reason it cannot be drawn. */
export function stowOffer(p: Project, itemId: string): StowOffer {
	try {
		const src = stowSource(p, itemId),
			stow = p.manifest.items.find((entry) => entry.id === itemId)?.stow;
		const facings = Object.entries(src.facings) as [DirectionName, { standing: string }][];
		const dirs = stow
			? facings
					.filter(([dir, { standing }]) => !stow.layer.cells?.[standing]?.[dir]?.[0])
					.map(([dir]) => dir)
			: [];
		return {
			gens: planStow(src).gens,
			minimumTier: STANDING_ITEM_FLASH_MINIMUM_TIER,
			views: stow
				? {
						drawn: facings.map(([dir]) => dir).filter((dir) => !dirs.includes(dir)),
						missing: dirs
					}
				: { drawn: [], missing: facings.map(([dir]) => dir) },
			reach: stowReach(
				p,
				itemId,
				Object.fromEntries(
					facings
						.filter(([dir]) => !dirs.includes(dir))
						.map(([dir, { standing }]) => [dir, standing])
				)
			),
			...(dirs.length && dirs.length < facings.length
				? { missing: { dirs, gens: planStow(src, dirs).gens } }
				: {})
		};
	} catch (error) {
		return { error: stowErrorMessage(p, itemId, error) };
	}
}

/** An error drawing item `itemId`'s stowed look, in the user's language when it is one of the generator's own stops.
 *  Anything else (damaged data) still shows, in its own words. */
export function stowErrorMessage(p: Project, itemId: string, error: unknown): Message | string {
	if (!(error instanceof StowError)) return errorMessage(error);
	const name = p.manifest.items.find((entry) => entry.id === itemId)?.name ?? itemId;
	return message(STOP_KEYS[error.reason], { name, size: p.manifest.rig.cell.h });
}

/** What a stowed look is drawn from: the held item's Standing cells in every facing and its layer frames (what the sidecar,
 *  the color snap and the checks read). A save refuses a look drawn from other art (the image editor or another tab
 *  changed it meanwhile); edits elsewhere in the item, or to the saved look, do not count (the save merges with it). */
export const stowArtVersion = (m: Manifest, item: Item | undefined) =>
	stableStringify(
		item && [
			item.layers.map(({ cell, pivot }) => ({ cell, pivot })),
			m.rig.directions.filter((d) => !d.mirrorOf).map(({ id }) => heldStanding(m, item, id))
		]
	);

/** A regenerated look `fresh` that keeps `previous`'s facings in `missing` (calls that drew nothing), with their checks,
 *  when both share one layer canvas. Nothing is ever resent to fill them. `previous`'s receipts stay for the recorded cost,
 *  those that drew no kept facing marked `replaced`, as item re-rolls keep theirs. */
export function mergeStow(
	previous: ItemStow | undefined,
	fresh: ItemStow,
	missing: readonly DirectionName[]
): ItemStow {
	if (!previous) return fresh;
	const frame = (s: ItemStow) =>
		stableStringify({ cell: s.layer.cell, pivot: s.layer.pivot, target: s.target });
	const same = frame(previous) === frame(fresh);
	const cells = structuredClone(fresh.layer.cells ?? {}),
		checks = { ...fresh.checks },
		kept = new Set<string>();
	for (const [clip, dirs] of same ? Object.entries(previous.layer.cells ?? {}) : [])
		for (const dir of missing) {
			const row = dirs?.[dir];
			if (!row) continue;
			(cells[clip] ??= {})[dir] = [...row];
			const old = previous.checks?.[dir];
			if (old) checks[dir] = [...old];
			row.forEach((hash, i) => hash && kept.add(`${clip}/${dir}/${i}`));
		}
	const provenance = [
		...previous.provenance.map((receipt) =>
			receipt.replaced || receipt.produced?.some((cell) => kept.has(cell))
				? receipt
				: { ...receipt, replaced: true as const }
		),
		...fresh.provenance
	];
	if (!kept.size) return { ...fresh, provenance };
	// Kept facings drawn from other art keep the look flagged until it is redrawn whole.
	const { from: _from, ...rest } = fresh;
	const from =
		stableStringify(previous.from) === stableStringify(fresh.from) ? fresh.from : previous.from;
	return {
		...rest,
		layer: { ...fresh.layer, cells },
		...(Object.keys(checks).length ? { checks } : {}),
		...(from ? { from } : {}),
		provenance
	};
}
