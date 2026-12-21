// Making things by hand: every New sheet that generates (item, move, State, character) and Try on can open Pixiful as a
// drawing surface instead (DrawingEditor.svelte). An imported picture opens there too, already placed, so it can be lined
// up first. Nothing exists until the surface saves; Close leaves the character as it was. Saving goes through the same free
// paths as imports: an item is published like an imported one, a move or State through the same-body move import, a
// character through the character import's preview.
import { tick } from 'svelte';
import { intl } from 'whisper-i18n';
import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
import { composeCell } from '../lib/compose/compose.ts';
import { followView } from '../lib/compose/follow.ts';
import { makeImg, type Img } from '../lib/image/png.ts';
import { lazy } from '../lib/lazy.ts';
import { errorMessage, LocalizedError, message, type Message } from '../lib/message.ts';
import { DEFAULT_MOVE, DIRECTIONS, type DirectionName, type RigDirection } from '../lib/rig/rig.ts';
import {
	drawingFits,
	drawnFacings,
	extractItemPixels,
	hasStanding,
	noLongerFits,
	savedLookSelection,
	standingArt,
	type SavedLookArtwork
} from '../lib/handmade/item.ts';
import { placeImage } from '../lib/handmade/place.ts';
import { hasPixels } from '../lib/rig/normalize.ts';
import { placeArtFacings, readArtFile, standingImageArchive } from './artFile.ts';
import type { DrawnClip } from '../lib/handmade/clip.ts';
import * as db from '../lib/store/db.ts';
import type { Item, Project } from '../lib/store/manifest.ts';
import { loadProject, type StoredProject } from '../lib/store/project.ts';
import { clipNameId } from './clipName.ts';
import { displayDirection } from './displayDirection.ts';
import { displayMove } from './displayMove.ts';
import { planZipMoves } from './moveImporter.svelte.ts';
import {
	bodyTemplate,
	bodyTypeOf,
	facingErrors,
	facingOf,
	PRESETS,
	validBodySize,
	type CharacterDraft
} from './characterConfig.ts';
import { openingTrigger, restoreTrigger } from './experience/focus.ts';
import { experience } from './experience/state.svelte.ts';
import { itemNameFrom } from './model.ts';
import { characterDraftWithDefaults, openingCreationSettings } from './creationSettings.ts';
import {
	addHandItem,
	doc,
	flushSave,
	importMoves,
	isDemo,
	leaveCreation,
	moveImportBlocked,
	moveImportHeld,
	store,
	toast,
	ui
} from './state.svelte.ts';

/** One layer of the drawing, per facing and frame: its starting pixels (undefined: empty). */
export interface DrawingLayer {
	name: string;
	/** Lines to draw by, not art: their colors stay out of the palette, which is then Pixiful's own. */
	guide?: boolean;
	image: (facing: DirectionName, frame: number) => Img | undefined;
}
export interface DrawingRequest {
	/** What is being made: the dialog's name and the document title. */
	title: string;
	/** Save's name, saying what saving makes ("Add Hat"). */
	saveLabel: string;
	/** Shown until the first stroke: what to draw and what Save does. */
	hint: string;
	/** Shown with the hint, also for an imported picture: what the result cannot do. */
	notice?: string;
	width: number;
	height: number;
	/** The facings drawn, in order; the timeline names each. */
	facings: readonly DirectionName[];
	/** The facing it opens on. */
	facing: DirectionName;
	/** Frames per facing. */
	frames: number;
	/** A move's frame count can change while drawing. */
	framesRange?: { min: number; max: number };
	frameMs: number;
	/** The pixels saved. */
	art: DrawingLayer;
	/** Shown under the art and never saved: the character to draw on, or guides. */
	under?: DrawingLayer;
	/** Opened on an imported picture, which counts as unsaved work. */
	imported?: boolean;
	/** The art is a mask. Return the same isolated artwork for preview and save. */
	extract?: (facing: DirectionName, mask: Img) => Img;
	/** Makes the thing from the art layer, per facing and frame. A thrown error keeps the surface open and shows why. */
	save(art: ReadonlyMap<DirectionName, Img[]>): Promise<void>;
}

export const drawing = $state<{ request?: DrawingRequest }>({});
let openedFrom: typeof ui.sheet = null;
// The creation screen it was opened from, under that sheet if one was open over it.
let openedCreation: typeof experience.creation = null;
let trigger: HTMLElement | null = null;
/** How many frames a drawn move can have. */

/** Opens over the sheet or creation screen it was asked from, which stays as it was: its form, or its Import page. */
function openDrawing(request: DrawingRequest, opener = openingTrigger()) {
	openedFrom = ui.sheet;
	openedCreation = experience.creation;
	trigger = opener;
	ui.drawing = true;
	drawing.request = request;
}

/** Saved: the surface closes with the sheet and creation screen it was opened from, onto the result. Closed without
 *  saving: back to them. */
export function closeDrawing(saved: boolean) {
	drawing.request = undefined;
	ui.drawing = false;
	if (saved && openedFrom && ui.sheet === openedFrom) ui.sheet = null;
	if (saved && openedCreation && experience.creation === openedCreation && !ui.sheet)
		leaveCreation();
	const back = trigger;
	openedFrom = trigger = null;
	openedCreation = null;
	if (!saved && back) void tick().then(() => restoreTrigger(back));
}

let launches = 0;
interface Launch {
	/** Still wanted: reading a picture takes a moment, in which its sheet can close, the character change, or another
	 *  picture be chosen. Never over an open drawing, which it would replace. */
	wanted: () => boolean;
	/** What focus returns to when the drawing closes, whatever is pressed while the picture is read. */
	trigger: HTMLElement | null;
}
/** `open`: whether what asked is still open, for one a sheet change does not show (Try on's New previews). */
function launching(open: () => boolean): Launch {
	const launch = ++launches,
		projectId = doc.id,
		sheet = ui.sheet,
		creation = experience.creation;
	return {
		wanted: () =>
			launch === launches &&
			!drawing.request &&
			!doc.loading &&
			doc.id === projectId &&
			ui.sheet === sheet &&
			experience.creation === creation &&
			open(),
		trigger: openingTrigger()
	};
}
/** Drops a picture still being read: its Import page or creation screen was left. */
export function cancelLaunch() {
	launches++;
}

/** Refuses Save after the Standing artwork changes. For a freehand drawing, a second Save can keep it if it still fits.
 *  A saved look uses pixels from the original pose. The write compares the Standing art again to catch a concurrent edit. */
function basisCheck(projectId: string, manifest: StoredProject['manifest'], fromLook = false) {
	let basis = standingArt(manifest);
	return async () => {
		await flushSave();
		const saved = await db.get<StoredProject>('projects', projectId);
		if (!saved) throw new LocalizedError('This character was removed.', 'drawing.error.removed');
		if (!drawingFits(manifest, saved.manifest)) throw noLongerFits();
		const now = standingArt(saved.manifest);
		if (now === basis) return now;
		if (fromLook)
			throw new LocalizedError(
				'The Standing artwork changed. Close the editor and use artwork aligned to the current Standing pose.',
				'drawing.error.lookSourceChanged'
			);
		basis = now;
		throw characterChanged();
	};
}
const characterChanged = () =>
	new LocalizedError(
		'This character changed while you were drawing, so nothing was added. Save again to add it.',
		'drawing.error.changed'
	);

/** The open character's facing shown now, as the facing it is drawn in (a mirrored one is drawn as its source). */
function shownFacing(facings: readonly DirectionName[]) {
	const rig = store.project?.manifest.rig;
	const source = rig?.directions.find(({ id }) => id === ui.dir)?.mirrorOf ?? ui.dir;
	return facings.includes(source) ? source : facings[0];
}

/** A picture that cannot be read or placed says why, and nothing opens. One no longer wanted says nothing. */
async function opening(open: (launch: Launch) => Promise<void>, still = () => true) {
	const launch = launching(still);
	try {
		await open(launch);
	} catch (error) {
		if (launch.wanted()) toast(errorMessage(error), { tone: 'danger', error });
	}
}

/** The open character to draw on: one of the user's own, with a Standing pose. */
function drawable() {
	const project = store.project;
	if (!project || doc.loading || isDemo() || !hasStanding(project.manifest)) return;
	const facings = drawnFacings(project.manifest);
	return facings.length ? { project, projectId: doc.id, facings } : undefined;
}
export const canDraw = () => !!drawable();

function openCharacter() {
	const open = drawable();
	if (!open)
		throw new LocalizedError(
			'Open one of your characters with a Standing pose to draw on first.',
			'drawing.error.noCharacter'
		);
	return open;
}

/** Draw an item for `slot` on the open character, or line up an imported picture of one. */
export const drawItem = (
	slot: string,
	name: string,
	files: readonly File[] = [],
	still?: () => boolean
) => opening((launch) => openItemDrawing(launch, slot, name, { mode: 'draw', files }), still);

export const extractItem = (slot: string, name: string, files: readonly File[]) =>
	opening((launch) => openItemDrawing(launch, slot, name, { mode: 'extract', files }));

export const extractSavedLook = (
	slot: string,
	name: string,
	source: SavedLookArtwork,
	trigger: HTMLElement | null,
	onSaved: () => void
) =>
	opening((launch) =>
		openItemDrawing({ ...launch, trigger }, slot, name, { mode: 'look', ...source, onSaved })
	);

async function openItemDrawing(
	launch: Launch,
	slot: string,
	name: string,
	source:
		| { mode: 'draw' | 'extract'; files: readonly File[] }
		| ({ mode: 'look'; onSaved: () => void } & SavedLookArtwork)
) {
	const { project, projectId, facings } = openCharacter();
	const { cell } = project.manifest.rig;
	const shown = shownFacing(facings);
	const extracting = source.mode !== 'draw';
	if (source.mode === 'look' && !facings.includes(source.facing)) throw noLongerFits();
	const size = source.mode === 'look' ? source.frame : cell;
	const placed =
		source.mode === 'look'
			? new Map([[source.facing, source.guide]])
			: await placeArtFacings(source.files, facings, shown, cell, extracting ? 'exact' : 'center');
	if (!launch.wanted()) return;
	const checkBasis = basisCheck(projectId, project.manifest, source.mode === 'look');
	const facing = placed.has(shown) ? shown : (placed.keys().next().value ?? shown);
	// The character as dressed now, without what this slot wears, which the new item takes the place of.
	const outfit = { ...doc.items, [slot]: null };
	openDrawing(
		{
			title: t(extracting ? 'drawing.extractTitle' : 'drawing.itemTitle', { name }),
			saveLabel: t('drawing.add', { name }),
			hint: extracting ? t('drawing.extractHint') : t('drawing.itemHint', { name }),
			width: size.w,
			height: size.h,
			facings: extracting ? facings.filter((at) => placed.has(at)) : facings,
			facing,
			frames: 1,
			frameMs: 100,
			art: extracting
				? { name: t('drawing.itemMask'), image: () => undefined }
				: { name, image: (at) => placed.get(at) },
			under: extracting
				? {
						name: t(source.mode === 'look' ? 'studio.titleItem' : 'drawing.character'),
						guide: true,
						image: (at) => placed.get(at)
					}
				: {
						name: t('drawing.character'),
						image: (at) => composeCell(project, outfit, DEFAULT_MOVE, at, 0)
					},
			imported: !extracting && placed.size > 0,
			extract: extracting ? (at, mask) => extractItemPixels(placed.get(at), mask) : undefined,
			async save(art) {
				if (extracting && ![...art.values()].some(([image]) => hasPixels(image)))
					throw new LocalizedError('Paint over some item pixels first.', 'drawing.error.emptyMask');
				const views = extracting
					? new Map(facings.map((at) => [at, art.get(at) ?? [makeImg(size.w, size.h)]]))
					: art;
				const itemArt =
					source.mode === 'look'
						? savedLookSelection(source, views.get(source.facing)![0])
						: { art: new Map([...views].map(([at, [image]]) => [at, image])) };
				const standing = await checkBasis();
				const { item, notes, worn } = await addHandItem(
					projectId,
					{ name, slot, ...itemArt },
					standing
				);
				if (worn && source.mode === 'look') source.onSaved();
				toast(
					[
						message(worn ? 'drawing.itemAdded' : 'itemDrafts.added', { name: item.name }),
						...notes,
						...itemGaps(item, views, worn)
					],
					{ tone: 'success' }
				);
			}
		},
		launch.trigger
	);
}

/** Whether any move shows an item, from its own frames or following a joint there. True without moves. */
function showsInMoves(project: Project, itemId: string) {
	const { rig, items } = followView(project).manifest;
	const moves = rig.animations.filter(({ id, kind }) => id !== DEFAULT_MOVE && kind !== 'state');
	const layers = items.find(({ id }) => id === itemId)?.layers ?? [];
	return (
		!moves.length ||
		moves.some(({ id }) =>
			layers.some(({ cells }) =>
				Object.values(cells?.[id] ?? {}).some((row) => row?.some((cell) => cell))
			)
		)
	);
}

/** Where a new item does not show: facings left blank, and moves when none can carry it, judged on the character in view
 *  (`shown`) only. */
function itemGaps(item: Item, art: ReadonlyMap<DirectionName, Img[]>, shown: boolean): Message[] {
	const gaps: Message[] = [];
	const blank = [...art].flatMap(([at, [image]]) =>
		hasPixels(image) ? [] : [displayDirection(at)]
	);
	if (blank.length)
		gaps.push(
			message('drawing.blankFacings', {
				facings: intl('ListFormat', undefined, getLocale()).format(blank)
			})
		);
	if (shown && store.project && !showsInMoves(store.project, item.id))
		gaps.push(message('drawing.standingOnly'));
	return gaps;
}

/** What to call art brought in: its own name from PixelLab (`given`, empty when it has none), else its file's, unless that
 *  only says which way it faces. */
export function artName(files: readonly File[], given?: string) {
	if (given !== undefined) return itemNameFrom(given);
	if (files.length !== 1) return '';
	const words = files[0].name.replace(/\.[^.]+$/, '').replace(/[\s_-]+/g, ' ');
	const facing = words.toLowerCase().replace(' ', '-') as DirectionName;
	return DIRECTIONS.includes(facing) ? '' : itemNameFrom(words);
}

/** Draw a move or State on the open character, starting every frame from Standing, or line up imported frames of one. */
export const drawClip = (kind: DrawnClip['kind'], name: string, files: readonly File[] = []) =>
	opening((launch) => openClipDrawing(launch, kind, name, files));
async function openClipDrawing(
	launch: Launch,
	kind: DrawnClip['kind'],
	name: string,
	files: readonly File[]
) {
	const { project, projectId, facings } = openCharacter();
	const clipId = clipNameId(name) || kind;
	// What would refuse the Save says so now, before anything is drawn that could then only be discarded.
	const blocked = moveImportBlocked(projectId);
	if (blocked) throw blocked;
	const saved = await db.get<StoredProject>('projects', projectId);
	const held = saved && moveImportHeld(saved);
	if (held) throw held;
	const { rig } = project.manifest;
	const body = project.manifest.items.find(({ id }) => id === rig.baseItem)?.layers[0];
	const standing = (at: DirectionName) => {
		const hash = body?.cells?.[DEFAULT_MOVE]?.[at]?.[0];
		return hash ? project.images.get(hash) : undefined;
	};
	const facing = shownFacing(facings);
	if (kind === 'state' && files.length > 1)
		throw new LocalizedError('Choose one image.', 'drawing.error.oneImage');
	const { DRAWN_MOVE_FRAMES, drawnFrameMs, changedFacings } = await lazy(
		() => import('../lib/handmade/clip.ts')
	);
	if (files.length > DRAWN_MOVE_FRAMES.max)
		throw new LocalizedError(
			`Choose up to ${DRAWN_MOVE_FRAMES.max} images, one for each frame.`,
			'drawing.error.tooManyFrames',
			{ n: formatNumber(DRAWN_MOVE_FRAMES.max) }
		);
	// Frames in name order: walk-2.png before walk-10.png.
	const ordered = [...files].sort((a, b) =>
		a.name.localeCompare(b.name, undefined, { numeric: true })
	);
	const placed: Img[] = [];
	// One at a time: a full-size picture each would fill the tab's memory.
	for (const file of ordered)
		placed.push(placeImage(await readArtFile(file), rig.cell.w, rig.cell.h, 'floor'));
	if (!launch.wanted()) return;
	const checkBasis = basisCheck(projectId, project.manifest);
	const frames = placed.length || (kind === 'state' ? 1 : 4);
	openDrawing(
		{
			title: t(kind === 'state' ? 'drawing.stateTitle' : 'drawing.moveTitle', { name }),
			saveLabel: t('drawing.add', { name }),
			hint: t(kind === 'state' ? 'drawing.stateHint' : 'drawing.moveHint'),
			// Pure translations can reuse Standing joints. Drawing never buys new measurements.
			notice: t('drawing.noJoints'),
			width: rig.cell.w,
			height: rig.cell.h,
			facings,
			facing,
			frames,
			...(kind === 'move' ? { framesRange: DRAWN_MOVE_FRAMES } : {}),
			frameMs: drawnFrameMs(kind, clipId),
			art: {
				name,
				image: (at, frame) => (at === facing && placed[frame]) || standing(at)
			},
			imported: placed.length > 0,
			async save(art) {
				const kept = changedFacings(art, standing);
				if (!kept.size)
					throw new LocalizedError(
						'Change the drawing in at least one facing first.',
						'drawing.error.unchanged'
					);
				const basis = await checkBasis();
				const id = await addDrawnClip(projectId, { id: clipId, name, kind, frames: kept }, basis);
				const shown = doc.id === projectId;
				if (shown) ui.anim = id;
				toast(
					message('moveImport.imported', {
						// Another character in view does not have it: the name it was saved with.
						names: shown ? displayMove(id, store.project?.manifest.rig.animations ?? []) : name
					}),
					{ tone: 'success' }
				);
			}
		},
		launch.trigger
	);
}

/** Adds a drawn clip through the same-body move import, onto the character as saved now. Returns its id there. */
async function addDrawnClip(projectId: string, clip: DrawnClip, basis: string) {
	const { withDrawnClip } = await lazy(() => import('../lib/handmade/clip.ts'));
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const drawn = await withDrawnClip(rec, project.images, clip);
	const { plan, rec: planned } = await planZipMoves(projectId, drawn);
	// The plan reads the character again and leaves out facings it no longer draws.
	if (!drawingFits(rec.manifest, planned.manifest)) throw noLongerFits();
	if (standingArt(planned.manifest) !== basis) throw characterChanged();
	const row = plan.rows.find(
		({ id, action }) => id === drawn.clipId && (action === 'add' || action === 'copy')
	);
	if (!plan.fit.same || !row) throw characterChanged();
	const [added] = await importMoves(projectId, plan, [row.id], planned);
	return added.id;
}

/** Use the open form's choices, with its saved settings as a fallback for invalid sizes or facings. */
function drawnCharacter(draft: CharacterDraft) {
	const settings = characterDraftWithDefaults(openingCreationSettings('characters'));
	const faced = facingErrors(facingOf(draft)).length ? settings : draft;
	const { bodyType } = bodyTypeOf(draft);
	return {
		name: draft.name.trim() || t('drawing.characterName'),
		size: validBodySize(draft.body, draft.model) ? draft.body! : settings.body!,
		directions: facingOf(faced),
		view: PRESETS.some(({ view }) => view === faced.view) ? faced.view : settings.view,
		// The import reads no template as a mannequin, so only another body is named.
		template: bodyType && bodyTemplate(bodyType)
	};
}

/** A new character drawn by hand, sized and faced by the New character form, then reviewed and
 *  named in the character import before it is saved. */
export function drawNewCharacter(draft: CharacterDraft) {
	const { name, size, directions, view, template } = drawnCharacter(draft);
	const problem = facingErrors(directions)[0];
	if (problem) {
		toast(errorMessage(problem), { tone: 'danger', error: problem });
		return;
	}
	const facings = directions.filter(({ mirrorOf }) => !mirrorOf).map(({ id }) => id);
	const guide = characterGuide(size);
	openDrawing({
		title: t('drawing.characterTitle', { name }),
		saveLabel: t('drawing.review'),
		hint: t('drawing.characterHint'),
		width: size,
		height: size,
		facings,
		facing: facings.includes('south') ? 'south' : facings[0],
		frames: 1,
		frameMs: 100,
		art: { name, image: () => undefined },
		under: { name: t('drawing.guides'), image: () => guide, guide: true },
		async save(art) {
			const { standingArchive } = await lazy(() => import('../lib/handmade/character.ts'));
			const views = new Map(
				[...art].flatMap(([at, [image]]) => (hasPixels(image) ? [[at, image] as const] : []))
			);
			const bytes = await standingArchive(name, views, view, template);
			openCharacterImport(
				[new File([bytes as Uint8Array<ArrayBuffer>], `${name}.zip`, { type: 'application/zip' })],
				directions.filter(({ id, mirrorOf }) => views.has(mirrorOf ?? id))
			);
		}
	});
}

/** A faint center line and floor (the bottom row, where the feet stand), so every facing stands in the same place. */
function characterGuide(size: number): Img {
	const image: Img = { w: size, h: size, data: new Uint8ClampedArray(size * size * 4) };
	const mark = (x: number, y: number) => image.data.set([128, 128, 128, 96], (y * size + x) * 4);
	const floor = size - 1;
	for (let x = 0; x < size; x++) mark(x, floor);
	for (let y = 0; y < floor; y += 2) mark(Math.floor(size / 2), y);
	return image;
}

let characterImport: { files: File[]; directions?: RigDirection[] } | undefined;
/** Opens the character import on these files, choosing these facings when they fit. */
export function openCharacterImport(files: File[], directions?: RigDirection[]) {
	characterImport = { files, directions };
	openedFrom = null;
	ui.sheet = 'importZip';
}
/** The files the character import was opened with, once. */
export function takeCharacterImport() {
	const taken = characterImport;
	characterImport = undefined;
	return taken;
}

/** A character ZIP from plain pictures of it, one per facing: named after it ("east.png"), or a single South one. */
export function imageCharacterZip(files: readonly File[]): Promise<Uint8Array> {
	const stem = files.length === 1 ? files[0].name.replace(/\.[^.]*$/, '').trim() : '';
	return standingImageArchive(files, stem || t('drawing.characterName'));
}
