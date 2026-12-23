// Local-only import: decode and validate everything before writing a new project. Never runs a generation.
import { decodePng, makeImg, pngSize, type Img } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { detectUpscale } from '../image/upscale.ts';
import { ALPHA_THRESHOLD, detectCompressedPalette } from '../image/resampling.ts';
import { isCharacterId } from '../pixellab/library.ts';
import { cellImg, layerFrame, variantCovers } from '../compose/compose.ts';
import { validStow } from '../compose/stow.ts';
import { validate } from '../export/generic.ts';
import { detachExportPalettes } from '../export/palette-projection.ts';
import {
	baseHashOf,
	cellHash,
	cellKey,
	DEFAULT_MOVE,
	DIRECTIONS,
	humanoidBody,
	pinnedArtwork,
	playlist,
	type DirectionName,
	type Sha256
} from '../rig/rig.ts';
import { animalSlots } from '../items/slots.ts';
import { hasPixels, normalize, pivotOf } from '../rig/normalize.ts';
import { stateClipId, stateClipName } from '../rig/poses.ts';
import { roomFrame, standingRoom } from '../rig/reframe.ts';
import type { CellKey, Layer, Manifest, Project } from './manifest.ts';
import { CURRENT_FORMAT, supportedFormat } from './manifest.ts';
import { removeManifestItems, type StoredProject } from './project.ts';
import { blobReferences } from './incompatible.ts';
import { checkExportIdentity } from './identity.ts';
import { playChoices } from './playChoices.ts';
import { unzip, type ZipEntry } from './zip.ts';
import {
	DROPPED_EDIT_HISTORY,
	artworkRefs,
	frameHistoryRefs,
	itemArtHashes,
	itemArtLayers,
	matchesArtworkSize,
	pruneHistory
} from './artwork.ts';
import { scopeBodyFitting, validateBodyFitting } from './body-fitting-archive.ts';
import { portableMount } from '../rig/mount-link.ts';
import { rebindStandingRevisions, validateStandingRevisions } from './standing-archive.ts';
import { validAnimationJointObservations } from './animation-joint-archive.ts';
import {
	mergeOutfitExports,
	outfitRoot,
	paperDollItems,
	unnamedTemplate,
	paperDollRoot,
	readOutfitExport,
	readPaperDoll,
	sheetColumns,
	untuckFromSheet,
	wornVariants,
	type PaperDollArchive,
	type PaperDollVariant,
	type SourceCell
} from './paperdoll-import.ts';
import * as db from './db.ts';
import type { WhisperKey, WhisperVars } from 'whisper-i18n/svelte';
import { LocalizedError, errorMessage, errorText, message, type Message } from '../message.ts';

export interface CharacterImportState {
	id: string;
	name: string;
	animations: number | null;
	poseCompatible?: boolean;
	/** False when the state's moves use another size or camera view than the standing state, so they cannot be added. */
	movesCompatible?: boolean;
}
type PoseSelection = readonly string[] | { exclude: readonly string[] } | 'inspect';
export interface ImportedCharacter {
	format?: 'pixellab';
	project: Project;
	extra: Pick<
		StoredProject,
		'character' | 'skeletons' | 'rigQa' | 'standingRevisions' | 'bodyFitting'
	>;
	warnings: string[];
	/** Localized counterparts aligned with `warnings`; an empty slot keeps the English text. */
	warningKeys?: (Message | undefined)[];
	states?: CharacterImportState[];
	stateId?: string;
}
export class CharacterImportError extends LocalizedError {
	constructor(
		english: string,
		key: WhisperKey,
		vars?: WhisperVars,
		public states: CharacterImportState[] = [],
		public stateId?: string
	) {
		super(english, key, vars);
	}
}
const text = new TextDecoder();
export const hashPattern = /^sha256:[0-9a-f]{64}$/;
const required = (files: Map<string, Uint8Array>, path: string) => {
	const b = files.get(path);
	if (!b) throw new LocalizedError(`Missing file: ${path}`, 'import.error.missingFile', { path });
	return b;
};
const json = (files: Map<string, Uint8Array>, path: string): unknown => {
	try {
		return JSON.parse(text.decode(required(files, path)));
	} catch {
		throw new LocalizedError(`Could not read ${path}.`, 'import.error.unreadableFile', { path });
	}
};
export const fitsEditableImage = ({ w, h }: { w: number; h: number }) =>
	w >= 1 && h >= 1 && w <= 8192 && h <= 8192 && w * h <= 8_388_608;

async function image(bytes: Uint8Array): Promise<Img> {
	const size = pngSize(bytes);
	if (!size || !fitsEditableImage(size))
		throw new LocalizedError(
			'An image is not a PNG or exceeds the import size limit.',
			'import.error.imageUnsupported'
		);
	return decodePng(bytes);
}
/** Editable JSON uses null for an absent anchor at that cell. Restore the holes before geometry readers use the rig. */
function restoreAnchorHoles(anchors: unknown): void {
	if (anchors === undefined) return;
	const invalid = () =>
		new LocalizedError('The character has an invalid or oversized rig.', 'import.error.invalidRig');
	if (!plainObject(anchors)) throw invalid();
	for (const track of Object.values(anchors)) {
		if (track === undefined) continue;
		if (!plainObject(track)) throw invalid();
		for (const rows of Object.values(track)) {
			if (!plainObject(rows)) throw invalid();
			for (const row of Object.values(rows)) {
				if (row === undefined) continue;
				if (!Array.isArray(row)) throw invalid();
				row.forEach((point: unknown, cell) => {
					if (point === null) {
						delete row[cell];
						return;
					}
					// Patch tracking can place an anchor outside the artwork frame.
					if (
						!Array.isArray(point) ||
						point.length !== 2 ||
						!Number.isSafeInteger(point[0]) ||
						!Number.isSafeInteger(point[1])
					)
						throw invalid();
				});
			}
		}
	}
}

/** Keep editable mirror marks only where the scoped rig still has that exact stored cell. */
export function itemsWithValidMirrorOwnership({ rig, items }: Manifest): Manifest['items'] {
	const hasMarks = (item: Manifest['items'][number]) =>
		item.layers?.some((layer) => layer?.independentMirrors !== undefined);
	if (!items.some(hasMarks)) return items;
	const clips = new Map(rig.animations.map(({ id, cells }) => [id, cells]));
	const mirrors = new Set(
		rig.directions.filter((direction) => direction?.mirrorOf).map(({ id }) => id)
	);
	return items.map((item) =>
		hasMarks(item) ? { ...item, layers: item.layers.map(retainMarks) } : item
	);

	function retainMarks(layer: Layer): Layer {
		const { independentMirrors, ...rest } = layer;
		if (independentMirrors === undefined) return layer;
		if (!plainObject(independentMirrors)) return rest;
		const marks: NonNullable<Layer['independentMirrors']> = {};
		for (const [key, hash] of Object.entries(independentMirrors)) {
			const [clip, facing, index] = key.split('/') as [string, DirectionName, string];
			const cell = Number(index);
			const stored = layer.cells?.[clip]?.[facing]?.[cell];
			if (
				key === cellKey(clip, facing, cell) &&
				Number.isInteger(cell) &&
				cell >= 0 &&
				cell < (clips.get(clip) ?? 0) &&
				mirrors.has(facing) &&
				stored !== undefined &&
				stored === hash &&
				(stored === null || hashPattern.test(stored))
			)
				marks[key as CellKey] = stored;
		}
		return Object.keys(marks).length ? { ...rest, independentMirrors: marks } : rest;
	}
}

/** Checks editable archive limits and restores the in-memory representation of indexed anchor absence. Drops a malformed
 *  stowed look (reported as `droppedStow`). */
export function manifestShape(m: Manifest) {
	if (
		!supportedFormat(m?.format) ||
		typeof m.name !== 'string' ||
		!m.name.trim() ||
		!m.rig ||
		!Array.isArray(m.items) ||
		!Array.isArray(m.slots) ||
		!Array.isArray(m.materials) ||
		!Array.isArray(m.presets)
	)
		throw new LocalizedError(
			'This is not a supported PixelDoll character export.',
			'import.error.unsupportedExport'
		);
	if (
		!Array.isArray(m.rig.directions) ||
		!Array.isArray(m.rig.animations) ||
		m.rig.directions.length > 8 ||
		m.rig.animations.length > 100 ||
		m.items.length > 500
	)
		throw new LocalizedError(
			'The character has an invalid or oversized rig.',
			'import.error.invalidRig'
		);
	for (const a of m.rig.animations)
		if (
			!a ||
			!Number.isInteger(a.cells) ||
			a.cells < 1 ||
			a.cells > 120 ||
			!Array.isArray(a.frames) ||
			a.frames.length < 1 ||
			a.frames.length > 1000
		)
			throw new LocalizedError(
				'The character has an invalid frame count.',
				'import.error.invalidFrameCount'
			);
	if (
		m.items.some(
			(item) =>
				!item ||
				typeof item.id !== 'string' ||
				!Array.isArray(item.layers) ||
				item.layers.some((layer) => !layer)
		)
	)
		throw new LocalizedError(
			'The character has an invalid item or layer.',
			'import.error.invalidItem'
		);
	const play = playChoices(m.play);
	if (play) m.play = play;
	else delete m.play;
	// A stowed look is optional art: one that names no known target or has no layer is left out, and the item stays.
	let droppedStow = false;
	for (const item of m.items)
		if (item.stow !== undefined && !validStow(item.stow)) {
			delete item.stow;
			droppedStow = true;
		}
	if (new Set(m.items.map((i) => i.id)).size !== m.items.length)
		throw new LocalizedError(
			'The character has duplicate item IDs.',
			'import.error.duplicateItems'
		);
	checkExportIdentity(m);
	restoreAnchorHoles(m.rig.anchors);
	// Count logical cells, including repeated hash references: a tiny archive can otherwise request gigabytes of copies.
	let pixels = 0;
	for (const item of m.items)
		for (const layer of itemArtLayers(item)) {
			const f = layerFrame(m.rig, layer);
			if (![f.w, f.h].every((n) => Number.isInteger(n) && n >= 1 && n <= 256))
				throw new LocalizedError(
					'The export has an invalid layer size.',
					'import.error.invalidLayerSize'
				);
			const cells = Object.values(layer.cells ?? {}).reduce(
				(n, dirs) =>
					n +
					Object.values(dirs).reduce((k, rows) => {
						if (rows != null && !Array.isArray(rows))
							throw new LocalizedError(
								'The character has an invalid layer frame list.',
								'import.error.invalidFrameList'
							);
						return k + (rows?.length ?? 0);
					}, 0),
				0
			);
			pixels += cells * f.w * f.h;
			if (!Number.isSafeInteger(pixels) || pixels > 64 * 1024 * 1024)
				throw new LocalizedError(
					'This character contains too many image pixels, including repeated frame references. Export fewer items or moves.',
					'import.error.tooManyPixels'
				);
		}
	m.items = itemsWithValidMirrorOwnership(m);
	return { droppedStow };
}

/** Editable data travels alongside engine files; includes original cells, rest views and rig metadata. */
const CELL_ENCODE_BATCH = 16;
export async function projectEntries(
	p: Project,
	extra: ImportedCharacter['extra'] = {},
	historyArtwork?: Project['images']
): Promise<ZipEntry[]> {
	const { standingRevisions, bodyFitting, ...details } = extra;
	const standing = Object.keys(standingRevisions ?? {}).length
		? { standingRevisions: readStandingRevisions(standingRevisions, p) }
		: undefined;
	const fitting =
		bodyFitting === undefined
			? undefined
			: await readBodyFitting(bodyFitting, {
					manifest: p.manifest,
					images: new Map([...(historyArtwork ?? []), ...p.images])
				});
	const editorState =
		fitting || standing ? { ...standing, bodyFitting: fitting ?? null } : undefined;
	readAnimationJointObservations(p.manifest, fitting);
	const entries: ZipEntry[] = [
		{
			name: 'project.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					format: editorState ? 'pixeldoll-project/3' : 'pixeldoll-project/1',
					// JSON writes empty anchor cells as null. manifestShape restores their holes on import.
					manifest: {
						...p.manifest,
						rig: { ...p.manifest.rig, mount: portableMount(p.manifest.rig.mount) },
						items: itemsWithValidMirrorOwnership(p.manifest)
					},
					...details,
					...(editorState && { editorState })
				})
			)
		}
	];
	// Encoded a few at a time: the cells are independent, and one compression stream per cell at once costs more than
	// these batches (measured 2.5x the batched time on a 341-cell character).
	const cells = [...p.images];
	for (const [hash, im] of historyArtwork ?? []) if (!p.images.has(hash)) cells.push([hash, im]);
	for (let i = 0; i < cells.length; i += CELL_ENCODE_BATCH)
		entries.push(
			...(await Promise.all(
				cells.slice(i, i + CELL_ENCODE_BATCH).map(async ([hash, im]) => ({
					name: `cells/${hash.slice(7)}.png`,
					data: await encodePngBytes(im)
				}))
			))
		);
	return entries;
}

/** The character ids of the states a PixelLab character ZIP lists, for fetching their equipment. */
function characterStateIds(files: Map<string, Uint8Array>): string[] {
	try {
		const meta: unknown = JSON.parse(new TextDecoder().decode(files.get('metadata.json')));
		const states = object(meta) && Array.isArray(meta.states) ? meta.states : [];
		return states
			.map((state) => (object(state) && object(state.character) ? state.character.id : undefined))
			.filter(isCharacterId);
	} catch {
		return []; // An unreadable metadata.json fails in pixelLab() with its own message.
	}
}

export async function readCharacterZip(
	bytes: Uint8Array,
	stateId?: string,
	animationStateIds?: readonly string[] | 'all',
	poseStateIds: PoseSelection = [],
	/** The API equipment exports of the character ZIP's states, by state id, for the ids it lists: each is layered onto its
	 *  own state (mergeOutfitExports). */
	equipment?: (stateIds: readonly string[]) => Promise<ReadonlyMap<string, Uint8Array>>
): Promise<ImportedCharacter> {
	let files = await unzip(bytes);
	// Layered exports put their editable copy under .pixeldoll/. Other downloads may wrap it
	// in one enclosing folder. Locate the project root in either case.
	if (!['project.json', 'metadata.json'].some((p) => files.has(p))) {
		const roots = [...files.keys()].filter((p) => /\/(project|metadata)\.json$/.test(p));
		const prefixes = new Set(roots.map((p) => p.slice(0, p.lastIndexOf('/') + 1)));
		if (prefixes.size > 1)
			throw new LocalizedError(
				'This ZIP contains multiple character folders. Choose a ZIP containing one character folder; PixelLab states within one metadata.json are supported.',
				'import.error.multipleFolders'
			);
		if (prefixes.size === 1) {
			const prefix = [...prefixes][0];
			files = new Map(
				[...files]
					.filter(([p]) => p.startsWith(prefix))
					.map(([p, b]) => [p.slice(prefix.length), b])
			);
		}
	}
	let result: ImportedCharacter;
	const plain = !files.has('project.json') && !files.has('metadata.json');
	const layered = plain ? paperDollRoot(files) : undefined;
	const outfit = plain && layered === undefined ? outfitRoot(files) : undefined;
	if (files.has('project.json')) result = await editable(files);
	else if (files.has('metadata.json')) {
		checkArchivePixels(files.values());
		let archive: PaperDollArchive | undefined, notes: PaperDollArchive | undefined;
		if (equipment && stateId) {
			const exports = new Map<string, Map<string, Uint8Array>>();
			// The standing State always: an older ZIP without a states list still names it.
			const ids = characterStateIds(files);
			if (!ids.some((id) => id.toLowerCase() === stateId.toLowerCase())) ids.unshift(stateId);
			for (const [id, bytes] of await equipment(ids)) {
				let layers: Map<string, Uint8Array>;
				try {
					layers = await unzip(bytes);
					checkArchivePixels(layers.values());
				} catch (error) {
					// The standing State's unreadable download fails as before; another State's only loses its own items
					// (an export without outfit.json is left out with a note).
					if (id.toLowerCase() === stateId.toLowerCase()) throw error;
					layers = new Map();
				}
				exports.set(id, layers);
			}
			if (exports.size) {
				const merged = await mergeOutfitExports(files, exports, stateId, image);
				// No State it could be layered on: only its notes come in.
				if (merged.views.length) archive = merged;
				else notes = merged;
			}
		}
		result = await pixelLab(
			archive?.files ?? files,
			stateId,
			animationStateIds,
			poseStateIds,
			archive
		);
		for (const source of [archive, notes])
			if (source) {
				result.warnings.push(...source.warnings);
				result.warningKeys?.push(...source.warningKeys);
			}
	} else if (layered !== undefined || outfit !== undefined) {
		checkArchivePixels(files.values());
		const archive =
			layered !== undefined ? readPaperDoll(files, layered) : readOutfitExport(files, outfit!);
		result = await pixelLab(archive.files, undefined, undefined, [], archive);
		result.warnings.push(...archive.warnings);
		result.warningKeys?.push(...archive.warningKeys);
	} else
		throw new LocalizedError(
			'This ZIP needs PixelLab metadata.json or a PixelDoll project.json. To reopen a PixelDoll export, turn on Include PixelDoll project before downloading. Arbitrary PNG folders and spritesheet ZIPs need a direction and frame layout.',
			'import.error.unsupportedArchive'
		);
	const errors = validate(result.project);
	if (errors.length)
		throw new LocalizedError(
			`The character is not compatible: ${errors.slice(0, 3).join('; ')}`,
			'import.error.incompatible',
			{ details: errors.slice(0, 3).join('; ') }
		);
	if (!hasVisibleBase(result.project))
		throw new LocalizedError(
			'The character has no visible base frames.',
			'import.error.noVisibleBase'
		);

	const { manifest, images } = result.project;
	if (
		pruneHistory(manifest, (hex, size) => {
			const im = images.get(`sha256:${hex}`);
			return !!im && matchesArtworkSize(im, size);
		})
	) {
		const reachable = new Set([...artworkRefs(manifest)].map(([hash]) => hash));
		for (const hash of images.keys()) if (!reachable.has(hash)) images.delete(hash);
		result.warnings.push(DROPPED_EDIT_HISTORY);
		(result.warningKeys ??= []).push(message('import.warning.historyDropped'));
	}

	return result;
}

export const MAX_ARCHIVE_PIXELS = 64 * 1024 * 1024;

export function checkArchivePixels(files: Iterable<Uint8Array>) {
	let decodedPixels = 0;
	for (const bytes of files) {
		const size = pngSize(bytes);
		if (size) decodedPixels += size.w * size.h;
		if (decodedPixels > MAX_ARCHIVE_PIXELS)
			throw new LocalizedError(
				'This archive contains too many image pixels. Export a smaller character or fewer moves.',
				'import.error.archivePixels'
			);
	}
}

export function hasVisibleBase(project: Project) {
	const { manifest: m } = project;
	const base = m.items.find((i) => i.id === m.rig.baseItem);
	return !!base?.layers.some((layer) =>
		m.rig.animations.some((a) =>
			m.rig.directions.some((d) =>
				Array.from({ length: a.cells }, (_, c) => cellImg(project, layer, a.id, d.id, c)).some(
					(im) => im && hasPixels(im)
				)
			)
		)
	);
}

const plainObject = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);
const keypoint = (value: unknown) =>
	plainObject(value) && Number.isFinite(value.x) && Number.isFinite(value.y);

const invalidEditorState = () =>
	new LocalizedError('Could not read project.json.', 'import.error.unreadableFile', {
		path: 'project.json'
	});

function readStandingRevisions(value: unknown, { manifest: { rig }, images }: Project) {
	const heads = validateStandingRevisions(value, rig);
	if (!heads) throw invalidEditorState();
	for (const { image } of Object.values(heads)) {
		const artwork = images.get(image);
		if (!artwork || !matchesArtworkSize(artwork, rig.cell)) throw invalidEditorState();
	}
	return heads;
}

function readAnimationJointObservations(
	manifest: Manifest,
	fitting: ImportedCharacter['extra']['bodyFitting']
) {
	try {
		if (validAnimationJointObservations(manifest, fitting)) return;
	} catch (cause) {
		const error = invalidEditorState();
		error.cause = cause;
		throw error;
	}
	throw invalidEditorState();
}

async function readBodyFitting(value: unknown, project: Project) {
	try {
		const fitting = await validateBodyFitting(value, project);
		if (fitting) return fitting;
	} catch (cause) {
		const error = invalidEditorState();
		error.cause = cause;
		throw error;
	}
	throw invalidEditorState();
}

/** The saved details an editable project carries, keeping only the ones shaped as the Studio reads them: a hand-edited file
 *  imports without them instead of failing later (Frame size reads every skeleton point). */
function savedDetails(data: Record<string, unknown>): {
	extra: ImportedCharacter['extra'];
	dropped: boolean;
} {
	const extra: ImportedCharacter['extra'] = {};
	let dropped = false;
	const { character, skeletons, rigQa } = data;
	if (character !== undefined) {
		if (
			plainObject(character) &&
			typeof character.id === 'string' &&
			typeof character.looks === 'string'
		)
			extra.character = {
				id: character.id,
				looks: character.looks,
				...(character.verifyStanding === true && { verifyStanding: true })
			};
		else dropped = true;
	}
	if (skeletons !== undefined) {
		if (
			plainObject(skeletons) &&
			Object.values(skeletons).every(
				(points) => plainObject(points) && Object.values(points).every(keypoint)
			)
		)
			extra.skeletons = skeletons as NonNullable<ImportedCharacter['extra']['skeletons']>;
		else dropped = true;
	}
	if (rigQa !== undefined) extra.rigQa = rigQa; // its readers check its shape themselves
	return { extra, dropped };
}

async function editable(files: Map<string, Uint8Array>): Promise<ImportedCharacter> {
	const data = json(files, 'project.json') as unknown;
	if (
		!plainObject(data) ||
		(data.format !== 'pixeldoll-project/1' && data.format !== 'pixeldoll-project/3')
	)
		throw new LocalizedError(
			'This PixelDoll project version is not supported.',
			'import.error.unsupportedProject'
		);
	const m = data.manifest as Manifest;
	const { droppedStow } = manifestShape(m);
	// Whatever wrote the file, it never links a character of this library.
	const mount = portableMount(m.rig.mount);
	if (mount) m.rig.mount = mount;
	else delete m.rig.mount;
	const refs = new Set<string>(m.items.flatMap(itemArtHashes));
	for (const r of Object.values(m.rig.rest ?? {})) if (r) refs.add(r.image);
	for (const hash of pinnedArtwork(m.rig)) refs.add(hash);
	const cells = new Map<string, Uint8Array>();
	for (const h of refs) {
		if (typeof h !== 'string' || !hashPattern.test(h))
			throw new LocalizedError(
				'The project contains an invalid image hash.',
				'import.error.invalidHash'
			);
		cells.set(h, required(files, `cells/${h.slice(7)}.png`));
	}
	// Older ZIPs omit some history images. Keep required/current images strict and read only referenced
	// optional history PNGs whose headers fit the same artwork limits.
	const history = new Map<string, Uint8Array>();
	for (const [hash, expected] of frameHistoryRefs(m)) {
		if (cells.has(hash) || history.has(hash)) continue;
		const bytes = files.get(`cells/${hash.slice(7)}.png`);
		const size = bytes && pngSize(bytes);
		if (bytes && size && fitsEditableImage(size) && matchesArtworkSize(size, expected))
			history.set(hash, bytes);
	}
	checkArchivePixels([...cells.values(), ...history.values()]);
	const images = new Map<string, Img>();
	for (const [h, bytes] of cells) {
		const im = await image(bytes);
		if ((await cellHash(im)) !== h)
			throw new LocalizedError(
				'A project image does not match its stored hash.',
				'import.error.hashMismatch'
			);
		images.set(h, im);
	}
	const { extra, dropped } = savedDetails(data);
	for (const [hash, bytes] of history) {
		try {
			const im = await image(bytes);
			if ((await cellHash(im)) === hash) images.set(hash, im);
		} catch (error) {
			console.warn('Could not read frame edit artwork from the character ZIP', error);
		}
	}
	if (data.format === 'pixeldoll-project/3') {
		const { editorState } = data;
		if (
			!plainObject(editorState) ||
			!('bodyFitting' in editorState) ||
			(editorState.bodyFitting === null && !('standingRevisions' in editorState)) ||
			Object.keys(editorState).some((key) => key !== 'bodyFitting' && key !== 'standingRevisions')
		)
			throw invalidEditorState();
		if (editorState.bodyFitting !== null)
			extra.bodyFitting = await readBodyFitting(editorState.bodyFitting, { manifest: m, images });
		if ('standingRevisions' in editorState)
			extra.standingRevisions = readStandingRevisions(editorState.standingRevisions, {
				manifest: m,
				images
			});
	}
	readAnimationJointObservations(m, extra.bodyFitting);
	const warnings: string[] = [];
	const warningKeys: Message[] = [];
	if (dropped) {
		warnings.push(
			'Some saved character details were damaged and were left out. Set up its pose rig again if needed.'
		);
		warningKeys.push(message('import.warning.detailsDropped'));
	}
	if (droppedStow) {
		warnings.push(
			'A stowed look was damaged and was left out. Its item is hidden while stowed until you make it again.'
		);
		warningKeys.push(message('import.warning.stowDropped'));
	}
	// Leave malformed record shapes for validate to reject as before. Availability is checked once
	// the accepted artwork and metadata have passed validation.
	return { project: { manifest: m, images }, extra, warnings, warningKeys };
}

interface PixelLabCharacter {
	id?: string;
	name?: string;
	prompt?: string;
	/** PixelLab's camera; `oblique` has no PixelDoll camera and imports as high top-down, as PixelLab's own ZIP labels it. */
	view?: Manifest['rig']['view'] | 'oblique';
	template_id?: string;
	size?: { width: number; height: number };
}
interface PixelLabState {
	character: PixelLabCharacter & { id: string; name: string };
	folder?: string;
	frames?: { rotations?: unknown; animations?: unknown };
}
interface PixelLabMove {
	name: string;
	state?: string;
	sibling: boolean;
	dirs: Map<DirectionName, { index: number; path: string }[]>;
}
const object = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
function pixelLabGeometry(character: PixelLabCharacter) {
	if (
		character.view != null &&
		!['low top-down', 'high top-down', 'side', 'oblique'].includes(character.view)
	)
		throw new LocalizedError(
			'The character has an unsupported camera view.',
			'import.error.cameraView'
		);
	const size = character.size;
	if (
		size != null &&
		(!object(size) ||
			!Number.isInteger(size.width) ||
			!Number.isInteger(size.height) ||
			size.width < 1 ||
			size.height < 1)
	)
		throw new LocalizedError(
			'The character size must contain positive whole-pixel width and height.',
			'import.error.characterSize'
		);
}
function pixelLabInfo(character: PixelLabCharacter) {
	for (const field of ['name', 'prompt', 'template_id'] as const)
		if (character[field] != null && typeof character[field] !== 'string')
			throw new LocalizedError(
				`The character ${field.replace('_id', '')} must be text.`,
				'import.error.fieldText',
				{ field: field.replace('_id', '') }
			);
	pixelLabGeometry(character);
}

async function pixelLab(
	files: Map<string, Uint8Array>,
	stateId?: string,
	animationStateIds?: readonly string[] | 'all',
	poseStateIds: PoseSelection = [],
	paperDoll?: PaperDollArchive
): Promise<ImportedCharacter> {
	const metadata = json(files, 'metadata.json');
	if (!object(metadata))
		throw new LocalizedError(
			'The PixelLab metadata must describe a character.',
			'import.error.metadataShape'
		);
	let meta = metadata as PixelLabCharacter & {
		character?: PixelLabCharacter;
		states?: PixelLabState[];
	};
	let states: CharacterImportState[] | undefined;
	const rotations: { dir: DirectionName; path: string }[] = [],
		source: PixelLabMove[] = [];
	const poses: { name: string; rotations: typeof rotations }[] = [];
	let projectName: string | undefined;
	const warnings: string[] = [],
		warningKeys: Message[] = [];
	// A bad animation or direction is left out with a warning instead of failing the whole character. Standing art, archive
	// bounds, decoding and clipping stay hard. Each warning is listed once.
	const leaveOut = (move: string, direction?: string, standing = false, oversized = false) => {
		const text = !direction
			? `“${move}” was left out: its animation frames could not be read. Export it again with individual numbered frames.`
			: standing
				? `“${move}” facing ${direction} was left out: the character has no standing view facing that way.`
				: oversized
					? `“${move}” facing ${direction} was left out: its art reaches outside the character's frame.`
					: `“${move}” facing ${direction} was left out: its frames are empty, missing or out of order.`;
		if (warnings.includes(text)) return;
		warnings.push(text);
		warningKeys.push(
			!direction
				? message('import.warning.skippedMove', { move })
				: message(
						standing
							? 'import.warning.skippedStanding'
							: oversized
								? 'import.warning.skippedOversized'
								: 'import.warning.skippedDirection',
						{ move, direction }
					)
		);
	};
	const frameSize = (path: string) => {
		const size = pngSize(required(files, path));
		if (!size || !fitsEditableImage(size))
			throw new LocalizedError(
				`${path} is not a PNG or exceeds the import size limit.`,
				'import.error.frameImage',
				{ path }
			);
		return size;
	};
	try {
		if (meta.states !== undefined) {
			if (
				!Array.isArray(meta.states) ||
				!meta.states.length ||
				meta.states.length > 100 ||
				meta.states.some(
					(s) =>
						!object(s) ||
						!object(s.character) ||
						typeof s.character.id !== 'string' ||
						!s.character.id ||
						typeof s.character.name !== 'string'
				)
			)
				throw new LocalizedError(
					'The PixelLab export has an invalid character state list.',
					'import.error.stateList'
				);
			if (new Set(meta.states.map((s) => s.character.id)).size !== meta.states.length)
				throw new LocalizedError(
					'The PixelLab export has duplicate character state IDs.',
					'import.error.stateIds'
				);
			// UUIDs ignore case: a requested ID takes the archive's spelling (an exact match first, then the only one
			// that differs by case alone), so a link or pasted ID in capitals still finds its State.
			const spelled = (id: string) => {
				if (meta.states!.some((s) => s.character.id === id)) return id;
				const same = meta.states!.filter((s) => s.character.id.toLowerCase() === id.toLowerCase());
				return same.length === 1 ? same[0].character.id : id;
			};
			if (stateId) stateId = spelled(stateId);
			if (Array.isArray(animationStateIds)) animationStateIds = animationStateIds.map(spelled);
			if (poseStateIds !== 'inspect')
				poseStateIds =
					'exclude' in poseStateIds
						? { exclude: poseStateIds.exclude.map(spelled) }
						: poseStateIds.map(spelled);
			const declared = new Set<string>(),
				owners = new Map<string, Set<string>>();
			const parsed = meta.states.map((state) => {
				const moves: { name: string; dirs: Record<string, string[]> }[] = [];
				const unreadable: { move: string; direction?: string }[] = [];
				let error: Error | undefined;
				const own = (prefix: string) => {
					const ids = owners.get(prefix) ?? new Set<string>();
					ids.add(state.character.id);
					owners.set(prefix, ids);
				};
				if (typeof state.folder === 'string') {
					const folder = state.folder.replace(/\/$/, '');
					own(`${folder ? `${folder}/` : ''}animations/`);
				}
				if (object(state.frames?.rotations))
					for (const path of Object.values(state.frames.rotations))
						if (typeof path === 'string') {
							declared.add(path);
							const root = /^(.*\/)?rotations\/[^/]+$/i.exec(path);
							if (root) own(`${root[1] ?? ''}animations/`);
						}
				// Keep every declared reference in the inventory, including valid paths in an unreadable sibling.
				if (object(state.frames?.animations))
					for (const dirs of Object.values(state.frames.animations))
						if (object(dirs))
							for (const frames of Object.values(dirs))
								if (Array.isArray(frames))
									for (const path of frames) if (typeof path === 'string') declared.add(path);
				try {
					if (!object(state.frames))
						throw new LocalizedError(
							`The “${state.character.name}” state has an invalid frame layout.`,
							'import.error.stateFrames',
							{ state: state.character.name }
						);
					if (state.frames.animations !== undefined) {
						if (!object(state.frames.animations))
							throw new LocalizedError(
								`The “${state.character.name}” state has an invalid animation list.`,
								'import.error.stateAnimations',
								{ state: state.character.name }
							);
						for (const [name, dirs] of Object.entries(state.frames.animations)) {
							if (!object(dirs) || !Object.keys(dirs).length) {
								unreadable.push({ move: name });
								continue;
							}
							const kept: Record<string, string[]> = {};
							for (const [dir, frames] of Object.entries(dirs)) {
								if (
									!DIRECTIONS.includes(dir as DirectionName) ||
									!Array.isArray(frames) ||
									!frames.length ||
									frames.length > 120 ||
									frames.some((path) => typeof path !== 'string')
								)
									unreadable.push({ move: name, direction: dir });
								else kept[dir] = frames as string[];
							}
							if (Object.keys(kept).length) moves.push({ name, dirs: kept });
						}
					}
				} catch (failure) {
					error = failure instanceof Error ? failure : new Error(errorText(failure));
				} // An unreadable sibling can still be excluded while retaining the valid state.
				return { state, moves, unreadable, error };
			});
			let orphan: string | undefined;
			for (const [path, bytes] of files) {
				if (declared.has(path) || (!/\.png$/i.test(path) && !pngSize(bytes))) continue;
				const namespace = /(^|\/)animations\//i.exec(path);
				if (!namespace) continue;
				let ids: Set<string> | undefined,
					longest = 0;
				for (const [prefix, candidate] of owners) {
					const root = prefix.slice(0, -'animations/'.length);
					if (
						prefix.length > longest &&
						path.startsWith(root) &&
						/^animations\//i.test(path.slice(root.length))
					) {
						ids = candidate;
						longest = prefix.length;
					}
				}
				if (!ids || ids.size !== 1) {
					orphan ??= path;
					continue;
				}
				const owner = parsed.find((entry) => ids.has(entry.state.character.id))!;
				owner.error ??= new LocalizedError(
					`The “${owner.state.character.name}” state contains an animation file missing from its metadata: ${path}.`,
					'import.error.undeclaredAnimation',
					{ state: owner.state.character.name, path }
				);
			}
			states = parsed.map(({ state, moves, error }) => ({
				id: state.character.id,
				name: state.character.name,
				animations: error ? null : moves.length
			}));
			const selected = stateId
				? meta.states.find((s) => s.character.id === stateId)
				: meta.states[0];
			if (!selected)
				throw new LocalizedError(
					'This PixelLab export does not include the selected character state.',
					'import.error.selectedState'
				);
			stateId = selected.character.id;
			try {
				pixelLabInfo(selected.character);
			} catch (failure) {
				throw new LocalizedError(
					`${(failure as Error).message} Choose another standing pose or export its ZIP again.`,
					'import.error.stateInfo',
					{ detail: errorMessage(failure) }
				);
			}
			const groupName = meta.name ?? meta.character?.name;
			pixelLabInfo({ name: groupName });
			const prompt = meta.states[0].character.prompt;
			const sharedPrompt =
				typeof prompt === 'string' &&
				prompt.trim() &&
				meta.states.every(
					(state) =>
						typeof state.character.prompt === 'string' &&
						state.character.prompt.trim() === prompt.trim()
				)
					? prompt
					: undefined;
			projectName = (groupName?.trim() || sharedPrompt || 'Imported character')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, 60)
				.trim();
			if (!object(selected.frames?.rotations))
				throw new LocalizedError(
					'This PixelLab export does not include the selected character state rotations.',
					'import.error.selectedRotations'
				);
			for (const [dir, path] of Object.entries(selected.frames.rotations)) {
				if (!DIRECTIONS.includes(dir as DirectionName) || typeof path !== 'string')
					throw new LocalizedError(
						'The selected character state has an invalid rotation path or direction.',
						'import.error.rotationPath'
					);
				rotations.push({ dir: dir as DirectionName, path });
			}
			const standingSizes = new Map(rotations.map(({ path }) => [path, frameSize(path)]));
			const own = selected.character;
			const otherFrame = ({ view, size }: PixelLabCharacter) =>
				(!!view && !!own.view && view !== own.view) ||
				(!!size &&
					!!own.size &&
					(size.width !== own.size.width || size.height !== own.size.height));
			for (const [index, state] of meta.states.entries())
				if (state !== selected && states[index].animations)
					states[index].movesCompatible = !otherFrame(state.character);
			// Importing every state's moves takes the ones that fit; naming an incompatible state still fails below.
			const requested =
				animationStateIds === undefined
					? [selected.character.id]
					: animationStateIds === 'all'
						? states
								.filter((s) => s.animations !== 0 && s.movesCompatible !== false)
								.map((s) => s.id)
						: animationStateIds;
			if (animationStateIds === 'all')
				for (const state of states.filter((s) => s.movesCompatible === false)) {
					warnings.push(
						`Moves from “${state.name}” were left out: that state uses a different character size or camera view. Import it as its own character.`
					);
					warningKeys.push(message('import.warning.stateMovesLeftOut', { state: state.name }));
				}
			const poseViews = (sibling: PixelLabState | undefined) => {
				const siblingRotations = sibling?.frames?.rotations;
				const incompatible = () =>
					new LocalizedError(
						'This state has different artwork dimensions, facings, or camera settings. Import it as a separate character.',
						'import.poseMismatch'
					);
				if (
					!sibling ||
					!object(siblingRotations) ||
					Object.keys(siblingRotations).length !== rotations.length ||
					sibling.character.view !== selected.character.view ||
					sibling.character.template_id !== selected.character.template_id
				)
					throw incompatible();
				return rotations.map(({ dir, path }) => {
					const alternate = siblingRotations[dir];
					if (typeof alternate !== 'string') throw incompatible();
					const baseSize = standingSizes.get(path)!;
					const poseBytes = files.get(alternate);
					const poseSize = poseBytes && pngSize(poseBytes);
					if (!poseSize || baseSize.w !== poseSize.w || baseSize.h !== poseSize.h)
						throw incompatible();
					return { dir, path: alternate };
				});
			};
			if (poseStateIds === 'inspect' || 'exclude' in poseStateIds) {
				for (const [index, sibling] of meta.states.entries()) {
					const state = states[index];
					if (state.id === stateId) continue;
					let views: typeof rotations;
					try {
						views = poseViews(sibling);
					} catch (error) {
						if (
							!(error instanceof LocalizedError) ||
							error.translation.key !== 'import.poseMismatch'
						)
							throw error;
						state.poseCompatible = false;
						continue;
					}
					state.poseCompatible = true;
					if (poseStateIds !== 'inspect' && !poseStateIds.exclude.includes(state.id))
						poses.push({ name: state.name, rotations: views });
				}
			} else {
				for (const id of new Set(poseStateIds)) {
					if (id === stateId) continue;
					const sibling = meta.states.find((state) => state.character.id === id);
					poses.push({ name: sibling?.character.name ?? 'state', rotations: poseViews(sibling) });
				}
			}
			for (const id of requested)
				if (!meta.states.some((s) => s.character.id === id))
					throw new LocalizedError(
						'This PixelLab export does not include one of the selected move states.',
						'import.error.selectedMoves'
					);
			const included = [selected, ...meta.states.filter((s) => s !== selected)].filter((state) =>
				requested.includes(state.character.id)
			);
			for (const state of included) {
				const sibling = state !== selected,
					character = state.character;
				const entry = parsed.find((entry) => entry.state === state)!;
				if (entry.error)
					throw new LocalizedError(
						`${entry.error.message} Uncheck that state’s moves to continue, or export its ZIP again.`,
						'import.error.fixState',
						{ detail: errorMessage(entry.error) }
					);
				for (const { move, direction } of entry.unreadable) leaveOut(move, direction);
				if (sibling && !entry.moves.length) continue;
				if (sibling) {
					try {
						pixelLabGeometry(character);
					} catch (failure) {
						throw new LocalizedError(
							`Moves from “${character.name}” have invalid size or camera metadata: ${(failure as Error).message} Uncheck that state’s moves to continue.`,
							'import.error.stateMetadata',
							{ state: character.name, detail: errorMessage(failure) }
						);
					}
				}
				if (sibling && otherFrame(character))
					throw new LocalizedError(
						`Moves from “${character.name}” use a different character size or camera view. Uncheck that state to continue.`,
						'import.error.stateMismatch',
						{ state: character.name }
					);
				for (const { name, dirs: directions } of entry.moves) {
					const dirs: PixelLabMove['dirs'] = new Map();
					for (const [dir, frames] of Object.entries(directions)) {
						if (!rotations.some((r) => r.dir === dir)) {
							leaveOut(name, dir, true);
							continue;
						}
						dirs.set(
							dir as DirectionName,
							frames.map((path, index) => ({ index, path }))
						);
					}
					if (dirs.size) source.push({ name, state: character.name, sibling, dirs });
				}
			}
			if (
				orphan &&
				(animationStateIds === undefined || animationStateIds === 'all' || animationStateIds.length)
			)
				throw new LocalizedError(
					`This ZIP contains an animation file without an unambiguous state layout: ${orphan}. Export a new character ZIP with individual frames.`,
					'import.error.orphanFile',
					{ path: orphan }
				);
			meta = { character: selected.character };
		} else {
			pixelLabInfo({
				name: meta.name ?? meta.character?.name,
				prompt: meta.prompt ?? meta.character?.prompt,
				template_id: meta.template_id ?? meta.character?.template_id,
				view: meta.view ?? meta.character?.view,
				size: meta.size ?? meta.character?.size
			});
			const unreadable = new Set<string>();
			for (const [path, bytes] of files) {
				const png = /\.png$/i.test(path) || !!pngSize(bytes);
				const rotation = /^rotations\/([a-z-]+)\.png$/.exec(path);
				if (rotation && DIRECTIONS.includes(rotation[1] as DirectionName))
					rotations.push({ dir: rotation[1] as DirectionName, path });
				else if (png && /^rotations\//i.test(path))
					throw new LocalizedError(
						`Unsupported rotation image path: ${path}. Export a character ZIP with named direction PNGs.`,
						'import.error.rotationPathName',
						{ path }
					);
				const animation = /^animations\/([^/]+)\/([a-z-]+)\/frame_(\d+)\.png$/.exec(path);
				// A frame whose place in its move is unknown leaves that whole move out: its order cannot be proven.
				const owner = /^animations\/([^/]+)\//i.exec(path)?.[1];
				if (!animation && png && /^animations\//i.test(path)) {
					if (!owner)
						throw new LocalizedError(
							`Unsupported animation frame path: ${path}. Export a character ZIP with individual numbered frames.`,
							'import.error.animationPath',
							{ path }
						);
					unreadable.add(owner);
					continue;
				}
				if (!animation) continue;
				const [, name, dir, index] = animation;
				if (!Number.isSafeInteger(+index)) {
					unreadable.add(name);
					continue;
				}
				if (!DIRECTIONS.includes(dir as DirectionName)) {
					leaveOut(name, dir);
					continue;
				}
				let move = source.find((s) => s.name === name);
				if (!move) {
					move = { name, sibling: false, dirs: new Map() };
					source.push(move);
				}
				move.dirs.set(dir as DirectionName, [
					...(move.dirs.get(dir as DirectionName) ?? []),
					{ index: +index, path }
				]);
			}
			for (const name of unreadable) {
				leaveOut(name);
				const at = source.findIndex((move) => move.name === name);
				if (at >= 0) source.splice(at, 1);
			}
		}
		if (!rotations.length)
			throw new LocalizedError(
				'This PixelLab ZIP has no supported rotation images. Export a single character with rotations/ and animations/ folders.',
				'import.error.noRotations'
			);
		const directions = DIRECTIONS.filter((d) => rotations.some((r) => r.dir === d));
		const groups = source.flatMap((move) => {
			// Each direction is its own row, so leaving one out keeps the other directions' frame indexes.
			for (const [dir, frames] of move.dirs) {
				frames.sort((a, b) => a.index - b.index);
				const standing = !directions.includes(dir);
				if (
					standing ||
					!frames.length ||
					frames.length > 120 ||
					frames.some((f, i) => f.index !== frames[0].index + i) ||
					// A declared frame missing from the archive: checked before sizing reads it.
					frames.some((f) => !files.has(f.path))
				) {
					leaveOut(move.name, dir, standing);
					move.dirs.delete(dir);
				}
			}
			const counts = new Set([...move.dirs.values()].map((frames) => frames.length));
			if (counts.size > 1) {
				warnings.push(
					`“${move.name}” has different frame counts by direction. Its directions were imported as separate moves to keep every original frame and direction length.`
				);
				warningKeys.push(message('import.warning.frameCounts', { move: move.name }));
			}
			return [...counts].map((count) => {
				const dirs = new Map([...move.dirs].filter(([, frames]) => frames.length === count));
				return {
					...move,
					dirs,
					name: counts.size > 1 ? `${move.name}-${[...dirs.keys()].join('-')}` : move.name,
					count
				};
			});
		});
		if (poses.length > 99)
			throw new LocalizedError(
				'This character contains too many moves. Select fewer states or export fewer animations (up to 99 plus Standing).',
				'import.error.tooManyMoves'
			);
		// A character holds up to 99 moves besides Standing. One PixelLab state can carry more, and nothing could be unchecked to
		// fit it, so the first moves in PixelLab's order are kept and the rest are named as left out.
		const moveRoom = 99 - poses.length;
		if (groups.length > moveRoom) {
			const left = groups.length - moveRoom;
			groups.splice(moveRoom);
			warnings.push(
				`Only the first ${moveRoom} moves were imported; ${left} more were left out. A character holds up to 99 moves besides Standing.`
			);
			warningKeys.push(message('import.warning.tooManyMoves', { kept: moveRoom, left }));
		}
		const paths = [
			...rotations.map((r) => r.path),
			...poses.flatMap((pose) => pose.rotations.map(({ path }) => path)),
			...groups.flatMap((move) =>
				[...move.dirs.values()].flatMap((frames) => frames.map((f) => f.path))
			)
		];
		const dimensions = paths.map((path) => {
			const size = frameSize(path);
			return Math.max(size.w, size.h);
		});
		// A common canvas preserves the source origin across padded frames. Small exports retain the existing floor margin.
		const char = Math.min(
			256,
			dimensions.reduce((max, size) => Math.max(max, size), 0)
		);
		// Every paper-doll layer frame becomes a full cell too.
		const kept = new Set(paths);
		const cellCount =
			paths.length +
			(paperDoll?.variants ?? []).reduce(
				(count, { layers }) => count + [...layers.keys()].filter((base) => kept.has(base)).length,
				0
			);
		const fits = (size: number) => cellCount * size * size <= 64 * 1024 * 1024;
		let frame = Math.max(64, char);
		if (!fits(frame))
			throw new LocalizedError(
				'This character contains too many image pixels, including repeated frame references. Select fewer states or export fewer moves.',
				'import.error.tooManyPixelsStates'
			);
		const decoded = new Map<string, Promise<Img>>(),
			decode = (path: string) => {
				let work = decoded.get(path);
				if (!work) decoded.set(path, (work = image(required(files, path))));
				return work;
			};
		// An integer upscale shows in the standing rotations, which are the base cells every direction shares; animation and
		// pose cells would only repeat the same warning, so the detector runs on the standing cells only. Compression is
		// judged over every direction: a clean upscale repeats its palette and never trips it, while a damaged direction
		// still does.
		const standingCells = await Promise.all(rotations.map((r) => decode(r.path)));
		const upscale = standingCells.reduce((max, im) => Math.max(max, detectUpscale(im)), 1);
		if (upscale >= 2) {
			warnings.push(
				`The standing artwork looks like a ${upscale}x upscale. It is kept as it is: items made from it cost more pixels, mix pixel sizes and recolor less cleanly. Import the original 1x art if you can.`
			);
			warningKeys.push(message('import.warning.upscaledBase', { scale: upscale }));
		}
		// The compression check judges each standing cell on its own palette: pooling would let one clean direction hide
		// a damaged one. Editable project imports are not checked here; they carry PixelDoll's hashed cells, and this
		// warning targets externally produced PixelLab art.
		if (standingCells.some(detectCompressedPalette)) {
			warnings.push(
				'The standing artwork looks compressed or resampled: many of its colors appear only once. It is kept as it is: items made from it are harder to cut out, recolor and line up. Import the original art if you can.'
			);
			warningKeys.push(message('import.warning.compressedBase'));
		}
		// PixelLab draws standing feet about 1 px above its canvas edge and a walk steps lower, so the frame adds room for moves
		// (lib/rig/reframe.ts roomFrame), centered as PixelLab centers its own larger animation canvases.
		const room = standingRoom(
				standingCells.map((im) => normalize(im, char, char, ALPHA_THRESHOLD, char).img),
				char
			),
			roomy = room ? roomFrame(char, room) : char,
			centered = roomy > frame && fits(roomy);
		if (centered) frame = roomy;
		else if (roomy > frame) {
			warnings.push(
				'Room for moves was not added because this character has too many image pixels. Use Frame size after importing to add it.'
			);
			warningKeys.push(message('import.warning.noRoom'));
		}
		const images = new Map<string, Img>(),
			importedPaths = new Map<string, Sha256>(),
			cells: NonNullable<Manifest['items'][number]['layers'][number]['cells']> = {};
		let semi = 0;
		// Where each source landed. A paper-doll move frame states where the standing view sits on its canvas, so it lands
		// relative to that view instead of centered by size, which can differ by a pixel.
		const placedAt = new Map<string, readonly [number, number]>();
		const movedAt = (path: string) => {
			const offset = paperDoll?.canvas.get(path);
			const standing = offset && placedAt.get(offset.standing ?? `rotations/${offset.dir}.png`);
			return standing && ([standing[0] - offset.dx, standing[1] - offset.dy] as const);
		};
		// A move frame whose art reaches past the cell (PixelLab grows move canvases past its 256 px characters) leaves that
		// direction out; PixelLab's own tools stop at 256 px, so a larger cell could not be dressed or animated.
		const oversized = new Set<string>();
		/** Null for an empty or oversized animation frame, which leaves its direction out; such a standing view stops the
		 *  import. */
		const put = async (path: string, animation = false) => {
			const cached = importedPaths.get(path);
			if (cached) return cached;
			const im = await decode(path),
				n = normalize(im, frame, frame, ALPHA_THRESHOLD, centered ? frame : char, 0, movedAt(path));
			placedAt.set(path, n.offset);
			decoded.delete(path); // importedPaths keeps the result; the source need not stay in memory
			if (n.cutPx && animation) {
				oversized.add(path);
				return null;
			}
			if (n.cutPx)
				throw new LocalizedError(
					`${path} would lose ${n.cutPx} visible pixels in a ${frame} px cell. Import a smaller character; artwork is never rescaled.`,
					'import.error.cutPixels',
					{ path, cut: n.cutPx, frame }
				);
			if (!hasPixels(n.img)) {
				if (animation) return null;
				throw new LocalizedError(`${path} is an empty frame.`, 'import.error.emptyFrame', { path });
			}
			semi += n.semiAlpha;
			const h = await cellHash(n.img);
			images.set(h, n.img);
			importedPaths.set(path, h);
			return h;
		};
		const name = projectName ?? meta.name ?? meta.character?.name ?? 'Imported character',
			prompt = meta.prompt ?? meta.character?.prompt ?? name;
		// For a multi-state ZIP, meta.character now describes the selected standing artwork.
		const managedId = [stateId, meta.character?.id, meta.id].find(isCharacterId);
		const standing = async (path: string) => (await put(path))!;
		const restId = DEFAULT_MOVE;
		// Every cell each source frame landed on, so a paper-doll layer drawn on it lands on each of them: clips that share
		// a picture (a move reusing a standing view, a pose, or the same frames listed twice) all wear its gear.
		const sourceCells = new Map<string, SourceCell[]>();
		const landed = (path: string, cell: SourceCell) => {
			const at = sourceCells.get(path) ?? [];
			if (!at.some((c) => c.move === cell.move && c.dir === cell.dir && c.index === cell.index))
				at.push(cell);
			sourceCells.set(path, at);
		};
		cells[restId] = {};
		const artOffset: NonNullable<Manifest['rig']['artOffset']> = {};
		for (const r of rotations) {
			cells[restId][r.dir] = [await standing(r.path)];
			landed(r.path, { move: restId, dir: r.dir, index: 0, length: 1 });
			if (managedId) {
				// Managed motion is centered on the PixelLab canvas. Keep the vertical padding applied to Standing.
				const rows = placedAt.get(r.path)![1] - Math.floor((frame - frameSize(r.path).h) / 2);
				if (rows) artOffset[r.dir] = rows;
			}
		}
		const animations: Manifest['rig']['animations'] = [
			{ id: restId, cells: 1, loop: true, frames: playlist(1, 150) }
		];
		const slug = (value: string) =>
			value
				.toLowerCase()
				.replace(/[^a-z0-9_-]+/g, '-')
				.replace(/^[^a-z0-9]+|[-_]+$/g, '') || 'move';
		// A move only a state's equipment export has is framed against that state's standing view, which is placed here even
		// when the state's pose itself is not imported.
		for (const { standing: path } of paperDoll?.canvas.values() ?? [])
			if (path && !placedAt.has(path) && files.has(path))
				placedAt.set(
					path,
					normalize(await decode(path), frame, frame, ALPHA_THRESHOLD, centered ? frame : char, 0)
						.offset
				);
		for (const move of groups) {
			let id = slug(move.name);
			if (move.sibling && animations.some((a) => a.id === id))
				id = `${slug(move.state ?? 'state')}-${id}`;
			while (animations.some((a) => a.id === id)) id += '-copy';
			cells[id] = {};
			for (const [dir, frames] of move.dirs) {
				const row: Sha256[] = [];
				for (const source of frames) {
					const hash = await put(source.path, true);
					if (!hash) break;
					row.push(hash);
				}
				if (row.length === frames.length) {
					cells[id][dir] = row;
					for (const [index, { path }] of frames.entries())
						landed(path, { move: id, dir, index, length: frames.length });
				} else
					leaveOut(
						move.name,
						dir,
						false,
						frames.some(({ path }) => oversized.has(path))
					);
			}
			if (!Object.keys(cells[id]).length) {
				delete cells[id];
				continue;
			}
			animations.push({ id, cells: move.count, loop: true, frames: playlist(move.count, 100) });
		}
		for (const pose of poses) {
			let id = stateClipId(slug(pose.name).slice(0, 45));
			const name = stateClipName(id);
			while (animations.some((animation) => animation.id === id)) id += '-copy';
			cells[id] = {};
			for (const { dir, path } of pose.rotations) {
				cells[id][dir] = [await standing(path)];
				// That state's equipment, when PixelLab drew it, shows on its pose too.
				landed(path, { move: id, dir, index: 0, length: 1 });
			}
			animations.push({
				id,
				kind: 'state',
				cells: 1,
				loop: false,
				frames: playlist(1, 150),
				...(name && { name })
			});
		}
		const rest = images.get(cells[restId][directions[0]]![0]!)!;
		const camera = meta.view ?? meta.character?.view;
		// PixelLab's oblique projection is drawn art PixelDoll keeps as is; its own calls only take the three v3 cameras, and
		// PixelLab's character ZIP already labels an oblique character high top-down.
		if (camera === 'oblique') {
			warnings.push(
				'PixelLab drew this character in oblique view. Its artwork is kept as is; new items and moves use the high top-down camera, so check how they line up.'
			);
			warningKeys.push(message('import.warning.obliqueView'));
		}
		// PixelLab's Equipment spritesheets ZIP does not name its camera: leave it unknown rather than guess, so the body still
		// matches the same character imported with its camera, and whatever reads it chooses its own default.
		const view = !camera
				? paperDoll
					? undefined
					: 'low top-down'
				: camera === 'oblique'
					? 'high top-down'
					: camera,
			template =
				meta.template_id ?? meta.character?.template_id ?? unnamedTemplate(paperDoll?.variants);
		const rig: Manifest['rig'] = {
			cell: { w: frame, h: frame },
			pivot: pivotOf(rest),
			directions: directions.map((id) => ({ id })),
			animations,
			baseItem: 'base',
			baseHash: 'sha256:' as Sha256,
			...(view && { view }),
			...(Object.keys(artOffset).length && { artOffset }),
			template
		};
		const hashes: Record<string, Sha256> = {};
		const empty = await cellHash(makeImg(frame, frame));
		for (const a of animations)
			for (const d of directions)
				for (let i = 0; i < a.cells; i++)
					hashes[`${a.id}/${d}/${i}`] = cells[a.id][d]?.[i] ?? empty;
		rig.baseHash = await baseHashOf(rig, hashes);
		// A layer is placed exactly like the base frame it was drawn on; a frame whose layer canvas differs cannot line up and
		// is left out of that item alone.
		const placedLayers = new Map<string, Sha256 | null>();
		const variants = (paperDoll?.variants ?? []).flatMap((variant) => {
			const drawn = [...variant.layers].filter(([base]) => sourceCells.has(base));
			const layers = new Map(
				drawn.filter(([base, layer]) => {
					const a = pngSize(required(files, base)),
						b = pngSize(required(files, layer));
					return !!a && !!b && a.w === b.w && a.h === b.h;
				})
			);
			if (layers.size < drawn.length) {
				warnings.push(
					`Some frames of “${variant.name}” were left out: they do not fit the character's frames.`
				);
				warningKeys.push(message('import.warning.paperDollLayers', { item: variant.name }));
			}
			return layers.size ? [{ ...variant, layers }] : [];
		});
		// A frame of an item that cannot be kept (a damaged picture, or art past the cell) is left out, like a mismatched
		// layer.
		const dropItemFrame = (variant: PaperDollVariant, base: string) => {
			variant.layers.delete(base);
			const text = `Some frames of “${variant.name}” were left out: they do not fit the character's frames.`;
			if (!warnings.includes(text)) {
				warnings.push(text);
				warningKeys.push(message('import.warning.paperDollLayers', { item: variant.name }));
			}
		};
		for (const variant of variants)
			for (const [base, layer] of variant.layers) {
				if (placedLayers.has(layer)) continue;
				let picture: Img;
				try {
					picture = await image(required(files, layer));
				} catch {
					dropItemFrame(variant, base);
					continue;
				}
				const n = normalize(
					picture,
					frame,
					frame,
					ALPHA_THRESHOLD,
					centered ? frame : char,
					0,
					placedAt.get(base)
				);
				if (n.cutPx) {
					dropItemFrame(variant, base);
					continue;
				}
				semi += n.semiAlpha;
				const h = hasPixels(n.img) ? await cellHash(n.img) : null;
				if (h) images.set(h, n.img);
				placedLayers.set(layer, h);
			}
		const worn =
			paperDoll &&
			(await wornVariants(paperDoll, variants, (path) => image(required(files, path))));
		const starting = humanoidBody(rig) ? [] : animalSlots(rig);
		const equipment = paperDollItems(
			variants,
			sourceCells,
			placedLayers,
			rig.baseHash,
			worn,
			starting
		);
		const manifest: Manifest = {
			format: CURRENT_FORMAT,
			app: 'PixelDoll 0.1.0',
			name,
			rig,
			materials: [],
			slots: [
				{ id: 'body', z: 10, class: 'base', required: true },
				...[
					...equipment.slots,
					...starting.filter(({ id }) => !equipment.slots.some((slot) => slot.id === id))
				].sort((a, b) => a.z - b.z)
			],
			items: [
				{
					id: 'base',
					name: 'Base body',
					slot: 'body',
					status: 'accepted',
					mirror: 'generate',
					materials: [],
					prompt,
					baseHash: rig.baseHash,
					layers: [{ id: 'main', role: 'fg', z: 10, cells }],
					provenance: []
				},
				...equipment.items
			],
			// A paper doll opens wearing its PixelLab outfit, one variant per slot; the bare base stays one choice away.
			presets: equipment.items.length
				? [
						{
							id: 'default',
							name: 'Outfit',
							items: { body: 'base', ...equipment.outfit },
							variants: {}
						},
						{ id: 'base', name: 'Base', items: { body: 'base' }, variants: {} }
					]
				: [{ id: 'default', name: 'Base', items: { body: 'base' }, variants: {} }]
		};
		const columns = paperDoll?.outfitSheet && sheetColumns(paperDoll.outfitSheet, paperDoll.views);
		if (paperDoll?.outfitSheet && columns && equipment.items.length) {
			const { size } = paperDoll,
				sheet = await image(required(files, paperDoll.outfitSheet));
			if (sheet.w === size.width * columns.length && sheet.h === size.height) {
				// The worn sheet's cells are standing views, so they land where the standing views did.
				const worn = new Map(
					columns.map((dir, index) => {
						const cell = makeImg(size.width, size.height);
						for (let y = 0; y < size.height; y++)
							cell.data.set(
								sheet.data.subarray(
									(y * sheet.w + index * size.width) * 4,
									(y * sheet.w + (index + 1) * size.width) * 4
								),
								y * size.width * 4
							);
						return [
							dir,
							normalize(cell, frame, frame, ALPHA_THRESHOLD, centered ? frame : char).img
						];
					})
				);
				untuckFromSheet({ manifest, images }, worn);
			}
		}
		return {
			format: 'pixellab',
			project: { manifest, images },
			extra: managedId ? { character: { id: managedId, looks: prompt, verifyStanding: true } } : {},
			states,
			stateId,
			warnings: [
				...warnings,
				...(semi ? ['Partially transparent edges were converted to pixel-art transparency.'] : [])
			],
			warningKeys: [...warningKeys, ...(semi ? [message('import.warning.semiAlpha')] : [])]
		};
	} catch (error) {
		const english = (error as Error).message;
		const translation =
			error instanceof LocalizedError
				? error.translation
				: message('import.error.detail', { detail: english });
		throw new CharacterImportError(
			english,
			translation.key,
			translation.vars,
			states,
			stateId ?? states?.[0]?.id
		);
	}
}
/** Keep the requested Wardrobe entries, their valid variants, and the body, preserving import metadata. */
export async function scopeImportedItems(
	imported: ImportedCharacter,
	itemIds: readonly string[]
): Promise<ImportedCharacter | undefined> {
	const source = imported.project;
	const kept = new Set([source.manifest.rig.baseItem, ...itemIds]);
	const removed = new Set(
		source.manifest.items
			.filter((item) =>
				item.variantOf
					? !kept.has(item.variantOf) || variantCovers(item).some((id) => !kept.has(id))
					: !kept.has(item.id)
			)
			.map(({ id }) => id)
	);
	if (!removed.size) return imported;
	const retained = new Set(
		source.manifest.items.filter(({ id }) => !removed.has(id)).map(({ id }) => id)
	);
	const extra = { ...imported.extra };
	if (extra.bodyFitting) {
		extra.bodyFitting = await scopeBodyFitting(extra.bodyFitting, source, retained);
		if (!extra.bodyFitting) return;
	}
	const manifest = structuredClone(source.manifest);
	detachExportPalettes(manifest, retained, { preserveEmpty: true });
	removeManifestItems(manifest, removed);
	const hashes = blobReferences([manifest, extra]);
	const images = new Map([...source.images].filter(([hash]) => hashes.has(hash.slice(7))));
	const project = { manifest, images };
	if (validate(project).length) return;
	return { ...imported, project, extra };
}

export async function saveImportedCharacter(
	imported: ImportedCharacter,
	name: string,
	beforeCommit?: () => void,
	replay?: { key: string; fingerprint: string; review: unknown }
): Promise<string> {
	if (!name.trim() || name.trim().length > 60)
		throw new LocalizedError(
			'Enter a character name of 1–60 characters.',
			'import.error.nameLength'
		);
	const manifest = structuredClone(imported.project.manifest);
	manifest.name = name.trim();
	const id = `rig-${crypto.randomUUID()}`; // Always a new copy; never overwrite another character with the same body.
	delete manifest.exportId;
	const extra = { ...imported.extra };
	if (extra.standingRevisions)
		extra.standingRevisions = rebindStandingRevisions(extra.standingRevisions, id);
	const blobs = new Map<string, Blob>();
	for (const [h, im] of imported.project.images)
		blobs.set(
			h.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	const rec: StoredProject = {
		id,
		savedAt: new Date().toISOString(),
		manifest,
		...extra,
		origin: 'studio'
	};
	const receipt = replay && {
		key: replay.key,
		value: { fingerprint: replay.fingerprint, characterId: id, review: replay.review }
	};
	await db.putCharacter(id, rec, blobs, undefined, beforeCommit, receipt);
	db.askPersist();
	return id;
}
