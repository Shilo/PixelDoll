import { expect, test } from 'vitest';
import {
	matchesBodyFittingAppend,
	reverseBodyFittingAppend,
	verifyBodyFittingAppend
} from '../../src/lib/frames/body-fitting-append.ts';
import { baseHashOf, storedCellHashes } from '../../src/lib/rig/rig.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import { equipmentFixture } from './equipment-fixture.ts';

async function bindBody(manifest: Manifest) {
	const {
		rig,
		items: [body]
	} = manifest;
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, body.layers[0].cells));
	body.baseHash = rig.baseHash;
}

async function appendFixture() {
	const { manifest: before } = await equipmentFixture();
	const {
		rig,
		items: [body, hat]
	} = before;
	const raster = body.layers[0].cells!.rest.south![0]!;
	const original = hat.layers[0].cells!.rest.south![0]!;
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [
			{ cell: 0, ms: 100 },
			{ cell: 1, ms: 150 }
		],
		loop: true,
		sources: { east: { route: 'import', reference: original, provenance: [] } }
	});
	body.layers[0].cells!.walk = { east: [raster, null], south: [raster, raster] };
	body.frameEdits = [
		{
			version: 'frames-v1',
			id: 'body-edit-1',
			anim: 'walk',
			frames: [
				{
					dir: 'east',
					cell: 0,
					layers: [{ id: 'main', before: original, after: raster }],
					cut: { before: null, after: null }
				}
			]
		}
	];
	before.items.push({ ...structuredClone(hat), id: 'old-fit' });
	await bindBody(before);
	hat.baseHash = rig.baseHash;

	const after = structuredClone(before);
	after.rig.animations.push({
		id: 'slide',
		cells: 1,
		frames: [{ cell: 0, ms: 80 }],
		loop: false,
		sources: { east: { route: 'import', reference: raster, provenance: [0] } }
	});
	after.items[0].layers[0].cells!.slide = { east: [raster] };
	after.items[0].provenance.push({
		endpoint: 'fixture',
		params: {},
		seed: 0,
		requestHash: raster,
		createdAt: '2026-11-30T00:00:00.000Z',
		produced: ['slide/east/0']
	});
	after.rig.anchors = { hip: { slide: { east: [[28, 48]] } } };
	await bindBody(after);
	after.items[1].baseHash = after.rig.baseHash;

	return { before, after };
}

test('verifies and reverses one tail append without moving the raster head or promoting old fits', async () => {
	const { before, after } = await appendFixture();
	const proof = await verifyBodyFittingAppend(before, after);
	expect(proof?.operation).toMatchObject({
		clip: 'slide',
		before: { baseHash: before.rig.baseHash },
		after: { baseHash: after.rig.baseHash },
		rasterHead: 'body-edit-1',
		gearRemaps: ['hat'],
		provenanceStart: 0,
		createdAnchorTracks: ['hip'],
		createdAnchors: true
	});
	expect(proof).toBeDefined();
	const { operation } = proof!;
	expect(await reverseBodyFittingAppend(after, operation)).toEqual(before);
	expect(await reverseBodyFittingAppend(after, { ...operation, gearRemaps: [] })).toBeUndefined();
	expect(proof!.matches(structuredClone(before), structuredClone(after))).toBe(true);

	delete after.items[0].layers[0].cells!.walk.east![1];
	expect(proof!.matches(before, after)).toBe(false);
});

test('portable proof ignores unrelated metadata and rejects changes to historical body or remaps', async () => {
	const { before, after } = await appendFixture();
	const { operation, matches } = (await verifyBodyFittingAppend(before, after))!;
	const live = structuredClone(after);
	live.name = 'Renamed character';
	live.presets[0].name = 'New outfit name';
	live.rig.animations.at(-1)!.name = 'New clip name';
	live.items.pop();
	const reversed = (await reverseBodyFittingAppend(live, operation))!;
	expect(reversed.name).toBe(live.name);
	expect(reversed.items.map(({ id }) => id)).toEqual(['base', 'hat']);
	expect(await matchesBodyFittingAppend(reversed, live, operation)).toBe(true);
	expect(matches(reversed, live)).toBe(false);

	const altered = structuredClone(live);
	altered.rig.animations.at(-1)!.sources!.east!.motion = 'different-guide';
	expect(await reverseBodyFittingAppend(altered, operation)).toBeUndefined();
	live.items[1].baseHash = before.rig.baseHash;
	expect(await reverseBodyFittingAppend(live, operation)).toBeUndefined();
});

const invalidAppends: [string, (after: Manifest) => void][] = [
	['inserting the clip before the tail', (after) => after.rig.animations.reverse()],
	[
		'adding a baked mirror row to an old clip',
		(after) => {
			const rows = after.items[0].layers[0].cells!.walk;
			rows.west = rows.east!.slice();
		}
	],
	[
		'removing an explicit native null',
		(after) => {
			delete after.items[0].layers[0].cells!.walk.east![1];
		}
	],
	[
		'changing old body pixels',
		(after) => {
			after.items[0].layers[0].cells!.walk.east![0] =
				after.items[1].layers[0].cells!.rest.south![0];
		}
	],
	['changing the body pivot', (after) => after.rig.pivot.x++],
	[
		'changing old source semantics',
		(after) => {
			after.rig.animations[1].sources!.east!.provenance = [0];
		}
	],
	[
		'adding an old clip guide inside a new anchor track',
		(after) => {
			after.rig.anchors!.hip!.walk = {
				east: [
					[1, 2],
					[3, 4]
				]
			};
		}
	],
	[
		'changing raster history',
		(after) => {
			after.items[0].frameEdits![0].id = 'different-head';
		}
	],
	[
		'remapping an old fit',
		(after) => {
			after.items[2].baseHash = after.rig.baseHash;
		}
	],
	[
		'adding an equipment row to the new clip',
		(after) => {
			after.items[1].layers[0].cells!.slide = { east: [null] };
		}
	]
];

test.each(invalidAppends)('rejects %s', async (_name, change) => {
	const { before, after } = await appendFixture();
	change(after);
	await bindBody(after);
	after.items[1].baseHash = after.rig.baseHash;
	expect(await verifyBodyFittingAppend(before, after)).toBeUndefined();
});

test('recomputes both base hashes instead of trusting matching item and rig labels', async () => {
	const { before, after } = await appendFixture();
	after.rig.baseHash = after.items[0].baseHash = after.items[1].baseHash = after.items[2].baseHash;
	after.items.pop();
	before.items.pop();
	expect(await verifyBodyFittingAppend(before, after)).toBeUndefined();
});

test('refuses to make a previously stale hash current by coincidence', async () => {
	const { before, after } = await appendFixture();
	before.items[2].baseHash = after.items[2].baseHash = after.rig.baseHash;
	expect(await verifyBodyFittingAppend(before, after)).toBeUndefined();
});
