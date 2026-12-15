import { expect, test } from 'vitest';
import { makeImg } from '../../src/lib/image/png.ts';
import { gridPrompt, itemPrompt, itemSheetPrompt } from '../../src/lib/items/items.ts';
import { requestTier } from '../../src/lib/pixellab/plans.ts';
import { artFacing, sideFacingAvailable } from '../../src/lib/rig/sideFacing.ts';
import { createPlan } from '../../src/studio/apiPlans.ts';
import { createMinimumTier, type CreateSpec } from '../../src/studio/create.ts';
import { rotationAnchors, rotationMidpoint } from '../../src/studio/facingRotation.ts';
import { estimate } from '../../src/studio/movePricing.ts';

const spec: CreateSpec = {
	name: 'Scout',
	description: 'An adventurer',
	size: 64,
	view: 'side',
	seed: 42,
	directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }]
};

test('three-quarter keeps the horizontal direction and slight turn buys only independent views', () => {
	expect(sideFacingAvailable('side', ['west'])).toBe(true);
	expect(sideFacingAvailable('side', ['south-east'])).toBe(false);
	expect(sideFacingAvailable('low top-down', ['east', 'west'])).toBe(false);
	expect(artFacing({ sideFacingAngle: 45 }, 'east')).toBe('south-east');
	expect(artFacing({ sideFacingAngle: 45 }, 'west')).toBe('south-west');
	expect(artFacing({ sideFacingAngle: 22.5 }, 'west')).toBe('west');
	expect(estimate({ ...spec, sideFacingAngle: 45 })).toEqual(estimate(spec));
	expect(createMinimumTier(spec)).toBe(0);
	expect(createMinimumTier({ ...spec, sideFacingAngle: 45 })).toBe(0);
	expect(createMinimumTier({ ...spec, sideFacingAngle: 22.5 })).toBe(
		requestTier({ method: 'POST', endpoint: '/animate-pixminimax', params: null })
	);
	expect(createMinimumTier({ ...spec, sideFacingAngle: 22.5 })).toBe(1);
	const mirrored = { ...spec, sideFacingAngle: 22.5 } as const;
	const both = { ...mirrored, directions: [{ id: 'east' }, { id: 'west' }] } satisfies CreateSpec;
	expect(estimate(mirrored).gens).toBe(estimate(spec).gens + 1);
	expect(estimate(both).gens).toBe(estimate(spec).gens + 2);
	const requests = createPlan(both).filter(({ path }) => path === '/animate-pixminimax');
	expect(requests.map(({ body, generations }) => ({ body, generations }))).toMatchObject([
		{
			body: { direction: 'east', frame_count: 4, enhance_prompt: false, seed: 42 },
			generations: 1
		},
		{ body: { direction: 'west', frame_count: 4, enhance_prompt: false, seed: 42 }, generations: 1 }
	]);
});

test('a paid clip must yield a bounded in-between on the same native pixel grid', () => {
	const standing = (width: number, offset = 0, red = 0) => {
		const img = makeImg(47, 48);
		for (let y = 6; y < 43; y++)
			for (let x = 18 + offset; x < 18 + offset + width; x++)
				img.data.set([red, 0, 0, 255], (y * img.w + x) * 4);
		return img;
	};
	const [first, last] = rotationAnchors(standing(8), standing(16));
	const [middle] = rotationAnchors(standing(12), standing(12));
	expect([first.w, first.h]).toEqual([48, 48]);
	expect(rotationMidpoint([first, first, middle, last, last], first, last)).toEqual(middle);
	expect(rotationMidpoint([first, first, first, last, last], first, last)).toBeUndefined();
	expect(rotationMidpoint([first, first, first, middle, last], first, last)).toEqual(middle);
	expect(rotationMidpoint([first, first, last, last, last], first, last)).toBeUndefined();
	expect(
		rotationMidpoint([first, first, makeImg(48, 48), last, last], first, last)
	).toBeUndefined();
	expect(rotationMidpoint([first, middle, last], first, last)).toBeUndefined();
	const [neighbor] = rotationAnchors(standing(10), standing(10));
	expect(
		rotationMidpoint([first, neighbor, middle, last, last], first, last, (frame) => {
			return frame.data[(6 * frame.w + 29) * 4 + 3] === 0;
		})
	).toEqual(neighbor);
	const [narrowEnd] = rotationAnchors(standing(10), standing(10));
	for (const frame of [standing(8, 1), standing(8, 0, 255)]) {
		const [changed] = rotationAnchors(frame, frame);
		expect(
			rotationMidpoint([first, first, changed, narrowEnd, narrowEnd], first, narrowEnd)
		).toBeUndefined();
	}
});

test('equipment prompts preserve artwork facing while cell keys stay east and west', () => {
	const common = {
		item: 'leather cap',
		slot: 'head',
		key: 'green',
		anim: 'walk',
		cell: { w: 64, h: 64 }
	} as const;
	const cells = ['walk/east/0'];
	expect(itemPrompt('leather cap', 'green', cells)).toContain('east (side view)');
	expect(itemPrompt('leather cap', 'green', cells, undefined, true, 45)).toContain(
		'south-east (front three-quarter view)'
	);
	expect(
		gridPrompt({ ...common, dir: 'west', refs: ['west'], n: 3, sideFacingAngle: 22.5 })
	).toContain('west with the slight turn');
	expect(
		itemSheetPrompt({ ...common, dirs: ['west', 'east'], frames: 3, sideFacingAngle: 45 })
	).toContain('south-west (front three-quarter view)');
});
