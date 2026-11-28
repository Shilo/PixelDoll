// PixelLab prices of creating a character and adding a move, shared by the Studio's quotes and the cost estimate. Pure: no
// queue, transport or storage, so the lazily loaded cost estimate can price hypothetical characters without them.
import type { CreateSpec, MoveSpec } from './create.ts';
import type { DirectionName, Manifest } from '../lib/store/manifest.ts';
import type { ItemDrawing, Rig, RigAnimation } from '../lib/rig/rig.ts';
import type { Item } from '../lib/store/manifest.ts';
import { ACTIONS, authoredPoses, fromApi, hasAll } from '../lib/rig/poses.ts';
import { poseCallGens } from '../lib/rig/clips.ts';
import {
	anchorable,
	canSheet,
	ITEM_SHEET_CHANGED,
	itemDrawingFor,
	itemPoseGens,
	itemSheetLayout,
	planAnchoredMove,
	planGens,
	posable,
	repairGridPlan
} from '../lib/items/items.ts';
import { hasCompleteCells } from '../lib/dress/dress.ts';
import { characterReference, costBody } from './characterConfig.ts';
import { defaultMoveFrameCount } from './moveAnimationOptions.ts';
import { LocalizedError } from '../lib/message.ts';
import { MOVE_TEMPLATES, type BaseAnim } from '../lib/pixellab/routes.ts';

/** Generations per uncached estimate-skeleton joint check. */
export const EST = 0.1;

/** Pro has no price quote and draws all eight views in one call: what it billed live (2026-11-13). */
export const PRO_RECEIPTS = [
	{ size: 48, gens: 10 },
	{ size: 128, gens: 25 }
] as const;
/** Pro's draw price at a size: exact at a receipt; elsewhere provisional, from a straight line through the receipts up
 * to the nearer receipt. */
export function proDrawGens(size: number): { lo: number; hi: number } {
	const [a, b] = PRO_RECEIPTS,
		line = a.gens + ((size - a.size) * (b.gens - a.gens)) / (b.size - a.size);
	return {
		lo: Math.ceil(Math.min(b.gens, Math.max(a.gens, line))),
		hi: size <= a.size ? a.gens : Math.ceil(Math.max(b.gens, line))
	};
}

/** Cost from measured prices: base 2 + import 0.25. Creation makes only the Default move (the standing views); idle, walk
 * and other moves are added later and priced by moveEstimate. */
export function estimate(spec: Pick<CreateSpec, 'directions' | 'size' | 'model' | 'reference'>) {
	const n = spec.directions.filter((d) => !d.mirrorOf).length,
		size = costBody(spec.size, spec.model);
	// Pro Flash's first image (GET /pro-flash/cost, provisional, 2026-11-12): 5 gens to 96 px, 6 to 208 px, then 9; V3's
	// costs 1. The eight rotations are priced alike.
	if (spec.model === 'pro') {
		const draw = proDrawGens(size);
		return { gens: draw.lo + 0.25, maxGens: +(draw.hi + 0.25 + n * EST).toFixed(2), minutes: 5 };
	}
	const source = !spec.model ? spec.reference : undefined;
	const first = source ? 0 : spec.model !== 'pro-flash' ? 1 : size <= 96 ? 5 : size <= 208 ? 6 : 9;
	// An oversized reference cannot be created, so it must not inflate the price either.
	const area = source
		? Math.min(source.width, characterReference.v3.max) *
			Math.min(source.height, characterReference.v3.max)
		: size * size;
	const gens =
		spec.model === 'standard' ? 1.25 : +(first + 0.25 + Math.ceil((area * 8) / 65536)).toFixed(2);
	// Missing managed rest joints may require one estimate per direction.
	return { gens, maxGens: +(gens + n * EST).toFixed(2), minutes: 5 };
}

export const genDirs = (m: Manifest) =>
	m.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
/** Explicit subsets name authored views; mirrored children are handled at publication. */
export function moveDirections(m: Manifest, dirs?: readonly DirectionName[]): DirectionName[] {
	const all = genDirs(m);
	if (dirs === undefined) return all;
	if (!dirs.length || new Set(dirs).size !== dirs.length || dirs.some((d) => !all.includes(d)))
		throw new LocalizedError(
			'Choose one or more independently drawn directions for this move.',
			'create.errors.chooseOneMoreIndependently'
		);
	return all.filter((d) => dirs.includes(d));
}

/** The item, when frames for more moves can be made for it from its own standing design (copies without one cannot). */
export const extendable = (m: Manifest, itemId: string) =>
	[...posable(m), ...anchorable(m)].find((i) => i.id === itemId);

/** Frames of a move: the authored table's length, or the text frame count. */
export const isAuthoredAction = (action?: string): action is string =>
	!!action && Object.hasOwn(ACTIONS, action);
/** The PixelLab template a Skeleton V3 move suggestion animates with, when the template can honor the request: the
 *  suggestion's own action (its text unedited, or the sheet would send no action), on a registered character (a resolved
 *  managed source, or a saved template move's spec, which has none), with no start frame, start reference or imported
 *  joints, at Automatic or at most the template's own frame count: its poses are then sampled down to the move's frames,
 *  while more frames than the template has would be invented in-betweens, so those take the move's other route. */
export function moveTemplate(spec: MoveFrameSpec): BaseAnim | undefined {
	const template = spec.action ? MOVE_TEMPLATES[spec.action] : undefined;
	if (
		!template ||
		moveAnimationModel(spec) !== 'skeleton-v3' ||
		spec.motionSource === 'standalone' ||
		spec.startFrom ||
		spec.poses ||
		Object.values(spec.animation?.references ?? {}).some((reference) => reference?.start) ||
		(spec.animation?.frameCount ?? 0) > template.frames
	)
		return undefined;
	return template;
}
/** Moves whose joints are known before any request: an authored action, or a move's motion imported from another body.
 *  They buy no motion request; only the body render and its checks. An authored action that a template animates instead
 *  (moveTemplate) is not fixed. */
export const fixedPoses = (spec: MoveFrameSpec) =>
	!!spec.poses || (isAuthoredAction(spec.action) && !moveTemplate(spec));
/** A suggestion's own motion runs on Skeleton V3: PixelLab's template or PixelDoll's authored keypoints, never the
 *  prompt. Any other model draws the motion from the text, and an authored action means nothing to a native model. */
export const builtInMotion = (spec: MoveFrameSpec) =>
	!!moveTemplate(spec) || (moveAnimationModel(spec) === 'skeleton-v3' && fixedPoses(spec));
/** ClipSource.motion of a move drawn in another body's imported joints. */
export const IMPORTED_MOTION = 'imported-motion';
export type MoveFrameSpec = Pick<
	MoveSpec,
	'action' | 'frames' | 'animation' | 'motionSource' | 'startFrom' | 'poses'
>;
export const moveAnimationModel = (spec: MoveFrameSpec) => spec.animation?.model ?? 'skeleton-v3';
/** The motion source a Skeleton move uses. The managed character's motion always starts from the Standing PixelLab
 *  registered, so a described move that starts from a saved frame or State takes the standalone PixMiniMax route, which
 *  starts from that frame at the same price, whatever source was resolved for the character. */
export const moveMotionSource = (spec: MoveFrameSpec): MoveSpec['motionSource'] =>
	spec.startFrom && moveAnimationModel(spec) === 'skeleton-v3' && !fixedPoses(spec)
		? 'standalone'
		: spec.motionSource;
export const moveFrames = (m: Manifest, s: MoveFrameSpec) => {
	const dir = m.rig.directions.find((d) => !d.mirrorOf && m.rig.rest?.[d.id])?.id;
	const r = dir && m.rig.rest?.[dir];
	const template = moveTemplate(s);
	const preferred = s.poses
		? (Object.values(s.poses)[0]?.length ?? s.frames)
		: template
			? template.frames
			: isAuthoredAction(s.action) && r && dir
				? authoredPoses(s.action, fromApi(r.keypoints, m.rig.cell), dir, m.rig.cell.w).length
				: s.frames;
	const model = moveAnimationModel(s);
	return (
		s.animation?.frameCount ??
		(s.animation ? defaultMoveFrameCount(model, m.rig.cell.w, preferred) : preferred)
	);
};

const verifiedPixminimaxSquareCosts: Partial<Record<number, readonly number[]>> = {
	32: [1, 1, 1, 1, 1, 1, 1, 2, 2, 2],
	48: [1, 1, 1, 2, 2, 2, 2, 3, 3, 4],
	64: [1, 1, 2, 2, 3, 3, 4, 5, 5, 6],
	65: [1, 1, 1, 1, 1, 1, 1, 2, 2, 2],
	80: [1, 1, 1, 1, 1, 2, 2, 2, 2, 3],
	96: [1, 1, 1, 2, 2, 2, 2, 3, 3, 4],
	112: [1, 1, 2, 2, 2, 3, 3, 4, 4, 5],
	128: [1, 1, 2, 2, 3, 3, 4, 5, 5, 6],
	129: [1, 1, 1, 1, 1, 1, 1, 2, 2, 2],
	144: [1, 1, 1, 1, 1, 1, 2, 2, 2, 2],
	160: [1, 1, 1, 1, 1, 2, 2, 2, 2, 3],
	192: [1, 1, 1, 2, 2, 2, 2, 3, 3, 4],
	224: [1, 1, 2, 2, 2, 3, 3, 4, 4, 5],
	256: [1, 1, 2, 2, 3, 3, 4, 5, 5, 6]
};

export function nativeMoveGens(
	model: 'v3' | 'pixminimax',
	cell: Manifest['rig']['cell'],
	frames: number
): number {
	if (model === 'v3') return Math.ceil((cell.w * cell.h * frames) / 65_536);
	return (
		(cell.w === cell.h ? verifiedPixminimaxSquareCosts[cell.w]?.[frames / 4 - 1] : undefined) ?? 6
	);
}

export function moveMotionFrames(m: Manifest, spec: MoveFrameSpec): number {
	return moveTemplate(spec)?.frames ?? Math.ceil(moveFrames(m, spec) / 4) * 4;
}

/** A template motion bills like a raw skeleton-v3 call of its frames (2-3 gens per view in the 2026-11-24 study). */
export function moveMotionGens(m: Manifest, spec: MoveFrameSpec): number {
	const template = moveTemplate(spec);
	return template
		? poseCallGens(template.frames)
		: nativeMoveGens('pixminimax', m.rig.cell, moveMotionFrames(m, spec));
}

export function moveEstimate(
	m: Manifest,
	s: Pick<
		MoveSpec,
		| 'id'
		| 'action'
		| 'poses'
		| 'motionSource'
		| 'frames'
		| 'animation'
		| 'items'
		| 'dirs'
		| 'itemMethod'
		| 'itemSheet'
		| 'replace'
		| 'itemsOnly'
		| 'preferTierOneRepair'
		| 'redrawItem'
	>
) {
	const n = moveFrames(m, s),
		model = moveAnimationModel(s),
		dirs = moveDirections(m, s.dirs).length,
		poseRig = s.replace
			? { ...m.rig, animations: m.rig.animations.filter((animation) => animation.id !== s.id) }
			: m.rig,
		body =
			(s.itemsOnly || s.itemMethod === 'grid') && !s.replace
				? 0
				: dirs *
						(n * EST +
							(model !== 'skeleton-v3'
								? nativeMoveGens(model, m.rig.cell, n)
								: poseCallGens(n) +
									(fixedPoses(s) ? 0 : moveMotionGens(m, s) + moveMotionFrames(m, s) * EST))) +
					(model === 'skeleton-v3'
						? moveDirections(m, s.dirs).filter(
								(direction) => s.animation?.references?.[direction]?.start
							).length * EST
						: 0);
	const items =
		s.itemMethod === 'grid'
			? s.items.reduce((sum, id) => {
					const item = m.items.find((i) => i.id === id);
					if (!item)
						throw new LocalizedError(
							'The selected equipment is no longer available.',
							'create.errors.selectedEquipmentLongerAvailable'
						);
					const cell = item.layers[0]?.cell ?? m.rig.cell;
					return (
						sum +
						repairGridPlan(cell, n, s.preferTierOneRepair, s.redrawItem).reduce(
							(total, batch) => total + batch.gens,
							0
						) *
							dirs
					);
				}, 0)
			: s.items.reduce((sum, id) => {
					const item = m.items.find((i) => i.id === id)!;
					const targets = moveDirections(m, s.dirs).filter(
						(d) => !s.itemsOnly || s.replace || !hasCompleteCells(m, item, s.id, d)
					);
					if (s.itemMethod === 'sheet') {
						const sheet =
							s.itemSheet && targets.length
								? itemSheetLayout(s.itemSheet, targets.length, n)
								: undefined;
						if (targets.length && !sheet)
							throw new LocalizedError(ITEM_SHEET_CHANGED, 'itemRoute.errors.itemSheetChanged');
						return sum + (sheet?.gens ?? 0);
					}
					return (
						sum +
						(s.itemMethod === 'anchor'
							? planGens(planAnchoredMove(m.rig, item, s.id, targets), m.rig.cell)
							: itemPoseGens(poseRig, item, s.id, n, targets, m))
					);
				}, 0);
	return { gens: body + items, body, items, frames: n, minutes: 4 + s.items.length * 3 };
}

/**
 * What fitting the worn items to a move about to be made would cost by each Items-on-this-move choice, before the move
 * exists: priced like the cost estimate, on a stand-in of the move with its frame count, and a choice an item cannot take
 * is priced by the route it falls back to. Each item is priced over the views it can be fitted in; `partial` says some
 * item misses some of the move's views, so the choices may not cover the same work. A sheet's crop is only measured on
 * the drawn move, so when a sheet might fit a crop but not whole frames its price is unknown (`sheetUnknown`).
 */
export function itemFitEstimates(
	m: Manifest,
	move: { id: string; frames: number },
	dirs: readonly DirectionName[],
	worn: readonly string[]
): { gens: Record<ItemDrawing, number>; partial: boolean; sheetUnknown: boolean } | undefined {
	const items = worn.flatMap((id) => {
		const item = extendable(m, id);
		return item ? [item] : [];
	});
	if (!items.length || !dirs.length) return;
	const stand: RigAnimation = {
		id: move.id,
		cells: move.frames,
		loop: true,
		frames: Array.from({ length: move.frames }, (_, cell) => ({ cell, ms: 100 }))
	};
	const rig: Rig = {
		...m.rig,
		animations: [...m.rig.animations.filter((a) => a.id !== move.id), stand]
	};
	const plan: Manifest = { ...m, rig };
	let partial = false,
		sheetUnknown = false;
	const fit = (item: Item, choice: ItemDrawing, dressed: DirectionName[]) => {
		const sheet = { anim: move.id, cell: m.rig.cell, frames: move.frames };
		const route = itemDrawingFor(plan, item, { itemDrawing: choice }, choice, dressed, sheet);
		if (choice === 'sheet' && route !== 'sheet' && canSheet(plan, item, dressed))
			sheetUnknown = true;
		if (route === 'sheet')
			return itemSheetLayout(m.rig.cell, dressed.length, move.frames)?.gens ?? 0;
		if (route === 'anchor')
			return planGens(planAnchoredMove(rig, item, move.id, dressed), m.rig.cell);
		// Posing needs the standing joints of each view; a view without them is not posed.
		const posed = dressed.filter((d) => hasAll(m.rig.rest?.[d]?.keypoints));
		if (posed.length < dressed.length) partial = true;
		return posed.length ? itemPoseGens(rig, item, move.id, move.frames, posed, m) : 0;
	};
	// A view without the item's standing design is never fitted.
	const priced = (choice: ItemDrawing) =>
		items.reduce((sum, item) => {
			const dressed = dirs.filter((d) => !!item.dressed?.[d]);
			if (dressed.length < dirs.length) partial = true;
			return dressed.length ? sum + fit(item, choice, dressed) : sum;
		}, 0);
	return {
		gens: { anchor: priced('anchor'), skeleton: priced('skeleton'), sheet: priced('sheet') },
		partial,
		sheetUnknown
	};
}
