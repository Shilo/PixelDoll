// Where a presented rider sits on its mount, shared by the stage and the Mount settings preview.
import { bakedFrame, type Frame } from '../../lib/compose/compose.ts';
import { mountSeatOffset, reviewedSeatPoint } from '../../lib/rig/riderSeat.ts';
import type { MountSeatOffset } from '../../lib/rig/rig.ts';
import type { DirectionName, Project } from '../../lib/store/manifest.ts';
import { paintedFrame, type previewBounds } from './bounds.ts';
import { characterMountView, type MountMotion } from './characterMount.ts';
import { riderContact, type MountView, type MountViewResult } from './mounts.ts';
import { mountMotion, resolveMount, type MountResolution } from './mountSource.ts';
import type { Presentation } from './presentation.ts';

/** The same adjusted seat is used for the marker, rider, bounds and selection thumbnails. */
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

/** Why a mount does not show: the linked character was deleted or could not be read. The Studio localizes these; agents
 *  read them as they are. */
export const MOUNT_MISSING_REASON = 'The linked mount is no longer available';
export const MOUNT_UNREADABLE_REASON = 'The mount could not be read';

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
	/** The mount walks while the rider moves, and always in Preview. */
	motion: MountMotion = mountMotion(p.moving),
	/** A mount already loaded for this drawing (mountLink.svelte.ts loadedMount). */
	source: MountResolution = resolveMount(project),
	/** Fit checks reuse the same mount art across the rider's poses. */
	prepared?: MountViewResult
) {
	if (!mountFacing || p.kind === 'unavailable' || !p.direction || !p.clip) return null;
	const frame = bakedFrame(project.manifest),
		body = grounding?.body ?? paintedFrame(project, {});
	const mount = grounding?.facings.get(mountFacing);
	const rider = grounding?.facings.get(p.direction);

	// Nothing to draw yet, or nothing to ride at all: the character stands on its own.
	if (source.kind === 'loading' || source.kind === 'none') return null;
	const result: MountViewResult =
		prepared ??
		(source.kind === 'character'
			? characterMountView(source.mount, mountFacing, motion)
			: {
					ok: false,
					reason: source.kind === 'missing' ? MOUNT_MISSING_REASON : MOUNT_UNREADABLE_REASON,
					missingView: false
				});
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
