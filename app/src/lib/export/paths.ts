import { boundedFileStem } from '../runtime/paths.js';

export { boundedFileStem };

export const windowsDeviceName = (name: string) =>
	/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(name);

export const reservedPathSegment = (name: string) =>
	windowsDeviceName(name) || /^(editor|resources|plugins|gizmos|streamingassets|cvs)$/i.test(name);

export const portableAssetName = (name: string) =>
	reservedPathSegment(name) ? name.replace(/^[^.]+/, '$&_') : name;

export const portablePathId = (id: string, limit = 100) =>
	boundedFileStem(reservedPathSegment(id) ? `_${id}` : id, limit);

export const bakedSheetPath = (presetId: string, animationId: string) =>
	`outfits/${portablePathId(presetId)}/${portablePathId(animationId)}.png`;

export const EDITABLE_EXPORT_DIR = '.pixeldoll';
