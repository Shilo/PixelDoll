import { expect, test, vi } from 'vitest';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { bakedFrame } from '../../src/lib/compose/compose.ts';
import { setMountResolver } from '../../src/studio/experience/mountSource.ts';
import type { MountResolution } from '../../src/studio/experience/mountSource.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/studio/experience/liveViews.ts', async () => {
	const { liveClips } = await import('../../src/studio/experience/liveRoles.ts');
	return {
		currentLiveClips: (_id: string, animations: Parameters<typeof liveClips>[0]) =>
			liveClips(animations)
	};
});
vi.mock('../../src/studio/experience/riderPose.ts', () => ({ activeRiderPose: () => undefined }));

const { mountPair } = await import('../../src/studio/experience/mountExport.ts');
const { mountPlacement } = await import('../../src/studio/experience/mountPlacement.ts');
const { previewBounds } = await import('../../src/studio/experience/bounds.ts');
const { buildPresentation, resolveLive } =
	await import('../../src/studio/experience/presentation.ts');
const { liveClips } = await import('../../src/studio/experience/liveRoles.ts');
const { placeRider } = await import('../../src/studio/experience/mounts.ts');

async function standing() {
	const project = await equipmentFixture();
	const { rig, items } = project.manifest;
	rig.animations[0].id = DEFAULT_MOVE;
	for (const { layers } of items)
		for (const layer of layers) layer.cells = { [DEFAULT_MOVE]: layer.cells!.rest };
	return project;
}

test('mount.json places the rider’s own pivot, not the facing’s grounding point', async () => {
	const rider = await standing(),
		horse = await standing();
	const items = { body: rider.manifest.rig.baseItem };
	rider.manifest.rig.mount = { character: 'rig-horse' };
	// A pivot away from the feet makes the two points differ.
	rider.manifest.rig.pivot = {
		x: rider.manifest.rig.pivot.x + 5,
		y: rider.manifest.rig.pivot.y - 9
	};
	const source: MountResolution = {
		kind: 'character',
		mount: {
			id: 'rig-horse',
			name: 'Horse',
			project: horse,
			items
		}
	};
	setMountResolver(
		() => source,
		() => 0
	);
	const pair = mountPair('rig-rider', rider, items, source)!;
	const p = resolveLive(buildPresentation(rider), {
		velocity: { x: 0, y: 0 },
		riding: true,
		defaultDirection: 'south',
		items,
		clips: liveClips(rider.manifest.rig.animations)
	});
	const place = mountPlacement(rider, 'south', p, previewBounds(rider), undefined, {
		moving: false,
		flying: false
	})!;
	if (!place.view) throw new Error(place.failure.reason);
	// Where Studio draws the rider image from the mount's drawn ground point, plus the pivot's place inside that image.
	const frame = place.view.frames[0];
	const { rider: image, mount } = placeRider(place.ground, place.contact, frame);
	const ground = { x: mount.x + frame.ground.x, y: mount.y + frame.ground.y };
	const { x, y } = bakedFrame(rider.manifest);
	expect(place.riderGround).not.toEqual({ x, y });
	expect(pair.facings.south!.idle!.frames[0].rider).toEqual({
		x: image.x + x - ground.x,
		y: image.y + y - ground.y
	});
	expect(pair.facings.south!.idle!.mountInFront).toBe(true);
});
