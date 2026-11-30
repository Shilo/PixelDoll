import { beforeAll, expect, test, vi } from 'vitest';
import {
	createEquipmentFrameDraftSnapshot,
	EquipmentFrameDraftError,
	equipmentFrameCheckpoint,
	listEquipmentFrameDraftSnapshots,
	saveEquipmentFrameDraftSnapshot
} from '../../src/lib/frames/editor-draft.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { DirectionName } from '../../src/lib/rig/rig.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import { prepareStandingRevision } from '../../src/lib/rig/standing-revision.ts';
import { saveStandingCalibration } from '../../src/lib/rig/standing-save.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

async function fixture(id: string) {
	const { manifest } = await equipmentFixture();
	const { rig } = manifest;
	const body = manifest.items[0].layers[0].cells!;
	const image = body.rest.south![0]!;
	const keypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5, depth: 128 }));
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.rest = {
		east: { image, keypoints },
		south: { image, keypoints: structuredClone(keypoints) }
	};
	body.rest.east = [image];
	body.rest.west = [image];
	body.walk = { east: [image] };
	rig.animations.push({
		id: 'walk',
		cells: 1,
		loop: true,
		frames: [{ cell: 0, ms: 100 }],
		sources: {
			east: {
				route: 'skeleton-v3',
				reference: image,
				referenceKeypoints: structuredClone(keypoints),
				measured: [structuredClone(keypoints)],
				keypoints: [structuredClone(keypoints)],
				provenance: []
			}
		}
	});
	const record: StoredProject = {
		id,
		manifest,
		savedAt: '2026-11-30T00:00:00.000Z',
		origin: 'studio',
		skeletons: { 'walk/east/0': { 'RIGHT ARM': { x: 10, y: 24, z: 4 } } }
	};
	await db.put('projects', id, record);
	const read = async () => (await db.get<StoredProject>('projects', id))!;
	const draft = (direction: DirectionName, x = 0.75) => {
		const opened = prepareStandingRevision({ rig, target: { projectId: id, direction }, image })!;
		return {
			...opened,
			correction: editStandingJoint(rig, opened.correction, 'RIGHT ARM', { x })!
		};
	};
	return { record, image, read, draft };
}

test('commits a head and its static and sourced mirror guides while retaining concurrent unrelated work', async () => {
	const { record, read, draft } = await fixture('rig-standing-merge');
	const east = draft('east');
	const south = await saveStandingCalibration(record, draft('south'), 'south-save');
	expect(south.status).toBe('applied');
	const live = await read();
	live.manifest.presets[0].name = 'Changed outfit';
	await db.put('projects', record.id, live);

	const saved = await saveStandingCalibration(record, east, 'east-save');
	expect(saved).toMatchObject({
		status: 'applied',
		revision: { id: 'east-save', version: 1, parentId: null, target: east.target }
	});
	const after = await read();
	expect(after.standingRevisions).toMatchObject({
		east: { id: 'east-save' },
		south: { id: 'south-save' }
	});
	expect(after.skeletons).toMatchObject({
		'rest/east/0': { 'RIGHT ARM': { x: 48, y: 32 } },
		'rest/west/0': { 'RIGHT ARM': { x: 16, y: 32 } },
		'rest/south/0': live.skeletons!['rest/south/0'],
		'walk/east/0': live.skeletons!['walk/east/0']
	});
	expect(after.manifest.rig.anchors?.hand_r?.rest).toEqual({
		east: [[48, 32]],
		west: [[16, 32]],
		south: [[48, 32]]
	});
	expect(after.manifest).toEqual({
		...live.manifest,
		rig: { ...live.manifest.rig, anchors: after.manifest.rig.anchors }
	});
	expect(await saveStandingCalibration(record, east, 'east-save')).toEqual(saved);
	expect(await read()).toEqual(after);
	expect(await saveStandingCalibration(record, draft('east', 0.5), 'other-save')).toEqual({
		status: 'conflict'
	});
	expect(await read()).toEqual(after);
});

test('refuses changed bindings, affected-guide overlap and active work without writing', async () => {
	const { record, read, draft } = await fixture('rig-standing-refusal');
	const awaitingSave = draft('east');
	const save = () => saveStandingCalibration(record, awaitingSave, 'east-save');
	const changed = structuredClone(record);
	changed.manifest.rig.rest!.east!.keypoints[0].depth = 255;
	await db.put('projects', record.id, changed);
	expect(await save()).toEqual({ status: 'stale-binding' });
	expect(await read()).toEqual(changed);

	const rebound = structuredClone(record);
	rebound.manifest.rig.rest!.east!.image =
		record.manifest.items[1].layers[0].cells!.rest.south![0]!;
	await db.put('projects', record.id, rebound);
	expect(await save()).toEqual({ status: 'stale-binding' });
	expect(await read()).toEqual(rebound);

	const overlap = structuredClone(record);
	overlap.skeletons!['rest/west/0'] = { 'RIGHT ARM': { x: 22, y: 32, z: 0 } };
	await db.put('projects', record.id, overlap);
	expect(await save()).toEqual({ status: 'overlap' });
	expect(await read()).toEqual(overlap);

	await db.put('projects', record.id, record);
	await db.put('jobs', 'standing-active-job', { state: 'running' });
	try {
		expect(await save()).toEqual({ status: 'active-work' });
		expect(await read()).toEqual(record);
	} finally {
		await db.del('jobs', 'standing-active-job');
	}

	await db.put('projects', 'studio-drafts', {
		id: 'studio-drafts',
		gens: [{ draft: { rigId: record.id }, phase: 'review' }]
	});
	try {
		expect(await save()).toEqual({ status: 'active-work' });
		expect(await read()).toEqual(record);
	} finally {
		await db.del('projects', 'studio-drafts');
	}
	expect(
		await saveStandingCalibration({ ...record, id: 'rig-other' }, awaitingSave, 'other-save')
	).toEqual({ status: 'conflict' });
});

test('publishes joint-only edits with exactly the owned device draft revision', async () => {
	const { record, read, draft } = await fixture('rig-standing-checkpoint');
	const standing = draft('south');
	const scope = {
		projectId: record.id,
		itemId: 'hat',
		clip: 'rest',
		sourceFacing: 'south'
	} as const;
	const snapshot = { edits: new Map(), standing };
	const stamp = 'standing-only';
	const first = await createEquipmentFrameDraftSnapshot(scope, stamp, snapshot);
	const peer = await createEquipmentFrameDraftSnapshot(scope, stamp, snapshot);
	const current = await saveEquipmentFrameDraftSnapshot(scope, first, stamp, snapshot);
	const onCommitted = vi.fn();
	const save = (ref: typeof first) =>
		saveStandingCalibration(
			record,
			standing,
			'checkpoint-save',
			equipmentFrameCheckpoint(scope, ref),
			onCommitted
		);

	await expect(save(first)).rejects.toThrow(EquipmentFrameDraftError);
	expect(onCommitted).not.toHaveBeenCalled();
	expect(await read()).toEqual(record);
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual(
		expect.arrayContaining([
			{ ...current, hasStanding: true },
			{ ...peer, hasStanding: true }
		])
	);

	expect(await save(current)).toMatchObject({ status: 'applied' });
	const saved = await read();
	expect(saved.standingRevisions?.south?.id).toBe('checkpoint-save');
	expect(saved.manifest.items).toEqual(record.manifest.items);
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual([{ ...peer, hasStanding: true }]);
	expect(await save(peer)).toEqual({ status: 'conflict' });
	expect(onCommitted).toHaveBeenCalledExactlyOnceWith({
		before: record,
		after: saved,
		blobs: new Map()
	});
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual([{ ...peer, hasStanding: true }]);
});
