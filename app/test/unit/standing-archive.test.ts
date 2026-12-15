import { expect, test, vi } from 'vitest';
import { buildExport } from '../../src/lib/export/build.ts';
import { exportFiles, type ExportOptions } from '../../src/lib/export/export.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { editStandingJoint } from '../../src/lib/rig/standing-correction.ts';
import {
	applyStandingRevision,
	effectiveStandingCalibration,
	prepareStandingRevision,
	type StandingRevision
} from '../../src/lib/rig/standing-revision.ts';
import type { Sha256 } from '../../src/lib/rig/rig.ts';
import * as db from '../../src/lib/store/db.ts';
import { defaultExportSettings } from '../../src/lib/store/export-settings.ts';
import {
	projectEntries,
	readCharacterZip,
	saveImportedCharacter
} from '../../src/lib/store/import.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/store/db.ts', () => ({
	putCharacter: vi.fn(),
	askPersist: vi.fn(),
	getBlob: vi.fn()
}));

const encode = new TextEncoder();
const decode = new TextDecoder();

async function fixture() {
	const project = await equipmentFixture();
	const { rig } = project.manifest;
	const [bodyImage, itemImage, standingImage] = [...project.images.keys()] as Sha256[];
	const keypoints = LABELS.map((label, i) => ({
		label,
		x: 0.25,
		y: 0.5,
		depth: 100 + i,
		z_index: i - 4
	}));
	rig.rest = { south: { image: standingImage, keypoints } };
	rig.anchors = { hand_r: { rest: { south: [[48, 32]] } } };
	const target = { projectId: 'rig-original', direction: 'south' } as const;
	const input = { rig, target, image: standingImage };
	const save = (id: string, label: string, x: number, current?: StandingRevision) => {
		const bound = { ...input, current };
		const draft = prepareStandingRevision(bound)!;
		const correction = editStandingJoint(rig, draft.correction, label, { x })!;
		const result = applyStandingRevision(bound, { ...draft, correction }, id);
		if (result.status !== 'applied') throw new Error(`Fixture revision failed: ${result.status}`);
		return result.revision;
	};
	const parent = save('earlier-head', 'NOSE', 0.6);
	const head = save('accepted-head', 'RIGHT ARM', 0.75, parent);
	const details = {
		character: { id: 'provider-character', looks: 'Provider appearance' },
		skeletons: { 'rest/south/0': { 'RIGHT ARM': { x: 48, y: 32, z: 2 } } }
	};
	return {
		project,
		bodyImage,
		itemImage,
		standingImage,
		head,
		details,
		extra: { ...details, standingRevisions: { south: head } }
	};
}

test('editable Character ZIP preserves accepted standing calibration and only rebinds its local owner', async () => {
	const { project, standingImage, head, extra } = await fixture();
	const [look] = project.manifest.presets;
	const archive = await buildExport(project, {
		engine: 'generic',
		includeEditable: true,
		baked: false,
		look,
		settings: defaultExportSettings(),
		projectData: extra
	});
	expect(archive.kind).toBe('requested');
	const result = await readCharacterZip(archive.zip!);
	expect(result.extra).toEqual(extra);
	expect(result.project.manifest.rig).toEqual(project.manifest.rig);
	expect(result.project.images.get(standingImage)).toEqual(project.images.get(standingImage));

	const id = await saveImportedCharacter(result, 'Another copy');
	expect(id).not.toBe(head.target.projectId);
	const [savedId, stored, blobs] = vi.mocked(db.putCharacter).mock.lastCall!;
	const record = stored as StoredProject;
	const rebound = record.standingRevisions!.south!;
	expect(savedId).toBe(id);
	expect(blobs.has(standingImage.slice(7))).toBe(true);
	expect(rebound).toEqual({ ...head, target: { ...head.target, projectId: id } });
	expect(result.extra.standingRevisions!.south).toEqual(head);
	expect(record.character).toEqual(extra.character);
	expect(record.skeletons).toEqual(extra.skeletons);
	expect(record.manifest.rig).toEqual(project.manifest.rig);
	expect(
		effectiveStandingCalibration({
			rig: record.manifest.rig,
			target: { projectId: record.id, direction: 'south' },
			image: standingImage,
			current: rebound
		})?.points.find(({ label }) => label === 'RIGHT ARM')
	).toMatchObject({ x: 0.75, y: 0.5, depth: 104, z_index: 0 });
});

test('v1 remains the editable format without heads and engine entries are byte-identical', async () => {
	const { project, details, extra } = await fixture();
	const options: ExportOptions = {
		engines: ['generic', 'phaser'],
		includeEditable: true,
		baked: false,
		exportedAt: '2026-11-30T00:00:00.000Z'
	};
	const old = await exportFiles(project, { ...options, projectData: details });
	const edited = await exportFiles(project, { ...options, projectData: extra });
	expect(old.errors).toEqual([]);
	expect(edited.errors).toEqual([]);
	const editable = (entries: typeof old.entries) =>
		JSON.parse(decode.decode(entries.find(({ name }) => name === '.pixeldoll/project.json')!.data));
	expect(editable(old.entries)).toEqual({
		format: 'pixeldoll-project/1',
		manifest: project.manifest,
		...details
	});
	expect(editable(edited.entries)).toMatchObject({
		format: 'pixeldoll-project/3',
		editorState: { standingRevisions: extra.standingRevisions, bodyFitting: null }
	});
	const otherFiles = (entries: typeof old.entries) =>
		entries.filter(({ name }) => name !== '.pixeldoll/project.json');
	expect(otherFiles(edited.entries)).toEqual(otherFiles(old.entries));
	expect((await readCharacterZip(await zip(old.entries))).extra).toEqual(details);
});

test('the current editor archive rejects malformed heads and the retired Standing envelope', async () => {
	const { project, bodyImage, itemImage, standingImage, head, extra } = await fixture();
	const entries = await projectEntries(project, extra);
	const [editable, ...cells] = entries;
	const data = JSON.parse(decode.decode(editable.data));
	const retired = { ...data, format: 'pixeldoll-project/2' };
	await expect(
		readCharacterZip(
			await zip([
				{ ...editable, data: new TextEncoder().encode(JSON.stringify(retired)) },
				...cells
			])
		)
	).rejects.toThrow('This PixelDoll project version is not supported.');
	const withHead = (changes: object) => ({
		standingRevisions: { south: { ...head, ...changes } }
	});
	const malformed = [
		undefined,
		{ standingRevisions: {} },
		{ standingRevisions: [] },
		{ standingRevisions: { west: head } },
		withHead({ target: null }),
		withHead({ version: '1' }),
		withHead({ id: 'x'.repeat(129) }),
		withHead({ parentId: head.id }),
		withHead({ image: bodyImage }),
		withHead({ image: itemImage }),
		withHead({ measurement: 'another measurement' }),
		withHead({ measurement: 'x'.repeat(8193) }),
		withHead({ before: [null] }),
		withHead({ after: [{ label: 'NOSE', x: 1.1, y: 0 }] }),
		withHead({ after: [{ label: 'NOSE', x: '0.5', y: 0 }] }),
		withHead({ after: Array.from({ length: LABELS.length + 1 }, () => head.after[0]) }),
		withHead({ after: [head.after[0], head.after[0]] })
	];
	for (const editorState of malformed) {
		const invalid = editorState === undefined ? undefined : { bodyFitting: null, ...editorState };
		const bytes = await zip([
			{ ...editable, data: encode.encode(JSON.stringify({ ...data, editorState: invalid })) },
			...cells
		]);
		await expect(readCharacterZip(bytes)).rejects.toMatchObject({
			translation: { key: 'import.error.unreadableFile' }
		});
	}

	// The original measurement is authoritative even when the cited image still exists.
	data.manifest.rig.rest.south.keypoints[0].depth += 1;
	await expect(
		readCharacterZip(
			await zip([{ ...editable, data: encode.encode(JSON.stringify(data)) }, ...cells])
		)
	).rejects.toMatchObject({ translation: { key: 'import.error.unreadableFile' } });

	const noStandingArtwork = entries.filter(
		({ name }) => name !== `cells/${standingImage.slice(7)}.png`
	);
	await expect(readCharacterZip(await zip(noStandingArtwork))).rejects.toMatchObject({
		translation: { key: 'import.error.missingFile' }
	});
});
