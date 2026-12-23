// PixelLab prices of creating a character and adding a move, shared by the Studio's quotes and the cost estimate. Pure: no
// queue, transport or storage, so the lazily loaded cost estimate can price hypothetical characters without them.
import { outfitOnlyItem } from '../lib/equipment/outfit-items.ts';
import type { CreateSpec, MoveSpec } from './create.ts';
import type { DirectionName, Item, Manifest } from '../lib/store/manifest.ts';
import { humanoidBody, type ItemDrawing, type Rig, type RigAnimation } from '../lib/rig/rig.ts';
import { artFacing } from '../lib/rig/sideFacing.ts';
import { ACTIONS, authoredPoses, fromApi, hasAll } from '../lib/rig/poses.ts';
import { poseCallGens } from '../lib/rig/clips.ts';
import {
	anchorable,
	canAnchor,
	canPoseItem,
	ITEM_SHEET_CHANGED,
	itemDrawingFor,
	itemFitStandingReview,
	itemGridStandingDirs,
	itemPoseGens,
	itemSheetLayout,
	planAnchoredMove,
	planGens,
	posable,
	repairGridPlan
} from '../lib/items/items.ts';
import { hasCompleteCells } from '../lib/dress/dress.ts';
import { itemAnimationSlot } from '../lib/items/slots.ts';
import { itemMoveFrame } from '../lib/items/move-frame.ts';
import { characterReference, costBody } from './characterConfig.ts';
import {
	characterActionTemplate,
	defaultMoveFrameCount,
	type MoveAnimationModel
} from './moveAnimationOptions.ts';
import { LocalizedError } from '../lib/message.ts';
import {
	MOVE_TEMPLATES,
	proFlashImageGens,
	proImageGens,
	type BaseAnim
} from '../lib/pixellab/routes.ts';
import { moveReferenceView } from './moveSource.ts';
import { FACING_ROTATION_GENS, sideRotationDirections } from './facingRotation.ts';
import { EST, PIXMINIMAX_MINIMUM_TIER, tierDecision } from '../lib/pixellab/plans.ts';
import {
	actionModels,
	moveActions,
	savedClipsBody,
	savedMoveAction,
	skeletonPreset,
	skeletonPresetMode,
	type MoveAction
} from './moveActions.ts';

export { EST, humanoidBody };
/** Registering finished Standing views with PixelLab (create-character-v3 with every view supplied), which a template move
 *  needs once on a character PixelLab does not hold yet. */
export const STANDING_REGISTRATION_GENS = 0.25;
/** Whether the rig's Standing views can be registered for a template move on these facings: the shape checks of
 *  standingRegistrationPlan that need no artwork, so the cost estimate plans templates only where Studio offers them. */
export const registrableRig = (
	rig: Pick<Rig, 'cell' | 'template' | 'sideFacingAngle'>,
	targets: readonly DirectionName[]
) =>
	rig.cell.w === rig.cell.h &&
	Number.isInteger(rig.cell.w) &&
	rig.cell.w >= 32 &&
	rig.cell.w <= 256 &&
	humanoidBody(rig) &&
	rig.sideFacingAngle !== 22.5 &&
	targets.length > 0 &&
	targets.every(
		(direction) => direction === 'south' || direction === 'east' || direction === 'north'
	);

/** Cost to draw standing artwork. Later actions quote their own preparation when needed. */
export function estimate(
	spec: Pick<CreateSpec, 'size' | 'model' | 'reference' | 'sideFacingAngle'> &
		Partial<Pick<CreateSpec, 'directions'>>
) {
	const size = costBody(spec.size, spec.model);
	const rotationGens =
		spec.sideFacingAngle === 22.5
			? sideRotationDirections(spec.directions ?? []).length * FACING_ROTATION_GENS
			: 0;
	// Pro Flash's first image is quoted like an edit (proFlashImageGens); V3's costs 1. The eight rotations are priced alike.
	if (spec.model === 'pro') {
		const gens = proImageGens(size) + rotationGens;
		return { gens, maxGens: gens, minutes: 5 };
	}
	const source = !spec.model ? spec.reference : undefined;
	const first = source ? 0 : spec.model !== 'pro-flash' ? 1 : proFlashImageGens(size);
	// An oversized reference cannot be created, so it must not inflate the price either.
	const area = source
		? Math.min(source.width, characterReference.v3.max) *
			Math.min(source.height, characterReference.v3.max)
		: size * size;
	const gens =
		(spec.model === 'standard' ? 1 : first + Math.ceil((area * 8) / 65536)) + rotationGens;
	return { gens, maxGens: gens, minutes: 5 };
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
	!m.items.some((item) => item.id === itemId && outfitOnlyItem(item)) &&
	[...posable(m), ...anchorable(m)].find((i) => i.id === itemId);

/** Upper bound for the approved joint checks. Repeated frozen frames share a check. */
export function itemJointHashes(m: Manifest, spec: Pick<MoveSpec, 'id' | 'dirs'>) {
	const cells = m.items.find((item) => item.id === m.rig.baseItem)?.layers[0]?.cells?.[spec.id];
	return [
		...new Set(
			(spec.dirs ?? []).flatMap((dir) => cells?.[dir] ?? []).filter((hash) => hash !== null)
		)
	];
}

/** Joint checks an item fit buys to measure the move's frozen body frames, when it measures them. */
export const itemJointChecks = (
	m: Manifest,
	spec: Pick<MoveSpec, 'id' | 'dirs' | 'measureItemJoints'>
) => (spec.measureItemJoints ? itemJointHashes(m, spec).length : 0);

/** Frames of a move: the authored table's length, or the text frame count. */
export const isAuthoredAction = (action?: string): action is string =>
	!!action && Object.hasOwn(ACTIONS, action);

/** Skeleton V3 poses only a humanoid skeleton, so it is never the automatic model for another body (bodyMoveIssue). */
export const moveModelFitsBody = (model: MoveAnimationModel, rig: Pick<Rig, 'template'>) =>
	model !== 'skeleton-v3' || humanoidBody(rig);
const lacksPixMiniMax = (balance: Parameters<typeof tierDecision>[0]) =>
	tierDecision(balance, { required: PIXMINIMAX_MINIMUM_TIER }).kind === 'required';
/** An animal's ready-made action that PixelLab offers on PixMiniMax alone, such as Breathing idle, for an account whose plan
 *  lacks that model: Text V3 draws it from its description. */
export const presetNeedsDescription = (
	action: MoveAction,
	rig: Pick<Rig, 'template'>,
	balance: Parameters<typeof tierDecision>[0]
) =>
	!humanoidBody(rig) &&
	lacksPixMiniMax(balance) &&
	actionModels(action).every((model) => model === 'pixminimax');
/** The model a new move takes when none is chosen: the preferred one, or PixMiniMax for a body Skeleton V3 cannot pose. It
 *  drew an animal's runs, jumps and howls better than Text V3 for half the generations
 *  (docs/research/2026-12-23-animal-moves.md). Text V3 steps in for an account whose plan lacks PixMiniMax. */
export function automaticMoveModel(
	preferred: MoveAnimationModel,
	rig: Pick<Rig, 'template'>,
	balance: Parameters<typeof tierDecision>[0],
	fits: (model: MoveAnimationModel) => boolean = () => true
): MoveAnimationModel {
	if (moveModelFitsBody(preferred, rig)) return preferred;
	return (
		(lacksPixMiniMax(balance)
			? (['v3', 'pixminimax'] as const)
			: (['pixminimax', 'v3'] as const)
		).find(fits) ?? 'pixminimax'
	);
}
/** The ready-made actions offered for this rig, from the body PixelLab registered when known. A generated four-legged
 *  rig takes no Skeleton V3, so it offers native gaits and animal actions. A linked animal whose rig.template is unset keeps its
 *  animal clips (docs/research/2026-12-11-pixellab-move-templates.md); their frames get humanoid joint checks. */
export const rigMoveActions = (rig: Pick<Rig, 'template'>, registeredBody?: string) =>
	moveActions(registeredBody ?? rig.template ?? 'mannequin', humanoidBody(rig));
type LinkedRecord = { manifest: Manifest; character?: { id?: string } };
const clipOrigin = (rec: LinkedRecord) => ({
	link: rec.character?.id,
	provenance:
		rec.manifest.items.find(({ id }) => id === rec.manifest.rig.baseItem)?.provenance ?? []
});
/** The ready-made action a saved move of this character was made with, while the link that drew it is current. */
export const savedRigAction = (
	actions: readonly MoveAction[],
	rec: LinkedRecord,
	clip?: RigAnimation
) => savedMoveAction(actions, clip, clipOrigin(rec));
/** The registered body this character's saved PixelLab clips prove through its current link. */
export const savedRigBody = (rec: LinkedRecord) =>
	savedClipsBody(rec.manifest.rig.animations, clipOrigin(rec));
/** The body a character's ready-made actions follow: the probed one, else the rig's record or what its saved clips
 *  prove. A linked character whose body none of these names (an import) offers only actions that need no registered
 *  body, PixelLab's native ones and PixelDoll's authored ones, so nothing offered belongs to another body. */
export const characterBody = (rec: LinkedRecord, probed?: string) =>
	probed ?? rec.manifest.rig.template ?? savedRigBody(rec);
export const characterMoveActions = (rec: LinkedRecord, probed?: string) => {
	const body = characterBody(rec, probed);
	return !body && rec.character?.id
		? moveActions(undefined, humanoidBody(rec.manifest.rig))
		: rigMoveActions(rec.manifest.rig, body);
};

export const redrawModelFitsSource = (
	model: MoveAnimationModel,
	hasStartFrame: boolean,
	action?: string
) => model !== 'skeleton-v3' || !hasStartFrame || isAuthoredAction(action);
/** The PixelLab template a Skeleton V3 move suggestion animates with, when the template can honor the request: the
 *  suggestion's own action (its text unedited, or the sheet would send no action), on a registered character (a resolved
 *  managed source, or a saved template move's spec, which has none), with no start frame, start reference or imported
 *  joints, at Automatic or at most the template's own frame count: its poses are then sampled down to the move's frames,
 *  while more frames than the template has would be invented in-betweens, so those take the move's other route. */
export function moveTemplate(spec: MoveFrameSpec): BaseAnim | undefined {
	const template = spec.animation?.skeletonPreset
		? skeletonPreset(spec.animation.skeletonPreset)
		: spec.action && Object.hasOwn(MOVE_TEMPLATES, spec.action)
			? MOVE_TEMPLATES[spec.action]
			: undefined;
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

/** The motions of existing independent views a partial redraw will keep, including described views. */
export function retainedTemplateRoutes(
	manifest: Manifest,
	id: string,
	redraw: readonly DirectionName[]
) {
	const clip = manifest.rig.animations.find((animation) => animation.id === id);
	const cells = manifest.items.find((item) => item.id === manifest.rig.baseItem)?.layers[0]
		?.cells?.[id];
	return manifest.rig.directions.flatMap(({ id: direction, mirrorOf }) => {
		if (mirrorOf || redraw.includes(direction) || !cells?.[direction]?.some(Boolean)) return [];
		const source = clip?.sources?.[direction];
		const template = source
			? (source.motion?.match(/^managed-skeleton-v3:(.+)$/)?.[1] ??
				(source.motion?.startsWith('managed-template:') ? source.motion : undefined) ??
				(source.motion?.startsWith('template-action:') ? source.motion : undefined))
			: clip?.source?.template_animation_id;
		return [template ?? null];
	});
}

export function partialMoveTemplateIssue(
	manifest: Manifest,
	spec: MoveFrameSpec & { id: string; replace?: boolean },
	directions: readonly DirectionName[]
) {
	if (!spec.replace) return;
	const template = moveTemplate(spec);
	const intended = template
		? skeletonPresetMode(spec.animation?.skeletonPreset) === 'template'
			? `managed-template:${template.template}`
			: template.template
		: (nativeTemplateMotion(spec) ?? null);
	const kept = retainedTemplateRoutes(manifest, spec.id, directions);
	const savedWording = manifest.rig.animations.find(({ id }) => id === spec.id)?.source
		?.action_description;
	// One clip holds one wording, so views drawn with other wording cannot join the kept ones.
	const wordingChanged =
		!!spec.animation?.skeletonPreset &&
		kept.length > 0 &&
		(spec.animation.templatePrompt ?? '') !== (savedWording ?? '');
	if (wordingChanged || kept.some((route) => route !== intended))
		return new LocalizedError(
			'The kept directions use a different motion. Select all directions to redraw this move.',
			'moveSheet.templateRedrawAll'
		);
}
/** Moves whose joints are known before any request: an authored action, or a move's motion imported from another body.
 *  They buy no motion request; only the body render and its checks. An authored action that a template animates instead
 *  (moveTemplate) is not fixed. */
export const fixedPoses = (spec: MoveFrameSpec) =>
	!!spec.poses || (isAuthoredAction(spec.action) && !moveTemplate(spec));
/** A suggestion's own motion runs on Skeleton V3: PixelLab's template or PixelDoll's authored keypoints, never the
 *  prompt. Any other model draws the motion from the text, and an authored action means nothing to a native model. */
export const builtInMotion = (spec: MoveFrameSpec) =>
	!!nativeMoveTemplate(spec) ||
	!!moveTemplate(spec) ||
	(moveAnimationModel(spec) === 'skeleton-v3' && fixedPoses(spec));
/** ClipSource.motion of a move drawn in another body's imported joints. */
export const IMPORTED_MOTION = 'imported-motion';
export type MoveFrameSpec = Pick<
	MoveSpec,
	'action' | 'frames' | 'animation' | 'motionSource' | 'startFrom' | 'poses'
>;
export const moveAnimationModel = (spec: MoveFrameSpec) => spec.animation?.model ?? 'skeleton-v3';

export const nativeMoveTemplate = (spec: MoveFrameSpec) =>
	characterActionTemplate(moveAnimationModel(spec), spec.animation?.templateAction);

export const nativeTemplateMotion = (spec: MoveFrameSpec) =>
	nativeMoveTemplate(spec) &&
	`template-action:${moveAnimationModel(spec)}:${spec.animation!.templateAction}`;

export const usesMoveTemplate = (spec: MoveFrameSpec) =>
	!!(moveTemplate(spec) || nativeMoveTemplate(spec));

/** A resized local cell still uses the original PixelLab canvas for a managed template request. */
export const nativeMoveCell = (m: Manifest, spec: MoveFrameSpec) =>
	(nativeMoveTemplate(spec) && spec.animation?.templateCell) || m.rig.cell;

/** Legacy template renders can charge per batch on a large original canvas. */
export const pricesOnRegisteredCanvas = ({ animation }: Pick<MoveFrameSpec, 'animation'>) =>
	(!!animation && !!characterActionTemplate(animation.model, animation.templateAction)) ||
	skeletonPresetMode(animation?.skeletonPreset) === 'template';

/** Managed motions start from the registered compass view. A slight turn uses its own frozen artwork. */
export function moveSpecForFacing<T extends MoveFrameSpec>(manifest: Manifest, spec: T): T {
	return manifest.rig.sideFacingAngle === 22.5 &&
		moveAnimationModel(spec) === 'skeleton-v3' &&
		spec.motionSource !== 'standalone'
		? { ...spec, motionSource: 'standalone' }
		: spec;
}

/** A Skeleton V3 render needs joints on its first image. Native image models only check the output frames. */
export function moveChecksStart(
	manifest: Manifest,
	spec: Pick<MoveSpec, 'animation' | 'startFrom'>,
	direction: DirectionName
): boolean {
	if (spec.animation?.model && spec.animation.model !== 'skeleton-v3') return false;
	const reference = moveReferenceView(manifest, spec, direction);
	return (
		!!spec.animation?.references?.[direction]?.start ||
		(!!reference && !hasAll(reference.keypoints))
	);
}
export const dirsToCheckStart = (
	manifest: Manifest,
	spec: Pick<MoveSpec, 'animation' | 'startFrom' | 'dirs'>
) =>
	moveDirections(manifest, spec.dirs).filter((direction) =>
		moveChecksStart(manifest, spec, direction)
	);
/** The motion source a Skeleton move uses. The managed character's motion always starts from the Standing PixelLab
 *  registered, so a described move that starts from a saved frame or State takes the standalone PixMiniMax route, which
 *  starts from that frame at the same price, whatever source was resolved for the character. */
export const moveMotionSource = (spec: MoveFrameSpec): MoveSpec['motionSource'] =>
	spec.startFrom && moveAnimationModel(spec) === 'skeleton-v3' && !fixedPoses(spec)
		? 'standalone'
		: spec.motionSource;
export const moveFrames = (m: Manifest, s: MoveFrameSpec) => {
	const nativeTemplate = nativeMoveTemplate(s);
	if (nativeTemplate) return nativeTemplate.frames;
	const dir = m.rig.directions.find((d) => !d.mirrorOf && m.rig.rest?.[d.id])?.id;
	const r = dir && m.rig.rest?.[dir];
	const template = moveTemplate(s);
	const preferred = s.poses
		? (Object.values(s.poses)[0]?.length ?? s.frames)
		: template
			? template.frames
			: isAuthoredAction(s.action) && r && dir && hasAll(r.keypoints)
				? authoredPoses(
						s.action,
						fromApi(r.keypoints, m.rig.cell),
						artFacing(m.rig, dir),
						m.rig.cell.w
					).length
				: s.frames;
	const model = moveAnimationModel(s);
	return (
		s.animation?.frameCount ??
		(s.animation ? defaultMoveFrameCount(model, m.rig.cell.w, preferred) : preferred)
	);
};

/** Equipment-only work uses the existing body's grid. A delayed quote must still name that same frame count. */
export function itemMoveFrameIssue(
	m: Manifest,
	spec: Pick<MoveSpec, 'id' | 'itemsOnly' | 'replace' | 'frames' | 'animation'>
) {
	if (!spec.itemsOnly) return;
	const move = m.rig.animations.find((animation) => animation.id === spec.id);
	if (
		!move ||
		spec.replace ||
		move.cells !== spec.frames ||
		(spec.animation?.frameCount !== undefined && spec.animation.frameCount !== move.cells)
	)
		return new LocalizedError(
			'The saved move or its frame count changed. Reopen the item to review the current move.',
			'create.errors.itemMoveFrameCountChanged'
		);
}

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
	// PixMiniMax upscales each band (to 64, 65-128, 129-256 px) onto one canvas, so the price rises with size inside a band
	// and drops past its end. An unlisted size is interpolated between the listed sizes of its band and rounded: that
	// matched 11 of 12 live receipts (2026-12-04, 72 to 200 px, 8 to 28 frames; 92 px at 16 frames billed 1, not 2),
	// where either neighbor alone missed two or three. Only a size beyond every band keeps the longest-clip price.
	const side = Math.max(cell.w, cell.h);
	const [bandStart, bandEnd] = side <= 64 ? [0, 64] : side <= 128 ? [65, 128] : [129, 256];
	const band = Object.keys(verifiedPixminimaxSquareCosts)
		.map(Number)
		.filter((size) => size >= bandStart && size <= bandEnd)
		.sort((a, b) => a - b);
	const above = band.find((size) => size >= side);
	const below = band.findLast((size) => size <= side) ?? above;
	const price = (size: number | undefined) =>
		size === undefined ? undefined : verifiedPixminimaxSquareCosts[size]?.[frames / 4 - 1];
	const [lo, hi] = [price(below), price(above)];
	if (lo === undefined || hi === undefined || below === undefined || above === undefined) return 6;
	return above === below ? lo : Math.round(lo + ((hi - lo) * (side - below)) / (above - below));
}

export function moveMotionFrames(m: Manifest, spec: MoveFrameSpec): number {
	return moveTemplate(spec)?.frames ?? Math.ceil(moveFrames(m, spec) / 4) * 4;
}

/** A template motion bills like a raw skeleton-v3 call of its frames (2-3 gens per view in the 2026-11-24 study). */
export function moveMotionGens(m: Manifest, spec: MoveFrameSpec): number {
	const template = moveTemplate(spec);
	if (template && skeletonPresetMode(spec.animation?.skeletonPreset) === 'template') {
		const { w, h } = spec.animation?.templateCell ?? m.rig.cell;
		return Math.max(w, h) <= 96 ? 1 : template.frames;
	}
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
		| 'startFrom'
		| 'items'
		| 'dirs'
		| 'itemMethod'
		| 'fitItem'
		| 'itemSheet'
		| 'replace'
		| 'itemsOnly'
		| 'preferTierOneRepair'
		| 'redrawItem'
		| 'measureItemJoints'
		| 'replaceItemFrames'
	>
) {
	s = moveSpecForFacing(m, s);
	const frameIssue = itemMoveFrameIssue(m, s);
	if (frameIssue) throw frameIssue;
	const n = s.itemsOnly ? s.frames : moveFrames(m, s),
		model = moveAnimationModel(s),
		dirs = moveDirections(m, s.dirs).length,
		poseRig = s.replace
			? { ...m.rig, animations: m.rig.animations.filter((animation) => animation.id !== s.id) }
			: m.rig,
		drawsBody = !((s.itemsOnly || s.itemMethod === 'grid') && !s.replace),
		// Native frames of a four-legged body are not measured (humanoidBody); Skeleton V3 is refused for it (bodyMoveIssue).
		measured = model === 'skeleton-v3' || humanoidBody(m.rig) ? n : 0,
		body = drawsBody
			? dirs *
					(measured * EST +
						(model !== 'skeleton-v3'
							? nativeMoveGens(model, nativeMoveCell(m, s), n)
							: poseCallGens(n) +
								(fixedPoses(s) ? 0 : moveMotionGens(m, s) + moveMotionFrames(m, s) * EST))) +
				dirsToCheckStart(m, s).length * EST
			: 0,
		bodyChecks = drawsBody
			? dirs *
					(measured + (model === 'skeleton-v3' && !fixedPoses(s) ? moveMotionFrames(m, s) : 0)) +
				dirsToCheckStart(m, s).length
			: 0;
	const fitting =
		s.itemMethod === 'grid'
			? s.items.reduce((sum, id) => {
					const item = m.items.find((i) => i.id === id);
					if (!item)
						throw new LocalizedError(
							'The selected equipment is no longer available.',
							'create.errors.selectedEquipmentLongerAvailable'
						);
					const cell = itemMoveFrame(m.rig, item);
					const targets =
						s.fitItem && !s.replaceItemFrames
							? moveDirections(m, s.dirs).filter((dir) => !hasCompleteCells(m, item, s.id, dir))
									.length
							: dirs;
					if (!targets) return sum;
					return (
						sum +
						repairGridPlan(cell, n, s.preferTierOneRepair, s.redrawItem).reduce(
							(total, batch) => total + batch.gens,
							0
						) *
							targets
					);
				}, 0)
			: s.items.reduce((sum, id) => {
					const item = m.items.find((i) => i.id === id)!;
					const targets = moveDirections(m, s.dirs).filter(
						(d) =>
							!s.itemsOnly ||
							s.replace ||
							s.replaceItemFrames ||
							!hasCompleteCells(m, item, s.id, d)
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
							? planGens(planAnchoredMove(m.rig, item, s.id, targets), itemMoveFrame(m.rig, item))
							: itemPoseGens(
									poseRig,
									item,
									s.id,
									n,
									targets,
									s.replace
										? m
										: { savedMove: m, replacementSeed: s.replaceItemFrames ? 0 : undefined }
								))
					);
				}, 0);
	const itemChecks = itemJointChecks(m, s);
	const items = fitting + itemChecks * EST;
	return {
		gens: body + items,
		body,
		items,
		/** Joint checks included in gens, which USD credits price apart from other generations. */
		checks: bodyChecks + itemChecks,
		frames: n,
		minutes: 4 + s.items.length * 3
	};
}

/** Forecast the fitting default before the move exists, using full frames to estimate the grouped redraw. */
export function itemFitEstimate(
	m: Manifest,
	move: { id: string; frames: number },
	dirs: readonly DirectionName[],
	worn: readonly string[],
	choice: ItemDrawing,
	record?: Parameters<typeof itemFitStandingReview>[0]
): { gens: number; count: number } | undefined {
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
	const fit = (item: Item, dressed: DirectionName[]) => {
		const sheet = { anim: move.id, cell: m.rig.cell, frames: move.frames };
		if (choice === 'sheet' && itemDrawingFor(plan, item, choice, dressed, sheet) === 'sheet') {
			if (record) itemFitStandingReview(record, item, dressed, 'rest');
			return itemSheetLayout(m.rig.cell, dressed.length, move.frames)?.gens ?? 0;
		}
		const held = itemAnimationSlot(m, item).class === 'held';
		return dressed.reduce((sum, dir) => {
			const anchored = canAnchor(m, item, [dir]);
			const pose =
				(choice === 'skeleton' || (!anchored && !held)) &&
				hasAll(m.rig.rest?.[dir]?.keypoints) &&
				canPoseItem(m, item, [dir]);
			if (pose) {
				if (record) itemFitStandingReview(record, item, [dir]);
				return sum + itemPoseGens(rig, item, move.id, move.frames, [dir], m);
			}
			if (held) {
				if (record)
					itemFitStandingReview(record, item, itemGridStandingDirs(m, item, [dir]), 'rest');
				return (
					sum +
					repairGridPlan(itemMoveFrame(rig, item), move.frames).reduce(
						(total, batch) => total + batch.gens,
						0
					)
				);
			}
			return (
				sum +
				(anchored
					? planGens(planAnchoredMove(rig, item, move.id, [dir]), itemMoveFrame(rig, item))
					: 0)
			);
		}, 0);
	};
	const prices = items
		.map((item) =>
			fit(
				item,
				dirs.filter((dir) => !!item.dressed?.[dir])
			)
		)
		.filter(Boolean);
	return { gens: prices.reduce((sum, price) => sum + price, 0), count: prices.length };
}
