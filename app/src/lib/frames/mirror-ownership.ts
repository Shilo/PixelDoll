import { flipH } from '../rig/mirror.ts';
import type { DirectionName } from '../rig/rig.ts';
import type { CellKey, Layer, Project } from '../store/manifest.ts';

export function mirrorFollowsSource(
	layer: Layer,
	images: Project['images'],
	clip: string,
	source: DirectionName,
	facing: DirectionName,
	cell: number
): boolean {
	const rows = layer.cells?.[clip];
	const mirror = rows?.[facing];
	if (!mirror) return true;
	const stored = mirror[cell];
	const key: CellKey = `${clip}/${facing}/${cell}`;
	if (stored !== undefined && layer.independentMirrors?.[key] === stored) return false;
	const original = rows?.[source]?.[cell];
	if (original === null || stored === null) return original === stored;
	const a = original && images.get(original);
	const b = stored && images.get(stored);
	if (!a || !b || a.w !== b.w || a.h !== b.h || a.data.length !== b.data.length) return false;
	return flipH(a).data.every((value, index) => value === b.data[index]);
}
