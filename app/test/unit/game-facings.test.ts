import { expect, test } from 'vitest';
import { assignGameFacing, extendGameFacings } from '../../src/lib/rig/gameFacings.ts';
import { DIRECTIONS } from '../../src/lib/rig/rig.ts';

test('swaps an occupied game facing and returns to implicit identity', () => {
	const sources = ['south-west', 'west', 'east'] as const;
	const previous = assignGameFacing(sources, undefined, 'south-west', 'west');
	expect(previous).toEqual({ 'south-west': 'west', west: 'south-west' });
	expect(assignGameFacing(sources, previous, 'south-west', 'south-west')).toBeUndefined();
	expect(previous).toEqual({ 'south-west': 'west', west: 'south-west' });
});

test('a newly saved West view takes the output freed by the Southwest assignment', () => {
	const previous = assignGameFacing(['south-west'], undefined, 'south-west', 'west');
	expect(previous).toEqual({ 'south-west': 'west' });
	expect(extendGameFacings(['south-west', 'west'], previous)).toEqual({
		'south-west': 'west',
		west: 'south-west'
	});
});

test('adding multiple views preserves explicit assignments through a chain', () => {
	const previous = {
		'south-west': 'west',
		'north-west': 'south-west',
		'south-east': 'east'
	} as const;
	const extended = extendGameFacings(DIRECTIONS, previous);
	expect(extended).toEqual({ ...previous, west: 'north-west', east: 'south-east' });
	expect(new Set(DIRECTIONS.map((source) => extended?.[source] ?? source))).toEqual(
		new Set(DIRECTIONS)
	);
	expect(extendGameFacings(DIRECTIONS, undefined)).toBeUndefined();
});
