// Free frame, pixel and rig editing: Adjust frame, Directions, Fix frames (PNG round trip), the image editor's pixels,
// Move and Joints tools, and the body-fit review. Each tool calls the Studio function its control uses, so every change is
// one step that undo reverses. A write names the revision its read returned and is refused when the frames changed since.
import { downloadFilename } from '../../lib/export/download-filename.ts';
import { layerFrame } from '../../lib/compose/compose.ts';
import { fromHex, toHex } from '../../lib/dress/palette.ts';
import { bodyEditorFrame } from '../../lib/frames/body-editor.ts';
import { boundCarriedFit, unresolvedFittingScopes } from '../../lib/frames/body-fit-record.ts';
import { prepareBodyFittingReviewPreview } from '../../lib/frames/body-fitting-review-preview.ts';
import { equipmentFrame, frameLayers, withCarriedEditorArtwork } from '../../lib/frames/editor.ts';
import { editedCount } from '../../lib/frames/fix.ts';
import { cleansExtraParts } from '../../lib/items/extra-parts.ts';
import { applyJointPositions } from '../../lib/frames/animation-joints.ts';
import {
	animationJointBaseline,
	applyUnifiedJointDrafts,
	editsOf,
	standingJointBaseline,
	withEdits,
	type UnifiedJointDraft
} from '../../lib/frames/unified-joints.ts';
import { publishUnifiedFrameEdit, type UnifiedRasterEdit } from '../../lib/frames/unified-save.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { makeImg, type Img } from '../../lib/image/png.ts';
import { displayMessage } from '../../lib/i18n.ts';
import { LocalizedError, message } from '../../lib/message.ts';
import { directionProblemError } from '../../lib/rig/directions.ts';
import { mirrorPartner } from '../../lib/rig/mirror.ts';
import { LABELS } from '../../lib/rig/poses.ts';
import {
	FRAME_COST_STEPS,
	frameBlock,
	frameClips,
	frameFacts,
	frameUses,
	pointsDy,
	trimFrame,
	type FrameChange
} from '../../lib/rig/reframe.ts';
import {
	DEFAULT_MOVE,
	DIRECTIONS,
	type DirectionName,
	type RigDirection
} from '../../lib/rig/rig.ts';
import type { CellKey, Item, Manifest, Project } from '../../lib/store/manifest.ts';
import { loadProject, readStoredImage, type StoredProject } from '../../lib/store/project.ts';
import { MAX_ZIP_BYTES, zip } from '../../lib/store/zip.ts';
import { workspaceCopy } from '../../lib/store/workspace-mode.ts';
import { directionFitOffers, removesOnly, saveDirections } from '../directionsSave.ts';
import { downloadDirectionVersion, frameFiles } from '../download.svelte.ts';
import {
	adjustCharacter,
	assertSetupIdle,
	bodyFittingReviewEnabled,
	directionEditsBlocked,
	doc,
	finishUnifiedFrameSave,
	flushSave,
	frameEditsBlocked,
	framesBlocked,
	prepareFrames,
	removeAllExtraParts,
	removeExtraParts,
	replaceFrames,
	restoreFrames,
	saveEditorFittingReview,
	splitBeforeEdit
} from '../state.svelte.ts';
import { canLaunchUnifiedEditor } from '../unifiedEditorLaunch.svelte.ts';
import { ready } from './activity.ts';
import { confirmedZip, destination } from './artifactTools.ts';
import {
	AgentError,
	checkAbort,
	studioRefusal,
	type AgentErrorCode,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { deliveryOf } from './delivery.ts';
import { planEvidence } from './evidence.ts';
import { editingSaved, historyStep } from './freeTools.ts';

/** Pixels one read or edit may address, so a reply stays a few kilobytes. */
const MAX_PIXELS = 4096;
/** Grid characters for the colors of a read region; '.' is transparent. */
const KEYS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!$%&*+-/:;<=>?@^_~';
const STALE = 'The frames changed since your read. Read them again, then retry.';

/** A Studio refusal (a LocalizedError) as an agent refusal with `code`; anything else is rethrown as it is. */
function refused(error: unknown, code: AgentErrorCode = 'not_ready'): never {
	if (error instanceof LocalizedError) throw studioRefusal(error, code);
	throw error;
}

function blockedBy(reason: LocalizedError | '') {
	if (reason) throw new AgentError(reason.message, 'busy');
}

const revisionOf = async (value: unknown) => (await sha256(stableStringify(value))).slice(0, 24);

const history = () => ({ history: { undo: historyStep(doc.undo) } });

/** The open saved character as stored, after the pending autosave. */
async function stored(characterId: unknown, signal: AbortSignal) {
	const { id } = editingSaved(characterId);
	await flushSave();
	const loaded = await loadProject(id, signal);
	return { id, ...loaded };
}

/** The body (omitted id) or a saved item fitted to this body. */
function layerItem(m: Manifest, itemId: unknown): Item {
	const id = itemId ?? m.rig.baseItem;
	const item = m.items.find((entry) => entry.id === id);
	if (!item || item.variantOf || item.status !== 'accepted')
		throw new AgentError(`No saved item "${String(id)}" on this character.`, 'not_found');
	return item;
}

function clipOf(m: Manifest, clipId: unknown) {
	const id = clipId ?? DEFAULT_MOVE;
	const clip = m.rig.animations.find((entry) => entry.id === id);
	if (!clip) throw new AgentError(`No Move or State "${String(id)}".`, 'not_found');
	return clip;
}

function facingOf(m: Manifest, direction: unknown) {
	const facing = m.rig.directions.find(({ id }) => id === direction);
	if (!facing)
		throw new AgentError(
			`"${String(direction)}" is not one of this character's directions: ${m.rig.directions.map(({ id }) => id).join(', ')}.`,
			'not_found'
		);
	return facing;
}

function cellOf(clip: Manifest['rig']['animations'][number], frame: unknown) {
	const cell = Number(frame ?? 0);
	if (cell >= clip.cells)
		// Names the clip, so the agent fixes clipId or frame rather than the characterId, the only id it may have passed.
		throw new AgentError(
			`Clip "${clip.id}" has frames 0 to ${clip.cells - 1}. Pass clipId for another Move's frames.`,
			'not_found'
		);
	return cell;
}

/** What a frame edit must match: the stored cells of this item and clip, its fit to the body, and the clip's joints. */
function stripRevision(rec: StoredProject, item: Item, clip: string) {
	const { rig } = rec.manifest;
	// A held item's stowed look is one more layer of its Standing frames (frameLayers), so an edit to it must match too.
	const stow = item.stow?.layer.cells?.[clip] ? [item.stow.layer] : [];
	return revisionOf({
		layers: [...item.layers, ...stow].map(({ id, cells, independentMirrors }) => ({
			id,
			cells: cells?.[clip],
			mirrors: Object.entries(independentMirrors ?? {}).filter(([key]) =>
				key.startsWith(`${clip}/`)
			)
		})),
		bases: [rig.baseHash, item.baseHash],
		frame: [rig.cell, rig.pivot],
		directions: rig.directions,
		joints: rig.animations.find(({ id }) => id === clip)?.jointObservations,
		standing: clip === DEFAULT_MOVE ? rec.standingRevisions : undefined
	});
}

type Piece = { id: string; image: Img };

/** The native pieces the image editor would edit at this frame, or why it cannot. */
function editable(
	rec: StoredProject,
	project: Project,
	item: Item,
	clip: string,
	facing: RigDirection,
	cell: number
): { pieces: Piece[] } | { why: string } {
	const m = rec.manifest;
	const intent = { itemId: item.id, clip, facing: facing.id, cell };
	if (!canLaunchUnifiedEditor({ projectId: rec.id, itemId: item.id, tool: 'pencil' }))
		return { why: 'This workspace copy edits only body pixels, without a PixelLab key.' };
	if (item.id === m.rig.baseItem) {
		const frame = bodyEditorFrame(project, intent);
		return frame
			? { pieces: frame.parts.map(({ id, image }) => ({ id, image })) }
			: {
					why: 'Body pixels are editable on a drawn direction of a Move or State frame that differs from the standing pose; mirrors follow their source.'
				};
	}
	try {
		const frame = equipmentFrame(
			withCarriedEditorArtwork(project, rec.bodyFitting),
			intent,
			!!facing.mirrorOf
		);
		return { pieces: frame.parts.map(({ id, image }) => ({ id, image })) };
	} catch (error) {
		if (error instanceof LocalizedError)
			return {
				why: `${error.message} A linked mirror follows its source, and an item waiting on a refit or with missing frames cannot be edited here.`
			};
		throw error;
	}
}

/** The stored pieces of any frame, for reading. */
function storedPieces(
	m: Manifest,
	project: Project,
	item: Item,
	clip: string,
	dir: string,
	cell: number
) {
	// A stowed look is a layer of the frame it is drawn in (frameLayers), also where the frame cannot be edited: a
	// mirrored facing lists it as its source does.
	const facing = dir as DirectionName,
		source = m.rig.directions.find((entry) => entry.id === facing)?.mirrorOf ?? facing;
	const stow = frameLayers(item, clip, source, cell).filter(
		(layer) => !item.layers.includes(layer)
	);
	return [...item.layers, ...stow].map((layer): Piece => {
		const hash = layer.cells?.[clip]?.[facing]?.[cell];
		const geo = layerFrame(m.rig, layer);
		return { id: layer.id, image: (hash && project.images.get(hash)) || makeImg(geo.w, geo.h) };
	});
}

/** A held item's stowed look is other art than the item in the hand: a call reaches it only by naming it. */
const handPiece = ({ id }: { id: string }) => id !== 'stow';

function pieceOf(pieces: Piece[], layer: unknown) {
	const hand = pieces.filter(handPiece);
	if (layer === undefined && hand.length > 1)
		throw new AgentError(`Give layer: ${pieces.map(({ id }) => id).join(' or ')}.`);
	const piece = layer === undefined ? hand[0] : pieces.find(({ id }) => id === layer);
	if (!piece)
		throw new AgentError(
			`No layer "${String(layer)}" here. Layers: ${pieces.map(({ id }) => id).join(', ')}.`,
			'not_found'
		);
	return piece;
}

const colorAt = (d: Uint8ClampedArray, i: number) =>
	d[i + 3] === 255
		? toHex((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])
		: `${toHex((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])}${d[i + 3].toString(16).padStart(2, '0')}`;

/** The colors an edit may use without allowNewColors: the item's own in this clip and its color ramps, as the editor
 *  seeds its palette. */
function paletteOf(m: Manifest, project: Project, item: Item, clip: string) {
	const colors = new Set<string>();
	for (const layer of [...item.layers, ...(item.stow ? [item.stow.layer] : [])])
		for (const row of Object.values(layer.cells?.[clip] ?? {}))
			for (const hash of row ?? []) {
				const image = hash ? project.images.get(hash) : undefined;
				if (!image) continue;
				for (let i = 0; i < image.data.length; i += 4)
					if (image.data[i + 3]) colors.add(colorAt(image.data, i));
			}
	for (const material of m.materials)
		if (material.owner === item.id)
			for (const shade of material.ramp) colors.add(shade.toLowerCase());
	return colors;
}

function opaqueBox({ w, h, data }: Img) {
	let x0 = w,
		y0 = h,
		x1 = -1,
		y1 = -1;
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			if (data[(y * w + x) * 4 + 3]) {
				x0 = Math.min(x0, x);
				y0 = Math.min(y0, y);
				x1 = Math.max(x1, x);
				y1 = Math.max(y1, y);
			}
	return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

type Box = { x: number; y: number; w: number; h: number };

function inside(image: Img, box: Box) {
	if (box.x + box.w > image.w || box.y + box.h > image.h)
		throw new AgentError(`Keep inside the ${image.w}x${image.h} layer.`);
}

/** A region as rows of one character per pixel, with the key of its colors. */
function grid(image: Img, box: Box) {
	const key = new Map<string, string>();
	const rows: string[] = [];
	for (let y = box.y; y < box.y + box.h; y++) {
		let row = '';
		for (let x = box.x; x < box.x + box.w; x++) {
			const i = (y * image.w + x) * 4;
			if (!image.data[i + 3]) {
				row += '.';
				continue;
			}
			const color = colorAt(image.data, i);
			let char = key.get(color);
			if (!char) {
				if (key.size === KEYS.length)
					throw new AgentError('This region has too many colors. Read a smaller region.');
				char = KEYS[key.size];
				key.set(color, char);
			}
			row += char;
		}
		rows.push(row);
	}
	return { key: Object.fromEntries([...key].map(([color, char]) => [char, color])), rows };
}

/** Joint positions in frame pixels, where the frame has measured joints the Joints tool can move. */
function jointBaseline(rec: StoredProject, clip: string, facing: RigDirection, cell: number) {
	if (facing.mirrorOf) return;
	return clip === DEFAULT_MOVE
		? standingJointBaseline(rec, facing.id)
		: animationJointBaseline(rec, { clip, direction: facing.id, cell });
}

function jointPixels(
	rec: StoredProject,
	baseline: NonNullable<ReturnType<typeof jointBaseline>>,
	draft: UnifiedJointDraft = baseline
) {
	const { w, h } = rec.manifest.rig.cell;
	const round = (value: number) => Math.round(value * 10) / 10;
	return Object.fromEntries(
		applyJointPositions(baseline.measured, editsOf(draft))!.map(({ label, x, y }) => [
			label,
			[round(x * w), round(y * h)]
		])
	);
}

/** One revision of the editor's save path, mapped to a result or a refusal. Records its undo step. */
async function publish(
	id: string,
	rec: StoredProject,
	project: Project,
	edits: UnifiedRasterEdit[],
	transform?: Parameters<typeof publishUnifiedFrameEdit>[5]
) {
	blockedBy(framesBlocked(id));
	try {
		assertSetupIdle(id);
	} catch (error) {
		refused(error, 'busy');
	}
	const result = await publishUnifiedFrameEdit(
		rec,
		project.images,
		edits,
		crypto.randomUUID(),
		undefined,
		transform
	);
	switch (result.status) {
		case 'applied':
			await finishUnifiedFrameSave(id, result.change);
			return result.change.after;
		case 'unchanged':
			return undefined;
		case 'empty-body':
			throw new AgentError('Keep at least one visible body pixel.');
		case 'active-work':
			throw new AgentError(
				'Generation work on this character is running. Wait for it, then retry.',
				'busy'
			);
		case 'conflict':
			if (result.cause instanceof LocalizedError) throw studioRefusal(result.cause, 'not_ready');
	}
	throw new AgentError(STALE, 'not_ready');
}

const shifted = (image: Img, dx: number, dy: number) => {
	const out = makeImg(image.w, image.h);
	let cut = 0;
	for (let y = 0; y < image.h; y++)
		for (let x = 0; x < image.w; x++) {
			const i = (y * image.w + x) * 4;
			if (!image.data[i + 3]) continue;
			const X = x + dx,
				Y = y + dy;
			if (X < 0 || Y < 0 || X >= image.w || Y >= image.h) cut++;
			else out.data.set(image.data.subarray(i, i + 4), (Y * image.w + X) * 4);
		}
	return { image: out, cut };
};

const sortedDirections = (views: RigDirection[]) =>
	DIRECTIONS.flatMap((id) => views.filter((view) => view.id === id));

/** restore_frames with extraParts: Remove extra parts for one item, or for every item when itemId is left out. */
async function removeExtra(
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<ToolResult> {
	const { id, project } = editingSaved(args.characterId);
	let item: Item | undefined;
	if (args.itemId !== undefined) {
		item = project.manifest.items.find((entry) => entry.id === args.itemId);
		if (!item)
			throw new AgentError(`No item "${String(args.itemId)}" on this character.`, 'not_found');
	}
	const scope = { characterId: id, ...(item && { itemId: item.id }) };
	if (item && !cleansExtraParts(project, item)) return { data: { ...scope, items: 0, frames: 0 } };
	checkAbort(signal);
	let done: {
		items: number;
		frames: number;
		changed?: { itemId: string; frames: number }[];
		failed?: string;
	} = {
		items: 0,
		frames: 0
	};
	try {
		if (item) {
			const frames = await removeExtraParts(item.id, { rethrow: true });
			done = { items: frames ? 1 : 0, frames };
		} else done = await removeAllExtraParts({ rethrow: true });
	} catch (error) {
		refused(error);
	}
	return { data: { ...scope, ...done, ...(done.frames > 0 && history()) } };
}

export const frameTools: Record<string, ToolHandler> = {
	async adjust_frame(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id } = editingSaved(args.characterId);
		const trim = args.trim === true,
			set = args.size !== undefined || args.offsetY !== undefined;
		if (trim === set) throw new AgentError('Give size and/or offsetY, or trim true.');
		blockedBy(frameEditsBlocked(id));
		await flushSave();
		await splitBeforeEdit(id);
		const { rec, project } = await loadProject(id, signal);
		if (Object.keys(rec.itemVariations ?? {}).length)
			throw new AgentError(
				'Keep or discard this character’s Try On looks before adjusting the frame.',
				'not_ready'
			);
		const facts = await frameFacts(rec, project.images, readStoredImage);
		checkAbort(signal);
		const current = facts.size;
		let change: FrameChange;
		if (trim) {
			const plan = trimFrame(facts);
			if (!plan || (plan.size === current && !plan.dy))
				return { data: { characterId: id, changed: false, note: 'The frame is already tight.' } };
			change = plan;
		} else {
			const size = Number(args.size ?? current);
			if ((size - current) % 2)
				throw new AgentError(`size must differ from ${current} by an even number.`);
			const asked = Number(args.offsetY ?? 0);
			// A smaller frame keeps the feet and joints inside by moving the art, as Studio does.
			change = { size, dy: size === current ? asked : pointsDy(facts, { size, dy: asked }) };
		}
		const issue = frameBlock(facts, change);
		if (issue) throw new AgentError(issue.message);
		if (change.size === current && !change.dy) return { data: { characterId: id, changed: false } };
		const cuts = frameClips(facts, rec.manifest, change, frameUses(rec.manifest)).map(
			({ item, frames }) => ({
				itemId: item,
				frames: frames.length,
				clipIds: [...new Set(frames.flatMap(({ use }) => (use.clip ? [use.clip] : [])))]
			})
		);
		const costStep = [...FRAME_COST_STEPS]
			.reverse()
			.find((step) => change.size > step && current <= step);
		const revision = await revisionOf(rec);
		const plan = {
			characterId: id,
			frame: { before: current, after: change.size },
			offsetY: change.dy,
			cuts,
			...(costStep && { costsMoreAbove: costStep })
		};
		if (args.dryRun === true) return { data: { ...plan, revision } };
		if (args.expectedRevision !== revision) throw new AgentError(STALE, 'not_ready');
		if (cuts.length && args.acceptCrop !== true)
			throw new AgentError(
				'This cuts artwork (see cuts). Pass acceptCrop true only after the user agrees.'
			);
		try {
			await adjustCharacter(id, change, { expect: rec, crop: cuts.length > 0 });
		} catch (error) {
			refused(error);
		}
		return { data: { ...plan, changed: true, ...history() } };
	},

	async edit_character_directions(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id } = editingSaved(args.characterId);
		blockedBy(directionEditsBlocked(id));
		await flushSave();
		await splitBeforeEdit(id);
		const loaded = await loadProject(id, signal);
		const { rec } = loaded;
		const m = rec.manifest;
		const mirrored = new Set((args.mirrored as DirectionName[] | undefined) ?? []);
		const retained = sortedDirections(
			(args.directions as DirectionName[]).map((direction) => {
				const partner = mirrored.has(direction) ? mirrorPartner(direction) : undefined;
				return partner ? { id: direction, mirrorOf: partner } : { id: direction };
			})
		);
		if (
			[...mirrored].some(
				(direction) => !retained.some(({ mirrorOf, id }) => id === direction && mirrorOf)
			)
		)
			throw new AgentError(
				'List each mirrored direction in directions too; north and south have no partner.'
			);
		const problem = directionProblemError(m, retained);
		if (problem) throw new AgentError(problem.message);
		const before = m.rig.directions;
		const changed =
			retained.length !== before.length ||
			retained.some(
				({ id, mirrorOf }) => !before.some((v) => v.id === id && v.mirrorOf === mirrorOf)
			);
		const earlier = (rec.directionVersions ?? []).map(({ savedAt }) => savedAt);
		if (!changed) return { data: { characterId: id, changed: false, earlierVersions: earlier } };
		const offers = await directionFitOffers(loaded, retained);
		checkAbort(signal);
		const fitId = ({ item, from, to }: (typeof offers)[number]) => `${item.id}:${from}:${to}`;
		const removed = before.flatMap(({ id }) => (retained.some((v) => v.id === id) ? [] : [id]));
		const nowMirrored = before.flatMap(({ id, mirrorOf }) =>
			!mirrorOf && retained.some((v) => v.id === id && v.mirrorOf) ? [id] : []
		);
		const revision = await revisionOf(rec);
		const review = {
			characterId: id,
			directions: retained.map(({ id, mirrorOf }) => ({
				direction: id,
				mirrorOf: mirrorOf ?? null
			})),
			removed,
			nowMirrored,
			fits: offers.map(fitId),
			earlierVersions: earlier
		};
		if (args.dryRun === true) return { data: { ...review, revision } };
		if (args.expectedRevision !== revision) throw new AgentError(STALE, 'not_ready');
		if ((removed.length || nowMirrored.length) && args.confirmRemoval !== true)
			throw new AgentError(
				'This removes drawn artwork (removed, nowMirrored). Pass confirmRemoval true only after the user agrees; export_direction_version can save the earlier directions.'
			);
		const wanted = new Set((args.fits as string[] | undefined) ?? []);
		const chosen = offers.filter((offer) => wanted.has(fitId(offer)));
		const unknown = [...wanted].filter((fit) => !offers.some((offer) => fitId(offer) === fit));
		if (unknown.length)
			throw new AgentError(
				`No fit "${unknown[0]}". Fits: ${review.fits.join(', ') || 'none'}.`,
				'not_found'
			);
		if (new Set(chosen.map(({ item }) => item.id)).size !== chosen.length)
			throw new AgentError('Choose at most one fit per item.');
		try {
			await saveDirections(id, loaded, retained, chosen);
		} catch (error) {
			refused(error);
		}
		return {
			data: {
				...review,
				changed: true,
				removedOnly: removesOnly(rec, retained),
				...history()
			}
		};
	},

	async export_direction_version(args, signal, _session, clientName): Promise<ToolResult> {
		await ready(signal);
		const { id, rec } = await stored(args.characterId, signal);
		const versions = rec.directionVersions ?? [];
		const version = versions.find(({ savedAt }) => savedAt === args.versionId);
		if (!version)
			throw new AgentError(
				`No earlier directions "${String(args.versionId)}". Saved: ${versions.map(({ savedAt }) => savedAt).join(', ') || 'none'}.`,
				'not_found'
			);
		const writer = await destination(
			args,
			{ characterId: id, versionId: version.savedAt },
			signal,
			clientName
		);
		checkAbort(signal);
		return confirmedZip(
			writer,
			{ characterId: id, versionId: version.savedAt, ...writer.scope },
			signal,
			(deliver) => downloadDirectionVersion(rec, version, { signal, deliver })
		);
	},

	async export_frames(args, signal, _session, clientName): Promise<ToolResult> {
		await ready(signal);
		const { id, rec, project } = await stored(args.characterId, signal);
		const item = layerItem(rec.manifest, args.itemId),
			clip = clipOf(rec.manifest, args.clipId);
		const writer = await destination(
			args,
			{ characterId: id, itemId: item.id, clipId: clip.id },
			signal,
			clientName
		);
		const { files, names } = await frameFiles(project, item, clip.id);
		const bytes = await zip(files);
		checkAbort(signal);
		const saved = await writer.write({
			filename: downloadFilename(names, '.zip'),
			bytes,
			kind: 'zip',
			recovery: false,
			hasNotes: false
		});
		const frame = layerFrame(rec.manifest.rig, item.layers[0]);
		return {
			data: {
				result: 'saved',
				characterId: id,
				itemId: item.id,
				clipId: clip.id,
				...writer.scope,
				...saved,
				files: files.map(({ name }) => name),
				layout: {
					frame: { w: frame.w, h: frame.h },
					columns: 'frames 0 to ' + (clip.cells - 1),
					rows: rec.manifest.rig.directions.map(({ id }) => id)
				},
				...deliveryOf('verified')
			}
		};
	},

	async replace_frames(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const m = project.manifest;
		const item = layerItem(m, args.itemId),
			clip = clipOf(m, args.clipId);
		const { readAgentZip } = await import('../../desktop/agentFolder.ts');
		const { file } = await readAgentZip(String(args.fileName), signal);
		if (file.size > MAX_ZIP_BYTES) throw new AgentError('Use a ZIP smaller than 64 MB.');
		const bytes = new Uint8Array(await file.arrayBuffer());
		const archiveSha256 = await sha256(bytes);
		if (
			args.archiveSha256 !== undefined &&
			String(args.archiveSha256).toLowerCase() !== archiveSha256
		)
			throw new AgentError('The ZIP changed since the dry run. Dry run it again.', 'not_ready');
		blockedBy(framesBlocked(id));
		checkAbort(signal);
		let prepared;
		try {
			prepared = await prepareFrames(id, item.id, clip.id, [{ name: file.name, bytes }]);
		} catch (error) {
			refused(error, 'invalid');
		}
		const { plan } = prepared;
		const review = {
			characterId: id,
			itemId: item.id,
			clipId: clip.id,
			archiveSha256,
			changedFrames: plan.changed.length,
			changed: plan.changed.slice(0, 64).map(({ dir, cell }) => `${dir}/${cell}`),
			notes: plan.notes as unknown as Json,
			newColors: plan.newColors,
			softAlpha: plan.softAlpha,
			ignoredFiles: prepared.ignored,
			fittedItemsKept: prepared.fitted
		};
		if (!plan.changed.length) return { data: { ...review, saved: false } };
		const revision = await revisionOf({ archiveSha256, changed: plan.changed, notes: plan.notes });
		if (args.dryRun === true) return { data: { ...review, revision } };
		if (args.archiveSha256 === undefined || args.expectedRevision !== revision)
			throw new AgentError(
				'Pass archiveSha256 and expectedRevision from the dry run of this ZIP.',
				'not_ready'
			);
		const name = item.id === m.rig.baseItem ? displayMessage(message('fixFrames.body')) : item.name;
		try {
			await replaceFrames(prepared, name);
		} catch (error) {
			refused(error);
		}
		return { data: { ...review, saved: true, ...history() } };
	},

	async restore_frames(args, signal): Promise<ToolResult> {
		await ready(signal);
		if (args.extraParts === true) return removeExtra(args, signal);
		const { id, project } = editingSaved(args.characterId);
		const item = layerItem(project.manifest, args.itemId);
		const count = editedCount(project.manifest, item);
		if (!count) return { data: { characterId: id, itemId: item.id, restoredFrames: 0 } };
		checkAbort(signal);
		let restored = 0;
		try {
			restored = await restoreFrames(id, item.id, { rethrow: true });
		} catch (error) {
			refused(error);
		}
		return { data: { characterId: id, itemId: item.id, restoredFrames: restored, ...history() } };
	},

	async read_frame_pixels(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, rec, project } = await stored(args.characterId, signal);
		const m = rec.manifest;
		const item = layerItem(m, args.itemId),
			clip = clipOf(m, args.clipId),
			facing = facingOf(m, args.direction),
			cell = cellOf(clip, args.frame);
		const target = editable(rec, project, item, clip.id, facing, cell);
		const pieces =
			'pieces' in target ? target.pieces : storedPieces(m, project, item, clip.id, facing.id, cell);
		const piece = pieceOf(pieces, args.layer ?? (pieces.length > 1 ? pieces[0].id : undefined));
		const opaque = opaqueBox(piece.image);
		const region = (args.region as Box | undefined) ?? opaque;
		if (region) inside(piece.image, region);
		const area = region ? region.w * region.h : 0;
		const baseline =
			item.id === m.rig.baseItem ? jointBaseline(rec, clip.id, facing, cell) : undefined;
		return {
			data: {
				characterId: id,
				itemId: item.id,
				clipId: clip.id,
				direction: facing.id,
				frame: cell,
				layer: piece.id,
				layers: pieces.map(({ id }) => id),
				size: { w: piece.image.w, h: piece.image.h },
				opaque,
				...(region && area <= MAX_PIXELS
					? { region, ...grid(piece.image, region) }
					: region
						? { note: `Pass a region of at most ${MAX_PIXELS} pixels inside opaque.` }
						: { note: 'This layer is empty here.' }),
				palette: [...paletteOf(m, project, item, clip.id)].slice(0, 256),
				editable: 'pieces' in target,
				...('why' in target && { notEditable: target.why }),
				...(baseline && { joints: jointPixels(rec, baseline) }),
				revision: await stripRevision(rec, item, clip.id)
			}
		};
	},

	async edit_frame_pixels(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, rec, project } = await stored(args.characterId, signal);
		const m = rec.manifest;
		const item = layerItem(m, args.itemId),
			clip = clipOf(m, args.clipId),
			facing = facingOf(m, args.direction),
			cell = cellOf(clip, args.frame);
		if (args.expectedRevision !== (await stripRevision(rec, item, clip.id)))
			throw new AgentError(STALE, 'not_ready');
		const pixels = args.pixels as (Box & { color: string })[] | undefined,
			shift = args.shift as { dx: number; dy: number; frames?: number[] } | undefined;
		if (!pixels === !shift) throw new AgentError('Give pixels or shift.');
		if (pixels && pixels.reduce((sum, { w = 1, h = 1 }) => sum + w * h, 0) > MAX_PIXELS)
			throw new AgentError(`Change at most ${MAX_PIXELS} pixels per call.`);
		if (pixels && args.allowNewColors !== true) {
			const palette = paletteOf(m, project, item, clip.id);
			const fresh = [
				...new Set(
					pixels
						.map(({ color }) => color.toLowerCase())
						.filter((c) => c !== 'transparent' && !palette.has(c))
				)
			];
			if (fresh.length)
				throw new AgentError(
					`${fresh.slice(0, 8).join(', ')} is not in this layer's palette (read_frame_pixels palette). Use a palette color, or allowNewColors true only when the user asked for a new color.`
				);
		}
		const edits: UnifiedRasterEdit[] = [];
		let changedPixels = 0;
		// A shift with frames moves the layer in those frames too, as the Move tool's range scope does.
		for (const frame of new Set([cell, ...(shift?.frames ?? [])])) {
			const target = editable(rec, project, item, clip.id, facing, cellOf(clip, frame));
			if ('why' in target) throw new AgentError(target.why, 'unsupported');
			const next = new Map<string, Img>(
				target.pieces.map(({ id, image }) => [id, { ...image, data: image.data.slice() }])
			);
			if (pixels) {
				const image = next.get(pieceOf(target.pieces, args.layer).id)!;
				for (const { x, y, w = 1, h = 1, color } of pixels) {
					inside(image, { x, y, w, h });
					const rgb = color === 'transparent' ? 0 : fromHex(color);
					for (let Y = y; Y < y + h; Y++)
						for (let X = x; X < x + w; X++)
							image.data.set(
								color === 'transparent'
									? [0, 0, 0, 0]
									: [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255],
								(Y * image.w + X) * 4
							);
				}
			} else {
				// Without a layer the item's hand layers move together; its stowed look moves on its own, as in Studio.
				const ids =
					args.layer === undefined
						? target.pieces.filter(handPiece).map(({ id }) => id)
						: [pieceOf(target.pieces, args.layer).id];
				for (const piece of ids) {
					const moved = shifted(next.get(piece)!, shift!.dx, shift!.dy);
					if (moved.cut)
						throw new AgentError(
							`This shift cuts ${moved.cut} pixels off frame ${frame}. Shift less, or adjust_frame first.`
						);
					next.set(piece, moved.image);
				}
			}
			for (const { id: piece, image } of target.pieces) {
				const after = next.get(piece)!.data;
				for (let i = 0; i < after.length; i += 4)
					if (after.subarray(i, i + 4).some((value, k) => value !== image.data[i + k]))
						changedPixels++;
			}
			edits.push({
				itemId: item.id,
				clip: clip.id,
				facing: facing.id,
				cell: Number(frame),
				pieces: next
			});
		}
		checkAbort(signal);
		const after = changedPixels ? await publish(id, rec, project, edits) : undefined;
		return {
			data: {
				characterId: id,
				itemId: item.id,
				clipId: clip.id,
				direction: facing.id,
				frames: edits.map(({ cell }) => cell),
				changedPixels: after ? changedPixels : 0,
				revision: await stripRevision(
					after ?? rec,
					layerItem((after ?? rec).manifest, item.id),
					clip.id
				),
				...(after && history())
			}
		};
	},

	async edit_rig_joints(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, rec, project } = await stored(args.characterId, signal);
		const m = rec.manifest;
		const body = layerItem(m, undefined),
			clip = clipOf(m, args.clipId),
			facing = facingOf(m, args.direction),
			cell = cellOf(clip, args.frame);
		if (args.expectedRevision !== (await stripRevision(rec, body, clip.id)))
			throw new AgentError(STALE, 'not_ready');
		if (workspaceCopy) throw new AgentError('Workspace copies cannot edit joints.', 'unsupported');
		const baseline = jointBaseline(rec, clip.id, facing, cell);
		if (!baseline)
			throw new AgentError(
				'This frame has no measured joints to move. Use a drawn direction (a mirror follows its source) of the standing pose or a Move frame that differs from it.',
				'unsupported'
			);
		const { w, h } = m.rig.cell;
		let edits: { label: string; x: number; y: number }[] = [...editsOf(baseline)];
		for (const { joint, x, y } of args.joints as { joint: string; x: number; y: number }[]) {
			if (!LABELS.includes(joint))
				throw new AgentError(`No joint "${joint}". Joints: ${LABELS.join(', ')}.`, 'not_found');
			const point = { x: Math.min(1, Math.max(0, x / w)), y: Math.min(1, Math.max(0, y / h)) };
			const measured = baseline.measured.find(({ label }) => label === joint)!;
			edits = edits.filter(({ label }) => label !== joint);
			if (point.x !== measured.x || point.y !== measured.y) edits.push({ label: joint, ...point });
		}
		const draft = withEdits(baseline, edits);
		checkAbort(signal);
		const commit = crypto.randomUUID();
		const after = await publish(id, rec, project, [], (live, staged) => {
			const applied = applyUnifiedJointDrafts(rec, staged, [draft], commit, live);
			if (applied.status !== 'ready') throw new AgentError(STALE, 'not_ready');
			Object.assign(staged, applied.next);
		});
		return {
			data: {
				characterId: id,
				clipId: clip.id,
				direction: facing.id,
				frame: cell,
				changed: !!after,
				joints: jointPixels(rec, baseline, draft),
				revision: await stripRevision(
					after ?? rec,
					layerItem((after ?? rec).manifest, undefined),
					clip.id
				),
				...(after && history())
			}
		};
	},

	async mark_body_fit_compatible(args, signal): Promise<ToolResult> {
		await ready(signal);
		if (!bodyFittingReviewEnabled())
			throw new AgentError('Body-fit review is off in this workspace copy.', 'unsupported');
		const { id, rec, project } = await stored(args.characterId, signal);
		const m = rec.manifest;
		const item = layerItem(m, args.itemId);
		if (item.id === m.rig.baseItem) throw new AgentError('Give a worn item, not the body.');
		const fitting = rec.bodyFitting;
		const scopes =
			fitting && boundCarriedFit(m, fitting, item) ? unresolvedFittingScopes(m, fitting, item) : [];
		const key = `${String(args.clipId)}/${String(args.direction)}/${Number(args.frame)}` as CellKey;
		const scope = scopes.find((entry) => entry.key === key);
		const pending = scopes.slice(0, 20).map(({ key }) => key);
		if (!scope)
			throw new AgentError(
				`No body-fit review waits on "${key}". Pending: ${pending.join(', ') || 'none'}.`,
				'not_found'
			);
		const preview = await prepareBodyFittingReviewPreview(project, fitting!, {
			itemId: item.id,
			key,
			revisionId: scope.revisionId
		});
		if (!preview) throw new AgentError('This fitting changed. Review it again.', 'not_ready');
		checkAbort(signal);
		if (args.dryRun === true) {
			const scale = 4;
			const [sheet] = planEvidence(
				[
					{
						label: `${item.name}: ${key} body fit`,
						kind: 'item',
						axes: { rows: '', columns: 'image' },
						columns: ['frame'],
						rows: [{ label: item.name, cells: [{ image: preview.image, covered: true }] }]
					}
				],
				{ w: preview.image.w, h: preview.image.h },
				scale
			);
			return {
				data: { characterId: id, itemId: item.id, key, pending, evidence: [sheet.meta] },
				images: [
					{
						label: sheet.meta.label,
						width: sheet.meta.width,
						height: sheet.meta.height,
						scale: sheet.meta.scale,
						page: sheet.spec
					}
				]
			};
		}
		try {
			await saveEditorFittingReview(rec, project.images, preview.receipt);
		} catch (error) {
			refused(error);
		}
		return {
			data: {
				characterId: id,
				itemId: item.id,
				key,
				compatible: true,
				pending: pending.filter((entry) => entry !== key),
				...history()
			}
		};
	}
};
