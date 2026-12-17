import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { LocalizedError } from '../../src/lib/message.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import catalog from '../../src/studio/automation/catalog.json';
import { errorNext, nextSteps } from '../../src/studio/automation/next.ts';
import { studioOnlyFor } from '../../src/studio/automation/studioOnly.ts';
import { callTool } from '../../src/studio/automation/tools.ts';

const studio = vi.hoisted(() => {
	const doc = {
		id: 'rig-dress',
		rev: 0,
		error: '',
		variants: {} as Record<string, string>,
		items: {} as Record<string, string | null>,
		undo: [] as { label: { key: string } }[],
		redo: [] as unknown[]
	};
	const view = { project: null as Project | null, items: {} as Record<string, string> };
	const step = (key: string) => () => {
		doc.undo = [...doc.undo, { label: { key } }];
	};
	return {
		doc,
		view,
		step,
		fns: {
			adjustCharacter: vi.fn(),
			assertSetupIdle: vi.fn(),
			bodyFittingReviewEnabled: vi.fn(() => true),
			directionEditsBlocked: vi.fn((): LocalizedError | '' => ''),
			finishUnifiedFrameSave: vi.fn(),
			flushSave: vi.fn(),
			frameEditsBlocked: vi.fn((): LocalizedError | '' => ''),
			framesBlocked: vi.fn((): LocalizedError | '' => ''),
			prepareFrames: vi.fn(),
			removeAllExtraParts: vi.fn(),
			removeExtraParts: vi.fn(),
			replaceFrames: vi.fn(),
			restoreFrames: vi.fn(),
			saveEditorFittingReview: vi.fn(),
			splitBeforeEdit: vi.fn()
		}
	};
});
const { doc, view, fns } = studio;
const stored = vi.hoisted(() => ({ rec: undefined as unknown as StoredProject }));
const lib = vi.hoisted(() => ({
	publish: vi.fn(),
	jointBaseline: vi.fn(),
	applyJoints: vi.fn(),
	frameFacts: vi.fn(),
	frameClips: vi.fn(() => [] as unknown[]),
	fitOffers: vi.fn(async () => [] as unknown[]),
	saveDirections: vi.fn(),
	frameFiles: vi.fn(),
	downloadVersion: vi.fn(),
	readAgentZip: vi.fn(),
	exportFolder: vi.fn(),
	writeExportZip: vi.fn(),
	editedCount: vi.fn(() => 0),
	scopes: vi.fn(() => [] as { key: string; revisionId: string }[]),
	preview: vi.fn(),
	canEdit: vi.fn(() => true)
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: {} }));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key, formatNumber: String }));
vi.mock('../../src/studio/experience/state.svelte.ts', () => ({
	experience: { liveRoles: {}, liveLayering: {} }
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: { role: 'leader', snapshot: () => ({ jobs: [] }) }
}));
vi.mock('../../src/desktop/artifactSave.ts', () => ({ saveArtifact: vi.fn() }));
vi.mock('../../src/studio/unifiedEditorLaunch.svelte.ts', () => ({
	canLaunchUnifiedEditor: lib.canEdit
}));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: vi.fn(async () => ({
		rec: stored.rec,
		project: { manifest: stored.rec.manifest, images: view.project!.images }
	}))
}));
vi.mock('../../src/lib/frames/unified-save.ts', () => ({ publishUnifiedFrameEdit: lib.publish }));
vi.mock('../../src/lib/frames/unified-joints.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/frames/unified-joints.ts')>()),
	animationJointBaseline: lib.jointBaseline,
	applyUnifiedJointDrafts: lib.applyJoints
}));
vi.mock('../../src/lib/rig/reframe.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/rig/reframe.ts')>()),
	frameFacts: lib.frameFacts,
	frameClips: lib.frameClips
}));
vi.mock('../../src/lib/frames/fix.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/frames/fix.ts')>()),
	editedCount: lib.editedCount
}));
vi.mock('../../src/lib/frames/body-fit-record.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/frames/body-fit-record.ts')>()),
	boundCarriedFit: () => ({}),
	unresolvedFittingScopes: lib.scopes
}));
vi.mock('../../src/lib/frames/body-fitting-review-preview.ts', () => ({
	prepareBodyFittingReviewPreview: lib.preview
}));
vi.mock('../../src/studio/directionsSave.ts', () => ({
	directionFitOffers: lib.fitOffers,
	saveDirections: lib.saveDirections,
	removesOnly: () => true
}));
vi.mock('../../src/studio/download.svelte.ts', () => ({
	frameFiles: lib.frameFiles,
	downloadDirectionVersion: lib.downloadVersion
}));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip: lib.readAgentZip }));
vi.mock('../../src/desktop/agentExport.ts', () => ({
	approvedExportFolder: lib.exportFolder,
	writeExportZip: lib.writeExportZip
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	DEMO: 'fixture:s2',
	doc: studio.doc,
	view: studio.view,
	store: {
		get project() {
			return studio.view.project;
		},
		projects: []
	},
	gens: [],
	historyBusy: () => false,
	openingProjectId: () => '',
	paidStudioReady: () => true,
	toast: vi.fn(),
	...studio.fns
}));

beforeEach(async () => {
	vi.clearAllMocks();
	const fixture = new URL('../../public/fixtures/s2/', import.meta.url);
	view.project = await loadFixture((file) => readFile(new URL(file, fixture)));
	doc.id = characterId;
	doc.undo = [];
	stored.rec = {
		id: characterId,
		origin: 'studio',
		manifest: structuredClone(view.project.manifest)
	} as StoredProject;
	fns.finishUnifiedFrameSave.mockImplementation(studio.step('history.frameEdit'));
	lib.publish.mockImplementation(async (rec: StoredProject) => ({
		status: 'applied',
		change: { before: rec, after: rec, blobs: new Map() }
	}));
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const signal = new AbortController().signal;
const characterId = 'rig-dress';
const body = { characterId, clipId: 'walk', direction: 'south', frame: 2 } as const;
type Data = Record<string, unknown>;
const data = async (name: string, args: object) =>
	(await callTool(name, args, signal)).data as Data;

test('the catalog lists every frame tool and pixel edits leave the Studio-only list', () => {
	const names = catalog.map(({ name }) => name);
	for (const name of [
		'adjust_frame',
		'edit_character_directions',
		'export_direction_version',
		'export_frames',
		'replace_frames',
		'restore_frames',
		'read_frame_pixels',
		'edit_frame_pixels',
		'edit_rig_joints',
		'mark_body_fit_compatible'
	])
		expect(names).toContain(name);
	expect(studioOnlyFor().join(' ')).not.toMatch(/pixels|joints/);
});

test('read_frame_pixels returns a bounded text grid, the palette and the revision edits need', async () => {
	const read = await data('read_frame_pixels', body);
	const { region, rows, key, palette } = read as {
		region: { w: number; h: number };
		rows: string[];
		key: Record<string, string>;
		palette: string[];
	};
	expect(read).toMatchObject({ itemId: 'base', layer: 'main', editable: true });
	expect(rows).toHaveLength(region.h);
	expect(rows.every((row) => row.length === region.w)).toBe(true);
	expect(region.w * region.h).toBeLessThanOrEqual(4096);
	expect(Object.values(key).every((color) => palette.includes(color))).toBe(true);
	expect(read.revision).toEqual(expect.any(String));
	// A linked mirror is read but not edited: it follows its source.
	await expect(data('read_frame_pixels', { ...body, direction: 'west' })).resolves.toMatchObject({
		editable: false,
		notEditable: expect.stringContaining('mirror')
	});
	await expect(
		callTool('read_frame_pixels', { ...body, region: { x: 0, y: 0, w: 80, h: 80 } }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
	const steps = nextSteps('read_frame_pixels', body, read as never, () => true);
	expect(steps[0]).toMatchObject({
		tool: 'edit_frame_pixels',
		args: { expectedRevision: read.revision, frame: 2 }
	});
});

test('a frame past the clip names the clip, so the refusal does not send the agent to look up its character', async () => {
	const refusal = await callTool('read_frame_pixels', { ...body, frame: 60 }, signal).catch(
		(error) => error
	);
	expect(refusal).toMatchObject({ code: 'not_found', message: expect.stringContaining('clipId') });
	// An agent that left clipId out passed only characterId, which the refusal must not blame.
	const sent = { characterId, direction: 'south', frame: 60 };
	expect(errorNext('read_frame_pixels', sent, refusal, () => true).next).toEqual([]);
});

test('edit_frame_pixels refuses stale and off-palette edits, then saves one undo step', async () => {
	const read = (await data('read_frame_pixels', body)) as {
		region: { x: number; y: number };
		rows: string[];
		key: Record<string, string>;
		revision: string;
	};
	const color = Object.values(read.key)[0];
	const row = read.rows.findIndex((line) => /[^.]/.test(line));
	const at = { x: read.region.x + read.rows[row].search(/[^.]/), y: read.region.y + row };
	await expect(
		callTool(
			'edit_frame_pixels',
			{ ...body, expectedRevision: 'old', pixels: [{ ...at, color }] },
			signal
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(
		callTool(
			'edit_frame_pixels',
			{ ...body, expectedRevision: read.revision, pixels: [{ ...at, color: '#123456' }] },
			signal
		)
	).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('palette') });
	expect(lib.publish).not.toHaveBeenCalled();

	const edited = await data('edit_frame_pixels', {
		...body,
		expectedRevision: read.revision,
		pixels: [{ ...at, color: 'transparent' }]
	});
	expect(lib.publish).toHaveBeenCalledOnce();
	const [, , edits] = lib.publish.mock.calls[0] as [
		unknown,
		unknown,
		{
			itemId: string;
			clip: string;
			facing: string;
			cell: number;
			pieces: Map<string, { w: number; data: Uint8ClampedArray }>;
		}[]
	];
	expect(edits).toHaveLength(1);
	expect(edits[0]).toMatchObject({ itemId: 'base', clip: 'walk', facing: 'south', cell: 2 });
	const main = edits[0].pieces.get('main')!;
	expect(main.data[(at.y * main.w + at.x) * 4 + 3]).toBe(0);
	expect(fns.finishUnifiedFrameSave).toHaveBeenCalledOnce();
	expect(edited).toMatchObject({
		frames: [2],
		changedPixels: expect.any(Number),
		history: { undo: { stepId: expect.any(String) } }
	});
	expect(edited.changedPixels).toBe(1);
});

test('a body edit blocked by item drafts says how to unblock it instead of the Studio wording', async () => {
	const read = (await data('read_frame_pixels', body)) as {
		region: { x: number; y: number };
		rows: string[];
		revision: string;
	};
	const row = read.rows.findIndex((line) => /[^.]/.test(line));
	const at = { x: read.region.x + read.rows[row].search(/[^.]/), y: read.region.y + row };
	lib.publish.mockResolvedValue({
		status: 'conflict',
		cause: new LocalizedError(
			'Keep or dismiss this character’s item drafts before replacing body frames.',
			'fixFrames.errors.resolveDrafts'
		)
	});
	await expect(
		callTool(
			'edit_frame_pixels',
			{ ...body, expectedRevision: read.revision, pixels: [{ ...at, color: 'transparent' }] },
			signal
		)
	).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('ask them before discarding'),
		next: [expect.objectContaining({ tool: 'get_activity' })]
	});
});

test('edit_frame_pixels shifts a layer across frames and refuses a shift that cuts pixels', async () => {
	const { revision } = await data('read_frame_pixels', body);
	await expect(
		callTool(
			'edit_frame_pixels',
			{ ...body, expectedRevision: revision, shift: { dx: 64, dy: 0 } },
			signal
		)
	).rejects.toMatchObject({ message: expect.stringContaining('cuts') });
	await data('edit_frame_pixels', {
		...body,
		expectedRevision: revision,
		shift: { dx: 0, dy: -1, frames: [3] }
	});
	const [, , edits] = lib.publish.mock.calls[0] as [unknown, unknown, { cell: number }[]];
	expect(edits.map(({ cell }) => cell)).toEqual([2, 3]);
	await expect(
		callTool('edit_frame_pixels', { ...body, expectedRevision: revision }, signal)
	).rejects.toMatchObject({ message: 'Give pixels or shift.' });
});

test('edit_rig_joints moves body joints through the editor save as one undo step', async () => {
	const measured = ['NECK', 'LEFT ARM'].map((label) => ({ label, x: 0.5, y: 0.5 }));
	const draft = {
		projectId: characterId,
		target: { clip: 'walk', direction: 'south', cell: 2 },
		edits: []
	};
	lib.jointBaseline.mockReturnValue({ kind: 'animation', draft, measured });
	lib.applyJoints.mockReturnValue({ status: 'ready', next: {} });
	const read = await data('read_frame_pixels', body);
	expect(read.joints).toEqual({ NECK: [32, 32], 'LEFT ARM': [32, 32] });
	await expect(
		callTool(
			'edit_rig_joints',
			{ ...body, expectedRevision: 'old', joints: [{ joint: 'NECK', x: 30, y: 20 }] },
			signal
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(
		callTool(
			'edit_rig_joints',
			{ ...body, expectedRevision: read.revision, joints: [{ joint: 'TAIL', x: 1, y: 1 }] },
			signal
		)
	).rejects.toMatchObject({ code: 'not_found' });
	const moved = await data('edit_rig_joints', {
		...body,
		expectedRevision: read.revision,
		joints: [{ joint: 'NECK', x: 32, y: 16 }]
	});
	expect(moved).toMatchObject({
		changed: true,
		joints: { NECK: [32, 16], 'LEFT ARM': [32, 32] },
		history: { undo: { stepId: expect.any(String) } }
	});
	const [, , edits, , , transform] = lib.publish.mock.calls[0] as unknown[];
	expect(edits).toEqual([]);
	(transform as (live: object, staged: object) => void)({}, {});
	expect(lib.applyJoints.mock.calls[0][2]).toEqual([
		{ kind: 'animation', draft: { ...draft, edits: [{ label: 'NECK', x: 0.5, y: 0.25 }] } }
	]);
});

test('adjust_frame prices a change, then applies only the reviewed revision and crop', async () => {
	lib.frameFacts.mockResolvedValue({
		size: 64,
		min: 32,
		max: 256,
		free: { top: 10, bottom: 0, left: 10, right: 10 },
		points: { top: 10, bottom: 0, left: 10, right: 10 },
		art: new Map(),
		body: []
	});
	const review = await data('adjust_frame', { characterId, size: 96, dryRun: true });
	expect(review).toMatchObject({ frame: { before: 64, after: 96 }, costsMoreAbove: 80 });
	expect(fns.adjustCharacter).not.toHaveBeenCalled();
	await expect(
		callTool('adjust_frame', { characterId, size: 96, expectedRevision: 'old' }, signal)
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(callTool('adjust_frame', { characterId, size: 95 }, signal)).rejects.toMatchObject({
		message: expect.stringContaining('even')
	});
	fns.adjustCharacter.mockImplementation(studio.step('adjustFrame.title'));
	await expect(
		data('adjust_frame', { characterId, size: 96, expectedRevision: review.revision })
	).resolves.toMatchObject({ changed: true, history: { undo: { stepId: expect.any(String) } } });
	expect(fns.adjustCharacter).toHaveBeenCalledWith(
		characterId,
		{ size: 96, dy: 0 },
		{ expect: stored.rec, crop: false }
	);

	lib.frameClips.mockReturnValue([
		{ item: 'cape_red', frames: [{ use: { clip: 'walk', layer: 'main', dir: 'south', cell: 0 } }] }
	]);
	const cut = await data('adjust_frame', { characterId, offsetY: -4, dryRun: true });
	expect(cut.cuts).toEqual([{ itemId: 'cape_red', frames: 1, clipIds: ['walk'] }]);
	await expect(
		callTool('adjust_frame', { characterId, offsetY: -4, expectedRevision: cut.revision }, signal)
	).rejects.toMatchObject({ message: expect.stringContaining('acceptCrop') });
	await data('adjust_frame', {
		characterId,
		offsetY: -4,
		expectedRevision: cut.revision,
		acceptCrop: true
	});
	expect(fns.adjustCharacter).toHaveBeenLastCalledWith(
		characterId,
		{ size: 64, dy: -4 },
		{ expect: stored.rec, crop: true }
	);
});

test('edit_character_directions reviews removals, asks for consent and saves through Studio', async () => {
	const keep = { characterId, directions: ['south', 'east', 'west'], mirrored: ['west'] };
	const review = await data('edit_character_directions', { ...keep, dryRun: true });
	expect(review).toMatchObject({ removed: ['north'] });
	await expect(
		callTool('edit_character_directions', { ...keep, expectedRevision: review.revision }, signal)
	).rejects.toMatchObject({ message: expect.stringContaining('confirmRemoval') });
	await expect(
		callTool(
			'edit_character_directions',
			{ characterId, directions: ['south'], mirrored: ['north'] },
			signal
		)
	).rejects.toMatchObject({ code: 'invalid' });
	lib.saveDirections.mockImplementation(studio.step('history.changeDirections'));
	await expect(
		data('edit_character_directions', {
			...keep,
			expectedRevision: review.revision,
			confirmRemoval: true
		})
	).resolves.toMatchObject({ changed: true, history: { undo: { stepId: expect.any(String) } } });
	expect(lib.saveDirections.mock.calls[0][2]).toEqual([
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'west', mirrorOf: 'east' }
	]);
	expect(lib.saveDirections.mock.calls[0][3]).toEqual([]);
});

test('export_frames saves a ZIP of the layer PNGs to the approved folder', async () => {
	lib.frameFiles.mockResolvedValue({
		files: [{ name: 'Knight-Body-walk.png', data: new Uint8Array([1]) }],
		names: ['Knight', 'Body', 'walk']
	});
	lib.exportFolder.mockResolvedValue({ id: 'grant', name: 'Exports' });
	lib.writeExportZip.mockResolvedValue({
		filename: 'Knight-Body-walk.zip',
		sizeBytes: 9,
		sha256: 'x'
	});
	const saved = await data('export_frames', { characterId, clipId: 'walk', delivery: 'folder' });
	expect(saved).toMatchObject({
		result: 'saved',
		folder: 'Exports',
		filename: 'Knight-Body-walk.zip',
		files: ['Knight-Body-walk.png'],
		layout: { frame: { w: 64, h: 64 }, rows: ['south', 'east', 'north', 'west'] },
		delivery: 'verified'
	});
	expect(lib.writeExportZip.mock.calls[0][0]).toBe('grant');
	expect(lib.writeExportZip.mock.calls[0][1]).toMatch(/\.zip$/);
});

test('replace_frames reviews an approved-folder ZIP and saves only that exact ZIP and plan', async () => {
	const zip = new File([new Uint8Array([80, 75, 3, 4])], 'edited.zip');
	lib.readAgentZip.mockResolvedValue({ file: zip });
	fns.prepareFrames.mockResolvedValue({
		plan: {
			changed: [{ dir: 'south', cell: 1, layers: [] }],
			notes: [],
			newColors: 0,
			softAlpha: 0
		},
		ignored: 0,
		fitted: []
	});
	const args = { characterId, clipId: 'walk', fileName: 'edited.zip' };
	const review = await data('replace_frames', { ...args, dryRun: true });
	expect(review).toMatchObject({ changedFrames: 1, changed: ['south/1'] });
	expect(fns.prepareFrames).toHaveBeenCalledWith(characterId, 'base', 'walk', [
		{ name: 'edited.zip', bytes: expect.any(Uint8Array) }
	]);
	await expect(
		callTool('replace_frames', { ...args, archiveSha256: '0'.repeat(64) }, signal)
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(callTool('replace_frames', args, signal)).rejects.toMatchObject({
		code: 'not_ready'
	});
	expect(fns.replaceFrames).not.toHaveBeenCalled();
	fns.replaceFrames.mockImplementation(studio.step('fixFrames.title'));
	await expect(
		data('replace_frames', {
			...args,
			archiveSha256: review.archiveSha256,
			expectedRevision: review.revision
		})
	).resolves.toMatchObject({ saved: true, history: { undo: { stepId: expect.any(String) } } });
	expect(fns.replaceFrames).toHaveBeenCalledOnce();
});

test('restore_frames restores hand edits with Studio and reports a refusal instead of a toast', async () => {
	await expect(data('restore_frames', { characterId })).resolves.toMatchObject({
		restoredFrames: 0
	});
	expect(fns.restoreFrames).not.toHaveBeenCalled();
	lib.editedCount.mockReturnValue(3);
	fns.restoreFrames.mockResolvedValue(3);
	await expect(data('restore_frames', { characterId, itemId: 'cape_red' })).resolves.toMatchObject({
		restoredFrames: 3
	});
	expect(fns.restoreFrames).toHaveBeenCalledWith(characterId, 'cape_red', { rethrow: true });
	fns.restoreFrames.mockRejectedValue(
		new LocalizedError('Nothing to undo here.', 'fixFrames.errors.nothingToRevert')
	);
	await expect(callTool('restore_frames', { characterId }, signal)).rejects.toMatchObject({
		code: 'not_ready',
		message: 'Nothing to undo here.'
	});
});

test('restore_frames with extraParts cleans every item with Studio and skips an item without the cleanup', async () => {
	const bodyId = view.project!.manifest.rig.baseItem;
	await expect(
		data('restore_frames', { characterId, itemId: bodyId, extraParts: true })
	).resolves.toMatchObject({
		characterId,
		itemId: bodyId,
		items: 0,
		frames: 0
	});
	expect(fns.removeExtraParts).not.toHaveBeenCalled();
	fns.removeAllExtraParts.mockImplementation(async () => {
		studio.step('itemPane.removeExtraParts')();
		return { items: 2, frames: 5 };
	});
	await expect(data('restore_frames', { characterId, extraParts: true })).resolves.toMatchObject({
		items: 2,
		frames: 5,
		history: { undo: { stepId: expect.any(String) } }
	});
	expect(fns.removeAllExtraParts).toHaveBeenCalledWith({ rethrow: true });
});

test('mark_body_fit_compatible confirms only a pending frame, with Studio’s receipt', async () => {
	stored.rec.bodyFitting = { carried: [] } as unknown as StoredProject['bodyFitting'];
	lib.scopes.mockReturnValue([{ key: 'walk/south/1', revisionId: 'r1' }]);
	const target = { characterId, itemId: 'cape_red', clipId: 'walk', direction: 'south', frame: 2 };
	await expect(callTool('mark_body_fit_compatible', target, signal)).rejects.toMatchObject({
		code: 'not_found',
		message: expect.stringContaining('walk/south/1')
	});
	const receipt = { itemId: 'cape_red', key: 'walk/south/1' };
	lib.preview.mockResolvedValue({ image: { w: 1, h: 1, data: new Uint8ClampedArray(4) }, receipt });
	fns.saveEditorFittingReview.mockImplementation(studio.step('imageEditor.fitting.review'));
	await expect(data('mark_body_fit_compatible', { ...target, frame: 1 })).resolves.toMatchObject({
		compatible: true,
		history: { undo: { stepId: expect.any(String) } }
	});
	expect(fns.saveEditorFittingReview).toHaveBeenCalledWith(
		stored.rec,
		view.project!.images,
		receipt
	);
});

test('export_direction_version saves a kept version and names the saved ones when missing', async () => {
	const version = { savedAt: '2026-12-01T00:00:00.000Z', manifest: stored.rec.manifest };
	stored.rec.directionVersions = [version] as StoredProject['directionVersions'];
	await expect(
		callTool(
			'export_direction_version',
			{ characterId, versionId: 'nope', delivery: 'folder' },
			signal
		)
	).rejects.toMatchObject({ code: 'not_found', message: expect.stringContaining(version.savedAt) });
	lib.exportFolder.mockResolvedValue({ id: 'grant', name: 'Exports' });
	lib.writeExportZip.mockResolvedValue({ filename: 'k.zip', sizeBytes: 1, sha256: 'x' });
	lib.downloadVersion.mockImplementation(async (_rec, _version, { deliver }) => {
		await deliver({
			bytes: new Uint8Array([1]),
			filename: 'k.zip',
			recovery: false,
			hasNotes: false
		});
		return 'saved';
	});
	await expect(
		data('export_direction_version', {
			characterId,
			versionId: version.savedAt,
			delivery: 'folder'
		})
	).resolves.toMatchObject({ result: 'saved', versionId: version.savedAt, delivery: 'verified' });
});

test('a stowed look is its own layer: reached only by name, and left alone by edits to the hand art', async () => {
	const sword = stored.rec.manifest.items.find(({ id }) => id === 'sword_steel')!;
	const [main] = sword.layers;
	// One hand layer, so the look is the only other layer of the frame.
	sword.layers = [main];
	// Drawn in Walk facing south here (the demo has no Standing frame); a real look sits in the Standing frame.
	sword.stow = {
		target: 'back',
		layer: { ...main, id: 'stow', cells: { walk: { south: main.cells!.walk!.south } } },
		provenance: []
	};
	const frame = { ...body, itemId: 'sword_steel' };
	type Read = { region: { x: number; y: number }; rows: string[]; revision: string };
	const hand = await data('read_frame_pixels', frame);
	expect(hand).toMatchObject({ layer: 'fg', layers: ['fg', 'stow'], editable: true });
	const look = (await data('read_frame_pixels', { ...frame, layer: 'stow' })) as unknown as Read;
	expect(look).toMatchObject({ layer: 'stow', revision: hand.revision });
	// A frame the look is not drawn in has no such layer.
	expect(await data('read_frame_pixels', { ...frame, direction: 'east' })).toMatchObject({
		layers: ['fg']
	});
	await expect(
		callTool('read_frame_pixels', { ...frame, direction: 'east', layer: 'stow' }, signal)
	).rejects.toMatchObject({ code: 'not_found' });

	type Pieces = Map<string, { w: number; data: Uint8ClampedArray }>;
	const saved = () => (lib.publish.mock.calls.at(-1)![2] as { pieces: Pieces }[])[0].pieces;
	const row = look.rows.findIndex((line) => /[^.]/.test(line));
	const at = { x: look.region.x + look.rows[row].search(/[^.]/), y: look.region.y + row };
	const alpha = (pieces: Pieces, layer: string) => {
		const piece = pieces.get(layer)!;
		return piece.data[(at.y * piece.w + at.x) * 4 + 3];
	};
	const edit = (extra: object) =>
		data('edit_frame_pixels', { ...frame, expectedRevision: look.revision, ...extra });
	// Named, the look takes the edit and the hand art keeps its pixel.
	await edit({ layer: 'stow', pixels: [{ ...at, color: 'transparent' }] });
	expect(alpha(saved(), 'stow')).toBe(0);
	expect(alpha(saved(), 'fg')).toBe(255);
	// Unnamed, an edit is the hand art's: a one-layer item needs no layer because it has a stowed look.
	await edit({ pixels: [{ ...at, color: 'transparent' }] });
	expect(alpha(saved(), 'fg')).toBe(0);
	expect(alpha(saved(), 'stow')).toBe(255);
	// A shift moves the hand art and leaves the look where it is drawn on the back, as Studio's Move does.
	await edit({ shift: { dx: 1, dy: 0 } });
	expect(alpha(saved(), 'stow')).toBe(255);
	expect(Buffer.from(saved().get('fg')!.data).equals(Buffer.from(saved().get('stow')!.data))).toBe(
		false
	);

	// A frame that cannot be edited still lists and reads the look: a mirror as its source has it, and a workspace
	// copy without a key with its pixels.
	sword.stow.layer = {
		...sword.stow.layer,
		cells: { walk: { south: main.cells!.walk!.south, east: main.cells!.walk!.east } }
	};
	expect(await data('read_frame_pixels', { ...frame, direction: 'west' })).toMatchObject({
		editable: false,
		layers: ['fg', 'stow']
	});
	lib.canEdit.mockReturnValueOnce(false);
	const locked = await data('read_frame_pixels', { ...frame, layer: 'stow' });
	expect(locked).toMatchObject({ layer: 'stow', layers: ['fg', 'stow'], editable: false });
	expect((locked as unknown as Read).rows.some((line) => /[^.]/.test(line))).toBe(true);

	// The revision covers the look, so a look redrawn since the read refuses the edit.
	sword.stow.layer = { ...sword.stow.layer, cells: { walk: { south: main.cells!.walk!.east } } };
	await expect(
		edit({ layer: 'stow', pixels: [{ ...at, color: 'transparent' }] })
	).rejects.toMatchObject({ code: 'not_ready' });
});
