import { expect, test, vi } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { isBodyGuideInvalidated } from '../../src/lib/frames/body-fit-record.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { baseHashOf, cellHash, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import {
	applyStandingRevision,
	prepareStandingRevision
} from '../../src/lib/rig/standing-revision.ts';
import { artworkRefs } from '../../src/lib/store/artwork.ts';
import { readBackupCopy, readRestoreSource } from '../../src/lib/store/backup.ts';
import * as db from '../../src/lib/store/db.ts';
import {
	projectEntries,
	readCharacterZip,
	saveImportedCharacter
} from '../../src/lib/store/import.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/db.ts', () => ({ putCharacter: vi.fn(), askPersist: vi.fn() }));

const encode = new TextEncoder();
const decode = new TextDecoder();
const unreadable = { translation: { key: 'import.error.unreadableFile' } };

async function fixture(storedMirror = false) {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const { items, rig } = manifest;
	const [body, hat] = items;
	const bodyCells = body.layers[0].cells!;
	const standingImage = bodyCells.rest.south![0]!;
	const keypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5 }));
	rig.rest = { south: { image: standingImage, keypoints } };
	const standing = {
		rig,
		target: { projectId: 'rig-source', direction: 'south' } as const,
		image: standingImage
	};
	const draft = prepareStandingRevision(standing)!;
	const correction = editStandingJoint(rig, draft.correction, 'NOSE', { x: 0.6 })!;
	const saved = applyStandingRevision(standing, { ...draft, correction }, 'standing-head');
	if (saved.status !== 'applied') throw new Error('Could not stage Standing fixture');

	const painted = (red: number) => {
		const source = images.get(standingImage)!;
		const copy = { ...source, data: source.data.slice() };
		copy.data[(50 * 64 + 20) * 4] = red;
		return copy;
	};
	const original = painted(130);
	const originalHash = await cellHash(original);
	images.set(originalHash, original);
	rig.directions.push({ id: 'east' }, { id: 'west', mirrorOf: 'east' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [
			{ cell: 1, ms: 100 },
			{ cell: 0, ms: 100 }
		],
		loop: true
	});
	bodyCells.walk = {
		east: [originalHash, originalHash],
		...(storedMirror && { west: [null, null] })
	};
	const gearArt = hat.layers[0].cells!.rest.south![0]!;
	hat.layers[0].cells!.walk = { east: [gearArt, gearArt] };
	hat.coverage!.push('walk/east/0', 'walk/east/1');
	manifest.materials[1].linkTo = 'base';
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, bodyCells));
	body.baseHash = hat.baseHash = rig.baseHash;

	const firstPlan = (await planBodyEdit(
		project,
		{ clip: 'walk', direction: 'east', cell: 1 },
		original,
		painted(140)
	))!;
	const first = await applyBodyEdit(project, firstPlan, 'body-r1');
	const middle = { manifest: first.manifest, images: new Map([...images, ...first.images]) };
	const secondPlan = (await planBodyEdit(
		middle,
		{ clip: 'walk', direction: 'east', cell: 0 },
		original,
		painted(150)
	))!;
	const second = await applyBodyEdit(middle, secondPlan, 'body-r2', first.bodyFitting);
	const currentImages = new Map([...middle.images, ...second.images]);
	currentImages.delete(originalHash);
	const current: Project = { manifest: second.manifest, images: currentImages };
	const history = new Map([[originalHash, original]]);
	const extra = { bodyFitting: second.bodyFitting, standingRevisions: { south: saved.revision } };
	return { current, extra, history, originalHash, standingImage };
}

test('v3 restores the original gear and both body edits with virtual mirrors and optional Standing heads', async () => {
	const { current, extra, history, originalHash } = await fixture();
	const entries = await projectEntries(current, extra, history);
	const serialized = JSON.parse(decode.decode(entries[0].data));
	expect(serialized).toEqual({
		format: 'pixeldoll-project/3',
		manifest: current.manifest,
		editorState: extra
	});
	const mirror = extra.bodyFitting.carried[0].pending.find(({ key }) => key === 'walk/west/1')!;
	expect(mirror.revisionId).toBe('body-r1');
	expect(entries.some(({ name }) => name === `cells/${mirror.beforeBody!.slice(7)}.png`)).toBe(
		false
	);
	expect(entries.some(({ name }) => name === `cells/${mirror.afterBody.slice(7)}.png`)).toBe(false);
	const imported = await readCharacterZip(await zip(entries));
	expect(imported.extra).toEqual(extra);
	expect(imported.project.manifest).toEqual(current.manifest);
	expect(imported.project.images.get(originalHash)).toEqual(history.get(originalHash));

	const id = await saveImportedCharacter(imported, 'Restored copy');
	const [, record, blobs] = vi.mocked(db.putCharacter).mock.lastCall!;
	const restored = record as StoredProject;
	expect(restored.bodyFitting).toEqual(extra.bodyFitting);
	expect(restored.standingRevisions?.south?.target.projectId).toBe(id);
	expect(imported.extra.standingRevisions?.south?.target.projectId).toBe('rig-source');
	expect(blobs.has(originalHash.slice(7))).toBe(true);

	const fitOnly = await projectEntries(current, { bodyFitting: extra.bodyFitting }, history);
	expect((await readCharacterZip(await zip(fitOnly))).extra).toEqual({
		bodyFitting: extra.bodyFitting
	});
});

test('v3 verifies a changed stored mirror as a native PNG, including a previously empty cell', async () => {
	const { current, extra, history } = await fixture(true);
	const mirror = extra.bodyFitting.carried[0].pending.find(({ key }) => key === 'walk/west/1')!;
	expect(mirror.beforeBody).toBeNull();
	const entries = await projectEntries(current, extra, history);
	const imported = await readCharacterZip(await zip(entries));
	expect(imported.extra.bodyFitting).toEqual(extra.bodyFitting);
	expect(imported.project.images.get(mirror.afterBody)).toEqual(
		current.images.get(mirror.afterBody)
	);
});

test('v3 replay keeps a guide invalid after restoring the original body pixels', async () => {
	const { current, extra, history, originalHash } = await fixture();
	const target = { clip: 'walk', direction: 'east', cell: 1 } as const;
	const images = new Map([...current.images, ...history]);
	const currentHash = current.manifest.items[0].layers[0].cells!.walk.east![1]!;
	const plan = (await planBodyEdit(
		{ ...current, images },
		target,
		images.get(currentHash)!,
		images.get(originalHash)!
	))!;
	const revision = await applyBodyEdit({ ...current, images }, plan, 'body-r3', extra.bodyFitting);
	const { manifest, bodyFitting } = revision;
	expect(manifest.items[0].layers[0].cells!.walk.east![1]).toBe(originalHash);
	const entries = await projectEntries({ manifest, images }, { bodyFitting });
	const imported = await readCharacterZip(await zip(entries));
	expect(
		isBodyGuideInvalidated(
			imported.project.manifest,
			imported.extra.bodyFitting,
			'walk/east/1',
			'skeleton'
		)
	).toBe(true);
	expect(
		isBodyGuideInvalidated(
			imported.project.manifest,
			imported.extra.bodyFitting,
			'walk/west/1',
			'pose',
			'walk/east/1'
		)
	).toBe(true);
});

test('v3 rejects corrupted fitting scopes, bindings, and archived body artwork', async () => {
	const { current, extra, history, originalHash, standingImage } = await fixture();
	const entries = await projectEntries(current, extra, history);
	const [editable, ...cells] = entries;
	const data = JSON.parse(decode.decode(editable.data));
	const fitting = extra.bodyFitting;
	const [guide, reflectedGuide, ...laterGuides] = fitting.guideDenials;
	const [entry] = fitting.carried;
	const [scope, mirror, ...later] = entry.pending;
	const withScopes = (...pending: typeof entry.pending) => ({
		...fitting,
		carried: [{ ...entry, pending }]
	});
	const wrong = [
		undefined,
		{ ...fitting, body: 'x' },
		{ ...fitting, body: 'x'.repeat(8193) },
		{ ...fitting, revisionId: 'body-r1' },
		{ ...fitting, guideDenials: undefined },
		{ ...fitting, guideDenials: [] },
		{ ...fitting, guideDenials: [guide, guide, ...laterGuides] },
		{
			...fitting,
			guideDenials: [{ ...guide, sourceBody: originalHash }, reflectedGuide, ...laterGuides]
		},
		{
			...fitting,
			guideDenials: [guide, { ...reflectedGuide, poseSource: 'walk/west/1' }, ...laterGuides]
		},
		{
			...fitting,
			guideDenials: [guide, { ...reflectedGuide, bodySource: 'walk/west/1' }, ...laterGuides]
		},
		{
			...fitting,
			guideDenials: [guide, { ...reflectedGuide, displayedBody: originalHash }, ...laterGuides]
		},
		{ ...fitting, carried: [...fitting.carried, entry] },
		{ ...fitting, carried: [{ ...entry, artwork: 'x' }] },
		{ ...fitting, carried: [{ ...entry, baseHash: standingImage }] },
		{ ...fitting, carried: [{ ...entry, itemId: 'missing-item' }] },
		withScopes(scope, scope, mirror, ...later),
		withScopes(scope, ...later),
		withScopes({ ...scope, revisionId: 'body-r2' }, mirror, ...later),
		withScopes({ ...scope, beforeBody: standingImage }, mirror, ...later),
		withScopes(scope, { ...mirror, beforeBody: originalHash }, ...later),
		withScopes(scope, { ...mirror, afterBody: scope.afterBody }, ...later)
	];
	for (const bodyFitting of wrong) {
		const invalid = { ...data, editorState: { ...data.editorState, bodyFitting } };
		const bytes = await zip([
			{ ...editable, data: encode.encode(JSON.stringify(invalid)) },
			...cells
		]);
		await expect(readCharacterZip(bytes)).rejects.toMatchObject(unreadable);
	}

	const duplicateRevision = structuredClone(data);
	const [first, second] = duplicateRevision.manifest.items[0].frameEdits;
	first.id = second.id;
	await expect(
		readCharacterZip(
			await zip([{ ...editable, data: encode.encode(JSON.stringify(duplicateRevision)) }, ...cells])
		)
	).rejects.toMatchObject(unreadable);

	const historyName = `cells/${originalHash.slice(7)}.png`;
	await expect(
		readCharacterZip(await zip(entries.filter(({ name }) => name !== historyName)))
	).rejects.toMatchObject(unreadable);
	const wrongPng = cells.find(({ name }) => name === `cells/${standingImage.slice(7)}.png`)!;
	await expect(
		readCharacterZip(
			await zip(
				entries.map((file) => (file.name === historyName ? { ...file, data: wrongPng.data } : file))
			)
		)
	).rejects.toMatchObject(unreadable);
	await expect(projectEntries(current, extra)).rejects.toMatchObject(unreadable);
});

test('workspace and Library restore retain valid fitting and omit characters with unverifiable fitting', async () => {
	const { current, extra, history, originalHash } = await fixture();
	const { manifest } = current;
	const record = {
		id: 'rig-source',
		origin: 'studio',
		savedAt: '2026-11-30T00:00:00.000Z',
		manifest,
		...extra
	};
	const refs = new Set(
		[...artworkRefs(manifest)].map(([hash]) => `cells/${String(hash).slice(7)}.png`)
	);
	const cells = (await projectEntries(current, extra, history))
		.filter(({ name }) => refs.has(name))
		.map(({ name, data }) => ({ name: name.slice(0, -4).replace('cells/', 'blobs/'), data }));
	const archive = (input: typeof record, omitHistory = false) =>
		zip([
			{
				name: 'backup.json',
				data: encode.encode(
					JSON.stringify({
						format: 'pixeldoll-backup/1',
						build: 'test',
						characters: [[input.id, input]],
						missing: omitHistory ? [originalHash.slice(7)] : []
					})
				)
			},
			...cells.filter(({ name }) => !omitHistory || name !== `blobs/${originalHash.slice(7)}`)
		]);
	const copy = await readBackupCopy(await archive(record));
	expect(copy.projects.get(record.id)).toEqual(record);
	expect(copy.blobs.has(originalHash.slice(7))).toBe(true);
	const invalid = structuredClone(record);
	invalid.bodyFitting.carried[0].pending.pop();
	const missingGuide = structuredClone(record);
	missingGuide.bodyFitting.guideDenials.pop();
	const [forged, missing, withoutGuide] = await Promise.all([
		readRestoreSource(await archive(invalid)),
		readRestoreSource(await archive(record, true)),
		readRestoreSource(await archive(missingGuide))
	]);
	for (const result of [forged, missing, withoutGuide]) {
		expect(result.unreadable).toBe(1);
		expect(result.characters.size).toBe(0);
		expect(result.blobs.size).toBe(0);
	}
});
