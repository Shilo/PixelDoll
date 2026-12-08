// Import's "Use motion": the paid Add a move request that redraws this body in another body's imported move. Studio's
// Import page and add_move importedMotion both price and start it from here.
import type { MoveImportRow } from '../lib/rig/moveImport.ts';
import type { Manifest, Project, RigAnimation } from '../lib/store/manifest.ts';
import { moveMinimumTier, movePreflightWarnings, type MoveSpec } from './create.ts';
import { defaultMoveFrameCount } from './moveAnimationOptions.ts';
import { dirsToCheckStart, genDirs, moveEstimate } from './movePricing.ts';
import { moveReferenceView, moveStartImages } from './moveSource.ts';

/** The request for a motion row; `clips` are the ZIP's clips (the row's loop setting). */
export function importedMotionSpec(
	manifest: Manifest,
	row: MoveImportRow,
	clips: readonly RigAnimation[]
): MoveSpec | undefined {
	if (!row.poses) return;
	const clip = clips.find((entry) => entry.id === row.id),
		n = Object.values(row.poses)[0]?.length ?? 0;
	return {
		id: row.targetId,
		poses: row.poses,
		frames: n,
		animation: {
			model: 'skeleton-v3',
			frameCount: defaultMoveFrameCount('skeleton-v3', manifest.rig.cell.w, n),
			loop: clip?.moveLoop ?? clip?.loop ?? true
		},
		items: [],
		reviewBeforePublish: true,
		seed: 1 + Math.floor(Math.random() * 1_000_000),
		approvedDirs: genDirs(manifest)
	};
}

/** The priced request, or the drawn facings it lacks a starting view for. `project`: the open character, for its
 *  app-side warnings (too little frame room), which the request then accepts as "Generate anyway" does. */
export function importedMotionOffer(
	manifest: Manifest,
	row: MoveImportRow,
	clips: readonly RigAnimation[],
	project?: Project
) {
	const spec = importedMotionSpec(manifest, row, clips);
	if (!spec) return;
	const missing = spec.approvedDirs!.filter(
		(direction) => !moveReferenceView(manifest, spec, direction)
	);
	if (missing.length) return { spec, missing };
	spec.approvedStartChecks = dirsToCheckStart(manifest, spec);
	spec.approvedStartImages = moveStartImages(manifest, spec, spec.approvedDirs!);
	const warnings = project ? movePreflightWarnings(project, spec) : [];
	if (warnings.length) spec.acceptedWarnings = warnings.map((warning) => warning.id);
	const quote = moveEstimate(manifest, spec);
	return {
		spec,
		warnings,
		frames: spec.animation!.frameCount!,
		gens: quote.gens,
		checks: quote.checks,
		tier: moveMinimumTier(manifest, spec)
	};
}
