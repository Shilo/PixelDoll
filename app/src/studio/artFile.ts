// Pictures the Import pages and Try on read as artwork, to line up and draw on in the drawing surface.
import { decodePng, pngSize, type Img } from '../lib/image/png.ts';
import { LocalizedError } from '../lib/message.ts';

export const ART_TYPES = ['image/png', 'image/gif', 'image/webp', 'image/jpeg'];
export const isArtFile = (file: File) => ART_TYPES.includes(file.type);
const ART_MAX_MB = 8;
/** Far past any character frame; a small file can still unpack to more pixels than a tab has memory for. */
const ART_MAX_SIDE = 1024;

/** A picture's size from an image element, which reads only the header until it is shown. Null when unreadable. */
async function headerSize(file: File) {
	const url = URL.createObjectURL(file);
	const image = new Image();
	try {
		return await new Promise<{ w: number; h: number } | null>((resolve) => {
			image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight });
			image.onerror = () => resolve(null);
			image.src = url;
		});
	} finally {
		URL.revokeObjectURL(url);
	}
}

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
	// Measured before decoding, which could unpack more pixels than a tab has memory for. A file typed PNG can be another
	// format (a JPEG saved as .png), so its header is read as any other picture's when it is not a PNG's.
	const png = file.type === 'image/png';
	const size =
		(png && pngSize(new Uint8Array(await file.slice(0, 24).arrayBuffer()))) ||
		(await headerSize(file));
	if (!size) throw unreadable();
	if (Math.max(size.w, size.h) > ART_MAX_SIDE)
		throw new LocalizedError(
			`Choose an image up to ${ART_MAX_SIDE}×${ART_MAX_SIDE} px.`,
			'drawing.error.tooManyPixels',
			{ max: ART_MAX_SIDE }
		);
	if (png)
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
