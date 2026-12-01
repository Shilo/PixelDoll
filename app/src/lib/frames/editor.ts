import { layerFrame, rigFrame, unionFrame } from '../compose/compose.ts';
import { makeImg, type Img } from '../image/png.ts';
import { cellHash } from '../rig/rig.ts';
import { flipH } from '../rig/mirror.ts';
import { LocalizedError } from '../message.ts';
import type { DirectionName } from '../rig/rig.ts';
import type { Project } from '../store/manifest.ts';
import type { FramesPlan } from './fix.ts';
import { boundCarriedFit, type BodyFitting } from './body-fit-record.ts';

export interface FrameEditorTarget {
	itemId: string;
	clip: string;
	facing: DirectionName;
}

export interface FrameEditorIntent extends FrameEditorTarget {
	cell: number;
}

/** A materialized linked view may contain pixels of its own. Preserve those during source edits. */
export function isBakedMirror(image: Img | null, saved: Img | null | undefined): boolean {
	if (!image || !saved) return image === saved;
	if (image.w !== saved.w || image.h !== saved.h || image.data.length !== saved.data.length)
		return false;
	const reflected = flipH(image);
	return reflected.data.every((value, index) => value === saved.data[index]);
}

const unavailable = () =>
	new LocalizedError('This equipment frame is unavailable for editing.', 'frameEditor.unavailable');

/** Editing needs the source gear even when the Studio preview is waiting for fitting review. */
export function withCarriedEditorArtwork(project: Project, fitting?: BodyFitting): Project {
	if (!fitting?.carried.length) return project;
	const { manifest } = project;
	const items = manifest.items.map((item) =>
		item.baseHash !== manifest.rig.baseHash && boundCarriedFit(manifest, fitting, item)
			? { ...item, baseHash: manifest.rig.baseHash }
			: item
	);
	return { ...project, manifest: { ...manifest, items } };
}

function equipmentTarget({ manifest }: Project, intent: FrameEditorTarget) {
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
		!item.layers.length
	)
		return;
	return { item, clip, facing, source };
}

function equipmentParts(
	{ manifest: { rig }, images }: Project,
	{ item, clip, source }: NonNullable<ReturnType<typeof equipmentTarget>>,
	cell: number
) {
	if (
		!Number.isInteger(cell) ||
		cell < 0 ||
		cell >= clip.cells ||
		rig.directions.some(
			({ id, mirrorOf }) =>
				(id === source.id || mirrorOf === source.id) &&
				item.baseCut?.[clip.id]?.[id]?.[cell]?.length
		) ||
		(item.coverage && !item.coverage.includes(`${clip.id}/${source.id}/${cell}`))
	)
		return;
	const parts = [];
	for (const part of item.layers) {
		const geo = layerFrame(rig, part);
		const hash = part.cells?.[clip.id]?.[source.id]?.[cell];
		if (hash === undefined) return;
		const image = hash ? images.get(hash) : null;
		if (image === undefined || (image && (image.w !== geo.w || image.h !== geo.h))) return;
		parts.push({ id: part.id, geo, image });
	}
	return parts;
}

export function canEditEquipmentFrame(project: Project, intent: FrameEditorIntent): boolean {
	const target = equipmentTarget(project, intent);
	return !!target && !!equipmentParts(project, target, intent.cell);
}

function equipmentFrameAt(
	project: Project,
	target: NonNullable<ReturnType<typeof equipmentTarget>>,
	cell: number
) {
	const sourceParts = equipmentParts(project, target, cell);
	if (!sourceParts) throw unavailable();
	const bounds = unionFrame([rigFrame(project.manifest.rig), ...sourceParts.map(({ geo }) => geo)]);
	const parts = sourceParts.map(({ id, geo, image }) => ({
		id,
		x: bounds.x - geo.x,
		y: bounds.y - geo.y,
		image: image ?? makeImg(geo.w, geo.h)
	}));
	return { ...target, bounds, cell, parts };
}

export function equipmentFrame(project: Project, intent: FrameEditorIntent) {
	const target = equipmentTarget(project, intent);
	if (!target) throw unavailable();
	return equipmentFrameAt(project, target, intent.cell);
}

export type EquipmentFrame = ReturnType<typeof equipmentFrame>;

/** Reuse Fix frames publication and originals, with native RGBA and no sheet normalization. */
export async function planEquipmentFrame(
	project: Project,
	frame: EquipmentFrame,
	pixels: ReadonlyMap<string, Img>,
	sessionArtwork = project
): Promise<FramesPlan> {
	const plan = equipmentPlan(frame.item.id, frame.clip.id);
	await appendEquipmentFrame(project, plan, frame, pixels, sessionArtwork);
	return plan;
}

function equipmentPlan(itemId: string, anim: string): FramesPlan {
	return { itemId, anim, images: new Map(), changed: [], softAlpha: 0, newColors: 0, notes: [] };
}

async function appendEquipmentFrame(
	project: Project,
	plan: FramesPlan,
	frame: EquipmentFrame,
	pixels: ReadonlyMap<string, Img>,
	sessionArtwork: Project
) {
	const { item, clip, source, cell, parts } = frame;
	const originalItem = sessionArtwork.manifest.items.find(({ id }) => id === item.id);
	const writes = new Map<DirectionName, FramesPlan['changed'][number]['layers']>();
	if (!originalItem || pixels.size !== parts.length) throw unavailable();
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
			if (after) plan.images.set(after, image);
			const changes = writes.get(direction) ?? [];
			changes.push({ id: part.id, before, after });
			writes.set(direction, changes);
		};
		await add(source.id, next);
		// Match the projection's ownership from when the editor opened. A source edit can
		// happen to match a separate mirror without making that mirror editable in this session.
		const originalRows = originalItem.layers.find(({ id }) => id === part.id)?.cells?.[clip.id];
		const sourceHash = originalRows?.[source.id]?.[cell];
		const original = sourceHash ? sessionArtwork.images.get(sourceHash) : sourceHash;
		for (const direction of project.manifest.rig.directions) {
			if (direction.mirrorOf !== source.id || !rows?.[direction.id]) continue;
			const hash = originalRows?.[direction.id]?.[cell];
			const reflected = hash ? sessionArtwork.images.get(hash) : hash;
			if (original !== undefined && isBakedMirror(original, reflected))
				await add(direction.id, flipH(next));
		}
	}
	for (const [dir, layers] of writes) plan.changed.push({ dir, cell, layers });
}
