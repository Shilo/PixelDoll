// PixelLab hands out a paper doll's separate items only through its website (Export → Equipment spritesheets (ZIP));
// the API key reaches the body alone. Import from PixelLab therefore takes that ZIP as an optional second step: dropped
// in, or picked up from the Downloads folder on browsers that can watch one.
import { cellImg } from '../lib/compose/compose.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { DEFAULT_MOVE, type DirectionName } from '../lib/rig/rig.ts';
import type { Project } from '../lib/store/manifest.ts';
import { paperDollRoot } from '../lib/store/paperdoll-import.ts';
import { unzip } from '../lib/store/zip.ts';

/** Whether a ZIP is PixelLab's layered equipment download. */
export const isEquipmentZip = async (bytes: Uint8Array) =>
	paperDollRoot(await unzip(bytes)) !== undefined;

/** The base's standing view facing `dir`, cropped to its art, as comparable text; null when it has none. */
function standingArt(p: Project, dir: DirectionName) {
	const m = p.manifest,
		base = m.items.find(({ id }) => id === m.rig.baseItem);
	const im = base && cellImg(p, base.layers[0], DEFAULT_MOVE, dir, 0);
	const box = im && opaqueBox(im);
	if (!im || !box) return null;
	const rows = [String(box.x1 - box.x0 + 1)];
	// Import binarizes alpha and clears the color under clear pixels, so equal art gives equal bytes.
	for (let y = box.y0; y <= box.y1; y++)
		rows.push(im.data.subarray((y * im.w + box.x0) * 4, (y * im.w + box.x1 + 1) * 4).join());
	return rows.join('|');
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
			const art = standingArt(a, id);
			return art !== null && art === standingArt(b, id);
		})
	);
}

/** A folder the browser lets PixelDoll read (File System Access API; Chromium only). */
export interface WatchedFolder {
	values(): AsyncIterable<{ kind: string; name: string; getFile?: () => Promise<File> }>;
}
export const canWatchFolder = () =>
	typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';

/** Polls `folder` until `accept` takes a ZIP saved since `since`, or `signal` aborts. A file is offered once its size
 *  holds between two polls (a download still being written grows), and each saved version only once unless `accept`
 *  answers null (not now: offer it again on the next poll). Browsers do not announce new files, so polling is the only
 *  way to notice one. */
export async function watchFolder(
	folder: WatchedFolder,
	since: number,
	accept: (file: File) => Promise<boolean | null>,
	signal: AbortSignal,
	everyMs = 1500
) {
	const sizes = new Map<string, number>(),
		offered = new Set<string>();
	while (!signal.aborted) {
		for await (const entry of folder.values()) {
			if (signal.aborted) return;
			if (entry.kind !== 'file' || !entry.getFile || !/\.zip$/i.test(entry.name)) continue;
			let file: File;
			try {
				file = await entry.getFile();
			} catch (e) {
				// A download renamed, removed or still locked between listing and reading: look again on the next poll.
				if (
					e instanceof DOMException &&
					(e.name === 'NotFoundError' || e.name === 'NotReadableError')
				)
					continue;
				throw e;
			}
			const key = `${entry.name}:${file.lastModified}`;
			if (file.lastModified < since || offered.has(key)) continue;
			const before = sizes.get(key);
			sizes.set(key, file.size);
			if (before !== file.size) continue;
			offered.add(key);
			const taken = await accept(file);
			if (taken) return;
			if (taken === null) offered.delete(key);
		}
		await new Promise<void>((done) => {
			const timer = setTimeout(done, everyMs);
			signal.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true });
		});
	}
}
