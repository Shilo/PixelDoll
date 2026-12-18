// Sheets (manifest-spec §3 inv. 1–2, §5): one UNTRIMMED sheet per layer per animation. Rows = rig.directions (mirrored
// rows baked), cols = cells. Transparent cells stay in the grid. Each layer uses its own cell (v1.3.1 oversize); baked sheets use
// bakedFrame() (the union of every layer around the pivot).
import { makeImg, type Img } from '../image/png.ts';
import { hasHeldAction } from '../compose/heldAction.ts';
import {
	actionFragment,
	actionGearComplete,
	actionLayerFragment,
	actionLowerSlot,
	actionSetScore,
	layerOffset,
	rigFrame,
	bakedFrame,
	cellImg,
	composeCell,
	layerFrame,
	over,
	ownValue,
	type Frame
} from '../runtime/paperdoll.js';
import type {
	ActionLayers,
	DirectionName,
	Item,
	Layer,
	Manifest,
	Preset,
	Project
} from '../store/manifest.ts';
import { bakedSheetPath, portablePathId } from './paths.ts';
import { fileStemHash } from '../runtime/paths.js';

export const sheetPath = (
	item: Pick<Item, 'id'>,
	layer: Pick<Layer, 'id'>,
	clip: string,
	kind?: 'source' | 'lower' | 'upper'
) =>
	`layers/${portablePathId(item.id)}/${portablePathId(clip)}${layer.id === 'bg' ? '.behind' : ''}${kind ? '.' + kind : ''}.png`;

/** GameMaker names an imported sprite after its file name without the folder or `_stripN`, and sprite names are
 *  project-wide, so the stem names the character, item, clip and direction. `taken` holds the stems already used in
 *  this export: a stem that normalizes to one of them takes the first free `_2`, `_3`… suffix, in export order. A
 *  short code from the exact character export ID ends the stem, so two characters in one game share a name only if
 *  both their readable stems and their codes match, even when their IDs normalize alike (`fire-knight`, `fire_knight`)
 *  or join alike (`knight` + `red_cape`, `knight_red` + `cape`). */
export function stripPath(
	character: string,
	item: Pick<Item, 'id'>,
	layer: Pick<Layer, 'id'>,
	clip: string,
	direction: DirectionName,
	cells: number,
	taken: Set<string>
) {
	const label = [character, item.id, clip, direction]
		.map((part) => portablePathId(part, 48).replace(/[^a-z0-9_]/g, '_'))
		.join('_');
	const want = `${/^[a-z]/.test(label) ? label : `pd_${label}`}${layer.id === 'bg' ? '_behind' : ''}`;
	let stem = want;
	for (let n = 2; taken.has(stem); n++) stem = `${want}_${n}`;
	taken.add(stem);
	return `strips/${portablePathId(item.id)}/${stem}_${fileStemHash(character).slice(0, 4)}_strip${cells}.png`;
}

function grid(
	p: Project,
	anim: string,
	{ w, h }: Frame,
	cell: (dir: DirectionName, i: number) => Img | null
): Img {
	const { rig } = p.manifest;
	const a = rig.animations.find((x) => x.id === anim)!;
	const out = makeImg(a.cells * w, rig.directions.length * h);
	rig.directions.forEach((d, r) => {
		for (let c = 0; c < a.cells; c++) {
			const im = cell(d.id, c);
			if (im) over(out, im, c * w, r * h);
		}
	});
	return out;
}

export const layerSheet = (p: Project, layer: Layer, anim: string) =>
	grid(p, anim, layerFrame(p.manifest.rig, layer), (d, i) => cellImg(p, layer, anim, d, i));
export function bakedSheet(
	p: Project,
	items: Preset['items'],
	anim: string,
	f = bakedFrame(p.manifest),
	/** The outfit each facing draws (the export's omissions), so a baked sheet hides partial gear as the runtimes do. */
	outfit = (worn: Preset['items'], _dir: DirectionName) => worn
) {
	return grid(p, anim, f, (d, i) => composeCell(p, outfit(items, d), anim, d, i, f));
}

export interface ActionSheetOptions {
	waist: number;
	walk: readonly string[];
	attacks: readonly string[];
}

/** Source-color sheets reuse each layer's atlas grid and pivot. Registration and gear checks are baked once. */
export function actionSheets(
	p: Project,
	manifest: Manifest,
	options: ActionSheetOptions,
	held?: Project
) {
	const files: { name: string; data: Img }[] = [];
	const data: ActionLayers = { planes: [], pairs: [] };
	const { rig } = p.manifest;
	const base = rigFrame(rig);
	const items = new Map(p.manifest.items.map((item) => [item.id, item]));
	const heldItems = new Map(held?.manifest.items.map((item) => [item.id, item]));
	function prepare(clip: string, part: 'lower' | 'upper') {
		const move = manifest.rig.animations.find(({ id }) => id === clip);
		if (!move) return undefined;
		const poses = Object.fromEntries(
			rig.directions.map(({ id: direction }) => [
				direction,
				Array.from({ length: move.cells }, (_, cell) =>
					actionFragment(p, { clip, direction, cell }, options.waist, part)
				)
			])
		);
		const checks = new Map(rig.directions.map(({ id }) => [id, new Set<string>()]));
		const used = new Set(move.frames.map(({ cell }) => cell));
		const anchors = rig.directions.map(({ id: direction }) => ({
			direction,
			cells: poses[direction].map((pose): [number, number] | null =>
				pose ? [Math.round(pose.hip.x), Math.round(pose.hip.y)] : null
			)
		}));
		if (!anchors.some((d) => d.cells.some(Boolean))) return undefined;
		data.planes.push({ clip, part, anchors });
		for (const item of manifest.items) {
			const body = item.id === rig.baseItem || item.variantOf === rig.baseItem;
			const source = items.get(item.id)!;
			if (body || part === 'upper' || actionLowerSlot(item.slot))
				for (const { id } of rig.directions)
					if (!actionGearComplete(p, source, clip, id, used)) checks.get(id)!.add(item.id);
			if (!body && (part === 'lower') !== actionLowerSlot(item.slot)) continue;
			for (const layer of item.layers) {
				const original = source.layers.find(({ id }) => id === layer.id)!;
				layer.actionSheets ??= {};
				const paths = (layer.actionSheets[part] ??= {});
				if (!body) {
					const adjusted = heldItems.get(item.id)?.layers.find((l) => l.id === layer.id);
					if (held && part === 'upper' && adjusted && hasHeldAction(adjusted, clip)) {
						const name = sheetPath(item, layer, clip, part);
						paths[clip] = name;
						files.push({ name, data: layerSheet(held, adjusted, clip) });
						continue;
					}
					paths[clip] = ownValue(layer.sourceSheets, clip) ?? layer.sheets![clip];
					continue;
				}
				const frame = layerFrame(rig, original);
				const name = sheetPath(item, layer, clip, part);
				const sheet = grid(p, clip, frame, (dir, cell) => {
					const pose = poses[dir][cell],
						image = cellImg(p, original, clip, dir, cell);
					if (!pose || !image) return null;
					return actionLayerFragment(image, frame, base, pose);
				});
				paths[clip] = name;
				files.push({ name, data: sheet });
			}
		}
		return { clip, poses, checks, move, used };
	}
	const lower = [...new Set(options.walk)].flatMap((clip) => prepare(clip, 'lower') ?? []);
	const upper = [...new Set(options.attacks)].flatMap((clip) => prepare(clip, 'upper') ?? []);
	const bodyIDs = new Set(
		manifest.items
			.filter((item) => item.id === rig.baseItem || item.variantOf === rig.baseItem)
			.map(({ id }) => id)
	);
	for (const walk of lower)
		for (const attack of upper) {
			for (const { id: direction } of rig.directions) {
				if (walk.move.directions && !walk.move.directions.includes(direction)) continue;
				if (attack.move.directions && !attack.move.directions.includes(direction)) continue;
				const pairs: ReturnType<typeof layerOffset>[] = [];
				const cells = walk.poses[direction].flatMap((lo, w) =>
					attack.poses[direction].map((hi, a) => {
						if (!walk.used.has(w) || !attack.used.has(a) || !lo || !hi) return null;
						const offset = layerOffset(lo, hi);
						pairs.push(offset);
						return {
							x: offset.x - (Math.round(lo.hip.x) - Math.round(hi.hip.x)),
							y: offset.y - (Math.round(lo.hip.y) - Math.round(hi.hip.y))
						};
					})
				);
				const missingAttack = attack.checks.get(direction)!;
				const blocked = [
					...new Set([
						...[...walk.checks.get(direction)!].filter((id) => !missingAttack.has(id)),
						...[...missingAttack].filter((id) => bodyIDs.has(id))
					])
				];
				if (
					!blocked.includes(rig.baseItem) &&
					pairs.length === walk.used.size * attack.used.size &&
					!actionSetScore(pairs, base.w).fallback
				)
					data.pairs.push({
						walk: walk.clip,
						action: attack.clip,
						direction,
						upperCells: attack.move.cells,
						blocked,
						cells
					});
			}
		}
	if (!data.pairs.length) {
		for (const item of manifest.items) for (const layer of item.layers) delete layer.actionSheets;
		return [];
	}
	manifest.actionLayers = data;
	return files;
}

/** A full grid (one row per rig direction) and the cell it is sliced into. */
export interface SheetGrid {
	image: Img;
	cell: Frame;
}

/** Every grid an exported manifest references: layer, palette and action sheets, then baked outfit sheets. */
export function manifestGrids(m: Manifest, files: Map<string, Img>): Map<string, SheetGrid> {
	const grids = new Map<string, SheetGrid>();
	const add = (path: string | undefined, cell: Frame) => {
		const image = path && files.get(path);
		if (path && image) grids.set(path, { image, cell });
	};
	for (const item of m.items)
		for (const layer of item.layers) {
			const cell = layerFrame(m.rig, layer);
			for (const { id } of m.rig.animations)
				for (const path of [
					layer.sheets?.[id],
					layer.sourceSheets?.[id],
					layer.actionSheets?.lower?.[id],
					layer.actionSheets?.upper?.[id]
				])
					add(path, cell);
		}
	const { bakedCell, bakedPivot } = m.export ?? {};
	if (bakedCell && bakedPivot)
		for (const id of m.export?.baked ?? [])
			for (const anim of m.rig.animations)
				add(bakedSheetPath(id, anim.id), { ...bakedCell, ...bakedPivot });
	return grids;
}

/** True when every cell of `row` is the exact horizontal flip of the same cell in `source`. */
function rowIsFlip({ image, cell }: SheetGrid, row: number, source: number): boolean {
	const { w, h } = cell,
		data = image.data;
	for (let y = 0; y < h; y++) {
		const a = (row * h + y) * image.w,
			b = (source * h + y) * image.w;
		for (let x = 0; x < image.w; x++) {
			const left = x - (x % w),
				mirror = left + w - 1 - (x % w);
			for (let k = 0; k < 4; k++)
				if (data[(a + x) * 4 + k] !== data[(b + mirror) * 4 + k]) return false;
		}
	}
	return true;
}

/**
 * The rows a compact export stores, or undefined when every direction keeps its row. A mirrored direction is
 * dropped only when every grid stores it as the exact per-cell flip of its source, and every cell is centered on its
 * pivot, so a flip about the pivot draws the same pixels in every engine.
 */
export function compactRows(m: Manifest, grids: Iterable<SheetGrid>): DirectionName[] | undefined {
	const all = [...grids];
	const { directions } = m.rig;
	if (all.some(({ cell }) => 2 * cell.x !== cell.w)) return undefined;
	const index = (id: DirectionName) => directions.findIndex((d) => d.id === id);
	const dropped = new Set(
		directions
			.filter(
				({ id, mirrorOf }) =>
					mirrorOf &&
					index(mirrorOf) >= 0 &&
					!directions[index(mirrorOf)].mirrorOf &&
					all.every((grid) => rowIsFlip(grid, index(id), index(mirrorOf)))
			)
			.map(({ id }) => id)
	);
	return dropped.size
		? directions.filter(({ id }) => !dropped.has(id)).map(({ id }) => id)
		: undefined;
}

/** A grid with only the stored rows, top to bottom. */
export function keepRows(m: Manifest, { image, cell }: SheetGrid, rows: DirectionName[]): Img {
	const out = makeImg(image.w, rows.length * cell.h),
		size = image.w * cell.h * 4;
	rows.forEach((id, row) => {
		const from = m.rig.directions.findIndex((d) => d.id === id);
		out.data.set(image.data.subarray(from * size, (from + 1) * size), row * size);
	});
	return out;
}

/** One sheet row (= one direction) as a strip image. */
export function sheetRow(sheet: Img, row: number, h: number): Img {
	const w = sheet.w;
	return { w, h, data: sheet.data.slice(row * h * w * 4, (row + 1) * h * w * 4) };
}

export function selfTest() {
	const im: Img = { w: 2, h: 1, data: new Uint8ClampedArray([1, 0, 0, 255, 0, 0, 0, 0]) };
	const m = {
		rig: {
			cell: { w: 2, h: 1 },
			baseItem: 'base',
			directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
			animations: [{ id: 'walk', cells: 3 }]
		},
		slots: [{ id: 'body', z: 10 }],
		items: []
	};
	const layer = {
		id: 'main',
		role: 'fg',
		z: 10,
		cells: { walk: { east: [null, 'sha256:a', null] } }
	} as Layer;
	const p = { manifest: m, images: new Map([['sha256:a', im]]) } as unknown as Project;
	const s = layerSheet(p, layer, 'walk');
	console.assert(s.w === 6 && s.h === 3, `sheet size ${s.w}x${s.h} = cells*w x dirs*h`);
	const at = (x: number, y: number) =>
		s.data.slice((y * s.w + x) * 4, (y * s.w + x) * 4 + 4).join();
	console.assert(at(2, 1) === '1,0,0,255' && at(3, 1) === '0,0,0,0', 'east cell 1 placed at col 1');
	console.assert(
		at(3, 2) === '1,0,0,255' && at(2, 2) === '0,0,0,0',
		'west row = baked flip of east'
	);
	console.assert(
		[...s.data.slice(0, 6 * 4)].every((v) => v === 0),
		'south row transparent (no cells), still present'
	);
	console.assert(sheetRow(s, 1, 1).data.join() === s.data.slice(24, 48).join(), 'sheetRow');
	console.assert(
		sheetPath({ id: 'cape' }, { id: 'bg' }, 'walk') === 'layers/cape/walk.behind.png',
		'sheetPath'
	);
	const big = layerSheet(
		p,
		{ ...layer, cell: { w: 4, h: 3 }, cells: { walk: { east: [null, null, null] } } },
		'walk'
	);
	console.assert(
		big.w === 12 && big.h === 9,
		`oversize layer sheet ${big.w}x${big.h} = cells*layer.w x dirs*layer.h`
	);
}
