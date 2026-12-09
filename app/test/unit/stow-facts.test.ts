import { expect, test, vi } from 'vitest';
import type { Item, Project } from '../../src/lib/store/manifest.ts';
import { stowFacts } from '../../src/studio/automation/stowFacts.ts';

const offer = vi.hoisted(() => ({ views: { drawn: [] as string[], missing: [] as string[] } }));
// Studio's offer is stubbed: these facts only word it for an agent.
vi.mock('../../src/studio/stowOffer.ts', () => ({
	stowOffer: () => ({
		gens: 6,
		minimumTier: 1,
		views: offer.views,
		reach: { hidden: [], approximate: [] },
		...(offer.views.drawn.length && offer.views.missing.length
			? { missing: { dirs: offer.views.missing, gens: 2 } }
			: {})
	})
}));
vi.mock('../../src/lib/compose/stow.ts', () => ({ stowGaps: () => [], stowStale: () => false }));

const project = { manifest: { rig: {}, items: [] } } as unknown as Project;
const sword = (stow: boolean) =>
	({ id: 'sword', ...(stow ? { stow: { checks: {} } } : {}) }) as unknown as Item;
const price = (stow: boolean, drawn: string[], missing: string[]) => {
	offer.views = { drawn, missing };
	return (stowFacts(project, sword(stow)) as { price: Record<string, unknown> }).price;
};

test('the price names the call that buys it: a first draw, the missing views, or a redraw', () => {
	expect(price(false, [], ['south', 'east'])).toEqual({
		tool: 'pose_equipment',
		args: { itemId: 'sword', stowed: true },
		generations: 6,
		minimumTier: 1
	});
	expect(price(true, ['south'], ['east'])).toMatchObject({
		args: { itemId: 'sword', stowed: true },
		missingViewsOnly: { directions: ['east'], generations: 2 }
	});
	// Every view drawn: the same call without fix redraw buys nothing, so the price is the redraw's.
	expect(price(true, ['south', 'east'], [])).toEqual({
		tool: 'pose_equipment',
		args: { itemId: 'sword', stowed: true, fix: 'redraw' },
		redraw: true,
		generations: 6,
		minimumTier: 1
	});
});

test('a kept look that was not saved names the free save', () => {
	offer.views = { drawn: [], missing: ['south'] };
	expect(stowFacts(project, sword(false), { unsaved: true })).toMatchObject({
		unsaved: true,
		unsavedNote: expect.stringMatching(/maxGenerations 0 saves it at no charge/)
	});
});
