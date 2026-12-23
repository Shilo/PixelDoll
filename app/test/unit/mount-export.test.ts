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

test('mount.json says when the rider or the mount holds one cell of a longer clip instead of playing it', async () => {
	const walker = async () => {
		const project = await standing();
		const { rig, items } = project.manifest;
		for (const { layers } of items)
			for (const layer of layers) {
				const [drawn] = layer.cells![DEFAULT_MOVE]!.south!;
				layer.cells!.walk = { south: [drawn, drawn, drawn] };
			}
		rig.animations = [
			{
				id: 'walk',
				cells: 3,
				loop: true,
				frames: [0, 1, 2].map((cell) => ({ cell, ms: 100 }))
			}
		];
		return project;
	};
	const rider = await walker(),
		horse = await walker();
	horse.manifest.name = 'Horse';
	horse.manifest.exportId = 'war_horse';
	const items = { body: rider.manifest.rig.baseItem };
	rider.manifest.rig.mount = { character: 'rig-horse' };
	const source: MountResolution = {
		kind: 'character',
		mount: { id: 'rig-horse', name: 'Horse (demo)', project: horse, items }
	};
	setMountResolver(
		() => source,
		() => 0
	);
	const pair = () => mountPair('rig-rider', rider, items, source)!;
	// Neither has an idle: Studio shows both standing on the walk's first frame.
	const { idle, walk } = pair().facings.south!;
	expect(idle!.rider).toEqual({ clip: 'walk', direction: 'south', cell: 0 });
	expect(idle!.mount).toMatchObject({ clip: 'walk', cell: 0 });
	expect(idle!.frames).toHaveLength(1);
	expect(walk!.rider.cell).toBe(0);
	expect(walk!.mount).not.toHaveProperty('cell');
	expect(walk!.frames).toHaveLength(3);
	// As its own export names it, never Studio's listing.
	expect(pair().mount).toEqual({ name: 'Horse', exportId: 'war_horse' });

	// A riding move plays, so nothing is held.
	rider.manifest.rig.animations[0].id = 'ride';
	for (const { layers } of rider.manifest.items)
		for (const layer of layers) {
			layer.cells!.ride = layer.cells!.walk;
			delete layer.cells!.walk;
		}
	expect(pair().facings.south!.walk!.rider).toEqual({ clip: 'ride', direction: 'south' });
});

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

test('mount.json flies only with the mount’s Fly choice, and has no flight without one', async () => {
	const walker = async () => {
		const project = await standing();
		for (const { layers } of project.manifest.items)
			for (const layer of layers) layer.cells!.walk = { south: layer.cells![DEFAULT_MOVE]!.south };
		project.manifest.rig.animations.push({
			id: 'walk',
			cells: 1,
			loop: true,
			frames: [{ cell: 0, ms: 100 }]
		});
		return project;
	};
	const rider = await walker(),
		horse = await walker();
	const items = { body: rider.manifest.rig.baseItem };
	const pair = (roles?: Record<string, string>) => {
		const source: MountResolution = {
			kind: 'character',
			mount: { id: 'rig-horse', name: 'Horse', project: horse, items, roles }
		};
		setMountResolver(
			() => source,
			() => 0
		);
		return Object.keys(mountPair('rig-rider', rider, items, source)!.facings.south!).sort();
	};
	// Automatic finds no clip named for flight, and Don't fly turns it off.
	expect(pair()).toEqual(['idle', 'walk']);
	expect(pair({ fly: '-' })).toEqual(['idle', 'walk']);
	// A chosen clip flies whatever its name.
	expect(pair({ fly: 'walk' })).toEqual(['fly', 'flyIdle', 'idle', 'walk']);
	// The Studio hovers in Idle where flight art is missing; games never get that stand-in as flight.
	horse.manifest.rig.animations.push({
		id: 'soar',
		cells: 1,
		loop: true,
		frames: [{ cell: 0, ms: 100 }]
	});
	expect(pair()).toEqual(['idle', 'walk']);
});
