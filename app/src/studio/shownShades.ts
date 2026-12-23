import { colorCounts, fromHex } from '../lib/dress/palette.ts';
import type { Img } from '../lib/image/png.ts';
import type { Material, Project } from '../lib/store/manifest.ts';

/** The most steps a color tile or swatch draws: the smallest is 44 px wide. */
const MOST = 12;

// Pixels never change in place, so each image is counted once however often the project changes while Colors is open.
const counted = new WeakMap<Img, Map<number, number>>();
const countsOf = (image: Img) => {
	const counts = counted.get(image) ?? colorCounts([image]);
	counted.set(image, counts);
	return counts;
};

/**
 * The steps of a material's ramp that a tile or swatch draws, for any of its variant ramps (they swap colors by index).
 * A ramp lists every shade in the art, and a generated character can hold a hundred nearly equal ones that would draw as
 * a bar code. So a long ramp shows the shades its owner's standing design uses most, in ramp order.
 */
export function shownShades(
	p: Pick<Project, 'manifest' | 'images'>,
	{ owner, ramp }: Pick<Material, 'owner' | 'ramp'>
): number[] {
	const steps = ramp.map((_, i) => i);
	const item = p.manifest.items.find(({ id }) => id === owner);
	if (ramp.length <= MOST || !item) return steps;
	const counts = item.layers.flatMap(({ cells }) =>
		Object.values(cells?.[item.standing ?? 'default'] ?? cells?.default ?? {})
			.flat(2)
			.flatMap((hash) => (hash && p.images.get(hash)) || [])
			.map(countsOf)
	);
	const uses = ramp.map(fromHex).map((c) => counts.reduce((sum, of) => sum + (of.get(c) ?? 0), 0));
	const used = steps.filter((i) => uses[i]);
	return used.length
		? used
				.sort((a, b) => uses[b] - uses[a])
				.slice(0, MOST)
				.sort((a, b) => a - b)
		: steps;
}
