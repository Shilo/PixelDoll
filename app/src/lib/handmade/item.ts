// An item drawn by hand (Pixiful's drawing surface, studio/drawing.svelte.ts): the same shape as a freshly made Standing item,
// free and without paid history, so every other Studio feature treats it like any other item.
import { stableStringify } from '../image/hash.ts';
import { binaryAlpha, makeImg, type Img } from '../image/png.ts';
import {
	cellImg,
	drawList,
	layerFrame,
	over,
	rigFrame,
	unionFrame,
	type Frame
} from '../compose/compose.ts';
import { requireSlot, slotLadder } from '../items/slots.ts';
import { effectiveLookSlotVersion } from '../items/look-version.ts';
import { cellHash, DEFAULT_MOVE } from '../rig/rig.ts';
import { LocalizedError } from '../message.ts';
import { hasPixels } from '../rig/normalize.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	Layer,
	Manifest,
	Project,
	Sha256
} from '../store/manifest.ts';

type FacingArt = ReadonlyMap<DirectionName, Img>;
export interface HandItemInput {
	id: string;
	name: string;
	slot: string;
	/** Front Standing art per drawn facing. A facing left out stays empty. */
	art: FacingArt;
	/** A saved look can supply its native front and back frames. */
	frame?: Frame;
	back?: { frame: Frame; art: FacingArt };
	referenceFrame?: Frame;
	referenceSlotVersion?: string;
}

export const drawSomething = () =>
	new LocalizedError('Draw something first.', 'drawing.error.empty');

/** Preview and save the same item pixels, with the standard authored-item alpha. */
export function extractItemPixels(source: Img | undefined, mask: Img): Img {
	const result = makeImg(mask.w, mask.h);
	if (!source) return result;
	for (let i = 0; i < result.data.length; i += 4)
		if (mask.data[i + 3]) result.data.set(source.data.subarray(i, i + 4), i);
	return binaryAlpha(result);
}

type LookPart = { frame: Frame; image: Img | null };
export interface SavedLookArtwork {
	facing: DirectionName;
	frame: Frame;
	referenceFrame: Frame;
	referenceSlotVersion: string;
	guide: Img;
	front: LookPart;
	back?: LookPart;
}

/** All saved item pixels remain visible in the mask guide, including art normally hidden behind the body. */
export function savedLookArtwork(
	project: Project,
	item: Item,
	facing: DirectionName
): SavedLookArtwork | undefined {
	const { manifest } = project;
	const referenceSlotVersion = handItemSlotVersion(manifest, item.slot);
	if (!referenceSlotVersion) return;
	const parts = drawList(manifest, { [item.slot]: item.id }, DEFAULT_MOVE, facing, 0)
		.filter((draw) => draw.item === item)
		.map(({ layer }) => {
			const frame = layerFrame(manifest.rig, layer);
			const image = cellImg(project, layer, DEFAULT_MOVE, facing, 0);
			const hash = layer.cells?.[DEFAULT_MOVE]?.[facing]?.[0];
			return { role: layer.role, frame, image, hash };
		});
	const front = parts.find(({ role }) => role === 'fg');
	const back = parts.find(({ role }) => role === 'bg');
	if (
		!front ||
		parts.length !== 1 + Number(!!back) ||
		!parts.some(({ image }) => image && hasPixels(image))
	)
		return;
	if (
		parts.some(
			({ frame, image, hash }) =>
				(!image && !!hash) ||
				(image &&
					(image.w !== frame.w ||
						image.h !== frame.h ||
						image.data.length !== frame.w * frame.h * 4))
		)
	)
		return;
	const referenceFrame = rigFrame(manifest.rig);
	const frame = unionFrame([referenceFrame, ...parts.map((part) => part.frame)]);
	const guide = makeImg(frame.w, frame.h);
	for (const part of parts)
		if (part.image) {
			part.image = binaryAlpha(part.image);
			over(guide, part.image, frame.x - part.frame.x, frame.y - part.frame.y);
		}
	return {
		facing,
		frame,
		referenceFrame,
		referenceSlotVersion,
		guide,
		front,
		back
	};
}

/** The visible selection is on the union canvas. A selected point keeps each source role at that point. */
export function savedLookSelection(
	source: SavedLookArtwork,
	selection: Img
): Pick<HandItemInput, 'art' | 'frame' | 'back' | 'referenceFrame' | 'referenceSlotVersion'> {
	if (selection.w !== source.frame.w || selection.h !== source.frame.h) throw noLongerFits();
	const artFor = (part: LookPart): FacingArt => {
		const mask = makeImg(part.frame.w, part.frame.h);
		over(mask, selection, part.frame.x - source.frame.x, part.frame.y - source.frame.y);
		return new Map([[source.facing, extractItemPixels(part.image ?? undefined, mask)]]);
	};
	return {
		art: artFor(source.front),
		frame: source.front.frame,
		referenceFrame: source.referenceFrame,
		referenceSlotVersion: source.referenceSlotVersion,
		...(source.back && { back: { frame: source.back.frame, art: artFor(source.back) } })
	};
}

/** A drawn facing or the frame it was drawn in is gone: adding the drawing would drop part of it. */
export const noLongerFits = () =>
	new LocalizedError(
		'This drawing no longer fits the character’s frame or facings. Nothing was added.',
		'drawing.error.noLongerFits'
	);

/** The facings a character draws itself: mirrored ones follow their source. */
export const drawnFacings = (m: Pick<Manifest, 'rig'>): DirectionName[] =>
	m.rig.directions.filter(({ mirrorOf }) => !mirrorOf).map(({ id }) => id);

/** Whether the character has the one-frame Standing pose everything drawn is lined up on. */
export const hasStanding = (m: Pick<Manifest, 'rig'>) =>
	m.rig.animations.some(({ id, cells }) => id === DEFAULT_MOVE && cells === 1);

/** The Standing body art a drawing is lined up on. Another tab can change it. */
export const standingArt = (m: Pick<Manifest, 'rig' | 'items'>) =>
	stableStringify(
		m.items.find(({ id }) => id === m.rig.baseItem)?.layers[0]?.cells?.[DEFAULT_MOVE] ?? null
	);
/** Whether everything drawn on `from` still has its place on `to`: the same frame, every facing still drawn. */
export const drawingFits = (from: Pick<Manifest, 'rig'>, to: Pick<Manifest, 'rig'>) =>
	from.rig.cell.w === to.rig.cell.w &&
	from.rig.cell.h === to.rig.cell.h &&
	drawnFacings(from).every((facing) => drawnFacings(to).includes(facing));

const handItemSlot = ({ slots, rig }: Pick<Manifest, 'rig' | 'slots'>, id: string) =>
	slots.find((slot) => slot.id === id) ?? slotLadder(rig).find((slot) => slot.id === id);
export function handItemSlotVersion(m: Pick<Manifest, 'rig' | 'slots'>, id: string) {
	const slot = handItemSlot(m, id);
	return slot && effectiveLookSlotVersion(slot, m.rig.directions);
}
export const lookSlotChanged = () =>
	new LocalizedError(
		'The item’s slot changed. Close this editor and reopen the look.',
		'drawing.error.lookSlotChanged'
	);

/** A new accepted item with its Standing view in every facing the character draws. Blank facings stay editable.
 *  Ordinary drawing puts everything in front. An extracted look can retain both native layer frames. */
export async function handItem(
	m: Pick<Manifest, 'rig' | 'slots'>,
	{ id, name, slot: slotId, art, frame, back, referenceFrame, referenceSlotVersion }: HandItemInput
): Promise<{ item: Item; images: Map<Sha256, Img> }> {
	const { rig } = m;
	if (referenceFrame && stableStringify(referenceFrame) !== stableStringify(rigFrame(rig)))
		throw noLongerFits();
	if (!hasStanding(m))
		throw new LocalizedError(
			'This character has no Standing view to draw on.',
			'drawing.error.noStanding'
		);
	const category = handItemSlot(m, slotId);
	if (
		referenceSlotVersion &&
		(!category || effectiveLookSlotVersion(category, rig.directions) !== referenceSlotVersion)
	)
		throw lookSlotChanged();
	const slot = category ?? requireSlot(m, slotId);
	if (back && slot.bgZ == null) throw noLongerFits();
	const facings = drawnFacings(m);
	const images = new Map<Sha256, Img>();
	const front: Layer = { id: slot.bgZ != null ? 'fg' : 'main', role: 'fg', z: slot.z, cells: {} };
	const layers: Layer[] =
		slot.bgZ != null ? [front, { id: 'bg', role: 'bg', z: slot.bgZ, cells: {} }] : [front];
	for (const layer of layers) {
		const input = layer === front ? { art, frame } : back;
		if (input?.frame) {
			const { w, h, x, y } = input.frame;
			if (![w, h, x, y].every(Number.isSafeInteger) || w < 1 || h < 1) throw noLongerFits();
			if (w !== rig.cell.w || h !== rig.cell.h || x !== rig.pivot.x || y !== rig.pivot.y) {
				layer.cell = { w, h };
				layer.pivot = { x, y };
			}
		}
		const size = layer.cell ?? rig.cell;
		for (const [facing, image] of input?.art ?? []) {
			if (!facings.includes(facing)) {
				if (hasPixels(image)) throw noLongerFits();
				continue;
			}
			if (image.w !== size.w || image.h !== size.h || image.data.length !== size.w * size.h * 4)
				throw noLongerFits();
		}
		const standing: NonNullable<Layer['cells']>[string] = {};
		layer.cells![DEFAULT_MOVE] = standing;
		for (const facing of facings) {
			const drawn = input?.art.get(facing);
			const image = drawn && binaryAlpha(drawn);
			let hash: Sha256 | null = null;
			if (image && hasPixels(image)) {
				hash = await cellHash(image);
				images.set(hash, image);
			}
			standing[facing] = [hash];
		}
	}
	if (!images.size) throw drawSomething();
	const item: Item = {
		id,
		name,
		slot: slot.id,
		status: 'accepted',
		mirror: rig.directions.some(({ mirrorOf }) => mirrorOf) ? 'flip' : 'generate',
		materials: [],
		prompt: name,
		layers,
		baseHash: rig.baseHash,
		coverage: facings.map((facing) => `${DEFAULT_MOVE}/${facing}/0` as CellKey),
		provenance: []
	};
	return { item, images };
}
