import { readFile } from 'node:fs/promises';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { approvedBackupFolder } from '../../src/desktop/agentExport.ts';
import { requestFilePicker } from '../../src/desktop/filePickerPrompt.ts';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import type { Project } from '../../src/lib/store/manifest.ts';
import {
	exportCharacterToDestination,
	exportItemToDestination,
	exportMoveToDestination,
	exportOriginalGenerations,
	saveShareMedia
} from '../../src/studio/automation/artifactTools.ts';

const {
	mount,
	unmount,
	invoke,
	download,
	downloadItem,
	downloadMove,
	downloadOutfit,
	exportSource,
	hasDesktopFeature,
	isDesktop,
	listed,
	missingCoverage,
	originals,
	ready,
	view
} = vi.hoisted(() => ({
	mount: vi.fn(),
	unmount: vi.fn(),
	invoke: vi.fn(),
	download: vi.fn(),
	downloadItem: vi.fn(),
	downloadMove: vi.fn(),
	downloadOutfit: vi.fn(),
	exportSource: vi.fn(),
	hasDesktopFeature: vi.fn(),
	isDesktop: vi.fn(),
	listed: vi.fn(),
	missingCoverage: vi.fn(),
	originals: vi.fn(),
	ready: vi.fn(),
	view: { project: null as Project | null, items: {} }
}));
vi.mock('svelte', () => ({ mount, unmount }));
vi.mock('whisper-i18n/svelte', () => ({ t: (key: string) => key }));
vi.mock('../../src/desktop/native.ts', () => ({ hasDesktopFeature, invoke, isDesktop }));
vi.mock('../../src/lib/renderer.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/renderer.ts')>()),
	hasDesktopFeature,
	isDesktop
}));
vi.mock('../../src/desktop/ui/ArtifactSaveDialog.svelte', () => ({ default: {} }));
vi.mock('../../src/studio/download.svelte.ts', () => ({
	downloadCharacterZip: download,
	downloadItemZip: downloadItem,
	downloadMoveZip: downloadMove,
	downloadOutfitZip: downloadOutfit,
	exportSource,
	originalGenerationsArchive: originals
}));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({
	listed,
	missingCoverage,
	savedOutfitSource: exportSource
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'fixture:s2', loading: false },
	ui: { dir: 'south' },
	view
}));

const write = vi.fn<(bytes: Uint8Array) => Promise<void>>();
const close = vi.fn<() => Promise<void>>();
const abort = vi.fn<() => Promise<void>>();
const createWritable = vi.fn(async () => ({ write, close, abort }));
const picker = vi.fn(async () => ({ name: 'user-selected', createWritable }));
const archive = { bytes: new Uint8Array([80, 75, 3, 4]), filename: 'export.zip', hasNotes: true };
let prompt: { choose(): void; cancel(): void } | undefined;
function chooseFile() {
	if (!prompt) throw new Error('The desktop save prompt did not open.');
	prompt.choose();
}
const exportZip = (signal = new AbortController().signal) =>
	exportCharacterToDestination(
		{ characterId: 'saved', engine: 'godot' },
		signal,
		'session',
		'AI app'
	);

beforeAll(async () => {
	const dir = new URL('../../public/fixtures/s2/', import.meta.url);
	view.project = await loadFixture((name) => readFile(new URL(name, dir)));
	view.items = { body: view.project.manifest.rig.baseItem };
});

beforeEach(() => {
	vi.resetAllMocks();
	prompt = undefined;
	vi.stubGlobal('window', { isSecureContext: true, showSaveFilePicker: picker });
	vi.stubGlobal('document', { body: {} });
	isDesktop.mockReturnValue(true);
	hasDesktopFeature.mockReturnValue(false);
	invoke.mockResolvedValue(undefined);
	mount.mockImplementation((_component, { props }) => {
		prompt = props;
		return {};
	});
	picker.mockResolvedValue({ name: 'user-selected', createWritable });
	createWritable.mockResolvedValue({ write, close, abort });
	write.mockResolvedValue(undefined);
	close.mockResolvedValue(undefined);
	abort.mockResolvedValue(undefined);
	download.mockImplementation(async (_id, _engine, _signal, deliver) => {
		await deliver({ ...archive, recovery: false });
		return 'saved';
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

test('folder delivery binds the chosen grant to the verified ZIP write without a picker', async () => {
	const receipt = {
		filename: archive.filename,
		sizeBytes: archive.bytes.length,
		sha256: 'a'.repeat(64)
	};
	invoke
		.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
		.mockResolvedValueOnce(receipt);
	const { signal } = new AbortController();
	const result = await exportCharacterToDestination(
		{ characterId: 'saved', engine: 'godot', delivery: 'folder' },
		signal
	);
	expect(invoke).toHaveBeenLastCalledWith('desktop_write_export_zip', archive.bytes, {
		headers: { 'x-pixeldoll-grant': 'chosen-grant', 'x-pixeldoll-filename': 'export.zip' }
	});
	expect(mount).not.toHaveBeenCalled();
	const missing = [{ itemId: 'cloak', item: 'Cloak', moveId: 'walk', directions: ['south'] }];
	expect(missingCoverage).toHaveBeenCalledWith('saved');
	expect(result.data).toEqual({
		result: 'saved',
		characterId: 'saved',
		engine: 'godot',
		hasNotes: true,
		...receipt,
		// The folder's display name, never its path, so the agent can say where the ZIP went.
		folder: 'Exports',
		delivery: 'verified',
		package: 'normal'
	});
	// A ZIP with notes names the item moves it has no frames for.
	invoke
		.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
		.mockResolvedValueOnce(receipt);
	missingCoverage.mockResolvedValueOnce({ missingCoverage: missing });
	expect(
		(
			await exportCharacterToDestination(
				{ characterId: 'saved', engine: 'godot', delivery: 'folder' },
				signal
			)
		).data
	).toMatchObject({ result: 'saved', missingCoverage: missing });
});

test('only a current Backup folder grant can approve a private ZIP write', async () => {
	// A ready export grant does not approve a backup write.
	invoke.mockImplementation(async (command) =>
		command === 'desktop_export_folder_status' ? { id: 'ordinary', ready: true } : null
	);
	await expect(approvedBackupFolder()).rejects.toMatchObject({ code: 'needs_user' });
	expect(invoke.mock.calls).toEqual([['desktop_backup_folder_status']]);
});

test('folder export recovers the original ZIP result without rebuilding the character', async () => {
	const receipt = {
		filename: archive.filename,
		sizeBytes: archive.bytes.length,
		sha256: 'a'.repeat(64),
		recovery: true,
		hasNotes: true,
		replayed: true
	};
	const id = 'abc12345-67ab-4def-8012-123456789abc';
	invoke
		.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
		.mockResolvedValueOnce(receipt);
	const result = await exportCharacterToDestination(
		{ characterId: 'saved', engine: 'godot', delivery: 'folder', requestId: id },
		new AbortController().signal
	);
	expect(invoke).toHaveBeenLastCalledWith('desktop_recover_export_zip', {
		grantId: 'chosen-grant',
		request: { id, fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) }
	});
	expect(ready).not.toHaveBeenCalled();
	expect(download).not.toHaveBeenCalled();
	const { recovery: _recovery, ...delivery } = receipt;
	expect(result.data).toEqual({
		...delivery,
		result: 'recovery_saved',
		engine: 'godot',
		characterId: 'saved',
		requestId: id,
		folder: 'Exports',
		delivery: 'verified',
		package: 'recovery',
		packageNote: expect.stringContaining('recovered artwork only')
	});
});

test.each([
	['export_receipt_changed', 'needs_user', /does not match/],
	['export_request_other_grant', 'invalid', /earlier export-folder approval/]
])(
	'folder export reports a terminal recovery failure for %s',
	async (nativeError, code, message) => {
		invoke
			.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
			.mockRejectedValueOnce(nativeError);
		await expect(
			exportCharacterToDestination(
				{
					characterId: 'saved',
					delivery: 'folder',
					requestId: 'abc12345-67ab-4def-8012-123456789abc'
				},
				new AbortController().signal
			)
		).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
		expect(download).not.toHaveBeenCalled();
	}
);

test.each([
	['export_request_name_taken', 'needs_user', /already uses the name/],
	['export_publish_uncertain', 'not_ready', /may have been saved.*same arguments and requestId/],
	['export_publish_failed', 'failed', /was not saved.*same arguments and requestId/]
])('folder export reports the write outcome for %s', async (nativeError, code, message) => {
	invoke
		.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
		.mockResolvedValueOnce(null)
		.mockRejectedValueOnce(nativeError);
	await expect(
		exportCharacterToDestination(
			{
				characterId: 'saved',
				delivery: 'folder',
				requestId: 'abc12345-67ab-4def-8012-123456789abc'
			},
			new AbortController().signal
		)
	).rejects.toMatchObject({ code, message: expect.stringMatching(message) });
	expect(invoke).toHaveBeenLastCalledWith(
		'desktop_write_export_zip',
		archive.bytes,
		expect.anything()
	);
});

test('ZIP reports the picked filename only after the staged write closes', async () => {
	let confirmWrite!: () => void;
	close.mockReturnValue(new Promise<void>((resolve) => (confirmWrite = resolve)));
	const result = exportZip();
	const delivered = vi.fn();
	void result.then(delivered);
	await vi.waitFor(() => expect(prompt).toBeDefined());
	expect(invoke).toHaveBeenCalledWith('desktop_show');
	expect(picker).not.toHaveBeenCalled();
	chooseFile();
	await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(delivered).not.toHaveBeenCalled();
	confirmWrite();
	expect(await result).toEqual({
		data: {
			result: 'saved',
			characterId: 'saved',
			engine: 'godot',
			filename: 'user-selected',
			sizeBytes: 4,
			hasNotes: true,
			delivery: 'verified',
			package: 'normal'
		}
	});
	expect(write).toHaveBeenCalledWith(archive.bytes);
	expect(listed).toHaveBeenCalledWith('saved');
});

test('confirmed outfit ZIP identifies the saved outfit alongside the committed file', async () => {
	const project = view.project!;
	const outfitId = project.manifest.presets[0].id;
	const source = { id: 'saved', project };
	const signal = new AbortController().signal;
	exportSource.mockResolvedValue(source);
	downloadOutfit.mockImplementation(async (_id, { deliver }) => {
		await deliver({ ...archive, recovery: false });
		return 'saved';
	});
	const result = exportCharacterToDestination({ characterId: source.id, outfitId }, signal);
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	await expect(result).resolves.toMatchObject({
		data: { result: 'saved', characterId: source.id, outfitId, filename: 'user-selected' }
	});
	expect(exportSource).toHaveBeenCalledWith(source.id, outfitId, signal);
	expect(downloadOutfit).toHaveBeenCalledWith(
		outfitId,
		expect.objectContaining({ source, signal })
	);
	expect(download).not.toHaveBeenCalled();
});

test('scoped ZIPs validate stored IDs and use the requested character snapshot for a confirmed save', async () => {
	const project = structuredClone(view.project!);
	const walk = project.manifest.rig.animations.find(({ id }) => id === 'walk')!;
	project.manifest.rig.animations.push({ ...walk, id: 'fixture-state', kind: 'state' });
	const item = project.manifest.items.find(
		(entry) =>
			entry.id !== project.manifest.rig.baseItem && !entry.variantOf && entry.status === 'accepted'
	)!;
	const source = { project };
	exportSource.mockResolvedValue(source);
	const signal = new AbortController().signal;
	const characterId = 'different-saved-character';
	await expect(
		exportItemToDestination({ characterId, itemId: project.manifest.rig.baseItem }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	await expect(
		exportMoveToDestination({ characterId, clipId: 'unknown' }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(mount).not.toHaveBeenCalled();

	const cases = [
		{ run: exportItemToDestination, key: 'itemId', id: item.id, build: downloadItem },
		{ run: exportMoveToDestination, key: 'clipId', id: 'walk', build: downloadMove },
		{ run: exportMoveToDestination, key: 'clipId', id: 'fixture-state', build: downloadMove }
	];
	for (const { run, key, id, build } of cases) {
		prompt = undefined;
		write.mockClear();
		build.mockImplementation(async (_id, { deliver }) => {
			await deliver({ ...archive, recovery: false });
			return 'saved';
		});
		const result = run({ characterId, [key]: id }, signal);
		await vi.waitFor(() => expect(prompt).toBeDefined());
		expect(exportSource).toHaveBeenLastCalledWith(characterId);
		expect(build).toHaveBeenCalledWith(
			id,
			expect.objectContaining({ characterId, source, signal })
		);
		expect(write).not.toHaveBeenCalled();
		chooseFile();
		expect((await result).data).toMatchObject({
			result: 'saved',
			characterId,
			[key]: id,
			filename: 'user-selected',
			delivery: 'verified',
			package: 'normal'
		});
	}
});

test('recovery is reported as artwork only and a failed close discards staged bytes', async () => {
	download.mockImplementation(async (_id, _engine, _signal, deliver) => {
		await deliver({ ...archive, recovery: true });
		return 'recovery';
	});
	const recovery = exportZip();
	await vi.waitFor(() => expect(prompt).toBeDefined());
	expect(prompt).toHaveProperty('recovery', true);
	chooseFile();
	expect((await recovery).data).toMatchObject({
		result: 'recovery_saved',
		delivery: 'verified',
		package: 'recovery'
	});

	close.mockRejectedValue(new DOMException('private path', 'NotAllowedError'));
	prompt = undefined;
	const failed = exportZip();
	const rejection = expect(failed).rejects.toMatchObject({ code: 'failed' });
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	await rejection;
	expect(abort).toHaveBeenCalledOnce();
});

test('picker cancellation and a late selection after disconnect never write bytes', async () => {
	picker.mockRejectedValueOnce(new DOMException('', 'AbortError'));
	const canceled = expect(exportZip()).rejects.toMatchObject({ code: 'canceled' });
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	await canceled;
	expect(createWritable).not.toHaveBeenCalled();

	const controller = new AbortController();
	let select!: () => void;
	picker.mockReturnValue(
		new Promise((resolve) => (select = () => resolve({ name: 'late', createWritable })))
	);
	prompt = undefined;
	const late = expect(exportZip(controller.signal)).rejects.toMatchObject({ code: 'canceled' });
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	controller.abort();
	await late;
	select();
	await Promise.resolve();
	expect(createWritable).not.toHaveBeenCalled();
	expect(unmount).toHaveBeenCalledTimes(2);
});

test('an abort during write discards the staged bytes before close', async () => {
	const controller = new AbortController();
	write.mockImplementation(async () => controller.abort());
	const failure = expect(exportZip(controller.signal)).rejects.toMatchObject({ code: 'canceled' });
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	await failure;
	expect(close).not.toHaveBeenCalled();
	expect(abort).toHaveBeenCalledOnce();
});

test('unsupported environments fail before building an export', async () => {
	isDesktop.mockReturnValueOnce(false);
	await expect(exportZip()).rejects.toMatchObject({ code: 'unsupported' });
	vi.stubGlobal('window', { isSecureContext: true });
	await expect(exportZip()).rejects.toMatchObject({ code: 'unsupported' });
	expect(download).not.toHaveBeenCalled();
});

test('a shell advertising native Save As saves through its dialog only where the webview has no picker', async () => {
	hasDesktopFeature.mockImplementation((feature) => feature === 'native-save-as');
	// Windows: the webview picker stays the route even when the shell could save natively.
	const windows = exportZip();
	await vi.waitFor(() => expect(prompt).toBeDefined());
	chooseFile();
	expect((await windows).data).toMatchObject({ filename: 'user-selected' });
	expect(invoke).not.toHaveBeenCalledWith(
		'desktop_save_artifact',
		expect.anything(),
		expect.anything()
	);

	// macOS and Linux: no picker, so the confirmed click hands the bytes to the shell's dialog.
	vi.stubGlobal('window', { isSecureContext: true });
	prompt = undefined;
	invoke.mockImplementation(async (command) =>
		command === 'desktop_save_artifact' ? { name: 'Hero.zip', sizeBytes: 4 } : undefined
	);
	const native = exportZip();
	await vi.waitFor(() => expect(prompt).toBeDefined());
	expect(invoke).not.toHaveBeenCalledWith(
		'desktop_save_artifact',
		expect.anything(),
		expect.anything()
	);
	chooseFile();
	expect((await native).data).toMatchObject({
		result: 'saved',
		filename: 'Hero.zip',
		sizeBytes: 4,
		delivery: 'verified'
	});
	expect(invoke).toHaveBeenCalledWith('desktop_save_artifact', archive.bytes, {
		headers: { 'x-pixeldoll-filename': 'export.zip' }
	});
	expect(picker).toHaveBeenCalledOnce();

	// Closing the shell's dialog is a cancel, and a name without the file type is a failure, not a save.
	for (const [reply, code] of [
		[() => Promise.resolve(null), 'canceled'],
		[() => Promise.reject('save_wrong_type'), 'failed'],
		[() => Promise.reject('save_busy'), 'busy']
	] as const) {
		prompt = undefined;
		invoke.mockImplementation((command) =>
			command === 'desktop_save_artifact' ? reply() : Promise.resolve(undefined)
		);
		const result = exportZip();
		await vi.waitFor(() => expect(prompt).toBeDefined());
		chooseFile();
		await expect(result).rejects.toMatchObject({ code });
	}
});

test('share encodes real PNG and GIF bytes from the studio fixture', async () => {
	for (const [format, signature] of [
		['png', [137, 80, 78, 71]],
		['gif', [71, 73, 70, 56]]
	] as const) {
		prompt = undefined;
		const share = saveShareMedia({ format, clipId: 'walk' }, new AbortController().signal);
		await vi.waitFor(() => expect(prompt).toBeDefined());
		chooseFile();
		expect((await share).data).toMatchObject({
			result: 'saved',
			format,
			clipId: 'walk',
			direction: 'south'
		});
		expect(Array.from(write.mock.lastCall![0].slice(0, 4))).toEqual(signature);
		expect(picker).toHaveBeenLastCalledWith(
			expect.objectContaining({
				types: [{ accept: { [`image/${format}`]: [`.${format}`] } }]
			})
		);
	}
});

test('an open picker rejects another request and times out before the broker deadline', async () => {
	vi.useFakeTimers();
	const signal = new AbortController().signal;
	const open = vi.fn(() => ({}));
	const expired = expect(requestFilePicker(open, signal)).rejects.toMatchObject({
		code: 'needs_user'
	});
	await expect(requestFilePicker(open, signal)).rejects.toMatchObject({ code: 'busy' });
	await vi.advanceTimersByTimeAsync(90_000);
	await expired;
	expect(open).toHaveBeenCalledOnce();
	expect(unmount).toHaveBeenCalledOnce();
});

test('item and Move ZIPs save to the approved folder and recover by requestId without rebuilding', async () => {
	const project = structuredClone(view.project!);
	exportSource.mockResolvedValue({ project });
	downloadMove.mockImplementation(async (_id, { deliver }) => {
		await deliver({ ...archive, hasNotes: false, recovery: false });
		return 'saved';
	});
	const receipt = { filename: 'walk.zip', sizeBytes: 4, sha256: 'b'.repeat(64) };
	const requestId = 'abc12345-67ab-4def-8012-123456789abc';
	const request = { characterId: 'saved', clipId: 'walk', delivery: 'folder', requestId };
	const grant = { id: 'chosen-grant', name: 'Exports', ready: true };
	invoke.mockResolvedValueOnce(grant).mockResolvedValueOnce(null).mockResolvedValueOnce(receipt);
	const signal = new AbortController().signal;
	expect((await exportMoveToDestination(request, signal)).data).toEqual({
		result: 'saved',
		characterId: 'saved',
		clipId: 'walk',
		requestId,
		folder: 'Exports',
		hasNotes: false,
		...receipt,
		delivery: 'verified',
		package: 'normal'
	});
	expect(mount).not.toHaveBeenCalled();
	const [, , { headers }] = invoke.mock.lastCall!;
	expect(headers).toMatchObject({
		'x-pixeldoll-grant': 'chosen-grant',
		'x-pixeldoll-request': requestId,
		'x-pixeldoll-recovery': '0'
	});
	const fingerprint = headers['x-pixeldoll-fingerprint'];

	// The same id and arguments recover the saved ZIP; the fingerprint names the tool, so an item export cannot match it.
	downloadMove.mockClear();
	invoke
		.mockResolvedValueOnce(grant)
		.mockResolvedValueOnce({ ...receipt, recovery: false, hasNotes: false, replayed: true });
	expect((await exportMoveToDestination(request, signal)).data).toMatchObject({
		result: 'saved',
		replayed: true,
		filename: 'walk.zip'
	});
	expect(invoke).toHaveBeenLastCalledWith('desktop_recover_export_zip', {
		grantId: 'chosen-grant',
		request: { id: requestId, fingerprint }
	});
	expect(downloadMove).not.toHaveBeenCalled();
	invoke.mockResolvedValueOnce(grant).mockResolvedValueOnce(null);
	await exportItemToDestination(
		{ characterId: 'saved', itemId: 'walk', delivery: 'folder', requestId },
		signal
	).catch(() => {});
	expect(invoke.mock.calls.at(-1)![1].request.fingerprint).not.toBe(fingerprint);

	await expect(
		exportItemToDestination({ characterId: 'saved', itemId: 'x', requestId }, signal)
	).rejects.toMatchObject({ code: 'invalid' });
});

test('share saves a PNG sheet of every Move in every direction to the approved folder', async () => {
	const receipt = { filename: 'sheet.png', sizeBytes: 8, sha256: 'c'.repeat(64) };
	invoke
		.mockResolvedValueOnce({ id: 'chosen-grant', name: 'Exports', ready: true })
		.mockResolvedValueOnce(receipt);
	const result = await saveShareMedia(
		{ format: 'png', clipId: 'all-moves', direction: 'all', delivery: 'folder' },
		new AbortController().signal
	);
	expect(result.data).toMatchObject({
		result: 'saved',
		clipId: 'all-moves',
		direction: 'all',
		folder: 'Exports',
		...receipt,
		delivery: 'verified'
	});
	const [command, bytes, { headers }] = invoke.mock.lastCall!;
	expect(command).toBe('desktop_write_export_zip');
	expect(Array.from((bytes as Uint8Array).slice(0, 4))).toEqual([137, 80, 78, 71]);
	expect(decodeURIComponent(headers['x-pixeldoll-filename'])).toMatch(
		/share\.allMoves.*stage\.allDirections.*\.png$/
	);
	expect(mount).not.toHaveBeenCalled();
});

test('original generations save to the approved folder, and say so when none are kept', async () => {
	const grant = { id: 'chosen-grant', name: 'Exports', ready: true };
	const receipt = { filename: 'originals.zip', sizeBytes: 4, sha256: 'c'.repeat(64) };
	const request = { delivery: 'folder', requestId: 'abc12345-67ab-4def-8012-123456789abc' };
	const signal = new AbortController().signal;
	originals.mockResolvedValueOnce({ bytes: archive.bytes, filename: 'originals.zip', without: 2 });
	invoke.mockResolvedValueOnce(grant).mockResolvedValueOnce(null).mockResolvedValueOnce(receipt);
	expect((await exportOriginalGenerations(request, signal)).data).toMatchObject({
		result: 'saved',
		folder: 'Exports',
		notIncluded: 2,
		...receipt,
		delivery: 'verified'
	});
	originals.mockResolvedValueOnce(null);
	invoke.mockResolvedValueOnce(grant).mockResolvedValueOnce(null);
	await expect(
		exportOriginalGenerations(
			{ ...request, requestId: 'abc12345-67ab-4def-8012-123456789abd' },
			signal
		)
	).rejects.toMatchObject({ code: 'not_found' });
});
