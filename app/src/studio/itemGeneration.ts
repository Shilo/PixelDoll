import { outfitOnlyItem } from '../lib/equipment/outfit-items.ts';
import { hasCompleteCells, moveDirs } from '../lib/dress/dress.ts';
import type { DirectionName, Item, Manifest } from '../lib/store/manifest.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { Img } from '../lib/image/png.ts';
import { itemMoveOffer, missingItemMoves, type ItemFitMethod, type MoveSpec } from './create.ts';
import { itemDrawings } from './creationSettings.ts';
import { ITEM_FIT_ROUTES } from './itemFitRoutes.ts';
import type { OptionPrice } from './modelPickers.ts';
import { extendable } from './movePricing.ts';

/** Equipment that has every frame in every view the body has for the move or State. */
const drawnFor = (m: Manifest, it: Item, clipId: string, dirs: DirectionName[]) =>
	dirs.every((dir) => hasCompleteCells(m, it, clipId, dir));

/** How many of the character's items (not the body) are drawn for a move or State; null when the body has no view of it.
 *  A partly drawn item counts as missing: the stage hides an incomplete view whole. */
export function clipItemCoverage(
	m: Manifest,
	clipId: string
): { drawn: number; total: number } | null {
	const dirs = moveDirs(m, clipId);
	if (!dirs.length) return null;
	const items = m.items.filter((it) => it.id !== m.rig.baseItem && !outfitOnlyItem(it));
	return {
		drawn: items.filter((it) => drawnFor(m, it, clipId, dirs)).length,
		total: items.length
	};
}

/** The character's items missing frames for a move or State, in Wardrobe order. */
export function clipMissingItems(m: Manifest, clipId: string): Item[] {
	const dirs = moveDirs(m, clipId);
	return dirs.length
		? m.items.filter(
				(it) => it.id !== m.rig.baseItem && !outfitOnlyItem(it) && !drawnFor(m, it, clipId, dirs)
			)
		: [];
}

/** The priced requests that draw one item for one move or State. */
export function clipItemOffer(
	m: Manifest,
	itemId: string,
	clipId: string,
	drawing: ItemDrawing,
	options: {
		seed?: number;
		dirs?: readonly DirectionName[];
		reviewedMoveItems?: boolean;
		replaceItemFrames?: true;
		preferTierOneRepair?: true;
		/** Moves and views kept without poses (rigQa.redo), named in the offer instead of being skipped silently. */
		redo?: readonly string[];
		/** The loaded frames, so a sheet can be measured and offered (missingItemMoves). */
		images?: ReadonlyMap<string, Img>;
		record?: Parameters<typeof itemMoveOffer>[3];
	} = {}
) {
	const specs = missingItemMoves(
		m,
		itemId,
		drawing,
		options.seed ?? 0,
		options.images,
		options.dirs,
		{
			clip: clipId,
			replaceItemFrames: options.replaceItemFrames,
			preferTierOneRepair: options.preferTierOneRepair
		}
	).map((spec): MoveSpec => ({
		...spec,
		...(options.reviewedMoveItems ? { reviewedMoveItems: true } : {})
	}));
	return specs.length ? itemMoveOffer(m, specs, options.redo, options.record) : null;
}

export type FitOffer = ReturnType<typeof clipItemOffer>;
export type FitOffers = Record<ItemDrawing, FitOffer>;

/** One item (or one move of an item) offered in a fitting picker, with each choice's planned offer. */
export type FitRow = { name: string; fits: FitOffers };

/** Each choice's combined price for these rows, the routes its plans really run (so it names the model that does the work),
 *  the rows it cannot reach (`short`, left out of its price) and the rows that run another route instead (`fallback`, by
 *  whether that route reuses or redraws the design), so a
 *  choice never stands for work it does not do. */
export function fitPrices(rows: FitRow[]) {
	const prices: Partial<Record<ItemDrawing, OptionPrice>> = {};
	const routes: Partial<Record<ItemDrawing, ItemFitMethod[]>> = {};
	const short: Partial<Record<ItemDrawing, string[]>> = {};
	const fallback: Partial<Record<ItemDrawing, Partial<Record<'redraw' | 'reuse', string[]>>>> = {};
	const coverage = new Set<string>();
	for (const choice of itemDrawings) {
		const covered = rows.filter(({ fits }) => fits[choice]?.gens != null);
		if (!covered.length) continue;
		const offers = covered.map(({ fits }) => fits[choice]!);
		const gens = offers.reduce((total, offer) => total + (offer.gens ?? 0), 0);
		prices[choice] = { kind: 'priced', min: gens, max: gens };
		routes[choice] = [...new Set(offers.flatMap((offer) => offer.methods))];
		const missed = rows.filter((row) => !covered.includes(row)).map(({ name }) => name);
		if (missed.length) short[choice] = missed;
		for (const { name, fits } of covered) {
			const other = fits[choice]!.methods.filter(
				(method) => ITEM_FIT_ROUTES[method].does !== choice
			);
			if (!other.length) continue;
			// Named by what really happens to the item: posed with its saved design, or drawn again.
			const runs = other.every((method) => ITEM_FIT_ROUTES[method].does === 'skeleton')
				? 'reuse'
				: 'redraw';
			((fallback[choice] ??= {})[runs] ??= []).push(name);
		}
		coverage.add(
			offers
				.flatMap((offer) =>
					offer.specs.flatMap((spec) =>
						spec.items.flatMap((id) => spec.dirs?.map((dir) => `${spec.id}/${id}/${dir}`) ?? [])
					)
				)
				.sort()
				.join('|')
		);
	}
	return { prices, compare: coverage.size === 1, routes, short, fallback };
}

/** The character a borrowed item was drawn for, when it cannot go onto this character's moves: it has no standing design of
 *  its own, so only a copy made for this character can (Make copy for self). */
export const borrowedFrom = (m: Manifest, item: Item) =>
	item.copiedFrom && !extendable(m, item.id) ? item.copiedFrom.name : undefined;

/** Whether one item has every frame in every view the body has for a move or State; null when the body has no view of
 *  it. A partly drawn item counts as missing, as in clipMissingItems. */
export function itemClipDrawn(m: Manifest, itemId: string, clipId: string): boolean | null {
	const dirs = moveDirs(m, clipId),
		item = m.items.find((it) => it.id === itemId);
	return dirs.length && item ? drawnFor(m, item, clipId, dirs) : null;
}

/** Fresh seeds for approved requests, so a repeat attempt is not the same draw. */
export const seeded = (specs: MoveSpec[]) =>
	specs.map((spec) => ({ ...spec, seed: 1 + Math.floor(Math.random() * 1_000_000) }));

/** The chosen rows that can be generated, their requests and their combined estimate. */
export function pickedOffers<Row extends { item: Item; offer: ReturnType<typeof clipItemOffer> }>(
	rows: Row[],
	selected: string[]
) {
	const chosen = rows.filter(
		({ item, offer }) => offer?.specs.length && selected.includes(item.id)
	);
	return {
		chosen,
		gens: chosen.reduce((sum, row) => sum + (row.offer?.gens ?? 0), 0),
		...inReviewOrder(chosen.flatMap(({ offer }) => offer?.specs ?? []))
	};
}

/** The queue order of item requests: a grouped redraw waits for its review before the queue goes on, so it runs after the
 *  items that need none. Every way of adding items to a move queues them in this order. */
export function inReviewOrder(specs: MoveSpec[]) {
	const sheets = specs.filter((spec) => spec.itemMethod === 'sheet');
	return {
		specs: [...specs.filter((spec) => spec.itemMethod !== 'sheet'), ...sheets],
		/** More than one grouped redraw: each waits for its review before the next one starts. */
		reviewsInTurn: sheets.length > 1
	};
}
