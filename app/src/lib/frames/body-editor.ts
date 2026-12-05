import { layerFrame } from '../compose/compose.ts';
import type { Img } from '../image/png.ts';
import { LocalizedError } from '../message.ts';
import { DEFAULT_MOVE, matchesStanding } from '../rig/rig.ts';
import type { Project } from '../store/manifest.ts';
import type { ImageEditorFrameIntent } from './editor.ts';

function availableImage(image: Img | undefined, { w, h }: Pick<Img, 'w' | 'h'>): image is Img {
	return !!image && image.w === w && image.h === h && image.data.length === w * h * 4;
}

/** One stored native source cel. Standing aliases and virtual mirror tiles belong to other flows. */
export function bodyEditorFrame({ manifest, images }: Project, intent: ImageEditorFrameIntent) {
	const { rig } = manifest;
	const { itemId, cell } = intent;
	if (
		itemId !== rig.baseItem ||
		intent.clip === DEFAULT_MOVE ||
		!Number.isInteger(cell) ||
		cell < 0
	)
		return;
	const layer = manifest.items
		.find(({ id }) => id === itemId)
		?.layers.find(({ id }) => id === 'main');
	const clip = rig.animations.find(({ id }) => id === intent.clip);
	const source = rig.directions.find(({ id }) => id === intent.facing);
	if (!layer || !clip || cell >= clip.cells || !source || source.mirrorOf) return;
	if (cell === 0 && clip.sources?.[source.id]?.motion === 'imported-rest') return;
	const rows = layer.cells?.[clip.id];
	const hash = rows?.[source.id]?.[cell];
	if (!hash || matchesStanding(rig, clip, source.id, hash)) return;
	const bounds = layerFrame(rig, layer);
	const image = images.get(hash);
	if (
		!availableImage(image, bounds) ||
		!image.data.some((value, index) => index % 4 === 3 && value !== 0)
	)
		return;
	for (const direction of rig.directions) {
		if (direction.mirrorOf !== source.id || !rows?.[direction.id]) continue;
		const mirror = rows[direction.id]?.[cell];
		if (mirror === undefined || (mirror && !availableImage(images.get(mirror), bounds))) return;
	}
	return { clip, source, cell, bounds, parts: [{ id: layer.id, x: 0, y: 0, image }] };
}

export const bodyEditorUnavailable = () =>
	new LocalizedError('This body frame is no longer available.', 'fixFrames.errors.targetGone');
