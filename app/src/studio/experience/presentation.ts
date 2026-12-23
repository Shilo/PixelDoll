import { clipKind, sampleTimeline, timelineDuration } from '../../lib/runtime/timeline.js';
import {
	bakedFrame,
	composeCell,
	composeLayeredAction,
	equipped,
	hiddenSlots,
	shownItems,
	type Frame
} from '../../lib/compose/compose.ts';
import { prepareBodyFitting } from '../../lib/frames/body-fitting.ts';
import { followView } from '../../lib/compose/follow.ts';
import { heldActionView } from '../../lib/compose/heldAction.ts';
import { stowView } from '../../lib/compose/stow.ts';
import type { BodyFitting } from '../../lib/frames/body-fit-record.ts';
import { DEFAULT_MOVE, PORTRAIT_FACINGS } from '../../lib/rig/rig.ts';
import {
	BREATHING,
	deriveClip,
	parseDerivedClipId,
	sourceFrames
} from '../../lib/rig/derivedClips.ts';
import { breathe, type BreathRows } from '../../lib/compose/breath.ts';
import { liveClips, type LiveClips } from './liveRoles.ts';
import { facingVector, gaitIntent, roleFacing, startFacing } from '../../lib/runtime/facing.js';
import { itemComplete, layerCell } from '../../lib/runtime/paperdoll.js';
import { moveLabel } from '../model.ts';
import type { Img } from '../../lib/image/png.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	Layer,
	Preset,
	Project,
	RigAnimation,
	RoleCandidate
} from '../../lib/store/manifest.ts';
import {
	directionInfo,
	directionLabel,
	dot,
	nearestDirection,
	travelDelta,
	unit,
	type Vector
} from './movement.ts';

const isHeld = (m: Project['manifest'], item: Item) =>
	m.slots.find((slot) => slot.id === item.slot)?.class === 'held';
/** Whether outfit `items` puts something in a held slot: the Stow toggle shows only then. */
export const holdsItem = (m: Project['manifest'], items: Preset['items']) =>
	equipped(m, items).some((item) => item.id !== m.rig.baseItem && isHeld(m, item));

/** The Move a mounted rider plays, and the State the Riding template creates. */
export const RIDE_MOVE = 'ride',
	RIDING_STATE = 'riding';
export interface BodySequence {
	clip: string;
	direction: DirectionName;
	frames: RigAnimation['frames'];
	duration: number;
	/** The derived clip (derivedClips.ts) this plays when it is made from `clip`'s frames: an attack or jump the character
	 *  has no clip for. */
	derived?: string;
	/** A breath: frame `cell` + i draws that one cell in step i, with these rows moved (breath.ts). */
	breath?: { cell: number; rows: BreathRows };
	/** An attack the character has no clip for in that facing: the body holds the pose it showed (attack.ts heldAttack). */
	held?: true;
}
/** The clip's own cell a playing `cell` draws, and its step of a breath. */
export const drawnCell = (sequence: BodySequence | undefined, cell: number) =>
	sequence?.breath
		? { cell: sequence.breath.cell, step: cell - sequence.breath.cell }
		: { cell, step: 0 };
/** Every cell of its clip's own a sequence draws. */
export const drawnCells = ({ breath, frames }: BodySequence) =>
	breath ? [breath.cell] : frames.map(({ cell }) => cell);
export interface Presentation {
	kind: 'animation' | 'still' | 'unavailable';
	moving: boolean;
	requestedClip: string;
	intendedDirection: DirectionName | null;
	direction: DirectionName | null;
	/** Null for unavailable artwork. */
	clip: string | null;
	cell: number;
	sequence?: BodySequence;
	/** Canonical English diagnostic; people see `notice` worded in their language. */
	issue: string | null;
	/** Present whenever `issue` is. */
	notice?: PresentationNotice;
	/** Stable coverage identity: exclude the changing fallback direction and playback frame. */
	issueKey: string | null;
	loading: boolean;
}
/** What the actor shows instead of a missing view. */
export type PresentationFallback =
	| { kind: 'nothing' }
	| { kind: 'still' }
	| { kind: 'move'; move: string }
	| { kind: 'direction'; direction: DirectionName };
/** Typed so the UI words each notice as a whole sentence in the active language; `diagnostic` stays raw technical text. */
export type PresentationNotice =
	| {
			kind: 'missing-move';
			move: string;
			fallback: Exclude<PresentationFallback, { kind: 'direction' }>;
	  }
	| {
			kind: 'missing-direction';
			move: string;
			direction: DirectionName;
			fallback: PresentationFallback;
	  }
	| { kind: 'undeclared-direction' }
	| { kind: 'hidden-items'; count: number; move: string; direction?: DirectionName }
	| { kind: 'diagnostic'; text: string };

/** The canonical English of a notice, kept for diagnostics, tests and non-UI callers. */
export function noticeText(notice: PresentationNotice): string {
	switch (notice.kind) {
		case 'missing-move':
		case 'missing-direction': {
			// Plain words for people, not diagnostics: what is missing, then what they see instead.
			const move = moveLabel(notice.move);
			const missing =
				notice.kind === 'missing-move'
					? `No ${move} move yet`
					: `${move} has no ${directionLabel(notice.direction).toLowerCase()} frames yet`;
			const fallback = notice.fallback;
			const showing =
				fallback.kind === 'nothing'
					? 'so there is nothing to show'
					: fallback.kind === 'still'
						? 'so the character stands still'
						: fallback.kind === 'move'
							? `so it plays ${moveLabel(fallback.move)}`
							: `so it faces ${directionLabel(fallback.direction).toLowerCase()}`;
			return `${missing}, ${showing}`;
		}
		case 'undeclared-direction':
			return 'This facing is not declared by the character';
		case 'hidden-items':
			return `${notice.count} ${notice.count === 1 ? 'item' : 'items'} hidden — missing ${notice.move}${notice.direction ? ` / ${directionLabel(notice.direction)}` : ''} frames`;
		case 'diagnostic':
			return notice.text;
	}
}
const withNotice = <T extends object>(
	result: T,
	notice: PresentationNotice,
	issueKey: string
): T & { issue: string; notice: PresentationNotice; issueKey: string } => ({
	...result,
	issue: noticeText(notice),
	notice,
	issueKey
});
export interface PresentationAvailability {
	project: Project;
	fittingAt?: (
		items: Preset['items'],
		key: CellKey
	) => {
		project: Project;
		items: Preset['items'];
		/** `complete` for the fitted project's items, whose followed cells exist only in that project. */
		complete: PresentationAvailability['complete'];
	};
	directions: DirectionName[];
	animations: Map<string, Map<DirectionName, BodySequence>>;
	stills: Map<DirectionName, { clip: string; cell: number }>;
	metadataIssues: string[];
	loading: boolean;
	/** Validated once on asset revisions, never by scanning pixels in the animation loop. */
	complete(item: Item, clip: string, direction: DirectionName, cells: readonly number[]): boolean;
}

interface CheckedCell {
	valid: boolean;
	visible: boolean;
	source?: DirectionName;
}
export interface PresentationOptions {
	bodyFitting?: BodyFitting;
	loading?: boolean;
	allowPartialAnimations?: boolean;
}

function coverageCheck(
	project: Project,
	read = (layer: Layer, clip: string, direction: DirectionName, index: number) =>
		layerCell(project, layer, clip, direction, index)
): PresentationAvailability['complete'] {
	const known = new WeakMap<Item, Map<string, boolean>>();
	return (item, clip, direction, cells) => {
		let cache = known.get(item);
		if (!cache) known.set(item, (cache = new Map()));
		const key = `${clip}/${direction}/${cells.join(',')}`;
		let valid = cache.get(key);
		if (valid === undefined)
			cache.set(key, (valid = itemComplete(project.manifest, item, clip, direction, cells, read)));
		return valid;
	};
}

/** Rebuild when the project, its images, or coverage changes. No requests or storage writes occur here. Pass the authored
 *  project: Play mode shows it with joint follow filling item gaps (followView) and held items' stowed looks as
 *  `<item>@stowed` variants (stowView), as every export does. */
export function buildPresentation(
	authored: Project,
	options: PresentationOptions = {}
): PresentationAvailability {
	const project = stowView(followView(authored));
	const m = project.manifest,
		metadataIssues: string[] = [];
	const directions = [
		...new Set(
			m.rig.directions
				.map((d) => d.id)
				.filter((id) => {
					if (directionInfo(id)) return true;
					metadataIssues.push(`Unknown direction: ${id}`);
					return false;
				})
		)
	];
	if (!directions.length) metadataIssues.push('No declared character directions');
	const visible = new WeakMap<Img, boolean>();
	const hasPixels = (image: Img): boolean => {
		if (!visible.has(image))
			visible.set(
				image,
				image.data.some((value, i) => i % 4 === 3 && value > 0)
			);
		return visible.get(image)!;
	};
	const checked = new WeakMap<Layer, Map<string, CheckedCell>>();
	const cell = (
		layer: Layer,
		clip: string,
		direction: DirectionName,
		index: number
	): CheckedCell => {
		let cache = checked.get(layer);
		if (!cache) {
			cache = new Map();
			checked.set(layer, cache);
		}
		const key = `${clip}/${direction}/${index}`,
			cached = cache.get(key);
		if (cached) return cached;
		// The exports' rule (layerCell): a missing entry is a gap, null is authored transparency.
		const read = layerCell(project, layer, clip, direction, index);
		const result: CheckedCell = read.valid
			? { valid: true, visible: !!read.image && hasPixels(read.image), source: read.source }
			: { valid: false, visible: false };
		cache.set(key, result);
		return result;
	};
	// Check mirror metadata even when stored cells happen to mask an invalid reference.
	for (const d of m.rig.directions) {
		const seen = new Set<DirectionName>();
		let at: DirectionName | undefined = d.id;
		while (at) {
			if (seen.has(at)) {
				metadataIssues.push(`Cyclic mirror: ${d.id}`);
				break;
			}
			seen.add(at);
			const entry = m.rig.directions.find((candidate) => candidate.id === at);
			if (!entry) {
				metadataIssues.push(`Missing mirror source: ${at}`);
				break;
			}
			at = entry.mirrorOf;
		}
	}
	const complete = coverageCheck(project, cell);
	const body = m.items.find((item) => item.id === m.rig.baseItem);
	const animations = new Map<string, Map<DirectionName, BodySequence>>(),
		stills = new Map<DirectionName, { clip: string; cell: number }>();
	if (body) {
		// Rescue stills may use stored original directions outside the intentional animated set.
		const storedDirections = [
			...new Set([
				...directions,
				...body.layers.flatMap((layer) =>
					Object.values(layer.cells ?? {}).flatMap((dirs) => Object.keys(dirs) as DirectionName[])
				)
			])
		].filter((id) => directionInfo(id));
		for (const animation of m.rig.animations) {
			const usable = new Map<DirectionName, BodySequence>();
			animations.set(animation.id, usable);
			const duration = timelineDuration(animation.frames);
			const validTimeline =
				Number.isInteger(animation.cells) &&
				animation.cells > 0 &&
				animation.frames.length > 0 &&
				Number.isFinite(duration) &&
				animation.frames.every(
					(frame) =>
						Number.isInteger(frame.cell) &&
						frame.cell >= 0 &&
						frame.cell < animation.cells &&
						Number.isFinite(frame.ms) &&
						frame.ms > 0
				);
			for (const direction of storedDirections) {
				// A short/broken timeline can still furnish an honest single-frame rescue.
				const storedIndices = [
					...new Set(
						body.layers.flatMap((layer) =>
							Object.values(layer.cells?.[animation.id] ?? {}).flatMap((cells) =>
								Object.keys(cells ?? {}).map(Number)
							)
						)
					)
				]
					.filter((index) => Number.isInteger(index) && index >= 0 && index < animation.cells)
					.sort((x, y) => x - y);
				for (const index of storedIndices) {
					if (
						complete(body, animation.id, direction, [index]) &&
						body.layers.some((layer) => cell(layer, animation.id, direction, index).visible)
					) {
						if (!stills.has(direction)) stills.set(direction, { clip: animation.id, cell: index });
						break;
					}
				}
				if (!validTimeline || !directions.includes(direction)) continue;
				const frames = options.allowPartialAnimations
					? animation.frames.filter((frame) =>
							complete(body, animation.id, direction, [frame.cell])
						)
					: animation.frames;
				const cells = frames.map((frame) => frame.cell);
				if (
					!complete(body, animation.id, direction, cells) ||
					!cells.some((index) =>
						body.layers.some((layer) => cell(layer, animation.id, direction, index).visible)
					)
				)
					continue;
				usable.set(direction, {
					clip: animation.id,
					direction,
					frames,
					duration: frames === animation.frames ? duration : timelineDuration(frames)
				});
			}
		}
	}
	const { bodyFitting } = options;
	const fittingByOutfit = new WeakMap<Preset['items'], ReturnType<typeof prepareBodyFitting>>();
	const fittedChecks = new WeakMap<Project, PresentationAvailability['complete']>();
	const fittingAt = (items: Preset['items'], key: CellKey) => {
		let select = fittingByOutfit.get(items);
		if (!select) {
			// Fitting fingerprints the authored cells; joint follow fills the fitted projection's gaps afterwards.
			select = prepareBodyFitting(authored, items, bodyFitting);
			fittingByOutfit.set(items, select);
		}
		const fitted = select(key);
		const followed = stowView(followView(fitted.project));
		let check = fittedChecks.get(followed);
		if (!check) fittedChecks.set(followed, (check = coverageCheck(followed)));
		return { ...fitted, project: followed, complete: check };
	};

	return {
		project,
		fittingAt: bodyFitting?.carried.length ? fittingAt : undefined,
		directions,
		animations,
		stills,
		metadataIssues,
		loading: options.loading ?? false,
		complete
	};
}

const defaultFacing = (a: PresentationAvailability): DirectionName | undefined =>
	startFacing(a.directions) ?? undefined;
const initial = (
	a: PresentationAvailability,
	requestedClip: string,
	intendedDirection: DirectionName | null,
	moving = false
): Presentation => ({
	kind: 'unavailable',
	moving,
	requestedClip,
	intendedDirection,
	direction: null,
	clip: null,
	cell: 0,
	issue: null,
	issueKey: null,
	loading: a.loading
});
const animated = (base: Presentation, sequence: BodySequence): Presentation => ({
	...base,
	kind: 'animation',
	direction: sequence.direction,
	clip: sequence.clip,
	sequence,
	cell: sequence.frames[0].cell
});
const still = (
	a: PresentationAvailability,
	base: Presentation,
	direction: DirectionName
): Presentation => {
	const pose = a.stills.get(direction);
	return pose ? { ...base, kind: 'still', direction, ...pose } : base;
};
function withIssue(a: PresentationAvailability, result: Presentation): Presentation {
	if (a.loading) return result;
	if (result.issue) return result;
	if (a.metadataIssues.length)
		return withNotice(result, { kind: 'diagnostic', text: a.metadataIssues[0] }, 'metadata');
	if (
		result.kind === 'animation' &&
		(result.sequence?.derived ?? result.clip) === result.requestedClip &&
		result.direction === result.intendedDirection
	)
		return result;
	const wholeClip = !a.animations.get(result.requestedClip)?.size;
	if (wholeClip && result.clip === DEFAULT_MOVE) return result; // a new character stands in its Default pose until idle/walk are added
	const move = result.requestedClip,
		issueKey = `${move}:${wholeClip ? 'all' : result.intendedDirection}`;
	const fallback: PresentationFallback =
		result.kind === 'unavailable'
			? { kind: 'nothing' }
			: result.kind !== 'animation'
				? { kind: 'still' }
				: result.clip !== move
					? { kind: 'move', move: result.clip! }
					: { kind: 'direction', direction: result.direction! };
	const intended = result.intendedDirection;
	// Only a clip with frames can face elsewhere, and a character with no directions already has a metadata issue.
	const notice: PresentationNotice =
		!wholeClip && intended
			? { kind: 'missing-direction', move, direction: intended, fallback }
			: {
					kind: 'missing-move',
					move,
					fallback: fallback.kind === 'direction' ? { kind: 'still' } : fallback
				};
	return withNotice(result, notice, issueKey);
}

/** Preview never changes the selected clip, declared direction, or animation availability to hide a gap. */
export function resolvePreview(
	a: PresentationAvailability,
	options: { clip: string; direction: DirectionName }
): Presentation {
	const base = initial(a, options.clip, options.direction);
	if (!a.directions.includes(options.direction))
		return a.loading
			? base
			: withNotice(base, { kind: 'undeclared-direction' }, 'undeclared-direction');
	const sequence = a.animations.get(options.clip)?.get(options.direction);
	return withIssue(a, sequence ? animated(base, sequence) : still(a, base, options.direction));
}

/** Velocity chooses simulation state; incomplete artwork only changes the displayed presentation. */
export function resolveLive(
	a: PresentationAvailability,
	options: {
		velocity: Vector;
		previous?: Presentation | null;
		defaultDirection?: DirectionName;
		deadZone?: number;
		riding?: boolean;
		/** A State or Move chosen as the rider's pose; used only while riding, and only for the exact facing it covers. */
		riderPose?: string;
		/** The worn outfit. While riding without a chosen pose, the first pose in the riding order that shows all of it wins. */
		items?: Preset['items'];
		/** The character's Idle and Walk chains (liveRoles.ts liveClips); each falls back in order, per facing. */
		clips?: Pick<LiveClips, 'idle' | 'walk'>;
	}
): Presentation {
	const clips = options.clips ?? liveClips(a.project.manifest.rig.animations);
	// A rider sits still: a breath would move it against its seat.
	const idle = options.riding ? clips.idle.filter((clip) => clip !== BREATHING) : clips.idle,
		{ walk } = clips;
	const velocity = unit(options.velocity, options.deadZone ?? 1e-6),
		moving = !!(velocity.x || velocity.y),
		previous = options.previous;
	const saved = options.defaultDirection ?? defaultFacing(a);
	// A riding pose may show fallback art. Retain travel intent independently from the rider's drawn facing.
	const lastFacing = options.riding
		? (previous?.intendedDirection ?? previous?.direction)
		: previous?.direction;
	// The runtimes' gait facing (facing.js); the facing Preview shows (saved) is a Studio-only last preference.
	const intended = gaitIntent(a.directions, velocity, [
		lastFacing,
		previous?.intendedDirection,
		saved
	]);
	// Riding order: the chosen Riding pose, the Ride Move, the Riding State, then Idle and Standing. The first three
	// show only for the exact facing, so the rider never faces away from the mount.
	const riding = options.riding
		? [
				options.riderPose,
				RIDE_MOVE,
				a.project.manifest.rig.animations.some(
					(clip) => clip.id === RIDING_STATE && clipKind(clip) === 'state'
				)
					? RIDING_STATE
					: undefined
			].filter((clip): clip is string => !!clip)
		: [];
	const ridingClip =
		options.riderPose ?? riding.find((clip) => a.animations.get(clip)?.has(intended!)) ?? idle[0];
	const start = initial(
		a,
		options.riding ? ridingClip : moving ? walk[0] : idle[0],
		intended,
		moving
	);
	const base = [options.velocity.x, options.velocity.y].every(Number.isFinite)
		? start
		: withNotice(
				start,
				{ kind: 'diagnostic', text: 'Movement input is not finite' },
				'invalid-velocity'
			);
	const facing = directionInfo(intended ?? '')?.vector ?? { x: 0, y: -1 },
		desired = moving ? velocity : facing;
	// Pending resources are distinct from confirmed coverage gaps. Keep a still-valid
	// presentation rather than changing the actor to a fallback during a partial load.
	if (a.loading && previous?.direction && !a.animations.get(base.requestedClip)?.has(intended!)) {
		const sequence =
			previous.kind === 'animation' && previous.clip
				? a.animations.get(previous.clip)?.get(previous.direction)
				: undefined;
		if (sequence) return animated(base, sequence);
		if (previous.kind === 'still' && previous.clip) {
			const body = a.project.manifest.items.find(
				(item) => item.id === a.project.manifest.rig.baseItem
			);
			if (body && a.complete(body, previous.clip, previous.direction, [previous.cell]))
				return {
					...base,
					kind: 'still',
					clip: previous.clip,
					direction: previous.direction,
					cell: previous.cell
				};
		}
	}
	// A chosen Riding pose missing this facing falls through the order, and withIssue names the gap.
	for (const clip of riding) {
		const sequence = intended ? a.animations.get(clip)?.get(intended) : undefined;
		if (sequence) return withIssue(a, animated(base, sequence));
	}
	// Idle and Standing only stand in for a riding pose. Items are drawn on Standing first and may never be posed onto
	// Idle, so the stand-in that shows the whole worn outfit wins. Standing in for Idle is no gap to report.
	if (options.riding && options.items && intended) {
		const worn = wornItems(a, options.items);
		const dressed = idle
			.map((clip) => a.animations.get(clip)?.get(intended))
			.find((sequence) => sequence && showsOutfit(a, worn, sequence));
		if (dressed)
			return withIssue(
				a,
				animated(
					base.requestedClip === idle[0] ? { ...base, requestedClip: dressed.clip } : base,
					dressed
				)
			);
	}
	// Idle or Walk, turned to the nearest facing with art: the same choice every exported runtime makes (roleFacing).
	const gait = roleFacing(
		roleCandidates(a, options.riding || !moving ? idle : walk),
		'gait',
		desired,
		intended,
		[previous?.direction, previous?.intendedDirection, saved]
	);
	if (gait) return withIssue(a, animated(base, a.animations.get(gait.clip)!.get(gait.direction)!));
	const artwork = [...a.stills.keys()],
		declared = artwork.filter((direction) => a.directions.includes(direction));
	const direction = nearestDirection(
		declared.length ? declared : artwork,
		desired,
		previous?.direction,
		previous?.intendedDirection,
		saved
	);
	return withIssue(a, direction ? still(a, base, direction) : base);
}

const derivedCache = new WeakMap<
	PresentationAvailability,
	Map<string, Map<DirectionName, BodySequence> | undefined>
>();
/** The availability with every derived clip in `clips` playable (derivedClips.ts): in each facing its source clip plays,
 *  a sequence that draws the source's own frames (so every worn item shows) in the recipe's order and timing. Worked out
 *  once per availability, never in the animation loop. */
export function withDerivedClips(
	a: PresentationAvailability,
	clips: LiveClips
): PresentationAvailability {
	const ids = [...new Set(Object.values(clips).flat())].filter(
		(id) => parseDerivedClipId(id) && !a.animations.has(id)
	);
	if (!ids.length) return a;
	let cache = derivedCache.get(a);
	if (!cache) derivedCache.set(a, (cache = new Map()));
	const animations = new Map(a.animations);
	for (const id of ids) {
		if (!cache.has(id)) {
			const parsed = parseDerivedClipId(id)!;
			const source = a.animations.get(parsed.source);
			const clip = source?.size ? deriveClip(a.project, id) : undefined;
			const sequences = new Map<DirectionName, BodySequence>();
			if (source && clip)
				for (const [direction, sequence] of source) {
					const frames = sourceFrames(clip, direction);
					const rows = clip.breath?.[direction];
					if (frames)
						sequences.set(direction, {
							clip: sequence.clip,
							direction,
							frames: rows
								? frames.map(({ cell, ms }, step) => ({ cell: cell + step, ms }))
								: frames,
							duration: timelineDuration(frames),
							derived: id,
							...(rows && { breath: { cell: frames[0].cell, rows } })
						});
				}
			cache.set(id, sequences.size ? sequences : undefined);
		}
		const sequences = cache.get(id);
		if (sequences) animations.set(id, sequences);
	}
	return { ...a, animations };
}

/** A role's clips in fallback order, each with the facings it can play in (roleFacing's candidates). */
export function roleCandidates(
	a: Pick<PresentationAvailability, 'animations'>,
	clips: readonly string[]
): RoleCandidate[] {
	return clips.map((clip) => ({ clip, directions: [...(a.animations.get(clip)?.keys() ?? [])] }));
}

/** A jump, or a mount's attack: the first clip with art for exactly the facing walked in, on foot and mounted alike. */
export function actionSequence(
	a: PresentationAvailability,
	clips: readonly string[],
	direction: DirectionName | null
) {
	if (!direction) return undefined;
	const action = roleFacing(roleCandidates(a, clips), 'exact', { x: 0, y: 0 }, direction);
	return action ? a.animations.get(action.clip)?.get(action.direction) : undefined;
}

/** The shown worn items besides the body. */
function wornItems(a: PresentationAvailability, items: Preset['items']) {
	const m = a.project.manifest;
	return shownItems(m, equipped(m, items)).filter((item) => item.id !== m.rig.baseItem);
}
/** Whether this sequence draws every worn item, so rendering it hides none (renderPresentation's check). */
function showsOutfit(a: PresentationAvailability, worn: Item[], sequence: BodySequence) {
	const cells = drawnCells(sequence);
	return worn.every((item) => a.complete(item, sequence.clip, sequence.direction, cells));
}
/** Worn items this clip cannot draw in some facing it has, so they hide whenever it shows (the Riding pose warning). */
export function itemsHiddenIn(a: PresentationAvailability, items: Preset['items'], clip: string) {
	const sequences = [...(a.animations.get(clip)?.values() ?? [])];
	return wornItems(a, items).filter(
		(item) => !sequences.every((sequence) => showsOutfit(a, [item], sequence))
	);
}

/** The still for character and outfit thumbnails: the Default (else Idle, else any move) pose in the most front-facing
 *  view the character has, labeled with that view. */
export function portraitStill(a: PresentationAvailability): Presentation {
	for (const direction of PORTRAIT_FACINGS.filter((dir) => a.directions.includes(dir))) {
		const base = initial(a, DEFAULT_MOVE, direction);
		const sequence =
			a.animations.get(DEFAULT_MOVE)?.get(direction) ??
			a.animations.get('idle')?.get(direction) ??
			[...a.animations.values()].map((dirs) => dirs.get(direction)).find(Boolean);
		if (sequence)
			return {
				...base,
				kind: 'still',
				direction,
				clip: sequence.clip,
				cell: sequence.frames[0].cell
			};
		const pose = a.stills.get(direction);
		if (pose) return { ...base, kind: 'still', direction, ...pose };
	}
	return initial(a, DEFAULT_MOVE, a.directions[0] ?? null);
}

export interface PlaybackClock {
	key: string;
	elapsedMs: number;
	duration: number;
	cell: number;
}
/** Match a live walking gait to ground travel. Fallback breathing and other actions retain their own timing. */
export function livePlaybackDelta(
	presentation: Presentation,
	velocity: Vector,
	deltaMs: number,
	travelRate = 1,
	/** The character's chosen Walk (liveRoles.ts). */
	walkClip = 'walk'
): number {
	const dt = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
	// Ride follows travel whether it was asked for or reached as a riding fallback.
	if (presentation.clip === RIDE_MOVE) {
		return travelDelta(velocity, dt, travelRate);
	}
	if (
		presentation.kind !== 'animation' ||
		!presentation.moving ||
		presentation.requestedClip !== walkClip ||
		presentation.clip !== walkClip
	)
		return dt;
	return travelDelta(velocity, dt, travelRate);
}
/** Facing changes carry normalized phase. Genuine clip/source changes start once at frame zero. */
export function advancePlayback(
	presentation: Presentation,
	previous: PlaybackClock | null | undefined,
	deltaMs: number
): PlaybackClock {
	const sequence = presentation.kind === 'animation' ? presentation.sequence : undefined;
	const key = sequence
		? `animation:${sequence.clip}:${presentation.moving ? 'moving' : 'stopped'}`
		: `${presentation.kind}:${presentation.clip ?? ''}:${presentation.cell}`;
	if (!sequence) return { key, elapsedMs: 0, duration: 0, cell: presentation.cell };
	const dt = Number.isFinite(deltaMs) ? Math.max(0, deltaMs) : 0;
	let elapsedMs =
		previous?.key === key
			? (previous.duration > 0 ? (previous.elapsedMs / previous.duration) * sequence.duration : 0) +
				dt
			: 0;
	elapsedMs %= sequence.duration;
	const cell = sampleTimeline(sequence.frames, elapsedMs);
	return { key, elapsedMs, duration: sequence.duration, cell };
}

/** loading: worn drafts still generating this view ("Sword loading — East, North"), shown instead of hiding them as missing;
 *  loadingItems holds the same facts for the UI to word. issue is canonical English; notice is present whenever it is. */
export interface RenderedPresentation {
	image: Img | null;
	frame: Frame;
	/** The exact project, outfit and cell used for an ordinary composition, including facing fallback. */
	composition?: { project: Project; items: Preset['items']; cell: number; stowed?: boolean };
	hiddenItems: Item[];
	/** Equipped held items the stowed view hides: they have no stowed look, or it cannot show in this view. */
	stowHidden?: Item[];
	issue: string | null;
	notice?: PresentationNotice;
	issueKey: string | null;
	loading: string | null;
	loadingItems: { name: string; directions: DirectionName[] }[];
	attackLayered?: boolean;
	attackFallback?: string;
}
/** Consume the production recolored project and current outfit map (DressState.current.items). */
export function liveActionFallback(
	enabled: boolean,
	grounded: boolean,
	mounted: boolean,
	walk: Presentation,
	action: Presentation,
	walkClip: string,
	/** No clip plays the action in that facing: the body holds one pose, with nothing to swing above the legs. */
	held = false
) {
	if (!enabled) return 'disabled';
	if (held) return 'held';
	if (mounted) return 'mounted';
	if (!grounded) return 'airborne';
	if (!walk.moving || !walk.clip || walk.clip !== walkClip || walk.kind !== 'animation')
		return 'not-walking';
	if (walk.direction !== action.direction && !backpedals(walk.direction, action.direction))
		return 'direction';
	return null;
}

/** An action facing away from the travel (more than a right angle) walks backward under it instead of facing the travel. */
export function backpedals(travel: DirectionName | null, facing: DirectionName | null) {
	const t = facingVector(travel),
		f = facingVector(facing);
	return !!t && !!f && t.x * f.x + t.y * f.y < -1e-6;
}

/** The legs under a layered action: the walk itself when it faces the action, or, facing away from the travel, the walk
 *  in the action's facing played backward (a backpedal). Null when that facing has no walk art. */
export function actionGait(
	a: PresentationAvailability,
	walk: Presentation,
	facing: DirectionName
): { pose: Presentation; backward: boolean } | null {
	if (walk.direction === facing) return { pose: walk, backward: false };
	if (!walk.clip || !backpedals(walk.direction, facing)) return null;
	const pose = resolvePreview(a, { clip: walk.clip, direction: facing });
	return pose.kind === 'animation' && pose.direction === facing && pose.sequence
		? { pose: { ...pose, moving: true }, backward: true }
		: null;
}

/** The cell `walk` shows at the gait clock's phase, played forward or backward. */
export function gaitCell(walk: Presentation, clock: PlaybackClock, backward: boolean) {
	if (!backward || !walk.sequence) return clock.cell;
	const phase = clock.duration > 0 ? clock.elapsedMs / clock.duration : 0;
	const { frames, duration } = walk.sequence;
	return sampleTimeline(frames, ((1 - phase) * duration) % duration);
}

/** Resolve the drawn outfit without composing an image. Preview also needs this when a
 * carried item is fitted for some cells of a move but not others. */
export function presentationOutfit(
	a: Pick<PresentationAvailability, 'project' | 'complete' | 'fittingAt'>,
	items: Preset['items'],
	clip: string,
	direction: DirectionName,
	actualCell: number,
	cells: readonly number[],
	stowed: boolean,
	result?: RenderedPresentation
) {
	const current = a.fittingAt?.(items, `${clip}/${direction}/${actualCell}`);
	const project = current?.project ?? a.project;
	const complete = current?.complete ?? a.complete;
	const selection = current?.items ?? items;
	const m = project.manifest;
	const on = equipped(m, selection),
		hidden = hiddenSlots(m, on),
		worn = shownItems(m, on, stowed);
	const filtered = { ...selection },
		mirrored = m.rig.directions.find((d) => d.id === direction)?.mirrorOf;
	const stowHidden: Item[] =
		result && stowed
			? on.filter(
					(item) =>
						item.id !== m.rig.baseItem &&
						!hidden.has(item.slot) &&
						isHeld(m, item) &&
						!worn.some((look) => look.variantOf === item.id && look.stowed)
				)
			: [];
	for (const item of worn) {
		if (item.id === m.rig.baseItem) continue;
		if (!complete(item, clip, direction, cells)) {
			filtered[item.slot] = null;
			if (!result) continue;
			const owner = item.stowed && m.items.find((entry) => entry.id === item.variantOf);
			// One kept in the hand lacks frames here, stowed or not.
			if (owner && !owner.keepInHand) {
				if (!hidden.has(item.slot)) stowHidden.push(owner);
				continue;
			}
			const gear = owner || item;
			// a generating draft's cells are on their way, not missing
			const pending = [
				...new Set(
					(gear.pending ?? [])
						.filter((k) => k.startsWith(`${clip}/`))
						.map((k) => k.split('/')[1] as DirectionName)
				)
			];
			if (pending.includes(direction) || (mirrored && pending.includes(mirrored)))
				result.loadingItems.push({ name: gear.name, directions: pending });
			else if (!hidden.has(item.slot)) result.hiddenItems.push(gear);
		}
	}

	return { project, complete, selection, worn, filtered, stowHidden };
}

/** Inspect the authored clip in its actual facing, with the same whole-playlist gear rule as Play mode. */
export function previewComposition(authored: Project, items: Preset['items']) {
	const project = followView(authored);
	const available = { project, complete: coverageCheck(project) };
	const outfits = new Map<string, Preset['items']>();
	const outfit = (clip: string, direction: DirectionName) => {
		const key = `${clip}/${direction}`;
		const cached = outfits.get(key);
		if (cached) return cached;
		const animation = project.manifest.rig.animations.find(({ id }) => id === clip);
		const cells = animation?.frames.map(({ cell }) => cell);
		if (!cells?.length) return items;
		const { filtered } = presentationOutfit(
			available,
			items,
			clip,
			direction,
			cells[0],
			cells,
			false
		);
		outfits.set(key, filtered);
		return filtered;
	};
	return { project, outfit };
}

export function renderPresentation(
	a: PresentationAvailability,
	items: Preset['items'],
	presentation: Presentation,
	cell = presentation.cell,
	fitFrame?: (items: Preset['items'], cells: readonly number[]) => Frame,
	lower?: { pose: Presentation; cell: number; waist: number },
	/** Held items draw their stowed look, or hide without one (the runtime's shownItems rule). */
	stowed = false
): RenderedPresentation {
	const frame = bakedFrame(a.project.manifest);
	const result: RenderedPresentation = {
		image: null,
		frame,
		hiddenItems: [],
		issue: null,
		issueKey: null,
		loading: null,
		loadingItems: []
	};
	if (presentation.kind === 'unavailable' || !presentation.direction) return result;
	const direction = presentation.direction,
		clip = presentation.clip!;
	const cells =
		presentation.kind === 'animation' ? drawnCells(presentation.sequence!) : [presentation.cell];
	const drawn = drawnCell(presentation.sequence, cell);
	const actualCell = cells.includes(drawn.cell) ? drawn.cell : cells[0];
	const { project, complete, selection, worn, filtered, stowHidden } = presentationOutfit(
		a,
		items,
		clip,
		direction,
		actualCell,
		cells,
		stowed,
		result
	);
	const m = project.manifest,
		loading = result.loadingItems;
	result.loading =
		loading
			.map((entry) => `${entry.name} loading — ${entry.directions.map(directionLabel).join(', ')}`)
			.join(' · ') || null;
	result.frame = fitFrame?.(filtered, cells) ?? frame;
	if (lower?.pose.direction && lower.pose.clip) {
		const walk = { clip: lower.pose.clip, direction: lower.pose.direction, cell: lower.cell };
		const gait = a.fittingAt?.(items, `${walk.clip}/${walk.direction}/${walk.cell}`);
		const gaitItems = gait?.items ?? items;
		// The shared compositor uses a single outfit for both source cells. If the fitting
		// selections differ, only the ordinary action pose can apply its own visibility rules.
		if (
			gaitItems !== selection &&
			(Object.entries(selection).some(([slot, id]) => gaitItems[slot] !== id) ||
				Object.entries(gaitItems).some(([slot, id]) => selection[slot] !== id))
		) {
			result.attackLayered = false;
			result.attackFallback = 'fitting';
		} else {
			const layered = composeLayeredAction(
				heldActionView(project, [walk.clip], [clip], lower.waist, {
					facing: direction,
					worn: worn.map((item) => item.id)
				}),
				filtered,
				walk,
				// The cells this sequence plays: an attack made from the walk's frames plays only a few of them.
				{ clip, direction, cell: actualCell, cells },
				lower.waist,
				result.frame,
				stowed
			);
			result.image = layered.image;
			result.frame = layered.frame;
			result.attackLayered = !!layered.image;
			result.attackFallback = layered.fallback ?? undefined;
		}
	}
	if (!result.image) {
		result.image = composeCell(
			project,
			filtered,
			clip,
			direction,
			actualCell,
			result.frame,
			stowed
		);
		result.composition = { project, items: filtered, cell: actualCell, stowed };
		const breath = presentation.sequence?.breath;
		if (breath && result.image)
			result.image = breathe(result.image, breath.rows, drawn.step, m.rig.pivot.y - result.frame.y);
	}
	if (stowHidden.length) result.stowHidden = stowHidden;
	if (result.hiddenItems.length && !a.loading) {
		// Missing in every view: naming the facing shown would read as if turning brought the items back.
		const everywhere = result.hiddenItems.every((item) =>
			m.rig.directions.every((d) => !complete(item, clip, d.id, cells))
		);
		result.notice = {
			kind: 'hidden-items',
			count: result.hiddenItems.length,
			move: clip,
			direction: everywhere ? undefined : direction
		};
		result.issue = noticeText(result.notice);
		result.issueKey = `items:${clip}:${everywhere ? '' : direction}:${result.hiddenItems
			.map((item) => item.variantOf ?? item.id)
			.sort()
			.join(',')}`;
	}
	return result;
}
