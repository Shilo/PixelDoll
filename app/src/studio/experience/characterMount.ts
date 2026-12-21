// A saved PixelDoll character as a mount (docs/architecture/mount-seating.md#character-mounts). The rider's link names the
// character; this turns that character's own moves, outfit and colors into the MountView every mount host already draws:
// its composed frame is the mount body, its pivot the ground, and its worn Saddle (else the top of its back) the seat.
// Mounts never carry their own mount, so a character may ride itself, and A riding B never meets B riding A.
import { makeImg, type Img } from '../../lib/image/png.ts';
import { moveWords } from '../../lib/rig/clips.ts';
import { DEFAULT_MOVE, type DirectionName } from '../../lib/rig/rig.ts';
import type { Item, Preset, Project, RigAnimation } from '../../lib/store/manifest.ts';
import { stableStringify } from '../../lib/image/hash.ts';
import { characterBodySize } from './bounds.ts';
import {
	chosenClip,
	liveClips,
	namesAction,
	NO_FLIGHT,
	type LiveRoleChoices
} from './liveRoles.ts';
import type { MountFrame, MountView, MountViewResult } from './mounts.ts';
import { directionInfo, nearestDirection } from './movement.ts';
import {
	buildPresentation,
	jumpSequence,
	renderPresentation,
	resolveLive,
	resolvePreview,
	withDerivedClips,
	type PresentationAvailability,
	type PresentationOptions
} from './presentation.ts';

/** A loaded mount: the character as its own Studio shows it (recolored, current outfit). */
export interface MountCharacter {
	id: string;
	name: string;
	project: Project;
	items: Preset['items'];
	/** Its saved body fitting, which its own Studio draws it with. */
	bodyFitting?: PresentationOptions['bodyFitting'];
	/** Its own Play clips (set in its Play settings); absent picks them automatically. */
	roles?: LiveRoleChoices;
}
export interface MountMotion {
	moving: boolean;
	flying: boolean;
	sprinting?: boolean;
	jumping?: boolean;
	/** Its held items are put away, as its rider's are: one Stow choice covers the pair. */
	stowed?: boolean;
}

/** Words that name flight in a clip's ID or name; a trailing * also matches longer words, as in liveRoles.ts. */
const FLY_WORDS = [
	'fly*',
	'flight',
	'flies',
	'hover*',
	'soar*',
	'glid*',
	'flap*',
	'airborne',
	'wing*'
];
const HOVER_WORDS = ['hover*', 'idl*', 'breath*', 'float*'];
const matches = (words: readonly string[]) => (word: string) =>
	words.some((w) => (w.endsWith('*') ? word.startsWith(w.slice(0, -1)) : word === w));
const clipWords = (clip: RigAnimation) => [...moveWords(clip.id), ...moveWords(clip.name ?? '')];
const flies = (clip: RigAnimation) => clipWords(clip).some(matches(FLY_WORDS));

/**
 * The clips a mount plays on the ground and in the air. Ground clips are its ordinary Idle and Walk (liveRoles.ts) chosen
 * among clips that do not fly. Air clips are those that name flight: the mount flies with one that does not name
 * hovering or idling, and plays it hovering in place too, so it flaps at all times; a hover clip covers facings the
 * flight lacks, or flies when there is no other. A clip that also names an attack or jump is neither: a wing attack is no
 * way to travel. Its Fly choice (Play mode) picks the clip it flies with, whatever its name; NO_FLIGHT keeps it on the
 * ground. Null `air` means the character cannot fly.
 */
export function mountClips(animations: readonly RigAnimation[], roles?: LiveRoleChoices) {
	const choice = flightChoice(animations, roles);
	const grounded = choice === NO_FLIGHT;
	const chosen = grounded ? undefined : choice;
	const air = grounded
		? []
		: animations.filter(
				(clip) =>
					clip.id === chosen ||
					(clip.id !== DEFAULT_MOVE && flies(clip) && !clipWords(clip).some(namesAction))
			);
	const ground = liveClips(
		animations.filter(
			(clip) =>
				grounded ||
				clip.id === chosen ||
				!flies(clip) ||
				clipWords(clip).some(namesAction) ||
				([roles?.idle, roles?.walk, roles?.run, roles?.jump] as const).includes(clip.id)
		),
		roles
	);
	const hovers = (clip: RigAnimation) =>
		clip.id !== chosen && clipWords(clip).some(matches(HOVER_WORDS));
	const picked = air.find((clip) => clip.id === chosen);
	const hover = air.find(hovers) ?? picked ?? air[0];
	const fly = picked ?? air.find((clip) => clip !== hover && clip.kind !== 'state') ?? hover;
	return {
		ground,
		// Flight is one clip, still or moving, so the mount never stops flapping; the hover clip covers facings it lacks.
		air: hover && fly ? { idle: [fly.id, hover.id], walk: [fly.id, hover.id] } : null
	};
}
/** A character's Fly choice as it applies: NO_FLIGHT, a saved clip other than Standing (never a way to fly), or undefined
 *  for Automatic, which a trashed choice falls back to. */
export function flightChoice(animations: readonly RigAnimation[], roles?: LiveRoleChoices) {
	if (roles?.fly === NO_FLIGHT) return NO_FLIGHT;
	const clip = chosenClip(animations, roles, 'fly');
	return clip === DEFAULT_MOVE ? undefined : clip;
}
/** The clip a mount flies with when its Fly choice is Automatic, or undefined when Automatic finds none. */
export const automaticFlight = (animations: readonly RigAnimation[], roles?: LiveRoleChoices) =>
	mountClips(animations, { ...roles, fly: undefined }).air?.walk[0];
export const mountCanFly = (project: Project | undefined, roles?: LiveRoleChoices) =>
	!!project && !!mountClips(project.manifest.rig.animations, roles).air;

/** Slots whose items carry the rider: a Saddle-like category or item. */
const SEAT_WORDS = ['saddle*', 'seat*', 'howdah*', 'pillion*'];
export function saddleItem(project: Project, items: Preset['items']) {
	const m = project.manifest;
	for (const [slot, id] of Object.entries(items)) {
		if (!id || id === m.rig.baseItem) continue;
		const item = m.items.find((entry) => entry.id === id);
		const category = m.slots.find((entry) => entry.id === slot);
		const words = [item?.name, item?.prompt, category?.label, slot].flatMap((text) =>
			moveWords(text ?? '')
		);
		if (item && words.some(matches(SEAT_WORDS))) return item;
	}
}

type Point = { x: number; y: number };
const opaque = (image: Img, x: number, y: number) =>
	x >= 0 && y >= 0 && x < image.w && y < image.h && image.data[(y * image.w + x) * 4 + 3] > 0;

/** Pixels where `full` differs from `without`: what the saddle adds to the frame. */
function addedPixels(full: Img, without: Img): Point[] {
	const points: Point[] = [];
	for (let y = 0; y < full.h; y++)
		for (let x = 0; x < full.w; x++) {
			const i = (y * full.w + x) * 4;
			if (!full.data[i + 3]) continue;
			if (
				full.data[i] !== without.data[i] ||
				full.data[i + 1] !== without.data[i + 1] ||
				full.data[i + 2] !== without.data[i + 2] ||
				full.data[i + 3] !== without.data[i + 3]
			)
				points.push({ x, y });
		}
	return points;
}

/** The middle of a saddle's top edge, in pixel-edge coordinates: where a seated rider's hips rest. */
export function saddleSeat(points: readonly Point[]): Point | null {
	if (points.length < 3) return null;
	let left = Infinity,
		right = -Infinity;
	for (const p of points) {
		left = Math.min(left, p.x);
		right = Math.max(right, p.x);
	}
	const center = (left + right + 1) / 2,
		half = Math.max(1, (right - left + 1) / 6);
	const middle = points.filter((p) => Math.abs(p.x + 0.5 - center) <= half);
	const top = Math.min(...(middle.length ? middle : points).map((p) => p.y));
	return { x: Math.round(center), y: top + 1 };
}

/** Without a saddle: how far the top of the back sits above the mount's lowest drawn row, at the pivot column `x` (the
 *  middle of the drawing when nothing is drawn there). The lowest top among the middle columns, so a raised head, wing
 *  tip or tail never counts as the back. */
export function backSeat(image: Img, x: number): { x: number; height: number } | null {
	const bottom = lowestRow(image);
	if (bottom === null) return null;
	let left = Infinity,
		right = -Infinity;
	for (let y = 0; y < image.h; y++)
		for (let column = 0; column < image.w; column++)
			if (opaque(image, column, y)) {
				left = Math.min(left, column);
				right = Math.max(right, column);
			}
	const half = Math.max(1, Math.round((right - left + 1) / 10));
	for (const center of [Math.round(x), Math.round((left + right + 1) / 2)]) {
		let back = -1;
		for (let column = center - half; column <= center + half; column++) {
			let y = 0;
			while (y < image.h && !opaque(image, column, y)) y++;
			if (y < image.h) back = Math.max(back, y);
		}
		if (back >= 0) return { x: center, height: bottom - back - 1 };
	}
	return null;
}
/** The edge below the lowest drawn row. It follows the body as a mount bobs, climbs or flaps. */
function lowestRow(image: Img) {
	for (let i = image.data.length - 1; i >= 0; i -= 4)
		if (image.data[i]) return Math.floor(i / 4 / image.w) + 1;
	return null;
}
/** How much higher the back may sit in the front and rear views than in the side view: those look along it, so its far end
 *  is drawn a little higher. Anything above that is the head. */
const AXIAL_BACK = 1.2;
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

/** Whether the mount draws over its rider: a flat character has no part labels, so in facings toward the viewer its head
 *  and chest hide the rider behind them, and elsewhere the whole mount is behind and only the hidden leg goes under it. */
export const mountInFront = (direction: DirectionName) =>
	(directionInfo(direction)?.vector.y ?? 0) < -0.5;

/** Rows a flying mount rises off its ground: its standing body over three, so the pair reads as airborne. One height for
 *  every facing (characterBodySize), so turning never bobs it, and never its frame, whose empty room varies. */
export const flightLift = (height: number) => Math.max(4, Math.round(height / 3));

const views = new WeakMap<Project, Map<string, MountViewResult>>();
const availability = new WeakMap<Project, PresentationAvailability>();

/**
 * The mount's view while carrying a rider toward `facing`: its Walk while moving, Idle while still, or its flight clips
 * while flying, each turned to the nearest facing it has art for. Frames keep the character's own pixel size.
 */
export function characterMountView(
	mount: MountCharacter,
	facing: DirectionName,
	{ moving, flying, sprinting = false, jumping = false, stowed = false }: MountMotion
): MountViewResult {
	let cache = views.get(mount.project);
	if (!cache) views.set(mount.project, (cache = new Map()));
	const look = [mount.items, facing, stowed, mount.roles ?? null];
	const flightKey = flying ? stableStringify([...look, 'fly']) : undefined;
	const flight = flightKey && cache.get(flightKey);
	if (flight) return flight;
	const key = stableStringify([...look, moving, flying, sprinting && moving, jumping]);
	const cached = cache.get(key);
	if (cached) return cached;
	const result = buildView(mount, facing, {
		moving,
		flying,
		sprinting: sprinting && moving,
		jumping,
		stowed
	});
	cache.set(flightKey && result.ok && result.view.lift ? flightKey : key, result);
	return result;
}

function buildView(
	mount: MountCharacter,
	facing: DirectionName,
	{ moving, flying, sprinting = false, jumping = false, stowed = false }: MountMotion
): MountViewResult {
	let assets = availability.get(mount.project);
	if (!assets)
		availability.set(
			mount.project,
			(assets = buildPresentation(mount.project, { bodyFitting: mount.bodyFitting }))
		);
	const clips = mountClips(mount.project.manifest.rig.animations, mount.roles);
	if (jumping) assets = withDerivedClips(assets, clips.ground);
	let air = flying ? clips.air : null;
	const walk = clips.ground.walk[0];
	const pose = (direction: DirectionName, moves: boolean) => {
		const vector = directionInfo(direction)?.vector;
		return resolveLive(assets, {
			velocity: (moves && vector) || { x: 0, y: 0 },
			defaultDirection:
				vector && !moves ? (nearestDirection(assets.directions, vector) ?? direction) : direction,
			clips: air ?? {
				idle: clips.ground.idle,
				walk: sprinting ? clips.ground.run : clips.ground.walk
			},
			items: mount.items
		});
	};
	// Flight plays one clip still or moving, so it resolves its facing as travelling either way: stopping never turns a
	// flying mount to another clip or facing.
	let p = pose(facing, !!air || moving);
	// A flight clip with no playable art toward this facing falls back to a still (Standing, or one frame of a broken
	// timeline): the mount stays on the ground there instead of hovering in it.
	if (air && (p.kind !== 'animation' || ![...air.idle, ...air.walk].includes(p.clip ?? ''))) {
		air = null;
		p = pose(facing, moving);
	}
	const leap = jumping && !air ? jumpSequence(assets, clips.ground.jump, p.direction) : undefined;
	if (leap)
		p = resolvePreview(assets, { clip: leap.derived ?? leap.clip, direction: leap.direction });
	if (p.kind === 'unavailable' || !p.direction || !p.clip)
		return { ok: false, reason: `${mount.name} has no artwork to ride`, missingView: true };
	const timelineOf = (of: typeof p) => of.sequence?.frames ?? [{ cell: of.cell, ms: 1000 }];
	// The body alone: a held spear or a raised hat must not move the seat.
	const { rig, items } = assets.project.manifest;
	const base = items.find(({ id }) => id === rig.baseItem);
	const bodyOnly = base ? { [base.slot]: base.id } : mount.items;
	const backOf = (of: typeof p) => {
		const backs = timelineOf(of).flatMap(({ cell }) => {
			const { image, frame } = renderPresentation(assets, bodyOnly, of, cell);
			return (image && backSeat(image, frame.x)) ?? [];
		});
		return backs.length
			? { x: backs[0].x, height: median(backs.map(({ height }) => height)) }
			: null;
	};
	// A walk keeps the standing back height, so a head or tail crossing the back never lifts the rider.
	const stood = air ? p : pose(facing, false);
	const back = backOf(stood.direction === p.direction ? stood : p);
	if (!back)
		return { ok: false, reason: `${mount.name} has no artwork to ride`, missingView: true };
	// Seen from the front or behind, the head hides the back. The side view shows how high it really is.
	const isSide = (direction?: DirectionName | null) => direction === 'east' || direction === 'west';
	const profile = pose('east', !!air);
	const side = !isSide(p.direction) && isSide(profile.direction) ? backOf(profile) : null;
	const height = Math.min(back.height, Math.round((side?.height ?? Infinity) * AXIAL_BACK));
	const saddle = saddleItem(mount.project, mount.items);
	const bare = saddle ? { ...mount.items, [saddle.slot]: null } : null;
	const frames: MountFrame[] = [],
		stowHidden = new Set<Item>();
	const lift = air
		? flightLift(characterBodySize(mount.project)?.h ?? mount.project.manifest.rig.cell.h)
		: 0;
	const inFront = mountInFront(p.direction);
	// Every timeline entry keeps its place, even an empty one: games step these frames with the mount's clip.
	for (const { cell, ms } of timelineOf(p)) {
		const held = renderPresentation(assets, mount.items, p, cell);
		const drawn = stowed
			? renderPresentation(assets, mount.items, p, cell, undefined, undefined, true)
			: held;
		for (const item of drawn.stowHidden ?? []) stowHidden.add(item);
		const image = drawn.image ?? makeImg(drawn.frame.w, drawn.frame.h);
		const without = bare && renderPresentation(assets, bare, p, cell).image;
		const body = renderPresentation(assets, bodyOnly, p, cell).image;
		const jumpBack = leap && body && backSeat(body, drawn.frame.x);
		const onBack = {
			x: back.x,
			y:
				((body && lowestRow(body)) ?? drawn.frame.y) -
				(jumpBack ? Math.min(height, jumpBack.height) : height)
		};
		// Measured with the gear in hand, so Stow never moves the rider.
		const saddled = without && held.image && saddleSeat(addedPixels(held.image, without));
		// From the front only a chest strap may show, which must not sink the rider behind the mount.
		const seat: Point = saddled
			? { x: saddled.x, y: inFront ? Math.min(saddled.y, onBack.y) : saddled.y }
			: onBack;
		const none = makeImg(image.w, image.h);
		frames.push({
			back: inFront ? none : image,
			front: inFront ? image : none,
			ground: { x: drawn.frame.x, y: drawn.frame.y + lift },
			seat,
			ms: Math.max(1, ms)
		});
	}
	const view: MountView = {
		direction: p.direction,
		frames,
		clip: leap?.derived ?? p.clip,
		moving: !!air || moving,
		jumping: !!leap,
		travelPace: !leap && !air && moving && p.kind === 'animation' && p.clip === walk,
		...(p.kind === 'still' && { cell: p.cell }),
		...(stowHidden.size && { stowHidden: [...stowHidden] }),
		lift
	};
	return { ok: true, view };
}
