import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
	agentFolderStatus,
	chooseAgentFolder,
	readAgentZip,
	revokeAgentFolder
} from '../../src/desktop/agentFolder.ts';

const { grant, invoke, browserPicker } = vi.hoisted(() => ({
	grant: { value: undefined as unknown },
	invoke: vi.fn(),
	browserPicker: vi.fn(() => true)
}));
vi.mock('../../src/lib/project-folder/links.ts', () => ({
	getAgentFolderGrant: async () => grant.value,
	saveAgentFolderGrant: async (value: unknown) => void (grant.value = value),
	deleteAgentFolderGrant: async () => void (grant.value = undefined)
}));
vi.mock('../../src/desktop/native.ts', () => ({
	isDesktop: () => true,
	invoke,
	desktopChannel: (onmessage: (bytes: ArrayBuffer | number[]) => void) => ({ onmessage })
}));
vi.mock('../../src/lib/project-folder/support.ts', () => ({
	supportsFolderPublishing: browserPicker
}));

const file = new File(['data'], 'knight.zip');
const handle = {
	name: 'Exchange',
	queryPermission: vi.fn(async (): Promise<PermissionState> => 'granted'),
	requestPermission: vi.fn(async (): Promise<PermissionState> => 'granted'),
	getFileHandle: vi.fn(async () => ({ getFile: async () => file }))
};
const choose = vi.fn(async () => handle);
const read = (name = file.name) => readAgentZip(name, new AbortController().signal);
const lock = vi.fn(
	async (
		_name: string,
		options: LockOptions | (() => Promise<unknown>),
		callback?: () => Promise<unknown>
	) => (typeof options === 'function' ? options() : callback?.())
);

beforeEach(() => {
	grant.value = undefined;
	vi.clearAllMocks();
	browserPicker.mockReturnValue(true);
	vi.stubGlobal('showDirectoryPicker', choose);
	vi.stubGlobal('navigator', {
		locks: { request: lock }
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

test('only the Settings picker grants read access and canceling keeps the existing folder', async () => {
	await expect(read()).rejects.toMatchObject({ code: 'needs_user' });
	expect(choose).not.toHaveBeenCalled();
	await chooseAgentFolder();
	expect(choose).toHaveBeenCalledWith({ mode: 'read', id: 'pixeldoll-agent-folder' });
	choose.mockRejectedValueOnce(new DOMException('Canceled', 'AbortError'));
	await expect(chooseAgentFolder()).rejects.toMatchObject({ name: 'AbortError' });
	expect(await agentFolderStatus()).toMatchObject({ name: 'Exchange', ready: true });
	const zip = await read();
	expect(zip.file).toBe(file);
	const save = vi.fn(async () => 'new-character');
	await expect(zip.commit(save)).resolves.toBe('new-character');
	expect(save).toHaveBeenCalledOnce();
});

test('a pending import cannot save after the grant was removed or replaced', async () => {
	await chooseAgentFolder();
	const previewCall = new AbortController();
	const zip = await readAgentZip(file.name, previewCall.signal);
	previewCall.abort();
	const saveCall = new AbortController();
	const save = vi.fn();
	await revokeAgentFolder();
	await expect(zip.commit(save, saveCall.signal)).rejects.toMatchObject({ code: 'needs_user' });
	expect(lock).toHaveBeenLastCalledWith(
		expect.any(String),
		{ signal: saveCall.signal },
		expect.any(Function)
	);
	await chooseAgentFolder();
	await expect(zip.commit(save, saveCall.signal)).rejects.toMatchObject({ code: 'needs_user' });
	expect(save).not.toHaveBeenCalled();
});

test('expired permission and names outside the folder are rejected before a file is opened', async () => {
	await chooseAgentFolder();
	handle.queryPermission.mockResolvedValueOnce('prompt');
	await expect(read()).rejects.toMatchObject({ code: 'needs_user' });
	for (const name of ['../knight.zip', 'nested/knight.zip', 'C:\\knight.zip', 'CON.zip']) {
		await expect(read(name)).rejects.toMatchObject({ code: 'invalid' });
	}
	expect(handle.getFileHandle).not.toHaveBeenCalled();
});

test('reconnect can request the existing folder without opening a new picker', async () => {
	await chooseAgentFolder();
	handle.queryPermission.mockResolvedValueOnce('prompt').mockResolvedValueOnce('prompt');
	await expect(read()).rejects.toMatchObject({ code: 'needs_user' });
	expect(handle.requestPermission).not.toHaveBeenCalled();
	const status = await agentFolderStatus();
	expect(status?.ready).toBe(false);
	await expect(status?.reconnect?.()).resolves.toBe('granted');
	expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
	expect(choose).toHaveBeenCalledOnce();
	expect((await read()).file).toBe(file);
});

test.each(['binary', 'fallback'] as const)(
	'native %s intake rechecks its grant before saving',
	async (delivery) => {
		browserPicker.mockReturnValue(false);
		const status = { id: 'native-grant', name: 'Exchange', ready: true };
		const bytes = [80, 75, 3, 4, 255];
		invoke.mockImplementation(async (command, args) => {
			switch (command) {
				case 'desktop_build':
					return { rendererFeatures: ['agent-import-folder'] };
				case 'desktop_import_folder_status':
					return status;
				case 'desktop_read_agent_zip':
					expect(args).toMatchObject({ grantId: status.id, filename: file.name });
					args.bytes.onmessage(delivery === 'binary' ? Uint8Array.from(bytes).buffer : bytes);
					break;
				case 'desktop_check_import_grant':
					expect(args.grantId).toBe(status.id);
					if (!args.checkFolder) throw 'import_folder_expired';
			}
		});
		expect(await agentFolderStatus()).toMatchObject(status);
		const zip = await read();
		expect([...new Uint8Array(await zip.file.arrayBuffer())]).toEqual(bytes);
		const save = vi.fn();
		await revokeAgentFolder();
		expect(invoke).toHaveBeenLastCalledWith('desktop_remove_import_folder');
		await expect(zip.commit(save)).rejects.toMatchObject({ code: 'needs_user' });
		expect(save).not.toHaveBeenCalled();
		expect(choose).not.toHaveBeenCalled();
	}
);

test('revocation can finish while the native save-time filesystem check is stalled', async () => {
	browserPicker.mockReturnValue(false);
	let resumeCheck: () => void = () => {
		throw new Error('The filesystem check did not start.');
	};
	let revoked = false;
	invoke.mockImplementation(async (command, args) => {
		switch (command) {
			case 'desktop_build':
				return { rendererFeatures: ['agent-import-folder'] };
			case 'desktop_import_folder_status':
				return { id: 'original-grant', name: 'Exchange', ready: true };
			case 'desktop_read_agent_zip':
				args.bytes.onmessage(Uint8Array.of(80, 75, 3, 4).buffer);
				return;
			case 'desktop_remove_import_folder':
				revoked = true;
				return;
			case 'desktop_check_import_grant':
				if (args.checkFolder)
					return new Promise<void>((resolve) => {
						resumeCheck = resolve;
					});
				if (revoked) throw 'import_folder_expired';
		}
	});
	const previewCall = new AbortController();
	const zip = await readAgentZip(file.name, previewCall.signal);
	previewCall.abort();
	const saveCall = new AbortController();
	const save = vi.fn();
	const committing = zip.commit(save, saveCall.signal);
	expect(invoke).toHaveBeenLastCalledWith('desktop_check_import_grant', {
		grantId: 'original-grant',
		checkFolder: true
	});
	expect(lock).not.toHaveBeenCalled();
	await revokeAgentFolder();
	expect(revoked).toBe(true);
	resumeCheck();
	await expect(committing).rejects.toMatchObject({
		code: 'needs_user',
		message: 'Ask the user to choose the folder in Settings > AI apps.'
	});
	expect(lock).toHaveBeenLastCalledWith(
		expect.any(String),
		{ signal: saveCall.signal },
		expect.any(Function)
	);
	expect(save).not.toHaveBeenCalled();
});

test('native intake stops waiting if Tauri completes the command without delivering the ZIP', async () => {
	vi.useFakeTimers();
	browserPicker.mockReturnValue(false);
	invoke.mockImplementation(async (command) => {
		if (command === 'desktop_build') return { rendererFeatures: ['agent-import-folder'] };
		if (command === 'desktop_import_folder_status')
			return { id: 'grant', name: 'Exchange', ready: true };
	});
	const pending = expect(read()).rejects.toMatchObject({
		code: 'failed',
		message: expect.stringContaining('did not receive the ZIP')
	});
	await vi.advanceTimersByTimeAsync(30_001);
	await pending;
});

test('only a missing ZIP reveals the name of the approved folder', async () => {
	await chooseAgentFolder();
	handle.getFileHandle
		.mockRejectedValueOnce(new DOMException('Missing', 'NotFoundError'))
		.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
	await expect(read()).rejects.toMatchObject({
		code: 'not_found',
		message: expect.stringContaining('Exchange')
	});
	await expect(read()).rejects.toMatchObject({
		code: 'failed',
		message: 'Could not read the ZIP in the approved folder.'
	});
});
