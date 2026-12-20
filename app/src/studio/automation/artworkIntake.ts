import { sha256, stableStringify } from '../../lib/image/hash.ts';
import type { Img } from '../../lib/image/png.ts';
import { changedFacings, DRAWN_MOVE_FRAMES, withDrawnClip } from '../../lib/handmade/clip.ts';
import { drawnFacings, handItem, hasStanding, standingArt } from '../../lib/handmade/item.ts';
import { placeImage } from '../../lib/handmade/place.ts';
import { DEFAULT_MOVE, type DirectionName } from '../../lib/rig/rig.ts';
import type { Manifest } from '../../lib/store/manifest.ts';
import { loadProject } from '../../lib/store/project.ts';
import { unzip } from '../../lib/store/zip.ts';
import { placeArtFacings, readArtFile } from '../artFile.ts';
import { clipNameId } from '../clipName.ts';
import { flushSave, moveImportBlocked, moveImportHeld } from '../state.svelte.ts';
import { categories } from '../slots.ts';
import { AgentError, checkAbort, requireSlotIn } from './contract.ts';

export type AssetArtwork = { name: string; slot?: string; clipKind?: 'move' | 'state' };

/** ZIP entries stay in memory. Only named image entries are converted to Files for Studio's image decoder. */
export async function intakeImages(bytes: Uint8Array, limit: number, signal: AbortSignal) {
	const entries = await unzip(bytes);
	checkAbort(signal);
	if (!entries.size || entries.size > limit)
		throw new AgentError(`The artwork ZIP needs 1 to ${limit} images.`);
	return [...entries].map(([path, image]) => {
		const extension = /\.(png|webp|gif|jpe?g)$/i.exec(path)?.[1].toLowerCase();
		if (!extension) throw new AgentError('Use only PNG, WebP, GIF or JPEG images for artwork.');
		const type = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
		return {
			path,
			file: new File([image as Uint8Array<ArrayBuffer>], path.split('/').at(-1)!, { type })
		};
	});
}

export async function standingIntakeImages(bytes: Uint8Array, signal: AbortSignal) {
	return (await intakeImages(bytes, 8, signal)).map(({ path, file }) => {
		if (path.includes('/'))
			throw new AgentError('Put the facing images at the root of the artwork ZIP.');
		return file;
	});
}

function basis(manifest: Manifest) {
	const { cell, directions } = manifest.rig;
	return { cell, directions, standing: standingArt(manifest) };
}

export function artworkBasisMatches(source: Manifest, current: Manifest) {
	return stableStringify(basis(source)) === stableStringify(basis(current));
}

export async function planArtwork(
	characterId: string,
	kind: unknown,
	spec: AssetArtwork,
	bytes: Uint8Array,
	archiveSha256: string,
	signal: AbortSignal
) {
	const name = spec.name.trim();
	if (!name) throw new AgentError('Give the artwork a name.');
	await flushSave();
	const { rec, project } = await loadProject(characterId);
	checkAbort(signal);
	const { manifest } = rec;
	const { rig } = manifest;
	const facings = drawnFacings(manifest);
	if (!hasStanding(manifest) || !facings.length)
		throw new AgentError('Import the character with a Standing pose first.', 'not_ready');
	const artworkRevision = await sha256(
		stableStringify({ characterId, kind, spec, archiveSha256, ...basis(manifest) })
	);
	if (kind === 'items') {
		if (!spec.slot || spec.clipKind)
			throw new AgentError('Item artwork takes a slot and no clipKind.');
		const slot = spec.slot;
		requireSlotIn(
			slot,
			categories(manifest).map(({ key }) => key)
		);
		const files = await standingIntakeImages(bytes, signal);
		const art = await placeArtFacings(files, facings, facings[0], rig.cell);
		checkAbort(signal);
		const input = { name, slot, art };
		await handItem(manifest, { ...input, id: 'artwork' });
		return { kind: 'items' as const, input, rec, artworkRevision, facings: [...art.keys()] };
	}
	const clipKind = spec.clipKind;
	if (!clipKind || spec.slot)
		throw new AgentError('Move and State artwork takes a clipKind and no slot.');
	const blocked = moveImportBlocked(characterId) || moveImportHeld(rec);
	if (blocked) throw blocked;
	const max = clipKind === 'state' ? 1 : DRAWN_MOVE_FRAMES.max;
	const entries = await intakeImages(bytes, facings.length * max, signal);
	const frames = new Map<DirectionName, Img[]>();
	for (const { path, file } of entries) {
		const [, facing, ordinal] = /^([a-z-]+)\/([1-9][0-9]?)\.[a-z]+$/i.exec(path) ?? [];
		const dir = facings.find((candidate) => candidate === facing?.toLowerCase());
		const index = Number(ordinal) - 1;
		if (!dir || index >= max)
			throw new AgentError(
				`Name artwork <drawn-facing>/<frame>.<format>, with frames 1 to ${max}.`
			);
		const row = frames.get(dir) ?? [];
		if (row[index])
			throw new AgentError(`There is more than one image for ${dir} frame ${ordinal}.`);
		row[index] = placeImage(await readArtFile(file), rig.cell.w, rig.cell.h, 'floor');
		checkAbort(signal);
		frames.set(dir, row);
	}
	const frameCount = frames.values().next().value!.length;
	if (
		[...frames.values()].some(
			(row) => row.length !== frameCount || row.filter(Boolean).length !== frameCount
		)
	)
		throw new AgentError(
			'Supply the same consecutive frames, starting from 1, for every included facing.'
		);
	const body = manifest.items.find(({ id }) => id === rig.baseItem)?.layers[0];
	const kept = changedFacings(frames, (dir) => {
		const hash = body?.cells?.[DEFAULT_MOVE]?.[dir]?.[0];
		return hash ? project.images.get(hash) : undefined;
	});
	if (!kept.size) throw new AgentError('Provide nonempty artwork that differs from Standing.');
	const imported = await withDrawnClip(rec, project.images, {
		id: clipNameId(name) || clipKind,
		name,
		kind: clipKind,
		frames: kept
	});
	checkAbort(signal);
	return {
		kind: 'moves' as const,
		imported,
		rec,
		artworkRevision,
		frameCount,
		facings: [...kept.keys()]
	};
}
