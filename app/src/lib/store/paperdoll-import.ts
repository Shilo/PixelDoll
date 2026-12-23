// PixelLab's layered equipment downloads, both with full-canvas, pixel-aligned PNGs for the base body and every item,
// standing and per animation: the website's "download everything" on a paper-doll character (`layers/paperdoll.json`)
// and the API's GET /characters/{id}/equipment/export (`outfit.json`, with bare/, dressed/ and items/ folders). Either is
// read as a regular PixelLab character (rotations/ and animations/ rebuilt from the base layers) plus one PixelDoll item
// per variant, so every layer passes through the same placement as the base frame it was drawn on. Import from PixelLab
// instead layers the API export onto PixelLab's character ZIP, which keeps every state, move and keypoint.
import { createSlot, isAnimalCategory, SLOTS, type AnimalCategory } from '../items/slots.ts';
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
	/** Whether the character wears it, when the download says so (outfit.json); paperdoll.json leaves it to the worn sheet. */
	worn?: boolean;
	/** Whether headwear hides the hair under it, when the download says so (outfit.json's covers_hair). */
	coversHair?: boolean;
	/** outfit.json: what makes it the same piece of gear on another State (gearKey). */
	key?: string;
}
export interface PaperDollArchive {
	/** The base in PixelLab's character ZIP layout plus every layer PNG at its original path. */
	files: Map<string, Uint8Array>;
	variants: PaperDollVariant[];
	/** Rebuilt move frame path → where the standing view's top-left sits on that move's canvas (paperdoll.json `canvas`),
	 *  and that view's path when it is not `rotations/<dir>.png`. */
	canvas: Map<string, { dir: DirectionName; dx: number; dy: number; standing?: string }>;
	/** The worn look's standing sheet (`with the outfit/<name>-Rotations-…png`): one `size` cell per direction, in order. */
	outfitSheet?: string;
	size: { width: number; height: number };
	views: DirectionName[];
	warnings: string[];
	warningKeys: Message[];
	/** outfit.json: every slot bottom to top, and how many of its listed items share each gear key, art or not. */
	slotOrder?: string[];
	gear?: Map<string, number>;
}

/** The folder holding `paperdoll.json` when the archive is a layered download with nothing else to import, else undefined. */
export function paperDollRoot(files: Map<string, Uint8Array>): string | undefined {
	const found = [...files.keys()].filter((path) => /(^|\/)paperdoll\.json$/.test(path));
	return found.length === 1 ? found[0].slice(0, -'paperdoll.json'.length) : undefined;
}

const object = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string';
const shapeError = (file = 'paperdoll.json') =>
	new LocalizedError(
		`This paper-doll export has an invalid ${file}. Download it again from PixelLab.`,
		'import.error.paperDollShape',
		{ file }
	);
const missingError = (path: string) =>
	new LocalizedError(
		`This paper-doll export is missing ${path}. Download it again from PixelLab.`,
		'import.error.paperDollFile',
		{ path }
	);
/** A move or item name PixelLab wrote, as a path-safe name that no earlier one in `used` has. */
const uniqueName = (name: string, used: Set<string>) => {
	let unique = name;
	for (let n = 2; used.has(unique); n++) unique = `${name} ${n}`;
	used.add(unique);
	return unique;
};
/** The rebuilt character's metadata.json: its name, canvas, and side view when it faces only east and west. */
function characterMetadata(
	name: string,
	size: { width: number; height: number },
	views: readonly DirectionName[]
) {
	const side = views.every((dir) => dir === 'east' || dir === 'west');
	return new TextEncoder().encode(
		JSON.stringify({
			character: {
				name,
				size: { width: size.width, height: size.height },
				...(side && { view: 'side' })
			}
		})
	);
}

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
		if (!bytes) throw missingError(path);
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
		if (!moveNames.has(folder))
			moveNames.set(
				folder,
				uniqueName(actions[+index - 1]?.action.replace(/\//g, '-').trim() || folder, used)
			);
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
	out.set(
		'metadata.json',
		characterMetadata(name, { width: size.width as number, height: size.height as number }, views)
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

/** The folder holding the API equipment export's `outfit.json` when it is the only one, else undefined. */
export function outfitRoot(files: Map<string, Uint8Array>): string | undefined {
	const found = [...files.keys()].filter((path) => /(^|\/)outfit\.json$/.test(path));
	return found.length === 1 ? found[0].slice(0, -'outfit.json'.length) : undefined;
}

/** PixelLab's API equipment export (GET /characters/{id}/equipment/export): `bare/` holds the body, `items/<folder>/` each
 *  item aligned with it pixel for pixel, and outfit.json the canvas, directions, stacking order, which items are worn,
 *  whether headwear covers the hair, and where each move's canvas sits on the standing one (`framing`). */
export function readOutfitExport(files: Map<string, Uint8Array>, root: string): PaperDollArchive {
	let data: unknown;
	try {
		data = JSON.parse(new TextDecoder().decode(files.get(`${root}outfit.json`)));
	} catch {
		throw shapeError('outfit.json');
	}
	if (!object(data)) throw shapeError('outfit.json');
	const { character, canvas: size, directions, items, animations } = data;
	const order = (field: unknown) => (Array.isArray(field) ? field.filter(text) : []);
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
		!Array.isArray(items) ||
		(animations !== undefined && !Array.isArray(animations))
	)
		throw shapeError('outfit.json');
	const width = size.width as number,
		height = size.height as number;
	const views = directions as DirectionName[];
	const warnings: string[] = [],
		warningKeys: Message[] = [];
	const leftOut = (name: string) => {
		warnings.push(`“${name}” was left out: it has no artwork in this export.`);
		warningKeys.push(message('import.warning.paperDollVariant', { item: name }));
	};
	const out = new Map<string, Uint8Array>();
	for (const dir of views) {
		const path = `${root}bare/rotations/${dir}.png`;
		const bytes = files.get(path);
		if (!bytes) throw missingError(path);
		out.set(`rotations/${dir}.png`, bytes);
	}
	// bare/animations/<folder>/<dir>/frame_NNN.png; every item's own frames sit at the same path under its folder. A move
	// listed without a usable folder is still read from its frames, named after its folder.
	const moves = (animations ?? []).filter(
		(move): move is { folder: string; name?: unknown; framing?: unknown } =>
			object(move) && text(move.folder) && !!move.folder
	);
	const used = new Set<string>(),
		moveNames = new Map<string, string>();
	for (const move of moves)
		if (!moveNames.has(move.folder))
			moveNames.set(
				move.folder,
				uniqueName((text(move.name) && move.name.replace(/\//g, '-').trim()) || move.folder, used)
			);
	const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const frames: { source: string; path: string }[] = [];
	const canvas: PaperDollArchive['canvas'] = new Map();
	for (const [source, bytes] of files) {
		const match = new RegExp(
			`^${escaped}bare/(animations/([^/]+)/([a-z-]+)/frame_\\d+\\.png)$`
		).exec(source);
		if (!match || !DIRECTIONS.includes(match[3] as DirectionName)) continue;
		const [, relative, folder, dir] = match;
		if (!moveNames.has(folder)) moveNames.set(folder, uniqueName(folder, used));
		const path = `animations/${moveNames.get(folder)}/${relative.slice(`animations/${folder}/`.length)}`;
		out.set(path, bytes);
		frames.push({ source: relative, path });
		const framing = moves.find((move) => move.folder === folder)?.framing;
		const offset = object(framing) ? framing[dir] : undefined;
		if (object(offset) && Number.isInteger(offset.dx) && Number.isInteger(offset.dy))
			canvas.set(path, {
				dir: dir as DirectionName,
				dx: offset.dx as number,
				dy: offset.dy as number
			});
	}
	for (const move of moves)
		if (!frames.some(({ source }) => source.startsWith(`animations/${move.folder}/`))) {
			const name = moveNames.get(move.folder)!;
			warnings.push(
				`“${name}” was left out: its animation frames could not be read. Export it again with individual numbered frames.`
			);
			warningKeys.push(message('import.warning.skippedMove', { move: name }));
		}
	// PixelDoll draws variants in the order listed, so the items follow outfit.json's stacking order, bottom to top:
	// draw_order orders the slots this character uses; a slot it leaves out goes after its nearest predecessor in
	// slot_order_reference, which orders every slot.
	const stack = order(data.draw_order);
	const reference = order(data.slot_order_reference);
	reference.forEach((slot, at) => {
		if (stack.includes(slot)) return;
		const before = reference.slice(0, at).findLast((other) => stack.includes(other));
		stack.splice(before === undefined ? 0 : stack.indexOf(before) + 1, 0, slot);
	});
	const rank = (slot: string) => {
		const at = stack.indexOf(slot);
		return at >= 0 ? at : Infinity;
	};
	const listed = items
		.map((item, index) => ({ item: item as unknown, index }))
		.filter(({ item }) => {
			if (object(item) && text(item.slot) && item.slot && text(item.folder) && item.folder)
				return true;
			leftOut(object(item) && text(item.name) ? item.name : 'An item');
			return false;
		}) as {
		item: {
			slot: string;
			folder: string;
			name?: unknown;
			description?: unknown;
			worn?: unknown;
			covers_hair?: unknown;
		};
		index: number;
	}[];
	listed.sort((a, b) => rank(a.item.slot) - rank(b.item.slot) || a.index - b.index);
	// PixelLab draws each State's gear as its own items, so the same piece on two States is recognized by its slot, its full
	// description (name holds it whole; description is cut short) and whether it covers the hair (said or not: an unsaid
	// flag keeps the hair as it is, a false one shows all of it). A piece without a name is never taken for another's.
	const gearKey = (item: (typeof listed)[number]['item'], label: string | undefined) =>
		label
			? [item.slot, label.toLowerCase().replace(/\s+/g, ' ').trim(), String(item.covers_hair)].join(
					'\n'
				)
			: undefined;
	const gear = new Map<string, number>();
	const variants: PaperDollVariant[] = [];
	for (const { item } of listed) {
		const folder = item.folder.replace(/^\/+|\/+$/g, '');
		const label = [item.name, item.description].find((value) => text(value) && value.trim());
		const name = (label as string | undefined)?.trim().slice(0, 60) || item.slot;
		// Only a full name tells a piece apart (its description is cut short).
		const key = gearKey(item, text(item.name) && item.name.trim() ? item.name : undefined);
		if (key) gear.set(key, (gear.get(key) ?? 0) + 1);
		const layers = new Map<string, string>();
		for (const dir of views) {
			const path = `${root}${folder}/rotations/${dir}.png`;
			if (files.has(path)) layers.set(`rotations/${dir}.png`, path);
		}
		for (const { source, path } of frames) {
			const layer = `${root}${folder}/${source}`;
			if (files.has(layer)) layers.set(path, layer);
		}
		if (!layers.size) {
			leftOut(name);
			continue;
		}
		for (const path of layers.values()) out.set(path, files.get(path)!);
		variants.push({
			slot: item.slot,
			name,
			layers,
			worn: item.worn === true,
			...(typeof item.covers_hair === 'boolean' && { coversHair: item.covers_hair }),
			key
		});
	}
	const name = (text(character) && character.trim()) || 'Imported character';
	out.set('metadata.json', characterMetadata(name, { width, height }, views));
	return {
		files: out,
		variants,
		canvas,
		size: { width, height },
		views,
		warnings,
		warningKeys,
		slotOrder: stack,
		gear
	};
}

/** Where the API equipment export's items land in PixelLab's character ZIP. */
export const EQUIPMENT_PREFIX = 'pixeldoll-equipment/';

/** PixelLab's character ZIP (every state of a character, with its metadata and keypoints) plus the equipment export of
 *  any of its states, as one archive. Each export's `bare/` pictures are its own state's frames, so each item layer is
 *  matched to the frame it was drawn on by its pixels; a move only an export has (PixelLab's character ZIP can leave one
 *  out) is added to that state. PixelLab draws each state's gear as items of its own: a piece the standing state also has
 *  (gearKey, unique on both) becomes that item's art on this state, any other stays an item of its own, not worn. An
 *  export whose standing views are not its state's cannot line up and is left out with a note. */
export async function mergeOutfitExports(
	files: Map<string, Uint8Array>,
	exports: ReadonlyMap<string, Map<string, Uint8Array>>,
	standingId: string,
	decode: (bytes: Uint8Array) => Promise<Img>
): Promise<PaperDollArchive> {
	let metadata: unknown;
	try {
		metadata = JSON.parse(new TextDecoder().decode(files.get('metadata.json')));
	} catch {
		throw shapeError('metadata.json');
	}
	type State = {
		character: Record<string, unknown>;
		folder?: unknown;
		frames: Record<string, unknown>;
	};
	const states = (object(metadata) && Array.isArray(metadata.states) ? metadata.states : []).filter(
		(state): state is State =>
			object(state) && object(state.character) && text(state.character.id) && object(state.frames)
	);
	const idOf = (state: State) => (state.character.id as string).toLowerCase();
	const standingKey = standingId.toLowerCase();
	const exported = (state: State) =>
		[...exports].find(([id]) => id.toLowerCase() === idOf(state))?.[1];
	// The standing state first: its items are the ones another state's gear joins.
	const order = states
		.filter((state) => exported(state))
		.sort((a, b) => Number(idOf(b) === standingKey) - Number(idOf(a) === standingKey));
	const merged = new Map(files);
	// The standing State's equipment with no such State to go on (an older ZIP without a states list): left out, as a
	// different body's.
	const unplaced =
		[...exports.keys()].some((id) => id.toLowerCase() === standingKey) &&
		!order.some((state) => idOf(state) === standingKey);
	const canvas: PaperDollArchive['canvas'] = new Map();
	const warnings: string[] = [],
		warningKeys: Message[] = [];
	if (unplaced) {
		warnings.push(
			'PixelLab’s equipment for this character shows a different body, so its items were left out.'
		);
		warningKeys.push(message('import.warning.equipmentMismatch'));
	}
	const pictures = new Map<string, Promise<Img>>();
	const picture = (path: string, bytes: Uint8Array) => {
		let work = pictures.get(path);
		if (!work) pictures.set(path, (work = decode(bytes)));
		return work;
	};
	// How alike two pictures are: 2 the same art (read as straight alpha: PixelLab may store a clear pixel's color either
	// way), 1 the same canvas with at most 1% of the visible pixels changed (a touch-up since the items were drawn, which
	// they still fit), 0 different.
	const likeness = async (a: string, aBytes: Uint8Array, b: string, bBytes: Uint8Array) => {
		if (aBytes.length === bBytes.length && aBytes.every((byte, i) => byte === bBytes[i])) return 2;
		const [x, y] = await Promise.all([picture(a, aBytes), picture(b, bBytes)]);
		if (x.w !== y.w || x.h !== y.h) return 0;
		let visible = 0,
			changed = 0;
		for (let i = 0; i < x.data.length; i += 4)
			if (x.data[i + 3] || y.data[i + 3]) {
				visible++;
				if ([0, 1, 2, 3].some((k) => x.data[i + k] !== y.data[i + k])) changed++;
			}
		return !changed ? 2 : changed <= visible / 100 ? 1 : 0;
	};
	// Layers sit outside any animations/ folder, which the character ZIP's reader takes for undeclared frames.
	let layerCount = 0;
	let metadataChanged = false;
	// A folder of the ZIP's own that takes that name leaves it alone.
	let home = EQUIPMENT_PREFIX;
	for (let n = 2; [...files.keys()].some((path) => path.startsWith(home)); n++)
		home = `${EQUIPMENT_PREFIX.slice(0, -1)}-${n}/`;
	// Every layered state's claims on ZIP pictures (see layerState), its copies, and the copy names in use.
	const claimed = new Map<string, string>(),
		copied = new Map<string, string>(),
		taken = new Set<string>();
	/** One state's export layered onto that state's frames, or undefined when its standing views are another body. */
	const layerState = async (state: State, equipment: Map<string, Uint8Array>) => {
		const root = outfitRoot(equipment);
		if (root === undefined) throw shapeError('outfit.json');
		const exportedState = readOutfitExport(equipment, root);
		const prefix = `${home}${idOf(state)}/`;
		const rotations = object(state.frames.rotations) ? state.frames.rotations : {};
		const clips = object(state.frames.animations) ? state.frames.animations : {};
		const targets = new Map<string, string[]>();
		// The state and export frame each ZIP picture carries the items of. A picture two clips share (the same frames listed
		// twice, a move reusing a standing view, a state drawn on another's picture) may show different gear in each: another
		// frame takes a copy of its own, one per picture and frame. This state's claims, copies and added files count only
		// once its equipment is layered on.
		const mine = new Map<string, string>(),
			copies = new Map<string, string>(),
			rewrites: (() => void)[] = [];
		const claim = (path: string, frame: string, use: (copy: string) => void) => {
			const by = `${idOf(state)}
${frame}`;
			const owner = mine.get(path) ?? claimed.get(path);
			if (owner === undefined || owner === by) {
				mine.set(path, by);
				return path;
			}
			const key = `${path}
${by}`;
			let copy = copies.get(key) ?? copied.get(key);
			if (!copy) {
				let n = 0;
				while (merged.has(`${prefix}shared/${n}.png`) || taken.has(`${prefix}shared/${n}.png`)) n++;
				const to = (copy = `${prefix}shared/${n}.png`);
				taken.add(to);
				copies.set(key, to);
				mine.set(to, by);
				rewrites.push(() => merged.set(to, files.get(path)!));
			}
			const to = copy;
			rewrites.push(() => use(to));
			return copy;
		};
		for (const dir of exportedState.views) {
			const path = rotations[dir],
				bytes = text(path) ? files.get(path) : undefined,
				bare = exportedState.files.get(`rotations/${dir}.png`)!;
			if (!bytes || !(await likeness(path as string, bytes, `${prefix}bare:${dir}`, bare)))
				return undefined;
			targets.set(`rotations/${dir}.png`, [
				claim(path as string, `rotations/${dir}.png`, (copy) => (rotations[dir] = copy))
			]);
		}
		// The export's moves by direction, each frame list in order: animations/<move>/<dir>/frame_NNN.png.
		const exportedMoves = new Map<string, Map<string, string[]>>();
		for (const path of exportedState.files.keys()) {
			const match = /^animations\/([^/]+)\/([a-z-]+)\/frame_\d+\.png$/.exec(path);
			if (!match) continue;
			const dirs = exportedMoves.get(match[1]) ?? new Map<string, string[]>();
			dirs.set(match[2], [...(dirs.get(match[2]) ?? []), path].sort());
			exportedMoves.set(match[1], dirs);
		}
		const added: Record<string, Record<string, string[]>> = {};
		const names = new Set(Object.keys(clips));
		// Every clip drawn from an export move, in every direction the move has: 2 the same art, 1 a touched-up copy.
		const words = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_');
		const pairs: { move: string; clip: string; level: number; named: boolean }[] = [];
		for (const [move, dirs] of exportedMoves)
			for (const [name, clip] of Object.entries(clips)) {
				if (!object(clip)) continue;
				let least = 2;
				for (const [dir, frames] of dirs) {
					const paths = clip[dir];
					if (!Array.isArray(paths) || paths.length !== frames.length || !paths.every(text))
						least = 0;
					else
						for (const [index, path] of paths.entries()) {
							const bytes = files.get(path);
							const bare = exportedState.files.get(frames[index])!;
							least = bytes
								? Math.min(
										least,
										await likeness(path, bytes, `${prefix}bare:${frames[index]}`, bare)
									)
								: 0;
							if (!least) break;
						}
					if (!least) break;
				}
				// PixelLab names a ZIP clip after the start of its move's name.
				const named = !!words(name) && words(move).startsWith(words(name));
				if (least) pairs.push({ move, clip: name, level: least, named });
			}
		// The best pairs first (the same art, then a clip named after its move), one clip per move and one move per clip, so
		// two moves on the same body each keep their own items. A clip left over (a ZIP can list the same frames twice) joins
		// the move it matches as closely as that move's own clip.
		pairs.sort((a, b) => b.level - a.level || Number(b.named) - Number(a.named));
		const owner = new Map<string, string>(),
			level = new Map<string, number>();
		for (const pair of pairs)
			if (!owner.has(pair.clip) && !level.has(pair.move)) {
				owner.set(pair.clip, pair.move);
				level.set(pair.move, pair.level);
			}
		for (const pair of pairs)
			if (!owner.has(pair.clip) && level.get(pair.move) === pair.level)
				owner.set(pair.clip, pair.move);
		for (const [move, dirs] of exportedMoves) {
			const matched = [...owner]
				.filter(([, owned]) => owned === move)
				.map(([name]) => clips[name] as Record<string, string[]>);
			if (!matched.length) {
				// A move PixelLab's character ZIP does not have: its bare frames join the state as a move of its own, placed
				// against the state's standing view as the export frames them. Each must be a picture: a damaged one leaves out
				// only this state's equipment.
				for (const frames of dirs.values())
					for (const frame of frames)
						await picture(`${prefix}${frame}`, exportedState.files.get(frame)!);
				const clip: Record<string, string[]> = (added[uniqueName(move, names)] = {});
				for (const [dir, frames] of dirs)
					clip[dir] = frames.map((frame) => {
						const path = `${prefix}${frame}`,
							bytes = exportedState.files.get(frame)!;
						const offset = exportedState.canvas.get(frame);
						// After the standing views' own copies: placed against the picture Standing shows.
						rewrites.push(() => {
							merged.set(path, bytes);
							const standing = rotations[dir];
							if (offset && text(standing)) canvas.set(path, { ...offset, standing });
						});
						return path;
					});
				matched.push(clip);
			}
			for (const [dir, frames] of dirs)
				for (const [index, frame] of frames.entries())
					targets.set(
						frame,
						matched.map((clip) =>
							claim(clip[dir][index], frame, (copy) => (clip[dir][index] = copy))
						)
					);
		}
		if (Object.keys(added).length) {
			state.frames.animations = { ...clips, ...added };
			metadataChanged = true;
		}
		const renamed = new Map<string, string>();
		const variants = exportedState.variants.map((variant) => {
			const layers = new Map<string, string>();
			for (const [base, layer] of variant.layers) {
				let path = renamed.get(layer);
				if (!path) {
					renamed.set(layer, (path = `${home}layers/${layerCount++}.png`));
					merged.set(path, exportedState.files.get(layer)!);
				}
				for (const target of targets.get(base) ?? []) layers.set(target, path);
			}
			return { ...variant, layers };
		});
		warnings.push(...exportedState.warnings);
		warningKeys.push(...exportedState.warningKeys);
		for (const rewrite of rewrites) rewrite();
		if (copies.size) metadataChanged = true;
		for (const [path, by] of mine) claimed.set(path, by);
		for (const [key, copy] of copies) copied.set(key, copy);
		return { ...exportedState, variants };
	};
	let standing: Awaited<ReturnType<typeof layerState>> = undefined,
		first: Awaited<ReturnType<typeof layerState>> = undefined;
	const combined: PaperDollVariant[] = [];
	for (const state of order) {
		const isStanding = idOf(state) === standingKey;
		const stateName =
			(text(state.character.name) && state.character.name.trim()) ||
			(text(state.folder) && state.folder.trim()) ||
			'State';
		/** Another State's piece keeps its name, told apart by its State's (and then a number) when that name is taken,
		 *  within the 60 characters an item name has. */
		const stateItemName = (name: string) => {
			const taken = (candidate: string) =>
				combined.some((other) => other.name.toLowerCase() === candidate.toLowerCase());
			if (!taken(name)) return name;
			const label = stateName.length > 24 ? `${stateName.slice(0, 23).trimEnd()}…` : stateName;
			for (let n = 1; ; n++) {
				const suffix = ` (${label}${n > 1 ? ` ${n}` : ''})`;
				const candidate = `${name.slice(0, 60 - suffix.length).trimEnd()}${suffix}`;
				if (!taken(candidate)) return candidate;
			}
		};
		let layered: Awaited<ReturnType<typeof layerState>>;
		try {
			layered = await layerState(state, exported(state)!);
		} catch (error) {
			// The standing state's unreadable export fails as before; another state's only loses its own items.
			if (isStanding) throw error;
			layered = undefined;
		}
		if (!layered) {
			if (isStanding) {
				warnings.push(
					'PixelLab’s equipment for this character shows a different body, so its items were left out.'
				);
				warningKeys.push(message('import.warning.equipmentMismatch'));
			} else {
				warnings.push(
					`PixelLab’s equipment for the “${stateName}” State could not be used, so its items were left out.`
				);
				warningKeys.push(message('import.warning.stateEquipmentLeftOut', { state: stateName }));
			}
			continue;
		}
		first ??= layered;
		if (isStanding) {
			standing = layered;
			combined.push(...layered.variants);
			continue;
		}
		for (const variant of layered.variants) {
			const key = variant.key;
			const twin =
				key && standing?.gear?.get(key) === 1 && layered.gear?.get(key) === 1
					? combined.find((other) => other.key === key && standing!.variants.includes(other))
					: undefined;
			// A frame both States draw on (the same picture) keeps the standing State's art.
			if (twin) {
				for (const [base, layer] of variant.layers)
					if (!twin.layers.has(base)) twin.layers.set(base, layer);
			} else {
				// Its own item, worn only by the outfit it came with: the standing state's outfit stays the starting look.
				combined.push({ ...variant, name: stateItemName(variant.name), worn: false });
			}
		}
	}
	if (metadataChanged)
		merged.set('metadata.json', new TextEncoder().encode(JSON.stringify(metadata)));
	// Items stack in the standing state's slot order (each export lists every slot), the first export's without it.
	const slotOrder = (standing ?? first)?.slotOrder ?? [];
	const rank = (slot: string) => {
		const at = slotOrder.indexOf(slot);
		return at >= 0 ? at : Infinity;
	};
	const variants = combined
		.map((variant, index) => ({ variant, index }))
		.sort((a, b) => rank(a.variant.slot) - rank(b.variant.slot) || a.index - b.index)
		.map(({ variant }) => variant);
	return {
		files: merged,
		variants,
		// PixelLab's character ZIP centers each move by size, as these frames are the same pictures; an added move keeps
		// the export's placement.
		canvas,
		size: (standing ?? first)?.size ?? { width: 0, height: 0 },
		views: (standing ?? first)?.views ?? [],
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
	// outfit.json states what is worn, so nothing is guessed from pictures.
	if (variants.some(({ worn }) => worn !== undefined))
		return new Set(variants.filter(({ worn }) => worn));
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
// PixelLab's humanoid editor slots, by their names in paperdoll.json (checked against a download using all ten):
// Headwear head, Hair hair, Chest top, Pants bottoms, Shoes shoes, Shoulders shoulders, Back back, Arms arms, Hands hands,
// Waist waist. Any other name imports as its own category named after it.
const SLOT_MAP: Record<string, SlotProfile | AnimalCategory> = {
	bottoms: 'legs',
	shoes: 'feet',
	knees: 'legs',
	top: 'torso_inner',
	dress: 'torso_outer',
	waist: 'waist',
	back: 'back',
	hands: 'arms',
	arms: 'arm_acc',
	shoulders: 'shoulders',
	hair: 'hair',
	head: 'head',
	held: 'main_hand',
	legwear: 'legs',
	barding: 'armor',
	saddle: 'saddle',
	tack: 'head' // a bridle and reins
};

/** The body template of a download that does not name it: only an animal wears a saddle, barding or tack, and lion is
 *  PixelLab's general quadruped (BODY_TEMPLATES). */
export const unnamedTemplate = (variants: readonly PaperDollVariant[] = []) =>
	variants.some(({ slot }) => ['saddle', 'barding', 'tack'].includes(slot)) ? 'lion' : 'mannequin';

/** A cell a source frame landed on: `length` frames in that clip and direction. */
export interface SourceCell {
	move: string;
	dir: DirectionName;
	index: number;
	length: number;
}

/** One accepted item per variant, drawn in PixelLab's order: each layer's z keeps its PixelDoll slot's depth unless that
 *  would draw it under a slot PixelLab drew first. */
export function paperDollItems(
	variants: readonly PaperDollVariant[],
	/** Every cell each source frame landed on. */
	cells: ReadonlyMap<string, readonly SourceCell[]>,
	placed: Map<string, Sha256 | null>,
	baseHash: Sha256,
	/** The variants the download shows worn (wornVariants); undefined falls back to the most-drawn variant per slot. */
	worn?: ReadonlySet<PaperDollVariant>,
	/** The categories the character starts with instead of the built-ins of the same key (animalSlots). */
	starting: readonly Slot[] = []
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
			const profile =
				starting.length && isAnimalCategory(variant.slot)
					? variant.slot
					: Object.hasOwn(SLOT_MAP, variant.slot)
						? SLOT_MAP[variant.slot]
						: 'accessory';
			const builtin = [...starting, ...SLOTS].find((slot) => slot.id === profile);
			const label = variant.slot.charAt(0).toUpperCase() + variant.slot.slice(1);
			let slot: Slot;
			if (builtin && !taken.has(profile)) slot = structuredClone(builtin);
			else {
				let custom = `pixellab-${variant.slot.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'slot'}`;
				while (taken.has(custom)) custom += '-2';
				slot = createSlot(custom, builtin ?? 'accessory', label);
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
		const slot = slots.find((slot) => slot.id === id)!;
		const rows: NonNullable<Item['layers'][number]['cells']> = {};
		const coverage: CellKey[] = [];
		for (const [base, layer] of variant.layers)
			for (const cell of cells.get(base) ?? []) {
				const row = ((rows[cell.move] ??= {})[cell.dir] ??= Array(cell.length).fill(null));
				row[cell.index] = placed.get(layer) ?? null;
				const key = cellKey(cell.move, cell.dir, cell.index) as CellKey;
				if (!coverage.includes(key)) coverage.push(key);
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
			layers: [{ id: 'main', role: 'fg', z: slot.z, cells: rows }],
			coverage,
			provenance: [],
			// Headwear that leaves the hair showing shows all of it, as PixelLab draws it.
			...(variant.coversHair === false && slot.clips?.length && { untucks: [...slot.clips] })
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
