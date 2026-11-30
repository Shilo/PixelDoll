// PixelLab's layered character download ("download everything" on a paper-doll character): `layers/paperdoll.json` plus
// full-canvas, pixel-aligned PNGs for the base body and every slot variant, standing and per animation. The public API's
// character ZIP has no layers, so this archive is the only source of separate equipment. It is read as a regular PixelLab
// character (rotations/ and animations/ rebuilt from the base layers) plus one PixelDoll item per variant, so every layer
// passes through the same placement as the base frame it was drawn on.
import { createSlot, SLOTS } from '../items/slots.ts';
import { LocalizedError, message, type Message } from '../message.ts';
import { composeCell } from '../compose/compose.ts';
import type { Img } from '../image/png.ts';
import { cellKey, DEFAULT_MOVE, DIRECTIONS, type DirectionName, type Sha256 } from '../rig/rig.ts';
import type { CellKey, Item, Project, Slot, SlotProfile } from './manifest.ts';

export interface PaperDollVariant {
	/** PixelLab's slot name, an item kind such as `hair` or `held`. */
	slot: string;
	name: string;
	/** Rebuilt base frame path → this variant's layer drawn on that frame. */
	layers: Map<string, string>;
}
export interface PaperDollArchive {
	/** The base in PixelLab's character ZIP layout plus every layer PNG at its original path. */
	files: Map<string, Uint8Array>;
	variants: PaperDollVariant[];
	/** Rebuilt move frame path → where the standing view's top-left sits on that move's canvas (paperdoll.json `canvas`). */
	canvas: Map<string, { dir: DirectionName; dx: number; dy: number }>;
	/** The worn look's standing sheet (`with the outfit/<name>-Rotations-…png`): one `size` cell per direction, in order. */
	outfitSheet?: string;
	size: { width: number; height: number };
	views: DirectionName[];
	warnings: string[];
	warningKeys: Message[];
}

/** The folder holding `paperdoll.json` when the archive is a layered download with nothing else to import, else undefined. */
export function paperDollRoot(files: Map<string, Uint8Array>): string | undefined {
	const found = [...files.keys()].filter((path) => /(^|\/)paperdoll\.json$/.test(path));
	return found.length === 1 ? found[0].slice(0, -'paperdoll.json'.length) : undefined;
}

const object = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string';
const shapeError = () =>
	new LocalizedError(
		'This paper-doll export has an invalid paperdoll.json. Download it again from PixelLab.',
		'import.error.paperDollShape'
	);

export function readPaperDoll(files: Map<string, Uint8Array>, root: string): PaperDollArchive {
	let data: unknown;
	try {
		data = JSON.parse(new TextDecoder().decode(files.get(`${root}paperdoll.json`)));
	} catch {
		throw shapeError();
	}
	if (!object(data)) throw shapeError();
	const { size, directions, slots, poses, animations } = data;
	if (
		!object(size) ||
		!Number.isInteger(size.width) ||
		!Number.isInteger(size.height) ||
		(size.width as number) < 1 ||
		(size.height as number) < 1 ||
		!Array.isArray(directions) ||
		!directions.length ||
		new Set(directions).size !== directions.length ||
		directions.some((dir) => !DIRECTIONS.includes(dir)) ||
		!Array.isArray(poses) ||
		!poses.length ||
		poses.some((pose) => !object(pose) || !text(pose.folder) || !pose.folder) ||
		(slots !== undefined &&
			(!Array.isArray(slots) ||
				slots.some(
					(slot) =>
						!object(slot) ||
						!text(slot.name) ||
						!Array.isArray(slot.variants) ||
						slot.variants.some(
							(variant) => !object(variant) || !text(variant.folder) || !variant.folder
						)
				))) ||
		(animations !== undefined &&
			(!Array.isArray(animations) ||
				animations.some((animation) => !object(animation) || !text(animation.action))))
	)
		throw shapeError();
	const warnings: string[] = [],
		warningKeys: Message[] = [];
	const out = new Map<string, Uint8Array>();
	const pose = (poses[0] as { folder: string }).folder;
	if (poses.length > 1) {
		warnings.push('Only the base pose was imported. Other paper-doll poses were left out.');
		warningKeys.push(message('import.warning.paperDollPoses'));
	}
	const views = directions as DirectionName[];
	for (const dir of views) {
		const path = `${root}poses/${pose}/${dir}.png`;
		const bytes = files.get(path);
		if (!bytes)
			throw new LocalizedError(
				`This paper-doll export is missing ${path}. Download it again from PixelLab.`,
				'import.error.paperDollFile',
				{ path }
			);
		out.set(`rotations/${dir}.png`, bytes);
	}
	// animations/<n>_<action>/<dir>/<base | slot__folder>/<frame>.png; <n> counts paperdoll.json's animations from 1.
	const actions = (animations ?? []) as { action: string; canvas?: unknown }[];
	const moveNames = new Map<string, string>(),
		used = new Set<string>();
	const frames: { folder: string; dir: string; layer: string; frame: string; path: string }[] = [];
	for (const path of files.keys()) {
		const match = new RegExp(
			`^${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}animations/((\\d+)_[^/]+)/([a-z-]+)/([^/]+)/(\\d+)\\.png$`
		).exec(path);
		if (!match) continue;
		const [, folder, index, dir, layer, frame] = match;
		if (!moveNames.has(folder)) {
			const action = actions[+index - 1]?.action.replace(/\//g, '-').trim() || folder;
			let name = action;
			for (let n = 2; used.has(name); n++) name = `${action} ${n}`;
			used.add(name);
			moveNames.set(folder, name);
		}
		frames.push({ folder, dir, layer, frame, path });
	}
	const framePath = (folder: string, dir: string, frame: string) =>
		`animations/${moveNames.get(folder)}/${dir}/frame_${frame.padStart(3, '0')}.png`;
	const canvas: PaperDollArchive['canvas'] = new Map();
	for (const { folder, dir, layer, frame, path } of frames) {
		if (layer !== 'base') continue;
		out.set(framePath(folder, dir, frame), files.get(path)!);
		const offset = (actions[parseInt(folder) - 1]?.canvas as Record<string, unknown> | undefined)?.[
			dir
		];
		if (
			object(offset) &&
			Number.isInteger(offset.dx) &&
			Number.isInteger(offset.dy) &&
			DIRECTIONS.includes(dir as DirectionName)
		)
			canvas.set(framePath(folder, dir, frame), {
				dir: dir as DirectionName,
				dx: offset.dx as number,
				dy: offset.dy as number
			});
	}
	for (const [index, { action }] of actions.entries())
		if (!frames.some((f) => f.layer === 'base' && parseInt(f.folder) === index + 1)) {
			warnings.push(
				`“${action}” was left out: its animation frames could not be read. Export it again with individual numbered frames.`
			);
			warningKeys.push(message('import.warning.skippedMove', { move: action }));
		}
	const variants: PaperDollVariant[] = [];
	for (const slot of (slots ?? []) as {
		name: string;
		variants: { folder: string; description?: unknown }[];
	}[])
		for (const variant of slot.variants) {
			const folder = variant.folder.replace(/^\/+|\/+$/g, '');
			const name =
				(text(variant.description) && variant.description.trim().slice(0, 60)) ||
				folder.split('/').pop()!.replace(/^\d+_/, '').replace(/_/g, ' ') ||
				slot.name;
			const layers = new Map<string, string>();
			for (const dir of views) {
				const path = `${root}layers/${folder}/${pose}/${dir}.png`;
				if (files.has(path)) layers.set(`rotations/${dir}.png`, path);
			}
			// A move's layer folder is the variant folder with its slot separator written as `__`.
			const own = folder.replace('/', '__');
			for (const { folder: move, dir, layer, frame, path } of frames)
				if (layer === own) layers.set(framePath(move, dir, frame), path);
			if (!layers.size) {
				warnings.push(`“${name}” was left out: it has no artwork in this export.`);
				warningKeys.push(message('import.warning.paperDollVariant', { item: name }));
				continue;
			}
			for (const path of layers.values()) out.set(path, files.get(path)!);
			variants.push({ slot: slot.name, name, layers });
		}
	// The sheet names carry the character's name, e.g. `with the outfit/Knight-Rotations-S-E-N-W.png`.
	const sheet = [...files.keys()]
		.map((path) =>
			/(?:^|\/)(?:with the outfit|without items)\/(.+?)-Rotations-[A-Z-]+\.(?:png|gif)$/.exec(path)
		)
		.find(Boolean)?.[1];
	const name = sheet?.replace(/_/g, ' ').trim() || 'Imported character';
	const outfitSheet = [...files.keys()].find((path) =>
		/(?:^|\/)with the outfit\/.+-Rotations-[A-Z-]+\.png$/.test(path)
	);
	const side = views.every((dir) => dir === 'east' || dir === 'west');
	out.set(
		'metadata.json',
		new TextEncoder().encode(
			JSON.stringify({
				character: {
					name,
					size: { width: size.width, height: size.height },
					...(side && { view: 'side' })
				}
			})
		)
	);
	if (outfitSheet) out.set(outfitSheet, files.get(outfitSheet)!);
	return {
		files: out,
		variants,
		canvas,
		...(outfitSheet && { outfitSheet }),
		size: { width: size.width as number, height: size.height as number },
		views,
		warnings,
		warningKeys
	};
}

/** The worn sheet's direction per column, from its name's letters (`-Rotations-S-E-N-W.png`), or undefined if unreadable. */
const SHEET_LETTERS: Record<string, DirectionName> = {
	S: 'south',
	SE: 'south-east',
	E: 'east',
	NE: 'north-east',
	N: 'north',
	NW: 'north-west',
	W: 'west',
	SW: 'south-west'
};
export function sheetColumns(path: string, views: readonly DirectionName[]) {
	const letters = /-Rotations-([A-Z-]+)\.png$/.exec(path)?.[1].split('-') ?? [];
	const columns = letters.map((letter) =>
		Object.hasOwn(SHEET_LETTERS, letter) ? SHEET_LETTERS[letter] : undefined
	);
	return columns.length === views.length &&
		new Set(columns).size === columns.length &&
		columns.every((dir) => dir && views.includes(dir))
		? (columns as DirectionName[])
		: undefined;
}

/** The variants the download shows worn, or undefined when it has no usable worn sheet (missing, unreadable or nothing
 *  comparable), so the caller falls back. paperdoll.json does not say which variant is worn; the with-the-outfit standing
 *  sheet shows it. Per slot, the variant whose standing layers best match the sheet's pixels is worn, and none when no
 *  variant mostly matches (an empty slot, or a dress worn instead of a top). A pixel that a later-drawn slot's item explains
 *  in the sheet does not count against an item it covers (hair under a wide helmet). A hair variant made for under a
 *  headwear matches where the full hair is partly hidden, so it wins with that headwear. */
export async function wornVariants(
	archive: PaperDollArchive,
	variants: readonly PaperDollVariant[],
	decode: (path: string) => Promise<{ w: number; h: number; data: Uint8ClampedArray }>
): Promise<Set<PaperDollVariant> | undefined> {
	const { outfitSheet, size, views } = archive;
	const columns = outfitSheet && sheetColumns(outfitSheet, views);
	if (!outfitSheet || !columns) return undefined;
	const sheet = await decode(outfitSheet);
	if (sheet.w !== size.width * views.length || sheet.h !== size.height) return undefined;
	const order = [...new Set(variants.map(({ slot }) => slot))];
	const standing = new Map<PaperDollVariant, Map<DirectionName, Uint8ClampedArray>>();
	for (const variant of variants) {
		const byDir = new Map<DirectionName, Uint8ClampedArray>();
		for (const dir of columns) {
			const path = variant.layers.get(`rotations/${dir}.png`);
			if (!path) continue;
			const layer = await decode(path);
			if (layer.w === size.width && layer.h === size.height) byDir.set(dir, layer.data);
		}
		standing.set(variant, byDir);
	}
	const same = (a: Uint8ClampedArray, at: number, on: number) =>
		[0, 1, 2, 3].every((k) => a[at + k] === sheet.data[on + k]);
	const best = new Map<
		string,
		{ variant: PaperDollVariant; score: number; matching: number; covered: number }
	>();
	let compared = false;
	for (const variant of variants) {
		const above = variants.filter(({ slot }) => order.indexOf(slot) > order.indexOf(variant.slot));
		let counted = 0,
			matching = 0,
			covered = 0;
		for (const [index, dir] of columns.entries()) {
			const layer = standing.get(variant)!.get(dir);
			if (!layer) continue;
			for (let y = 0; y < size.height; y++)
				for (let x = 0; x < size.width; x++) {
					const at = (y * size.width + x) * 4;
					if (!layer[at + 3]) continue;
					const on = (y * sheet.w + index * size.width + x) * 4;
					// A pixel a later-drawn slot's item explains says nothing about this one, even where the colors agree.
					if (
						above.some((other) => {
							const cover = standing.get(other)!.get(dir);
							return !!cover?.[at + 3] && same(cover, at, on);
						})
					) {
						covered++;
						continue;
					}
					counted++;
					if (same(layer, at, on)) matching++;
				}
		}
		if (counted) compared = true;
		const score = counted ? matching / counted : 0;
		const current = best.get(variant.slot);
		// On a tie the variant showing more of the sheet wins (full hair when no headwear is worn), then the one the sheet hides
		// least (hair made to sit under the worn headwear, which matches the same visible pixels as the full hair).
		if (
			score >= 0.5 &&
			(!current ||
				score > current.score ||
				(score === current.score &&
					(matching > current.matching ||
						(matching === current.matching && covered < current.covered))))
		)
			best.set(variant.slot, { variant, score, matching, covered });
	}
	return compared ? new Set([...best.values()].map(({ variant }) => variant)) : undefined;
}

/** PixelLab slot → PixelDoll slot behavior. A kind with no built-in equivalent, or one whose built-in an earlier PixelLab slot
 *  already took, becomes its own category, so every PixelLab slot can still be worn at once as it was there. */
/** PixelLab slots that keep their own category under their PixelLab name: Arms behaves like PixelDoll's Hands but is worn
 *  beside it (bracers with gloves), and one category holds one worn item. */
const OWN_CATEGORY = new Set(['arms']);
// PixelLab's humanoid editor slots, by their names in paperdoll.json (checked against a download using all ten):
// Headwear head, Hair hair, Chest top, Pants bottoms, Shoes shoes, Shoulders shoulders, Back back, Arms arms, Hands hands,
// Waist waist. Any other name imports as its own category named after it.
const SLOT_MAP: Record<string, SlotProfile> = {
	bottoms: 'legs',
	shoes: 'feet',
	knees: 'legs',
	top: 'torso_inner',
	dress: 'torso_outer',
	waist: 'waist',
	back: 'back',
	hands: 'arms',
	arms: 'arms',
	shoulders: 'shoulders',
	hair: 'hair',
	head: 'head',
	held: 'main_hand',
	legwear: 'legs',
	barding: 'torso_outer',
	saddle: 'back',
	tack: 'head' // a bridle and reins
};

/** One accepted item per variant, drawn in PixelLab's order: each layer's z keeps its PixelDoll slot's depth unless that
 *  would draw it under a slot PixelLab drew first. */
export function paperDollItems(
	variants: readonly PaperDollVariant[],
	cells: Map<string, { move: string; dir: DirectionName; index: number; length: number }>,
	placed: Map<string, Sha256 | null>,
	baseHash: Sha256,
	/** The variants the download shows worn (wornVariants); undefined falls back to the most-drawn variant per slot. */
	worn?: ReadonlySet<PaperDollVariant>
): { slots: Slot[]; items: Item[]; outfit: Record<string, string> } {
	const slots: Slot[] = [],
		items: Item[] = [],
		outfit: Record<string, string> = {};
	const slotIds = new Map<string, string>(),
		taken = new Set<string>();

	let z = 10;
	for (const variant of variants) {
		let id = slotIds.get(variant.slot);
		if (!id) {
			const profile = Object.hasOwn(SLOT_MAP, variant.slot) ? SLOT_MAP[variant.slot] : 'accessory';
			const builtin = SLOTS.find((slot) => slot.id === profile);
			const label = variant.slot.charAt(0).toUpperCase() + variant.slot.slice(1);
			let slot: Slot;
			if (builtin && !taken.has(profile) && !OWN_CATEGORY.has(variant.slot))
				slot = structuredClone(builtin);
			else {
				let custom = `pixellab-${variant.slot.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'slot'}`;
				while (taken.has(custom)) custom += '-2';
				slot = createSlot(custom, profile, label);
				// A second PixelLab slot on the same behavior (a quadruped's tack beside a head item) does not inherit its
				// tucking: two populated clipping slots over one slot cannot be exported.
				delete slot.clips;
			}
			z = Math.max(z + 1, slot.z);
			slot.z = z;
			id = slot.id;
			taken.add(id);
			slotIds.set(variant.slot, id);
			slots.push(slot);
		}
		const slotZ = slots.find((slot) => slot.id === id)!.z;
		const rows: NonNullable<Item['layers'][number]['cells']> = {};
		const coverage: CellKey[] = [];
		for (const [base, layer] of variant.layers) {
			const cell = cells.get(base);
			if (!cell) continue;
			const row = ((rows[cell.move] ??= {})[cell.dir] ??= Array(cell.length).fill(null));
			row[cell.index] = placed.get(layer) ?? null;
			coverage.push(cellKey(cell.move, cell.dir, cell.index) as CellKey);
		}
		if (!coverage.length) continue;
		let itemId = `${id}-${
			variant.name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '-')
				.replace(/^-|-$/g, '') || 'item'
		}`;
		while (items.some((item) => item.id === itemId)) itemId += '-2';
		items.push({
			id: itemId,
			name: variant.name,
			slot: id,
			status: 'accepted',
			mirror: 'generate',
			materials: [],
			prompt: variant.name,
			baseHash,
			layers: [{ id: 'main', role: 'fg', z: slotZ, cells: rows }],
			coverage,
			provenance: []
		});
		if (worn?.has(variant)) outfit[id] = itemId;
	}
	if (worn) return { slots, items, outfit };
	// Without a worn sheet, PixelLab draws only worn items on moves: wear the variant drawn on the most frames, the first
	// listed on a tie.
	for (const item of items) {
		const worn = items.find((other) => other.id === outfit[item.slot]);
		if (!worn || item.coverage!.length > worn.coverage!.length) outfit[item.slot] = item.id;
	}
	return { slots, items, outfit };
}

/** PixelDoll tucks a slot under the items its slot `clips` (hair under headwear: only what hangs below the brim shows), but
 *  PixelLab keeps some of it whole (hair over a crown). For each worn item whose slot tucks a worn slot, its "show all" goes
 *  on only when the standing views composed that way match the download's worn sheet strictly better than tucked ones.
 *  Without that proof the default stays: tucked. `sheet` holds the worn sheet's cells, placed like the standing views. */
export function untuckFromSheet(project: Project, sheet: ReadonlyMap<DirectionName, Img>) {
	const m = project.manifest,
		outfit = m.presets[0].items;
	const matching = () => {
		let same = 0;
		for (const [dir, worn] of sheet) {
			const shown = composeCell(project, outfit, DEFAULT_MOVE, dir, 0);
			if (shown.w !== worn.w || shown.h !== worn.h) return -1;
			for (let i = 0; i < worn.data.length; i += 4)
				if ([0, 1, 2, 3].every((k) => shown.data[i + k] === worn.data[i + k])) same++;
		}
		return same;
	};
	for (const over of m.items) {
		if (outfit[over.slot] !== over.id) continue;
		for (const slot of m.slots.find(({ id }) => id === over.slot)?.clips ?? []) {
			if (!outfit[slot]) continue;
			const tucked = matching();
			over.untucks = [...(over.untucks ?? []), slot];
			if (matching() > tucked) continue;
			over.untucks = over.untucks.filter((target) => target !== slot);
			if (!over.untucks.length) delete over.untucks;
		}
	}
}
