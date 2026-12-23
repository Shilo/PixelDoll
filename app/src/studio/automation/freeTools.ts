import { LocalizedError, message } from '../../lib/message.ts';
import { app } from '../../lib/app.svelte.ts';
import { displayMessage } from '../../lib/i18n.ts';
import { queue } from '../../lib/pixellab/queue.ts';
import { actionModels, actionWarningKey } from '../moveActions.ts';
import { characterActionTemplate } from '../moveAnimationOptions.ts';
import { englishMessage } from '../../lib/report/english.ts';
import { characterMoveActions } from '../movePricing.ts';
import { managedMoveAccess } from '../pixelLabCharacterLink.ts';
import { makeImg } from '../../lib/image/png.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import {
	equipped,
	cellImg,
	composeCell,
	layerFrame,
	over,
	handSide,
	hidesOf,
	settleHands,
	twoHanded,
	unionFrame,
	rigFrame,
	type Frame
} from '../../lib/compose/compose.ts';
import {
	followDefault,
	followMode,
	followInfo,
	followOverride,
	followJoint,
	followView,
	itemFollowJoint,
	type FollowMode
} from '../../lib/compose/follow.ts';
import { stowView } from '../../lib/compose/stow.ts';
import { SWATCHES, hasCells, recolor, shownRamp, variantRampOf } from '../../lib/dress/dress.ts';
import { rampColor, rampDistance } from '../../lib/dress/palette.ts';
import { outfitOnlyItem } from '../../lib/equipment/outfit-items.ts';
import {
	hiddenSlots,
	layerCell,
	missingCells,
	shownItems,
	validEquipment
} from '../../lib/runtime/paperdoll.js';
import { clipKind, playbackClips } from '../../lib/runtime/timeline.js';
import type { Engine, Item, Preset, Project, RoleCandidate } from '../../lib/store/manifest.ts';
import { projectItemExportIds, savedCharacterExportId } from '../../lib/store/identity.ts';
import { generationDetails } from '../../lib/store/generation.ts';
import { get } from '../../lib/store/db.ts';
import type { StoredProject } from '../../lib/store/project.ts';
import { DEFAULT_MOVE, DIRECTIONS, type DirectionName, type Rig } from '../../lib/rig/rig.ts';
import { parseDerivedClipId } from '../../lib/rig/derivedClips.ts';
import {
	MAX_MOUNT_SEAT_OFFSET,
	mountSeatOffset,
	validMountSeatOffset
} from '../../lib/rig/riderSeat.ts';
import {
	rigReady,
	setupRedoMoves,
	setupStandingChoices,
	unposedView
} from '../../lib/rig/setup.ts';
import {
	DEMO,
	applyPreset,
	commit,
	discardSharedPreview,
	doc,
	historyBusy,
	gens,
	itemHiders,
	itemLayerNeighbors,
	itemLayerPosition,
	makeRoomFor,
	moveLayer,
	openingProjectId,
	openProject,
	prepareWorkspaceExport,
	readCharacterForExport,
	readGenReview,
	reconcileWornPreview,
	redo,
	renameOutfit,
	resetColors,
	resetLayer,
	saveDescription,
	refreshProjects,
	saveIdentity,
	saveMountSeatOffsets,
	savePreset,
	setFollow,
	setVariant,
	sharedPreviews,
	store,
	toggleTwoHanded,
	undo,
	view,
	wearDraft
} from '../state.svelte.ts';
import { categories, defaultFrontOrder, drawsAbove, iconOf, type Category } from '../slots.ts';
import { favoritesPreference } from '../favoritesPreference.ts';
import { characterLooks } from '../appearanceDescription.ts';
import { healthOf, qaReasons } from '../model.ts';
import { coverageGaps } from './coverageGaps.ts';
import {
	downloadCharacterZip,
	downloadOutfitZip,
	exportSource,
	type CharacterZipOptions
} from '../download.svelte.ts';
import {
	checkWork,
	coverageOf,
	drawnCell,
	planEvidence,
	type SheetCell,
	type SheetSpec
} from './evidence.ts';
import { heldItem, STOW_CALL } from './stowWords.ts';
import { DefectDigest } from './defects.ts';
import {
	AgentError,
	noOpenCharacter,
	notOpenCharacter,
	checkAbort,
	isEditableCharacter,
	pageAfter,
	planOutfit,
	playbackIndexOf,
	readOnlyDemo,
	unknownSlot,
	type Json,
	type ToolHandler,
	type ToolResult
} from './contract.ts';
import { reviewFor, reviewOf, withReview, moveFacts } from './reviews.ts';
import { draftSummary, ready } from './activity.ts';
import { deliveryOf } from './delivery.ts';
import { draftCandidateId } from './draftReview.ts';
import { chosenClip, LIVE_ROLES, type LiveRole } from '../experience/liveRoles.ts';
import { automaticFlight, flightChoice } from '../experience/characterMount.ts';
/** A character as the Studio shows it: the open one live (with its worn drafts), any other read from its save with its
 *  saved outfit and colors, without opening it. */
interface Look {
	id: string;
	open: boolean;
	project: Project;
	source: Project;
	outfit: Preset['items'];
	variants: Preset['variants'];
}
export async function look(characterId: unknown, signal: AbortSignal): Promise<Look> {
	await ready(signal);
	const id = typeof characterId === 'string' && characterId ? characterId : doc.id;
	if (id === doc.id) {
		if (!view.project) throw noOpenCharacter();
		return {
			id,
			open: true,
			project: view.project,
			source: store.project ?? view.project,
			outfit: { ...view.items },
			variants: { ...doc.variants }
		};
	}
	const read = await readSavedCharacter(id);
	checkAbort(signal);
	const m = read.project.manifest,
		saved = read.current ?? m.presets[0] ?? { items: { body: m.rig.baseItem }, variants: {} };
	return {
		id,
		open: false,
		project: recolor(read.project, saved.variants),
		source: read.project,
		outfit: settleHands(m, saved.items).items,
		variants: { ...saved.variants }
	};
}

/** render_frames for a move review: the candidate's body frames from its saved record, with its checks and identity. */
async function renderReview(
	args: Record<string, unknown>,
	signal: AbortSignal
): Promise<ToolResult> {
	await ready(signal);
	if (args.outfit !== undefined)
		throw new AgentError('A move review shows the body alone: leave outfit out.');
	const id = typeof args.characterId === 'string' && args.characterId ? args.characterId : doc.id;
	if (!id) throw noOpenCharacter();
	const { project, record } = await readSavedCharacter(id);
	const candidate = reviewFor(record, typeof args.clipId === 'string' ? args.clipId : undefined);
	const p = await withReview(project, candidate),
		move = candidate.spec.id;
	checkAbort(signal);
	const { images, evidence, defects } = frameSheet(p, {
		move,
		dirs: dirsOf(p, args.directions),
		frames: args.frames as number[] | undefined,
		scale: Number(args.scale ?? 4),
		imageIndex: args.imageIndex as number | undefined,
		views: [
			{
				label: `${p.manifest.name}: ${move} review`,
				kind: 'frames',
				outfit: baseOutfit(p)
			}
		]
	});
	return {
		data: { characterId: id, clipId: move, review: await reviewOf(candidate), evidence, defects },
		images
	};
}

/** The open character, for tools that change it. `guard` (an agent's characterId) must name it: a person who opened another
 *  character meanwhile must never see the agent's edit land there. */
function editing(guard: unknown): { id: string; project: Project } {
	const id = doc.id;
	if (guard !== id || openingProjectId())
		throw new AgentError(
			`"${guard}" is not the open character ("${id}"). Call open_character first, so the user sees what changes.`,
			'invalid'
		);
	if (doc.error || !store.project) throw noOpenCharacter();
	return { id, project: store.project };
}

/** The open character, refusing the read-only demo. */
export function editingSaved(guard: unknown) {
	const open = editing(guard);
	if (!isEditableCharacter(open.id)) throw readOnlyDemo();
	return open;
}

function availableMountSeat(rig: Rig, facing: DirectionName) {
	const offset = mountSeatOffset(rig, facing);
	if (offset.x || offset.y || rig.directions.some(({ id }) => id === facing)) return offset;
}

const historyIds = new WeakMap<typeof doc.undo, string>();
const layerProjectIds = new WeakMap<Project, string>();

function layerProjectId(project: Project) {
	let id = layerProjectIds.get(project);
	if (!id) {
		id = crypto.randomUUID();
		layerProjectIds.set(project, id);
	}
	return id;
}

function historyStepId(stack: typeof doc.undo) {
	if (!stack.length) return null;
	let id = historyIds.get(stack);
	if (!id) {
		id = crypto.randomUUID();
		historyIds.set(stack, id);
	}
	return id;
}

export function historyStep(stack: typeof doc.undo) {
	const next = stack.at(-1);
	return next ? { stepId: historyStepId(stack), label: displayMessage(next.label) } : null;
}

function checkHistoryStep(stack: typeof doc.undo, expected: unknown) {
	if (expected !== undefined && expected !== historyStepId(stack))
		throw new AgentError(
			'The next history step changed. Inspect the open character again.',
			'not_ready'
		);
	if (historyBusy())
		throw new AgentError(
			'A history step is still saving. Wait, then inspect the history again.',
			'busy'
		);
}
/** Mean OKLab step change below which a recolor reads as no change (about twice the just-noticeable difference). */
const BARELY_VISIBLE = 0.04;

/** After an edit: whether the dress state is saved (a failed save was shown to the person). */
export const saved = async () => {
	try {
		await prepareWorkspaceExport();
		return { saved: true };
	} catch (error) {
		if (!(error instanceof LocalizedError)) throw error;
		return { saved: false };
	}
};

const moveOf = (p: Project, id: unknown) => {
	const moves = p.manifest.rig.animations;
	const move = moves.find((m) => m.id === (id ?? DEFAULT_MOVE)) ?? (id ? undefined : moves[0]);
	if (!move)
		throw new AgentError(
			`No Move or State "${String(id)}". Clips: ${moves
				.map((m) => (m.id === DEFAULT_MOVE ? `${m.id} (standing pose)` : m.id))
				.join(
					', '
				)}. Use add_move for a new one; a State still waiting for review is not a clip yet: review_new_state shows it.`,
			'not_found'
		);
	return move;
};

const dirsOf = (p: Project, wanted: unknown): DirectionName[] => {
	const all = p.manifest.rig.directions.map((d) => d.id);
	if (!Array.isArray(wanted) || !wanted.length) return all;
	for (const d of wanted)
		if (!all.includes(d))
			throw new AgentError(
				`No direction "${d}". This character has: ${all.join(', ')}. Front is south, back is north, left is west and right is east.`,
				'not_found'
			);
	return all.filter((d) => wanted.includes(d));
};

/** One item's layers alone, in the shared frame so they line up with composites. */
function itemOnly(
	p: Project,
	it: Item,
	anim: string,
	dir: DirectionName,
	cell: number,
	frame: Frame
) {
	const out = makeImg(frame.w, frame.h);
	let any = false;
	const layers = [...it.layers].sort(
		(a, b) => Number(a.role === 'fg') - Number(b.role === 'fg') || a.z - b.z
	);
	for (const layer of layers) {
		const im = cellImg(p, layer, anim, dir, cell);
		if (!im) continue;
		const f = layerFrame(p.manifest.rig, layer);
		over(out, im, frame.x - f.x, frame.y - f.y);
		any = true;
	}
	return any ? out : null;
}

/** The base body alone. */
const baseOutfit = (p: Project): Preset['items'] => {
	const m = p.manifest;
	return { [m.slots.find((s) => s.class === 'base')?.id ?? 'body']: m.rig.baseItem };
};

interface RenderOptions {
	move: string;
	dirs: DirectionName[];
	frames?: number[];
	scale: number;
	imageIndex?: number;
	views: {
		label: string;
		kind: Exclude<SheetSpec['kind'], 'source'>;
		outfit: Preset['items'];
		only?: Item;
	}[];
	source?: Item;
	/** Held items draw their stowed look, or hide without one; `p` is then a stowView. */
	stowed?: boolean;
	/** The followed cells to report when `p` is a view made from a followView (a stowView). */
	followed?: ReturnType<typeof followInfo>;
}

/** The outfit whose worn items a stowed frame can lack art for: held items draw their stowed look instead, and the call
 *  names those it hides (stowHidden). */
const withoutHeld = (m: Project['manifest'], outfit: Preset['items']): Preset['items'] =>
	Object.fromEntries(Object.entries(outfit).filter(([slot]) => !heldItem(m, { slot })));

/** Whether `item` lacks art in any of `cells`, judged by its cells where it has no coverage record (a stowed variant has
 *  none), as Studio and the runtime judge it (missingCells). */
const lacksCells = (
	p: Project,
	item: Item,
	clip: string,
	dir: DirectionName,
	cells: readonly number[]
) =>
	missingCells(p.manifest, item, clip, dir, cells, (layer, c, d, i) => layerCell(p, layer, c, d, i))
		.length > 0;

/** Worn held items a stowed view hides in `clip`, with the directions: every direction for an item without a stowed
 *  look, else those its look cannot show in (no art or no joint there). Studio's rule (presentation.ts stowHidden). */
function stowHidden(
	view: Project,
	outfit: Preset['items'],
	clip: string,
	dirs: readonly DirectionName[],
	cells: readonly number[]
) {
	const m = view.manifest,
		on = equipped(m, outfit),
		slotHidden = hiddenSlots(m, on),
		looks = shownItems(m, on, true);
	return on.flatMap((item) => {
		if (item.id === m.rig.baseItem || slotHidden.has(item.slot) || !heldItem(m, item)) return [];
		const look = looks.find((entry) => entry.variantOf === item.id && entry.stowed);
		if (!look)
			return [{ itemId: item.id, reason: `No stowed look. ${STOW_CALL} draws one (paid).` }];
		// Judged by its cells, as Studio and the runtime judge it: the stowed variant has no coverage record. A facing
		// the body is not drawn in shows nothing at all, so nothing is hidden there.
		const body = m.items.find((entry) => entry.id === m.rig.baseItem);
		const gaps = dirs.filter(
			(dir) => hasCells(m, body, clip, dir) && lacksCells(view, look, clip, dir, cells)
		);
		return gaps.length
			? [
					{
						itemId: item.id,
						directions: gaps,
						reason: m.items.find(({ id }) => id === item.id)?.keepInHand
							? 'It stays in the hand, but has no frames here.'
							: 'Its stowed look cannot show here.'
					}
				]
			: [];
	});
}

/** The frame every view of a call shares: the rig frame and the layers its views can draw, so unworn equipment with a large
 *  padding does not enlarge every composed frame. */
function sharedFrame(m: Project['manifest'], o: RenderOptions): Frame {
	const items = new Set<Item>(o.source ? [o.source] : []);
	for (const { only, outfit } of o.views) {
		if (only) {
			items.add(only);
			continue;
		}
		const on = new Set(equipped(m, outfit).map((it) => it.id));
		for (const it of m.items)
			if (on.has(it.id) || (it.variantOf && on.has(it.variantOf))) items.add(it);
	}
	return unionFrame([
		rigFrame(m.rig),
		...[...items].flatMap((it) => it.layers.map((l) => layerFrame(m.rig, l)))
	]);
}

function frameSheet(p: Project, o: RenderOptions) {
	const m = p.manifest;
	const anim = moveOf(p, o.move),
		frame = sharedFrame(m, o);
	const cells = [...new Set(o.frames?.length ? o.frames : Array(anim.cells).keys())];
	for (const cell of cells)
		if (!Number.isInteger(cell) || cell < 0 || cell >= anim.cells)
			throw new AgentError(`Frame ${cell} is outside ${anim.id} (0 to ${anim.cells - 1}).`);
	if (!cells.length) throw new AgentError(`Move "${anim.id}" has no frames.`, 'not_ready');
	checkWork(o.views.length * o.dirs.length * cells.length, frame);
	// The first view is the one checked for detached pixels (the item alone, or the composite); its cells outline them.
	// Each frame is composed once here to measure and check it, then again only when its page is painted.
	const digest = new DefectDigest();
	const pivot = { x: frame.x, y: frame.y };
	const specs: SheetSpec[] = o.views.map(({ label, kind, only, outfit }, index) => {
		const rows = o.dirs.map((dir) => {
			// A stowed look alone has a frame wherever its cells do: it carries no coverage record to read.
			const coverage = only?.stowed
				? (cell: number) => ({ covered: !lacksCells(p, only, anim.id, dir, [cell]) })
				: coverageOf(
						m,
						{ only, outfit: o.stowed ? withoutHeld(m, outfit) : outfit },
						anim.id,
						dir,
						o.followed ?? followInfo(p)
					);
			return {
				label: dir,
				cells: cells.map((cell): SheetCell => {
					const draw = only
						? () => itemOnly(p, only, anim.id, dir, cell, frame)
						: () => composeCell(p, outfit, anim.id, dir, cell, frame, o.stowed);
					const fields = coverage(cell);
					const image = draw();
					const marks =
						index === 0 && fields.covered ? digest.add({ direction: dir, frame: cell, image }) : [];
					return drawnCell(draw, image, { ...fields, ...(marks.length ? { marks } : {}) });
				})
			};
		});
		// A single frame compares all views side by side.
		return cells.length === 1
			? {
					label,
					kind,
					pivot,
					axes: { rows: 'frame', columns: 'direction' },
					columns: o.dirs,
					rows: [{ label: `frame ${cells[0]}`, cells: rows.map((row) => row.cells[0]) }]
				}
			: {
					label,
					kind,
					pivot,
					axes: { rows: 'direction', columns: 'frame' },
					columns: cells.map(String),
					rows
				};
	});
	const source = o.source;
	// Only the views the item was designed on: the others have no source to show.
	const dressed = source ? o.dirs.filter((dir) => source.dressed?.[dir]) : [];
	if (source && dressed.length) {
		const rig = rigFrame(m.rig);
		const nativeFrames = [rig, ...source.layers.map((l) => layerFrame(m.rig, l))];
		specs.push({
			label: `${source.name} source (dressed views)`,
			kind: 'source',
			axes: { rows: '', columns: 'direction' },
			columns: dressed,
			rows: [
				{
					label: 'source',
					cells: dressed.map((dir) => {
						const image = p.images.get(source.dressed![dir]!) ?? null;
						if (!image) return { image, covered: false };
						const native = nativeFrames.find(({ w, h }) => w === image.w && h === image.h) ?? rig;
						return {
							image,
							covered: true,
							offset: { x: frame.x - native.x, y: frame.y - native.y }
						};
					})
				}
			]
		});
	}
	const pages = planEvidence(specs, frame, o.scale);
	const { imageIndex } = o;
	if (imageIndex !== undefined && imageIndex >= pages.length)
		throw new AgentError(`imageIndex is outside the evidence list (0 to ${pages.length - 1}).`);
	const selected = imageIndex === undefined ? pages : [pages[imageIndex]];
	return {
		images: selected.map(({ spec, meta }) => ({
			label: meta.label,
			width: meta.width,
			height: meta.height,
			scale: meta.scale,
			page: spec
		})),
		evidence: pages.map(({ meta }) => meta),
		defects: digest.result() as unknown as Json
	};
}

function qaOf(it: Item) {
	const q = it.qa;
	if (!q) return null;
	const { cells, clips, ...summary } = q;
	return {
		...summary,
		measuredFrames: Object.keys(cells).length,
		moves: Object.fromEntries(
			Object.entries(clips).map(([clip, c]) => [
				clip,
				{
					status: c.status,
					strayPx: c.strayPx ?? 0,
					shiftedFrames: c.shiftedFrames ?? 0,
					hand: c.hand ?? null
				}
			])
		)
	};
}

export const wardrobeItem = (manifest: Project['manifest'], item: Item) =>
	item.id !== manifest.rig.baseItem && !item.variantOf && !outfitOnlyItem(item);

const itemHandedness = (manifest: Project['manifest'], item: Item) =>
	wardrobeItem(manifest, item) && handSide(manifest, item.slot) ? twoHanded(manifest, item) : null;

function itemFollow(manifest: Project['manifest'], item: Item | undefined) {
	if (!item || item.status !== 'accepted' || outfitOnlyItem(item)) return null;
	const joint = itemFollowJoint(manifest, item);
	if (!joint) return null;
	return {
		mode: followMode(manifest, item),
		categoryDefault: followDefault(
			manifest.slots.find(({ id }) => id === item.slot),
			manifest.rig
		),
		joint,
		override: item.follow ?? null
	};
}

async function stowSession(characterId: string, itemId: string) {
	const { stowDrawing, stowUnsaved } = await import('../stowLook.svelte.ts');
	return {
		drawing: stowDrawing(characterId, itemId),
		unsaved: stowUnsaved(characterId, itemId)
	};
}

/** `favorites`: the character's favorite item ids on this device. */
function itemSummary(p: Project, it: Item, outfit: Preset['items'], favorites: readonly string[]) {
	const m = p.manifest,
		cost = generationDetails(m, it).cost,
		worn = (outfit[it.slot] ?? null) === it.id;
	return {
		id: it.id,
		name: it.name,
		slot: it.slot,
		status: it.status ?? null,
		health: healthOf(m, it),
		worn,
		favorite: favorites.includes(it.id),
		// Layer rules edit_item sets: slots hidden while worn, tucked slots shown whole, and the worn items hiding it now.
		hides: hidesOf(m, it),
		untucks: it.untucks ?? [],
		hiddenBy: worn ? itemHiders(it.slot, m, outfit).map(({ id }) => id) : [],
		twoHanded: itemHandedness(m, it),
		// Held items only: whether it has put-away art (inspect_item stowedLook has the details), and whether it stays in
		// the hand instead (edit_item keepInHand).
		...(heldItem(m, it) && !it.variantOf
			? { hasStowedLook: !!it.stow, keepInHand: !!it.keepInHand }
			: {}),
		follow: itemFollow(m, it),
		moves: Object.keys(it.layers[0]?.cells ?? {}),
		// Material ids for set_color, so recoloring an item needs no guess from the colors section.
		materials: it.materials,
		qaStatus: it.qa?.status ?? null,
		cost: { generations: cost.generations, usd: cost.usd, unknownCalls: cost.unknown ?? 0 }
	};
}

/** A category as inspect_character and edit_slot report it: what edit_slot can change. */
export function categorySummary(m: Project['manifest'], cat: Category, outfit: Preset['items']) {
	const slot = m.slots.find(({ id }) => id === cat.key);
	return {
		slot: cat.key,
		label: cat.label,
		hidden: cat.hidden,
		worn: outfit[cat.key] ?? null,
		custom: cat.custom,
		worksLike: cat.profile,
		icon: iconOf(m, cat.key),
		hand: handSide(m, cat.key) ?? null,
		followJoint: followJoint(slot) ?? null,
		drawsAbove: drawsAbove(m, cat.key) || null,
		hint: slot?.promptTemplate ?? null
	};
}

const CONCISE_ITEMS = 30;

/** The slot ids and saved wardrobe items a summary lists; section categories and items hold the details. */
export function conciseWardrobe(
	m: Project['manifest'],
	limit = CONCISE_ITEMS
): Record<string, Json> {
	const cats = categories(m);
	const hiddenSlots = cats.filter(({ hidden }) => hidden).map(({ key }) => key);
	const items = m.items.filter((it) => it.id !== m.rig.baseItem && !it.variantOf);
	return {
		slots: cats.filter(({ hidden }) => !hidden).map(({ key }) => key),
		...(hiddenSlots.length && { hiddenSlots }),
		items: items.slice(0, limit).map(({ id, name, slot }) => ({ id, name, slot })),
		...(items.length > limit && { itemsTruncated: true })
	};
}

const INSPECT_PAGE_ROWS = 50;
// Reserve space for the rig facts, evidence metadata and the MCP response envelope.
const INSPECT_PAGE_BYTES = 32 * 1024;
const INSPECT_PART_LENGTH = 4096;
const inspectEncoder = new TextEncoder();

function playCandidates(
	roles: Partial<Record<LiveRole, RoleCandidate[]>> | undefined,
	role: LiveRole
) {
	return roles
		? (roles[role] ?? []).map(({ clip, directions }) => ({
				clip,
				directions,
				derivedFrom: parseDerivedClipId(clip)?.source ?? null
			}))
		: null;
}

function characterSections(args: Record<string, unknown>) {
	const { section, part } = args;
	const full = args.detail === 'full';
	const totals: Record<string, number> = {};
	const start = Number(args.offset ?? 0);
	if (section === undefined && (args.offset !== undefined || part !== undefined))
		throw new AgentError('Give a section when using offset or part.');
	const lists: Record<string, Json> = {};
	const pagination: Record<string, Json> = {};
	let remaining = INSPECT_PAGE_BYTES;
	let entry: Json | undefined;
	return {
		add<T>(key: string, rows: T[], summarize: (row: T) => Json) {
			totals[key] = rows.length;
			if (section === undefined ? !full : section !== key) return;
			const total = rows.length;
			if (start > total || (part !== undefined && start === total))
				throw new AgentError('The offset is outside this section. Start again at offset 0.');

			const page: Json[] = [];
			let offset = start;
			while (offset < Math.min(start + INSPECT_PAGE_ROWS, total)) {
				const row = summarize(rows[offset]);
				const json = JSON.stringify(row);
				// MCP wraps this JSON in a text block, escaping quotes and backslashes again.
				const bytes = inspectEncoder.encode(JSON.stringify(json)).length;
				if (part !== undefined || (section === key && !page.length && bytes > remaining)) {
					// A rare oversized entry can be read in full, even when it cannot fit on its own.
					const chars = [...json];
					const from = Number(part ?? 0) * INSPECT_PART_LENGTH;
					if (from >= chars.length)
						throw new AgentError('The part is outside this entry. Start again at part 0.');
					const to = from + INSPECT_PART_LENGTH;
					offset++;
					entry = {
						offset: start,
						part: Number(part ?? 0),
						json: chars.slice(from, to).join(''),
						nextPart: to < chars.length ? Number(part ?? 0) + 1 : null
					};
					break;
				}
				if (bytes > remaining) break;
				remaining -= bytes;
				page.push(row);
				offset++;
			}
			lists[key] = page;
			if (section === key || offset < total)
				pagination[key] = { total, nextOffset: offset < total ? offset : null };
		},
		result(): Record<string, Json> {
			if (!full && section === undefined) return { sections: totals };
			if (Object.keys(pagination).length) lists.pagination = pagination;
			if (entry) lists.entry = entry;
			return lists;
		}
	};
}

const STILL_GENERATING = (id: string) =>
	`Draft "${id}" is still generating. Wait with get_activity waitSeconds 25; do not cancel or restart it.`;

const COVERAGE_LIMIT = 20;
/** Followed facings are covered, as the export's notes say: the user sees the item there. */
const FOLLOWED_NOTE =
	'followedCoverage is covered: the item follows the body there with its Standing art (approximate frames), in Studio and every export. It is not missing; pose_equipment only replaces those with drawn frames if the user wants them.';

/** Follow is free but draws nothing, so an agent reads what it can fill before relying on it as a fix. */
const FOLLOW_REQUIREMENT =
	'Follow draws no new art. It fills a move facing only where the item has no frames and the body has frames and measured joints for every frame of that facing, or, for worn items in a move without any joints, where the body under the item looks the same in every frame; anywhere else the item stays hidden or keeps its drawn frames. It cannot fill a facing the body was never drawn in. Check with render_frames.';

/** The worn saved items' moves and directions without frames, which the export notes name and pose_equipment can fill.
 *  Unworn wardrobe items are left out: the user is dressing the worn look. Newest items come first (the wardrobe keeps
 *  them in the order they were added), so the item just made leads instead of an old gap. Called after the export
 *  finished, so a failed read is reported beside that success instead of replacing it. */
export async function missingCoverage(
	characterId: string,
	/** Only this item's gaps: where a just-saved item still needs pose_equipment. */
	itemId?: string
): Promise<Record<string, Json>> {
	let m, shown, worn;
	try {
		const source = await exportSource(characterId);
		m = source.project.manifest;
		shown = followView(source.project).manifest;
		worn = new Set(Object.values(source.look.items));
	} catch (error) {
		console.warn('PixelDoll could not list the frames the export left out.', error);
		return { coverageUnavailable: true };
	}
	const gaps: Json[] = [],
		followed: Json[] = [];
	for (const item of [...m.items].reverse()) {
		if (item.id === m.rig.baseItem || item.variantOf || item.status !== 'accepted') continue;
		if (!worn.has(item.id) || (itemId && item.id !== itemId)) continue;
		if (item.baseHash !== m.rig.baseHash) continue;
		for (const clip of m.rig.animations) {
			for (const [fixable, directions] of coverageGaps(m, item, clip.id, shown))
				if (fixable === 'followed')
					followed.push({
						itemId: item.id,
						item: item.name,
						moveId: clip.id,
						directions,
						via: 'follow'
					});
				else
					gaps.push({
						itemId: item.id,
						item: item.name,
						moveId: clip.id,
						directions,
						fixable,
						...(fixable === 'remake' && { slot: item.slot, prompt: item.prompt })
					});
		}
	}
	return {
		...(gaps.length && {
			missingCoverage: gaps.slice(0, COVERAGE_LIMIT),
			...(gaps.length > COVERAGE_LIMIT && { missingCoverageTruncated: true })
		}),
		...(followed.length && {
			followedCoverage: followed.slice(0, COVERAGE_LIMIT),
			...(followed.length > COVERAGE_LIMIT && { followedCoverageTruncated: true }),
			followNote: FOLLOWED_NOTE
		})
	};
}

const findDraft = (args: Record<string, unknown>) =>
	gens.find((g) => g.draft.rigId === args.characterId && g.draft.spec.id === args.draftId);

export function draftOn(args: Record<string, unknown>) {
	const draft = findDraft(args);
	if (!draft)
		throw new AgentError(
			`No draft "${String(args.draftId)}" on that character. If it was saved, use inspect_item with itemId; otherwise call get_activity.`,
			'not_found'
		);
	return draft;
}

export async function listed(id: string) {
	if (store.projects.some((p) => p.id === id)) return;
	if (!(await refreshProjects()))
		throw new AgentError('PixelDoll could not read the saved characters.', 'not_ready');
	if (!store.projects.some((p) => p.id === id))
		throw new AgentError(`No character "${id}". Call list_characters.`, 'not_found');
}

async function readSavedCharacter(id: string) {
	await listed(id);
	const result = await readCharacterForExport(id);
	if (result.missingImages || result.dressUnread)
		throw new AgentError(
			'Saved artwork or outfit could not be read. Try again shortly.',
			'not_ready'
		);
	return result;
}

export async function savedOutfitSource(
	characterId: string,
	outfitId: string,
	signal: AbortSignal
) {
	const source = await exportSource(characterId);
	checkAbort(signal);
	if (!source.project.manifest.presets.some((outfit) => outfit.id === outfitId))
		throw new AgentError(`No saved outfit "${outfitId}" on this character.`, 'not_found');
	return source;
}

export const freeTools: Record<string, ToolHandler> = {
	async list_characters(args, signal) {
		await ready(signal);
		if (!(await refreshProjects()))
			throw new AgentError('PixelDoll could not read the saved characters.', 'not_ready');
		checkAbort(signal);
		const { page, nextCursor } = pageAfter(
			store.projects,
			({ id }) => id,
			args.cursor,
			Number(args.limit ?? 50),
			'character list'
		);
		return {
			data: {
				open: doc.id,
				characters: page.map((p) => {
					const name = [...p.name];
					return {
						id: p.id,
						name: name.length > 200 ? `${name.slice(0, 200).join('')}…` : p.name,
						demo: p.demo,
						editable: isEditableCharacter(p.id),
						...(p.savedAt && { savedAt: p.savedAt }),
						...(p.facts && { facts: { frame: p.facts.frame, counts: p.facts.totals } })
					};
				}),
				nextCursor
			}
		};
	},
	async inspect_character(args, signal) {
		const c = await look(args.characterId, signal),
			p = c.project,
			m = p.manifest;
		const jobs = queue.snapshot().jobs;
		// The prepared display project may have split body layers. Rig readiness needs the raw saved record.
		const [{ addMove, moveReviews, record }, { currentLiveRoleChoices, exportPlayRoles }, mount] =
			await Promise.all([
				moveFacts(c.id, p),
				import('../experience/liveViews.ts'),
				args.section === undefined &&
					import('./playTools.ts').then(({ linkedMount }) => linkedMount(c.source))
			]);
		checkAbort(signal);
		const hasMeasuredRig = rigReady(record, false);
		const hasRegistration = Boolean(record?.character?.id);
		const references = record ? setupStandingChoices(c.source) : undefined;
		const referenceChoices = references?.needsReference ? references.choices : [];
		const unposed = setupRedoMoves(record);
		const moveAvailability: Json = addMove.canAdd
			? { canAdd: true }
			: { canAdd: false, code: addMove.code, reason: addMove.reason };
		const sections = characterSections(args);
		const itemExportIds = projectItemExportIds(m.items, m.rig.baseItem);
		const clipExportIds = new Map(playbackClips(m.rig.animations).map(({ key, id }) => [key, id]));
		const roleChoices = currentLiveRoleChoices(c.id);
		const roleEvidence = args.section === 'playRoles';
		const playable = roleEvidence ? exportPlayRoles(c.id, c.source) : undefined;
		sections.add('playRoles', [...LIVE_ROLES, 'fly' as const], (role): Json =>
			// Fly is what this character flies with, on foot and as a mount. Exports carry it in mount.json alone.
			role === 'fly'
				? {
						role,
						clipId: flightChoice(m.rig.animations, roleChoices) ?? null,
						automatic: automaticFlight(m.rig.animations, roleChoices) ?? null
					}
				: {
						role,
						clipId: chosenClip(m.rig.animations, roleChoices, role) ?? null,
						...(roleEvidence ? { candidates: playCandidates(playable, role) } : {})
					}
		);
		sections.add('moves', m.rig.animations, (a) => ({
			id: a.id,
			name: a.name ?? a.id,
			exportId: clipExportIds.get(a.id) ?? a.id,
			kind: clipKind(a),
			frames: a.cells,
			loop: a.loop,
			loopIntent: a.moveLoop ?? null,
			playback: a.frames,
			unposedDirections: m.rig.directions
				.filter(({ id, mirrorOf }) => !mirrorOf && unposedView(unposed, a, id))
				.map(({ id }) => id)
		}));
		sections.add('rigReferences', referenceChoices, (clip) => ({
			clipId: clip.id,
			name: clip.name ?? clip.id,
			kind: clipKind(clip)
		}));
		sections.add('categories', categories(m), (cat) => categorySummary(m, cat, c.outfit));
		const favorites = favoritesPreference(c.id).read();
		sections.add(
			'items',
			m.items.filter((it) => it.id !== m.rig.baseItem && !it.variantOf),
			(it) => ({
				...itemSummary(p, it, c.outfit, favorites),
				exportId: itemExportIds.get(it.id) ?? null
			})
		);
		sections.add('colors', m.materials, (mat) => ({
			material: mat.id,
			label: mat.label,
			// The body or wardrobe item this material colors, so "make the cape red" finds the cape's materials.
			owner: mat.owner,
			ownerName: m.items.find(({ id }) => id === mat.owner)?.name ?? null,
			variants: Object.keys(mat.variants),
			current: c.variants[mat.id] ?? null,
			// What a "#rrggbb" set_color is measured against: picking a color near it barely changes the material.
			color: rampColor(shownRamp(m, c.variants, mat))
		}));
		sections.add('outfits', m.presets, (o) => ({ id: o.id, name: o.name }));
		sections.add(
			'drafts',
			gens.filter((g) => g.draft.rigId === c.id),
			(g) => draftSummary(g, jobs)
		);
		sections.add('moveReviews', moveReviews, (review) => review);
		const access =
			args.section === 'actionPresets' && record?.character?.id && app.key && !app.keyRejected
				? await managedMoveAccess(app.key, record.character, c.source, signal)
				: undefined;
		checkAbort(signal);
		sections.add(
			'actionPresets',
			characterMoveActions(record ?? { manifest: m }, access?.bodyTemplate),
			(action) => {
				const warning = actionWarningKey(
					characterActionTemplate('pixminimax', action.native),
					action.skeleton
				);
				return {
					id: action.id,
					name: action.name,
					group: action.group,
					frames: action.frames ?? null,
					loop: action.loop,
					models: actionModels(action),
					...(action.skeleton && { wordingModel: 'skeleton-v3' }),
					...(warning && { warning: englishMessage(message(warning)) ?? null })
				};
			}
		);
		const full = args.detail === 'full' || args.section !== undefined;
		const rigSetup: Json = references
			? {
					hasMeasuredRig,
					hasRegistration,
					...(full && {
						standingReference: {
							canonicalClipId: references.canonical?.id ?? null,
							missingStandingOriginals: references.needsReference,
							availableChoices: referenceChoices.length
						}
					})
				}
			: null;
		// A section page is a follow-up read: the summary it came from already carries the header.
		const data: Record<string, Json> =
			args.section !== undefined
				? { id: c.id, ...sections.result() }
				: {
						id: c.id,
						name: m.name,
						...(full && { exportId: savedCharacterExportId(c.id, m.name, m.exportId) }),
						open: c.open,
						...(full && {
							history:
								c.open && doc.id === c.id && !openingProjectId()
									? {
											undo: historyStep(doc.undo),
											redo: historyStep(doc.redo),
											busy: historyBusy()
										}
									: null
						}),
						editable: isEditableCharacter(c.id),
						// The appearance text new Moves describe the body with; edit_identity description changes it.
						...(full && { description: record ? (characterLooks(record) ?? null) : null }),
						frame: m.rig.cell,
						view: m.rig.view ?? null,
						directions: m.rig.directions.map((d) => ({
							id: d.id,
							...(full || d.mirrorOf ? { mirrorOf: d.mirrorOf ?? null } : {})
						})),
						// Every view render_frames can show: these move ids in these directions.
						...(full
							? { clipIds: m.rig.animations.map((a) => a.id) }
							: {
									clips: m.rig.animations.map((a) => ({
										id: a.id,
										frames: a.cells,
										kind: clipKind(a)
									})),
									worn: Object.fromEntries(
										Object.entries(c.outfit).filter(([slot, item]) => item && slot !== 'body')
									),
									// Slot ids and saved items, so create_item and wear_items need no detail full read.
									...conciseWardrobe(m)
								}),
						...(full && {
							mountSeatOffsets: DIRECTIONS.flatMap((direction) => {
								const offset = availableMountSeat(m.rig, direction);
								return offset ? [{ direction, ...offset }] : [];
							}),
							swatches: Object.keys(SWATCHES)
						}),
						...mount,
						addMove: moveAvailability,
						rigSetup,
						...sections.result()
					};
		if (args.images !== true) return { data };
		checkAbort(signal);
		const move = moveOf(p, args.clipId);
		// Drawn as Play mode and every export show the character: joint follow fills item gaps.
		const { images, evidence, defects } = frameSheet(followView(p), {
			move: move.id,
			dirs: dirsOf(p, undefined),
			scale: Number(args.scale ?? 4),
			imageIndex: args.imageIndex as number | undefined,
			views: [
				{
					label: `${m.name}: ${move.id}, current outfit`,
					kind: 'frames',
					outfit: c.outfit
				}
			]
		});
		return { data: { ...data, evidence, defects }, images };
	},
	async inspect_item(args, signal) {
		await ready(signal);
		if (!!args.itemId === !!args.draftId)
			throw new AgentError('Give one saved itemId or one draftId.');
		if (args.draftId && !args.characterId) throw new AgentError('Give characterId with draftId.');
		const itemId = args.draftId ?? args.itemId;
		let draft = args.draftId ? findDraft(args) : undefined;
		let c: Awaited<ReturnType<typeof look>> | undefined;
		// A draft that saved meanwhile (a clean draft saves itself) is shown as the saved item it became.
		if (args.draftId && (!draft || draft.draft.acceptedAt)) {
			c = await look(args.characterId, signal);
			if (c.project.manifest.items.some(({ id }) => id === itemId)) draft = undefined;
			else draft = draftOn(args);
		}
		// A draft's frames are its own preview project: nothing to open or read.
		if (draft?.phase === 'review' && !store.results[draft.draft.spec.id])
			await readGenReview(draft);
		// A partial preview is still changing and has no candidateId, so a running draft is never reviewable.
		if (draft?.phase === 'running')
			throw new AgentError(STILL_GENERATING(draft.draft.spec.id), 'not_ready');
		checkAbort(signal);
		const preview = draft ? store.results[draft.draft.spec.id]?.preview : null;
		if (draft && !preview)
			throw new AgentError(
				`Draft "${draft.draft.spec.id}" has no frames yet (phase ${draft.phase}).`,
				'not_found'
			);
		c ??= preview ? undefined : await look(args.characterId, signal);
		const p = preview ?? c!.project,
			m = p.manifest;
		const it = m.items.find((x) => x.id === itemId);
		if (!it)
			throw new AgentError(
				draft
					? `Draft "${String(itemId)}" has no frames yet (phase ${draft.phase}).`
					: `No item "${String(itemId)}" on character "${c!.id}".`,
				'not_found'
			);
		const move = moveOf(p, args.clipId),
			dirs = dirsOf(p, args.directions),
			frames = args.frames as number[] | undefined,
			scale = Number(args.scale ?? 4);
		// A saved held item can be put away: its stowed look is its own art, shown instead of the hand art on request.
		const held = !draft && !it.variantOf && heldItem(m, it);
		const stowed = args.stowed === true;
		if (stowed && (!held || args.source === true))
			throw new AgentError(
				held
					? 'source shows the views the hand art was designed on: omit it with stowed.'
					: 'Only a saved item in a hand slot has a stowed look: omit stowed.'
			);
		const sheet = stowed ? stowView(p) : p;
		const shown = stowed
			? sheet.manifest.items.find((entry) => entry.variantOf === it.id && entry.stowed)
			: it;
		if (!shown)
			throw new AgentError(
				`This item has no stowed look yet, so it hides while stowed. ${STOW_CALL} draws one (paid); inspect_item without stowed has the price in stowedLook.`,
				'not_found'
			);
		const named = stowed ? `${it.name}, stowed,` : it.name;
		const { images, evidence, defects } = frameSheet(sheet, {
			move: move.id,
			dirs,
			frames,
			scale,
			imageIndex: args.imageIndex as number | undefined,
			views: [
				{
					label: `${named} alone: ${move.id}`,
					kind: 'item',
					outfit: {},
					only: shown
				},
				{
					label: `${named} on the base body: ${move.id}`,
					kind: 'worn',
					outfit: { ...baseOutfit(p), [it.slot]: it.id }
				}
			],
			...(args.source === true ? { source: it } : {}),
			...(stowed && { stowed })
		});
		// Studio's session state for the look (being drawn, or drawn and not saved) exists only for the open character.
		const live = held && c!.open ? await stowSession(c!.id, it.id) : {};
		const candidateId = draft ? await draftCandidateId(draft) : undefined;
		checkAbort(signal);
		return {
			data: {
				...(draft
					? draftSummary(draft, queue.snapshot().jobs)
					: itemSummary(p, it, c!.outfit, favoritesPreference(c!.id).read())),
				prompt: it.prompt ?? null,
				...(args.detail === 'full' && { route: it.route ?? null }),
				qa:
					args.detail === 'full'
						? (qaOf(it) as Json)
						: it.qa
							? {
									status: it.qa.status,
									issues: qaReasons(
										it.qa,
										!!handSide(m, it.slot),
										it.route === 'skeleton-pose' && it,
										m.rig
									)
								}
							: null,
				designWarnings: it.designWarnings ?? [],
				frameEdits: it.frameEdits?.length ?? 0,
				...(held && { stowedLook: (await import('./stowFacts.ts')).stowFacts(p, it, live) }),
				...(stowed && { stowed: true }),
				...(candidateId ? { candidateId } : {}),
				// A saved item names the moves it still lacks, so the next steps pose it with real ids.
				...(!draft && (await missingCoverage(c!.id, it.id))),
				evidence,
				defects
			},
			images
		};
	},
	async render_frames(args, signal) {
		if (
			(args.playRole !== undefined || args.mounted === true) &&
			(args.review === true || args.clipId !== undefined)
		)
			throw new AgentError(
				'playRole and mounted choose the clip Play uses: omit clipId and review.'
			);
		if (args.mounted === true && (args.playRole !== undefined || args.frames !== undefined))
			throw new AgentError('mounted shows the first step on the mount: omit playRole and frames.');
		const stowed = args.stowed === true;
		if (stowed && args.review === true)
			throw new AgentError('stowed shows saved frames: omit review.');
		if (args.review === true) return renderReview(args, signal);
		const c = await look(args.characterId, signal),
			p = c.project;
		const overrides = Object.entries((args.outfit ?? {}) as Record<string, unknown>);
		const requested: Preset['items'] = {};
		// Draft ids are what wear_items wears too, so a draft previews here before it is accepted.
		const draftSlots = new Map(
			gens
				.filter((g) => g.draft.rigId === c.id && g.phase !== 'failed')
				.map((g) => [g.draft.spec.id, g.draft.spec.slot])
		);
		const requestedDrafts: Record<string, string> = {};
		for (const [slot, id] of overrides) {
			if (!validEquipment(p.manifest, slot, null))
				throw unknownSlot(
					slot,
					p.manifest.slots.map((s) => s.id)
				);
			if (typeof id === 'string' && draftSlots.get(id) === slot) {
				if (!c.open) throw notOpenCharacter(c.id);
				requestedDrafts[slot] = id;
				continue;
			}
			if (
				(id !== null && typeof id !== 'string') ||
				!validEquipment(p.manifest, slot, id as string | null)
			)
				throw new AgentError(
					`No item "${String(id)}" in slot "${slot}". Read inspect_character section items.`,
					'not_found'
				);
			requested[slot] = id as string | null;
		}
		let outfit = c.outfit;
		const overridden = (slot: string) =>
			Object.hasOwn(requested, slot) || Object.hasOwn(requestedDrafts, slot);
		if (overrides.length) {
			const saved = c.open ? doc.items : c.outfit;
			const savedManifest = (c.open && store.project?.manifest) || p.manifest;
			const changedHands = Object.entries(requested).filter(
				([slot, id]) => id && id !== saved[slot] && handSide(savedManifest, slot)
			);
			const keep = changedHands.length === 1 ? changedHands[0][0] : undefined;
			outfit = settleHands(savedManifest, { ...saved, ...requested }, keep).items;
			if (c.open) {
				// A draft can hide saved artwork without unequipping it. Apply edits to the saved
				// outfit first, then resolve the temporary layers that survived those edits.
				const untouched = (slot: string) =>
					!overridden(slot) && (saved[slot] ?? null) === (outfit[slot] ?? null);
				const previews = Object.fromEntries(
					Object.entries(sharedPreviews.slots)
						.filter(([slot]) => untouched(slot))
						.map(([slot, { copy }]) => [slot, copy.item.id])
				);
				for (const [slot, id] of overrides) {
					if (!id || outfit[slot] !== id || !handSide(p.manifest, slot)) continue;
					const shown = settleHands(p.manifest, { ...outfit, ...previews }, slot).items;
					for (const preview of Object.keys(previews))
						if (!shown[preview]) delete previews[preview];
				}
				const drafts = {
					...Object.fromEntries(Object.entries(doc.drafts).filter(([slot]) => untouched(slot))),
					...requestedDrafts
				};
				const previewHand =
					Object.keys(drafts).find((slot) => handSide(p.manifest, slot)) ??
					Object.keys(previews)
						.reverse()
						.find((slot) => handSide(p.manifest, slot));
				outfit = settleHands(p.manifest, { ...outfit, ...previews, ...drafts }, previewHand).items;
			}
		}
		const dirs = dirsOf(p, args.directions);
		const scale = Number(args.scale ?? 4),
			imageIndex = args.imageIndex as number | undefined;
		const playTools = await import('./playTools.ts');
		if (args.mounted === true) {
			const ride = await playTools.renderMounted(c.id, p, outfit, dirs, scale, imageIndex, stowed);
			if (!stowed) return ride;
			// What Stow hides on the mount, by the Riding pose's clip and the facing each direction draws.
			const view = stowView(followView(p)),
				byClip = new Map<string, DirectionName[]>();
			for (const rider of ride.data.mounted as { clipId?: string; drawnFacing?: DirectionName }[])
				if (rider.clipId && rider.drawnFacing)
					byClip.set(rider.clipId, [...(byClip.get(rider.clipId) ?? []), rider.drawnFacing]);
			const put = [...byClip].flatMap(([clipId, facings]) => {
				const clip = view.manifest.rig.animations.find(({ id }) => id === clipId);
				return clip ? stowHidden(view, outfit, clip.id, facings, [clip.frames[0]?.cell ?? 0]) : [];
			});
			return {
				...ride,
				data: { ...ride.data, ...(put.length && { stowHidden: put as Json }) }
			};
		}
		// A Play action's clip may be made from another clip's frames, as Play and exports make it.
		const play =
			args.playRole === undefined
				? undefined
				: await playTools.playClip(c.id, p, args.playRole as LiveRole, dirs, stowed);
		const shown = play?.project ?? p;
		const move = moveOf(shown, play?.clip ?? args.clipId);
		// Drawn as Play mode and every export show the character: joint follow fills item gaps, and Stow puts held items
		// away as their stowed looks.
		const followed = followView(shown),
			view = play?.drawn ? shown : stowed ? stowView(followed) : followed;
		const shownDirs = play?.dirs ?? dirs,
			frames = args.frames as number[] | undefined;
		const { images, evidence, defects } = frameSheet(view, {
			move: move.id,
			dirs: shownDirs,
			frames,
			scale,
			imageIndex,
			views: [
				{
					label: `${p.manifest.name}: ${move.id}${stowed ? ' (stowed)' : ''}`,
					kind: 'frames',
					outfit
				}
			],
			...(stowed && { stowed, followed: followInfo(followed) })
		});
		const put = stowed
			? stowHidden(
					view,
					outfit,
					move.id,
					shownDirs,
					frames?.length ? frames : [...Array(move.cells).keys()]
				)
			: [];
		return {
			data: {
				characterId: c.id,
				clipId: play?.clipId ?? move.id,
				...(play && { play: play.facts }),
				playback: move.frames,
				loop: move.loop,
				loopIntent: move.moveLoop ?? null,
				outfit: outfit as Json,
				...(stowed && { stowed: true, ...(put.length && { stowHidden: put as Json }) }),
				evidence,
				defects
			},
			images
		};
	},
	async open_character(args, signal) {
		await ready(signal);
		const id = String(args.characterId);
		await listed(id);
		checkAbort(signal);
		if (doc.id !== id) await openProject(id);
		await ready(signal);
		if (doc.id !== id || doc.error)
			throw new AgentError(
				`Character "${id}" could not be opened. Try again shortly.`,
				'not_ready'
			);
		return { data: { id, name: store.project?.manifest.name ?? '' } };
	},
	async copy_demo_character(_args, signal) {
		await ready(signal);
		const demo = await readSavedCharacter(DEMO);
		const { saveCopy, savedCopyId } = await import('../create.ts');
		const reused = !!(await get('projects', savedCopyId(demo.project.manifest)));
		checkAbort(signal);
		const id = await saveCopy(demo.project, 'Adventurer copy', DEMO);
		const refreshed = await refreshProjects();
		return {
			data: {
				characterId: id,
				reused,
				...(reused && {
					note: 'This is the existing demo copy, with any earlier edits, items and moves. No new copy was made.'
				}),
				open: doc.id === id,
				libraryRefreshed: refreshed
			}
		};
	},
	async wear_items(args, signal) {
		await ready(signal);
		const { id, project } = editing(args.characterId),
			m = project.manifest;
		const change = planOutfit({
			manifest: m,
			drafts: gens
				.filter((g) => g.draft.rigId === id && g.phase !== 'failed')
				.map((g) => ({ id: g.draft.spec.id, slot: g.draft.spec.slot })),
			wear: (args.wear as string[] | undefined) ?? [],
			takeOff: (args.takeOff as string[] | undefined) ?? []
		});
		const edits = Object.entries(change.items).filter(
			([slot, itemId]) => (doc.items[slot] ?? null) !== itemId
		);
		const names = edits.flatMap(([, itemId]) =>
			itemId ? [m.items.find((it) => it.id === itemId)!.name] : []
		);
		const drafts = Object.entries(change.drafts).filter(
			([slot, draftId]) => (doc.drafts[slot] ?? null) !== draftId
		);
		const before = { ...view.items };
		const requestedItems = { ...doc.items, ...change.items };
		const slots = Object.keys({ ...change.items, ...change.drafts });
		for (const slot of slots) discardSharedPreview(slot);
		if (edits.length)
			commit(
				names.length
					? message('history.wear', { name: names.join(', ') })
					: message('history.takeOff'),
				() => {
					for (const [slot, itemId] of edits) doc.items[slot] = itemId;
				},
				{ quiet: true }
			);
		for (const [slot, itemId] of Object.entries(change.items))
			if (itemId && doc.items[slot] === itemId) reconcileWornPreview(slot);
		// Studio treats draft previews as temporary. A preview-only change should not consume an Undo step.
		for (const [slot, draftId] of drafts)
			if (draftId) wearDraft(draftId);
			else delete doc.drafts[slot];
		const persistence = edits.length ? await saved() : {};
		editing(id);
		const after = { ...view.items };
		const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(
			(slot) => {
				const from = before[slot] ?? null,
					to = after[slot] ?? null;
				return from === to ? [] : [{ slot, from, to }];
			}
		);
		const alsoTookOff = Object.entries(requestedItems).flatMap(([slot, item]) =>
			item && !doc.items[slot] ? [{ slot, item }] : []
		);
		return {
			data: {
				worn: after as Json,
				changed: changes.length > 0,
				changes,
				unchanged: slots.filter((slot) => !changes.some((change) => change.slot === slot)),
				alsoTookOff,
				...persistence
			}
		};
	},
	async set_color(args, signal) {
		await ready(signal);
		const { project } = editing(args.characterId);
		if (args.reset === true) {
			if (args.material !== undefined || args.variant !== undefined)
				throw new AgentError(
					'reset takes no material or variant. To restore one material, omit reset and variant.'
				);
			const m = project.manifest;
			const item =
				args.itemId === undefined ? undefined : m.items.find(({ id }) => id === args.itemId);
			if (args.itemId !== undefined && !item)
				throw new AgentError(`No item "${String(args.itemId)}".`, 'not_found');
			const ids = item && m.materials.filter((x) => x.owner === item.id).map((x) => x.id);
			const cleared = Object.keys(doc.variants).filter((id) => !ids || ids.includes(id));
			// As in Studio, a reset with nothing to reset adds no undo step.
			if (cleared.length)
				resetColors(
					ids,
					item
						? message('colorSections.resetLowerColors', { lower: item.name })
						: message('colorSections.resetAllColors')
				);
			return {
				data: {
					itemId: item?.id ?? null,
					reset: cleared,
					changed: cleared.length > 0,
					...(await saved())
				}
			};
		}
		if (args.material === undefined)
			throw new AgentError('Give material, or reset true to restore default colors.');
		if (args.itemId !== undefined) throw new AgentError('itemId goes with reset true.');
		const mat = project.manifest.materials.find((x) => x.id === args.material);
		if (!mat) throw new AgentError(`No material "${String(args.material)}".`, 'not_found');
		if (mat.linkTo)
			throw new AgentError(`This material follows "${mat.linkTo}". Set that material instead.`);
		const v = args.variant as string | undefined;
		if (v !== undefined) {
			const swatch = v.startsWith('tint:') ? v.slice(5) : v;
			const inherited =
				!Object.hasOwn(mat.variants, v) &&
				(v in mat.variants || (swatch in SWATCHES && !Object.hasOwn(SWATCHES, swatch)));
			if (inherited || !Array.isArray(variantRampOf(mat, v)))
				throw new AgentError(
					`No color "${v}". Use one of this material's variants (${Object.keys(mat.variants).join(', ') || 'none'}), a swatch (${Object.keys(SWATCHES).join(', ')}), any #rrggbb, or tint: followed by a swatch or #rrggbb to keep the shading.`
				);
		}
		const m = project.manifest,
			before = shownRamp(m, doc.variants, mat);
		setVariant(mat.id, v ?? null);
		const after = shownRamp(m, doc.variants, mat);
		const distance = rampDistance(before, after);
		// The tone advice is for a color picked by value; a reset or a repeated name only reports that nothing changed.
		const picked = !!v && (v.startsWith('#') || v.startsWith('tint:'));
		return {
			data: {
				material: mat.id,
				variant: v ?? null,
				color: rampColor(after),
				...(distance === 0 && { changed: false }),
				...(picked &&
					distance < BARELY_VISIBLE && {
						note: `Barely visible: the material already shows about ${rampColor(before)}. A #rrggbb sets the material's average tone and keeps its shading, so pick a clearly lighter, darker or different color, a swatch, or tint:.`
					}),
				...(await saved())
			}
		};
	},
	async set_play_role(args, signal) {
		await ready(signal);
		const { id, project } = editing(args.characterId);
		const { setPlayRole } = await import('./playTools.ts');
		checkAbort(signal);
		return { data: await setPlayRole(id, project, args) };
	},
	async set_item_handedness(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const { manifest } = project;
		const item = manifest.items.find(({ id }) => id === args.itemId);
		if (!item)
			throw new AgentError(
				'Choose a saved item from inspect_character with section items.',
				'not_found'
			);
		if (itemHandedness(manifest, item) === null)
			throw new AgentError('Handedness can be set for a saved held Wardrobe item.', 'unsupported');
		checkAbort(signal);
		const before = { ...view.items };
		const requested = args.twoHanded === true;
		const changed = toggleTwoHanded(item.id, requested);
		const unequipped = Object.entries(before).flatMap(([slot, itemId]) =>
			itemId && view.items[slot] !== itemId && (itemId !== item.id || doc.items[slot] !== itemId)
				? [{ slot, itemId }]
				: []
		);
		const persistence = await saved();
		const current = doc.id === id && !openingProjectId() ? store.project?.manifest : undefined;
		const savedItem = current?.items.find(({ id }) => id === item.id);
		const actual = current && savedItem ? itemHandedness(current, savedItem) : null;
		return {
			data: {
				characterId: id,
				itemId: item.id,
				twoHanded: actual,
				changed,
				unequipped: current
					? unequipped.filter(({ slot, itemId }) => view.items[slot] !== itemId)
					: unequipped,
				saved: persistence.saved && actual === requested
			}
		};
	},
	async make_frame_room(args, signal, session) {
		await ready(signal);
		const { id } = editingSaved(args.characterId);
		const draft = gens.find((g) => g.draft.rigId === id && !g.draft.acceptedAt);
		if (draft) throw await frameDraftBlock(draft, session);
		checkAbort(signal);
		const before = store.project?.manifest.rig.cell.w ?? null;
		try {
			// Studio's free Make room: the same reframe, saved as one undoable Adjust frame step.
			await makeRoomFor(id);
		} catch (error) {
			if (error instanceof LocalizedError && error.translation.key === 'adjustFrame.roomy')
				return { data: { characterId: id, changed: false, note: error.message } };
			// Studio's Make room refuses the same way: reframing would invalidate the reviewed body fitting.
			if (
				error instanceof LocalizedError &&
				error.translation.key === 'imageEditor.fittingChangeBlocked'
			)
				throw new AgentError(
					'Make room cannot change this character: it has a saved body fitting review, which a new frame would invalidate. Describe a smaller motion for add_move instead, or, only if the user agrees, start it with acceptWarnings so frames may be cut at the edge.',
					'unsupported'
				);
			throw error;
		}
		const after = (await get<StoredProject>('projects', id))?.manifest.rig.cell.w ?? null;
		return {
			data: {
				characterId: id,
				changed: true,
				frame: { before, after },
				note: 'Saved for free. undo reverts it. Price the move again: its dry run checks the room anew.',
				...(doc.id === id && { history: { undo: historyStep(doc.undo) } })
			}
		};
	},
	async set_item_follow(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const { manifest } = project;
		const ids = Array.isArray(args.itemIds) ? (args.itemIds as string[]) : [args.itemId as string];
		if (!ids.every(Boolean) || (args.itemId !== undefined && args.itemIds !== undefined))
			throw new AgentError('Pass itemId for one item or itemIds for several.');
		const mode = args.mode as FollowMode | 'category';
		// Every item is checked before any changes, so a refused one leaves the others as they were.
		const targets = ids.map((itemId) => {
			const item = manifest.items.find(({ id }) => id === itemId);
			if (!item)
				throw new AgentError(
					`No saved item "${itemId}". Choose one from inspect_character with section items.`,
					'not_found'
				);
			const previous = itemFollow(manifest, item);
			if (!previous)
				throw new AgentError(
					`${item.name} has no follow rule: choose accepted Wardrobe items fitted to this body in a category with a follow joint.`,
					'unsupported'
				);
			const override = followOverride(mode, previous.categoryDefault);
			return { item, override, changed: item.follow !== override };
		});
		checkAbort(signal);
		for (const { item, override, changed } of targets) if (changed) setFollow(item.id, override);
		const persistence = await saved();
		const stillOpen = () => doc.id === id && !openingProjectId();
		let stored: StoredProject | undefined;
		let warning: string | undefined;
		if (persistence.saved && stillOpen()) {
			try {
				stored = await get<StoredProject>('projects', id);
			} catch {
				warning =
					'PixelDoll could not read the saved follow rule. Inspect the character before retrying.';
			}
		}
		const current = stillOpen() ? store.project?.manifest : undefined;
		const setting = (m: Project['manifest'] | undefined, itemId: string) =>
			m
				? itemFollow(
						m,
						m.items.find(({ id }) => id === itemId)
					)
				: null;
		const results = targets.map(({ item, override, changed }) => {
			const follow = setting(current, item.id);
			return {
				itemId: item.id,
				follow,
				changed,
				saved:
					!!follow &&
					follow.override === (override ?? null) &&
					(mode === 'category' || follow.mode === mode) &&
					stableStringify(follow) === stableStringify(setting(stored?.manifest, item.id))
			};
		});
		return {
			data: {
				requirement: FOLLOW_REQUIREMENT,
				characterId: id,
				...(args.itemIds === undefined ? results[0] : { items: results }),
				...(warning && { warning })
			}
		};
	},
	async adjust_item_layer_order(args, signal) {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const { manifest } = project;
		const item = manifest.items.find(({ id }) => id === args.itemId);
		if (!item)
			throw new AgentError(
				'Choose a saved item from inspect_character with section items.',
				'not_found'
			);
		if (!wardrobeItem(manifest, item))
			throw new AgentError('Layer order can be adjusted for saved Wardrobe items.', 'unsupported');
		const clip = manifest.rig.animations.find(({ id }) => id === args.clipId);
		const facing = manifest.rig.directions.find(({ id }) => id === args.direction)?.id;
		const slot = manifest.slots.find(({ id }) => id === item.slot);
		if (!clip || !facing || !slot)
			throw new AgentError(
				'Choose a clip and direction from inspect_character, and an item from section items.',
				'not_found'
			);
		const onlyFacing = args.onlyDirection === true;
		const context = {
			characterId: id,
			itemId: item.id,
			slot: slot.id,
			clipId: clip.id,
			direction: facing,
			onlyDirection: onlyFacing
		};
		const revision = doc.rev;
		const orderRevision = await sha256(
			stableStringify({ ...context, revision, project: layerProjectId(project) })
		);
		checkAbort(signal);
		const stale = () =>
			new AgentError(
				'The layer order changed. Call adjust_item_layer_order without step to inspect it again.',
				'not_ready'
			);
		if (editing(id).project !== project || doc.rev !== revision) throw stale();
		const { step } = args;
		if (step === 'reset') {
			// Studio's Reset order: the category's authored front order, for every clip and facing.
			const ladder = defaultFrontOrder(manifest, item);
			const changed =
				stableStringify(slot.zOverrides?.filter((rule) => rule.layer === 'fg') ?? []) !==
				stableStringify(ladder);
			if (changed) resetLayer(item.id, ladder);
			return { data: { ...context, step, changed, ...(await saved()) } };
		}
		if (step !== undefined && step !== 'forward' && step !== 'backward')
			throw new AgentError('Choose a forward, backward or reset layer step.');
		if (step && typeof args.expectedRevision !== 'string')
			throw new AgentError('Pass expectedRevision from an inspection with the same context.');
		if (step && args.expectedRevision !== orderRevision) throw stale();
		if (doc.items[item.slot] === item.id && !doc.drafts[item.slot] && itemHiders(item.slot).length)
			throw new AgentError(
				'The item is hidden by the current outfit. Show it before changing its layer order.',
				'not_ready'
			);
		const position = itemLayerPosition(item.id, clip.id, facing, onlyFacing);
		if (!position)
			throw new AgentError(
				'The item has no foreground layer to order in this clip and facing.',
				'not_ready'
			);
		const { ahead, behind } = itemLayerNeighbors(item.id, clip.id, facing, onlyFacing);
		if (!step) {
			const neighbor = (value: typeof ahead) =>
				value ? { ...value, name: value.name.slice(0, 160) } : null;
			return {
				data: {
					...context,
					...position,
					ahead: neighbor(ahead),
					behind: neighbor(behind),
					revision: orderRevision
				}
			};
		}
		const crossing = step === 'forward' ? ahead : behind;
		if (!crossing)
			throw new AgentError('There is no overlapping layer in that direction.', 'not_ready');
		const delta = step === 'forward' ? 1 : -1;
		const playbackFrame = moveLayer(
			item.id,
			delta,
			onlyFacing,
			clip.id,
			facing,
			defaultFrontOrder(manifest, item)
		);
		if (playbackFrame === undefined)
			throw new AgentError('There is no overlapping layer in that direction.', 'not_ready');
		const requestedRules = stableStringify(slot.zOverrides ?? []);
		const persistence = await saved();
		const current = doc.id === id && !openingProjectId() ? store.project?.manifest : undefined;
		const savedSlot = current?.slots.find(({ id }) => id === slot.id);
		return {
			data: {
				...context,
				step,
				// The saved frame (cell) as render_frames numbers it, where the change shows.
				visibleFrame: clip.frames[playbackFrame]?.cell ?? null,
				visibleDirection: crossing.facing,
				changed: true,
				saved:
					persistence.saved &&
					!!savedSlot &&
					stableStringify(savedSlot.zOverrides ?? []) === requestedRules
			}
		};
	},
	async set_mount_seat(args, signal) {
		await ready(signal);
		const { id, project } = editing(args.characterId);
		const rig = project.manifest.rig;
		const facing = DIRECTIONS.find((direction) => direction === args.direction);
		const before = facing && availableMountSeat(rig, facing);
		if (!facing || !before)
			throw new AgentError(
				'Choose a direction from mountSeatOffsets in inspect_character with detail full.',
				'not_found'
			);
		const after = { x: Number(args.x), y: Number(args.y) };
		if (!validMountSeatOffset(after))
			throw new AgentError(
				`Use whole-pixel offsets between -${MAX_MOUNT_SEAT_OFFSET} and ${MAX_MOUNT_SEAT_OFFSET}.`
			);
		try {
			const offsets = await saveMountSeatOffsets(id, [{ facing, before, after }], (storedRig) => {
				checkAbort(signal);
				if (storedRig && !availableMountSeat(storedRig, facing))
					throw new AgentError(
						'That direction is no longer available. Inspect the character again.',
						'not_found'
					);
			});
			const offset = mountSeatOffset({ mountSeatOffsets: offsets }, facing);
			return {
				data: {
					characterId: id,
					direction: facing,
					offset: { ...offset },
					automatic: offset.x === 0 && offset.y === 0,
					saved: true
				}
			};
		} catch (error) {
			if (error instanceof LocalizedError && error.translation.key === 'settings.seatChanged')
				throw new AgentError('The saved seat changed. Inspect the character and retry.', 'busy');
			throw error;
		}
	},
	async wear_outfit(args, signal) {
		await ready(signal);
		const { id, project } = editing(args.characterId);
		const outfit = project.manifest.presets.find((o) => o.id === args.outfitId);
		if (!outfit) throw new AgentError(`No outfit "${String(args.outfitId)}".`, 'not_found');
		const clearedDrafts = Object.keys(doc.drafts).length;
		applyPreset(outfit);
		doc.drafts = {};
		const persistence = await saved();
		editing(id);
		return {
			data: {
				outfitId: outfit.id,
				clearedDrafts,
				worn: { ...view.items } as Json,
				...persistence
			}
		};
	},
	async save_outfit(args, signal) {
		await ready(signal);
		editing(args.characterId);
		const name = String(args.name).trim();
		if (!name) throw new AgentError('input.name must not be empty.');
		let destination: { outfitId: string; characterId: string } | undefined;
		const applied = await savePreset(name, (outfitId, characterId) => {
			destination = { outfitId, characterId };
		});
		if (!applied || !destination)
			throw new AgentError(
				'PixelDoll could not save the outfit. Call inspect_character, then try again.',
				'failed'
			);
		return { data: { ...destination, ...(await saved()) } };
	},
	async edit_identity(args, signal): Promise<ToolResult> {
		await ready(signal);
		const { id, project } = editingSaved(args.characterId);
		const { itemId, clipId, outfitId, name, exportId, description } = args as Record<
			string,
			string | undefined
		>;
		if ([itemId, clipId, outfitId].filter((target) => target !== undefined).length > 1)
			throw new AgentError('Choose one saved item, clip or outfit to edit.');
		if (description !== undefined && (itemId || clipId || outfitId))
			throw new AgentError(
				'description belongs to the character: omit itemId, clipId and outfitId.'
			);
		if (name === undefined && exportId === undefined && description === undefined)
			throw new AgentError('Provide the name, the Export ID, or the description.');
		if (outfitId !== undefined) {
			const outfits = project.manifest.presets;
			const before = outfits.find((outfit) => outfit.id === outfitId);
			if (!before)
				throw new AgentError(
					`No saved outfit "${outfitId}". Outfits: ${outfits.map((o) => o.id).join(', ') || 'none'}.`,
					'not_found'
				);
			const changed =
				(name !== undefined && name.trim() !== before.name) ||
				(exportId !== undefined && exportId !== before.id);
			try {
				// An unchanged outfit adds no undo step; a refused name or ID throws before anything changes.
				if (changed) renameOutfit(outfitId, name, exportId);
			} catch (error) {
				if (error instanceof LocalizedError) throw new AgentError(error.message);
				throw error;
			}
			const after = project.manifest.presets.find((outfit) => outfit.id === (exportId ?? outfitId));
			return {
				data: {
					characterId: id,
					outfitId: after?.id ?? outfitId,
					name: after?.name ?? before.name,
					changed,
					...(await saved())
				}
			};
		}
		if (name === undefined && exportId === undefined) {
			await saveDescription(id, description!);
			checkAbort(signal);
			return { data: { characterId: id, description: description!.trim(), saved: true } };
		}
		let result;
		try {
			result = await saveIdentity(id, { itemId, moveId: clipId }, name, exportId, () => {
				checkAbort(signal);
				editing(id);
			});
		} catch (error) {
			if (error instanceof LocalizedError && error.translation.key.startsWith('renameSheet.')) {
				const missing =
					error.translation.key === 'renameSheet.itemMissing' ||
					error.translation.key === 'renameSheet.moveMissing';
				throw new AgentError(error.message, missing ? 'not_found' : 'invalid');
			}
			throw error;
		}
		if (!result) throw new AgentError('PixelDoll could not confirm the saved identity.', 'failed');
		const warnings =
			!itemId &&
			!clipId &&
			store.projects.some((project) => project.id !== id && project.exportId === result.exportId)
				? [displayMessage(message('renameSheet.characterIdConflict'))]
				: [];
		if (description !== undefined) await saveDescription(id, description);
		return {
			data: {
				characterId: id,
				itemId: itemId ?? null,
				clipId: clipId ?? null,
				...result,
				...(description !== undefined && { description: description.trim() }),
				warnings,
				saved: true
			}
		};
	},
	async capture_state(args, signal) {
		await ready(signal);
		const { stateId, stateCaptureSource, captureState } = await import('../moveActions.svelte.ts');
		checkAbort(signal);
		const { id, project } = editingSaved(args.characterId);
		const clipId = moveOf(project, args.sourceClipId).id;
		const cell = Number(args.frame);
		const source = stateCaptureSource(project.manifest, clipId);
		const frame = source ? playbackIndexOf(source.move, cell) : -1;
		if (!source || frame < 0 || !source.drawn.some(({ id }) => source.cells[id]?.[cell]))
			throw new AgentError('Choose a frame with saved body artwork in the source clip.', 'invalid');
		const destination = stateId(String(args.name));
		if (!destination) throw new AgentError('Choose a State name.');
		try {
			await captureState(id, clipId, frame, destination, source.version, () => checkAbort(signal));
		} catch (error) {
			if (error instanceof LocalizedError) {
				switch (error.translation.key) {
					case 'stateCapture.takenName':
						throw new AgentError(
							`State name "${destination}" is already used or pending. Check inspect_character and get_activity for the original result before choosing another name.`
						);
					case 'stateCapture.concurrentEdit':
						throw new AgentError(
							'The saved source changed. Inspect the clip again before retrying.',
							'busy'
						);
					case 'stateCapture.blocked':
						throw new AgentError(
							'Resolve the character’s pending work before capturing a State.',
							'busy'
						);
					case 'moveRemoval.selectedCharacterChanged':
						throw new AgentError(
							'The selected character changed. Open the intended character before retrying.',
							'not_ready'
						);
					case 'detailsSheet.notSaved':
						throw new AgentError('The character is no longer saved.', 'not_found');
					case 'imageEditor.fittingChangeBlocked':
						throw new AgentError(
							'This frame could not be captured with the current body fitting. Ask the user to review its fitting in PixelDoll.',
							'needs_user'
						);
				}
			}
			throw error;
		}
		return {
			data: {
				characterId: id,
				stateId: destination,
				sourceClipId: clipId,
				frame: cell,
				saved: true
			}
		};
	},
	async undo(args, signal) {
		await ready(signal);
		editing(args.characterId);
		checkHistoryStep(doc.undo, args.expectedStepId);
		const step = doc.undo.at(-1);
		if (!step) throw new AgentError('Nothing to undo.');
		let applied = false;
		await undo(() => {
			applied = true;
		});
		if (!applied || doc.id !== args.characterId)
			throw new AgentError(
				'PixelDoll could not report a confirmed undo. Call inspect_character before undoing again.',
				'failed'
			);
		return {
			data: {
				undone: displayMessage(step.label),
				canUndo: doc.undo.length > 0,
				canRedo: doc.redo.length > 0,
				...(await saved())
			}
		};
	},
	async redo(args, signal) {
		await ready(signal);
		editing(args.characterId);
		checkHistoryStep(doc.redo, args.expectedStepId);
		const step = doc.redo.at(-1);
		if (!step) throw new AgentError('Nothing to redo.');
		let applied = false;
		await redo(() => {
			applied = true;
		});
		if (!applied || doc.id !== args.characterId)
			throw new AgentError(
				'PixelDoll could not report a confirmed redo. Call inspect_character before redoing again.',
				'failed'
			);
		return {
			data: {
				redone: displayMessage(step.label),
				canUndo: doc.undo.length > 0,
				canRedo: doc.redo.length > 0,
				...(await saved())
			}
		};
	},
	async export_character(args, signal) {
		await ready(signal);
		const id = typeof args.characterId === 'string' && args.characterId ? args.characterId : doc.id;
		await listed(id);
		checkAbort(signal);
		const engine = args.engine as Engine | undefined;
		const outfitId = args.outfitId as string | undefined;
		const { zipOptionsFor } = await import('./exportOptions.ts');
		const options = await zipOptionsFor(
			id,
			engine,
			args.options as CharacterZipOptions | undefined
		);
		checkAbort(signal);
		const status = outfitId
			? await downloadOutfitZip(outfitId, {
					source: await savedOutfitSource(id, outfitId, signal),
					engine,
					signal,
					zipOptions: options
				})
			: await downloadCharacterZip(id, engine, signal, undefined, options);
		if (status === 'canceled') checkAbort(signal);
		if (!status)
			throw new AgentError('Download status is unavailable in this build.', 'unsupported');
		const result =
			status === 'saved' ? 'started' : status === 'recovery' ? 'recovery_started' : status;
		return {
			data: {
				result,
				characterId: id,
				engine: engine ?? 'generic',
				...(outfitId && { outfitId }),
				...(status === 'saved' && !outfitId && (await missingCoverage(id))),
				...(status === 'pending' && deliveryOf('pending')),
				...((status === 'saved' || status === 'recovery') &&
					deliveryOf('started', status === 'recovery'))
			}
		};
	}
};

/** The item draft that holds the frame, named with the free step that clears it (Studio's own refusal names neither). */
async function frameDraftBlock(gen: (typeof gens)[number], session?: string) {
	const draftId = gen.draft.spec.id;
	const scope = gen.draft.activityScope;
	const blocks = (name?: string) =>
		`The item draft ${name ? `${JSON.stringify(name)} ` : ''}(draftId ${draftId}) must be kept or dismissed before the frame changes.`;
	if (scope?.startsWith('paid:')) {
		const { requireDraftOwner } = await import('./paid/index.ts');
		try {
			await requireDraftOwner(scope, session);
		} catch (error) {
			// Another connection's draft: its ids and the control step, never what that connection asked for.
			if (error instanceof AgentError)
				return new AgentError(`${blocks()} ${error.message}`, error.code, error.next);
			throw error;
		}
	}
	const named = blocks(gen.input.name);
	if (gen.phase === 'running')
		return new AgentError(
			`${named} It is still running: follow it with get_activity, or stop it with cancel_draft, then run make_frame_room again.`,
			'busy'
		);
	return new AgentError(
		`${named} Show it with inspect_item draftId ${draftId}, then accept_draft or delete_result with its candidateId, then run make_frame_room again.`,
		'not_ready',
		[
			{
				tool: 'inspect_item',
				why: 'Review the draft that holds the frame, then keep or delete it.',
				args: { characterId: gen.draft.rigId, draftId }
			}
		]
	);
}
