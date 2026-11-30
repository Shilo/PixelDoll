import { layerFrame, rigFrame, unionFrame } from '../compose/compose.ts';
import { makeImg, type Img } from '../image/png.ts';
import { cellHash } from '../rig/rig.ts';
import { flipH } from '../rig/mirror.ts';
import { LocalizedError } from '../message.ts';
import type { DirectionName, Sha256 } from '../rig/rig.ts';
import type { Project } from '../store/manifest.ts';
import type { FramesPlan } from './fix.ts';

export interface FrameEditorIntent {
	itemId: string;
	clip: string;
	facing: DirectionName;
	cell: number;
}

const unavailable = () =>
	new LocalizedError('This equipment frame is unavailable for editing.', 'frameEditor.unavailable');

export function equipmentFrame({ manifest, images }: Project, intent: FrameEditorIntent) {
	const { rig } = manifest;
	const item = manifest.items.find((candidate) => candidate.id === intent.itemId);
	const clip = rig.animations.find((candidate) => candidate.id === intent.clip);
	const facing = rig.directions.find((candidate) => candidate.id === intent.facing);
	const source = rig.directions.find(
		(candidate) => candidate.id === (facing?.mirrorOf ?? facing?.id)
	);
	if (
		!item ||
		!clip ||
		!facing ||
		!source ||
		source.mirrorOf ||
		item.id === rig.baseItem ||
		item.variantOf ||
		item.status !== 'accepted' ||
		item.baseHash !== rig.baseHash ||
		!Number.isInteger(intent.cell) ||
		intent.cell < 0 ||
		intent.cell >= clip.cells ||
		!item.layers.length ||
		item.baseCut?.[clip.id]?.[source.id]?.[intent.cell]?.length ||
		(item.coverage && !item.coverage.includes(`${clip.id}/${source.id}/${intent.cell}`))
	)
		throw unavailable();

	const bounds = unionFrame([rigFrame(rig), ...item.layers.map((part) => layerFrame(rig, part))]);
	const parts = item.layers.map((part) => {
		const geo = layerFrame(rig, part);
		const row = part.cells?.[clip.id]?.[source.id];
		const hash = row?.[intent.cell];
		const image = hash ? images.get(hash) : makeImg(geo.w, geo.h);
		if (hash === undefined || !image || image.w !== geo.w || image.h !== geo.h) throw unavailable();
		return { id: part.id, x: bounds.x - geo.x, y: bounds.y - geo.y, image };
	});
	return { item, clip, facing, source, bounds, cell: intent.cell, parts };
}

export type EquipmentFrame = ReturnType<typeof equipmentFrame>;

/** Reuse Fix frames publication and originals, with native RGBA and no sheet normalization. */
export async function planEquipmentFrame(
	project: Project,
	frame: EquipmentFrame,
	pixels: ReadonlyMap<string, Img>
): Promise<FramesPlan> {
	const { item, clip, source, cell, parts } = frame;
	const images = new Map<Sha256, Img>();
	const writes = new Map<DirectionName, FramesPlan['changed'][number]['layers']>();
	if (pixels.size !== parts.length) throw unavailable();
	for (const [index, part] of parts.entries()) {
		const next = pixels.get(part.id);
		const layer = item.layers[index];
		if (
			!next ||
			next.w !== part.image.w ||
			next.h !== part.image.h ||
			next.data.length !== part.image.data.length
		)
			throw unavailable();
		if (next.data.every((value, i) => value === part.image.data[i])) continue;
		const rows = layer.cells?.[clip.id];
		const add = async (direction: DirectionName, image: Img) => {
			const before = rows?.[direction]?.[cell] ?? null;
			const after = image.data.some((value, i) => i % 4 === 3 && value !== 0)
				? await cellHash(image)
				: null;
			if (after === before) return;
			if (after) images.set(after, image);
			const changes = writes.get(direction) ?? [];
			changes.push({ id: part.id, before, after });
			writes.set(direction, changes);
		};
		await add(source.id, next);
		for (const direction of project.manifest.rig.directions) {
			if (direction.mirrorOf === source.id && rows?.[direction.id])
				await add(direction.id, flipH(next));
		}
	}
	return {
		itemId: item.id,
		anim: clip.id,
		images,
		changed: [...writes].map(([dir, layers]) => ({ dir, cell, layers })),
		softAlpha: 0,
		newColors: 0,
		notes: []
	};
}
