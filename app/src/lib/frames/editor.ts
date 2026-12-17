import { layerFrame, rigFrame, unionFrame } from '../compose/compose.ts';
import { makeImg, type Img } from '../image/png.ts';
import { cellHash } from '../rig/rig.ts';
import { flipH } from '../rig/mirror.ts';
import { LocalizedError } from '../message.ts';
import type { DirectionName } from '../rig/rig.ts';
import type { Item, Layer, Project } from '../store/manifest.ts';
import type { FramesPlan } from './fix.ts';
import { boundCarriedFit, type BodyFitting } from './body-fit-record.ts';
import { artLayer } from './history.ts';
import { mirrorFollowsSource } from './mirror-ownership.ts';

export interface ImageEditorFrameTarget {
	itemId: string;
	clip: string;
	facing: DirectionName;
}

export interface ImageEditorFrameIntent extends ImageEditorFrameTarget {
	cell: number;
}

const unavailable = () =>
	new LocalizedError('This equipment frame is unavailable for editing.', 'imageEditor.unavailable');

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

/** The layers an item draws in one stored frame: its hand layers, plus its stowed look (`stow`) in the one Standing frame
 *  per facing that holds the look's own art, which the editor edits like another layer of that frame. */
export function frameLayers(
	item: Item,
	clip: string,
	facing: DirectionName,
	cell: number
): Layer[] {
	const stow = item.stow?.layer;
	return stow?.cells?.[clip]?.[facing]?.[cell] !== undefined ? [...item.layers, stow] : item.layers;
}

function equipmentTarget({ manifest }: Project, intent: ImageEditorFrameTarget) {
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
	for (const part of frameLayers(item, clip.id, source.id, cell)) {
		const geo = layerFrame(rig, part);
		const hash = part.cells?.[clip.id]?.[source.id]?.[cell];
		if (hash === undefined) return;
		const image = hash ? images.get(hash) : null;
		if (image === undefined || (image && (image.w !== geo.w || image.h !== geo.h))) return;
		parts.push({ id: part.id, layer: part, geo, image });
	}
	return parts;
}

export function canEditEquipmentFrame(project: Project, intent: ImageEditorFrameIntent): boolean {
	const target = equipmentTarget(project, intent);
	return !!target && !!equipmentParts(project, target, intent.cell);
}

/** Undefined means that the layer belongs to the linked source, or has no valid separate cel. */
export function independentEquipmentCel(
	project: Project,
	layer: Layer,
	clip: string,
	source: DirectionName,
	facing: DirectionName,
	cell: number
): Img | null | undefined {
	if (facing === source || mirrorFollowsSource(layer, project.images, clip, source, facing, cell))
		return;
	const hash = layer.cells?.[clip]?.[facing]?.[cell];
	if (hash === null) return null;
	const image = hash && project.images.get(hash);
	const size = layerFrame(project.manifest.rig, layer);
	return image &&
		image.w === size.w &&
		image.h === size.h &&
		image.data.length === size.w * size.h * 4
		? image
		: undefined;
}

function equipmentFrameAt(
	project: Project,
	target: NonNullable<ReturnType<typeof equipmentTarget>>,
	cell: number,
	separate = false
) {
	const sourceParts = equipmentParts(project, target, cell);
	if (!sourceParts) throw unavailable();
	const nativeParts = separate
		? sourceParts.flatMap((part) => {
				const image = independentEquipmentCel(
					project,
					part.layer,
					target.clip.id,
					target.source.id,
					target.facing.id,
					cell
				);
				return image === undefined ? [] : [{ ...part, image }];
			})
		: sourceParts;
	if (!nativeParts.length) throw unavailable();
	const bounds = unionFrame([rigFrame(project.manifest.rig), ...nativeParts.map(({ geo }) => geo)]);
	const parts = nativeParts.map(({ id, geo, image }) => ({
		id,
		x: bounds.x - geo.x,
		y: bounds.y - geo.y,
		image: image ?? makeImg(geo.w, geo.h)
	}));
	return { ...target, bounds, cell, parts, separate };
}

export function equipmentFrame(project: Project, intent: ImageEditorFrameIntent, separate = false) {
	const target = equipmentTarget(project, intent);
	if (!target) throw unavailable();
	return equipmentFrameAt(project, target, intent.cell, separate);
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
	const { item, clip, facing, source, cell, parts, separate } = frame;
	const originalItem = sessionArtwork.manifest.items.find(({ id }) => id === item.id);
	const writes = new Map<DirectionName, FramesPlan['changed'][number]['layers']>();
	if (!originalItem || pixels.size !== parts.length) throw unavailable();
	for (const part of parts) {
		const next = pixels.get(part.id);
		const layer = artLayer(item, part.id)!;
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
			if (after === before) return after;
			if (after) plan.images.set(after, image);
			const changes = writes.get(direction) ?? [];
			changes.push({ id: part.id, before, after });
			writes.set(direction, changes);
			return after;
		};
		if (separate) {
			const hash = await add(facing.id, next);
			(plan.independentMirrors ??= []).push({
				id: part.id,
				key: `${clip.id}/${facing.id}/${cell}`,
				hash
			});
			continue;
		}
		await add(source.id, next);
		// Match the projection's ownership from when the editor opened. A source edit can
		// happen to match a separate mirror without making that mirror editable in this session.
		const originalLayer = artLayer(originalItem, part.id);
		if (!originalLayer) throw unavailable();
		for (const direction of project.manifest.rig.directions) {
			const hash = rows?.[direction.id]?.[cell];
			if (direction.mirrorOf !== source.id || hash === undefined) continue;
			if (
				mirrorFollowsSource(
					originalLayer,
					sessionArtwork.images,
					clip.id,
					source.id,
					direction.id,
					cell
				)
			)
				await add(direction.id, flipH(next));
			else
				(plan.independentMirrors ??= []).push({
					id: part.id,
					key: `${clip.id}/${direction.id}/${cell}`,
					hash
				});
		}
	}
	for (const [dir, layers] of writes) plan.changed.push({ dir, cell, layers });
}
