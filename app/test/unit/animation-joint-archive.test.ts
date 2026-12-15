import { expect, test } from 'vitest';
import { buildExport } from '../../src/lib/export/build.ts';
import { exportFiles, type ExportOptions } from '../../src/lib/export/export.ts';
import {
	animationJointDraft,
	animationJointObservation,
	prepareAnimationJointObservation
} from '../../src/lib/frames/animation-joints.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { reframeCharacter } from '../../src/lib/rig/reframe.ts';
import { baseHashOf, playlist, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { artworkRefs } from '../../src/lib/store/artwork.ts';
import { BACKUP_FORMAT, readBackupCopy, readRestoreSource } from '../../src/lib/store/backup.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const target = { clip: 'walk', direction: 'south', cell: 0 } as const;
const unreadable = { translation: { key: 'import.error.unreadableFile' } };

async function fixture() {
	const project = await equipmentFixture();
	const { manifest, images } = project;
	const { rig, items } = manifest;
	const cells = items[0].layers[0].cells!;
	const hash = cells.rest.south![0]!;
	const points = LABELS.map((label, index) => ({ label, x: 0.25, y: 0.5, depth: index }));
	const move: (typeof rig.animations)[number] = {
		id: target.clip,
		exportId: 'stride',
		cells: 2,
		frames: [...playlist(2, 100), { cell: 0, ms: 80 }],
		loop: true,
		sources: {
			south: { route: 'skeleton-v3', reference: hash, measured: [points, points], provenance: [] }
		}
	};
	rig.animations.push(move);
	cells.walk = { south: [hash, hash] };
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, cells));
	for (const item of items) item.baseHash = rig.baseHash;
	const record = { id: 'rig-walk', manifest, origin: 'studio', savedAt: '2026-11-30T00:00:00Z' };
	const { draft } = animationJointDraft(record, target)!;
	const correction = prepareAnimationJointObservation(
		record,
		record,
		{ ...draft, edits: [{ ...points[0], x: 0.75 }] },
		'accepted-joint'
	);
	if (correction.status !== 'applied') throw new Error(`Fixture correction: ${correction.status}`);
	const head = correction.observation;
	move.jointObservations = { south: { 0: head } };
	return { project, record, move, head, hash, original: images.get(hash)!, points };
}

test('editable ZIP retains the accepted head and leaves engine files byte-identical', async () => {
	const { project, points, head, original, hash } = await fixture();
	const opts: ExportOptions = {
		engines: ['generic', 'phaser'],
		includeEditable: true,
		baked: true,
		exportedAt: '2026-11-30T00:00:00.000Z'
	};
	const raw = structuredClone(project.manifest);
	delete raw.rig.animations[1].jointObservations;
	const baseline = await exportFiles({ ...project, manifest: raw }, opts);
	const corrected = await exportFiles(project, opts);
	expect(corrected.errors).toEqual([]);
	expect(baseline.errors).toEqual([]);
	const engineEntries = (result: typeof corrected) =>
		result.entries.filter(({ name }) => name !== '.pixeldoll/project.json');
	expect(engineEntries(corrected)).toEqual(engineEntries(baseline));
	const engineEntry = corrected.entries.find(({ name }) => name === 'manifest.json')!;
	const engine: Manifest = JSON.parse(decoder.decode(engineEntry.data));
	expect(engine.rig.animations[1]).toMatchObject({ id: 'stride' });
	expect(engine.rig.animations[1]).not.toHaveProperty('jointObservations');
	const runtimeTypes = corrected.entries.find(({ name }) => name.endsWith('/types.d.ts'))!;
	expect(decoder.decode(runtimeTypes.data)).not.toMatch(
		/AnimationJointObservation|jointObservations/
	);
	const imported = await readCharacterZip(await zip(corrected.entries));
	expect(imported.project.manifest.rig.animations[1].jointObservations).toEqual({
		south: { 0: head }
	});
	expect(imported.project.manifest.rig.animations[1].sources?.south?.measured?.[0]).toEqual(points);
	expect(imported.project.images.get(hash)).toEqual(original);
	expect(
		animationJointObservation(imported.project.manifest, undefined, target)?.points[0]
	).toEqual({ ...points[0], x: 0.75 });
});

test('a lossless frame change moves an accepted joint with its artwork and retains editable export', async () => {
	const { project, record, points, head } = await fixture();
	const { record: adjusted, newImages } = await reframeCharacter(record, project.images, {
		size: 80,
		dy: 2
	});
	const { manifest } = adjusted;
	const observed = animationJointObservation(manifest, undefined, target);
	expect(observed).toMatchObject({ id: head.id });
	expect(observed?.image).not.toBe(head.image);
	expect(observed?.points[0]).toEqual({ ...points[0], x: 0.7, y: 0.525 });
	expect(manifest.rig.animations[1].sources?.south?.measured?.[0][0]).toEqual({
		...points[0],
		x: 0.3,
		y: 0.525
	});
	const result = await exportFiles(
		{ manifest, images: new Map([...project.images, ...newImages]) },
		{ engines: ['generic'], baked: false, includeEditable: true }
	);
	expect(result.errors).toEqual([]);
	const imported = await readCharacterZip(await zip(result.entries));
	expect(animationJointObservation(imported.project.manifest, undefined, target)).toEqual(observed);
});

test.each(['walk', 'rest'])('move ZIP keeps only retained observations for %s', async (moveId) => {
	const { project, head } = await fixture();
	const packed = await buildExport(project, {
		scope: { moveId },
		engine: 'generic',
		includeEditable: true,
		baked: false,
		look: project.manifest.presets[0],
		settings: defaultExportSettings()
	});
	expect(packed.kind).toBe('requested');
	const imported = await readCharacterZip(packed.zip!);
	const move = imported.project.manifest.rig.animations.find(({ id }) => id === target.clip);
	if (moveId === target.clip) expect(move?.jointObservations?.south?.[0]).toEqual(head);
	else expect(move).toBeUndefined();
});

test('a body edit to the neighboring source cell preserves the correction through fitting replay', async () => {
	const { project, head, hash, original } = await fixture();
	const after = { ...original, data: original.data.slice() };
	after.data[(50 * 64 + 20) * 4]++;
	const plan = (await planBodyEdit(project, { ...target, cell: 1 }, original, after))!;
	const edit = await applyBodyEdit(project, plan, 'raster-edit');
	const accepted = {
		manifest: edit.manifest,
		images: new Map([...project.images, ...edit.images])
	};
	const packed = await buildExport(accepted, {
		scope: { moveId: 'rest' },
		engine: 'generic',
		includeEditable: true,
		baked: false,
		look: accepted.manifest.presets[0],
		settings: defaultExportSettings(),
		projectData: { bodyFitting: edit.bodyFitting }
	});
	expect(packed.kind).toBe('requested');
	const engine: Manifest = JSON.parse(
		decoder.decode(packed.entries.find(({ name }) => name === 'manifest.json')!.data)
	);
	expect(engine.rig.animations.map(({ id }) => id)).toEqual(['rest']);
	const imported = await readCharacterZip(packed.zip!);
	expect(imported.extra.bodyFitting).toEqual(edit.bodyFitting);
	expect(imported.project.manifest.rig.baseHash).toBe(edit.manifest.rig.baseHash);
	expect(imported.project.manifest.rig.baseHash).not.toBe(project.manifest.rig.baseHash);
	expect(
		animationJointObservation(imported.project.manifest, imported.extra.bodyFitting, target)
	).toMatchObject({ id: head.id, image: hash });
});

test('editable import rejects wrong pose bindings, corrupt edits and heads moved to a byte-identical cell', async () => {
	const { project, move, head } = await fixture();
	const [entry, ...cells] = await projectEntries(project);
	for (const observations of [
		{ south: { 0: { ...head, binding: 'different measurement' } } },
		{ south: { 0: { ...head, edits: [{ ...head.edits[0], x: 1.1 }] } } },
		{ south: { 1: head } },
		{ south: { '00': head } },
		{ west: { 0: head } },
		[]
	]) {
		Object.assign(move, { jointObservations: observations });
		const { manifest } = project;
		const data = encoder.encode(JSON.stringify({ format: 'pixeldoll-project/1', manifest }));
		await expect(readCharacterZip(await zip([{ ...entry, data }, ...cells]))).rejects.toMatchObject(
			unreadable
		);
	}
});

test('Library backup and workspace copy validate animation heads against the saved source cell', async () => {
	const { project, record, move, head } = await fixture();
	const stored: StoredProject = { ...record, origin: 'studio' };
	const [, ...cells] = await projectEntries(project);
	const reachable = new Set(
		[...artworkRefs(project.manifest)].flatMap(([hash]) =>
			typeof hash === 'string' ? [hash.slice(7)] : []
		)
	);
	const blobs = cells.flatMap(({ name, data }) => {
		const hex = name.slice('cells/'.length, -'.png'.length);
		return reachable.has(hex) ? [{ name: `blobs/${hex}`, data }] : [];
	});
	const archive = () =>
		zip([
			{
				name: 'backup.json',
				data: encoder.encode(
					JSON.stringify({
						format: BACKUP_FORMAT,
						build: 'test',
						characters: [[record.id, stored]],
						missing: []
					})
				)
			},
			...blobs
		]);
	const valid = await archive();
	const restored = await readRestoreSource(valid);
	expect(restored.unreadable).toBe(0);
	expect(restored.characters.get(stored.id)?.manifest.rig.animations[1].jointObservations).toEqual({
		south: { 0: head }
	});
	expect((await readBackupCopy(valid)).projects.get(stored.id)).toEqual(
		restored.characters.get(stored.id)
	);

	move.jointObservations = { south: { 1: head } };
	const invalid = await archive();
	expect(await readRestoreSource(invalid)).toMatchObject({
		unreadable: 1,
		characters: new Map()
	});
	expect(await readBackupCopy(invalid)).toMatchObject({ omitted: 1, projects: new Map() });
});
