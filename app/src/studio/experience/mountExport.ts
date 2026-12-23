// The rider's mount.json (lib/export/mount-pair.ts): the same placement the stage draws, for every facing the rider has,
// on the ground and, for a flying mount, in the air.
import type { MountPair, MountPairMode, MountPairModeName } from '../../lib/export/mount-pair.ts';

import { playbackClips } from '../../lib/runtime/timeline.js';
import type { Preset, Project, RigAnimation } from '../../lib/store/manifest.ts';
import { previewBounds } from './bounds.ts';
import { mountCanFly, mountInFront, type MountMotion } from './characterMount.ts';
import { currentLiveClips } from './liveViews.ts';
import { mountPlacement } from './mountPlacement.ts';
import { placeRider } from './mounts.ts';
import type { MountResolution } from './mountSource.ts';
import { buildPresentation, resolveLive } from './presentation.ts';
import { activeRiderPose } from './riderPose.ts';

const MODES: [MountPairModeName, MountMotion][] = [
	['idle', { moving: false, flying: false }],
	['walk', { moving: true, flying: false }],
	['flyIdle', { moving: false, flying: true }],
	['fly', { moving: true, flying: true }]
];
const publicIds = (clips: readonly RigAnimation[]) =>
	new Map(playbackClips(clips).map(({ key, id }) => [key, id]));

/** Null unless `source` (the rider's loaded link, mountLink.svelte.ts loadedMount) is a character with art to ride. */
export function mountPair(
	projectId: string,
	project: Project,
	items: Preset['items'],
	source: MountResolution
): MountPair | null {
	if (source.kind !== 'character') return null;
	const { manifest } = project;
	const assets = buildPresentation(project);
	const bounds = previewBounds(project);

	const riderIds = publicIds(manifest.rig.animations),
		mountIds = publicIds(source.mount.project.manifest.rig.animations);
	const canFly = mountCanFly(source.mount.project, source.mount.roles);
	const facings: MountPair['facings'] = {};
	for (const { id: facing } of manifest.rig.directions) {
		const p = resolveLive(assets, {
			velocity: { x: 0, y: 0 },
			riding: true,
			defaultDirection: facing,
			riderPose: activeRiderPose(projectId, manifest),
			items,
			clips: currentLiveClips(projectId, manifest.rig.animations)
		});
		if (!p.clip || !p.direction) continue;
		const modes: Partial<Record<MountPairModeName, MountPairMode>> = {};
		for (const [name, motion] of MODES) {
			if (motion.flying && !canFly) continue;
			const place = mountPlacement(
				project,
				p.intendedDirection,
				p,
				bounds,
				undefined,
				motion,
				source
			);
			// The Studio hovers in Idle toward a facing the flight clips have no art for; games get no flight mode there.
			if (!place?.view || (motion.flying && place.view.standIn)) continue;
			// The frame's origin is the pivot's place among the placement's points; the facing's grounding correction
			// (riderGround) is not part of it.
			const { view, frame: pivot } = place,
				clip = view.clip;
			if (!clip) continue;
			modes[name] = {
				mount: {
					clip: mountIds.get(clip) ?? clip,
					direction: view.direction,
					...(view.cell !== undefined && { cell: view.cell }),
					offset: { x: 0, y: -(view.lift ?? 0) }
				},
				rider: {
					clip: riderIds.get(p.clip) ?? p.clip,
					direction: p.direction,
					...(p.kind === 'still' && { cell: p.cell })
				},
				mountInFront: mountInFront(view.direction),
				frames: view.frames.map((frame) => {
					const at = placeRider(place.ground, place.contact, frame);
					// From the mount's own drawn ground point: the stage's ground can lie between pixels.
					return {
						ms: frame.ms,
						rider: {
							x: pivot.x + at.rider.x - at.mount.x - frame.ground.x,
							y: pivot.y + at.rider.y - at.mount.y - frame.ground.y
						}
					};
				})
			};
		}
		if (Object.keys(modes).length) facings[facing] = modes;
	}
	if (!Object.keys(facings).length) return null;
	// What its own export calls it; the listed name can say “(demo)”.
	const { name, exportId } = source.mount.project.manifest;
	return {
		format: 'pixeldoll-mount',
		version: 1,
		mount: { name, ...(exportId && { exportId }) },
		facings
	};
}
