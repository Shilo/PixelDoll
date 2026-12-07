// The selection cast's test mount: each character rides it as on stage while Show mount is on (Mount settings). Kept
// apart from thumbnails.svelte.ts so plain thumbnails do not depend on the Studio's presentation state.
import { makeImg, type Img } from '../../lib/image/png.ts';
import { over } from '../../lib/compose/compose.ts';
import { stableStringify } from '../../lib/image/hash.ts';
import type { BodyFitting } from '../../lib/frames/body-fit-record.ts';
import type { DirectionName, Preset, Project } from '../../lib/store/manifest.ts';
import { characterFacts } from '../model.ts';
import { characterBodySize, previewBounds, standingFrame } from './bounds.ts';
import { splitMountedRider } from './mountLegs.ts';
import { mountPlacement } from './mountPlacement.ts';
import { mountedLayers, placeRider } from './mounts.ts';
import {
	advancePlayback,
	buildPresentation,
	renderPresentation,
	resolveLive
} from './presentation.ts';
import { activeRiderPose, legsKept } from './riderPose.ts';
import { currentLiveClips } from './liveViews.ts';
import { experience } from './state.svelte.ts';
import { stills, type CharacterStill, type MountedVariant } from './thumbnails.svelte.ts';

/** The mount settings a character's cast still rides with, or '' while the mount is hidden. */
export function mountKey(id: string) {
	return experience.testMount
		? JSON.stringify([
				experience.mountLegs,
				experience.ridingPoses[id] ?? '',
				experience.liveRoles[id]?.idle ?? ''
			])
		: '';
}

const mountedRenders = new WeakMap<
	Project,
	{ key: string; bodyFitting?: BodyFitting; still: CharacterStill | null }
>();
/** One mounted frame: the rider placed and leg-cut exactly as on stage, on the test mount's first gait frame, in the pose
 *  Top-down and Side-scroller ride in (its Riding pose, else Ride, Riding, Idle or Standing). `ground` is the standing
 *  ground in the image. `facing` asks for a travel facing (default: the character's default facing); `direction` is the
 *  facing the rider is drawn in. A string is why the mount cannot carry it there; null when nothing could be drawn. */
export function mountedRider(
	id: string,
	project: Project,
	items: Preset['items'],
	{ bodyFitting, facing }: { bodyFitting?: BodyFitting; facing?: DirectionName } = {}
):
	| { image: Img; ground: { x: number; y: number }; clip: string; direction: DirectionName }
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
	const place = mountPlacement(project, p.intendedDirection, p, previewBounds(project));
	if (place && !place.view) return place.failure.reason;
	if (!place?.view || !p.clip || !p.direction) return null;
	const cell = advancePlayback(p, undefined, 0).cell;
	const result = renderPresentation(assets, items, p, cell);
	if (!result.image) return null;
	const legs = legsKept(project.manifest, p.clip) ? 'none' : experience.mountLegs;
	const rider = splitMountedRider(
		project,
		result.image,
		result.frame,
		p.clip,
		p.direction,
		result.composition,
		legs
	);
	const pose = place.view.frames[0];
	const at = placeRider(place.ground, place.contact, pose);
	const l = Math.min(at.mount.x, at.rider.x),
		t = Math.min(at.mount.y, at.rider.y);
	const image = makeImg(
		Math.max(at.mount.x + pose.back.w, at.rider.x + rider.image.w) - l,
		Math.max(at.mount.y + pose.back.h, at.rider.y + rider.image.h) - t
	);
	for (const layer of mountedLayers(pose, at, rider.image, rider.behind))
		over(image, layer.image, layer.x - l, layer.y - t);
	return {
		image,
		ground: { x: place.ground.x - l, y: place.ground.y - t },
		clip: p.clip,
		direction: p.direction
	};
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
	const cacheKey = stableStringify([revision, items, mountKey(id)]);
	const cached = mountedRenders.get(project);
	if (cached?.key === cacheKey && cached.bodyFitting === bodyFitting) return cached.still;
	const rider = mountedRider(id, project, items, { bodyFitting });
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

/** What the selection cast shows: the mounted still while the mount shows and it is drawn, else the plain one. */
export function castStill(
	id: string,
	entry: (CharacterStill & MountedVariant) | undefined = stills.get(id)
): CharacterStill | undefined {
	const key = mountKey(id);
	return (key && entry?.mount?.key === key && entry.mount.still) || entry;
}
