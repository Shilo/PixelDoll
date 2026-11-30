import { stableStringify } from '../lib/image/hash.ts';
import { hasAll } from '../lib/rig/poses.ts';
import { DEFAULT_MOVE, type DirectionName, type RestView, type Sha256 } from '../lib/rig/rig.ts';
import { readStandingInput, type StandingInputStamp } from '../lib/rig/standing-input.ts';
import type { StoredProject } from '../lib/store/project.ts';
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

type MoveStandingRecord = Pick<StoredProject, 'id' | 'manifest' | 'standingRevisions'>;
export type MoveStandingInputs = Partial<Record<DirectionName, StandingInputStamp | null>>;
type MoveStartApproval = {
	startFrom?: MoveSource;
	approvedStartImages?: Partial<Record<DirectionName, Sha256>>;
	approvedStandingInputs?: MoveStandingInputs;
};

export function moveStandingInputs(
	record: MoveStandingRecord,
	spec: Pick<MoveStartApproval, 'startFrom'>,
	directions: readonly DirectionName[]
): MoveStandingInputs | undefined {
	if (spec.startFrom) return;
	return Object.fromEntries(
		directions.map((direction) => {
			const input = readStandingInput(record, direction);
			return [direction, input.status === 'ready' ? input.stamp : null];
		})
	);
}

export function moveStandingInputsMatch(
	record: MoveStandingRecord,
	spec: MoveStartApproval,
	directions: readonly DirectionName[]
): boolean {
	if (spec.startFrom) return true;
	return directions.every((direction) => {
		const approved = spec.approvedStandingInputs?.[direction];
		if (spec.approvedStandingInputs && approved === undefined) return false;
		const input = readStandingInput(record, direction);
		if (input.status === 'stale') return false;
		if (approved)
			return input.status === 'ready' && stableStringify(input.stamp) === stableStringify(approved);
		// An incomplete Standing can be fitted on its approved artwork as part of the move itself.
		return input.status !== 'ready' || input.stamp.revisionId === null;
	});
}

export function moveStartMatches(
	record: MoveStandingRecord,
	spec: MoveStartApproval,
	directions: readonly DirectionName[]
): boolean {
	return (
		moveStandingInputsMatch(record, spec, directions) &&
		directions.every(
			(direction) =>
				!spec.approvedStartImages ||
				moveReferenceView(record.manifest, spec, direction)?.image ===
					spec.approvedStartImages[direction]
		)
	);
}

/** Resolve the reference for a validated request. Unstamped historical requests use their original inputs. */
export function moveRequestReference(
	record: MoveStandingRecord,
	spec: MoveStartApproval,
	direction: DirectionName
): RestView | undefined {
	if (!spec.startFrom && spec.approvedStandingInputs?.[direction]) {
		const input = readStandingInput(record, direction);
		if (
			input.status !== 'ready' ||
			stableStringify(input.stamp) !== stableStringify(spec.approvedStandingInputs[direction])
		)
			return undefined;
		return { image: input.stamp.image, keypoints: input.points };
	}
	return moveReferenceView(record.manifest, spec, direction);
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
