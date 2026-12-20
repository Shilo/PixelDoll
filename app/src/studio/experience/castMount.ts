// The selection cast's mount and Stow: each character rides the mount as on stage while Show mount is on (Mount
// settings, F) and puts held items away while Stow is on (R). Kept apart from thumbnails.svelte.ts so plain thumbnails
// do not depend on the Studio's presentation state.
import { makeImg, type Img } from '../../lib/image/png.ts';
import { over } from '../../lib/compose/compose.ts';
import { stableStringify } from '../../lib/image/hash.ts';
import type { BodyFitting } from '../../lib/frames/body-fit-record.ts';
import { ridesMount } from '../../lib/rig/mount-link.ts';
import type { DirectionName, Preset, Project } from '../../lib/store/manifest.ts';
import { characterFacts } from '../model.ts';
import { characterBodySize, previewBounds, standingFrame } from './bounds.ts';
import { splitMountedRider } from './mountLegs.ts';
import { mountPlacement, placementIn } from './mountPlacement.ts';
import { mountLoads, mountMotion, resolveMount, type MountResolution } from './mountSource.ts';
import { mountedLayers, placeRider, type MountView } from './mounts.ts';
import {
	advancePlayback,
	buildPresentation,
	holdsItem,
	renderPresentation,
	resolveLive,
	type RenderedPresentation
} from './presentation.ts';
import { activeRiderPose, legsKept } from './riderPose.ts';
import { currentLiveClips } from './liveViews.ts';
import { experience } from './state.svelte.ts';
import {
	characterStill,
	stills,
	type CharacterStill,
	type CastVariant
} from './thumbnails.svelte.ts';

/** The settings a character's cast still is drawn with beyond the plain still: the mount's while it shows (with linked
 *  mounts' loads), and Stow; '' while neither is on. */
export function castKey(id: string) {
	const mount = experience.mountShown && [
		experience.mountLegs,
		experience.flying,
		experience.ridingPoses[id] ?? '',
		experience.liveRoles[id]?.idle ?? '',
		mountLoads()
	];
	return mount || experience.stowed ? JSON.stringify([mount, experience.stowed]) : '';
}

/** Whether Stow has anything to put away: a held item on the character or, while it is mounted, on the mount. */
export function pairHoldsItem(project: Project, items: Preset['items']) {
	if (holdsItem(project.manifest, items)) return true;
	if (!experience.mountShown || !ridesMount(project.manifest.rig.mount)) return false;
	const source = resolveMount(project);
	return (
		source.kind === 'character' && holdsItem(source.mount.project.manifest, source.mount.items)
	);
}

const mountedRenders = new WeakMap<
	Project,
	{ key: string; bodyFitting?: BodyFitting; still: CharacterStill | null }
>();
/** One mounted frame: the rider placed and leg-cut exactly as on stage, on the mount's first gait frame, in the pose
 *  Top-down and Side-scroller ride in (its Riding pose, else Ride, Riding, Idle or Standing). `ground` is the standing
 *  ground in the image. `facing` asks for a travel facing (default: the character's default facing); `direction` is the
 *  facing the rider is drawn in. A string is why the mount cannot carry it there; null when nothing could be drawn. */
export function mountedRider(
	id: string,
	project: Project,
	items: Preset['items'],
	{
		bodyFitting,
		facing,
		stowed = false,
		mount
	}: {
		bodyFitting?: BodyFitting;
		facing?: DirectionName;
		stowed?: boolean;
		/** The linked mount already loaded for this drawing. */
		mount?: MountResolution;
	} = {}
):
	| {
			image: Img;
			ground: { x: number; y: number };
			clip: string;
			direction: DirectionName;
			/** Items of the mount, not the rider, that `stowed` hides. */
			mountStowHidden: string[];
	  }
	| string
	| null {
	const assets = buildPresentation(project, { bodyFitting });
	const p = resolveLive(assets, {
		velocity: { x: 0, y: 0 },
		riding: true,
		defaultDirection: facing,
		riderPose: activeRiderPose(id, project.manifest),
		items,
		clips: currentLiveClips(id, project.manifest.rig.animations)
	});
	const place = mountPlacement(
		project,
		p.intendedDirection,
		p,
		previewBounds(project),
		undefined,
		{ ...mountMotion(p.moving), stowed },
		mount
	);
	if (place && !place.view) return place.failure.reason;
	if (!place?.view || !p.clip || !p.direction) return null;
	const cell = advancePlayback(p, undefined, 0).cell;
	const result = renderPresentation(assets, items, p, cell, undefined, undefined, stowed);
	if (!result.image) return null;
	return {
		...rideImage(project, place, result, result.image, p.clip, p.direction, 0),
		clip: p.clip,
		direction: p.direction,
		mountStowHidden: (place.view.stowHidden ?? []).map(({ id }) => id)
	};
}

/** The rider drawn as `image` (result's) on the mount at gait frame `pose`, leg-cut and layered as on stage.
 *  `ground` is the standing ground in the image. */
export function rideImage(
	project: Project,
	placed: Extract<NonNullable<ReturnType<typeof mountPlacement>>, { view: MountView }>,
	result: RenderedPresentation,
	image: Img,
	clip: string,
	direction: DirectionName,
	pose: number
) {
	const place = placementIn(placed, result.frame);
	const legs = legsKept(project.manifest, clip) ? 'none' : experience.mountLegs;
	const rider = splitMountedRider(
		project,
		image,
		result.frame,
		clip,
		direction,
		result.composition,
		legs
	);
	const frame = place.view.frames[pose];
	const at = placeRider(place.ground, place.contact, frame);
	const l = Math.min(at.mount.x, at.rider.x),
		t = Math.min(at.mount.y, at.rider.y);
	const out = makeImg(
		Math.max(at.mount.x + frame.back.w, at.rider.x + rider.image.w) - l,
		Math.max(at.mount.y + frame.back.h, at.rider.y + rider.image.h) - t
	);
	for (const layer of mountedLayers(frame, at, rider.image, rider.behind))
		over(out, layer.image, layer.x - l, layer.y - t);
	return { image: out, ground: { x: place.ground.x - l, y: place.ground.y - t } };
}

/**
 * The character in its default facing as mountedRider draws it, for the selection cast. The body stays the standing body,
 * so the cast keeps every character's size; the frame moves the ground to the mount's feet. Null when the mount cannot
 * carry this character (Preview hides it then too).
 */
export function mountedStill(
	id: string,
	project: Project,
	items: Preset['items'],
	revision = 0,
	bodyFitting?: BodyFitting
): CharacterStill | null {
	const cacheKey = stableStringify([revision, items, castKey(id)]);
	const cached = mountedRenders.get(project);
	if (cached?.key === cacheKey && cached.bodyFitting === bodyFitting) return cached.still;
	const rider = mountedRider(id, project, items, { bodyFitting, stowed: experience.stowed });
	let still: CharacterStill | null = null;
	if (rider && typeof rider !== 'string') {
		const { image, ground } = rider;
		const body = standingFrame(project, rider.direction);
		still = {
			image,
			frame: {
				w: image.w,
				h: image.h,
				x: ground.x - body.w / 2 + body.x,
				y: ground.y - body.h + body.y
			},
			body,
			bodySize: characterBodySize(project),
			facts: characterFacts(project.manifest)
		};
	}
	mountedRenders.set(project, { key: cacheKey, bodyFitting, still });
	return still;
}

/** The cast's variant for castKey's settings: mounted while the mount shows and can carry the character, stowed while
 *  Stow is on and it holds an item (on the mount too); null where it looks plain. */
export function castVariant(
	id: string,
	project: Project,
	items: Preset['items'],
	revision = 0,
	bodyFitting?: BodyFitting
): Omit<NonNullable<CastVariant['cast']>, 'key'> {
	const stowed = experience.stowed && holdsItem(project.manifest, items);
	// A character that rides nothing shows on foot, as on stage.
	const mounted =
		experience.mountShown &&
		ridesMount(project.manifest.rig.mount) &&
		mountedStill(id, project, items, revision, bodyFitting);
	if (mounted)
		return {
			still: mounted,
			mounted: true,
			stowed: experience.stowed && pairHoldsItem(project, items)
		};
	return stowed
		? { still: characterStill(project, items, revision, bodyFitting, true), stowed }
		: { still: null };
}

/** The cast's variant drawn with the settings now, if any. */
export function castLook(id: string, entry: CastVariant | undefined = stills.get(id)) {
	const key = castKey(id);
	return key && entry?.cast?.key === key && entry.cast.still ? entry.cast : undefined;
}

/** What the selection cast shows: its variant while the mount shows or Stow is on and it is drawn, else the plain one. */
export function castStill(
	id: string,
	entry: (CharacterStill & CastVariant) | undefined = stills.get(id)
): CharacterStill | undefined {
	return castLook(id, entry)?.still ?? entry;
}
