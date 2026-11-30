import type { Manifest } from '../store/manifest.ts';
import { DIRECTIONS, type DirectionName } from './rig.ts';

type GameFacings = NonNullable<Manifest['gameFacings']>;

/** Preserve explicit assignments when a source is added, including a new source named by an existing output. */
export function extendGameFacings(
	sources: readonly DirectionName[],
	previous: Manifest['gameFacings']
): Manifest['gameFacings'] {
	const assignments: GameFacings = {};
	const owners = new Map<DirectionName, DirectionName>();
	for (const source of sources) {
		const target = previous?.[source];
		if (!target || target === source || !DIRECTIONS.includes(target) || owners.has(target))
			continue;
		assignments[source] = target;
		owners.set(target, source);
	}
	for (const source of sources) {
		if (assignments[source]) continue;
		let target = source;
		// Each explicit assignment frees its own name. Follow the chain to the first free output.
		// A chain starting at an unassigned source cannot enter a cycle because each output has one owner.
		while (owners.has(target)) target = owners.get(target)!;
		if (target !== source) assignments[source] = target;
	}
	return Object.keys(assignments).length ? assignments : undefined;
}

export function assignGameFacing(
	sources: readonly DirectionName[],
	previous: Manifest['gameFacings'],
	source: DirectionName,
	target: DirectionName
): Manifest['gameFacings'] {
	const next = extendGameFacings(sources, previous) ?? {};
	if (!sources.includes(source) || !DIRECTIONS.includes(target)) return previous;
	const current = next[source] ?? source;
	if (current === target) return previous;
	const occupant = sources.find((dir) => (next[dir] ?? dir) === target);
	if (occupant) {
		if (occupant === current) delete next[occupant];
		else next[occupant] = current;
	}
	if (source === target) delete next[source];
	else next[source] = target;
	return Object.keys(next).length ? next : undefined;
}
