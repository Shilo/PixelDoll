import { colorCounts, fromHex } from '../lib/dress/palette.ts';
import type { Material, Project } from '../lib/store/manifest.ts';

/** The most steps a color tile or swatch draws: the smallest is 44 px wide. */
const MOST = 12;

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
	if (ramp.length <= MOST) return steps;
	const layers = p.manifest.items.find(({ id }) => id === owner)?.layers ?? [];
	const counts = colorCounts(
		layers.flatMap(({ cells }) =>
			Object.values(cells.default ?? Object.values(cells)[0] ?? {})
				.flat(2)
				.flatMap((hash) => (hash && p.images.get(hash)) || [])
		)
	);
	const uses = ramp.map((hex) => counts.get(fromHex(hex)) ?? 0);
	const used = steps.filter((i) => uses[i]);
	return used.length
		? used
				.sort((a, b) => uses[b] - uses[a])
				.slice(0, MOST)
				.sort((a, b) => a - b)
		: steps;
}
