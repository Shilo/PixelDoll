// PixelLab's layered character download ("download everything" on a paper-doll character): `layers/paperdoll.json` plus
// full-canvas, pixel-aligned PNGs for the base body and every slot variant, standing and per animation. The public API's
// character ZIP has no layers, so this archive is the only source of separate equipment. It is read as a regular PixelLab
// character (rotations/ and animations/ rebuilt from the base layers) plus one PixelDoll item per variant, so every layer
// passes through the same placement as the base frame it was drawn on.
import { createSlot, SLOTS } from '../items/slots.ts';
import { LocalizedError, message, type Message } from '../message.ts';
import { cellKey, DIRECTIONS, type DirectionName, type Sha256 } from '../rig/rig.ts';
import type { CellKey, Item, Slot, SlotProfile } from './manifest.ts';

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
	const actions = (animations ?? []) as { action: string }[];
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
	for (const { folder, dir, layer, frame, path } of frames)
		if (layer === 'base') out.set(framePath(folder, dir, frame), files.get(path)!);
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
			const own = `${slot.name}__${folder.split('/').pop()}`;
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
	return { files: out, variants, warnings, warningKeys };
}

/** PixelLab slot → PixelDoll slot behavior. A kind with no built-in equivalent, or one whose built-in an earlier PixelLab slot
 *  already took, becomes its own category, so every PixelLab slot can still be worn at once as it was there. */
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
	tack: 'neck'
};

/** One accepted item per variant, drawn in PixelLab's order: each layer's z keeps its PixelDoll slot's depth unless that
 *  would draw it under a slot PixelLab drew first. */
export function paperDollItems(
	variants: readonly PaperDollVariant[],
	cells: Map<string, { move: string; dir: DirectionName; index: number; length: number }>,
	placed: Map<string, Sha256 | null>,
	baseHash: Sha256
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
			const profile = SLOT_MAP[variant.slot] ?? 'accessory';
			const builtin = SLOTS.find((slot) => slot.id === profile);
			const label = variant.slot.charAt(0).toUpperCase() + variant.slot.slice(1);
			let slot: Slot;
			if (builtin && !taken.has(profile)) slot = structuredClone(builtin);
			else {
				let custom = `pixellab-${variant.slot.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'slot'}`;
				while (taken.has(custom)) custom += '-2';
				slot = createSlot(custom, profile, label);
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
	}
	// The download does not say which variant is worn, but PixelLab draws only worn items on moves: wear the variant drawn
	// on the most frames, the first listed on a tie.
	for (const item of items) {
		const worn = items.find((other) => other.id === outfit[item.slot]);
		if (!worn || item.coverage!.length > worn.coverage!.length) outfit[item.slot] = item.id;
	}
	return { slots, items, outfit };
}
