// What the item details' "Stowed look" offers for a held item: its price, or why it cannot be drawn, localized at the
// button instead of thrown by the generator (lib/items/stow-generate.ts), and how a redrawn look replaces the saved one.
import { heldStanding, stowReach, type StowGap } from '../lib/compose/stow.ts';
import { stableStringify } from '../lib/image/hash.ts';
import { planStow, stowSource, StowError, type StowStop } from '../lib/items/stow-generate.ts';
import { errorMessage, LocalizedError, message, type Message } from '../lib/message.ts';
import { STANDING_ITEM_FLASH_MINIMUM_TIER } from '../lib/pixellab/plans.ts';
import type { DirectionName, Item, ItemStow, Manifest, Project } from '../lib/store/manifest.ts';

/** The price of drawing the look (one call, any number of facings), with where it hides or is placed only approximately
 *  (stowReach): the saved look's, else a full draw's, said beside the price before paying. `views` are the facings a look
 *  is drawn in: those the saved look has art for, and the rest. */
export type StowOffer =
	| {
			gens: number;
			minimumTier: number;
			views: { drawn: DirectionName[]; missing: DirectionName[] };
			reach: { hidden: StowGap[]; approximate: string[] };
	  }
	| { error: Message | string };

const STOP_KEYS = {
	missing: 'itemPane.stow.errors.missing',
	notHeld: 'itemPane.stow.errors.notHeld',
	unfitted: 'itemPane.stow.errors.unfitted',
	stale: 'itemPane.stow.errors.stale',
	noArt: 'itemPane.stow.errors.noArt'
} as const satisfies Record<StowStop, string>;

/** Only a lock keeps two tabs from both paying for one item, so nothing is drawn or
 *  settled without Web Locks. */
export const stowNeedsLocks = () =>
	new LocalizedError(
		'Drawing a stowed look, or saving one that is not saved yet, needs a browser that supports Web Locks. Saved looks still work here.',
		'itemPane.stow.errors.locksRequired'
	);

/** The price of drawing item `itemId`'s stowed look on the saved character, or the reason it cannot be drawn. */
export function stowOffer(p: Project, itemId: string): StowOffer {
	try {
		if (!navigator.locks) throw stowNeedsLocks();
		const src = stowSource(p, itemId),
			stow = p.manifest.items.find((entry) => entry.id === itemId)?.stow;
		const facings = Object.entries(src.facings) as [DirectionName, { standing: string }][];
		const has = ([dir, { standing }]: (typeof facings)[number]) =>
			!!stow?.layer.cells?.[standing]?.[dir]?.[0];
		const names = (list: typeof facings) => list.map(([dir]) => dir);
		return {
			gens: planStow(src).gens,
			minimumTier: STANDING_ITEM_FLASH_MINIMUM_TIER,
			views: {
				drawn: names(facings.filter(has)),
				missing: names(facings.filter((facing) => !has(facing)))
			},
			reach: stowReach(
				p,
				itemId,
				Object.fromEntries(
					(stow ? facings.filter(has) : facings).map(([dir, { standing }]) => [dir, standing])
				)
			)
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
	return message(STOP_KEYS[error.reason], { name });
}

/** What an order for a stowed look was shown: the held item's Standing cells in every facing and its layer frames (what the
 *  left panel, the color snap and the checks read), and the look saved then, which it replaces. A save refuses to replace
 *  anything newer unasked (the image editor or another tab changed it meanwhile); edits elsewhere in the item do not
 *  count. */
export const stowVersion = (m: Manifest, item: Item | undefined) =>
	stableStringify(
		item && [
			item.layers.map(({ cell, pivot }) => ({ cell, pivot })),
			m.rig.directions.filter((d) => !d.mirrorOf).map(({ id }) => heldStanding(m, item, id)),
			item.stow ?? null
		]
	);

/** A redrawn look `fresh` replacing `previous` whole: one call draws every facing, so nothing is kept. `previous`'s
 *  receipts stay for the recorded cost, marked `replaced`, as item re-rolls keep theirs. The same purchase saved already (by
 *  another tab, or just before a crash) returns `previous` itself: there is nothing to save. */
export function mergeStow(previous: ItemStow | undefined, fresh: ItemStow): ItemStow {
	if (!previous) return fresh;
	const bought = fresh.provenance.at(-1);
	if (
		bought &&
		previous.provenance.some(
			({ requestHash, jobId }) => requestHash === bought.requestHash && jobId === bought.jobId
		)
	)
		return previous;
	return {
		...fresh,
		provenance: [
			...previous.provenance.map((receipt) =>
				receipt.replaced ? receipt : { ...receipt, replaced: true as const }
			),
			...fresh.provenance
		]
	};
}
