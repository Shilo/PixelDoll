import { beforeEach, expect, test, vi } from 'vitest';
import { sha256 } from '../../src/lib/image/hash.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { readCharacterZip } from '../../src/lib/store/import.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { assetImportTools, importedMotionRow } from '../../src/studio/automation/assetImport.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';
import { archiveZip, cell, noisy } from './import-fixtures.ts';

const mocks = vi.hoisted(() => ({
	readAgentZip: vi.fn(),
	readZipFiles: vi.fn(async () => ({ project: { manifest: { rig: { animations: [] } } } })),
	listZipItems: vi.fn(),
	planZipMoves: vi.fn(),
	importItems: vi.fn(),
	importMoves: vi.fn(),
	addHandItem: vi.fn(),
	loadProject: vi.fn(),
	moveImportBlocked: vi.fn(() => ''),
	motionOffer: vi.fn(),
	doc: { id: 'saved', loading: false, error: '' }
}));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key }));
vi.mock('../../src/desktop/native.ts', () => ({ isDesktop: () => true }));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip: mocks.readAgentZip }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/zipImport.ts', () => ({ readZipFiles: mocks.readZipFiles }));
vi.mock('../../src/lib/store/project.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/project.ts')>()),
	loadProject: mocks.loadProject
}));
vi.mock('../../src/studio/itemImporter.svelte.ts', () => ({
	listZipItems: mocks.listZipItems,
	zipCharacter: (imported: unknown) => imported
}));
vi.mock('../../src/studio/moveImporter.svelte.ts', () => ({
	importableMove: (row: { action: string }) => row.action === 'add' || row.action === 'copy',
	planZipMoves: mocks.planZipMoves
}));
vi.mock('../../src/studio/importedMotion.ts', () => ({ importedMotionOffer: mocks.motionOffer }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: mocks.doc,
	importItems: mocks.importItems,
	importMoves: mocks.importMoves,
	addHandItem: mocks.addHandItem,
	flushSave: async () => {},
	moveImportHeld: () => undefined,
	isDemo: () => false,
	moveImportBlocked: mocks.moveImportBlocked,
	openingProjectId: () => '',
	store: { project: {} }
}));

const bytes = new Uint8Array([80, 75, 3, 4, 1]);
const checksum = await sha256(bytes);
const commit = vi.fn((save: () => Promise<unknown>) => save());
const item = (id: string, fit: string) => ({
	item: { id, name: `${id} name`, slot: 'hat' },
	fit
});
const source = { id: 'zip:look' };
const { plan_import, apply_import } = assetImportTools;
const signal = new AbortController().signal;
const call = (tool: typeof plan_import, args: Record<string, unknown>) =>
	tool({ characterId: 'saved', fileName: 'look.zip', ...args }, signal);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.doc.id = 'saved';
	mocks.readAgentZip.mockImplementation(async () => ({
		file: new File([bytes], 'look.zip'),
		commit
	}));
	mocks.listZipItems.mockResolvedValue({
		source,
		entries: [item('cap', 'copy'), item('crown', 'remake')],
		present: [{ name: 'Old hat' }],
		skipped: 0
	});
	mocks.planZipMoves.mockResolvedValue({
		rec: { id: 'record' },
		plan: {
			fit: 'same',
			rows: [
				{ id: 'wave', kind: 'move', action: 'add', targetId: 'wave', items: [], left: [] },
				{ id: 'idle', kind: 'state', action: 'present', targetId: 'idle', items: [], left: [] },
				{ id: 'kick', kind: 'move', action: 'motion', targetId: 'kick', items: [], left: [] }
			]
		}
	});
});

test('plan_import lists what imports free and leads to apply_import with its checksum', async () => {
	const items = await call(plan_import, { kind: 'items' });
	expect(items.data).toMatchObject({
		archiveSha256: checksum,
		items: [
			{ id: 'cap', fit: 'copy', importable: true },
			{ id: 'crown', fit: 'remake', importable: false }
		],
		alreadyHere: ['Old hat']
	});
	expect(
		nextSteps('plan_import', { characterId: 'saved', fileName: 'look.zip' }, items.data, () => true)
	).toEqual([
		expect.objectContaining({
			tool: 'apply_import',
			args: {
				characterId: 'saved',
				fileName: 'look.zip',
				archiveSha256: checksum,
				kind: 'items',
				ids: ['cap']
			}
		})
	]);
	const moves = await call(plan_import, { kind: 'moves' });
	expect(moves.data).toMatchObject({
		kind: 'moves',
		clips: [
			{ id: 'wave', importable: true },
			{ id: 'idle', action: 'present', importable: false },
			{ id: 'kick', action: 'motion', importable: false }
		]
	});
	expect(mocks.importItems).not.toHaveBeenCalled();
	expect(mocks.importMoves).not.toHaveBeenCalled();
});

test('apply_import imports only importable rows of the planned bytes into the open character', async () => {
	const apply = (args: Record<string, unknown>) =>
		call(apply_import, { archiveSha256: checksum, kind: 'items', ...args });
	await expect(apply({ ids: ['cap'], archiveSha256: 'f'.repeat(64) })).rejects.toMatchObject({
		code: 'not_ready'
	});
	await expect(apply({ ids: ['crown'] })).rejects.toMatchObject({ code: 'invalid' });
	await expect(apply({ ids: ['gone'] })).rejects.toMatchObject({ code: 'not_found' });
	await expect(apply({ kind: 'moves', ids: ['idle'] })).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringMatching(/already/)
	});
	await expect(apply({ kind: 'moves', ids: ['kick'] })).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringMatching(/add_move importedMotion/)
	});
	mocks.doc.id = 'other';
	await expect(apply({ ids: ['cap'] })).rejects.toMatchObject({ code: 'not_ready' });
	mocks.doc.id = 'saved';
	expect(mocks.importItems).not.toHaveBeenCalled();
	expect(mocks.importMoves).not.toHaveBeenCalled();

	mocks.importItems.mockResolvedValueOnce({
		added: [{ id: 'cap-2', name: 'cap name', slot: 'hat', refit: true }],
		skipped: [],
		failed: [],
		notes: ['Took off Old hat']
	});
	expect((await apply({ ids: ['cap'] })).data).toEqual({
		characterId: 'saved',
		kind: 'items',
		added: [{ itemId: 'cap-2', name: 'cap name', slot: 'hat', refit: true }],
		notes: ['Took off Old hat']
	});
	expect(mocks.importItems).toHaveBeenCalledWith('saved', source, [item('cap', 'copy')]);
	expect(commit).toHaveBeenCalledOnce();

	mocks.importMoves.mockResolvedValueOnce([{ id: 'wave', kind: 'move' }]);
	expect((await apply({ kind: 'moves', ids: ['wave'] })).data).toEqual({
		characterId: 'saved',
		kind: 'moves',
		added: [{ clipId: 'wave', kind: 'move' }]
	});
	const { rec, plan } = await mocks.planZipMoves.mock.results[0].value;
	expect(mocks.importMoves).toHaveBeenCalledWith('saved', plan, ['wave'], rec);
});

test('a motion row leads to add_move importedMotion, which reads it again from the planned ZIP', async () => {
	mocks.motionOffer.mockReturnValue({ gens: 11.2 });
	const moves = await call(plan_import, { kind: 'moves' });
	expect(moves.data).toMatchObject({
		clips: [{ id: 'wave' }, { id: 'idle' }, { id: 'kick', redrawGenerations: 12 }]
	});
	expect(
		nextSteps('plan_import', { characterId: 'saved', fileName: 'look.zip' }, moves.data, () => true)
	).toEqual([
		expect.objectContaining({ tool: 'apply_import' }),
		expect.objectContaining({
			tool: 'add_move',
			args: {
				characterId: 'saved',
				importedMotion: { fileName: 'look.zip', archiveSha256: checksum, clipId: 'kick' }
			}
		})
	]);
	const motion = (clipId: string) =>
		importedMotionRow(
			{ characterId: 'saved', fileName: 'look.zip', archiveSha256: checksum, clipId },
			signal
		);
	await expect(motion('kick')).resolves.toMatchObject({ row: { id: 'kick', action: 'motion' } });
	await expect(motion('wave')).rejects.toMatchObject({ code: 'invalid' });
	await expect(motion('gone')).rejects.toMatchObject({ code: 'not_found' });
	await expect(
		importedMotionRow(
			{ characterId: 'saved', fileName: 'look.zip', archiveSha256: 'f'.repeat(64), clipId: 'kick' },
			signal
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	expect(mocks.importMoves).not.toHaveBeenCalled();
});

test('imports image artwork to a Wardrobe slot only against the reviewed standing body', async () => {
	const { project } = await readCharacterZip(await archiveZip(cell()));
	const rec = { id: 'saved', manifest: project.manifest };
	mocks.loadProject.mockResolvedValue({ rec, project });
	const packed = await zip([{ name: 'south.png', data: await encodePngBytes(cell()) }]);
	mocks.readAgentZip.mockResolvedValue({
		file: new File([new Uint8Array(packed)], 'look.zip'),
		commit
	});
	const input = { kind: 'items', artwork: { name: 'Pixel cap', slot: 'head' } };
	const plan = await call(plan_import, input);
	expect(plan.data).toMatchObject({
		facings: ['south'],
		items: [{ name: 'Pixel cap', importable: true, slot: 'head' }]
	});
	const reviewed = nextSteps(
		'plan_import',
		{ characterId: 'saved', fileName: 'look.zip', ...input },
		plan.data,
		() => true
	)[0].args!;
	expect(reviewed).toMatchObject({ ...input, artworkRevision: expect.any(String) });
	await expect(
		call(apply_import, { ...reviewed, artwork: { ...input.artwork, name: 'Different cap' } })
	).rejects.toMatchObject({ code: 'not_ready' });
	expect(mocks.addHandItem).not.toHaveBeenCalled();
	mocks.addHandItem.mockResolvedValue({
		item: { id: 'hat-2', name: 'Pixel cap' },
		notes: [],
		worn: true
	});
	await expect(call(apply_import, reviewed)).resolves.toMatchObject({
		data: { added: [{ itemId: 'hat-2', name: 'Pixel cap', slot: 'head' }], worn: true }
	});
	expect(
		mocks.addHandItem.mock.calls[0][1].art.get('south').data.some((value: number) => value > 0)
	).toBe(true);
	expect(commit).toHaveBeenCalledOnce();
});

test('indexes a drawn State on the current body and rejects missing frame numbers', async () => {
	const { project } = await readCharacterZip(await archiveZip(cell()));
	const rec = { id: 'saved', manifest: project.manifest };
	mocks.loadProject.mockResolvedValue({ rec, project });
	mocks.planZipMoves.mockResolvedValue({
		rec,
		plan: {
			fit: { same: true },
			rows: [{ id: 'ready', kind: 'state', action: 'add', targetId: 'ready' }]
		}
	});
	const image = await encodePngBytes(noisy());
	const source = async (path: string) => ({
		file: new File([new Uint8Array(await zip([{ name: path, data: image }]))], 'look.zip'),
		commit
	});
	mocks.readAgentZip.mockResolvedValueOnce(await source('south/2.png'));
	const input = { kind: 'moves', artwork: { name: 'Ready', clipKind: 'state' } };
	await expect(call(plan_import, input)).rejects.toThrow(/frames 1 to 1/);
	mocks.readAgentZip.mockResolvedValue(await source('south/1.png'));
	const planning = await call(plan_import, input);
	expect(planning.data).toMatchObject({
		facings: ['south'],
		frames: 1,
		clips: [{ id: 'ready', kind: 'state' }]
	});
	const args = nextSteps(
		'plan_import',
		{ characterId: 'saved', fileName: 'look.zip', ...input },
		planning.data,
		() => true
	)[0].args!;
	mocks.planZipMoves.mockResolvedValueOnce({
		rec,
		plan: {
			fit: { same: true },
			rows: [{ id: 'ready', kind: 'state', action: 'copy', targetId: 'ready-2' }]
		}
	});
	await expect(call(apply_import, args)).rejects.toMatchObject({ code: 'not_ready' });
	expect(mocks.importMoves).not.toHaveBeenCalled();
	mocks.importMoves.mockResolvedValueOnce([{ id: 'ready', kind: 'state' }]);
	await expect(call(apply_import, args)).resolves.toMatchObject({
		data: { added: [{ clipId: 'ready', kind: 'state' }] }
	});
	expect(mocks.planZipMoves.mock.calls[0][1].project.manifest.rig.animations).toContainEqual(
		expect.objectContaining({ id: 'ready', frames: [{ cell: 0, ms: 100 }] })
	);
	expect(commit).toHaveBeenCalledOnce();
});
