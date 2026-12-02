// PixelLab hands out a paper doll's separate items only through its website (Export → Equipment spritesheets (ZIP));
// the API key reaches the body alone. Import from PixelLab therefore takes that ZIP as an optional second step.
import { cellImg } from '../lib/compose/compose.ts';
import { withoutRegions } from '../lib/dress/regions.ts';
import type { Img } from '../lib/image/png.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { DEFAULT_MOVE, type DirectionName } from '../lib/rig/rig.ts';
import type { Project } from '../lib/store/manifest.ts';
import { paperDollRoot } from '../lib/store/paperdoll-import.ts';
import { unzip } from '../lib/store/zip.ts';
import { moveReferenceView } from './moveSource.ts';

/** Whether a ZIP is PixelLab's layered equipment download. */
export const isEquipmentZip = async (bytes: Uint8Array) =>
	paperDollRoot(await unzip(bytes)) !== undefined;

function standingArt(im: Img | null | undefined, ignoreRegionMarks = false) {
	const box = im && opaqueBox(im);
	if (!im || !box) return null;
	if (ignoreRegionMarks) im = withoutRegions(im);
	const rows = [String(box.x1 - box.x0 + 1)];
	// Import binarizes alpha and clears the color under clear pixels, so equal art gives equal bytes.
	for (let y = box.y0; y <= box.y1; y++)
		rows.push(im.data.subarray((y * im.w + box.x0) * 4, (y * im.w + box.x1 + 1) * 4).join());
	return { pixels: rows.join('|'), box };
}

function standingCell(p: Project, dir: DirectionName) {
	const m = p.manifest;
	const base = m.items.find(({ id }) => id === m.rig.baseItem);
	return base && cellImg(p, base.layers[0], DEFAULT_MOVE, dir, 0);
}

/** Whether two imports show the same body: every original standing view both have is the same art. They may sit in
 *  different cell sizes (each import sizes its own frame), so the art is compared, not the cells. */
export function sameStandingArt(a: Project, b: Project) {
	const shared = a.manifest.rig.directions.filter(
		(dir) =>
			!dir.mirrorOf &&
			b.manifest.rig.directions.some((other) => other.id === dir.id && !other.mirrorOf)
	);
	return (
		shared.length > 0 &&
		shared.every(({ id }) => {
			const art = standingArt(standingCell(a, id));
			return art !== null && art.pixels === standingArt(standingCell(b, id))?.pixels;
		})
	);
}

/** Managed motion can match vertical padding. Every requested view needs the same centered horizontal placement and art. */
export function registrationOffsets(
	registered: Project,
	target: Project,
	directions = target.manifest.rig.directions
		.filter(({ mirrorOf }) => !mirrorOf)
		.map(({ id }) => id)
) {
	const sourceRig = registered.manifest.rig;
	const rig = target.manifest.rig;
	const dx = (rig.cell.w - sourceRig.cell.w) / 2;
	const dy = (rig.cell.h - sourceRig.cell.h) / 2;
	// With different cell parity the exact centering depends on the provider's original canvas size.
	if (!Number.isInteger(dx) || !Number.isInteger(dy) || rig.sideFacingAngle === 22.5) return;
	// Studio marks garment regions when a character first opens. Those bits carry no standing-art identity.
	const marked = [registered, target].some(({ manifest }) =>
		manifest.items.some(
			(item) => item.id === manifest.rig.baseItem && item.regions === 'shirt-shorts'
		)
	);
	const offsets: NonNullable<typeof rig.artOffset> = {};
	for (const id of directions) {
		const source = standingArt(standingCell(registered, id), marked);
		const view = moveReferenceView(target.manifest, {}, id);
		const saved = standingArt(view && target.images.get(view.image), marked);
		if (!source || !saved || source.pixels !== saved.pixels || saved.box.x0 - source.box.x0 !== dx)
			return;
		const rows = (sourceRig.artOffset?.[id] ?? 0) + saved.box.y0 - source.box.y0 - dy;
		if (rows) offsets[id] = rows;
	}
	return offsets;
}
