import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
	agentFolderStatus,
	chooseAgentFolder,
	readAgentZip,
	revokeAgentFolder
} from '../../src/desktop/agentFolder.ts';

const { grant } = vi.hoisted(() => ({ grant: { value: undefined as unknown } }));
vi.mock('../../src/lib/project-folder/links.ts', () => ({
	getAgentFolderGrant: async () => grant.value,
	saveAgentFolderGrant: async (value: unknown) => void (grant.value = value),
	deleteAgentFolderGrant: async () => void (grant.value = undefined)
}));
vi.mock('../../src/desktop/native.ts', () => ({ isDesktop: () => true }));
vi.mock('../../src/lib/project-folder/support.ts', () => ({
	supportsFolderPublishing: () => true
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

beforeEach(() => {
	grant.value = undefined;
	vi.clearAllMocks();
	vi.stubGlobal('showDirectoryPicker', choose);
	vi.stubGlobal('navigator', {
		locks: {
			request: async (
				_name: string,
				options: LockOptions | (() => Promise<unknown>),
				callback?: () => Promise<unknown>
			) => (typeof options === 'function' ? options() : callback?.())
		}
	});
});
afterEach(() => vi.unstubAllGlobals());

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
	const zip = await read();
	const save = vi.fn();
	await revokeAgentFolder();
	await expect(zip.commit(save)).rejects.toMatchObject({ code: 'needs_user' });
	await chooseAgentFolder();
	await expect(zip.commit(save)).rejects.toMatchObject({ code: 'needs_user' });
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
	await expect(status?.reconnect()).resolves.toBe('granted');
	expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
	expect(choose).toHaveBeenCalledOnce();
	expect((await read()).file).toBe(file);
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
