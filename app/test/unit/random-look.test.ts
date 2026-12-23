import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomVariants, SWATCHES } from '../../src/lib/dress/dress.ts';
import { characterFacts } from '../../src/studio/model.ts';
import type { Manifest, Material } from '../../src/lib/store/manifest.ts';

const fixture = (): Manifest =>
	JSON.parse(
		readFileSync(new URL('../../public/fixtures/s2/fixture.json', import.meta.url), 'utf8')
	);
const material = (id: string, extra: Partial<Material> = {}) =>
	({ id, owner: 'cape_red', ramp: ['#1f3a8a', '#3b5bdb', '#91a7ff'], ...extra }) as Material;

describe('randomVariants', () => {
	test('never lands on the swatch a material already wears, whatever the random draw', () => {
		const m = fixture(),
			swatches = Object.keys(SWATCHES);
		for (const current of swatches)
			for (let i = 0; i < swatches.length; i++) {
				const draw = i / swatches.length;
				const variants = randomVariants(m, [material('cape')], () => draw, 1, { cape: current });
				expect(variants.cape).toBeDefined();
				expect(variants.cape).not.toBe(current);
			}
	});

	test('linked materials follow their source and are never picked', () => {
		const variants = randomVariants(fixture(), [material('trim', { linkTo: 'cape' })], () => 0);
		expect(variants).toEqual({});
	});

	test('the eyes and shading of a body keep their color', () => {
		const m = fixture(),
			owner = m.rig.baseItem;
		Object.assign(
			m.items.find(({ id }) => id === owner)!,
			{
				regions: 'shirt-shorts',
				bareGrays: true
			}
		);
		const variants = randomVariants(m, [
			material('shirt', { owner, ramp: ['#9eacb0'] }),
			material('shorts', { owner, ramp: ['#9eacb1'] }),
			material('details', { owner, ramp: ['#9facb0'] })
		]);
		expect(Object.keys(variants)).toEqual(['shirt', 'shorts']);
	});
});

describe('characterFacts', () => {
	test('reports both frame dimensions and localizes singular, plural and zero counts', () => {
		const m = fixture();
		m.rig.cell = { w: 64, h: 48 };
		expect(characterFacts(m).frame).toBe('64×48 px');
		expect(characterFacts(m).counts).toEqual([
			{ key: 'export.count.directions', vars: { count: 4 } },
			{ key: 'import.count.states', vars: { count: 1 } },
			{ key: 'export.count.moves', vars: { count: 2 } },
			{ key: 'export.count.items', vars: { count: 6 } }
		]);
		m.rig.directions = m.rig.directions.slice(0, 1);
		// Walk alone: one move, and no States line at all.
		m.rig.animations = m.rig.animations.filter(({ id }) => id === 'walk');
		m.items = m.items.filter((i) => i.id === m.rig.baseItem || i.id === 'cape_red');
		expect(characterFacts(m).counts).toEqual([
			{ key: 'export.count.directions', vars: { count: 1 } },
			{ key: 'export.count.moves', vars: { count: 1 } },
			{ key: 'export.count.items', vars: { count: 1 } }
		]);
		m.items = m.items.filter((i) => i.id === m.rig.baseItem);
		expect(characterFacts(m).counts).toEqual([
			{ key: 'export.count.directions', vars: { count: 1 } },
			{ key: 'export.count.moves', vars: { count: 1 } },
			{ key: 'export.count.items', vars: { count: 0 } }
		]);
	});
});
