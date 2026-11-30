import { beforeAll, expect, test, vi } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import {
	planBodyFittingConfirmation,
	unresolvedFittingScopes
} from '../../src/lib/frames/body-fit-record.ts';
import { prepareBodyFittingReviewSave } from '../../src/lib/frames/body-fitting-review-save.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { restoreStandingSave } from '../../src/lib/rig/standing-save.ts';
import * as db from '../../src/lib/store/db.ts';
import { pngBlobs, type StoredProject } from '../../src/lib/store/project.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	workspaceCopy: true
}));

beforeAll(() => db.installWorkspaceCopy(new Map(), new Map()));

async function fixture(suffix: string) {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const [body, hat] = manifest.items;
	const bodyHash = body.layers[0].cells!.rest.south![0]!;
	const hatHash = hat.layers[0].cells!.rest.south![0]!;
	manifest.rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	manifest.rig.animations.push({
		id: 'walk',
		cells: 1,
		frames: [{ cell: 0, ms: 100 }],
		loop: true
	});
	body.layers[0].cells!.walk = { east: [bodyHash] };
	hat.layers[0].cells!.walk = { east: [hatHash] };
	hat.coverage!.push('walk/east/0');

	const before = images.get(bodyHash)!;
	const after = structuredClone(before);
	after.data[(50 * 64 + 20) * 4] = 141;
	const edit = await planBodyEdit(
		project,
		{ clip: 'walk', direction: 'east', cell: 0 },
		before,
		after
	);
	if (!edit) throw new Error('Expected a Body edit.');
	const revision = await applyBodyEdit(project, edit, 'body-r1');
	const record: StoredProject = {
		id: `rig-fit-review-${suffix}`,
		origin: 'studio',
		savedAt: '2026-11-29T00:00:00.000Z',
		manifest: revision.manifest,
		bodyFitting: revision.bodyFitting
	};
	const reviewedImages = new Map([...images, ...revision.images]);
	const blobs = await pngBlobs(
		new Map([[bodyHash, before], [hatHash, images.get(hatHash)!], ...revision.images])
	);
	await db.updateCharacter(record.id, blobs, () => record);

	const preview = async (direction: 'east' | 'west') => {
		const planned = await planBodyFittingConfirmation(
			{ manifest: record.manifest, images: reviewedImages },
			revision.bodyFitting,
			{ itemId: hat.id, key: `walk/${direction}/0`, revisionId: 'body-r1' }
		);
		if (!planned) throw new Error('Expected a review preview.');
		return planned.receipt;
	};
	const prepare = async (direction: 'east' | 'west' = 'west') => {
		const prepared = await prepareBodyFittingReviewSave(
			record,
			reviewedImages,
			await preview(direction)
		);
		if (prepared.status !== 'ready') throw new Error(prepared.status);
		return prepared;
	};
	const read = async () => (await db.get<StoredProject>('projects', record.id))!;
	return { record, prepare, preview, read, blobs, bodyHash, hatHash, reviewedImages };
}

test('saves exactly the reviewed virtual mirror and returns the live records for Undo', async () => {
	const { record, prepare, read } = await fixture('save');
	const first = await prepare();
	const concurrent = structuredClone(record);
	concurrent.manifest.presets[0].name = 'Travel outfit';
	const edit = db.editIdleCharacter;
	const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
		await db.put('projects', record.id, concurrent);
		return edit(...args);
	});
	const result = await first.publish().finally(() => race.mockRestore());
	if (result.status !== 'applied') throw new Error(result.status);

	const saved = await read();
	expect(result.change.before).toEqual(concurrent);
	expect(result.change.after).toEqual(saved);
	expect(result.change.blobs.size).toBe(0);
	expect(saved.manifest).toEqual(concurrent.manifest);
	expect(saved.bodyFitting?.guideDenials).toEqual(record.bodyFitting?.guideDenials);
	expect(
		unresolvedFittingScopes(saved.manifest, saved.bodyFitting!, saved.manifest.items[1])
	).toEqual([expect.objectContaining({ key: 'walk/east/0' })]);
	expect(await first.publish()).toEqual({ status: 'already-applied', receipt: result.receipt });
	expect(await read()).toEqual(saved);
	expect(
		await restoreStandingSave(
			result.change.after,
			result.change.before,
			new Map(result.change.blobs)
		)
	).toBe('applied');
	expect(await read()).toEqual(concurrent);
});

test('merges independently prepared receipts for the source and its mirrored display', async () => {
	const { prepare, read } = await fixture('disjoint');
	const source = await prepare('east');
	const mirror = await prepare();
	expect(await source.publish()).toMatchObject({ status: 'applied' });
	expect(await mirror.publish()).toMatchObject({ status: 'applied' });
	const saved = await read();
	expect(saved.bodyFitting?.carried[0].reviews?.map(({ key }) => key)).toEqual([
		'walk/east/0',
		'walk/west/0'
	]);
});

test('rejects a change to the reviewed display binding at transaction time', async () => {
	const { record, prepare, read } = await fixture('binding');
	const prepared = await prepare();
	const changed = structuredClone(record);
	changed.manifest.slots[1].zOverrides = [{ layer: 'fg', z: 200, dir: 'west' }];
	const edit = db.editIdleCharacter;
	const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
		await db.put('projects', record.id, changed);
		return edit(...args);
	});
	expect(await prepared.publish().finally(() => race.mockRestore())).toEqual({
		status: 'conflict'
	});
	expect(await read()).toEqual(changed);
});

test('verifies stored PNGs even when the original reviewed pixels are still available', async () => {
	const { record, prepare, read, blobs, bodyHash, hatHash } = await fixture('artwork');
	const prepared = await prepare();
	const key = hatHash.slice(7);
	try {
		await db.del('blobs', key);
		expect(await prepared.publish()).toEqual({ status: 'conflict' });
		await db.put('blobs', key, blobs.get(bodyHash.slice(7)));
		expect(await prepared.publish()).toEqual({ status: 'conflict' });
		expect(await read()).toEqual(record);
	} finally {
		await db.put('blobs', key, blobs.get(key));
	}
});

test('keeps the review pending during active or retained generation work', async () => {
	const { record, prepare, read } = await fixture('work');
	const prepared = await prepare();
	const job = 'body-fitting-review-job';
	await db.put('jobs', job, { state: 'running' });
	try {
		expect(await prepared.publish()).toEqual({ status: 'active-work' });
		expect(await read()).toEqual(record);
	} finally {
		await db.del('jobs', job);
	}

	const retained = {
		...record,
		appearanceEdits: { saved: {} as NonNullable<StoredProject['appearanceEdits']>[string] }
	};
	await db.put('projects', record.id, retained);
	expect(await prepared.publish()).toEqual({ status: 'active-work' });
	expect(await read()).toEqual(retained);
});

test('refuses Save when the receipt differs from the preview reviewed on screen', async () => {
	const { record, preview, read, reviewedImages } = await fixture('wrong-preview');
	const receipt = await preview('west');
	const prepared = await prepareBodyFittingReviewSave(record, reviewedImages, {
		...receipt,
		binding: 'different on-screen artwork'
	});
	expect(prepared).toEqual({ status: 'stale-binding' });
	expect(await read()).toEqual(record);
});

test('refuses a fitting approval when verified artwork disappears before the transaction', async () => {
	const { record, prepare, read, blobs, hatHash } = await fixture('artwork-race');
	const prepared = await prepare();
	const key = hatHash.slice(7);
	const edit = db.editIdleCharacter;
	const race = vi.spyOn(db, 'editIdleCharacter').mockImplementationOnce(async (...args) => {
		await db.del('blobs', key);
		return edit(...args);
	});
	try {
		expect(await prepared.publish()).toEqual({ status: 'conflict' });
		expect(await read()).toEqual(record);
	} finally {
		race.mockRestore();
		await db.put('blobs', key, blobs.get(key));
	}
});
