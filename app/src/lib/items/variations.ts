import { isBodyGuideInvalidated } from '../frames/body-fit-record.ts';
import { KEY_NAME, pickKey, referenceKey, referenceKeyCollisions } from '../image/chroma.ts';
import { sha256, stableStringify } from '../image/hash.ts';
import { bytesToBase64, type Img } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import { itemReferenceFrame, type ImageReference } from '../image/reference.ts';
import { LocalizedError } from '../message.ts';
import {
	INPAINT_TIER_ONE_SIDE,
	inpaintTier,
	STANDING_ITEM_FLASH_MINIMUM_TIER
} from '../pixellab/plans.ts';
import { requestIdentity } from '../pixellab/queue.ts';
import {
	editFrameCap,
	png,
	proFlashImageGens,
	routes,
	type InpaintV3,
	type Req
} from '../pixellab/routes.ts';
import { fromApi, hasAll } from '../rig/poses.ts';
import type { Skeleton } from '../rig/skeleton.ts';
import {
	cellKey,
	humanoidBody,
	matchesStanding,
	PORTRAIT_FACINGS,
	rigArtworkVersion,
	type Rig
} from '../rig/rig.ts';
import { artFacing } from '../rig/sideFacing.ts';
import type { CellKey, DirectionName, Slot, SlotProfile } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import {
	anchorChunks,
	bandMask,
	bandOf,
	dressItem,
	facing as cellFacing,
	editGens,
	flashViewReason,
	gridEstimate,
	gridFits,
	heldPhrase,
	inputCell,
	itemPlanMinimumTier,
	itemRoute,
	lastFrameReference,
	markHand,
	MAX_DESCRIPTION,
	meanSideGens,
	cellKeypoints,
	observedKeypoints,
	packGrid,
	padImg,
	padOf,
	planGens,
	standingItemFlashUnavailable,
	type ItemSpec,
	type StandingItemModel
} from './items.ts';
import { availableStandingCoverage } from './coverage.ts';
import {
	bodyLayer,
	itemVariantVersionInput,
	refreshLookVersion,
	slotVersion
} from './look-version.ts';
import type { RigCtx } from './run.ts';
import {
	behaviorOf,
	handOf,
	animalCategoryOf,
	requireSlot,
	SLOTS,
	specSlot,
	type AnimalCategory
} from './slots.ts';

export interface ItemVariantInput {
	name: string;
	slot: string;
	prompt: string;
	count: number;
	reference?: ImageReference;
	model?: StandingItemModel;
}

/** Serializable paid intent. The request's image bytes live in the queue. */
export interface ItemVariantPlan {
	rigId: string;
	version: string;
	requestHash: string;
	endpoint: '/edit-animation-v2' | '/edit-image-pro-flash' | '/inpaint-v3';
	layout: { cols: number; w: number; h: number } | null;
	/** The grid's first cell is the item reference. */
	referenceCell?: true;
	/** The Pro edit's last frame is the item reference (lastFrameReference). */
	referenceLast?: true;
	/** Existing paid plans keep their original extracted artwork hashes. */
	register?: true;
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

export { itemVariantVersionInput };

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

/** Setup records joints and a new registration against frozen artwork. Refresh the version of paid looks
 *  that matched before setup, including looks reviewed using their saved direction snapshot. */
export async function prepareRigSetupLooks(before: StoredProject, after: StoredProject) {
	const frozenArtwork = (record: StoredProject) => {
		const { cell, pivot, directions, sideFacingAngle } = record.manifest.rig;
		return stableStringify({
			cell,
			pivot,
			directions,
			sideFacingAngle,
			cells: bodyLayer(record)?.cells
		});
	};
	const versions = new Map<
		string,
		{ old: string; request: string; input: string; version: string; slot: string }
	>();
	const hasSlot = (rec: StoredProject, slot: string) =>
		rec.manifest.slots?.some(({ id }) => id === slot) || SLOTS.some(({ id }) => id === slot);
	if (before.id === after.id) {
		const frozen = frozenArtwork(before) === frozenArtwork(after);
		await Promise.all(
			Object.entries(before.itemVariations ?? {}).map(async ([id, batch]) => {
				// A pull can add live move rows alongside setup. Pinned previews still use their saved rows.
				if (!frozen && !batch.directionSource) return;
				const oldSource = { ...before, ...batch.directionSource };
				const newSource = { ...after, ...batch.directionSource };
				const slot = batch.plan.spec.slot;
				if (
					!hasSlot(oldSource, slot) ||
					!hasSlot(newSource, slot) ||
					batch.plan.rigId !== before.id
				)
					return;
				// A pulled revision may include a category edit alongside setup.
				if (
					stableStringify(slotVersion(requireSlot(oldSource.manifest, slot))) !==
					stableStringify(slotVersion(requireSlot(newSource.manifest, slot)))
				)
					return;
				const oldInput = itemVariantVersionInput(oldSource, slot);
				if ((await sha256(oldInput)) !== batch.plan.version) return;
				const input = itemVariantVersionInput(newSource, slot);
				if (input === oldInput) return;
				versions.set(id, {
					old: batch.plan.version,
					request: batch.plan.requestHash,
					input,
					version: await sha256(input),
					slot
				});
			})
		);
	}
	return (record: StoredProject) => {
		if (record.id !== after.id) return;
		for (const [id, change] of versions) {
			const batch = record.itemVariations?.[id];
			if (
				!batch ||
				batch.plan.rigId !== record.id ||
				batch.plan.version !== change.old ||
				batch.plan.requestHash !== change.request ||
				batch.plan.spec.slot !== change.slot
			)
				continue;
			const source = { ...record, ...batch.directionSource };
			if (
				!hasSlot(source, change.slot) ||
				itemVariantVersionInput(source, change.slot) !== change.input
			)
				continue;
			refreshLookVersion(batch, change.version);
		}
	};
}

/** `marked`: the mannequin carries the held hand's wrist dot (markHeldLook), so the prompt names it. */
export function itemVariantPhrase(
	spec: Pick<ItemSpec, 'prompt' | 'slot' | 'slotConfig'>,
	marked = false
) {
	const slot = specSlot(spec),
		item = dressItem(spec);
	if (slot.class !== 'held') return item;
	return marked
		? heldPhrase(item, slot)
		: `${item}, held naturally in the character's ${handOf(slot)} hand; exactly one held item`;
}

/** Joints that belong to a standing cell's artwork: its measured pose, or the rest pose when it shows the rest view. */
export function standingCellKeypoints(ctx: RigCtx, cell: CellKey) {
	const { rig } = ctx.rec.manifest;
	const [anim, dir] = cell.split('/') as [string, DirectionName];
	const clip = rig.animations.find(({ id }) => id === anim);
	const hash = bodyLayer(ctx.rec)?.cells?.[anim]?.[dir]?.[0];
	return (
		observedKeypoints(rig, anim, dir, 0) ??
		(clip && matchesStanding(rig, clip, dir, hash) ? rig.rest?.[dir]?.keypoints : undefined)
	);
}

/** A held look's padded mannequin with the wrist dot ordinary held items get, because hand words alone moved items
 *  between hands (heldPhrase). Undefined for other slots, and for a cell whose joints do not place a visible wrist:
 *  that look keeps the hand wording alone and the G8 grip review still flags a wrong hand. */
export function markHeldLook(ctx: RigCtx, slot: Slot, cell: CellKey, im: Img, pad: number) {
	if (
		slot.class !== 'held' ||
		// A body edit keeps the clip's joints but marks them stale for this cell.
		isBodyGuideInvalidated(ctx.rec.manifest, ctx.rec.bodyFitting, cell, 'skeleton')
	)
		return undefined;
	// The requested joints, as ordinary held items and the G8 grip review use: a dot on the measured wrist could disagree
	// with G8 and flag a correctly held look as the other hand.
	const keypoints = cellKeypoints(ctx.rec.manifest.rig, cell) ?? standingCellKeypoints(ctx, cell);
	if (!hasAll(keypoints)) return undefined;
	try {
		return markHand(im, keypoints!, slot, ctx.rec.manifest.rig.cell, pad);
	} catch {
		// markHand throws only when the wrist is off the visible hand: documented fallback above.
		return undefined;
	}
}

function variantCanvas(ctx: RigCtx, id: string) {
	const { rig } = ctx.rec.manifest,
		slot = requireSlot(ctx.rec.manifest, id),
		pad = padOf(slot, 'skel', rig.cell),
		size = { w: rig.cell.w + 2 * pad, h: rig.cell.h + 2 * pad };
	return { slot, pad, size };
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

function variantLayout(size: { w: number; h: number }, count: number, refs: number) {
	const cells = count + refs;
	const preferred = Math.ceil(Math.sqrt((cells * size.h) / size.w));
	return Array.from(
		{ length: Math.min(cells, Math.floor(MAX_SHEET_SIDE / size.w)) },
		(_, index) => index + 1
	)
		.filter((cols) => gridFits(size, count, refs, cols))
		.map((cols) => {
			const { w, h } = gridEstimate(size, count, refs, cols);
			return { w, h, cols, gens: shopInpaintGens(w, h), tier: inpaintTier(w, h) };
		})
		.sort(
			(a, b) =>
				a.gens - b.gens ||
				a.tier - b.tier ||
				Math.abs(a.cols - preferred) - Math.abs(b.cols - preferred)
		)[0];
}

function variantCapacities({ w, h }: { w: number; h: number }, refs: number) {
	// Only add a higher-tier stop when it fits more candidates than the Tier 1 maximum.
	const tierOneCount =
		Math.floor(INPAINT_TIER_ONE_SIDE / w) * Math.floor(INPAINT_TIER_ONE_SIDE / h) - refs;
	const counts = new Map<string, number>();
	for (let cols = 1; cols * w <= MAX_SHEET_SIDE; cols++) {
		for (let rows = 1; rows * h <= MAX_SHEET_SIDE; rows++) {
			const count = cols * rows - refs;
			if (count < 2 || !gridFits({ w, h }, count, refs, cols)) continue;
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

/** Pro Flash look sheets stop at the largest side that passed live (192 px, 2026-12-04): 240 and 256 px sheets
 *  misregistered or repainted the mannequin in 4 of 9 and 5 of 16 cells. */
export const FLASH_SHEET_SIDE = 192;

/** The cheapest Pro Flash edit canvas for these looks: a native 32-192 px size in 4 px steps, never resized or padded,
 *  because cutVariantFrame needs exact cells. */
function flashLayout(size: { w: number; h: number }, count: number) {
	return Array.from({ length: count }, (_, index) => index + 1)
		.map((cols) => ({ cols, w: cols * size.w, h: Math.ceil(count / cols) * size.h }))
		.filter(
			({ w, h }) =>
				w >= 32 && h >= 32 && w <= FLASH_SHEET_SIDE && h <= FLASH_SHEET_SIDE && !(w % 4) && !(h % 4)
		)
		.map((layout) => ({
			...layout,
			gens: proFlashImageGens(Math.max(layout.w, layout.h)),
			spare: layout.cols * Math.ceil(count / layout.cols) - count
		}))
		.sort(
			(a, b) => a.gens - b.gens || a.spare - b.spare || Math.abs(a.w - a.h) - Math.abs(b.w - b.h)
		)[0];
}

/** The most looks the live tests (docs/research/2026-12-04-try-on-models) covered: 9 Pro frames and 9 Flash sheet cells.
 *  Every Pro frame passed; 64 px Flash sheets passed, but 80 px sheets flagged some looks for review. */
const MODEL_LOOK_FRAMES = 9;

/** Look counts each model can make in one request. One look is New item's job: every route makes several looks at the
 *  same or a lower price per look. */
function variantCounts(size: { w: number; h: number }, refs: number, model: StandingItemModel) {
	const stops = new Set([3, 6]);
	if (model === 'pro') {
		const cap = Math.min(MODEL_LOOK_FRAMES, editFrameCap(Math.max(size.w, size.h))) - refs;
		return [...stops, cap]
			.filter((count, i, all) => count >= 2 && count <= cap && all.indexOf(count) === i)
			.sort((a, b) => a - b);
	}
	if (model === 'pro-flash') {
		if (refs) return [];
		const best = new Map<number, number>();
		for (let cols = 1; cols * size.w <= FLASH_SHEET_SIDE; cols++)
			for (let rows = 1; rows * size.h <= FLASH_SHEET_SIDE; rows++) {
				const layout = cols * rows >= 2 ? flashLayout(size, cols * rows) : undefined;
				if (layout) best.set(layout.gens, Math.max(cols * rows, best.get(layout.gens) ?? 0));
			}
		for (const count of best.values()) stops.add(Math.min(MODEL_LOOK_FRAMES, count));
		return [...stops]
			.filter((count) => count <= MODEL_LOOK_FRAMES && flashLayout(size, count))
			.sort((a, b) => a - b);
	}
	for (const count of variantCapacities(size, refs)) stops.add(count);
	return [...stops]
		.filter((count) => count > 1 && variantLayout(size, count, refs))
		.sort((a, b) => a - b);
}

const variantCountError = () =>
	new LocalizedError(
		'Choose a variation count that fits this equipment frame.',
		'itemRoute.errors.variantCount'
	);

type StandingScope = NonNullable<ReturnType<typeof availableStandingCoverage>>;

export function variantStandingTargets(
	ctx: RigCtx,
	scope: StandingScope,
	source: CellKey,
	pad: number,
	retained: readonly string[] = []
) {
	const { cell } = ctx.rec.manifest.rig;
	const size = { w: cell.w + 2 * pad, h: cell.h + 2 * pad };
	const cap = editFrameCap(Math.max(size.w, size.h));
	const body = bodyLayer(ctx.rec)?.cells;
	const copied = new Map<string, CellKey>();
	const signature = (key: string) => {
		const [anim, dir, frame] = key.split('/') as [string, DirectionName, string];
		const hash = body?.[anim]?.[dir]?.[Number(frame)];
		return hash ? `${dir}/${hash}` : undefined;
	};
	for (const key of [source, ...retained]) {
		const id = signature(key);
		if (id && !copied.has(id)) copied.set(id, key as CellKey);
	}
	const covered = new Set([source, ...retained]);
	const targets: CellKey[] = [];
	const aliases: ItemVariantPlan['aliases'] = [];
	for (const anim of scope.anims) {
		for (const dir of scope.clipDirs[anim]) {
			const to = cellKey(anim, dir, 0) as CellKey;
			if (anim !== scope.standing) {
				aliases.push({ from: cellKey(scope.standing, dir, 0) as CellKey, to });
				continue;
			}
			if (covered.has(to)) continue;
			const id = signature(to)!;
			const from = copied.get(id);
			if (from) aliases.push({ from, to });
			else {
				copied.set(id, to);
				targets.push(to);
			}
		}
	}
	const batches = anchorChunks(targets, cap, true).filter((batch) => batch.length);
	return { aliases, batches };
}

function variantOptions(
	ctx: RigCtx,
	id: string,
	hasReference = false,
	model: StandingItemModel = 'automatic'
) {
	const canvas = variantCanvas(ctx, id);
	const { slot, size } = canvas;
	const { rig } = ctx.rec.manifest;
	const scope = availableStandingCoverage(ctx);
	const body = bodyLayer(ctx.rec)?.cells;
	const counts: number[] = [];
	const options = {
		...canvas,
		scope,
		counts,
		source: undefined as { cell: CellKey; base: Img } | undefined,
		skeleton: undefined as Skeleton | undefined
	};
	if (
		!scope ||
		slot.class === 'base' ||
		Math.min(size.w, size.h) < 16 ||
		Math.max(size.w, size.h) > 256
	)
		return options;

	const frames = scope.dirs.map((dir) => {
		const hash = body?.[scope.standing]?.[dir]?.[0];
		return { dir, hash, base: hash ? ctx.project.images.get(hash) : undefined };
	});
	if (frames.some(({ base }) => !base || base.w !== rig.cell.w || base.h !== rig.cell.h))
		return options;
	const source = PORTRAIT_FACINGS.map((dir) => frames.find((frame) => frame.dir === dir)).find(
		(frame) => frame?.base?.data.some((alpha, i) => i % 4 === 3 && alpha)
	);
	if (!source?.base) return options;

	const { dir, base } = source;
	const cell = cellKey(scope.standing, dir, 0) as CellKey;
	const keypoints = standingCellKeypoints(ctx, cell);
	const skeleton =
		ctx.rec.skeletons?.[cell] ?? (hasAll(keypoints) ? fromApi(keypoints!, rig.cell) : undefined);
	counts.push(...variantCounts(size, Number(hasReference), model));
	return { ...options, source: { cell, base }, skeleton };
}

/** Inpaint mask for a marked held look: the empty canvas and the marked hand stay editable, the rest of the body is
 *  locked. With the whole cell masked, Inpaint V3 moved the arm out to hold the item, so the extracted item floated
 *  beside the real hand (4 of 4 live cells, 2026-12-04). With this mask the next batch kept the arm and held all 4
 *  axes at the real hand, some still drawn across the torso. */
export function heldLookMask(plain: Img, marked: Img, radius = 4): Uint8Array {
	const { w, h } = plain,
		mask = new Uint8Array(w * h);
	const dot: [number, number][] = [];
	for (let i = 0; i < w * h; i++) {
		if (!plain.data[i * 4 + 3]) mask[i] = 1;
		if (marked.data.subarray(i * 4, i * 4 + 4).some((v, c) => v !== plain.data[i * 4 + c]))
			dot.push([i % w, Math.floor(i / w)]);
	}
	for (const [x, y] of dot)
		for (let yy = Math.max(0, y - radius); yy <= Math.min(h - 1, y + radius); yy++)
			for (let xx = Math.max(0, x - radius); xx <= Math.min(w - 1, x + radius); xx++)
				if (Math.hypot(xx - x, yy - y) <= radius) mask[yy * w + xx] = 1;
	return mask;
}

/** A held slot whose looks go without the wrist dot: the source view has no joints that place a visible wrist. */
export function itemVariantHandUnguided(ctx: RigCtx, slot: string) {
	const { slot: config, pad, source } = variantOptions(ctx, slot);
	return (
		config.class === 'held' &&
		!!source &&
		!markHeldLook(ctx, config, source.cell, padImg(source.base, pad), pad)
	);
}

/** Look counts the model can make for this slot; empty when Try on cannot dress it. */
export function itemVariantCounts(
	ctx: RigCtx,
	slot: string,
	hasReference = false,
	model: StandingItemModel = 'automatic'
) {
	const { counts, source } = variantOptions(ctx, slot, hasReference, model);
	return source ? counts : [];
}

/** Why Pro Flash cannot make these looks. It draws one view without a picture, on a sheet that fits two looks. */
export function itemVariantFlashReason(ctx: RigCtx, slot: string, hasReference: boolean) {
	const view = flashViewReason(ctx.rec.manifest.rig, availableStandingCoverage(ctx));
	if (view) return view;
	// Held looks on a Flash sheet were never checked against a real grip rig, so Flash stays with worn and rigid gear.
	const { class: kind } = requireSlot(ctx.rec.manifest, slot);
	if (kind !== 'worn' && kind !== 'rigid') return 'modelPicker.itemStanding.categoryLimit' as const;
	if (hasReference) return 'modelPicker.removePicture' as const;
	if (!variantCounts(variantCanvas(ctx, slot).size, 0, 'pro-flash').length)
		return 'modelPicker.itemStanding.sizeLimit' as const;
	return undefined;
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
export function quoteItemVariants(
	ctx: RigCtx,
	slot: string,
	count: number,
	hasReference = false,
	model: StandingItemModel = 'automatic'
) {
	const { counts, source, size } = variantOptions(ctx, slot, hasReference, model);
	if (!counts.includes(count) || !source) return null;
	if (model === 'pro-flash' && itemVariantFlashReason(ctx, slot, hasReference)) return null;
	return {
		counts,
		size,
		cell: source.cell,
		...variantRoute(size, source.cell, count, hasReference, model)
	};
}

/** Every look count a model can make in one request, priced like its paid request. Automatic uses Inpaint V3, or Pro when
 *  no Inpaint V3 count fits the frame or the account: above 128 px every one needs Tier 2, while Pro still runs on Tier 1. */
export function itemVariantChoices(
	ctx: RigCtx,
	slot: string,
	hasReference = false,
	model: StandingItemModel = 'automatic',
	accountTier: number | null = null
) {
	const offered = (option: StandingItemModel) =>
		itemVariantCounts(ctx, slot, hasReference, option).flatMap((count) => {
			const quoted = quoteItemVariants(ctx, slot, count, hasReference, option);
			return quoted ? [{ ...quoted, model: option, count }] : [];
		});
	const tier = Math.max(1, accountTier ?? 1);
	const choices = offered(model);
	if (model !== 'automatic' || choices.some(({ minimumTier }) => minimumTier <= tier))
		return choices;
	const pro = offered('pro');
	return !choices.length || pro.some(({ minimumTier }) => minimumTier <= tier) ? pro : choices;
}

function variantRoute(
	size: { w: number; h: number },
	cell: CellKey,
	count: number,
	hasReference: boolean,
	model: StandingItemModel
): Pick<
	ItemVariantPlan,
	'endpoint' | 'layout' | 'gens' | 'minimumTier' | 'referenceCell' | 'referenceLast'
> {
	if (model === 'pro-flash') {
		const choice = flashLayout(size, count);
		if (!choice) throw variantCountError();
		const { w, h, cols, gens } = choice;
		return {
			endpoint: '/edit-image-pro-flash',
			layout: { w, h, cols },
			gens,
			minimumTier: STANDING_ITEM_FLASH_MINIMUM_TIER
		};
	}
	if (model === 'pro')
		return {
			...(hasReference ? { referenceLast: true as const } : {}),
			endpoint: '/edit-animation-v2',
			layout: null,
			gens: editGens(size),
			minimumTier: itemPlanMinimumTier([{ kind: 'edit', cells: [cell] }], size)
		};
	const choice = variantLayout(size, count, Number(hasReference));
	if (!choice) throw variantCountError();
	const { w, h, cols, gens, tier } = choice;
	return {
		...(hasReference ? { referenceCell: true as const } : {}),
		endpoint: '/inpaint-v3',
		layout: { w, h, cols },
		gens,
		minimumTier: tier
	};
}

const fitRegion: Partial<Record<SlotProfile, string>> = {
	head: 'Center the design on the existing head and align any face opening to the face.',
	hair: 'Start at the existing hairline and keep the roots attached to the head.',
	face_acc: 'Align the design to the existing facial features.',
	facial_hair: 'Align the design to the existing mouth and jaw.',
	torso_inner: 'Fit the garment to the existing shoulders and torso.',
	torso_outer: 'Fit the garment to the existing shoulders and torso.',
	underwear: 'Fit the garment to the existing hips and body.',
	legs: 'Fit the waistband to the existing hips. Follow the existing legs.',
	feet: 'Fit each shoe to the existing foot and sole position.',
	back: 'Attach the design to the existing back and shoulders.',
	arms: 'Fit the design to the existing hands and wrists.',
	arm_acc: 'Fit the design to the existing forearms.',
	waist: 'Follow the existing waistline.',
	neck: 'Fit the design around the existing neck.',
	shoulders: 'Fit the design to the existing shoulders.'
};

/** A four-legged character's own categories (animalSlots): their behavior's wording describes a person. */
const animalFitRegion: Record<AnimalCategory, string> = {
	saddle: 'Set the design on top of the existing back, behind the neck.',
	armor: 'Fit the design to the existing chest, sides and rump.',
	head: 'Fit the design to the existing head and align any openings to the eyes and ears.',
	neck: 'Fit the design around the existing neck.',
	back: 'Lay the design over the existing back.',
	legs: 'Fit the design to each existing leg.',
	tail: 'Fit the design to the existing tail.'
};

export function itemVariationFit(slot: Slot, rig: Pick<Rig, 'template'>) {
	const profile = behaviorOf(slot),
		animal = !humanoidBody(rig) && animalCategoryOf(slot.id, profile),
		region = animal ? animalFitRegion[animal] : fitRegion[profile];
	return `Fit the gear to the mannequin at its original pixel scale. Keep the coverage and silhouette requested for the gear. ${region ?? 'Keep the design attached to the intended part of the body.'}`;
}

/** A look's fit wording in the facing its mannequin is drawn: back gear seen from the front hangs behind the body. */
export const lookFit = (slot: Slot, facing: string, rig: Pick<Rig, 'template'>) =>
	humanoidBody(rig) &&
	behaviorOf(slot) === 'back' &&
	['south', 'south-east', 'south-west'].includes(facing)
		? `${itemVariationFit(slot, rig)} ${FRONT_BACK_GEAR_FIT}`
		: itemVariationFit(slot, rig);

const FRONT_BACK_GEAR_FIT =
	'Keep the mannequin facing exactly as shown. The gear hangs behind the torso and arms, with only the edges and fastenings visible where they would actually show from this angle. Keep the original front of the character visible unless the requested design wraps around it.';

const REFERENCE_FIT = 'Use the reference for the design and colors. Size it for the mannequin.';

/** One direction per look keeps looks from the same request apart; the first six are the Inpaint V3 grid's. */
const LOOK_DESIGNS = [
	'clean construction with minimal detail',
	'practical construction with functional details',
	'clearly defined seams and trim',
	'a distinct accent',
	'classic construction with understated texture',
	'distinct finishing details',
	'a bold silhouette',
	'a slim, streamlined shape',
	'layered construction',
	'ornate decoration',
	'a rugged, worn look',
	'small metal fittings',
	'asymmetric detailing',
	'rounded, soft shapes',
	'angular, sharp shapes',
	'a simple pattern'
];

/** Pro Flash edits the whole sheet, so the prompt names each look's cell. Live 2026-12-04: every cell of the 64 px sheets
 *  up to 192 px passed, but 80 px sheets flagged some looks for review (docs/research/2026-12-04-try-on-models). */
function flashSheetPrompt(item: string, color: string, count: number, cols: number, fit: string) {
	const rows = Math.ceil(count / cols);
	const cells = LOOK_DESIGNS.slice(0, count)
		.map((design, i) => `Row ${Math.floor(i / cols) + 1}, column ${(i % cols) + 1}: ${design}.`)
		.join(' ');
	const prompt = (keep: string, follow = true) =>
		`This ${cols}-column, ${rows}-row sprite grid repeats the same ${color} pixel art mannequin. ` +
		`Draw only ${item} on each mannequin, an independent design per cell for the same request. ${cells} ` +
		`${follow ? 'Follow the requested colors and features. ' : ''}${fit} Keep all artwork within its own cell. ${keep} Do not use ${color} for the equipment.`;
	const full = prompt(
		'Preserve the mannequin color, pose, scale, outline and transparent background. Leave every mannequin pixel unchanged.'
	);
	// The typed request and category hint are never cut (editLooksPrompt).
	return full.length <= MAX_DESCRIPTION
		? full
		: prompt('Leave every mannequin pixel and the transparent background unchanged.', false);
}

/** Pro Edit Animation keeps frames alike unless told the frames are separate options: with this wording and a numbered
 *  design per frame four swords differed, without it they repeated (live 2026-12-04). Every look shares one cell, so one
 *  facing phrase describes them all and the reference frame is never counted among the looks. */
function editLooksPrompt(
	item: string,
	color: string,
	count: number,
	reference: boolean,
	fit: string,
	facing: string
) {
	const designs = LOOK_DESIGNS.slice(0, count);
	const mannequin = `the same ${color} pixel art mannequin ${facing}`;
	const full =
		(reference
			? `${lastFrameReference(item)} Size it for the mannequin. Leave the last frame unchanged. Edit each numbered frame separately. Each numbered frame`
			: 'Edit each numbered frame separately. Each frame') +
		` shows ${mannequin}. Add only ${item} to each mannequin. ` +
		`${designs.map((design, i) => `Frame ${i + 1}: ${design}.`).join(' ')} ` +
		`These are separate design options, not an animation: make every edited frame clearly different in shape, proportions, colors within the request and details. ` +
		`Follow the requested colors and features. ${fit} Keep the mannequin color, pose, scale, outline and transparent background unchanged. Do not use ${color} for the equipment.`;
	if (full.length <= MAX_DESCRIPTION) return full;
	// The typed request (600 characters) and a category hint (120) are never cut: only this fixed wording shortens, keeping
	// each design's frame number, so the longest held or cape request with a reference still fits.
	return (
		(reference
			? 'The last frame is the reference: keep it and use its design and colors, not any other item it shows. Each other frame'
			: 'Each frame') +
		` shows ${mannequin}. Add to each mannequin only ${item}. ` +
		`Frame designs: ${designs.map((design, i) => `${i + 1}: ${design}`).join('; ')}. ` +
		`These are separate design options, not an animation: make each look clearly different in shape and details. ` +
		`${fit} Keep the mannequin, its pose and the transparent background unchanged. Do not use ${color} for the equipment.`
	);
}

export function variationGridPrompt(
	item: string,
	color: string,
	count: number,
	cols: number,
	refs: number,
	fit: string
) {
	const positions = cols === 2 ? ['left', 'right'] : ['left', 'center', 'right'];
	const designs = LOOK_DESIGNS;
	const rows = Math.ceil((count + refs) / cols);
	const directions =
		rows === 2 && (cols === 2 || cols === 3)
			? designs
					.slice(0, count)
					.map((design, index) => {
						const cell = index + refs;
						const row = cell < cols ? 'Top' : 'Bottom';
						return `${row} ${positions[cell % cols]}: ${design}.`;
					})
					.join(' ')
			: 'Vary construction, details, accents and trim across all of the masked cells.';
	const grid = refs
		? `This is a ${cols}-column, ${rows}-row sprite grid.`
		: `This ${cols}-column, ${rows}-row sprite grid repeats the same ${color} pixel art mannequin.`;
	const masked = `All masked cells show the same ${color} pixel art mannequin.`;
	const full =
		(refs
			? `${grid} The first cell shows the equipment reference. ${REFERENCE_FIT} Vary details for each masked mannequin. Leave the reference cell untouched. ${masked} `
			: `${grid} `) +
		`Draw only ${item} in each masked cell. Each position is an independent design for the same request. ` +
		`Follow the requested colors and features. ${fit} ` +
		`${directions} ` +
		`Keep all artwork within its own cell. Preserve the mannequin color, pose, scale, unmasked pixels and transparent background. Do not use ${color} for the equipment.`;
	if (full.length <= MAX_DESCRIPTION) return full;
	// The typed request and category hint are never cut (editLooksPrompt).
	return (
		(refs
			? `${grid} The first cell is the reference: keep it and use its design and colors. ${masked} `
			: `${grid} `) +
		`Draw only ${item} in each masked cell, an independent design per cell. ${fit} ${directions} ` +
		`Keep all artwork within its own cell. Preserve the mannequin, unmasked pixels and transparent background. Do not use ${color} for the equipment.`
	);
}

export async function planItemVariants(
	ctx: RigCtx,
	input: ItemVariantInput,
	seed: number
): Promise<{ plan: ItemVariantPlan; request: Req }> {
	const hasReference = !!input.reference;
	const { slot, pad, size, scope, source, skeleton } = variantOptions(
		ctx,
		input.slot,
		hasReference
	);

	if (!scope || !source)
		throw new LocalizedError(
			'No independently drawn character frame is ready for equipment variations.',
			'itemRoute.errors.variantSource'
		);
	const { cell } = source;
	const { aliases, batches } = variantStandingTargets(ctx, scope, cell, pad);
	const reference = input.reference && (await itemReferenceFrame(input.reference, size));
	const key = reference
		? referenceKey(input.prompt, referenceKeyCollisions(reference))
		: pickKey(input.prompt);
	const spec: ItemVariantPlan['spec'] = {
		name: input.name,
		slot: input.slot,
		slotConfig: structuredClone(slot),
		prompt: input.prompt,
		method: 'anchor',
		key,
		...scope
	};
	const quote = quoteItemVariants(ctx, input.slot, input.count, hasReference, input.model);
	if (!quote) {
		const flash =
			input.model === 'pro-flash' && itemVariantFlashReason(ctx, input.slot, hasReference);
		if (flash) throw standingItemFlashUnavailable(flash);
		throw variantCountError();
	}
	const { counts: _counts, size: _size, cell: _cell, ...route } = quote;
	const refs = Number(hasReference);
	const plain = padImg(inputCell(source.base, key), pad),
		marked = markHeldLook(ctx, slot, cell, plain, pad),
		mannequin = marked ?? plain;
	const item = itemVariantPhrase(spec, !!marked);
	const color = KEY_NAME[key];
	const { rig } = ctx.rec.manifest;
	const [, direction] = cell.split('/') as [string, DirectionName];
	const facing = artFacing(rig, direction);
	const fit = lookFit(slot, facing, rig);
	let request: Req;
	if (route.endpoint === '/inpaint-v3') {
		const mask = marked
			? heldLookMask(plain, marked)
			: bandMask(bandOf(slot, skeleton, size.h, 'repair'), size.w, size.h);
		const { cols, w, h } = route.layout!;
		const copies = cols * Math.ceil((input.count + refs) / cols);
		const grid = packGrid(
			Array.from({ length: copies }, (_, index) =>
				index === 0 ? (reference ?? mannequin) : mannequin
			),
			Array.from({ length: copies }, (_, index) =>
				index >= refs && index < input.count + refs ? mask : null
			),
			cols
		);
		const body: InpaintV3 & { crop_to_mask: false } = {
			description: variationGridPrompt(item, color, input.count, cols, refs, fit),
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
	} else if (route.endpoint === '/edit-image-pro-flash') {
		const { cols } = route.layout!;
		const sheet = packGrid(
			Array.from({ length: input.count }, () => mannequin),
			Array.from({ length: input.count }, () => null),
			cols
		).image;
		request = routes.editImageProFlash({
			image: png(bytesToBase64(await encodePngBytes(sheet))),
			method: 'text',
			description: flashSheetPrompt(item, color, input.count, cols, fit),
			no_background: true,
			seed
		});
	} else {
		const image = bytesToBase64(await encodePngBytes(mannequin));
		const frames = [
			...Array.from({ length: input.count }, () => image),
			...(reference ? [bytesToBase64(await encodePngBytes(reference))] : [])
		];
		const description = editLooksPrompt(
			item,
			color,
			input.count,
			hasReference,
			fit,
			cellFacing(direction, rig.sideFacingAngle)
		);
		request = itemRoute.edit(frames, description, seed, size);
	}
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
			register: true,
			aliases,
			batches,
			...route,
			finishGens: planGens(remaining, size)
		}
	};
}
