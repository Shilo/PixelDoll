import { stableStringify } from '../lib/image/hash.ts';
import { hasAll } from '../lib/rig/poses.ts';
import { DEFAULT_MOVE, type DirectionName, type RestView, type Sha256 } from '../lib/rig/rig.ts';
import { lastPlaybackCell } from '../lib/runtime/timeline.js';
import type { Manifest } from '../lib/store/manifest.ts';

export type MoveSourceSelection = { clip: string; cell?: number };
export type MoveSource = MoveSourceSelection & {
	replacement?: true;
	geometry: string;
	views: Partial<Record<DirectionName, RestView>>;
};

/** Imports can have a Standing sprite before they have a saved pose for it. */
export function moveReferenceView(
	manifest: Manifest,
	spec: { startFrom?: MoveSource },
	direction: DirectionName
): RestView | undefined {
	if (spec.startFrom) {
		const source = spec.startFrom;
		const view = source.views[direction];
		if (!view || source.replacement || hasAll(view.keypoints)) return view;
		const current = resolveMoveSource(manifest, source, [direction], false);
		const fitted = current?.views[direction];
		return current?.geometry === source.geometry && fitted?.image === view.image ? fitted : view;
	}
	const { rig, items } = manifest;
	const rest = rig.rest?.[direction];
	if (rest && !rest.registrationOnly) return rest;
	const layers = items.find((item) => item.id === rig.baseItem)?.layers;
	const image =
		layers?.length === 1 ? layers[0].cells?.[DEFAULT_MOVE]?.[direction]?.[0] : undefined;
	const standing = rig.animations.find((clip) => clip.id === DEFAULT_MOVE);
	const source = standing?.sources?.[direction];
	const points = source?.reference === image ? source?.measured?.[0] : undefined;
	return image ? { image, keypoints: hasAll(points) ? points! : [] } : undefined;
}

export function moveStartImages(
	manifest: Manifest,
	spec: { startFrom?: MoveSource },
	directions: readonly DirectionName[]
): Partial<Record<DirectionName, Sha256>> {
	return Object.fromEntries(
		directions.flatMap((direction) => {
			const view = moveReferenceView(manifest, spec, direction);
			return view ? [[direction, view.image]] : [];
		})
	);
}

const sourceGeometry = ({ rig }: Manifest) =>
	stableStringify([rig.cell, rig.pivot, rig.directions, rig.view]);

export const moveSourceFitsGeometry = (manifest: Manifest, source: MoveSource) =>
	source.geometry === sourceGeometry(manifest);

export function savedReplacementSource(
	manifest: Manifest,
	clip: string,
	directions: readonly DirectionName[]
): MoveSource | undefined {
	const previous = manifest.rig.animations.find((entry) => entry.id === clip)?.sources;
	if (!directions.some((direction) => previous?.[direction]?.referenceKeypoints)) return;
	const views: MoveSource['views'] = {};
	for (const direction of directions) {
		const source = previous?.[direction];
		const rest = moveReferenceView(manifest, {}, direction);
		if (source?.referenceKeypoints)
			views[direction] = { image: source.reference, keypoints: source.referenceKeypoints };
		else if (rest) views[direction] = rest;
	}
	return { clip, replacement: true, geometry: sourceGeometry(manifest), views };
}

const selectedFrame = ({ rig }: Manifest, selection: MoveSourceSelection) => {
	const clip = rig.animations.find((entry) => entry.id === selection.clip);
	return { clip, cell: selection.cell ?? (clip && lastPlaybackCell(clip)) };
};

/** Facings the selected frame has no body art for, such as a State saved without a facing that came back blank. A Move
 *  cannot start from it in those facings, so the sheet names them. */
export function moveSourceMissingViews(
	manifest: Manifest,
	selection: MoveSourceSelection,
	directions: readonly DirectionName[]
): DirectionName[] {
	const { clip, cell } = selectedFrame(manifest, selection);
	const cells = manifest.items.find((item) => item.id === manifest.rig.baseItem)?.layers[0]?.cells;
	if (!clip || cell === undefined) return [];
	return directions.filter((direction) => !cells?.[clip.id]?.[direction]?.[cell]);
}

export function resolveMoveSource(
	manifest: Manifest,
	selection: MoveSourceSelection,
	directions: readonly DirectionName[],
	requireJoints = true
): MoveSource | undefined {
	const rig = manifest.rig;
	const { clip, cell } = selectedFrame(manifest, selection);
	if (!clip || cell === undefined || !Number.isInteger(cell) || cell < 0 || cell >= clip.cells)
		return;
	const body = manifest.items.find((item) => item.id === rig.baseItem);
	const layers = body?.layers;
	if (layers?.length !== 1) return;
	const views: MoveSource['views'] = {};
	for (const direction of directions) {
		const image = layers[0].cells?.[clip.id]?.[direction]?.[cell];
		const source = clip.sources?.[direction];
		let keypoints = source?.measured?.[cell];
		if (!image) return;
		// Joints measured before a frame edit do not fit its new art. A State's joints are measured on its one frame, the
		// source's reference, so joints fitted after the edit do.
		const measuredHere = clip.cells === 1 && source?.reference === image;
		if (
			!measuredHere &&
			body?.frameEdits?.some(
				(edit) =>
					edit.anim === clip.id &&
					edit.frames.some(
						(frame) =>
							frame.dir === direction &&
							frame.cell === cell &&
							frame.layers.some(({ before, after }) => before !== after && after === image)
					)
			)
		)
			keypoints = undefined;
		if (!hasAll(keypoints)) {
			if (requireJoints) return;
			keypoints = [];
		}
		views[direction] = { image, keypoints: keypoints! };
	}
	return {
		clip: selection.clip,
		cell: selection.cell,
		geometry: sourceGeometry(manifest),
		views
	};
}

export function moveSourceMatches(
	manifest: Manifest,
	source: MoveSource,
	directions: readonly DirectionName[]
): boolean {
	const current = source.replacement
		? savedReplacementSource(manifest, source.clip, directions)
		: resolveMoveSource(manifest, source, directions, false);
	if (!current) return false;
	if (source.replacement) return stableStringify(current) === stableStringify(source);
	const approved = { ...source, views: { ...source.views } };
	for (const direction of directions) {
		const original = approved.views[direction];
		const fitted = current.views[direction];
		// An approval for a missing fit can use joints now saved against the same artwork.
		if (original && !hasAll(original.keypoints) && fitted?.image === original.image)
			approved.views[direction] = { ...original, keypoints: fitted.keypoints };
	}
	return stableStringify(current) === stableStringify(approved);
}
