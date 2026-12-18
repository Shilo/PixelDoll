import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installWorkspaceCopy, ZIP_IMPORT_RECEIPT_PREFIX } from '../../src/lib/store/db.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import { cellHash } from '../../src/lib/rig/rig.ts';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import { MAX_ZIP_BYTES, zip as packZip } from '../../src/lib/store/zip.ts';
import {
	importLocalCharacter,
	inspectLocalCharacterZip
} from '../../src/studio/automation/localImport.ts';
import { archive, archiveZip, cell } from './import-fixtures.ts';

const { isDesktop, pickFile, refreshProjects, toast, onEncode } = vi.hoisted(() => ({
	isDesktop: vi.fn(() => true),
	pickFile: vi.fn<(signal: AbortSignal) => Promise<File | null>>(),
	refreshProjects: vi.fn(async () => true),
	toast: vi.fn(),
	onEncode: vi.fn()
}));
const readAgentZip = vi.hoisted(() => vi.fn());
vi.mock('../../src/desktop/native.ts', () => ({ isDesktop }));
vi.mock('../../src/desktop/agentFolder.ts', () => ({ readAgentZip }));
vi.mock('../../src/desktop/localImportPicker.ts', () => ({ pickLocalCharacterZip: pickFile }));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/state.svelte.ts', () => ({ refreshProjects, toast }));
vi.mock('../../src/lib/store/workspace-mode.ts', () => ({ workspaceCopy: true }));
vi.mock('../../src/lib/image/pngraw.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../src/lib/image/pngraw.ts')>();
	return {
		...actual,
		encodePngBytes: (...args: Parameters<typeof actual.encodePngBytes>) => {
			onEncode();
			return actual.encodePngBytes(...args);
		}
	};
});

const projects = new Map<string, StoredProject>();
const blobs = new Map<string, Blob>();
installWorkspaceCopy(projects, blobs);
const bytes = await archiveZip(cell());
const zip = () => new File([new Uint8Array(bytes)], 'character.zip');
const run = (controller = new AbortController()) => importLocalCharacter({}, controller.signal);

beforeEach(() => {
	vi.clearAllMocks();
	readAgentZip.mockReset();
	projects.clear();
	blobs.clear();
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

test('imports the chosen ZIP and returns the exact new project ID even if refresh fails', async () => {
	pickFile.mockResolvedValueOnce(zip()).mockResolvedValueOnce(zip());
	const first = await run();
	refreshProjects.mockResolvedValueOnce(false);
	const second = await run();
	const [firstId, secondId] = [...projects.keys()];

	expect(first.data).toEqual({ characterId: firstId, libraryRefreshed: true });
	expect(second.data).toEqual({ characterId: secondId, libraryRefreshed: false });
	expect(firstId).not.toBe(secondId);
	expect(projects.get(secondId)?.manifest.name).toBe('Quality check');
	expect(blobs.size).toBeGreaterThan(0);
});

test('imports from the approved folder through the same library write without opening a picker', async () => {
	const commit = vi.fn((save: () => Promise<string>) => save());
	readAgentZip.mockResolvedValueOnce({ file: zip(), commit });
	const { signal } = new AbortController();
	const result = await importLocalCharacter({ fileName: 'character.zip' }, signal);

	expect(readAgentZip).toHaveBeenCalledWith('character.zip', signal);
	expect(pickFile).not.toHaveBeenCalled();
	expect(commit).toHaveBeenCalledOnce();
	expect(projects.size).toBe(1);
	expect(result.data).toMatchObject({
		characterId: [...projects.keys()][0],
		libraryRefreshed: true,
		review: { clipCount: expect.any(Number), warnings: expect.any(Array) }
	});
});

test('previews and saves standing artwork through intake with an explicit body and facing', async () => {
	const data = await packZip([{ name: 'fox-east.png', data: await encodePngBytes(cell()) }]);
	const file = new File([new Uint8Array(data)], 'artwork.zip');
	const commit = vi.fn((save: () => Promise<string>) => save());
	readAgentZip.mockResolvedValue({ file, commit });
	const { signal } = new AbortController();
	const input = {
		fileName: file.name,
		artwork: { name: 'Fox', body: 'four-legged', view: 'side' }
	};
	const inspection = await inspectLocalCharacterZip(input, signal);
	const archiveSha256 = await sha256(data);
	expect(inspection.data).toMatchObject({ name: 'Fox', directions: ['east'], archiveSha256 });
	expect(projects.size).toBe(0);
	const result = await importLocalCharacter(
		{ ...input, archiveSha256, directions: ['east', 'west'], mirrored: ['west'] },
		signal
	);
	const { characterId } = result.data as { characterId: string };
	expect(projects.get(characterId)?.manifest).toMatchObject({
		name: 'Fox',
		rig: {
			view: 'side',
			template: 'lion',
			directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }]
		}
	});
	expect(blobs.size).toBeGreaterThan(0);
	expect(commit).toHaveBeenCalledOnce();
	expect(pickFile).not.toHaveBeenCalled();
});

test('a ZIP selection is bound to the inspected bytes and imports only the requested poses and Moves', async () => {
	const [metadata, ...frames] = await archive(cell());
	const original = JSON.parse(new TextDecoder().decode(metadata.data));
	const south = original.frames.rotations.south as string;
	const states = ['Idle', 'Ready', 'Rest', 'Side'].map((name) => ({
		character: {
			...original.character,
			id: name.toLowerCase(),
			name,
			view: name === 'Idle' ? undefined : name === 'Side' ? 'side' : 'low top-down'
		},
		frames: {
			rotations: original.frames.rotations,
			animations: { [`move-${name.toLowerCase()}`]: { south: [south, south] } }
		}
	}));
	const data = await packZip([
		{
			...metadata,
			data: new TextEncoder().encode(JSON.stringify({ name: 'Three States', states }))
		},
		...frames
	]);
	const file = new File([new Uint8Array(data)], 'choices.zip');
	const commit = vi.fn((save: () => Promise<string>) => save());
	const input = { fileName: file.name };
	const { signal } = new AbortController();
	readAgentZip.mockResolvedValueOnce({ file, commit });
	const inspection = await inspectLocalCharacterZip(input, signal);
	expect(inspection.data).toMatchObject({
		states: states.map(({ character }) => ({ id: character.id, name: character.name }))
	});
	readAgentZip.mockResolvedValueOnce({ file, commit });
	const alternate = await inspectLocalCharacterZip({ ...input, standingStateId: 'ready' }, signal);
	expect(alternate.data).toMatchObject({
		standingStateId: 'ready',
		scope: 'standing-items-and-compatibility',
		states: expect.arrayContaining([
			expect.objectContaining({ id: 'rest', poseCompatible: true, movesCompatible: true }),
			expect.objectContaining({ id: 'side', poseCompatible: false, movesCompatible: false })
		])
	});
	readAgentZip.mockResolvedValueOnce({ file, commit });
	await expect(
		inspectLocalCharacterZip({ ...input, standingStateId: 'missing' }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(projects.size).toBe(0);
	expect(commit).not.toHaveBeenCalled();
	const { archiveSha256 } = inspection.data as { archiveSha256: string };
	const selection = { standingStateId: 'ready', moveStateIds: ['idle'], poseStateIds: ['rest'] };

	readAgentZip.mockResolvedValueOnce({ file: zip(), commit });
	await expect(
		importLocalCharacter({ ...input, archiveSha256, selection }, signal)
	).rejects.toMatchObject({ code: 'not_ready', message: expect.stringContaining('checksum') });
	expect(projects.size).toBe(0);
	expect(commit).not.toHaveBeenCalled();

	readAgentZip.mockResolvedValueOnce({ file, commit });
	await expect(
		importLocalCharacter(
			{
				...input,
				archiveSha256,
				selection: { ...selection, poseStateIds: ['side'] }
			},
			signal
		)
	).rejects.toMatchObject({
		code: 'invalid',
		message: expect.stringContaining('revise the selection')
	});
	expect(projects.size).toBe(0);
	expect(toast).not.toHaveBeenCalled();

	readAgentZip.mockResolvedValueOnce({ file, commit });
	const imported = await importLocalCharacter(
		{ ...input, archiveSha256: archiveSha256.toUpperCase(), selection },
		signal
	);
	expect(imported.data).toMatchObject({
		review: {
			standingStateId: 'ready',
			clips: expect.arrayContaining([
				expect.objectContaining({ id: 'move-idle', kind: 'move' }),
				expect.objectContaining({ kind: 'state' })
			])
		}
	});
	const [saved] = projects.values();
	expect(saved.manifest.name).toBe('Three States');
	expect(saved.manifest.rig.animations.map(({ id }) => id)).not.toContain('move-rest');
	expect(saved.manifest.rig.animations.map(({ id }) => id)).not.toContain('move-ready');
	expect(pickFile).not.toHaveBeenCalled();
});

test('selects exact Wardrobe items without saving excluded outfit entries or image blobs', async () => {
	const { project } = await readCharacterZip(bytes);
	const { manifest, images } = project;
	const body = manifest.items.find(({ id }) => id === manifest.rig.baseItem)!;
	const aLayer = body.layers[0];
	const original = images.get(aLayer.cells!.default.south![0]!)!;
	const removedImage = structuredClone(original);
	const opaque = removedImage.data.findIndex((value, i) => i % 4 === 3 && value === 255);
	removedImage.data[opaque - 3] = removedImage.data[opaque - 3]! ^ 1;
	const removedHash = await cellHash(removedImage);
	images.set(removedHash, removedImage);
	for (const [id, name, slot, z, category] of [
		['hat', 'Hat', 'head', 130, 'rigid'],
		['cape', 'Cape', 'back', 90, 'worn']
	] as const) {
		manifest.slots.push({ id: slot, z, class: category });
		const item = { ...structuredClone(body), id, name, slot, materials: [] };
		if (id === 'cape') item.layers[0].cells!.default.south = [removedHash];
		manifest.items.push(item);
		manifest.presets[0].items[slot] = id;
	}
	const data = await packZip(await projectEntries(project));
	const file = new File([new Uint8Array(data)], 'wardrobe.zip');
	const fileArg = { fileName: file.name };
	const { signal } = new AbortController();
	const commit = vi.fn((save: () => Promise<string>) => save());
	readAgentZip.mockResolvedValue({ file, commit });
	const preview = await inspectLocalCharacterZip(fileArg, signal);
	expect(preview.data).toMatchObject({
		items: [
			{ id: 'hat', name: 'Hat', slot: 'head' },
			{ id: 'cape', name: 'Cape', slot: 'back' }
		],
		itemCount: 2
	});
	const { archiveSha256 } = preview.data as { archiveSha256: string };
	await expect(
		importLocalCharacter({ ...fileArg, archiveSha256, itemIds: ['missing'] }, signal)
	).rejects.toMatchObject({ code: 'not_found' });
	expect(commit).not.toHaveBeenCalled();

	const result = await importLocalCharacter(
		{ ...fileArg, archiveSha256, itemIds: ['hat'] },
		signal
	);
	expect(result.data).toMatchObject({ review: { itemCount: 1, items: [{ id: 'hat' }] } });
	const [saved] = projects.values();
	expect(saved.manifest.items.map(({ id }) => id)).toEqual([body.id, 'hat']);
	expect(saved.manifest.presets[0].items.head).toBe('hat');
	expect(saved.manifest.presets[0].items.back).toBeNull();
	expect(blobs.has(removedHash.slice(7))).toBe(false);
});

test('a retry recovers its committed character and review without reopening the ZIP', async () => {
	const requestId = crypto.randomUUID();
	const args = { requestId, fileName: 'character.zip', archiveSha256: await sha256(bytes) };
	const commit = vi.fn((save: () => Promise<string>) => save());
	const controller = new AbortController();
	readAgentZip.mockResolvedValueOnce({ file: zip(), commit });
	onEncode.mockImplementationOnce(() => controller.abort());
	await expect(importLocalCharacter(args, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(projects.size).toBe(0);

	const { signal } = new AbortController();
	readAgentZip.mockResolvedValueOnce({ file: zip(), commit });
	const saved = await importLocalCharacter(args, signal);
	expect(saved.data).toMatchObject({ requestId, replayed: false, review: expect.any(Object) });
	expect(projects.has(ZIP_IMPORT_RECEIPT_PREFIX + requestId)).toBe(true);
	expect(await importLocalCharacter(args, signal)).toMatchObject({
		data: { ...(saved.data as object), replayed: true }
	});
	await expect(importLocalCharacter({ ...args, itemIds: [] }, signal)).rejects.toMatchObject({
		code: 'invalid'
	});
	expect(readAgentZip).toHaveBeenCalledTimes(2);
	expect([...projects.keys()].filter((id) => id.startsWith('rig-'))).toHaveLength(1);
	const { characterId } = saved.data as { characterId: string };
	projects.delete(characterId);
	await expect(importLocalCharacter(args, signal)).rejects.toMatchObject({ code: 'not_found' });
	expect(readAgentZip).toHaveBeenCalledTimes(2);
});

test('an overlapping retry waits for the first import before attempting a file read', async () => {
	let pending = Promise.resolve();
	const request = vi.fn((_name: string, _options: LockOptions, work: () => Promise<unknown>) => {
		const current = pending.then(work);
		pending = current.then(
			() => undefined,
			() => undefined
		);
		return current;
	});
	vi.stubGlobal('navigator', { locks: { request } });
	const args = {
		requestId: crypto.randomUUID(),
		fileName: 'character.zip',
		archiveSha256: await sha256(bytes)
	};
	readAgentZip.mockResolvedValueOnce({
		file: zip(),
		commit: (save: () => Promise<string>) => save()
	});
	const signal = new AbortController().signal;
	const [original, repeat] = await Promise.all([
		importLocalCharacter(args, signal),
		importLocalCharacter(args, signal)
	]);
	expect(original.data).toMatchObject({ replayed: false });
	expect(repeat.data).toMatchObject({ ...(original.data as object), replayed: true });
	expect(readAgentZip).toHaveBeenCalledOnce();
});

test('rejects non-desktop calls and respects cancellation without reading a file', async () => {
	isDesktop.mockReturnValueOnce(false);
	await expect(run()).rejects.toMatchObject({ code: 'unsupported' });
	expect(pickFile).not.toHaveBeenCalled();

	pickFile.mockResolvedValueOnce(null);
	await expect(run()).rejects.toMatchObject({ code: 'canceled' });
	expect(projects.size).toBe(0);
	expect(refreshProjects).not.toHaveBeenCalled();
});

test('rejects an oversized file before reading and a malformed ZIP before saving', async () => {
	const oversized = zip();
	vi.spyOn(oversized, 'size', 'get').mockReturnValue(MAX_ZIP_BYTES + 1);
	const read = vi.spyOn(oversized, 'arrayBuffer');
	pickFile.mockResolvedValueOnce(oversized).mockResolvedValueOnce(new File(['broken'], 'bad.zip'));

	await expect(run()).rejects.toMatchObject({ translation: { key: 'zip.tooLarge' } });
	expect(read).not.toHaveBeenCalled();
	await expect(run()).rejects.toThrow();
	expect(projects.size).toBe(0);
	expect(blobs.size).toBe(0);
	expect(refreshProjects).not.toHaveBeenCalled();
});

test('cancellation while encoding the save prevents writes and a library refresh', async () => {
	const controller = new AbortController();
	pickFile.mockResolvedValueOnce(zip());
	onEncode.mockImplementationOnce(() => controller.abort());

	await expect(run(controller)).rejects.toMatchObject({ code: 'canceled' });
	expect(onEncode).toHaveBeenCalled();
	expect(projects.size).toBe(0);
	expect(blobs.size).toBe(0);
	expect(refreshProjects).not.toHaveBeenCalled();
});

test('imports only the chosen directions, drawing a mirrored one from its partner', async () => {
	const { signal } = new AbortController();
	const folder = () => ({ file: zip(), commit: (save: () => Promise<string>) => save() });
	readAgentZip.mockResolvedValueOnce(folder());
	const inspected = await inspectLocalCharacterZip({ fileName: 'character.zip' }, signal);
	expect(inspected.data).toMatchObject({ directions: ['south', 'east', 'west'], mirrored: [] });
	const archiveSha256 = (inspected.data as { archiveSha256: string }).archiveSha256;
	const request = { fileName: 'character.zip', archiveSha256 };

	for (const [choice, code] of [
		[{ directions: ['south', 'north'] }, 'not_found'],
		[{ directions: ['south', 'west'], mirrored: ['west'] }, 'invalid'],
		[{ mirrored: ['west'] }, 'invalid']
	] as const) {
		readAgentZip.mockResolvedValueOnce(folder());
		await expect(importLocalCharacter({ ...request, ...choice }, signal)).rejects.toMatchObject({
			code
		});
	}
	expect(projects.size).toBe(0);

	readAgentZip.mockResolvedValueOnce(folder());
	const result = await importLocalCharacter(
		{ ...request, directions: ['south', 'east', 'west'], mirrored: ['west'] },
		signal
	);
	expect(result.data).toMatchObject({
		review: { directions: ['south', 'east', 'west'], mirrored: ['west'] }
	});
	const saved = projects.get((result.data as { characterId: string }).characterId)!;
	expect(saved.manifest.rig.directions).toEqual([
		{ id: 'south' },
		{ id: 'east' },
		{ id: 'west', mirrorOf: 'east' }
	]);
});
