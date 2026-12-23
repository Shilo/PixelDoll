// Stowed looks (docs/research/2026-12-07-weapon-holstering/plan-v2.md): a held item may carry one Standing cell per facing
// drawn on the back (`Item.stow`). A view turns it into an ordinary variant item `<item>@stowed` with a full layer for
// every clip and facing, moved with the target's joint as joint follow moves items (follow.ts), and derives the target's
// depth per facing into the held slots. Nothing derived is stored: Studio Play and every export read this same view, and
// runtimes only pick the variant while the doll is stowed.
import { hasCells } from '../dress/dress.ts';
import { standingMove } from '../equipment/refit.ts';
import { stableStringify } from '../image/hash.ts';
import { cellHash } from '../rig/rig.ts';
import { cellImg, layerCell, missingCells } from '../runtime/paperdoll.js';
import type { Img } from '../image/png.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	ItemStow,
	Layer,
	LayerRole,
	Project,
	Sha256,
	StowCheck,
	StowTargetId
} from '../store/manifest.ts';
import {
	cachedPixels,
	FollowImages,
	keptOnBody,
	pairShift,
	placePairs,
	type FollowCheck,
	type FollowJoint
} from './follow.ts';

interface StowHang {
	/** Layer role of the stowed variant's layer in views and exports: its own, as a slot's zOverrides name a role, so an
	 *  item's depth never depends on what else its slot holds. */
	role: LayerRole;
	/** Depth, derived into the held slots' zOverrides for `role`; never saved. */
	overZ: number;
	underZ: number;
}
export interface StowTarget {
	/** The joint the stowed look moves with where it has no drawn frame. */
	joint: FollowJoint;
	/** Facings it draws over the body in (`overZ`); elsewhere it draws under it (`underZ`). */
	over: readonly DirectionName[];
	/** Where a look hangs, and where a wide one (a shield, ItemStow.outer) does: outside the other stowed items either way. */
	inner: StowHang;
	outer: StowHang;
}

/** Where held items can be stowed. Another target (a waist or a hip) is one more row plus its art. */
export const STOW_TARGETS: Readonly<Record<StowTargetId, StowTarget>> = {
	back: {
		joint: 'back',
		over: ['north', 'north-east', 'north-west'],
		// Seen from behind it draws over the body and a cape (fg 90), under hair (110) and the head; elsewhere under the body
		// (10) and the cape, over a cape's back layer (4). A shield hangs outside a sword: over it from behind, under it from
		// the front.
		inner: { role: 'stow_back', overZ: 95, underZ: 6 },
		outer: { role: 'stow_back_outer', overZ: 96, underZ: 5 }
	}
};
/** A known stow target id; an own key only, so saved data naming `constructor` or `toString` is not one. */
export const isStowTarget = (id: unknown): id is StowTargetId =>
	typeof id === 'string' && Object.hasOwn(STOW_TARGETS, id);
/** Whether saved data is a usable stowed look: a known target and a layer object with the `stow` layer ID. Anything else
 *  is left out on load and import, so damaged, earlier or future data never bricks a character. */
export const validStow = (stow: unknown): stow is ItemStow => {
	const value = stow as Partial<ItemStow> | null;
	return (
		!!value &&
		typeof value === 'object' &&
		isStowTarget(value.target) &&
		!!value.layer &&
		typeof value.layer === 'object' &&
		!Array.isArray(value.layer) &&
		value.layer.id === 'stow'
	);
};
/** The flags of one facing this version knows: a look saved by an earlier version can hold others, which say nothing. */
export const knownStowChecks = (checks: readonly StowCheck[] = []) =>
	checks.filter((check) => ['detached', 'length', 'palette', 'frame'].includes(check));
/** The item as loadProject opens it: without a damaged stowed look. A stored copy compared with an opened one goes through
 *  this first, as the stored record keeps the damaged look. */
export function withoutDamagedStow<T extends { stow?: unknown }>(item: T): T {
	if (item.stow === undefined || validStow(item.stow)) return item;
	const { stow: _stow, ...rest } = item;
	return rest as T;
}
/** The held item's Standing cells, every layer, in facing `dir`: what its stowed look's sidecar reads there. */
export const heldStanding = (m: Project['manifest'], item: Item, dir: DirectionName) => {
	const standing = item.standing ?? standingMove(m, dir);
	return item.layers.map((layer) => (standing && layer.cells?.[standing]?.[dir]?.[0]) || null);
};
/** Whether the item's saved stowed look was drawn from other art than the item has now (redrawn or edited since). Only a
 *  flag: the look still shows, and Redraw matches it again. */
export const stowStale = (m: Project['manifest'], item: Item) => {
	const from = item.stow?.from;
	return !!from && stableStringify(heldStanding(m, item, from.dir)) !== stableStringify(from.cells);
};
/** Every stow target's layer role. */
export const STOW_ROLES: readonly LayerRole[] = Object.values(STOW_TARGETS).flatMap((target) => [
	target.inner.role,
	target.outer.role
]);
/** The stowed variant's item id. */
export const stowedId = (item: string) => `${item}@stowed`;

/** A moved cell's flags: follow's checks, or 'approximate' where the move had no joint there and the body's pixels or
 *  outline placed it (placePairs). */
export type StowFollowCheck = FollowCheck | 'approximate';
export interface StowedItem {
	/** Cells moved with the joint, in clip, facing and cell order (mirrored facings read their source's). */
	readonly cells: readonly CellKey[];
	/** Checks that failed per moved cell ('clipped', 'body', 'approximate'); worked out on first read. They only flag. */
	readonly checks: Readonly<Partial<Record<CellKey, readonly StowFollowCheck[]>>>;
	/** Clips and facings the stowed look cannot show in: no joint there (the body under it, then the body outline, stands in
	 *  only in a move without any joint in that facing, never in a State), no stowed Standing art in that facing, or not drawn there for an owner
	 *  that does not follow this body (unfitted, or drawn for an earlier one). Per facing: the other facings of that clip
	 *  still show it, as stowReach counts it. */
	readonly hidden: readonly { clip: string; direction: DirectionName }[];
}

const STOW_KEY = 'stow:';
const views = new WeakMap<Project, Project>();
const infos = new WeakMap<Project, Map<string, StowedItem>>();

/** Per owner item id, what a view made by stowView or materializeStow moved and could not show (none otherwise). */
export const stowInfo = (view: Project): ReadonlyMap<string, StowedItem> =>
	infos.get(view) ?? new Map();

/** The Standing clip a stowed look moves from in a facing: the owner's own, else the character's, when `drawn` there. */
const stowStanding = (
	m: Project['manifest'],
	owner: Item,
	clip: string,
	dir: DirectionName,
	drawn: (standing: string) => boolean
) =>
	[owner.standing, standingMove(m, dir)].find(
		(id): id is string =>
			!!id && id !== clip && m.rig.animations.some((a) => a.id === id && a.cells === 1) && drawn(id)
	);

/** Whether the body is drawn in every cell of a clip and facing: some pixels there (a null row is not art, though
 *  missingCells counts an empty cell as drawn) and no cell missing. Only such facings can show or hide a stowed look. */
const bodyDrawn = (
	project: Project,
	body: Item,
	clip: string,
	dir: DirectionName,
	cells: number[],
	read: (layer: Layer, clip: string, dir: DirectionName, i: number) => ReturnType<typeof layerCell>
) =>
	hasCells(project.manifest, body, clip, dir) &&
	!missingCells(project.manifest, body, clip, dir, cells, read).length;

/** A clip and facing a stowed look cannot show in. */
export interface StowGap {
	clip: string;
	direction: DirectionName;
}
/**
 * Where a stowed look drawn in `drawn` (facing -> its Standing clip, as stowSource plans it) shows: `hidden` clips and
 * facings leave it out, `approximate` moves place it without a joint. Only facings where the body is drawn count, and
 * a facing it is drawn in always shows there. Same rules as stowView (placePairs), so a facing without stowed art, a
 * State without joints, or a move with joints in only some of its frames counts as hidden, in that facing only. A look not
 * drawn yet has no pixels to match, so on a body that is not upright a move without joints counts as hidden until then.
 */
export function stowReach(
	project: Project,
	itemId: string,
	drawn: Readonly<Partial<Record<DirectionName, string>>>
): { hidden: StowGap[]; approximate: string[] } {
	const m = project.manifest,
		{ rig } = m;
	const owner = m.items.find((it) => it.id === itemId),
		body = m.items.find((it) => it.id === rig.baseItem);
	const hidden: StowGap[] = [],
		approximate = new Set<string>();
	if (!owner || !body) return { hidden: [], approximate: [] };
	const read = (layer: Layer, clip: string, dir: DirectionName, i: number) =>
		layerCell(project, layer, clip, dir, i);
	const follows = owner.baseHash === rig.baseHash && !owner.unfitted;
	const joint = STOW_TARGETS[isStowTarget(owner.stow?.target) ? owner.stow.target : 'back'].joint;
	for (const clip of rig.animations) {
		const cells = [...new Set(clip.frames.map((f) => f.cell))];
		if (!cells.length) continue;
		for (const { id: dir, mirrorOf } of rig.directions) {
			if (mirrorOf || drawn[dir] === clip.id) continue;
			if (!bodyDrawn(project, body, clip.id, dir, cells, read)) continue;
			const standing = follows && stowStanding(m, owner, clip.id, dir, (id) => drawn[dir] === id);
			const placed =
				standing &&
				placePairs(
					project,
					joint,
					dir,
					[standing, 0],
					cells.map((i) => [clip.id, i]),
					true,
					owner.stow && [owner.stow.layer]
				);
			if (!placed) hidden.push({ clip: clip.id, direction: dir });
			else if (placed.approximate) approximate.add(clip.id);
		}
	}
	return { hidden, approximate: [...approximate] };
}

/** Hidden clips and facings grouped for a note: the moves that hide in the same facings together, `directions` empty
 *  when they hide in every facing of the rig (not only those). */
export function stowGaps(
	rig: Project['manifest']['rig'],
	hidden: readonly StowGap[]
): { moves: string[]; directions: DirectionName[] }[] {
	const all = rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const byClip = new Map<string, DirectionName[]>();
	for (const { clip, direction } of hidden) {
		const dirs = byClip.get(clip) ?? [];
		if (!dirs.includes(direction)) dirs.push(direction);
		byClip.set(clip, dirs);
	}
	const groups = new Map<string, { moves: string[]; directions: DirectionName[] }>();
	for (const { id } of rig.animations) {
		const dirs = byClip.get(id);
		if (!dirs) continue;
		const directions = all.every((dir) => dirs.includes(dir))
			? []
			: rig.directions.map((d) => d.id).filter((dir) => dirs.includes(dir));
		const key = directions.join();
		const group = groups.get(key);
		if (group) group.moves.push(id);
		else groups.set(key, { moves: [id], directions });
	}
	return [...groups.values()];
}

const inHeldSlot = (m: Project['manifest'], item: Item) =>
	m.slots.find((s) => s.id === item.slot)?.class === 'held';
/** Whether the item stays in the hand while the character is stowed (`Item.keepInHand`). */
export const keptInHand = (m: Project['manifest'], item: Item) =>
	item.keepInHand === true && !item.variantOf && inHeldSlot(m, item);

/** The held items that can show a stowed look: held slot, a known target and art in its layer. A look none of whose
 *  images loaded (damaged storage) makes no variant, rather than an empty one omitted everywhere. */
const stowable = (project: Project, item: Item) => {
	const layer = item.stow?.layer;
	if (
		!layer ||
		item.variantOf ||
		item.keepInHand === true ||
		!isStowTarget(item.stow!.target) ||
		!inHeldSlot(project.manifest, item)
	)
		return false;
	const own = project.layerImages?.get(layer);
	return Object.values(layer.cells ?? {}).some((dirs) =>
		Object.values(dirs ?? {}).some((row) =>
			row?.some((h) => !!h && (own?.has(h) || project.images.has(h)))
		)
	);
};

const hangOf = (stow: ItemStow) => STOW_TARGETS[stow.target][stow.outer ? 'outer' : 'inner'];
/** A stowed look's depth in facing `dir`: Play, exports and the image editor all read it here, so their layer order
 *  agrees. */
export const stowZ = (stow: ItemStow, dir: DirectionName): number =>
	STOW_TARGETS[stow.target].over.includes(dir) ? hangOf(stow).overZ : hangOf(stow).underZ;

/** What runtimes draw instead of `owner` while stowed. */
const stowedVariant = (owner: Item, layers: Layer[]): Item => ({
	id: stowedId(owner.id),
	name: owner.name,
	slot: owner.slot,
	status: owner.status,
	mirror: owner.mirror,
	variantOf: owner.id,
	stowed: true,
	materials: owner.materials,
	prompt: owner.prompt,
	baseHash: owner.baseHash,
	provenance: [],
	layers
});

/**
 * The project with an `<item>@stowed` variant per held item with a stowed look or kept in the hand, and a look's depth
 * per facing in its slot. Run it after body fitting and followView. Pure and memoized by project identity; returns the
 * project itself when no item has either. Moved pixels are worked out on first read under `stow:` keys (exports call materializeStow).
 */
export function stowView(project: Project): Project {
	const known = views.get(project);
	if (known) return known;
	const m = project.manifest,
		{ rig } = m;
	const owners = m.items.filter((item) => stowable(project, item));
	// Its own layers and coverage: it shows and hides exactly where the hand art does, in every runtime as it is.
	const variants = m.items
		.filter((item) => keptInHand(m, item))
		.map((item): Item => ({ ...stowedVariant(item, item.layers), coverage: item.coverage }));
	if (!owners.length && !variants.length) {
		views.set(project, project);
		return project;
	}
	const images = new FollowImages(project.images);
	const info = new Map<string, StowedItem>();
	let layerImages: Project['layerImages'];
	const body = m.items.find((it) => it.id === rig.baseItem);
	const read = (layer: Layer, clip: string, dir: DirectionName, i: number) =>
		layerCell(project, layer, clip, dir, i);
	/** Per held slot, a look of each role its items use. */
	const roles = new Map<string, Map<LayerRole, ItemStow>>();
	for (const owner of owners) {
		const stow = owner.stow!,
			target = STOW_TARGETS[stow.target],
			source = stow.layer;
		// Drawn for an earlier body or worn as drawn for another, it shows only its drawn cells, as joint follow does.
		const follows = owner.baseHash === rig.baseHash && !owner.unfitted && !!body;
		const rows = new Map<string, Map<DirectionName, (Sha256 | null)[]>>();
		const moved: CellKey[] = [],
			hidden: { clip: string; direction: DirectionName }[] = [];
		const lazyChecks: (() => [CellKey, StowFollowCheck[]] | undefined)[] = [];
		for (const clip of rig.animations) {
			const cells = [...new Set(clip.frames.map((f) => f.cell))];
			if (!cells.length) continue;
			for (const { id: dir, mirrorOf } of rig.directions) {
				// A mirrored facing without its own row reads its source's, filled in its own turn.
				if (mirrorOf && !source.cells?.[clip.id]?.[dir]) continue;
				// Drawn cells win, so per-move stowed frames need no code here.
				const missing = cells.filter((i) => !read(source, clip.id, dir, i).valid);
				if (!missing.length) continue;
				// Nothing to show on where the body itself is not drawn.
				if (!body || !bodyDrawn(project, body, clip.id, dir, cells, read)) continue;
				// Not following this body, only its drawn cells show: elsewhere it is hidden while stowed, said so in notes.
				const standing =
					follows && stowStanding(m, owner, clip.id, dir, (id) => read(source, id, dir, 0).valid);
				// All or nothing per clip and facing (no blinking): the target's joint in every frame, else, in a move with
				// no joint in this facing (not a State), the body under it, then the outline, flagged approximate (placePairs).
				const placed =
					standing &&
					placePairs(
						project,
						target.joint,
						dir,
						[standing, 0],
						missing.map((i) => [clip.id, i]),
						true,
						[source]
					);
				if (!standing || !placed) {
					hidden.push({ clip: clip.id, direction: dir });
					continue;
				}
				const plans = missing.map((i, n) => ({ i, pair: placed.pairs[n] }));
				const src = cellImg(project, source, standing, dir, 0);
				let byDir = rows.get(clip.id);
				if (!byDir) rows.set(clip.id, (byDir = new Map()));
				const stored = source.cells?.[clip.id]?.[dir];
				const row = stored ? stored.slice() : new Array<Sha256 | null>(clip.cells);
				byDir.set(dir, row);
				for (const { i, pair } of plans) {
					const { dx, dy } = pairShift(pair!);
					const key: CellKey = `${clip.id}/${dir}/${i}`;
					// Move only: the pivot of a zero turn changes nothing.
					const make = src && (() => cachedPixels(src, [0, 0], dx, dy, 0));
					const hash = make && `${STOW_KEY}${owner.id}/${standing}/${dir}:${dx},${dy}`;
					if (make && hash && !images.has(hash)) images.recipes.set(hash, () => make().image);
					row[i] = (hash ?? null) as Sha256 | null;
					moved.push(key);
					lazyChecks.push(() => {
						if (!make) return undefined;
						const out = make();
						const found: StowFollowCheck[] = out.clipped ? ['clipped'] : [];
						if (placed.approximate) found.push('approximate');
						if (
							!keptOnBody(
								project,
								[source],
								[src],
								[standing, dir, 0],
								[clip.id, dir, i],
								[out.image]
							)
						)
							found.push('body');
						return found.length ? [key, found] : undefined;
					});
				}
			}
		}
		let checks: StowedItem['checks'] | undefined;
		info.set(owner.id, {
			cells: moved,
			hidden,
			get checks() {
				return (checks ??= Object.fromEntries(
					lazyChecks.map((check) => check()).filter((entry) => !!entry)
				));
			}
		});
		const cellsOut = { ...source.cells };
		for (const [clip, byDir] of rows) {
			const dirs = { ...cellsOut[clip] };
			for (const [dir, row] of byDir) dirs[dir] = row;
			cellsOut[clip] = dirs;
		}
		const layer: Layer = {
			...source,
			id: 'main',
			role: hangOf(stow).role,
			z: hangOf(stow).underZ,
			cells: cellsOut
		};
		const owned = project.layerImages?.get(source);
		if (owned) (layerImages ??= new Map(project.layerImages)).set(layer, owned);
		variants.push(stowedVariant(owner, [layer]));
		let used = roles.get(owner.slot);
		if (!used) roles.set(owner.slot, (used = new Map()));
		used.set(hangOf(stow).role, stow);
	}
	// The target's depth per facing, on the held slots that have a stowed variant: derived, so custom held categories that
	// copy saved overrides never copy these.
	const slots = m.slots.map((slot) => {
		const used = roles.get(slot.id);
		if (!used) return slot;
		return {
			...slot,
			zOverrides: [
				...(slot.zOverrides ?? []),
				...[...used].flatMap(([layer, stow]) =>
					rig.directions.map(({ id: dir }) => ({ layer, z: stowZ(stow, dir), dir }))
				)
			]
		};
	});
	const view: Project = {
		...project,
		manifest: { ...m, slots, items: [...m.items, ...variants] },
		images,
		...(layerImages ? { layerImages } : {})
	};
	views.set(project, view);
	views.set(view, view);
	infos.set(view, info);
	return view;
}

/** stowView with content hashes and without the saved `stow` and `keepInHand` fields, for exports: every file and
 *  validator sees ordinary sha256 cells and an ordinary variant item. */
export async function materializeStow(project: Project): Promise<Project> {
	if (!project.manifest.items.some((item) => item.stow || item.keepInHand)) return project;
	const view = stowView(project);
	const rename = new Map<string, Sha256 | null>();
	const images = new Map<string, Img>();
	for (const [hash, image] of view.images) {
		if (!hash.startsWith(STOW_KEY)) {
			images.set(hash, image);
			continue;
		}
		// Moved entirely off its canvas: authored transparency, as follow stores it.
		if (!image.data.some((v, i) => i % 4 === 3 && v > 0)) {
			rename.set(hash, null);
			continue;
		}
		const real = await cellHash(image);
		rename.set(hash, real);
		if (!images.has(real)) images.set(real, image);
	}
	let layerImages = view.layerImages;
	const items = view.manifest.items.map((item) => {
		if (!item.stowed) {
			if (!item.stow && !item.keepInHand) return item;
			const { stow: _stow, keepInHand: _kept, ...rest } = item;
			return rest;
		}
		return {
			...item,
			layers: item.layers.map((layer) => {
				const next: Layer = {
					...layer,
					cells: Object.fromEntries(
						Object.entries(layer.cells ?? {}).map(([clip, dirs]) => [
							clip,
							Object.fromEntries(
								Object.entries(dirs).map(([dir, row]) => [
									dir,
									row?.map((h) => (h && rename.has(h) ? (rename.get(h) ?? null) : h))
								])
							)
						])
					)
				};
				const owned = view.layerImages?.get(layer);
				if (owned) (layerImages = new Map(layerImages)).set(next, owned);
				return next;
			})
		};
	});
	const result: Project = {
		...view,
		manifest: { ...view.manifest, items },
		images,
		...(layerImages ? { layerImages } : {})
	};
	infos.set(result, infos.get(view) ?? new Map());
	return result;
}
