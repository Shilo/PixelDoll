import { expect, test, vi } from 'vitest';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import type { MoveSpec } from '../../src/studio/create.ts';

vi.mock('svelte-whisper/svelte', () => ({
	t: (key: string, p: Record<string, string> = {}) =>
		key === 'moves.estimate'
			? `~${p.gens} gens`
			: key === 'itemGeneration.methodPrice'
				? `${p.method} · ${p.price}`
				: key,
	formatNumber: String,
	getLocale: () => 'en'
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: { balance: null } }));
const spec = (item: string, sheet: boolean): MoveSpec => ({
	id: 'walk',
	frames: 4,
	items: [item],
	itemsOnly: true,
	fitItem: true,
	seed: 1,
	dirs: ['south'],
	...(sheet ? { itemMethod: 'sheet' as const } : {})
});
vi.mock('../../src/studio/itemGeneration.ts', async (actual) => ({
	...(await actual<typeof import('../../src/studio/itemGeneration.ts')>()),
	clipItemOffer: (_m: Manifest, id: string) => ({
		specs: [spec(id, id !== 'sword')],
		gens: 15,
		error: '',
		poseIssues: [],
		methods: [],
		unposed: []
	})
}));
vi.mock('../../src/studio/create.ts', async (actual) => ({
	...(await actual<typeof import('../../src/studio/create.ts')>()),
	itemMoveOffer: (_m: Manifest, specs: MoveSpec[]) => ({
		specs,
		gens: 15 * specs.length,
		error: '',
		poseIssues: [],
		methods: [],
		unposed: []
	})
}));
const { fitPriceLabel, quickFitOffer } = await import('../../src/studio/itemFitLabels.ts');

test('the stage quick fit queues grouped redraws last and says each waits for its review', () => {
	const m = {} as Manifest;
	const offer = quickFitOffer(m, ['boots', 'sword', 'hat'], 'walk', 'sheet')!;
	expect(offer.specs.map((s) => s.items[0])).toEqual(['sword', 'boots', 'hat']);
	expect(offer.reviewsInTurn).toBe(true);
	expect(quickFitOffer(m, ['boots', 'sword'], 'walk', 'sheet')!.reviewsInTurn).toBe(false);
});

test('a fitting row never wraps its price between the number and the unit', () => {
	const offer = quickFitOffer({} as Manifest, ['sword'], 'walk', 'skeleton')!;
	expect(fitPriceLabel({ ...offer, gens: 9 }, 'skeleton')).toMatch(/ · ~9 gens$/);
});
