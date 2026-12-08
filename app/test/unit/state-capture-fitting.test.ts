import { beforeEach, expect, test, vi } from 'vitest';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { LocalizedError } from '../../src/lib/message.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { baseHashOf, storedCellHashes } from '../../src/lib/rig/rig.ts';
import { validateBodyFitting } from '../../src/lib/store/body-fitting-archive.ts';
import * as db from '../../src/lib/store/db.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { callTool } from '../../src/studio/automation/tools.ts';
import { captureState, stateCaptureSource } from '../../src/studio/moveActions.svelte.ts';
import { equipmentFixture } from './equipment-fixture.ts';

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: {} }));
vi.mock('../../src/studio/download.svelte.ts', () => ({}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({}));
vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-test' },
	store: {
		get project() {
			return project;
		}
	},
	directionEditsBlocked: () => '',
	pendingBodyMoveName: async () => false,
	flushSave: async () => {},
	openProject: async () => {},
	openingProjectId: () => '',
	paidStudioReady: () => true,
	ui: {},
	toast: vi.fn()
}));
vi.mock('../../src/lib/store/db.ts', () => ({
	get: vi.fn(),
	getBlob: vi.fn(),
	update: vi.fn(),
	updateCharacter: vi.fn()
}));

const refused = { translation: { key: 'imageEditor.fittingChangeBlocked' } };
const skeleton = { NOSE: { x: 16, y: 20, z: 0 } };
let project: Project;
let record: StoredProject;
let blobs: Map<string, Blob>;
let beforeCommit: () => void;

beforeEach(async () => {
	vi.clearAllMocks();
	project = await equipmentFixture();
	const { rig, items } = project.manifest;
	const [body, hat] = items;
	const cells = body.layers[0].cells!;
	const originalHash = cells.rest.south![0]!;
	const keypoints = LABELS.map((label) => ({ label, x: 0.25, y: 0.5 }));
	rig.directions.push({ id: 'north', mirrorOf: 'south' });
	rig.animations.push({
		id: 'walk',
		cells: 2,
		frames: [
			{ cell: 0, ms: 100 },
			{ cell: 1, ms: 150 }
		],
		loop: true,
		sources: {
			south: {
				route: 'import',
				reference: originalHash,
				provenance: [],
				measured: [keypoints, keypoints]
			}
		}
	});
	cells.walk = { south: [originalHash, originalHash] };
	const hatHash = hat.layers[0].cells!.rest.south![0]!;
	hat.layers[0].cells!.walk = { south: [hatHash, hatHash] };
	hat.coverage!.push('walk/south/0', 'walk/south/1');
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, cells));
	body.baseHash = hat.baseHash = rig.baseHash;
	const original = project.images.get(originalHash)!;
	const edited = { ...original, data: original.data.slice() };
	edited.data[(50 * 64 + 20) * 4] = 140;
	const plan = (await planBodyEdit(
		project,
		{ clip: 'walk', direction: 'south', cell: 0 },
		original,
		edited
	))!;
	const revision = await applyBodyEdit(project, plan, 'body-head');
	project = {
		manifest: revision.manifest,
		images: new Map([...project.images, ...revision.images])
	};
	record = {
		id: 'rig-test',
		origin: 'studio',
		savedAt: '',
		manifest: project.manifest,
		bodyFitting: revision.bodyFitting,
		skeletons: { 'walk/south/0': skeleton, 'walk/south/1': skeleton }
	};
	blobs = new Map();
	for (const [hash, image] of project.images) {
		const bytes = await encodePngBytes(image);
		blobs.set(hash.slice(7), new Blob([Uint8Array.from(bytes)], { type: 'image/png' }));
	}
	beforeCommit = () => {};
	vi.mocked(db.get).mockImplementation(async () => structuredClone(record));
	vi.mocked(db.getBlob).mockImplementation(async (key) => blobs.get(key));
	vi.mocked(db.updateCharacter).mockImplementation(async (_id, _blobs, write, stored) => {
		beforeCommit();
		for (const key of stored?.keys ?? []) if (!blobs.has(key)) throw stored!.missing(key);
		record = write(structuredClone(record)) as StoredProject;
	});
	vi.mocked(db.update).mockImplementation(async (_store, _id, write) => {
		record = write(structuredClone(record)) as StoredProject;
		return record;
	});
});

const capture = (position = 0) =>
	captureState(
		record.id,
		'walk',
		position,
		'salute',
		stateCaptureSource(record.manifest, 'walk')!.version
	);

test('MCP captures a State from a saved frame and cancels before the library write', async () => {
	const walk = record.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	// Reversed playback shows cell 1 first: frame names the cell, not the playback position.
	walk.frames.reverse();
	const args = { characterId: record.id, sourceClipId: 'walk', frame: 1, name: 'Salute' };
	const controller = new AbortController();
	beforeCommit = () => controller.abort();
	await expect(callTool('capture_state', args, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(record.manifest.rig.animations.some(({ id }) => id === 'salute')).toBe(false);

	beforeCommit = () => {
		throw new LocalizedError(
			'Saved body fitting would change.',
			'imageEditor.fittingChangeBlocked'
		);
	};
	await expect(callTool('capture_state', args, new AbortController().signal)).rejects.toMatchObject(
		{ code: 'needs_user', message: expect.stringContaining('review its fitting in PixelDoll') }
	);
	expect(record.manifest.rig.animations.some(({ id }) => id === 'salute')).toBe(false);

	beforeCommit = () => {};
	const result = await callTool('capture_state', args, new AbortController().signal);
	expect(result.data).toEqual({
		characterId: record.id,
		stateId: 'salute',
		sourceClipId: 'walk',
		frame: 1,
		saved: true
	});
	const cells = record.manifest.items[0].layers[0].cells!;
	expect(cells.salute?.south).toEqual([cells.walk.south![1]]);
	expect(record.manifest.rig.animations.at(-1)?.kind).toBe('state');
	await expect(callTool('capture_state', args, new AbortController().signal)).rejects.toMatchObject(
		{ code: 'invalid', message: expect.stringContaining('Check inspect_character') }
	);
	expect(record.manifest.rig.animations.filter(({ id }) => id === 'salute')).toHaveLength(1);
});

test('captures edited art offline and preserves ordered fitting proof without restoring denied guides', async () => {
	const { rig } = record.manifest;
	// This mirrored anchor used the source pose, which the body edit denied.
	rig.anchors = {
		hip: {
			walk: {
				north: [
					[10, 20],
					[11, 20]
				]
			}
		}
	};
	const prior = record.bodyFitting!;
	const artwork = record.manifest.items[0].layers[0].cells!.walk.south![0];
	await capture();
	expect(db.update).not.toHaveBeenCalled();
	expect(record.bodyFitting).toMatchObject({
		revisionId: prior.revisionId,
		carried: prior.carried,
		guideDenials: prior.guideDenials,
		appends: [{ clip: 'salute', rasterHead: prior.revisionId }]
	});
	expect(record.manifest.items[0].layers[0].cells!.salute).toEqual({ south: [artwork] });
	expect(record.manifest.rig.animations.at(-1)?.sources).toBeUndefined();
	expect(record.manifest.rig.anchors?.hip?.salute).toBeUndefined();
	expect(record.skeletons?.['salute/south/0']).toBeUndefined();
	expect(record.skeletons?.['salute/north/0']).toBeUndefined();
	expect(
		await validateBodyFitting(record.bodyFitting, { ...project, manifest: record.manifest })
	).toBeDefined();
});

test.each(['fitting', 'source skeleton', 'stored artwork'] as const)(
	'refuses an append if %s changed before the transaction',
	async (input) => {
		beforeCommit = () => {
			if (input === 'fitting') record.bodyFitting!.appends = [];
			if (input === 'source skeleton') record.skeletons!['walk/south/1'] = {};
			if (input === 'stored artwork') {
				const hash = record.manifest.items[0].layers[0].cells!.walk.south![1]!;
				blobs.delete(hash.slice(7));
			}
		};
		await expect(capture(1)).rejects.toMatchObject(refused);
		expect(record.manifest.rig.animations.at(-1)?.id).toBe('walk');
		expect(record.skeletons?.['salute/south/0']).toBeUndefined();
	}
);

test('ordinary captures retain the existing writer and mirrored skeleton behavior', async () => {
	delete record.bodyFitting;
	await capture(1);
	expect(db.updateCharacter).not.toHaveBeenCalled();
	expect(db.getBlob).not.toHaveBeenCalled();
	expect(record.manifest.rig.animations.at(-1)?.id).toBe('salute');
	expect(record.skeletons?.['salute/south/0']).toEqual(skeleton);
	expect(record.skeletons?.['salute/north/0']).toEqual({ NOSE: { x: 48, y: 20, z: 0 } });
});
