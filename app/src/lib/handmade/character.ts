// A character drawn by hand or brought in as plain images. It is written as the smallest PixelLab character ZIP
// (metadata.json and rotations/<facing>.png), so the ordinary character import reads, checks, frames and previews it.
import { encodePngBytes } from '../image/pngraw.ts';
import type { Img } from '../image/png.ts';
import { LocalizedError } from '../message.ts';
import { DIRECTIONS, type DirectionName, type Rig } from '../rig/rig.ts';
import { zip } from '../store/zip.ts';
import { drawSomething } from './item.ts';

/** A ZIP the character import reads as a PixelLab character with these standing views, on PixelLab's body `template`
 *  when it is not the import's default mannequin. */
export async function standingArchive(
	name: string,
	views: ReadonlyMap<DirectionName, Img>,
	view?: Rig['view'],
	template?: string
): Promise<Uint8Array> {
	if (!views.size) throw drawSomething();
	const width = Math.max(...[...views.values()].map((im) => im.w)),
		height = Math.max(...[...views.values()].map((im) => im.h));
	const metadata = {
		character: {
			name,
			size: { width, height },
			...(view ? { view } : {}),
			...(template ? { template_id: template } : {})
		}
	};
	const entries = [
		{ name: 'metadata.json', data: new TextEncoder().encode(JSON.stringify(metadata)) },
		...(await Promise.all(
			[...views].map(async ([facing, image]) => ({
				name: `rotations/${facing}.png`,
				data: await encodePngBytes(image)
			}))
		))
	];
	return zip(entries);
}

// Longest names first, so "south-east" is never read as "south".
const NAMED = [...DIRECTIONS].sort((a, b) => b.length - a.length);

/** The facing a file name names ("hero_south-east.png", "North West.png", "east.png"), if any. */
export function facingFromName(fileName: string): DirectionName | undefined {
	const stem = fileName
		.replace(/\.[^.]*$/, '')
		.toLowerCase()
		.replace(/[\s_]+/g, '-');
	return NAMED.find((facing) =>
		new RegExp(`(^|[^a-z])${facing.replace('-', '-?')}($|[^a-z])`).test(stem)
	);
}

/** Which facing each image is: named in its file name, or `single` for a single unnamed image. */
export function facingsOfFiles(
	names: readonly string[],
	single: DirectionName = 'south'
): DirectionName[] {
	if (names.length === 1) return [facingFromName(names[0]) ?? single];
	const facings = names.map(facingFromName);
	if (facings.some((facing) => !facing))
		throw new LocalizedError(
			'Name each image after the way it faces, like south.png and east.png.',
			'drawing.error.nameFacings'
		);
	if (new Set(facings).size !== facings.length)
		throw new LocalizedError('Choose one image for each facing.', 'drawing.error.duplicateFacings');
	return facings as DirectionName[];
}
