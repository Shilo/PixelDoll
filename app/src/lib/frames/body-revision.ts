import { stableStringify } from '../image/hash.ts';
import type { Img } from '../image/png.ts';
import {
	baseHashOf,
	cellHash,
	storedCellHashes,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import type { CellKey, ItemFrameEdit, Manifest, Project } from '../store/manifest.ts';
import { carryBodyFitting, type BodyFitting } from './body-fit-record.ts';
import { planBodyEdit, type BodyEditPlan } from './body-edit.ts';

type FrameImpact = BodyEditPlan['impact'][number];
type FittingImpact = FrameImpact['fitting'][number];

export interface UnresolvedBodyFitting {
	itemId: string;
	key: CellKey;
	beforeBody: Sha256 | null;
	afterBody: Sha256;
	priorFit: FittingImpact['impact'];
}

interface BodyRevision {
	manifest: Manifest;
	images: Map<Sha256, Img>;
	unresolvedFitting: UnresolvedBodyFitting[];
	bodyFitting: BodyFitting;
}

function changed(key: CellKey, cause?: unknown) {
	return new Error(`Body edit dependencies changed at ${key}.`, { cause });
}

function fittingMatches(
	reviewed: FittingImpact,
	current: FittingImpact | undefined,
	reviewedBase: Sha256,
	currentBase: Sha256
) {
	if (!current) return false;
	const { baseHash: reviewedHash, impact: _reviewedFit, ...reviewedCell } = reviewed;
	const { baseHash: currentHash, impact: _currentFit, ...currentCell } = current;
	// A separate body edit can change global identity without changing these cells. Compare the
	// actual gear binding, allowing a current binding to follow the body's identity.
	return (
		(reviewedHash === currentHash ||
			(reviewedHash === reviewedBase && currentHash === currentBase)) &&
		stableStringify(reviewedCell) === stableStringify(currentCell)
	);
}

/** Stage one reviewed raster edit over a fresh project. The caller owns transaction-time
 * validation, revision storage, fitting suppression, and invalidation of effective guides.
 */
export async function applyBodyEdit(
	project: Project,
	plan: BodyEditPlan,
	revisionId: string,
	previousFitting?: BodyFitting
): Promise<BodyRevision> {
	const [source] = plan.impact;
	if (!source || source.mirrorOf || !source.before) throw new Error('Expected a body source edit.');
	const [clip, direction, index] = source.key.split('/') as [string, DirectionName, string];
	const cell = Number(index);
	const before = project.images.get(source.before);
	const after = plan.images.get(source.after);
	if (plan.emptyBody) throw new Error('A body cell cannot be empty.');
	if (!before || !after || project.manifest.rig.baseItem !== plan.itemId) throw changed(source.key);

	let fresh;
	try {
		fresh = await planBodyEdit(project, { clip, direction, cell }, before, after);
	} catch (cause) {
		throw changed(source.key, cause);
	}
	if (fresh?.emptyBody) throw new Error('A body cell cannot be empty.');
	if (
		!fresh ||
		stableStringify(fresh.rigGeometry) !== stableStringify(plan.rigGeometry) ||
		stableStringify(fresh.frame) !== stableStringify(plan.frame) ||
		fresh.impact.length !== plan.impact.length
	)
		throw changed(source.key);

	const currentFrames = new Map(fresh.impact.map((impact) => [impact.key, impact]));
	for (const { fitting, ...reviewedFrame } of plan.impact) {
		const frame = currentFrames.get(reviewedFrame.key);
		if (!frame) throw changed(reviewedFrame.key);
		const { fitting: current, ...currentFrame } = frame;
		const byItem = new Map(current.map((fit) => [fit.itemId, fit]));
		if (
			stableStringify(currentFrame) !== stableStringify(reviewedFrame) ||
			fitting.length !== current.length ||
			!fitting.every((fit) =>
				fittingMatches(fit, byItem.get(fit.itemId), plan.baseHash, fresh.baseHash)
			)
		)
			throw changed(reviewedFrame.key);
	}

	// The planner hashes the source and newly drawn pixels. A stored mirror's reference also
	// needs to name the retained bytes, including when its raster already matches the edit.
	await Promise.all(
		fresh.impact.map(async ({ key, mirrorOf, storedBefore }) => {
			if (!mirrorOf || !storedBefore) return;
			const previous = project.images.get(storedBefore);
			if (!previous || (await cellHash(previous)) !== storedBefore) throw changed(key);
		})
	);

	const { manifest } = project;
	const body = structuredClone(manifest.items.find(({ id }) => id === plan.itemId)!);
	const layer = body.layers.find(({ id }) => id === 'main')!;
	const history: ItemFrameEdit = { version: 'frames-v1', id: revisionId, anim: clip, frames: [] };
	for (const write of fresh.writes) {
		const [, dir] = write.key.split('/') as [string, DirectionName, string];
		layer.cells![clip][dir]![cell] = write.after;
		const cut = body.baseCut?.[clip]?.[dir]?.[cell] ?? null;
		history.frames.push({
			dir,
			cell,
			layers: [{ id: write.layerId, before: write.before, after: write.after }],
			cut: { before: cut, after: cut }
		});
	}
	(body.frameEdits ??= []).push(history);
	const rig = {
		...manifest.rig,
		baseHash: await baseHashOf(manifest.rig, storedCellHashes(manifest.rig, layer.cells))
	};
	body.baseHash = rig.baseHash;
	const afterManifest = {
		...manifest,
		rig,
		items: manifest.items.map((item) => (item.id === body.id ? body : item))
	};
	return {
		manifest: afterManifest,
		bodyFitting: carryBodyFitting(
			manifest,
			afterManifest,
			fresh.impact,
			revisionId,
			previousFitting
		),
		images: fresh.images,
		unresolvedFitting: fresh.impact.flatMap(({ before, after, fitting }) =>
			fitting.map(({ itemId, key, impact }) => ({
				itemId,
				key,
				beforeBody: before,
				afterBody: after,
				priorFit: impact
			}))
		)
	};
}
