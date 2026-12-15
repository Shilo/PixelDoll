// Pictures the Import pages and Try on read as artwork, to line up and draw on in the drawing surface.
import { decodePng, type Img } from '../lib/image/png.ts';
import { LocalizedError } from '../lib/message.ts';

export const ART_TYPES = ['image/png', 'image/gif', 'image/webp', 'image/jpeg'];
export const isArtFile = (file: File) => ART_TYPES.includes(file.type);
const ART_MAX_MB = 8;

/** A chosen picture's pixels, unscaled. */
export async function readArtFile(file: File): Promise<Img> {
	if (!isArtFile(file))
		throw new LocalizedError('Choose a PNG, JPEG, or WebP image.', 'reference.unsupported');
	if (file.size > ART_MAX_MB * 1024 * 1024)
		throw new LocalizedError(
			`Choose an image no larger than ${ART_MAX_MB} MB.`,
			'reference.tooLarge',
			{ mb: ART_MAX_MB }
		);
	const unreadable = () =>
		new LocalizedError(
			'This image could not be opened. Choose a different file.',
			'reference.unreadable'
		);
	if (file.type === 'image/png')
		return decodePng(file).catch(() => {
			throw unreadable();
		});
	const bitmap = await createImageBitmap(file, {
		premultiplyAlpha: 'none',
		colorSpaceConversion: 'none'
	}).catch(() => {
		throw unreadable();
	});
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d', { willReadFrequently: true })!;
	context.drawImage(bitmap, 0, 0);
	bitmap.close();
	return {
		w: canvas.width,
		h: canvas.height,
		data: context.getImageData(0, 0, canvas.width, canvas.height).data
	};
}
