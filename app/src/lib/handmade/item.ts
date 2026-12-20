// An item drawn by hand (Pixiful's drawing surface, studio/drawing.svelte.ts): the same shape as a freshly made Standing item,
// free and without paid history, so every other Studio feature treats it like any other item.
import { stableStringify } from '../image/hash.ts';
import { binaryAlpha, makeImg, type Img } from '../image/png.ts';
import { requireSlot, slotLadder } from '../items/slots.ts';
import { cellHash, DEFAULT_MOVE } from '../rig/rig.ts';
import { LocalizedError } from '../message.ts';
import { hasPixels } from '../rig/normalize.ts';
import type { CellKey, DirectionName, Item, Layer, Manifest, Sha256 } from '../store/manifest.ts';

export interface HandItemInput {
	id: string;
	name: string;
	slot: string;
	/** Standing art per drawn facing, each the size of the character's cell. A facing left out stays empty. */
	art: ReadonlyMap<DirectionName, Img>;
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

/** A drawn facing or the frame it was drawn in is gone: adding the drawing would drop part of it. */
export const noLongerFits = () =>
	new LocalizedError(
		'The frame size or facings of this character changed, so the drawing no longer fits.',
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

/** A new accepted item with its Standing view in every facing the character draws. A blank facing is stored as
 *  intentionally transparent, so the Image Editor can still open it for painting later. Behind-the-body pieces of held
 *  slots start empty: everything drawn is in front. */
export async function handItem(
	m: Pick<Manifest, 'rig' | 'slots'>,
	{ id, name, slot: slotId, art }: HandItemInput
): Promise<{ item: Item; images: Map<Sha256, Img> }> {
	const { rig } = m;
	if (!hasStanding(m))
		throw new LocalizedError(
			'This character has no Standing view to draw on.',
			'drawing.error.noStanding'
		);
	const slot = requireSlot([...m.slots, ...slotLadder(rig)], slotId);
	const facings = drawnFacings(m);
	for (const [facing, image] of art)
		if (!facings.includes(facing) && hasPixels(image)) throw noLongerFits();
	const images = new Map<Sha256, Img>();
	const front: Layer = { id: slot.bgZ != null ? 'fg' : 'main', role: 'fg', z: slot.z, cells: {} };
	const layers: Layer[] =
		slot.bgZ != null ? [front, { id: 'bg', role: 'bg', z: slot.bgZ, cells: {} }] : [front];
	for (const layer of layers) layer.cells![DEFAULT_MOVE] = {};
	for (const facing of facings) {
		const drawn = art.get(facing),
			image = drawn && binaryAlpha(drawn);
		if (image && (image.w !== rig.cell.w || image.h !== rig.cell.h)) throw noLongerFits();
		let hash: Sha256 | null = null;
		if (image && hasPixels(image)) {
			hash = await cellHash(image);
			images.set(hash, image);
		}
		for (const layer of layers)
			layer.cells![DEFAULT_MOVE]![facing] = [layer === front ? hash : null];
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
