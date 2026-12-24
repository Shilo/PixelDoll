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
	automaticClip,
	chosenClip,
	clipWords,
	liveClips,
	namesAction,
	NO_FLIGHT
} from './liveRoles.ts';
import type { LiveRoleChoices } from '../../lib/store/playChoices.ts';
import { BREATHING } from '../../lib/rig/derivedClips.ts';
import type { MountFrame, MountView, MountViewResult } from './mounts.ts';
import { directionInfo, nearestDirection, type Vector } from './movement.ts';
import {
	actionSequence,
	buildPresentation,
	holdsItem,
	renderPresentation,
	resolveLive,
	resolvePreview,
	withDerivedClips,
	type BodySequence,
	type Presentation,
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
	/** Its own Attack, as picked when the swing started (mountAttack): it plays out while the gait keeps the speed. */
	attack?: BodySequence;
	travel?: {
		velocity: Vector;
		previous?: Presentation;
		previousMountId?: string;
		facing?: DirectionName;
		side?: boolean;
	};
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
const flies = (clip: RigAnimation) => clipWords(clip).some(matches(FLY_WORDS));

/**
 * The clips a mount plays on the ground and in the air. Ground clips are its ordinary Idle and Walk (liveRoles.ts) chosen
 * among clips that do not fly. Air clips are those that name flight: the mount flies with one that does not name
 * hovering or idling, and plays it hovering in place too, so it flaps at all times; a hover clip covers facings the
 * flight lacks, or flies when there is no other. A clip that also names an attack or jump is neither: a wing attack is no
 * way to travel. Its Fly choice (Play mode) picks the clip it flies with, whatever its name; NO_FLIGHT keeps it on the
 * ground. Null `air` means it has no flight animation, so it does not fly while ridden.
 * `fly` is what it flies with on foot, tried in order per facing: its flight clips, then Idle, then Standing, so any
 * character can fly. Null means NO_FLIGHT.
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
					(clip.id !== DEFAULT_MOVE && flies(clip) && !namesAction(clipWords(clip)))
			);
	const ground = liveClips(
		animations.filter(
			(clip) =>
				grounded ||
				clip.id === chosen ||
				!flies(clip) ||
				namesAction(clipWords(clip)) ||
				([roles?.idle, roles?.walk, roles?.run, roles?.jump] as const).includes(clip.id)
		),
		roles
	);
	// A mount stands still under its rider: a breath would move its back but not the rider.
	ground.idle = ground.idle.filter((clip) => clip !== BREATHING);
	const hovers = (clip: RigAnimation) =>
		clip.id !== chosen && clipWords(clip).some(matches(HOVER_WORDS));
	const picked = air.find((clip) => clip.id === chosen);
	const hover = air.find(hovers) ?? picked ?? air[0];
	const fly = picked ?? air.find((clip) => clip !== hover && clip.kind !== 'state') ?? hover;
	// Flight is one clip, still or moving, so the mount never stops flapping; the hover clip covers facings it lacks.
	const flight = hover && fly ? [fly.id, hover.id] : [];
	return {
		ground,
		air: flight.length ? { idle: flight, walk: flight } : null,
		fly: grounded ? null : [...new Set([...flight, ...ground.idle])]
	};
}
/** A character's Fly choice as it applies: NO_FLIGHT, a saved clip (Standing too: flying upright is a choice), or
 *  undefined for Automatic, which a trashed choice falls back to. */
export const flightChoice = (animations: readonly RigAnimation[], roles?: LiveRoleChoices) =>
	roles?.fly === NO_FLIGHT ? NO_FLIGHT : chosenClip(animations, roles, 'fly');
/** The flight clip Automatic finds, or undefined when no clip shows flight: on foot it then flies in Idle. */
export const automaticFlight = (animations: readonly RigAnimation[], roles?: LiveRoleChoices) =>
	mountClips(animations, { ...roles, fly: undefined }).air?.walk[0];
/** The clip a character flies with on foot, or undefined for NO_FLIGHT. */
export const footFlight = (animations: readonly RigAnimation[], roles?: LiveRoleChoices) =>
	mountClips(animations, roles).fly?.find((id) => animations.some((clip) => clip.id === id));
export const mountCanFly = (project: Project | undefined, roles?: LiveRoleChoices) =>
	!!project && !!mountClips(project.manifest.rig.animations, roles).air;
/** The Attack a mount can use for its rider: its own chosen or named one. A walk made into an attack does not count, or
 *  every mount would offer one. */
export const mountAttackClip = (animations: readonly RigAnimation[], roles?: LiveRoleChoices) =>
	chosenClip(animations, roles, 'attack') ?? automaticClip(animations, 'attack');

/** What carries the rider: the item in the Saddle category an animal starts with (animalSlots), else the first in a category
 *  or with a name or prompt that says so. Saddlebags hang beside the rider. */
const SEAT_WORDS = ['saddle', 'saddles', 'seat*', 'howdah*', 'pillion*'];
export function saddleItem(project: Project, items: Preset['items']) {
	const m = project.manifest;
	const saddle = m.items.find((entry) => entry.id === items.saddle);
	if (saddle) return saddle;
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
/** flightLift of this character, flying itself or as a mount. */
export const characterFlightLift = (project: Project) =>
	flightLift(characterBodySize(project)?.h ?? project.manifest.rig.cell.h);

const views = new WeakMap<Project, Map<string, MountViewResult>>();
const availability = new WeakMap<Project, PresentationAvailability>();
const backHeights = new WeakMap<Project, Map<string, ReturnType<typeof backSeat>>>();
const poseKey = (p: Presentation) => [p.sequence?.derived ?? p.clip, p.kind, p.direction, p.cell];
const isSide = (direction: DirectionName | null) => direction === 'east' || direction === 'west';

function mountAssets(mount: MountCharacter) {
	let assets = availability.get(mount.project);
	if (!assets)
		availability.set(
			mount.project,
			(assets = buildPresentation(mount.project, { bodyFitting: mount.bodyFitting }))
		);
	return assets;
}

/** The mount turned toward `direction` in these clips, or by its live travel (`input`). */
function mountPose(
	mount: MountCharacter,
	assets: PresentationAvailability,
	clips: { idle: string[]; walk: string[] },
	direction: DirectionName,
	moves: boolean,
	input?: MountMotion['travel']
) {
	const vector = directionInfo(direction)?.vector;
	const previous =
		input?.previousMountId === undefined || input.previousMountId === mount.id
			? input?.previous
			: undefined;
	const projected = vector && nearestDirection(assets.directions, vector);
	let defaultDirection: DirectionName | undefined = moves ? direction : (projected ?? direction);
	if (input)
		defaultDirection = !previous
			? (projected ?? direction)
			: input.side
				? (nearestDirection(assets.directions, { x: 1, y: 0 }, input.facing) ?? undefined)
				: input.facing;
	return resolveLive(assets, {
		velocity: input?.velocity ?? ((moves && vector) || { x: 0, y: 0 }),
		previous,
		defaultDirection,
		clips,
		items: mount.items
	});
}

/** How the mount travels now, under any Attack or Jump: its gait or flight, and the clips that came from. */
function mountGait(
	mount: MountCharacter,
	assets: PresentationAvailability,
	clips: ReturnType<typeof mountClips>,
	facing: DirectionName,
	{ moving, flying, sprinting = false, travel }: MountMotion
) {
	const air = flying ? clips.air : null;
	const ground = {
		idle: clips.ground.idle,
		walk: sprinting ? clips.ground.run : clips.ground.walk
	};
	// Flight plays one clip still or moving, so it resolves its facing as travelling either way: stopping never turns a
	// flying mount to another clip or facing.
	const gait = mountPose(mount, assets, air ?? ground, facing, !!air || moving, travel);
	// Flight clips with no playable art toward this facing: it hovers there in Idle or Standing, as a character on foot
	// does, so turning never drops it. Exports skip these (mountExport.ts): the flight art is not there.
	if (air && (gait.kind !== 'animation' || ![...air.idle, ...air.walk].includes(gait.clip ?? ''))) {
		const hover = { idle: clips.ground.idle, walk: clips.ground.idle };
		return {
			air,
			ground,
			gaits: hover,
			standIn: true,
			gait: mountPose(mount, assets, hover, facing, true, travel)
		};
	}
	return { air, ground, gaits: air ?? ground, standIn: false, gait };
}

/** The Attack a mount starts now: toward the way it faces, in the art it has there (its Attack, else one made from its
 *  Run or Walk). No `sequence` when that facing has none. */
export function mountAttack(
	mount: MountCharacter,
	facing: DirectionName,
	motion: MountMotion
): { facing: DirectionName | null; sequence?: BodySequence } {
	const clips = mountClips(mount.project.manifest.rig.animations, mount.roles);
	const assets = withDerivedClips(mountAssets(mount), clips.ground);
	const { direction } = mountGait(mount, assets, clips, facing, motion).gait;
	return { facing: direction, sequence: actionSequence(assets, clips.ground.attack, direction) };
}

/** Whether the mount can still draw a swing it started: another tab may remove its frames meanwhile. */
export const canFinishAttack = (
	mount: MountCharacter,
	{ clip, derived, direction }: BodySequence
) =>
	!!withDerivedClips(
		mountAssets(mount),
		mountClips(mount.project.manifest.rig.animations, mount.roles).ground
	)
		.animations.get(derived ?? clip)
		?.has(direction);

/**
 * The mount's view while carrying a rider toward `facing`: its Walk while moving, Idle while still, or its flight clips
 * while flying, each turned to the nearest facing it has art for. Frames keep the character's own pixel size.
 */
export function characterMountView(
	mount: MountCharacter,
	facing: DirectionName,
	motion: MountMotion
): MountViewResult {
	const { moving, jumping = false, attack: swing, travel } = motion;
	let assets = mountAssets(mount);
	const clips = mountClips(mount.project.manifest.rig.animations, mount.roles);
	if (jumping || swing) assets = withDerivedClips(assets, clips.ground);
	const walk = clips.ground.walk[0];
	const { air, ground, gaits, standIn, gait } = mountGait(mount, assets, clips, facing, motion);
	// An attack plays over a jump, and in flight too; a jump in flight keeps flapping.
	const leap =
		!swing && jumping && !air
			? actionSequence(assets, clips.ground.jump, gait.direction)
			: undefined;
	const action = swing ?? leap;
	const p = action
		? resolvePreview(assets, {
				clip: action.derived ?? action.clip,
				direction: action.direction
			})
		: gait;
	if (p.kind === 'unavailable' || !p.direction || !p.clip)
		return { ok: false, reason: `${mount.name} has no artwork to ride`, missingView: true };
	// An Attack is drawn standing, so in flight too the rider's seat is measured from the standing back.
	const seated = swing ? ground : gaits;
	const stood = air && !swing ? p : mountPose(mount, assets, seated, p.direction, false);
	const profile = isSide(p.direction)
		? undefined
		: mountPose(mount, assets, seated, 'east', !!air && !swing);
	const stowed = !!motion.stowed && holdsItem(mount.project.manifest, mount.items);
	let cache = views.get(mount.project);
	if (!cache) views.set(mount.project, (cache = new Map()));
	const key = stableStringify([
		mount.items,
		stowed,
		!!air,
		standIn,
		!!swing,
		!!leap,
		poseKey(p),
		poseKey(stood),
		profile && poseKey(profile)
	]);
	const cached = cache.get(key);
	const art =
		cached ??
		buildView(mount, assets, p, stood, profile, {
			air: !!air,
			standIn,
			attacking: !!swing,
			jumping: !!leap,
			stowed
		});
	if (!cached) cache.set(key, art);
	if (!art.ok) return art;
	const travelPace = !air && gait.moving && gait.kind === 'animation' && gait.clip === walk;
	if (!travel && art.view.moving === (!!air || moving) && art.view.travelPace === travelPace)
		return art;
	return {
		ok: true,
		view: {
			...art.view,
			moving: !!air || moving,
			travelPace,
			...(travel && { gait, mountId: mount.id })
		}
	};
}

function buildView(
	mount: MountCharacter,
	assets: PresentationAvailability,
	p: Presentation,
	stood: Presentation,
	profile: Presentation | undefined,
	{
		air,
		standIn,
		attacking,
		jumping,
		stowed
	}: Record<'air' | 'standIn' | 'attacking' | 'jumping' | 'stowed', boolean>
): MountViewResult {
	const timelineOf = (of: typeof p) => of.sequence?.frames ?? [{ cell: of.cell, ms: 1000 }];
	// The body alone: a held spear or a raised hat must not move the seat.
	const { rig, items } = assets.project.manifest;
	const base = items.find(({ id }) => id === rig.baseItem);
	const bodyOnly = base ? { [base.slot]: base.id } : mount.items;
	const bareMount = Object.values(mount.items).every((id) => !id || id === base?.id);
	let backsByPose = backHeights.get(mount.project);
	if (!backsByPose) backHeights.set(mount.project, (backsByPose = new Map()));
	const backOf = (of: typeof p) => {
		const key = stableStringify(poseKey(of));
		const known = backsByPose.get(key);
		if (known !== undefined) return known;
		const backs = timelineOf(of).flatMap(({ cell }) => {
			const { image, frame } = renderPresentation(assets, bodyOnly, of, cell);
			return (image && backSeat(image, frame.x)) ?? [];
		});
		const back = backs.length
			? { x: backs[0].x, height: median(backs.map(({ height }) => height)) }
			: null;
		backsByPose.set(key, back);
		return back;
	};
	// A walk keeps the standing back height, so a head or tail crossing the back never lifts the rider.
	const back = backOf(stood.direction === p.direction ? stood : p);
	if (!back)
		return { ok: false, reason: `${mount.name} has no artwork to ride`, missingView: true };
	// Seen from the front or behind, the head hides the back. The side view shows how high it really is.
	const side = profile && isSide(profile.direction) ? backOf(profile) : null;
	const height = Math.min(back.height, Math.round((side?.height ?? Infinity) * AXIAL_BACK));
	const saddle = saddleItem(mount.project, mount.items);
	const bare = saddle ? { ...mount.items, [saddle.slot]: null } : null;
	const frames: MountFrame[] = [],
		stowHidden = new Set<Item>(),
		hiddenItems = new Set<Item>();
	const lift = air ? characterFlightLift(mount.project) : 0;
	const inFront = mountInFront(p.direction!);
	let empty: Img | undefined;
	// Every timeline entry keeps its place, even an empty one: games step these frames with the mount's clip.
	for (const { cell, ms } of timelineOf(p)) {
		const held = renderPresentation(assets, mount.items, p, cell);
		const drawn = stowed
			? renderPresentation(assets, mount.items, p, cell, undefined, undefined, true)
			: held;
		for (const item of drawn.stowHidden ?? []) stowHidden.add(item);
		for (const item of drawn.hiddenItems) hiddenItems.add(item);
		const image = drawn.image ?? makeImg(drawn.frame.w, drawn.frame.h);
		const without = bare && renderPresentation(assets, bare, p, cell).image;
		const body = bareMount ? held.image : renderPresentation(assets, bodyOnly, p, cell).image;
		// A crouch or a lunge lowers the rider with the back; a raised head never lifts them.
		const actionBack = (jumping || attacking) && body && backSeat(body, drawn.frame.x);
		const onBack = {
			x: back.x,
			y:
				((body && lowestRow(body)) ?? drawn.frame.y) -
				(actionBack ? Math.min(height, actionBack.height) : height)
		};
		// Measured with the gear in hand, so Stow never moves the rider.
		const saddled = without && held.image && saddleSeat(addedPixels(held.image, without));
		// From the front only a chest strap may show, which must not sink the rider behind the mount.
		const seat: Point = saddled
			? { x: saddled.x, y: inFront ? Math.min(saddled.y, onBack.y) : saddled.y }
			: onBack;
		if (!empty || empty.w !== image.w || empty.h !== image.h) empty = makeImg(image.w, image.h);
		frames.push({
			back: inFront ? empty : image,
			front: inFront ? image : empty,
			ground: { x: drawn.frame.x, y: drawn.frame.y + lift },
			seat,
			ms: Math.max(1, ms)
		});
	}
	const view: MountView = {
		direction: p.direction!,
		frames,
		clip: p.sequence?.derived ?? p.clip!,
		moving: !!air || p.moving,
		jumping,
		...(attacking && { attacking }),
		...(standIn && { standIn }),
		travelPace: false,
		...(p.kind === 'still' && { cell: p.cell }),
		...(stowHidden.size && { stowHidden: [...stowHidden] }),
		...(hiddenItems.size && { hiddenItems: [...hiddenItems] }),
		lift
	};
	return { ok: true, view };
}
