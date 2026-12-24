import { pruneOutfitItems } from '../equipment/outfit-items.ts';
// Dress-up persistence (browser): open a fixture or an IndexedDB project, save outfit presets + materials + z overrides.
// IndexedDB projects (records with a manifest) are written back in place; fixtures get a side record "dress-<source>".
import { loadFixture } from '../compose/fixture.ts';
import {
	loadProject,
	rememberDecoded,
	untilAborted,
	type StoredProject
} from '../store/project.ts';
import type { MountLink } from '../rig/mount-link.ts';
import { rigArtworkVersion, type MountSeatOffsets } from '../rig/rig.ts';
import * as db from '../store/db.ts';
import type { Manifest, Material, Preset, Project, Sha256, Slot } from '../store/manifest.ts';
import { CURRENT_FORMAT, supportedFormat } from '../store/manifest.ts';
import { playChoices, type PlayChoices } from '../store/playChoices.ts';
import type { Img } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { assetUrl } from '../assets.ts';
import { stableStringify } from '../image/hash.ts';
import { retainSlotDirections } from '../items/slots.ts';

export interface Outfit {
	items: Preset['items'];
	variants: Preset['variants'];
}

export function reconcileItemSlots(
	items: Outfit['items'],
	knownSlots: ReadonlyMap<string, string>
) {
	const displaced: [string, string][] = [];
	for (const [from, id] of Object.entries(items)) {
		if (!id) continue;
		if (!knownSlots.has(id)) items[from] = null;
		else {
			const to = knownSlots.get(id);
			if (to && to !== from) {
				items[from] = null;
				displaced.push([to, id]);
			}
		}
	}
	for (const [to, id] of displaced) items[to] ??= id;
}
export interface DressState {
	/** Snapshots from another format are ignored and kept as stored (store/incompatible.ts). */
	format: typeof CURRENT_FORMAT;
	materials: Material[];
	presets: Preset[];
	/** The character's slot definitions in render order (array order breaks equal-depth ties): drawing depth, overrides,
	 *  custom slots and Wardrobe organization (labels, order, Not shown). */
	slots: Slot[];
	/** Each item's own rules over its category's defaults, keyed by item. An edit lists only the rules it changed. */
	rules: Record<string, Partial<ItemRules>>;
	current?: Outfit;
	/** Local seat adjustments for a bundled character, whose source art is read-only. */
	mountSeatOffsets?: MountSeatOffsets;
	/** The character a bundled character rides (Rig.mount); null keeps the bundled link (state.svelte.ts demoMount). */
	mount?: MountLink | null;
	/** What a bundled character plays and how it rides (Manifest.play). */
	play?: PlayChoices;
	itemIds: string[];
}
interface ProjectRecord {
	id: string;
	manifest?: Manifest;
	dress?: { current?: Outfit };
	character?: StoredProject['character'];
	moveRecovery?: StoredProject['moveRecovery'];
}

const FIXTURES = ['s2', 'griffin'];

// Every open of a bundled character (the Studio and each demo thumbnail at startup) shares one download per file for the
// page's lifetime; the set is fixed and small. A failed download is dropped so the next open fetches it again.
const fixtureFiles = new Map<string, Promise<Uint8Array>>();
function fixtureFile(url: string): Promise<Uint8Array> {
	let file = fixtureFiles.get(url);
	if (!file) {
		file = fetch(url).then(async (response) => {
			if (!response.ok)
				throw new Error(
					`The bundled character could not load (${response.status}). Reconnect and reload to try again.`
				);
			return new Uint8Array(await response.arrayBuffer());
		});
		fixtureFiles.set(url, file);
		file.catch(() => fixtureFiles.delete(url)); // the caller awaiting it reports the error
	}
	return file;
}

// A bundled character is built from its files once for the page's lifetime; a failed build is dropped and tried again.
const fixtureProjects = new Map<string, Promise<Project>>();
function fixtureProject(name: string): Promise<Project> {
	let built = fixtureProjects.get(name);
	if (!built) {
		built = loadFixture((p) => fixtureFile(assetUrl(`fixtures/${name}/${p}`)));
		fixtureProjects.set(name, built);
		built.catch(() => fixtureProjects.delete(name)); // the opens awaiting it report the error
	}
	return built;
}

/** A demo's saved manifest alone (its details, cost and moves), read without decoding any of its artwork, so a missing
 *  image cannot hide them. */
export async function fixtureManifest(id: string): Promise<Manifest> {
	const bytes = await fixtureFile(assetUrl(`fixtures/${id.slice(8)}/fixture.json`));
	return JSON.parse(new TextDecoder().decode(bytes)) as Manifest;
}

/** Sources: "fixture:<name>" and every IndexedDB project record holding a current manifest. */
export async function listSources(): Promise<{ id: string; label: string }[]> {
	const recs = (await db.all<ProjectRecord>('projects')).filter(
		(r) => supportedFormat(r?.manifest?.format) && r.id?.startsWith('rig-')
	);
	return [
		...FIXTURES.map((f) => ({ id: `fixture:${f}`, label: `fixture ${f}` })),
		...recs.map((r) => ({
			id: r.id,
			label: `${r.manifest!.name} · ${r.id} · ${r.manifest!.items.length} items`
		}))
	];
}

/** A bundled fixture with its saved colors and outfit. Each call gets its own manifest and image map (the Studio edits them in
 *  place); the decoded images are shared. Also read, without opening it, to offer the demo's items to other characters. */
export async function openFixture(
	id: string,
	signal?: AbortSignal
): Promise<{ project: Project; current?: Outfit; dressUnread?: true }> {
	const built = await untilAborted(fixtureProject(id.slice(8)), signal);
	const project: Project = {
		manifest: structuredClone(built.manifest),
		images: new Map(built.images)
	};
	let saved: DressState | undefined;
	try {
		saved = await db.get<DressState>('projects', `dress-${id}`);
	} catch {
		// The demo still opens with its defaults (also where storage is unavailable), marked so the Studio never saves those
		// defaults over saved outfits and colors it could not read.
		signal?.throwIfAborted();
		return { project, dressUnread: true };
	}
	signal?.throwIfAborted();
	if (saved?.format !== CURRENT_FORMAT) return { project };
	applyDress(project.manifest, saved);
	if (saved.mountSeatOffsets) project.manifest.rig.mountSeatOffsets = saved.mountSeatOffsets;
	// null keeps the link the demo is bundled with (the Griffin rides none), as does no choice at all.
	if (saved.mount) project.manifest.rig.mount = saved.mount;
	const play = playChoices(saved.play);
	if (play) project.manifest.play = play;
	return { project, current: saved.current };
}

export async function openSource(
	id: string,
	signal?: AbortSignal,
	options?: Parameters<typeof loadProject>[2]
): Promise<{
	project: Project;
	current?: Outfit;
	missingImages?: number;
	record?: StoredProject;
	dressUnread?: true;
}> {
	signal?.throwIfAborted();
	if (id.startsWith('fixture:')) return openFixture(id, signal);
	const { rec, project, missingImages } = await loadProject(id, signal, options);
	signal?.throwIfAborted();
	return { project, current: (rec as ProjectRecord).dress?.current, missingImages, record: rec };
}

/** An item's own outfit rules; null keeps its category's default. */
export interface ItemRules {
	hides: string[] | null;
	follow: NonNullable<Manifest['items'][number]['follow']> | null;
	untucks: string[] | null;
	keepInHand: true | null;
}
const CATEGORY_RULES: ItemRules = { hides: null, follow: null, untucks: null, keepInHand: null };

export const itemRules = (items: Manifest['items']): DressState['rules'] =>
	Object.fromEntries(
		items.map((it) => [
			it.id,
			{
				hides: it.hides ?? null,
				follow: it.follow ?? null,
				untucks: it.untucks ?? null,
				keepInHand: it.keepInHand === true || null
			}
		])
	);

export const dressOf = (m: Manifest, current?: Outfit): DressState => ({
	format: CURRENT_FORMAT,
	itemIds: m.items.map((it) => it.id),
	materials: m.materials,
	presets: m.presets,
	slots: m.slots,
	rules: itemRules(m.items),
	current
});

export function archiveFixtureDress(key: string, previous: DressState | undefined) {
	if (previous === undefined || previous?.format === CURRENT_FORMAT) return;
	const archive = `dress-archived:${crypto.randomUUID()}`;
	return { key: archive, record: { id: archive, kind: 'dress', source: key, original: previous } };
}

/** The snapshot's slot definitions, plus any slot it does not know that holds items (a newer fit: a snapshot never strands art).
 *  An empty slot absent from the snapshot was deleted or not yet organized there; an empty built-in falls back to its default. */
function mergeSlots(m: Pick<Manifest, 'slots' | 'items'>, saved: Slot[]): Slot[] {
	const known = new Set(saved.map((s) => s.id)),
		used = new Set(m.items.map((it) => it.slot));
	const slots = structuredClone(saved);
	for (const s of m.slots) {
		if (known.has(s.id) || !used.has(s.id)) continue;
		slots.splice(slots.findLastIndex((x) => x.z <= s.z) + 1, 0, structuredClone(s));
	}
	return slots;
}

/** Slot edits one view made, carried onto the latest slot definitions (a three-way merge by slot id). `base`: the definitions
 *  the view started from; `mine`: the view's definitions now; `theirs`: the latest ones (the saved record, or this view after
 *  other changes). A slot `mine` added or changed from `base` takes `mine`'s version and place (by depth; equal depths keep
 *  `mine`'s order). A slot `mine` left unchanged keeps `theirs`'s version, so a stale view never overwrites a newer edit and
 *  never brings back a slot deleted elsewhere. A slot `mine` removed is removed only when `theirs` still has `base`'s exact
 *  version and it is not in `keep` (slots holding items or item attempts): removing it must never strand work. A slot deleted
 *  elsewhere stays deleted even when `mine` changed it, unless it is in `keep`. */
export function mergeSlotEdits(
	base: readonly Slot[],
	mine: readonly Slot[],
	theirs: readonly Slot[],
	keep: ReadonlySet<string> = new Set()
): Slot[] {
	const byId = (list: readonly Slot[]) => new Map(list.map((s) => [s.id, s])),
		B = byId(base),
		M = byId(mine),
		T = byId(theirs);
	const same = (a: Slot | undefined, b: Slot | undefined) =>
		!!a && !!b && stableStringify(a) === stableStringify(b);
	const edited = (id: string) => M.has(id) && !same(M.get(id), B.get(id));
	const out = theirs
		.filter((s) => {
			if (M.has(s.id)) return !edited(s.id);
			if (!B.has(s.id)) return true; // added elsewhere
			return keep.has(s.id) || !same(s, B.get(s.id)); // removed here: kept when busy or changed elsewhere
		})
		.map((s) => structuredClone(s));
	const rank = new Map(mine.map((s, i) => [s.id, i]));
	for (const s of mine) {
		if (!edited(s.id)) continue;
		if (B.has(s.id) && !T.has(s.id) && !keep.has(s.id)) continue; // deleted elsewhere
		const i = rank.get(s.id)!;
		const at = out.findLastIndex((x) => x.z < s.z || (x.z === s.z && (rank.get(x.id) ?? -1) < i));
		out.splice(at + 1, 0, structuredClone(s));
	}
	return out;
}

/** The outfit a save writes: the slot and color edits the view made since `base` (its last open or save) over the saved
 *  outfit `theirs`. A slot or color it left unchanged keeps `theirs`'s value, so a stale view never writes back an item or
 *  color a pull, a restore or another tab replaced meanwhile; a slot it cleared is written as null. */
export function mergeOutfitEdits(base: Outfit, mine: Outfit, theirs: Outfit): Outfit {
	const edited = <T extends Record<string, string | null>>(a: T, b: T) =>
		Object.keys({ ...a, ...b }).filter((key) => (a[key] ?? null) !== (b[key] ?? null));
	const items = { ...theirs.items };
	for (const slot of edited(base.items, mine.items)) items[slot] = mine.items[slot] ?? null;
	const variants = { ...theirs.variants };
	for (const id of edited(base.variants, mine.variants)) {
		if (Object.hasOwn(mine.variants, id)) variants[id] = mine.variants[id];
		else delete variants[id];
	}
	return structuredClone({ items, variants });
}

/** The item rules the view changed, per item and rule, so a stale view never writes back a rule it did not change. A null
 *  rule restores the category default. */
export function ruleEdits(
	base: DressState['rules'],
	mine: DressState['rules']
): DressState['rules'] {
	const edits: DressState['rules'] = {};
	for (const [id, rules] of Object.entries(mine)) {
		const before = Object.hasOwn(base, id) ? base[id] : CATEGORY_RULES;
		const changed = Object.fromEntries(
			Object.entries(rules).filter(
				([rule, value]) =>
					stableStringify(before[rule as keyof ItemRules] ?? null) !== stableStringify(value)
			)
		);
		if (Object.keys(changed).length) edits[id] = changed;
	}
	return edits;
}
/** Rules from a dress snapshot belong to the category where the edit was made. */
export function replayRuleEdits(
	items: Manifest['items'],
	base: DressState['rules'],
	snapshot: DressState['rules'],
	slots: Readonly<Record<string, string>> | undefined
): DressState['rules'] {
	if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return {};
	const edits = ruleEdits(base, snapshot);
	return Object.fromEntries(
		items.flatMap(({ id, slot }) =>
			Object.hasOwn(slots, id) && slots[id] === slot && Object.hasOwn(edits, id)
				? [[id, edits[id]]]
				: []
		)
	);
}

/** Rule edits over saved rules, rule by rule. */
export const withRuleEdits = (
	saved: DressState['rules'] | undefined,
	edits: DressState['rules']
) => {
	const out = { ...saved };
	for (const [id, rules] of Object.entries(edits)) out[id] = { ...out[id], ...rules };
	return out;
};

// A stale array can still name a category another tab deleted.
function retainUntucks(targets: string[], ownSlot: string, slotIds: ReadonlySet<string>) {
	const kept = targets.filter((slot) => slot !== ownSlot && slotIds.has(slot));
	return kept.length ? kept : null;
}

export function applyItemRules(
	items: Manifest['items'],
	slots: readonly Slot[],
	rules: DressState['rules'] | undefined
) {
	const slotIds = new Set(slots.map(({ id }) => id));
	for (const it of items) {
		const own = rules && Object.hasOwn(rules, it.id) ? rules[it.id] : undefined;
		// Rules saved by an earlier version are ignored.
		if (typeof own !== 'object' || own === null) continue;
		if (Object.hasOwn(own, 'hides')) {
			const hides = own.hides?.filter((slot) => slot !== it.slot);
			if (hides) it.hides = hides;
			else delete it.hides;
		}
		if (Object.hasOwn(own, 'follow')) {
			if (own.follow) it.follow = own.follow;
			else delete it.follow;
		}
		if (Object.hasOwn(own, 'keepInHand')) {
			if (own.keepInHand) it.keepInHand = true;
			else delete it.keepInHand;
		}
		if (own.untucks === null || Array.isArray(own.untucks)) {
			const untucks = own.untucks && retainUntucks(own.untucks, it.slot, slotIds);
			if (untucks) it.untucks = untucks;
			else delete it.untucks;
		}
	}
}

/** Overlay a saved dress state; item.materials are rebuilt from material owners. */
export function applyDress(m: Manifest, d: DressState) {
	// An older autosave does not own items added after its snapshot. Retain their palettes, while allowing palette removal
	// for items that the snapshot actually covered. Never restore materials for an item already removed in another action.
	const owners = new Set([...d.itemIds, ...d.materials.map((x) => x.owner)]),
		current = new Set(m.items.map((it) => it.id));
	m.materials = [
		...structuredClone(d.materials).filter((x) => current.has(x.owner)),
		...m.materials.filter((x) => current.has(x.owner) && !owners.has(x.owner))
	];
	m.presets = structuredClone(d.presets);
	const knownSlots = new Map(m.items.map((it) => [it.id, it.slot]));
	for (const preset of m.presets) reconcileItemSlots(preset.items, knownSlots);
	if (Array.isArray(d.slots)) m.slots = mergeSlots(m, d.slots);
	for (const it of m.items)
		it.materials = m.materials.filter((x) => x.owner === it.id).map((x) => x.id);
	applyItemRules(m.items, m.slots, d.rules);
}

/** B15: persist a base region split (splitBase + deriveMaterials ran on `m`): new cell blobs, then one atomic update of the
 * base cells, regions mark, base materials, baseHash and the items moved from the old hash. */
export async function saveSplit(
	id: string,
	m: Manifest,
	split: { oldHash: string; images: Map<string, Img> }
) {
	const blobs = new Map<string, Blob>();
	for (const [h, im] of split.images)
		blobs.set(
			h.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	const base = m.items.find((i) => i.id === m.rig.baseItem)!;
	await db.updateCharacter<ProjectRecord>(id, blobs, (rec) => {
		if (!rec?.manifest) throw new Error(`project ${id} vanished`);
		const cur = rec.manifest,
			cb = cur.items.find((i) => i.id === cur.rig.baseItem)!;
		if (
			cur.rig.baseHash === m.rig.baseHash &&
			cur.rig.baseHash !== split.oldHash &&
			cb.regions === base.regions &&
			cb.bareGrays === base.bareGrays
		)
			return rec; // another tab completed the same split
		if (cur.rig.baseHash !== split.oldHash && cur.rig.baseHash !== m.rig.baseHash)
			throw new Error(
				'This character changed while preparing its colors. Open it again before editing.'
			);
		const receiptMatches =
			rec.moveRecovery?.bodyRigVersion === rigArtworkVersion(cur.rig, rec.character);
		cb.layers = structuredClone(base.layers);
		cb.regions = base.regions;
		cb.bareGrays = base.bareGrays;
		cb.materials = [...base.materials];
		cur.materials = [
			...cur.materials.filter((x) => x.owner !== cb.id),
			...structuredClone(m.materials.filter((x) => x.owner === cb.id))
		];
		if (cur.rig.baseHash === split.oldHash) {
			cur.rig.baseHash = m.rig.baseHash;
			for (const it of cur.items) if (it.baseHash === split.oldHash) it.baseHash = m.rig.baseHash;
		}
		if (receiptMatches && rec.moveRecovery)
			rec.moveRecovery = {
				...rec.moveRecovery,
				bodyRigVersion: rigArtworkVersion(cur.rig, rec.character)
			};
		return rec;
	});
	// The next open reads these cells: they are already decoded here.
	for (const [h, im] of split.images) rememberDecoded(h as Sha256, im);
}

/** How a save writes slot definitions. `base`: the definitions the saving view started from (its last open or save), so only
 *  the slots it changed since are written (mergeSlotEdits): a routine save of a stale view changes no slot. `keep`: slots its
 *  item attempts use, never removed. Without it the snapshot's whole list is written (a developer page's own save). */
interface SlotSave {
	base: readonly Slot[];
	keep?: Iterable<string>;
	/** The saved outfits the view continues from: only the outfits it added, changed or removed since are written. */
	presets?: readonly Preset[];
	/** The items' rules at the view's last open or save. */
	rules?: DressState['rules'];
	/** The outfit the view showed at its last open or save: only the slots and colors it changed since are written. */
	current?: Outfit;
	materials?: readonly Material[];
}

/** The saved outfits after a save: the view's own changes since `base` (added, renamed, removed) over the saved list
 *  (`theirs`), so a stale tab never brings back an outfit another tab moved to the Trash or drops one it restored. */
export function mergePresetEdits(
	base: readonly Preset[],
	mine: readonly Preset[],
	theirs: readonly Preset[]
): Preset[] {
	return mergeRows(base, mine, theirs);
}

function mergeRows<T extends { id: string }>(
	base: readonly T[],
	mine: readonly T[],
	theirs: readonly T[]
): T[] {
	const before = new Map(base.map((p) => [p.id, p])),
		now = new Map(mine.map((p) => [p.id, p]));
	const changed = (id: string) => {
		const a = before.get(id),
			b = now.get(id);
		return !a || !b ? a !== b : stableStringify(a) !== stableStringify(b);
	};
	const out = theirs.flatMap((p) =>
		changed(p.id) ? (now.has(p.id) ? [now.get(p.id)!] : []) : [p]
	);
	const listed = new Set(theirs.map((p) => p.id));
	for (const p of mine) if (!listed.has(p.id) && changed(p.id)) out.push(p);
	return structuredClone(out);
}
/** Carry a view's palette edits onto the latest definitions. Adding a swatch does not own the base ramp or other swatches. */
export function mergeMaterialEdits(
	base: readonly Material[],
	mine: readonly Material[],
	theirs: readonly Material[]
): Material[] {
	const originals = new Map(base.map((mat) => [mat.id, mat]));
	const latest = new Map(theirs.map((mat) => [mat.id, mat]));
	const edit = <T extends object>(from: T, to: T, current: T) => {
		const result = { ...current };
		for (const key of Object.keys({ ...from, ...to }) as (keyof T)[]) {
			if (stableStringify(from[key]) === stableStringify(to[key])) continue;
			if (Object.hasOwn(to, key)) result[key] = to[key];
			else delete result[key];
		}
		return result;
	};
	const local = mine.flatMap((mat) => {
		const original = originals.get(mat.id);
		const current = latest.get(mat.id);
		if (!original) return [mat];
		if (!current) return [];
		return [
			{
				...edit(original, mat, current),
				variants: edit(original.variants, mat.variants, current.variants)
			}
		];
	});
	return mergeRows(base, local, theirs);
}

/** Save. For IndexedDB projects: one atomic read-modify-write (db.update), so concurrent item writes are kept (R6 P1-5).
 *  Returns the slot definitions, outfits, current outfit and item hide rules now saved, for the view to continue from. */
export async function saveDress(
	id: string,
	m: Manifest,
	current: Outfit,
	slotSave?: SlotSave
): Promise<Pick<DressState, 'slots' | 'presets' | 'rules' | 'materials'> & { current: Outfit }> {
	const d = structuredClone(dressOf(m, current));
	const mine = d.current ?? current;
	const outfitOver = (theirs: Outfit | undefined) =>
		slotSave?.current && theirs ? mergeOutfitEdits(slotSave.current, mine, theirs) : mine;
	const materialsOver = (theirs: readonly Material[] | undefined) =>
		slotSave?.materials && theirs
			? mergeMaterialEdits(slotSave.materials, d.materials, theirs)
			: d.materials;
	const rules = slotSave?.rules ? ruleEdits(slotSave.rules, d.rules) : d.rules;
	const presetsOver = (theirs: readonly Preset[] | undefined) =>
		slotSave?.presets && theirs ? mergePresetEdits(slotSave.presets, d.presets, theirs) : d.presets;
	const merged = (theirs: readonly Slot[], items: readonly { slot: string }[]) =>
		slotSave
			? mergeSlotEdits(
					slotSave.base,
					d.slots,
					theirs,
					new Set([...items.map((it) => it.slot), ...(slotSave.keep ?? [])])
				)
			: d.slots;
	if (id.startsWith('fixture:')) {
		const key = `dress-${id}`;
		const saved = await db.update<DressState>(
			'projects',
			key,
			(previous) => {
				const theirs =
					previous?.format === CURRENT_FORMAT && Array.isArray(previous.slots)
						? previous.slots
						: (slotSave?.base ?? d.slots);
				const slots = merged(theirs, m.items);
				const slotIds = new Set(slots.map(({ id }) => id));
				const savedRules =
					slotSave?.rules && previous?.format === CURRENT_FORMAT
						? withRuleEdits(previous.rules, rules)
						: rules;
				for (const { id, slot } of m.items) {
					const own = Object.hasOwn(savedRules, id) ? savedRules[id] : undefined;
					if (own && Array.isArray(own.untucks))
						savedRules[id] = { ...own, untucks: retainUntucks(own.untucks, slot, slotIds) };
				}
				return {
					id: key,
					kind: 'dress',
					...d,
					materials: materialsOver(
						previous?.format === CURRENT_FORMAT ? previous.materials : undefined
					),
					current: outfitOver(previous?.format === CURRENT_FORMAT ? previous.current : undefined),
					presets: presetsOver(
						previous?.format === CURRENT_FORMAT && Array.isArray(previous.presets)
							? previous.presets
							: undefined
					),
					slots,
					rules: savedRules,
					mountSeatOffsets:
						previous?.format === CURRENT_FORMAT ? previous.mountSeatOffsets : undefined,
					mount: previous?.format === CURRENT_FORMAT ? previous.mount : undefined,
					play: previous?.format === CURRENT_FORMAT ? previous.play : undefined
				};
			},
			[],
			(previous) => archiveFixtureDress(key, previous)
		);
		return structuredClone({
			slots: saved.slots,
			presets: saved.presets,
			materials: saved.materials,
			rules: withRuleEdits(d.rules, saved.rules),
			current: saved.current ?? mine
		});
	}
	const saved = await db.update<ProjectRecord>('projects', id, (rec) => {
		if (!rec?.manifest) throw new Error(`project ${id} vanished`);
		const manifest = rec.manifest,
			live = new Set(manifest.items.map((it) => it.id));
		const known = new Set([...d.itemIds, ...d.materials.map((mat) => mat.owner)]);
		const retained = rec.dress?.current ?? manifest.presets[0];
		const localSlots = new Map(m.items.map((item) => [item.id, item.slot]));
		const moved = manifest.items.filter(
			(item) => localSlots.has(item.id) && localSlots.get(item.id) !== item.slot
		);
		// A stale tab does not own item rules transformed by a concurrent slot move.
		for (const item of moved) delete rules[item.id];
		// A fit accepted after this snapshot owns its new materials and current equipped slot/variant selection.
		const carried = outfitOver(retained);
		const newSlots = Object.entries(retained?.items ?? {}).filter(
			([, item]) => item && live.has(item) && !known.has(item)
		);
		const materials = (
			slotSave?.materials
				? materialsOver(manifest.materials)
				: [...d.materials, ...manifest.materials.filter((mat) => !known.has(mat.owner))]
		).filter((mat) => live.has(mat.owner));
		const materialIds = new Set(materials.map((mat) => mat.id));
		for (const mat of materials) if (mat.linkTo && !materialIds.has(mat.linkTo)) delete mat.linkTo;
		const extraVariants = Object.fromEntries(
			Object.entries(retained?.variants ?? {}).filter(([id]) =>
				materials.some((mat) => mat.id === id && !known.has(mat.owner))
			)
		);
		const current = {
			items: { ...carried.items, ...Object.fromEntries(newSlots) },
			variants: { ...carried.variants, ...extraVariants }
		};
		const slots = retainSlotDirections(
			merged(manifest.slots, manifest.items),
			manifest.rig.directions
		);
		const cleaned = {
			...d,
			rules,
			materials,
			current,
			slots,
			presets: presetsOver(manifest.presets)
		};
		const knownSlots = new Map(manifest.items.map((it) => [it.id, it.slot]));
		for (const preset of [...cleaned.presets, current]) {
			reconcileItemSlots(preset.items, knownSlots);
			for (const material of Object.keys(preset.variants))
				if (!materialIds.has(material)) delete preset.variants[material];
		}
		applyDress(manifest, cleaned);
		pruneOutfitItems(manifest, current);
		rec.dress = { current };
		return rec;
	});
	return structuredClone({
		slots: saved.manifest!.slots,
		presets: saved.manifest!.presets,
		materials: saved.manifest!.materials,
		rules: itemRules(saved.manifest!.items),
		current: saved.dress!.current ?? mine
	});
}
