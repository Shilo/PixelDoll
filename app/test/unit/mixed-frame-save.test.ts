import { beforeAll, expect, test, vi } from 'vitest';
import {
	createEquipmentFrameDraft,
	listEquipmentFrameDrafts,
	saveEquipmentFrameDraft
} from '../../src/lib/frames/editor-draft.ts';
import {
	equipmentFrameVersion,
	openEquipmentFrame,
	prepareEquipmentFrame,
	saveEquipmentFrameWithStanding
} from '../../src/lib/frames/save.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { Sha256 } from '../../src/lib/rig/rig.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import { prepareStandingRevision } from '../../src/lib/rig/standing-revision.ts';
import { restoreStandingSave, saveStandingCalibration } from '../../src/lib/rig/standing-save.ts';
import * as db from '../../src/lib/store/db.ts';
import { pngBlobs, type BeforeWrite, type StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

async function fixture(suffix: string) {
	const { manifest, images } = await equipmentFixture();
	const projectId = `rig-mixed-frames-${suffix}`;
	const image = manifest.items[0].layers[0].cells!.rest.south![0]!;
	const keypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5, depth: 128 }));
	const { rig } = manifest;
	rig.rest = { south: { image, keypoints } };
	const record: StoredProject = {
		id: projectId,
		manifest,
		savedAt: '2026-11-30T00:00:00.000Z',
		origin: 'studio'
	};
	const read = async () => (await db.get<StoredProject>('projects', projectId))!;
	const write = (value: StoredProject) => db.put('projects', projectId, value);
	const artwork = new Map([...images].map(([hash, pixels]) => [hash as Sha256, pixels]));
	await db.updateCharacter(projectId, await pngBlobs(artwork), () => record);

	const intent = { itemId: 'hat', clip: 'rest', facing: 'south', cell: 0 } as const;
	const scope = {
		projectId,
		itemId: intent.itemId,
		clip: intent.clip,
		sourceFacing: intent.facing
	};
	const session = await openEquipmentFrame(projectId, intent);
	const [part] = session.frame.parts;
	const edited = structuredClone(part.image);
	// Workspace copies share content-addressed blobs across their projects.
	edited.data.set([100, suffix.charCodeAt(0), 200, 255], (18 * 64 + 20) * 4);
	const edits = new Map([[0, new Map([[part.id, edited]])]]);
	const stamp = equipmentFrameVersion(session, edits.keys());
	const savedDraft = await createEquipmentFrameDraft(scope, stamp, edits);
	const peer = await createEquipmentFrameDraft(scope, stamp, edits);
	const prepared = await prepareEquipmentFrame(session, edits, savedDraft);
	const [change] = prepared.plan.changed;
	const hash = change.layers[0].after!;
	const blob = () => db.getBlob(hash.slice(7));
	expect(await blob()).toBeUndefined();

	const opened = prepareStandingRevision({
		rig,
		target: { projectId, direction: 'south' },
		image
	})!;
	const draft = {
		...opened,
		correction: editStandingJoint(rig, opened.correction, 'RIGHT ARM', { x: 0.75 })!
	};
	const standing = { baseline: record, draft, commitId: 'standing-save' };
	const drafts = () => listEquipmentFrameDrafts(scope);
	const save = (
		beforeWrite?: Parameters<typeof saveEquipmentFrameWithStanding>[2],
		onCommitted?: Parameters<typeof saveEquipmentFrameWithStanding>[3]
	) => saveEquipmentFrameWithStanding(prepared, standing, beforeWrite, onCommitted);
	return {
		record,
		read,
		write,
		hash,
		blob,
		standing,
		save,
		drafts,
		savedDraft,
		peer,
		updateDraft: () => saveEquipmentFrameDraft(scope, savedDraft, stamp, edits)
	};
}

test('publishes equipment history, artwork and standing calibration with only the consumed draft', async () => {
	const { record, read, write, hash, blob, save, drafts, peer } = await fixture('merge');
	const beforeWrite = vi.fn<BeforeWrite>(async ({ before, after }, encoded) => {
		expect(before.standingRevisions).toBeUndefined();
		expect(after.standingRevisions?.south?.id).toBe('standing-save');
		expect(after.manifest.items[1].frameEdits).toHaveLength(1);
		expect(encoded.get(hash.slice(7))).toBeInstanceOf(Blob);
		expect(await blob()).toBeUndefined();
		const latest = structuredClone(record);
		latest.manifest.items[1].name = 'Renamed hat';
		latest.manifest.items[1].exportId = 'renamed_hat';
		latest.manifest.presets[0].name = 'Keeper';
		latest.skeletons = { 'walk/south/0': { 'RIGHT ARM': { x: 20, y: 24, z: 4 } } };
		latest.manifest.rig.anchors = { hand_l: { rest: { south: [[21, 42]] } } };
		await write(latest);
	});

	const onCommitted = vi.fn();
	expect(await save(beforeWrite, onCommitted)).toMatchObject({
		status: 'applied',
		revision: { id: 'standing-save' }
	});
	expect(beforeWrite).toHaveBeenCalledOnce();
	const after = await read();
	expect(onCommitted).toHaveBeenCalledExactlyOnceWith({
		before: expect.objectContaining({
			manifest: expect.objectContaining({
				presets: [expect.objectContaining({ name: 'Keeper' })],
				items: [record.manifest.items[0], expect.objectContaining({ name: 'Renamed hat' })]
			})
		}),
		after,
		blobs: new Map([[hash.slice(7), expect.any(Blob)]])
	});
	expect(after.manifest.items[0]).toEqual(record.manifest.items[0]);
	expect(after.manifest.items[1]).toMatchObject({
		name: 'Renamed hat',
		exportId: 'renamed_hat',
		layers: [{ cells: { rest: { south: [hash] } } }],
		frameEdits: [{ frames: [{ dir: 'south', cell: 0, layers: [{ id: 'main', after: hash }] }] }]
	});
	expect(after.manifest.presets[0].name).toBe('Keeper');
	expect(after.manifest.rig.anchors?.hand_r?.rest?.south?.[0]).toEqual([48, 32]);
	expect(after.manifest.rig.anchors?.hand_l?.rest?.south?.[0]).toEqual([21, 42]);
	expect(after.skeletons?.['walk/south/0']).toEqual({ 'RIGHT ARM': { x: 20, y: 24, z: 4 } });
	expect(after.standingRevisions?.south?.id).toBe('standing-save');
	expect(await blob()).toBeInstanceOf(Blob);
	expect(await drafts()).toEqual([peer]);

	const [{ before, blobs }] = onCommitted.mock.calls[0];
	await db.put('jobs', 'mixed-history-job', { state: 'running' });
	try {
		expect(await restoreStandingSave(after, before, blobs)).toBe('active-work');
		expect(await read()).toEqual(after);
	} finally {
		await db.del('jobs', 'mixed-history-job');
	}
	expect(await restoreStandingSave(after, before, blobs)).toBe('applied');
	expect(await read()).toEqual(before);
	expect(await restoreStandingSave(after, before, blobs)).toBe('conflict');
	expect(await restoreStandingSave(before, after, blobs)).toBe('applied');
	expect(await read()).toEqual(after);
});

test('rejects a stale equipment source inside the idle transaction', async () => {
	const { record, read, write, blob, save, drafts, savedDraft, peer } = await fixture('pixels');
	const changed = structuredClone(record);
	changed.manifest.items[1].layers[0].cells!.rest.south![0] = null;
	await expect(save(() => write(changed))).rejects.toMatchObject({
		translation: { key: 'frameEditor.conflict' }
	});
	expect(await read()).toEqual(changed);
	expect(await blob()).toBeUndefined();
	expect(await drafts()).toEqual(expect.arrayContaining([savedDraft, peer]));
});

test('rejects overlapping standing guides inside the idle transaction', async () => {
	const { record, read, write, blob, save, drafts, savedDraft, peer } = await fixture('guides');
	const changed = structuredClone(record);
	changed.skeletons = { 'rest/south/0': { 'RIGHT ARM': { x: 22, y: 32, z: 0 } } };
	expect(await save(() => write(changed))).toEqual({ status: 'overlap' });
	expect(await read()).toEqual(changed);
	expect(await blob()).toBeUndefined();
	expect(await drafts()).toEqual(expect.arrayContaining([savedDraft, peer]));
});

test('rejects work admitted during preparation and retains the equipment checkpoint', async () => {
	const { record, read, blob, save, drafts, savedDraft, peer } = await fixture('active');
	const job = 'mixed-frames-active-job';
	try {
		expect(await save(() => db.put('jobs', job, { state: 'running' }))).toEqual({
			status: 'active-work'
		});
		expect(await read()).toEqual(record);
		expect(await blob()).toBeUndefined();
		expect(await drafts()).toEqual(expect.arrayContaining([savedDraft, peer]));
	} finally {
		await db.del('jobs', job);
	}
});

test('rolls back both edits when the checkpoint revision advances', async () => {
	const { record, read, blob, save, drafts, savedDraft, peer, updateDraft } =
		await fixture('checkpoint');
	let updated: Awaited<ReturnType<typeof updateDraft>> | undefined;
	await expect(
		save(async () => {
			updated = await updateDraft();
		})
	).rejects.toMatchObject({ code: 'conflict' });
	expect(updated?.sessionId).toBe(savedDraft.sessionId);
	expect(updated?.revision).not.toBe(savedDraft.revision);
	expect(await read()).toEqual(record);
	expect(await blob()).toBeUndefined();
	expect(await drafts()).toEqual(expect.arrayContaining([updated, peer]));
});

test('a standing-only commit cannot satisfy the standing half of a racing mixed save', async () => {
	const { read, blob, standing, save, drafts, savedDraft, peer } = await fixture('receipt');
	expect(
		await save(async () => {
			const { baseline, draft, commitId } = standing;
			expect(await saveStandingCalibration(baseline, draft, commitId)).toMatchObject({
				status: 'applied'
			});
		})
	).toEqual({ status: 'conflict' });
	const after = await read();
	expect(after.standingRevisions?.south?.id).toBe(standing.commitId);
	expect(after.manifest.items[1].frameEdits).toBeUndefined();
	expect(await blob()).toBeUndefined();
	expect(await drafts()).toEqual(expect.arrayContaining([savedDraft, peer]));
});
