import { beforeAll, expect, test, vi } from 'vitest';
import {
	createEquipmentFrameDraft,
	createEquipmentFrameDraftSnapshot,
	equipmentFrameCheckpoint,
	listEquipmentFrameDrafts,
	listEquipmentFrameDraftSnapshots,
	resumeEquipmentFrameDraft,
	resumeEquipmentFrameDraftSnapshot,
	saveEquipmentFrameDraft,
	saveEquipmentFrameDraftSnapshot
} from '../../src/lib/frames/editor-draft.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import {
	applyStandingRevision,
	prepareStandingRevision
} from '../../src/lib/rig/standing-revision.ts';
import * as db from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

async function fixture(suffix: string) {
	const { manifest } = await equipmentFixture();
	const projectId = `rig-editor-draft-${suffix}`;
	const scope = { projectId, itemId: 'hat', clip: 'rest', sourceFacing: 'south' } as const;
	const image = manifest.items[0].layers[0].cells!.rest.south![0]!;
	const { rig } = manifest;
	rig.rest = { south: { image, keypoints: LABELS.map((label) => ({ label, x: 0.25, y: 0.5 })) } };
	const input = { rig, target: { projectId, direction: 'south' }, image } as const;
	const initial = prepareStandingRevision(input)!;
	const accepted = applyStandingRevision(
		input,
		{
			...initial,
			correction: editStandingJoint(rig, initial.correction, 'NOSE', { x: 0.5 })!
		},
		'previous-standing'
	);
	if (accepted.status !== 'applied') throw new Error('Expected a standing parent');
	const record: StoredProject = {
		id: projectId,
		manifest,
		savedAt: '2026-11-30T00:00:00.000Z',
		origin: 'studio',
		standingRevisions: { south: accepted.revision }
	};
	await db.put('projects', projectId, record);
	const baseline = prepareStandingRevision({ ...input, current: accepted.revision })!;
	const standing = {
		...baseline,
		correction: editStandingJoint(rig, baseline.correction, 'NOSE', { x: 0.75 })!
	};
	const data = new Uint8ClampedArray([0, 10, 20, 30, 255, 0]).subarray(1, 5);
	const edits = new Map([[0, new Map([['main', { w: 1, h: 1, data }]])]]);
	return { scope, record, baseline, standing, data, edits, stamp: 'equipment-baseline' };
}

test('recovers detached raster and Standing edits and replaces both under one revision', async () => {
	const { scope, baseline, standing, data, edits, stamp } = await fixture('mixed');
	const expectedStanding = structuredClone(standing);
	const pending = createEquipmentFrameDraftSnapshot(scope, stamp, { edits, standing });
	data.fill(0);
	expect(Reflect.set(standing.correction.edits[0], 'x', 0.1)).toBe(true);
	const saved = await pending;

	expect(await listEquipmentFrameDrafts(scope)).toEqual([]);
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual([{ ...saved, hasStanding: true }]);
	await expect(resumeEquipmentFrameDraft(scope, saved, stamp)).rejects.toMatchObject({
		code: 'baseline'
	});
	await expect(saveEquipmentFrameDraft(scope, saved, stamp, edits)).rejects.toMatchObject({
		code: 'baseline'
	});
	const recovered = await resumeEquipmentFrameDraftSnapshot(scope, saved, stamp, baseline);
	expect(recovered.standing).toEqual(expectedStanding);
	expect(recovered.standing?.parentId).toBe('previous-standing');
	expect(recovered.edits.get(0)?.get('main')?.data).toEqual(
		new Uint8ClampedArray([10, 20, 30, 255])
	);
	await expect(
		saveEquipmentFrameDraftSnapshot(scope, saved, stamp, recovered)
	).rejects.toMatchObject({ code: 'conflict' });

	const standingOnly = await saveEquipmentFrameDraftSnapshot(scope, recovered.draft, stamp, {
		edits: new Map(),
		standing: recovered.standing
	});
	expect(standingOnly.cellIndices).toEqual([]);
	const restored = await resumeEquipmentFrameDraftSnapshot(scope, standingOnly, stamp, baseline);
	expect(restored.edits.size).toBe(0);
	expect(restored.standing).toEqual(expectedStanding);
	const rasterOnly = await saveEquipmentFrameDraftSnapshot(scope, restored.draft, stamp, { edits });
	expect(await listEquipmentFrameDrafts(scope)).toEqual([rasterOnly]);
});

test('rejects invalid payloads, a transplanted scope and stale Standing bindings before claiming', async () => {
	const { scope, record, baseline, standing, edits, stamp } = await fixture('binding');
	const create = (candidate = standing) =>
		createEquipmentFrameDraftSnapshot(scope, stamp, { edits, standing: candidate });
	await expect(
		create({ ...standing, target: { ...standing.target, projectId: 'rig-other' } })
	).rejects.toMatchObject({ code: 'baseline' });
	await expect(
		create({
			...standing,
			correction: { ...standing.correction, edits: [{ label: 'NOSE', x: NaN, y: 0 }] }
		})
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		create({
			...standing,
			correction: { ...standing.correction, measurement: 'another measurement' }
		})
	).rejects.toMatchObject({ code: 'baseline' });
	await expect(
		createEquipmentFrameDraftSnapshot(scope, stamp, { edits: new Map() })
	).rejects.toMatchObject({ code: 'invalid' });

	const saved = await create();
	const key = equipmentFrameCheckpoint(scope, saved).key;
	const moved = { ...scope, clip: 'walk' };
	await db.put(
		'projects',
		equipmentFrameCheckpoint(moved, saved).key,
		await db.get('projects', key)
	);
	await expect(listEquipmentFrameDraftSnapshots(moved)).rejects.toMatchObject({ code: 'invalid' });
	const resume = (openStanding = baseline, version = stamp) =>
		resumeEquipmentFrameDraftSnapshot(scope, saved, version, openStanding);
	await expect(resume(baseline, 'other stamp')).rejects.toMatchObject({ code: 'baseline' });
	await expect(resume({ ...baseline, parentId: null })).rejects.toMatchObject({ code: 'baseline' });

	const live = structuredClone(record);
	live.standingRevisions!.south = { ...live.standingRevisions!.south!, id: 'new-parent' };
	await db.put('projects', scope.projectId, live);
	await expect(resume()).rejects.toMatchObject({ code: 'baseline' });
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual([{ ...saved, hasStanding: true }]);
});

test('counts Standing-only sessions toward the existing per-scope limit', async () => {
	const { scope, stamp, standing, edits } = await fixture('limit');
	const snapshot = { edits: new Map(), standing };
	for (let index = 0; index < 8; index++)
		await createEquipmentFrameDraftSnapshot(scope, stamp, snapshot);
	await expect(createEquipmentFrameDraft(scope, stamp, edits)).rejects.toMatchObject({
		code: 'limit'
	});
	expect(await listEquipmentFrameDraftSnapshots(scope)).toHaveLength(8);
});

test('claims a legacy raster revision across tabs and checkpoints only the owned session', async () => {
	const { scope, stamp, edits, standing, record } = await fixture('legacy');
	const peer = await createEquipmentFrameDraft(scope, stamp, edits);
	const key = equipmentFrameCheckpoint(scope, peer).key;
	const legacy = {
		sessionId: 'legacy-session',
		revision: 'legacy-revision',
		owner: 'different-tab',
		baselineStamp: stamp,
		updatedAt: 1,
		cells: [{ cell: 0, layers: [{ id: 'main', w: 1, h: 1, rgba: new Blob([new Uint8Array(4)]) }] }]
	};
	await db.put('projects', key, { version: 1, drafts: [legacy] });
	expect(await listEquipmentFrameDrafts(scope)).toEqual([
		expect.objectContaining({ sessionId: legacy.sessionId, cellIndices: [0] })
	]);
	const publish = (ref: typeof legacy | typeof peer) =>
		db.updateCharacter(
			scope.projectId,
			new Map(),
			() => record,
			undefined,
			equipmentFrameCheckpoint(scope, ref)
		);
	await expect(publish(legacy)).rejects.toMatchObject({ code: 'conflict' });
	const claimed = await resumeEquipmentFrameDraft(scope, legacy, stamp);
	const mixed = await saveEquipmentFrameDraftSnapshot(scope, claimed.draft, stamp, {
		edits,
		standing
	});
	const other = await createEquipmentFrameDraft(scope, stamp, edits);
	await expect(publish(claimed.draft)).rejects.toMatchObject({ code: 'conflict' });
	await publish(mixed);
	expect(await listEquipmentFrameDraftSnapshots(scope)).toEqual([{ ...other, hasStanding: false }]);
});
