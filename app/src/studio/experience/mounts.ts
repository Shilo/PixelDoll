// Experimental Studio mount host (docs/research/2026-11-16-mounts/live-trial-plan.md). The Studio acts as the
// host scene: it draws the mount character's art (characterMount.ts) behind and in front of the unchanged,
// canonically composed rider and translates the rider as a whole. Nothing here is exported, saved, or part of the paper-doll runtime.
import { paintedPixels } from './bounds.ts';
import { sampleTimeline } from '../../lib/runtime/timeline.js';
import type { Img } from '../../lib/image/png.ts';
import type { Frame } from '../../lib/compose/compose.ts';
import type { DirectionName, Item, Rig } from '../../lib/store/manifest.ts';
import type { Presentation } from './presentation.ts';

type Point = { x: number; y: number };

/** One sampled mount pose: images share one size and ground point, so ground contact never bobs. */
export interface MountFrame {
	/** Optional mount art behind the rider, such as a far wing. */
	under?: Img;
	/** Mount body that overlaps selected rider leg pixels. */
	back: Img;
	/** Mount art that overlaps the whole rider, such as a pommel or a cockpit wall. */
	front: Img;
	/** Ground contact in the images' pixel-edge coordinates. */
	ground: Point;
	/** Where the rider's contact point sits in this pose, in the images' pixel-edge coordinates. */
	seat: Point;
	ms: number;
}
export interface MountView {
	direction: DirectionName;
	frames: MountFrame[];
	/** A linked character's clip and how far it rises off the ground while flying, for its export (mountExport.ts). */
	clip?: string;
	/** The one cell of `clip` it holds, when it has no moving artwork for this facing. */
	cell?: number;
	lift?: number;
	moving?: boolean;
	jumping?: boolean;
	/** It plays its own Attack. */
	attacking?: boolean;
	/** It flies toward this facing without flight art, hovering in Idle or Standing. Never exported (mountExport.ts). */
	standIn?: boolean;
	travelPace?: boolean;
	/** The current locomotion, even when a Jump or an Attack is drawn over it. */
	gait?: Presentation;
	mountId?: string;
	/** Held items of a linked character that Stow hides here: they have no stowed look for this facing. */
	stowHidden?: Item[];
	/** Items of a linked character with no art for this clip and facing, so they are not drawn. */
	hiddenItems?: Item[];
}
export type MountViewResult =
	{ ok: true; view: MountView } | { ok: false; reason: string; missingView: boolean };

/** The mount's own frame at `elapsedMs` on its own looping timeline, independent of the rider's move. */
export function sampleMountFrame(view: MountView, elapsedMs: number, jumpPhase?: number): number {
	const timeline = view.frames.map((f, cell) => ({ cell, ms: f.ms }));
	if (jumpPhase !== undefined) {
		const duration = view.frames.reduce((sum, frame) => sum + frame.ms, 0);
		elapsedMs = Math.min(jumpPhase * duration, duration - 1e-3);
	}
	return sampleTimeline(timeline, elapsedMs);
}

/** How far the mount's own clock runs in a step of `dt` ms whose ground clip runs `ground` ms (PlayFrame.mountDelta).
 *  Flying (a lifted view), it never stops flapping: at its clip's own pace hovering and cruising, faster by `rate`
 *  (PlayFrame.flightRate) when sprinting. On the ground its Walk keeps pace with travel. */
export const mountClockDelta = (
	view: Pick<MountView, 'lift'>,
	ground: number,
	dt: number,
	rate = 1
) =>
	view.lift
		? (Number.isFinite(dt) ? Math.max(0, dt) : 0) * (Number.isFinite(rate) ? Math.max(1, rate) : 1)
		: ground;

export interface RiderContact extends Point {
	/** `hip` is the rig's hip anchor and `joints` the clip's measured hips (a fitted State): candidates, not reviewed
	 *  saddle contact. */
	source: 'reviewed' | 'hip' | 'joints' | 'estimate';
}
/** Fraction of standing height above the feet used when no hip anchor exists. A disclosed estimate. */
export const ESTIMATED_HIP = 0.45;
/**
 * The rider's contact point in composed-image pixel-edge coordinates. `frame` is the composed image's frame (pivot at
 * frame.x, frame.y) and `ground` the standing feet in that image. One contact per move and facing, taken from the
 * move's first cell, so the move's own motion is preserved rather than pinned at the hip.
 */
export function riderContact(
	rig: Pick<Rig, 'pivot' | 'anchors'> & Partial<Pick<Rig, 'cell' | 'animations' | 'directions'>>,
	frame: Pick<Frame, 'x' | 'y'>,
	clip: string,
	direction: DirectionName,
	cell: number,
	ground: Point,
	standingHeight: number
): RiderContact {
	const hip = rig.anchors?.hip?.[clip]?.[direction]?.[cell];
	if (hip && hip.every(Number.isFinite))
		return {
			x: frame.x + hip[0] + 0.5 - rig.pivot.x,
			y: frame.y + hip[1] + 0.5 - rig.pivot.y,
			source: 'hip'
		};
	// Measured joints are normalized to the cell; a mirrored facing reflects its drawn source's joints.
	const mirror = rig.directions?.find(({ id }) => id === direction)?.mirrorOf;
	const sources = rig.animations?.find(({ id }) => id === clip)?.sources;
	const from = sources?.[direction] ? direction : mirror;
	const joints = from && sources?.[from]?.measured?.[cell];
	const hips = ['LEFT HIP', 'RIGHT HIP'].map((label) => joints?.find((p) => p.label === label));
	if (rig.cell && hips.every((p) => p && [p.x, p.y].every(Number.isFinite))) {
		const cellW = rig.cell.w;
		const x = ((hips[0]!.x + hips[1]!.x) / 2) * cellW,
			y = ((hips[0]!.y + hips[1]!.y) / 2) * rig.cell.h;
		return {
			x: frame.x - rig.pivot.x + (from === direction ? x : cellW - x),
			y: frame.y - rig.pivot.y + y,
			source: 'joints'
		};
	}
	return { x: ground.x, y: ground.y - standingHeight * ESTIMATED_HIP, source: 'estimate' };
}

export interface MountPlacement {
	/** Top-left of the mount images, in rider-image pixels. Constant across the gait. */
	mount: Point;
	/** Whole-rider translation in rider-image pixels; layers and pivots are untouched. */
	rider: Point;
}
/**
 * Integer placement in the rider image's own pixel grid, so mount and rider pixels stay aligned at any scale: mount
 * ground on the rider's standing ground, rider contact on the frame's seat.
 */
export function placeRider(ground: Point, contact: Point, frame: MountFrame): MountPlacement {
	const mount = {
		x: Math.round(ground.x - frame.ground.x),
		y: Math.round(ground.y - frame.ground.y)
	};
	return {
		mount,
		rider: {
			x: Math.round(mount.x + frame.seat.x - contact.x),
			y: Math.round(mount.y + frame.seat.y - contact.y)
		}
	};
}

/** Draw selected rider pixels behind the mount so its current silhouette supplies the occlusion. */
export function mountedLayers<T>(
	pose: MountFrame,
	{ mount, rider }: MountPlacement,
	image: T | null,
	behind?: Img
): { image: Img | T; x: number; y: number }[] {
	const layers: { image: Img | T; x: number; y: number }[] = [];
	if (pose.under) {
		if (pose.under.w !== pose.back.w || pose.under.h !== pose.back.h)
			throw new Error('Mount underlay must share the body frame size.');
		layers.push({ image: pose.under, ...mount });
	}
	if (behind) layers.push({ image: behind, ...rider });
	layers.push({ image: pose.back, ...mount });
	if (image !== null) layers.push({ image, ...rider });
	layers.push({ image: pose.front, ...mount });
	return layers;
}

/**
 * The ground-relative frame (x, y = standing ground) holding the mount and the shifted rider body across every gait
 * frame, so Preview fits the whole mounted group without resizing as it bobs.
 */
export function mountedFrame(
	body: Frame,
	ground: Point,
	view: MountView,
	contact: Point,
	riderGround = ground,
	paintedOnly = false
): Frame {
	let l = Infinity,
		t = Infinity,
		right = -Infinity,
		b = -Infinity;
	for (const f of view.frames) {
		const { mount, rider } = placeRider(ground, contact, f);
		const bodyL = riderGround.x - body.x + rider.x,
			bodyT = riderGround.y - body.y + rider.y;
		l = Math.min(l, bodyL);
		t = Math.min(t, bodyT);
		right = Math.max(right, bodyL + body.w);
		b = Math.max(b, bodyT + body.h);
		// The seat editor needs the full frame. Stage framing ignores transparent padding.
		for (const layer of paintedOnly ? [f.under, f.back, f.front] : [f.back]) {
			if (!layer) continue;
			const box = paintedOnly && paintedPixels(layer);
			if (box === null) continue;
			l = Math.min(l, mount.x + (box ? box.left : 0));
			t = Math.min(t, mount.y + (box ? box.top : 0));
			right = Math.max(right, mount.x + (box ? box.right : layer.w));
			b = Math.max(b, mount.y + (box ? box.bottom : layer.h));
		}
	}
	return { w: right - l, h: b - t, x: ground.x - l, y: ground.y - t };
}
