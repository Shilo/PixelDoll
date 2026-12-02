import { LocalizedError } from '../message.ts';
import { DEFAULT_MOVE, matchesStanding } from '../rig/rig.ts';
import type { ItemSpec } from './items.ts';
import type { RigCtx } from './run.ts';

/** Clips the item covers: every animation with base cells in every generated direction (the S2 fixture has punch for S/E only). */
export function coverage(ctx: RigCtx): Pick<ItemSpec, 'anims' | 'dirs' | 'clipDirs'> {
	const m = ctx.rec.manifest,
		base = m.items.find((i) => i.id === m.rig.baseItem)!.layers[0];
	const dirs = m.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const clipDirs = Object.fromEntries(
		m.rig.animations.map((a) => [
			a.id,
			dirs.filter(
				(d) => base.cells?.[a.id]?.[d]?.length === a.cells && base.cells[a.id][d]!.every(Boolean)
			)
		])
	);
	const anims = m.rig.animations.filter((a) => clipDirs[a.id].length).map((a) => a.id);
	return { anims, dirs, clipDirs };
}
/** Initial spending covers one still pose, independent of the names or number of animated moves. */
export function availableStandingCoverage(ctx: RigCtx) {
	const m = ctx.rec.manifest,
		rig = m.rig,
		available = coverage(ctx),
		base = m.items.find((i) => i.id === rig.baseItem)!.layers[0];
	const candidates = rig.animations.filter(
		(a) =>
			a.cells === 1 &&
			available.dirs.length &&
			available.clipDirs![a.id].length === available.dirs.length
	);
	const hasRest = available.dirs.every((d) => rig.rest?.[d] && !rig.rest[d]?.registrationOnly);
	const matching = candidates.filter((a) =>
		available.dirs.every((d) => {
			const rest = rig.rest?.[d];
			return (
				!rest || rest.registrationOnly || matchesStanding(rig, a, d, base.cells?.[a.id]?.[d]?.[0])
			);
		})
	);
	const standing =
		candidates.find((a) => a.id === DEFAULT_MOVE) ??
		(hasRest || matching.length === 1 ? matching[0] : undefined);
	if (!standing) return undefined;
	const anims = [
		standing.id,
		...(hasRest && matching.includes(standing)
			? matching.filter((a) => a !== standing).map((a) => a.id)
			: [])
	];
	return {
		anims,
		dirs: available.dirs,
		clipDirs: Object.fromEntries(anims.map((id) => [id, available.dirs])),
		standing: standing.id
	};
}
export function standingCoverage(ctx: RigCtx) {
	const scope = availableStandingCoverage(ctx);
	if (!scope)
		throw new LocalizedError(
			'No complete standing move was found. Import standing views or set up the character with a one-frame standing reference before making an item. No generations were requested.',
			'itemRoute.errors.noStandingMove'
		);
	return scope;
}
