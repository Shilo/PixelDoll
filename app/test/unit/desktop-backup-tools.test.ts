import { beforeEach, expect, test, vi } from 'vitest';
import { sha256 } from '../../src/lib/image/hash.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { exportBackup, readRestoreSource } from '../../src/lib/store/backup.ts';
import { installWorkspaceCopy } from '../../src/lib/store/db.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import {
	exportLibraryBackup,
	previewLibraryBackup,
	restoreLibraryBackup
} from '../../src/studio/automation/backupTools.ts';
import { AgentError, checkAbort } from '../../src/studio/automation/contract.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const mocks = vi.hoisted(() => ({
	isDesktop: vi.fn(() => true),
	readAgentZip: vi.fn<typeof import('../../src/desktop/agentFolder.ts').readAgentZip>(),
	pick: vi.fn<(signal: AbortSignal) => Promise<File | null>>(),
	prepareWorkspaceExport: vi.fn(async () => {}),
	refreshRestoredLibrary: vi.fn(async () => {}),
	approvedBackupFolder:
		vi.fn<typeof import('../../src/desktop/agentExport.ts').approvedBackupFolder>(),
	recoverBackupZip: vi.fn<typeof import('../../src/desktop/agentExport.ts').recoverBackupZip>(),
	writeBackupZip: vi.fn<typeof import('../../src/desktop/agentExport.ts').writeBackupZip>(),
	savePicker: vi.fn(() => vi.fn()),
	saveArtifact: vi.fn<typeof import('../../src/desktop/artifactSave.ts').saveArtifact>(
		async () => ({ filename: 'chosen.backup.zip', sizeBytes: 100 })
	),
	beforeTransaction: vi.fn(),
	projects: new Map<string, StoredProject>(),
	blobs: new Map<string, Blob>()
}));
vi.mock('../../src/desktop/native.ts', () => ({ isDesktop: mocks.isDesktop }));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip: mocks.readAgentZip }));
vi.mock('../../src/desktop/agentExport.ts', () => ({
	approvedBackupFolder: mocks.approvedBackupFolder,
	recoverBackupZip: mocks.recoverBackupZip,
	writeBackupZip: mocks.writeBackupZip
}));
vi.mock('../../src/desktop/localImportPicker.ts', () => ({ pickLocalBackupZip: mocks.pick }));
vi.mock('../../src/desktop/artifactSave.ts', () => ({
	saveArtifact: mocks.saveArtifact,
	savePicker: mocks.savePicker
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: { key: 'test-connected-key' } }));
vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: true }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/lastBackup.svelte.ts', () => ({ noteLibraryBackup: vi.fn() }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	prepareWorkspaceExport: mocks.prepareWorkspaceExport,
	refreshRestoredLibrary: mocks.refreshRestoredLibrary
}));
vi.mock('whisper-i18n/svelte', () => ({
	t: (_key: string, { name }: { name: string }) => `${name} (restored copy)`
}));
vi.mock(import('../../src/lib/store/db.ts'), async (original) => {
	const actual = await original();
	return {
		...actual,
		addCharacters: (...args: Parameters<typeof actual.addCharacters>) => {
			mocks.beforeTransaction();
			return actual.addCharacters(...args);
		},
		readWorkspaceSnapshot: async (
			select: Parameters<typeof actual.readWorkspaceSnapshot>[0],
			references: Parameters<typeof actual.readWorkspaceSnapshot>[1]
		) => {
			const projects = new Map(
				[...mocks.projects]
					.filter(([id, record]) => select(id, record))
					.map(([id, record]) => [id, structuredClone(record)])
			);
			const hashes = references(projects);
			const blobs = new Map([...mocks.blobs].filter(([hash]) => hashes.has(hash)));
			return { projects, blobs, retainedIds: [] };
		}
	};
});

vi.stubGlobal('__APP_VERSION__', 'test');
vi.stubGlobal('__APP_COMMIT__', 'abc');
installWorkspaceCopy(mocks.projects, mocks.blobs);

const { manifest, images } = await equipmentFixture();
const character: StoredProject = {
	id: 'rig-backup',
	manifest,
	savedAt: '2026-11-01T00:00:00.000Z',
	origin: 'studio'
};
const artwork = await Promise.all(
	[...images].map(
		async ([hash, image]) =>
			[
				hash.slice(7),
				new Blob([new Uint8Array(await encodePngBytes(image))], { type: 'image/png' })
			] as const
	)
);

const session = 'session-a';
const signal = () => new AbortController().signal;
const restore = (planId: string, owner = session, abort = signal()) =>
	restoreLibraryBackup({ planId }, abort, owner);

async function backupFile(records: StoredProject[] = [character]) {
	for (const record of records) mocks.projects.set(record.id, record);
	for (const [hash, blob] of artwork) mocks.blobs.set(hash, blob);
	const { bytes } = await exportBackup([]);
	mocks.projects.clear();
	mocks.blobs.clear();
	return new File([new Uint8Array(bytes)], 'library.backup.zip');
}

async function preview(file: File) {
	mocks.pick.mockResolvedValueOnce(file);
	const { data } = await previewLibraryBackup({}, signal(), session);
	return data as {
		planId: string;
		expiresAt: number;
		entries: unknown[];
	};
}

beforeEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
	mocks.readAgentZip.mockReset();
	mocks.projects.clear();
	mocks.blobs.clear();
});

test('opens the selected backup for preview and adds a copy using only the exact plan in that session', async () => {
	const archived = {
		...character,
		id: 'rig-older',
		manifest: { ...manifest, format: 'pixeldoll/2' }
	} as unknown as StoredProject;
	const file = await backupFile([character, archived]);
	const current = { ...character, manifest: { ...manifest, name: 'Current' } };
	mocks.projects.set(current.id, current);
	const reviewed = await preview(file);

	expect(reviewed).toMatchObject({
		counts: { add: 0, copy: 1, skip: 0, blocked: 0 },
		archivedRecords: 1,
		entries: [{ id: character.id, name: manifest.name, action: 'copy' }]
	});
	expect(mocks.projects.size).toBe(1);
	expect(mocks.blobs.size).toBe(0);
	await expect(restore(reviewed.planId, 'session-b')).rejects.toMatchObject({ code: 'not_found' });
	await expect(restore(` ${reviewed.planId}`)).rejects.toMatchObject({ code: 'not_found' });

	const { data } = await restore(reviewed.planId);
	const added = [...mocks.projects.values()].find(({ id }) => id !== character.id)!;
	expect(data).toMatchObject({ addedCount: 1, added: [{ from: character.id, id: added.id }] });
	expect(added.manifest.name).toBe(`${manifest.name} (restored copy)`);
	expect(mocks.projects.get(current.id)).toEqual(current);
	expect(mocks.projects.size).toBe(2);
	expect(mocks.blobs.size).toBeGreaterThan(0);
	expect(mocks.refreshRestoredLibrary).toHaveBeenCalledTimes(1);
	await expect(restore(reviewed.planId)).rejects.toMatchObject({ code: 'not_found' });
});

test('restore keeps archived data only on request, and an archived pack saves on its own', async () => {
	const archived = {
		...character,
		id: 'rig-older',
		manifest: { ...manifest, format: 'pixeldoll/2' }
	} as unknown as StoredProject;
	const plain = await preview(await backupFile());
	await expect(
		restoreLibraryBackup({ planId: plain.planId, keepArchived: true }, signal(), session)
	).rejects.toMatchObject({ code: 'invalid' });

	// This test library is a workspace copy, which refuses to keep archives: that refusal shows the choice reached the
	// library write, which keeps nothing else from the plan either.
	const reviewed = await preview(await backupFile([character, archived]));
	await expect(
		restoreLibraryBackup({ planId: reviewed.planId, keepArchived: true }, signal(), session)
	).rejects.toThrow(/Cannot retain archives/);
	expect(mocks.projects.size).toBe(0);

	mocks.projects.clear();
	mocks.projects.set(archived.id, archived);
	const saved = await exportLibraryBackup({ archive: 1 }, signal(), session, 'Agent');
	expect(mocks.saveArtifact).toHaveBeenLastCalledWith(
		expect.anything(),
		expect.objectContaining({
			filename: expect.stringMatching(/^pixeldoll-[\d-]+\.archived\.zip$/)
		}),
		expect.anything(),
		'Agent'
	);
	expect(saved.data).toMatchObject({ result: 'saved', characters: 1, delivery: 'verified' });
	await expect(exportLibraryBackup({ archive: 2 }, signal(), session)).rejects.toMatchObject({
		code: 'not_found',
		message: expect.stringMatching(/1 archived data pack/)
	});
	const full = await exportLibraryBackup({}, signal(), session);
	expect(full.data).toMatchObject({ archivedPacks: 1 });
});

test('rejects stale, expired and superseded plans without writing or reusing them', async () => {
	const file = await backupFile();
	const first = await preview(file);
	const second = await preview(file);
	await expect(restore(first.planId)).rejects.toMatchObject({ code: 'not_found' });

	mocks.beforeTransaction.mockImplementationOnce(() => mocks.projects.set(character.id, character));
	await expect(restore(second.planId)).rejects.toMatchObject({ code: 'not_ready' });
	expect(mocks.projects.size).toBe(1);
	await expect(restore(second.planId)).rejects.toMatchObject({ code: 'not_found' });

	mocks.projects.clear();
	const expired = await preview(file);
	vi.spyOn(Date, 'now').mockReturnValue(expired.expiresAt);
	await expect(restore(expired.planId)).rejects.toMatchObject({ code: 'not_found' });
	expect(mocks.beforeTransaction).toHaveBeenCalledTimes(1);
	expect(mocks.projects.size).toBe(0);
	expect(mocks.blobs.size).toBe(0);
	expect(mocks.refreshRestoredLibrary).not.toHaveBeenCalled();
});

test('a named backup restores its preview snapshot under the current grant and restore signal', async () => {
	const file = await backupFile();
	const previewCall = new AbortController();
	const grantError = new AgentError(
		'Ask the user to reconnect or choose the folder in Settings > AI apps.',
		'needs_user'
	);
	const checkGrant = vi.fn((commitSignal: AbortSignal) => checkAbort(commitSignal));
	mocks.readAgentZip.mockResolvedValue({
		file,
		commit: async (save, commitSignal = previewCall.signal) => {
			checkGrant(commitSignal);
			return save();
		}
	});
	const previewNamed = async () => {
		const { data } = await previewLibraryBackup(
			{ fileName: file.name },
			previewCall.signal,
			session
		);
		return data as { planId: string; archiveSha256: string };
	};
	const first = await previewNamed();
	expect(first.archiveSha256).toBe(await sha256(await file.arrayBuffer()));
	expect(first).toMatchObject({
		counts: { add: 1 },
		entries: [{ id: character.id, action: 'add' }]
	});
	expect(mocks.readAgentZip).toHaveBeenLastCalledWith(file.name, previewCall.signal);
	expect(mocks.pick).not.toHaveBeenCalled();
	await expect(restore(first.planId, 'session-b')).rejects.toMatchObject({ code: 'not_found' });
	await expect(restore(` ${first.planId}`)).rejects.toMatchObject({ code: 'not_found' });
	expect(checkGrant).not.toHaveBeenCalled();

	checkGrant.mockImplementationOnce(() => {
		throw grantError;
	});
	await expect(restore(first.planId)).rejects.toMatchObject({
		code: 'needs_user',
		message: expect.stringContaining('Preview the backup again')
	});
	expect(mocks.beforeTransaction).not.toHaveBeenCalled();
	expect(mocks.projects.size).toBe(0);
	expect(mocks.blobs.size).toBe(0);
	await expect(restore(first.planId)).rejects.toMatchObject({ code: 'not_found' });

	const second = await previewNamed();
	previewCall.abort();
	const restoreSignal = signal();
	await expect(restore(second.planId, session, restoreSignal)).resolves.toMatchObject({
		data: { addedCount: 1, added: [{ from: character.id, id: character.id }] }
	});
	expect(checkGrant).toHaveBeenLastCalledWith(restoreSignal);
	expect(mocks.readAgentZip).toHaveBeenCalledTimes(2);
	await expect(restore(second.planId)).rejects.toMatchObject({ code: 'not_found' });
});

test('a backup file that becomes unreadable can be previewed again', async () => {
	const file = await backupFile();
	vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(
		new DOMException('The file changed.', 'NotReadableError')
	);
	await expect(preview(file)).rejects.toMatchObject({
		code: 'not_ready',
		message: expect.stringContaining('preview it again')
	});
	await expect(preview(file)).resolves.toMatchObject({ counts: { add: 1 } });
});

test('cancellation at the write boundary leaves characters and artwork unwritten', async () => {
	const reviewed = await preview(await backupFile());
	const stop = new AbortController();
	mocks.beforeTransaction.mockImplementationOnce(() => stop.abort());

	await expect(restore(reviewed.planId, session, stop.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(mocks.projects.size).toBe(0);
	expect(mocks.blobs.size).toBe(0);
	expect(mocks.refreshRestoredLibrary).not.toHaveBeenCalled();
	await expect(restore(reviewed.planId)).rejects.toMatchObject({ code: 'not_found' });
});

test('a long preview keeps its plan and full counts while limiting the details returned', async () => {
	const rows = Array.from({ length: 48 }, (_, i) => ({
		...character,
		id: `rig-${i}`,
		manifest: { ...manifest, name: '"😀'.repeat(320) }
	}));
	const reviewed = await preview(await backupFile(rows));
	expect(reviewed).toMatchObject({ counts: { add: rows.length }, detailsTruncated: true });
	expect(reviewed.entries.length).toBeGreaterThan(0);
	expect(reviewed.entries.length).toBeLessThan(rows.length);
	expect(new TextEncoder().encode(JSON.stringify(reviewed)).length).toBeLessThan(100 * 1024);
	await expect(restore(reviewed.planId)).resolves.toMatchObject({
		data: { addedCount: rows.length }
	});
});

test('the tool requires desktop and a session, and closes a canceled selection without a plan', async () => {
	mocks.isDesktop.mockReturnValueOnce(false);
	await expect(previewLibraryBackup({}, signal(), session)).rejects.toMatchObject({
		code: 'unsupported'
	});
	await expect(previewLibraryBackup({}, signal())).rejects.toMatchObject({ code: 'unsupported' });
	expect(mocks.pick).not.toHaveBeenCalled();
	mocks.pick.mockResolvedValueOnce(null);
	await expect(previewLibraryBackup({}, signal(), session)).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(mocks.projects.size).toBe(0);
});

test('export sends a private library backup through the confirmed desktop save path', async () => {
	mocks.projects.set(character.id, character);
	for (const [hash, blob] of artwork) mocks.blobs.set(hash, blob);
	const abort = signal();
	const result = await exportLibraryBackup({}, abort, session, 'Agent');

	expect(mocks.prepareWorkspaceExport).toHaveBeenCalledTimes(1);
	expect(mocks.saveArtifact).toHaveBeenCalledWith(
		mocks.savePicker.mock.results[0].value,
		{
			bytes: expect.any(Uint8Array),
			filename: expect.stringMatching(/\.backup\.zip$/),
			kind: 'zip'
		},
		abort,
		'Agent'
	);
	const [, { bytes }] = mocks.saveArtifact.mock.calls[0];
	expect((await readRestoreSource(bytes)).characters.has(character.id)).toBe(true);
	expect(result.data).toEqual({
		result: 'saved',
		filename: 'chosen.backup.zip',
		sizeBytes: 100,
		characters: 1,
		hasOmissions: false,
		delivery: 'verified',
		package: 'normal'
	});
});

const folderBackup = {
	delivery: 'folder',
	requestId: '00000000-0000-4000-8000-000000000000'
};

test('an invalid request or an unavailable backup grant stops before work or a picker', async () => {
	await expect(
		exportLibraryBackup({ delivery: 'folder' }, signal(), session)
	).rejects.toMatchObject({
		code: 'invalid'
	});
	await expect(
		exportLibraryBackup({ requestId: folderBackup.requestId }, signal(), session)
	).rejects.toMatchObject({ code: 'invalid' });
	expect(mocks.approvedBackupFolder).not.toHaveBeenCalled();
	mocks.approvedBackupFolder.mockRejectedValueOnce(
		new AgentError('Choose a backup folder.', 'needs_user')
	);
	await expect(exportLibraryBackup(folderBackup, signal(), session)).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect(mocks.prepareWorkspaceExport).not.toHaveBeenCalled();
	expect(mocks.savePicker).not.toHaveBeenCalled();
	expect(mocks.recoverBackupZip).not.toHaveBeenCalled();
	expect(mocks.writeBackupZip).not.toHaveBeenCalled();
});

test('folder delivery writes the private archive and replays its original summary without building again', async () => {
	mocks.projects.set(character.id, character);
	for (const [hash, blob] of artwork) mocks.blobs.set(hash, blob);
	const abort = signal();
	mocks.approvedBackupFolder.mockResolvedValueOnce({ id: 'backup-grant', name: 'Backups' });
	mocks.recoverBackupZip.mockResolvedValueOnce(null);
	mocks.writeBackupZip.mockImplementationOnce(
		async (_, filename, bytes, _signal, _request, summary) => ({
			filename,
			sizeBytes: bytes.byteLength,
			sha256: await sha256(bytes),
			...summary
		})
	);
	const first = await exportLibraryBackup(folderBackup, abort, session);
	const [grant, filename, bytes, writeSignal, request, summary] =
		mocks.writeBackupZip.mock.calls[0];
	expect(grant).toBe('backup-grant');
	expect(filename).toMatch(/\.backup\.zip$/);
	expect(writeSignal).toBe(abort);
	expect(request).toMatchObject({
		id: folderBackup.requestId,
		fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/)
	});
	expect(summary).toEqual({ characters: 1, hasOmissions: false });
	expect((await readRestoreSource(bytes)).characters.has(character.id)).toBe(true);
	const receipt = await mocks.writeBackupZip.mock.results[0].value;
	expect(first.data).toMatchObject({ result: 'saved', folder: 'Backups', ...receipt });

	mocks.projects.clear();
	mocks.approvedBackupFolder.mockResolvedValueOnce({ id: 'backup-grant', name: 'Backups' });
	mocks.recoverBackupZip.mockResolvedValueOnce({ ...receipt, replayed: true });
	expect((await exportLibraryBackup(folderBackup, signal(), session)).data).toEqual({
		result: 'saved',
		requestId: folderBackup.requestId,
		...receipt,
		replayed: true,
		folder: 'Backups',
		delivery: 'verified',
		package: 'normal'
	});
	expect(mocks.recoverBackupZip).toHaveBeenLastCalledWith(grant, request);
	expect(mocks.prepareWorkspaceExport).toHaveBeenCalledTimes(1);
	expect(mocks.writeBackupZip).toHaveBeenCalledTimes(1);
	expect(mocks.savePicker).not.toHaveBeenCalled();
});
