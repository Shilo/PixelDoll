// Fix frames persistence: read the user's files, plan against the stored character, and save or restore one item's
// (or the body's) frames atomically. Item saves go through saveItem with a version check; body saves rebase the items fitted
// to the old body and refuse while generation work could write the character back (saveIdleCharacter).
import { decodePng, pngSize, type Img } from '../image/png.ts';
import { stableStringify } from '../image/hash.ts';
import { LocalizedError } from '../message.ts';
import { marksOf, regionMarker, unmarked } from '../dress/regions.ts';
import { stateColorMatcher } from '../dress/stateColors.ts';
import {
	ANCHORS,
	baseHashOf,
	cellHash,
	cellKey,
	DEFAULT_MOVE,
	rigArtworkVersion,
	storedCellHashes,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import { importedClipSource } from '../rig/setup.ts';
import { itemArtLayers } from '../store/artwork.ts';
import * as db from '../store/db.ts';
import { itemContent } from '../store/identity.ts';
import type { Item, Project } from '../store/manifest.ts';
import { getBlob } from '../store/db.ts';
import { layerFrame } from '../compose/compose.ts';
import {
	loadProject,
	pngBlobs,
	rememberDecoded,
	saveItem,
	withItem,
	type BeforeWrite,
	type StoredProject
} from '../store/project.ts';
import { unzip } from '../store/zip.ts';
import { carryTryOnLooks } from '../items/look-version.ts';
import { extraPartsCell, extraPartsMoves, extraPartsSheets } from '../items/extra-parts.ts';
import { EXTRA_PARTS_EDIT, standingHistory, type FrameHistory } from './history.ts';
import {
	applyPlan,
	frameSheets,
	layerOfFile,
	planFrames,
	restoreOriginals,
	sheetSize,
	standingReference,
	type FramesPlan,
	type LayerId
} from './fix.ts';

export interface FramesFile {
	name: string;
	bytes: Uint8Array;
}

const isZip = (f: FramesFile) =>
	/\.zip$/i.test(f.name) || (f.bytes[0] === 0x50 && f.bytes[1] === 0x4b);

/** The PNGs the user chose (loose or inside ZIPs), matched to the item's layers; size checked before decoding. */
export async function readFrameFiles(p: Project, item: Item, anim: string, files: FramesFile[]) {
	const pngs: FramesFile[] = [];
	for (const f of files)
		if (isZip(f))
			for (const [name, bytes] of await unzip(f.bytes)) {
				if (/\.png$/i.test(name) && !/(^|\/)(__MACOSX|\.)/.test(name)) pngs.push({ name, bytes });
			}
		else pngs.push(f);
	const sheets = new Map<LayerId, Img>();
	let ignored = 0;
	for (const f of pngs) {
		const size = pngSize(f.bytes);
		const layerId = size ? layerOfFile(item, f.name) : undefined;
		const layer = item.layers.find((l) => l.id === layerId);
		if (!size || !layer) {
			ignored++;
			continue;
		}
		if (sheets.has(layer.id))
			throw new LocalizedError(
				`More than one file ends in -${layer.id}.png. Choose one file per layer.`,
				'fixFrames.errors.duplicateLayer',
				{ layer: layer.id }
			);
		const want = sheetSize(p.manifest, layer, anim);
		if (size.w !== want.w || size.h !== want.h)
			throw new LocalizedError(
				`This PNG is ${size.w}×${size.h} px, but these frames need ${want.w}×${want.h} px. Keep the original size and grid.`,
				'fixFrames.errors.size',
				{ got: `${size.w}×${size.h}`, want: `${want.w}×${want.h}` }
			);
		try {
			sheets.set(layer.id, await decodePng(f.bytes));
		} catch (error) {
			console.error('fix frames decode', error);
			throw new LocalizedError(
				'This file could not be read as a PNG. Save it again as PNG and import it.',
				'fixFrames.errors.badPng'
			);
		}
	}
	if (!sheets.size)
		throw new LocalizedError(
			item.layers.length > 1
				? 'No PNG matched these frames. Use the files from Download, keeping names that end in -fg or -bg.'
				: 'No PNG found. Choose the PNG you downloaded and edited.',
			item.layers.length > 1 ? 'fixFrames.errors.noLayerMatch' : 'fixFrames.errors.noPng'
		);
	return { sheets: [...sheets].map(([layerId, image]) => ({ layerId, image })), ignored };
}

const itemVersion = (rec: StoredProject, itemId: string) => {
	const item = rec.manifest.items.find((i) => i.id === itemId);
	return stableStringify({
		rig: rigArtworkVersion(rec.manifest.rig, rec.character),
		item: item && itemContent(item)
	});
};

export interface PreparedFrames {
	projectId: string;
	rec: StoredProject;
	project: Project;
	plan: FramesPlan;
	ignored: number;
	/** Body only: items fitted to the current body, which stay worn on the new frames. */
	fitted: string[];
}

const assertEditable = (projectId: string) => {
	if (!projectId.startsWith('rig-'))
		throw new LocalizedError(
			'Copy this character before fixing its frames.',
			'fixFrames.errors.notEditable'
		);
};

export async function prepareFrames(
	projectId: string,
	itemId: string,
	anim: string,
	files: FramesFile[]
): Promise<PreparedFrames> {
	assertEditable(projectId);
	const { rec, project } = await loadProject(projectId);
	const m = rec.manifest,
		item = m.items.find((i) => i.id === itemId);
	if (!item || !m.rig.animations.some((a) => a.id === anim))
		throw new LocalizedError('This item or move no longer exists.', 'fixFrames.errors.targetGone');
	const isBase = item.id === m.rig.baseItem;
	const { sheets, ignored } = await readFrameFiles(project, item, anim, files);
	const plan = await planFrames(project, itemId, anim, sheets, {
		mark: isBase ? regionMarker(project, anim) : undefined,
		colorKey: isBase && item.regions ? (c) => unmarked(c, marksOf(item)) : undefined
	});
	const fitted = isBase
		? m.items
				.filter((i) => i.id !== item.id && !i.variantOf && i.baseHash === m.rig.baseHash)
				.map((i) => i.name)
		: [];
	return { projectId, rec, project, plan, ignored, fitted };
}

/** A State saved before States were matched to the body's colors, as a Fix frames import of its own frames on those
 *  colors (one undoable step, like any other). Null when nothing would change. */
export async function prepareStateColorMatch(
	projectId: string,
	anim: string
): Promise<PreparedFrames | null> {
	assertEditable(projectId);
	const { rec, project } = await loadProject(projectId);
	const m = rec.manifest,
		base = m.items.find((i) => i.id === m.rig.baseItem);
	if (!base || m.rig.animations.find((a) => a.id === anim)?.kind !== 'state')
		throw new LocalizedError('This item or move no longer exists.', 'fixFrames.errors.targetGone');
	const match = stateColorMatcher(project);
	if (!match) return null;
	const sheets = frameSheets(project, base.id, anim).map(({ layerId, image }) => ({
		layerId,
		image: match(image)
	}));
	const plan = await planFrames(project, base.id, anim, sheets, {
		mark: regionMarker(project, anim),
		colorKey: base.regions ? (c) => unmarked(c, marksOf(base)) : undefined
	});
	if (!plan.changed.length) return null;
	const fitted = m.items
		.filter((i) => i.id !== base.id && !i.variantOf && i.baseHash === m.rig.baseHash)
		.map((i) => i.name);
	return { projectId, rec, project, plan, ignored: 0, fitted };
}

const changedSince = () =>
	new LocalizedError(
		'These frames changed since your review. Import the file again.',
		'fixFrames.errors.changed'
	);

/** The record with a new body item: the standing view follows the bound Default frame (back to what a reverted import
 *  found, or on to new art; an erased frame keeps the last art), the items fitted to the old body move to the new one, and
 *  a matching move-recovery receipt stays matching (as saveSplit does). */
export async function bodyRecord(
	original: StoredProject,
	base: Item,
	reverted: FrameHistory[] = []
): Promise<StoredProject> {
	const next = structuredClone(original),
		m = next.manifest,
		{ rig } = m,
		index = m.items.findIndex((i) => i.id === rig.baseItem),
		before = m.items[index];
	const receiptMatches =
		next.moveRecovery?.bodyRigVersion === rigArtworkVersion(rig, next.character);
	const standing = rig.animations.find((clip) => clip.id === DEFAULT_MOVE);
	for (const d of rig.directions) {
		const old = before.layers[0].cells?.[DEFAULT_MOVE]?.[d.id]?.[0] ?? null,
			now = base.layers[0].cells?.[DEFAULT_MOVE]?.[d.id]?.[0] ?? null;
		if (old === now || !standing) continue;
		if (standing.sources) delete standing.sources[d.id];
		for (const facing of rig.directions) {
			if (facing.id !== d.id && facing.mirrorOf !== d.id) continue;
			if (next.skeletons) delete next.skeletons[cellKey(DEFAULT_MOVE, facing.id, 0)];
			for (const anchor of ANCHORS) {
				const track = rig.anchors?.[anchor]?.[DEFAULT_MOVE];
				if (track) delete track[facing.id];
			}
		}
		const rest = rig.rest?.[d.id];
		if (!rest || rest.registrationOnly) continue;
		const back = reverted.find(
			(h) => h.anim === DEFAULT_MOVE && h.first.dir === d.id && h.first.cell === 0
		);
		// Only restore a rest view still owned by this history. Directions may have rebuilt it independently.
		const originalRest = standingHistory(before, d.id).has(rest.image)
			? back?.first.rest
			: undefined;
		const reference = back
			? originalRest
			: standingReference(original.manifest.rig, before, d.id, old) && now;
		if (!reference) continue;
		if (rest.image !== reference) {
			rest.image = reference;
			rest.keypoints = [];
		}
		// An unequal pair recorded before an edit represents the color-only binding. The exact fit must be checked again.
		if (originalRest && now && now !== originalRest)
			(standing.sources ??= {})[d.id] = importedClipSource(originalRest, [], [], true);
	}
	m.items[index] = structuredClone(base);
	const oldHash = rig.baseHash;
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, base.layers[0].cells));
	for (const it of m.items) if (it.baseHash === oldHash) it.baseHash = rig.baseHash;
	if (receiptMatches && next.moveRecovery)
		next.moveRecovery = {
			...next.moveRecovery,
			bodyRigVersion: rigArtworkVersion(rig, next.character)
		};
	next.savedAt = new Date().toISOString();
	return next;
}

/** Save `item` over `rec`. `beforeWrite` gets both records first: the record as it will be written is exact for the parts
 *  the save checks against `rec` (the body saves the whole record; an item save replaces only that item, whose content it
 *  checks). */
async function saveTarget(
	projectId: string,
	rec: StoredProject,
	item: Item,
	images: Map<Sha256, Img>,
	stored: Sha256[],
	reverted: FrameHistory[] = [],
	beforeWrite?: BeforeWrite
): Promise<void> {
	assertEditable(projectId);
	const missing = () =>
		new LocalizedError(
			'The original frames are not saved in this copy of the character.',
			'fixFrames.errors.originalsMissing'
		);
	if (item.id === rec.manifest.rig.baseItem) {
		const next = await bodyRecord(rec, item, reverted);
		carryTryOnLooks(rec, next);
		// Standing views the save changes must be stored, like the frames it points back to.
		const standing = Object.entries(next.manifest.rig.rest ?? {}).flatMap(([dir, view]) =>
			view && view.image !== rec.manifest.rig.rest?.[dir as DirectionName]?.image
				? [view.image]
				: []
		);
		for (const h of new Set([...stored, ...standing]))
			if (!images.has(h) && !(await getBlob(h.slice(7)))) throw missing();
		const blobs = await pngBlobs(images);
		await beforeWrite?.({ before: rec, after: next }, blobs);
		await db.saveIdleCharacter(rec, next, blobs, 'replace body frames of');
		for (const [h, im] of images) rememberDecoded(h, im);
		return;
	}
	const blobs = await pngBlobs(images);
	await beforeWrite?.({ before: rec, after: withItem(rec, item) }, blobs);
	const version = itemVersion(rec, item.id);
	await saveItem(
		projectId,
		item,
		images,
		[],
		(current) => {
			if (itemVersion(current, item.id) !== version) throw changedSince();
		},
		stored.length ? { keys: new Set(stored.map((h) => h.slice(7))), missing } : undefined,
		blobs
	);
	for (const [h, im] of images) rememberDecoded(h, im);
}

/** Save a reviewed import. */
export async function saveFrames(
	prepared: PreparedFrames,
	beforeWrite?: BeforeWrite
): Promise<void> {
	const { projectId, rec, project, plan } = prepared;
	if (!plan.changed.length) throw new Error('No frames changed');
	const item = applyPlan(project, plan, crypto.randomUUID());
	await saveTarget(projectId, rec, item, plan.images, [], [], beforeWrite);
}

/** Restore all an item's edited frames to their originals. Returns how many. */
export async function restoreFrames(
	projectId: string,
	itemId: string,
	beforeWrite?: BeforeWrite
): Promise<number> {
	assertEditable(projectId);
	const { rec } = await loadProject(projectId);
	const item = rec.manifest.items.find((i) => i.id === itemId);
	const result = item && restoreOriginals(rec.manifest, item);
	if (!result)
		throw new LocalizedError(
			'These frames were changed again since, so there is nothing to undo here.',
			'fixFrames.errors.nothingToRevert'
		);
	// Originals come back from storage (possibly from an imported archive): each must be a PNG of its layer's frame size.
	const layers = new Map(itemArtLayers(item!).map((l) => [l.id, layerFrame(rec.manifest.rig, l)]));
	for (const { layer, hash } of result.writes) {
		const blob = await getBlob(hash.slice(7));
		if (!blob) continue; // saveTarget refuses missing originals in the same write
		const size = pngSize(new Uint8Array(await blob.arrayBuffer())),
			frame = layers.get(layer);
		if (!size || !frame || size.w !== frame.w || size.h !== frame.h)
			throw new LocalizedError(
				'The original frames in this copy of the character cannot be used, so nothing was changed.',
				'fixFrames.errors.originalsUnusable'
			);
	}
	await saveTarget(
		projectId,
		rec,
		result.item,
		new Map(),
		result.writes.map((w) => w.hash),
		result.frames,
		beforeWrite
	);
	return result.count;
}

/** The free extra-parts cleanup of one item (extraPartsMoves) as a Fix frames save of every move it changes, planned one
 *  after another on the updated item so they save as one edit. Null when nothing would change. */
export async function prepareExtraParts(
	projectId: string,
	itemId: string
): Promise<PreparedExtraParts | null> {
	assertEditable(projectId);
	const { rec, project } = await loadProject(projectId);
	const moves = extraPartsMoves(project, itemId);
	if (!moves.length) return null;
	let current = project,
		item: Item | undefined,
		frames = 0;
	const images = new Map<Sha256, Img>();
	for (const move of moves) {
		const plan = await planFrames(
			current,
			itemId,
			move.anim,
			extraPartsSheets(project, itemId, move)
		);
		// Only the layers the cut reaches, with their exact px: planning a sheet rounds soft alpha (fix.ts binaryAlpha),
		// which would change px the cleanup never meant to touch.
		plan.images.clear();
		for (const c of plan.changed) {
			const layers = [];
			for (const l of c.layers) {
				const exact = extraPartsCell(project, itemId, move, l.id, c.dir, c.cell);
				if (!exact) continue;
				const after = exact.data.some((v, k) => k % 4 === 3 && v) ? await cellHash(exact) : null;
				if (after) plan.images.set(after, exact);
				layers.push({ ...l, after });
			}
			c.layers = layers;
		}
		plan.changed = plan.changed.filter((c) => c.layers.length);
		if (!plan.changed.length) continue;
		item = applyPlan(current, plan, `${EXTRA_PARTS_EDIT}${crypto.randomUUID()}`);
		frames += move.frames;
		for (const [h, im] of plan.images) images.set(h, im);
		current = {
			...current,
			manifest: {
				...current.manifest,
				items: current.manifest.items.map((i) => (i.id === itemId ? item! : i))
			},
			images: new Map([...current.images, ...plan.images])
		};
	}
	return item ? { projectId, rec, item, images, frames } : null;
}

export interface PreparedExtraParts {
	projectId: string;
	rec: StoredProject;
	item: Item;
	images: Map<Sha256, Img>;
	/** Frames changed across every move, as the item pane counts them (mirrored rows follow their source). */
	frames: number;
}

export async function saveExtraParts(
	prepared: PreparedExtraParts,
	beforeWrite?: BeforeWrite
): Promise<void> {
	await saveTarget(
		prepared.projectId,
		prepared.rec,
		prepared.item,
		prepared.images,
		[],
		[],
		beforeWrite
	);
}
