// An item drawn by hand (Pixiful's drawing surface, studio/drawing.svelte.ts): the same shape as a freshly made Standing item,
// free and without paid history, so every other Studio feature treats it like any other item.
import { binaryAlpha, type Img } from '../image/png.ts';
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

/** The facings a character draws itself: mirrored ones follow their source. */
export const drawnFacings = (m: Pick<Manifest, 'rig'>): DirectionName[] =>
	m.rig.directions.filter(({ mirrorOf }) => !mirrorOf).map(({ id }) => id);

/** Whether the character has the one-frame Standing pose everything drawn is lined up on. */
export const hasStanding = (m: Pick<Manifest, 'rig'>) =>
	m.rig.animations.some(({ id, cells }) => id === DEFAULT_MOVE && cells === 1);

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
	const images = new Map<Sha256, Img>();
	const front: Layer = { id: slot.bgZ != null ? 'fg' : 'main', role: 'fg', z: slot.z, cells: {} };
	const layers: Layer[] =
		slot.bgZ != null ? [front, { id: 'bg', role: 'bg', z: slot.bgZ, cells: {} }] : [front];
	for (const layer of layers) layer.cells![DEFAULT_MOVE] = {};
	for (const facing of facings) {
		const drawn = art.get(facing),
			image = drawn && binaryAlpha(drawn);
		if (image && (image.w !== rig.cell.w || image.h !== rig.cell.h))
			throw new Error(`Drawn ${facing} art must be ${rig.cell.w}×${rig.cell.h}.`);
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
