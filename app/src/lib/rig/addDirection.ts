import { layerFrame } from '../compose/compose.ts';
import { regionMarker } from '../dress/regions.ts';
import type { Img } from '../image/png.ts';
import { LocalizedError } from '../message.ts';
import type { Project } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { rehash } from './directions.ts';
import { opaqueBox } from './normalize.ts';
import { fromApi, hasAll } from './poses.ts';
import {
	ANCHORS,
	DEFAULT_MOVE,
	DIRECTIONS,
	cellHash,
	cellKey,
	validateRig,
	type DirectionName,
	type Sha256
} from './rig.ts';
import { importedClipSource } from './setup.ts';
import { anchorsOf } from './skeleton.ts';

/** Add an independent body view to Default. Other clips and equipment keep their authored coverage. */
export async function addStandingDirection(
	record: StoredProject,
	dir: DirectionName,
	images: Project['images'],
	imported?: Img
): Promise<{ record: StoredProject; newImages: Map<Sha256, Img> }> {
	const { rig } = record.manifest;
	const unavailable = () =>
		new LocalizedError(
			'That direction is not available for this character.',
			'directionProblem.unavailable'
		);
	if (!DIRECTIONS.includes(dir)) throw unavailable();
	const standingIndex = rig.animations.findIndex(({ id }) => id === DEFAULT_MOVE);
	const baseIndex = record.manifest.items.findIndex(({ id }) => id === rig.baseItem);
	const base = record.manifest.items[baseIndex];
	const layer = base?.layers[0];
	if (
		rig.directions.some(({ id }) => id === dir) ||
		layer?.cells?.[DEFAULT_MOVE]?.[dir]?.some(Boolean)
	)
		throw new LocalizedError('A direction can only be used once.', 'directionProblem.duplicate');

	const { w, h } = rig.cell;
	const frame = layer && layerFrame(rig, layer);
	if (
		rig.animations[standingIndex]?.cells !== 1 ||
		base?.slot !== 'body' ||
		base.layers.length !== 1 ||
		frame?.w !== w ||
		frame.h !== h ||
		frame.x !== rig.pivot.x ||
		frame.y !== rig.pivot.y
	)
		throw new LocalizedError(
			'The new view needs a one-frame Default with a single body layer in the shared character frame.',
			'directionsSheet.incompatibleStanding'
		);

	const saved = rig.rest?.[dir];
	const image = saved ? images.get(saved.image) : imported;
	if (!saved && !imported) throw unavailable();
	const invalidArt = () =>
		new LocalizedError(
			`Use a ${w} × ${h} PNG with visible art and a transparent background.`,
			'moveSheet.referenceInvalid',
			{ width: w, height: h }
		);
	if (
		!image ||
		image.w !== w ||
		image.h !== h ||
		image.data.length !== w * h * 4 ||
		!opaqueBox(image) ||
		(!saved &&
			(!image.data.some((value, i) => i % 4 === 3 && value === 0) ||
				!image.data.some((value, i) => i % 4 === 3 && value >= 128)))
	)
		throw invalidArt();
	const hash = await cellHash(image);
	if (saved && hash !== saved.image) throw invalidArt();

	const next = structuredClone(record);
	const nextRig = next.manifest.rig;
	const standing = nextRig.animations[standingIndex];
	const nextLayer = next.manifest.items[baseIndex].layers[0];
	nextRig.directions.push({ id: dir });
	if (standing.directions && !standing.directions.includes(dir)) standing.directions.push(dir);

	// Registration-only references can supply pixels, but their joints were excluded from rig recovery.
	const points =
		saved && !saved.registrationOnly && hasAll(saved.keypoints)
			? structuredClone(saved.keypoints)
			: [];
	(nextRig.rest ??= {})[dir] = { image: hash, keypoints: points };
	(standing.sources ??= {})[dir] = importedClipSource(
		hash,
		points.length ? [points] : [],
		[],
		true
	);
	if (points.length) {
		const skeleton = fromApi(points, nextRig.cell);
		(next.skeletons ??= {})[cellKey(DEFAULT_MOVE, dir, 0)] = skeleton;
		const anchors = anchorsOf(skeleton);
		for (const id of ANCHORS) {
			const point = anchors[id];
			if (point) (((nextRig.anchors ??= {})[id] ??= {})[DEFAULT_MOVE] ??= {})[dir] = [point];
		}
	}
	// A locally imported rotation was not part of the managed registration.
	if (!saved && next.character?.id) next.character.id = '';
	const marked =
		regionMarker({ manifest: next.manifest, images }, DEFAULT_MOVE)?.(dir, 0, image) ?? image;
	const cell = marked === image ? hash : await cellHash(marked);
	((nextLayer.cells ??= {})[DEFAULT_MOVE] ??= {})[dir] = [cell];

	const errors = validateRig(nextRig);
	if (errors.length) {
		const errs = errors.join('\n');
		throw new LocalizedError(`Invalid character rig: ${errs}`, 'create.errors.rigValid', { errs });
	}
	await rehash(next.manifest);
	const newImages = new Map<Sha256, Img>();
	if (!images.has(hash)) newImages.set(hash, image);
	if (!images.has(cell)) newImages.set(cell, marked);
	return { record: next, newImages };
}
