import { beforeEach, expect, test, vi } from 'vitest';
import { sha256 } from '../../src/lib/image/hash.ts';
import { assetImportTools, importedMotionRow } from '../../src/studio/automation/assetImport.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';

const mocks = vi.hoisted(() => ({
	readAgentZip: vi.fn(),
	readZipFiles: vi.fn(async () => ({ project: { manifest: { rig: { animations: [] } } } })),
	listZipItems: vi.fn(),
	planZipMoves: vi.fn(),
	importItems: vi.fn(),
	importMoves: vi.fn(),
	moveImportBlocked: vi.fn(() => ''),
	motionOffer: vi.fn(),
	doc: { id: 'saved', loading: false, error: '' }
}));
vi.mock('svelte-whisper', () => ({ t: (key: string) => key }));
vi.mock('../../src/desktop/native.ts', () => ({ isDesktop: () => true }));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip: mocks.readAgentZip }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/zipImport.ts', () => ({ readZipFiles: mocks.readZipFiles }));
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

test('a motion row is priced for add_move importedMotion, which reads it again from the planned ZIP', async () => {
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
				importedMotion: { fileName: 'look.zip', archiveSha256: checksum, clipId: 'kick' },
				dryRun: true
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
