import { KEY_NAME, pickKey } from '../image/chroma.ts';
import { sha256, stableStringify } from '../image/hash.ts';
import { bytesToBase64 } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { LocalizedError } from '../message.ts';
import { INPAINT_TIER_ONE_SIDE, inpaintTier } from '../pixellab/plans.ts';
import { requestIdentity } from '../pixellab/queue.ts';
import { editFrameCap, png, routes, type InpaintV3, type Req } from '../pixellab/routes.ts';
import { fromApi, hasAll } from '../rig/poses.ts';
import type { Skeleton } from '../rig/skeleton.ts';
import {
	cellKey,
	DEFAULT_MOVE,
	matchesStanding,
	PORTRAIT_FACINGS,
	rigArtworkVersion
} from '../rig/rig.ts';
import type { CellKey, Slot } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import {
	anchorChunks,
	bandMask,
	bandOf,
	cellsNote,
	dressItem,
	editGens,
	gridEstimate,
	gridFits,
	inputCell,
	itemPlanMinimumTier,
	itemRoute,
	meanSideGens,
	observedKeypoints,
	packGrid,
	padImg,
	padOf,
	planGens,
	type ItemSpec
} from './items.ts';
import type { RigCtx } from './run.ts';
import { behaviorOf, handOf, requireSlot, specSlot } from './slots.ts';

export interface ItemVariantInput {
	name: string;
	slot: string;
	prompt: string;
	count: number;
}

/** Serializable paid intent. The request's image bytes live in the queue. */
export interface ItemVariantPlan {
	rigId: string;
	version: string;
	requestHash: string;
	endpoint: '/edit-animation-v2' | '/inpaint-v3';
	layout: { cols: number; w: number; h: number } | null;
	spec: Omit<ItemSpec, 'id'>;
	seed: number;
	count: number;
	cell: CellKey;
	pad: number;
	aliases: { from: CellKey; to: CellKey }[];
	batches: CellKey[][];
	gens: number;
	finishGens: number;
	minimumTier: number;
}

const bodyLayer = ({ manifest }: StoredProject) =>
	manifest.items.find((item) => item.id === manifest.rig.baseItem)?.layers[0];

const slotVersion = (slot: Slot) => ({
	id: slot.id,
	behavior: behaviorOf(slot),
	class: slot.class,
	anchor: slot.anchor,
	band: slot.band,
	promptTemplate: slot.promptTemplate,
	z: slot.z,
	bgZ: slot.bgZ,
	clips: slot.clips,
	zOverrides: slot.zOverrides
});

export const itemVariantVersionInput = (rec: StoredProject, slot: string) =>
	stableStringify({
		rig: rigArtworkVersion(rec.manifest.rig, rec.character),
		body: bodyLayer(rec)?.cells,
		skeletons: rec.skeletons,
		slot: slotVersion(requireSlot(rec.manifest, slot))
	});

export const changedItemVariant = () =>
	new LocalizedError(
		'The character or equipment category changed. Make variations again for the current character.',
		'itemRoute.errors.variantChanged'
	);

export async function assertItemVariantPlan(rec: StoredProject, plan: ItemVariantPlan) {
	if (
		rec.id !== plan.rigId ||
		(await sha256(itemVariantVersionInput(rec, plan.spec.slot))) !== plan.version
	)
		throw changedItemVariant();
}

export function itemVariantPhrase(spec: Pick<ItemSpec, 'prompt' | 'slot' | 'slotConfig'>) {
	const slot = specSlot(spec),
		item = dressItem(spec);
	return slot.class === 'held'
		? `${item}, held naturally in the character's ${handOf(slot)} hand; exactly one held item`
		: item;
}

function variantCanvas(ctx: RigCtx, id: string) {
	const { rig } = ctx.rec.manifest,
		slot = requireSlot(ctx.rec.manifest, id),
		pad = padOf(slot, 'skel', rig.cell),
		size = { w: rig.cell.w + 2 * pad, h: rig.cell.h + 2 * pad };
	return { slot, pad, size, cap: editFrameCap(Math.max(size.w, size.h)) };
}

const MAX_SHEET_SIDE = 512;

// https://www.pixellab.ai/docs/tools/inpaint-v3#limitations and the provider's inpaint_image MCP help.
const INPAINT_BANDS = [
	{ ratio: 1, ten: [256, 256], fifteen: [341, 341] },
	{ ratio: 5 / 4, ten: [288, 232], fifteen: [384, 309] },
	{ ratio: 4 / 3, ten: [300, 224], fifteen: [400, 298] },
	{ ratio: 3 / 2, ten: [316, 212], fifteen: [421, 282] },
	{ ratio: 16 / 9, ten: [344, 192], fifteen: [458, 256] },
	{ ratio: 21 / 9, ten: [396, 168], fifteen: [528, 224] }
] as const;

export function shopInpaintGens(w: number, h: number): number {
	if (w <= 256 && h <= 256) return 10;
	if (w === 360 && h === 168) return 10; // Published landscape example.
	const portrait = h > w;
	const [long, short] = portrait ? [h, w] : [w, h];
	const aspect = long / short;
	const receiptEstimate = meanSideGens(w, h);
	// Portrait buckets stop at 9:16. Favor the higher price if two buckets are equally close.
	let distance = Infinity;
	let gens = 25;
	for (const { ratio, ten, fifteen } of INPAINT_BANDS) {
		if (portrait && ratio > 16 / 9) break;
		const nextDistance = Math.abs(aspect - ratio);
		if (nextDistance > distance) continue;
		const price =
			long <= ten[0] && short <= ten[1] ? 10 : long <= fifteen[0] && short <= fifteen[1] ? 15 : 25;
		// Apply published bands directly at their ratios and ceiling pairs. Keep the receipt-based
		// estimate as a floor for other shapes until billing confirms the lower band.
		const published =
			aspect === ratio ||
			(long === ten[0] && short === ten[1]) ||
			(long === fifteen[0] && short === fifteen[1]);
		const estimate = published ? price : Math.max(price, receiptEstimate);
		gens = nextDistance === distance ? Math.max(gens, estimate) : estimate;
		distance = nextDistance;
	}
	return gens;
}

function variantLayout(size: { w: number; h: number }, count: number) {
	const preferred = Math.ceil(Math.sqrt((count * size.h) / size.w));
	return Array.from(
		{ length: Math.min(count, Math.floor(MAX_SHEET_SIDE / size.w)) },
		(_, index) => index + 1
	)
		.filter((cols) => gridFits(size, count, 0, cols))
		.map((cols) => {
			const { w, h } = gridEstimate(size, count, 0, cols);
			return { w, h, cols, gens: shopInpaintGens(w, h), tier: inpaintTier(w, h) };
		})
		.sort(
			(a, b) =>
				a.gens - b.gens ||
				a.tier - b.tier ||
				Math.abs(a.cols - preferred) - Math.abs(b.cols - preferred)
		)[0];
}

function variantCapacities({ w, h }: { w: number; h: number }) {
	// Only add a higher-tier stop when it fits more candidates than the Tier 1 maximum.
	const tierOneCount =
		Math.floor(INPAINT_TIER_ONE_SIDE / w) * Math.floor(INPAINT_TIER_ONE_SIDE / h);
	const counts = new Map<string, number>();
	for (let cols = 1; cols * w <= MAX_SHEET_SIDE; cols++) {
		for (let rows = 1; rows * h <= MAX_SHEET_SIDE; rows++) {
			const count = cols * rows;
			if (!gridFits({ w, h }, count, 0, cols)) continue;
			const width = cols * w;
			const height = rows * h;
			const tier = inpaintTier(width, height);
			if (tier > 1 && count <= tierOneCount) continue;
			const price = `${tier}:${shopInpaintGens(width, height)}`;
			counts.set(price, Math.max(count, counts.get(price) ?? 0));
		}
	}
	return counts.values();
}

const variantCountError = () =>
	new LocalizedError(
		'Choose a variation count that fits this equipment frame.',
		'itemRoute.errors.variantCount'
	);

function variantRows(ctx: RigCtx) {
	const { rig } = ctx.rec.manifest,
		body = bodyLayer(ctx.rec);
	const dirs = rig.directions.filter((dir) => !dir.mirrorOf).map((dir) => dir.id);
	let incomplete = false;
	const rows = rig.animations.flatMap((clip) =>
		dirs.flatMap((dir) => {
			const hashes = body?.cells?.[clip.id]?.[dir];
			if (!hashes?.some(Boolean)) return [];
			if (
				hashes.length !== clip.cells ||
				!hashes.every((hash) => {
					const base = hash && ctx.project.images.get(hash);
					return base && base.w === rig.cell.w && base.h === rig.cell.h;
				})
			) {
				incomplete = true;
				return [];
			}
			return [{ clip, dir, hashes }];
		})
	);
	return { rows, incomplete };
}

function variantSource(ctx: RigCtx, rows: ReturnType<typeof variantRows>['rows']) {
	const { rig } = ctx.rec.manifest;
	const score = ({ clip, dir, hashes }: (typeof rows)[number]) =>
		(clip.id === DEFAULT_MOVE ? 8 : 0) +
		(matchesStanding(rig, clip, dir, hashes[0]) ? 4 : 0) +
		(clip.cells === 1 ? 2 : 0) +
		(1 - PORTRAIT_FACINGS.indexOf(dir) / PORTRAIT_FACINGS.length);
	for (const row of [...rows].sort((a, b) => score(b) - score(a))) {
		for (const { cell: index } of row.clip.frames) {
			const hash = row.hashes[index];
			const base = hash && ctx.project.images.get(hash);
			if (
				base &&
				base.w === rig.cell.w &&
				base.h === rig.cell.h &&
				base.data.some((alpha, i) => i % 4 === 3 && alpha)
			)
				return { row, index, cell: cellKey(row.clip.id, row.dir, index) as CellKey, base };
		}
	}
}

function variantOptions(ctx: RigCtx, id: string) {
	const canvas = variantCanvas(ctx, id);
	const { slot, size } = canvas;
	const { rows, incomplete } = variantRows(ctx);
	const source = variantSource(ctx, rows);
	const counts: number[] = [];
	const options = { ...canvas, rows, source, counts, skeleton: undefined as Skeleton | undefined };
	if (
		incomplete ||
		slot.class === 'base' ||
		slot.class === 'held' ||
		Math.min(size.w, size.h) < 16 ||
		Math.max(size.w, size.h) > 256
	)
		return options;
	counts.push(1);
	if (!source) return options;

	const { rig } = ctx.rec.manifest;
	const { row, index, cell } = source;
	const keypoints =
		observedKeypoints(rig, row.clip.id, row.dir, index) ??
		(matchesStanding(rig, row.clip, row.dir, row.hashes[index])
			? rig.rest?.[row.dir]?.keypoints
			: undefined);
	const skeleton =
		ctx.rec.skeletons?.[cell] ?? (hasAll(keypoints) ? fromApi(keypoints!, rig.cell) : undefined);
	const batches = new Set([3, 6, ...variantCapacities(size)]);
	counts.push(
		...[...batches].filter((count) => count > 1 && variantLayout(size, count)).sort((a, b) => a - b)
	);
	return { ...options, skeleton };
}

export function itemVariantCounts(ctx: RigCtx, slot: string): number[] {
	return variantOptions(ctx, slot).counts;
}

export function defaultItemVariantCount(
	choices: readonly { count: number; gens: number; tier: number }[],
	accountTier: number | null
): number | undefined {
	const tier = Math.max(1, accountTier ?? 1);
	return choices
		.filter((choice) => choice.tier <= tier)
		.sort((a, b) => a.gens - b.gens || b.count - a.count)[0]?.count;
}

/** Quote the same source, canvas and tier used to construct the paid request. */
export function quoteItemVariants(ctx: RigCtx, slot: string, count = 1) {
	const { counts, source, size } = variantOptions(ctx, slot);
	if (!counts.includes(count) || !source) return null;
	return { counts, cell: source.cell, ...variantRoute(size, source.cell, count) };
}

function variantRoute(
	size: { w: number; h: number },
	cell: CellKey,
	count: number
): Pick<ItemVariantPlan, 'endpoint' | 'layout' | 'gens' | 'minimumTier'> {
	if (count === 1)
		return {
			endpoint: '/edit-animation-v2',
			layout: null,
			gens: editGens(size),
			minimumTier: itemPlanMinimumTier([{ kind: 'edit', cells: [cell] }], size)
		};
	const choice = variantLayout(size, count);
	if (!choice) throw variantCountError();
	const { w, h, cols, gens, tier } = choice;
	return { endpoint: '/inpaint-v3', layout: { w, h, cols }, gens, minimumTier: tier };
}

function variationGridPrompt(item: string, color: string, count: number, cols: number) {
	const positions = cols === 2 ? ['left', 'right'] : ['left', 'center', 'right'];
	const designs = [
		'a simple, clean silhouette with minimal detail',
		'a practical silhouette with distinct functional details',
		'a tailored silhouette with clearly defined edges and trim',
		'a bold silhouette with a strong accent',
		'a classic silhouette with understated texture',
		'a layered silhouette with distinct finishing details'
	];
	const rows = Math.ceil(count / cols);
	const directions =
		rows === 2 && (cols === 2 || cols === 3)
			? designs
					.slice(0, count)
					.map((design, index) => {
						const row = index < cols ? 'Top' : 'Bottom';
						return `${row} ${positions[index % cols]}: ${design}.`;
					})
					.join(' ')
			: 'Vary the cut, proportions, construction, accents and trim across all of the masked cells.';
	return (
		`This ${cols}-column, ${rows}-row sprite grid repeats the same ${color} pixel art mannequin. ` +
		`Draw only ${item} in each masked cell. Each position is an independent design for the same request. ` +
		`Follow the requested colors and features, and make the silhouettes and details clearly different. ` +
		`${directions} ` +
		`Keep all artwork within its own cell. Preserve the mannequin color, pose, scale, unmasked pixels and transparent background. Do not use ${color} for the equipment.`
	);
}

export async function planItemVariants(
	ctx: RigCtx,
	input: ItemVariantInput,
	seed: number
): Promise<{ plan: ItemVariantPlan; request: Req }> {
	const { slot, pad, size, cap, counts, rows, source, skeleton } = variantOptions(ctx, input.slot);
	if (!counts.includes(input.count)) throw variantCountError();
	if (!source)
		throw new LocalizedError(
			'No independently drawn character frame is ready for equipment variations.',
			'itemRoute.errors.variantSource'
		);
	const { cell } = source;
	const clipDirs: NonNullable<ItemSpec['clipDirs']> = {};
	const aliases: ItemVariantPlan['aliases'] = [];
	const stills = new Map<string, CellKey>();
	const targets: CellKey[] = [];
	for (const row of [source.row, ...rows.filter((row) => row !== source.row)]) {
		const { clip, dir, hashes } = row;
		(clipDirs[clip.id] ??= []).push(dir);
		if (clip.cells === 1) {
			const key = cellKey(clip.id, dir, 0) as CellKey;
			const signature = `${dir}/${hashes[0]}`;
			const from = stills.get(signature);
			if (from) {
				aliases.push({ from, to: key });
				continue;
			}
			stills.set(signature, key);
		}
		for (let frame = 0; frame < clip.cells; frame++) {
			const key = cellKey(clip.id, dir, frame) as CellKey;
			if (key !== cell) targets.push(key);
		}
	}
	const key = pickKey(input.prompt);
	const spec: ItemVariantPlan['spec'] = {
		name: input.name,
		slot: input.slot,
		slotConfig: structuredClone(slot),
		prompt: input.prompt,
		method: 'anchor',
		key,
		anims: Object.keys(clipDirs),
		dirs: [...new Set(rows.map((row) => row.dir))],
		clipDirs,
		...(source.row.clip.cells === 1 ? { standing: source.row.clip.id } : {})
	};
	const route = variantRoute(size, cell, input.count);
	const mannequin = padImg(inputCell(source.base, key), pad);
	const item = itemVariantPhrase(spec);
	const color = KEY_NAME[key];
	let request: Req;
	if (route.layout) {
		const mask = bandMask(bandOf(slot, skeleton, size.h, 'repair'), size.w, size.h);
		const { cols, w, h } = route.layout;
		const copies = cols * Math.ceil(input.count / cols);
		const grid = packGrid(
			Array.from({ length: copies }, () => mannequin),
			Array.from({ length: copies }, (_, index) => (index < input.count ? mask : null)),
			cols
		);
		const body: InpaintV3 & { crop_to_mask: false } = {
			description: variationGridPrompt(item, color, input.count, cols),
			inpainting_image: {
				image: png(bytesToBase64(await encodePngBytes(grid.image))),
				size: { width: w, height: h }
			},
			mask_image: {
				image: png(bytesToBase64(await encodePngBytes(grid.mask))),
				size: { width: w, height: h }
			},
			no_background: true,
			crop_to_mask: false,
			seed
		};
		request = routes.inpaintV3(body);
	} else {
		const image = bytesToBase64(await encodePngBytes(mannequin));
		const description =
			`Draw only ${item} on this ${color} pixel art mannequin. ` +
			'Draw one equipment design, following the requested description. ' +
			`${cellsNote([cell])}All input frames show that same pose. Keep the mannequin color, pose, scale, outline and transparent background unchanged. Do not use ${color} for the equipment.`;
		request = itemRoute.edit([image], description, seed, size);
	}
	const batches = anchorChunks(targets, cap, true).filter((batch) => batch.length);
	const remaining = batches.map((cells) => ({ kind: 'edit' as const, cells }));
	const [{ requestHash }, version] = await Promise.all([
		requestIdentity(request),
		sha256(itemVariantVersionInput(ctx.rec, input.slot))
	]);
	return {
		request,
		plan: {
			rigId: ctx.rec.id,
			version,
			requestHash,
			spec,
			seed,
			count: input.count,
			cell,
			pad,
			aliases,
			batches,
			...route,
			finishGens: planGens(remaining, size)
		}
	};
}
