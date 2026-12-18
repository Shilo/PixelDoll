// Where a presented rider sits on the test mount, shared by the stage and the Mount settings preview.
import { bakedFrame, type Frame } from '../../lib/compose/compose.ts';
import { mountSeatOffset, reviewedSeatPoint } from '../../lib/rig/riderSeat.ts';
import type { MountSeatOffset } from '../../lib/rig/rig.ts';
import type { DirectionName, Project } from '../../lib/store/manifest.ts';
import { humanoidBody } from '../movePricing.ts';
import { paintedFrame, type previewBounds } from './bounds.ts';
import { characterMountView, mountCanFly, type MountMotion } from './characterMount.ts';
import {
	mountView,
	riderContact,
	TEST_MOUNT,
	type MountView,
	type MountViewResult
} from './mounts.ts';
import { mountMotion, resolveMount, type MountResolution } from './mountSource.ts';
import type { Presentation } from './presentation.ts';

/** The same adjusted saddle is used for the marker, rider, bounds and selection thumbnails. */
export function offsetMountSeat(view: MountView, { x, y }: MountSeatOffset): MountView {
	if (!x && !y) return view;
	return {
		...view,
		frames: view.frames.map((frame) => ({
			...frame,
			seat: { x: frame.seat.x + x, y: frame.seat.y + y }
		}))
	};
}

type Point = { x: number; y: number };
/** A placement's points in the pixels of the rider image drawn in `frame` (RenderedPresentation.frame): both share the
 *  pivot, so only the frames' origins differ. */
export function placementIn<
	P extends { frame: Pick<Frame, 'x' | 'y'>; ground: Point; riderGround: Point; contact: Point }
>(place: P, frame: Pick<Frame, 'x' | 'y'>): P {
	const x = frame.x - place.frame.x,
		y = frame.y - place.frame.y;
	if (!x && !y) return place;
	const moved = <T extends Point>(point: T): T => ({ ...point, x: point.x + x, y: point.y + y });
	return {
		...place,
		frame,
		ground: moved(place.ground),
		riderGround: moved(place.riderGround),
		contact: moved(place.contact)
	};
}

/** Why a mount does not show: the linked character was deleted or could not be read, or none is linked by a character the
 *  test saddle, sized for a humanoid, does not fit. The Studio localizes these; agents read them as they are. */
export const MOUNT_MISSING_REASON = 'The linked mount is no longer available';
export const MOUNT_UNREADABLE_REASON = 'The linked mount could not be read';
export const MOUNT_NEEDED_REASON =
	'The test saddle does not fit this character. Choose a character to ride';
/** Whether the test saddle fits: a four-legged character rides only a character it links. */
export const fitsTestSaddle = (project: Project) => humanoidBody(project.manifest.rig);

/**
 * The mount view, the rider's standing ground and seat contact, or why the mount is hidden. The points are pixels of an
 * image framed by `frame`, the character's own frame. A drawn image can have another one (a stowed look's larger canvas),
 * so a host that draws moves them with placementIn first.
 */
export function mountPlacement(
	project: Project,
	mountFacing: DirectionName | null,
	p: Presentation,
	/** previewBounds(project), which callers already hold. */
	grounding: ReturnType<typeof previewBounds> | null,
	/** A Mount settings draft also supplies zero when previewing Automatic. */
	offset?: MountSeatOffset,
	/** A linked character walks while the rider moves, and always in Preview, like the test saddle's gait. */
	motion: MountMotion = mountMotion(p.moving),
	/** A mount already loaded for this drawing (mountLink.svelte.ts loadedMount). */
	source: MountResolution = resolveMount(project)
) {
	if (!mountFacing || p.kind === 'unavailable' || !p.direction || !p.clip) return null;
	const frame = bakedFrame(project.manifest),
		body = grounding?.body ?? paintedFrame(project, {});
	const mount = grounding?.facings.get(mountFacing);
	const rider = grounding?.facings.get(p.direction);

	if (source.kind === 'loading') return null;
	const unavailable =
		source.kind === 'missing'
			? MOUNT_MISSING_REASON
			: source.kind === 'unreadable'
				? MOUNT_UNREADABLE_REASON
				: source.kind === 'saddle' && !fitsTestSaddle(project)
					? MOUNT_NEEDED_REASON
					: null;
	const result: MountViewResult =
		source.kind === 'character'
			? characterMountView(source.mount, mountFacing, {
					...motion,
					flying: motion.flying && mountCanFly(source.mount.project)
				})
			: unavailable
				? { ok: false, reason: unavailable, missingView: false }
				: mountView(TEST_MOUNT, mountFacing, mount?.standingHeight ?? body.h);
	if (!result.ok) return { view: null, failure: result, direction: mountFacing } as const;
	const ground = { x: frame.x + (mount?.x ?? 0), y: frame.y + (mount?.y ?? 0) };
	const riderGround = { x: frame.x + (rider?.x ?? 0), y: frame.y + (rider?.y ?? 0) };
	const cell = p.kind === 'animation' ? (p.sequence?.frames[0]?.cell ?? p.cell) : p.cell;
	const { rig } = project.manifest;
	const clip = rig.animations.find(({ id }) => id === p.clip);
	const saved = cell === 0 && reviewedSeatPoint(project.manifest, clip, p.direction);
	const point = saved && project.images.has(saved.body) ? saved : null;
	const contact = point
		? {
				x: frame.x + point.x - rig.pivot.x,
				y: frame.y + point.y - rig.pivot.y,
				source: 'reviewed' as const
			}
		: riderContact(
				project.manifest.rig,
				frame,
				p.clip,
				p.direction,
				cell,
				riderGround,
				rider?.standingHeight ?? body.h
			);
	return {
		frame,
		view: offsetMountSeat(result.view, offset ?? mountSeatOffset(rig, mountFacing)),
		ground,
		riderGround,
		contact
	} as const;
}
