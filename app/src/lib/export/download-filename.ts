import type { Engine } from '../store/manifest.ts';
import { reservedPathSegment } from './paths.ts';

export function exportZipFilename(labels: readonly string[], recovery: boolean, engine?: Engine) {
	const suffix = recovery
		? '-recovered-artwork.zip'
		: engine
			? `-${engine}.pixeldoll.zip`
			: '.pixeldoll.zip';
	return downloadFilename(labels, suffix);
}

const separator = ' - ';
const encoder = new TextEncoder();
const trimEnd = (name: string) => name.replace(/[. ]+$/, '');

/** A basename for a local download. The suffix is supplied by the app and includes the extension. */
export function downloadFilename(labels: readonly string[], suffix: string): string {
	let parts = labels.map(
		(label) =>
			trimEnd(label.normalize('NFC').replace(/[\p{Cc}\uD800-\uDFFF<>:"/\\|?*]/gu, '')) || '_'
	);
	let stem = parts.join(separator);
	// Leave one byte for a device-name escape. A byte limit also fits Windows' UTF-16 component limit.
	const limit = 255 - encoder.encode(suffix).length - 1;
	if (encoder.encode(stem).length > limit) {
		// Give every label room so a long character name cannot push the item or move out of the filename.
		const bytesPerPart = Math.floor((limit - separator.length * (parts.length - 1)) / parts.length);
		const buffer = new Uint8Array(bytesPerPart);
		parts = parts.map(
			(part) => trimEnd(part.slice(0, encoder.encodeInto(part, buffer).read)) || '_'
		);
		stem = parts.join(separator);
	}
	const filename = stem + suffix;
	return reservedPathSegment(filename.replace(/ +(?=\.)/g, '')) ? '_' + filename : filename;
}
