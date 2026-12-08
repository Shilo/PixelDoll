import { expect, test, vi } from 'vitest';
import {
	fitPrices,
	pickedOffers,
	type FitOffer,
	type FitRow
} from '../../src/studio/itemGeneration.ts';
import type { Item } from '../../src/lib/store/manifest.ts';
import type { ItemFitMethod } from '../../src/studio/create.ts';
import type { DirectionName } from '../../src/lib/store/manifest.ts';
import { plannedFit } from '../../src/studio/modelPickers.ts';

vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key, formatNumber: String }));

const offer = (
	item: string,
	gens: number,
	methods: ItemFitMethod[],
	dirs: DirectionName[] = ['south']
): FitOffer => ({
	specs: [{ id: 'walk', frames: 4, items: [item], itemsOnly: true, fitItem: true, seed: 1, dirs }],
	gens,
	error: '',
	poseIssues: [],
	methods,
	unposed: []
});

test('each fitting choice reports the routes its plans really run', () => {
	const rows: FitRow[] = [
		{
			name: 'Cap',
			fits: {
				skeleton: offer('cap', 3, ['skeleton']),
				anchor: offer('cap', 10, ['anchor']),
				sheet: null
			}
		},
		{
			name: 'Sword',
			fits: {
				skeleton: offer('sword', 3, ['skeleton']),
				anchor: offer('sword', 15, ['masked']),
				sheet: null
			}
		}
	];
	const { prices, routes } = fitPrices(rows);
	expect(prices.anchor).toEqual({ kind: 'priced', min: 25, max: 25 });
	expect(routes).toEqual({ skeleton: ['skeleton'], anchor: ['anchor', 'masked'] });
});

test('a fitting choice names the model that really runs, and keeps its tradeoffs only when every route shares them', () => {
	expect(plannedFit(['masked'])).toEqual({
		model: 'Inpaint V3',
		detail: 'modelPicker.itemMove.masked.detail',
		con: 'modelPicker.itemMove.masked.con'
	});
	// Reuse that falls back to editing frozen frames is not Skeleton V3.
	expect(plannedFit(['skeleton', 'anchor'])).toEqual({ model: 'Skeleton V3 + Pro' });
	expect(plannedFit(['grid'])?.model).toBe('Inpaint V3');
	expect(plannedFit([])).toBeUndefined();
});

test('a choice that some items cannot take names them and the route they get instead', () => {
	// "Redraw all directions at once" on a 64 px character plans an ordinary redraw.
	const rows: FitRow[] = [
		{
			name: 'Cap',
			fits: {
				skeleton: offer('cap', 3, ['skeleton']),
				anchor: offer('cap', 10, ['anchor']),
				sheet: offer('cap', 10, ['anchor'])
			}
		},
		{
			name: 'Sword',
			fits: {
				skeleton: offer('sword', 15, ['masked']),
				anchor: offer('sword', 15, ['masked']),
				sheet: offer('sword', 15, ['masked'])
			}
		}
	];
	const { routes, fallback } = fitPrices(rows);
	expect(fallback).toEqual({
		skeleton: { redraw: ['Sword'] },
		sheet: { redraw: ['Cap', 'Sword'] }
	});
	expect(plannedFit(routes.sheet!)).toEqual({ model: 'Pro + Inpaint V3' });
});

test('a redraw choice that poses some items with their saved design says they are reused', () => {
	const rows: FitRow[] = [
		{
			name: 'Cape',
			fits: {
				skeleton: offer('cape', 3, ['skeleton']),
				anchor: offer('cape', 3, ['skeleton']),
				sheet: offer('cape', 3, ['skeleton'])
			}
		}
	];
	expect(fitPrices(rows).fallback).toEqual({
		anchor: { reuse: ['Cape'] },
		sheet: { reuse: ['Cape'] }
	});
});

test('a choice that covers only some items names the ones its price leaves out', () => {
	const rows: FitRow[] = [
		{
			name: 'Cap',
			fits: {
				skeleton: offer('cap', 3, ['skeleton']),
				anchor: offer('cap', 10, ['anchor']),
				sheet: null
			}
		},
		{
			name: 'Old boots',
			fits: { skeleton: null, anchor: offer('boots', 10, ['anchor']), sheet: null }
		}
	];
	const { prices, short, compare } = fitPrices(rows);
	expect(prices.skeleton).toEqual({ kind: 'priced', min: 3, max: 3 });
	// A choice no item can take is unavailable instead.
	expect(short).toEqual({ skeleton: ['Old boots'] });
	expect(compare).toBe(false);
});

test('grouped redraws, which wait for a review, run after the items that need none', () => {
	const sheet = (item: string): FitOffer => {
		const o = offer(item, 15, ['sheet'])!;
		return { ...o, specs: o.specs.map((spec) => ({ ...spec, itemMethod: 'sheet' as const })) };
	};
	const rows = [
		{ item: { id: 'boots' } as Item, offer: sheet('boots') },
		{ item: { id: 'sword' } as Item, offer: offer('sword', 9, ['skeleton']) },
		{ item: { id: 'hat' } as Item, offer: sheet('hat') }
	];
	const picked = pickedOffers(rows, ['boots', 'sword', 'hat']);
	expect(picked.specs.map((spec) => spec.items[0])).toEqual(['sword', 'boots', 'hat']);
	expect(picked.reviewsInTurn).toBe(true);
	expect(pickedOffers(rows, ['boots', 'sword']).reviewsInTurn).toBe(false);
});
