import { supportsFolderPublishing } from '../lib/project-folder/support.ts';
import { pathParts } from '../lib/project-folder/target.ts';
import { del, get, put } from '../lib/store/db.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { AgentError, checkAbort } from '../studio/automation/contract.ts';
import { isDesktop } from './native.ts';

const KEY = 'desktop-agent-folder';
const LOCK = 'pixeldoll-desktop-agent-folder';
const access = { mode: 'read' } as const;

interface Grant {
	id: string;
	handle: FileSystemDirectoryHandle;
}

export const supportsAgentFolder = () =>
	isDesktop() && !workspaceCopy && supportsFolderPublishing();

export async function agentFolderStatus() {
	const grant = await get<Grant>('projects', KEY);
	if (!grant) return null;
	return {
		name: grant.handle.name,
		ready: (await grant.handle.queryPermission(access)) === 'granted'
	};
}

export async function chooseAgentFolder() {
	const handle = await showDirectoryPicker({ ...access, id: 'pixeldoll-agent-folder' });
	await navigator.locks.request(LOCK, () =>
		put('projects', KEY, { id: crypto.randomUUID(), handle } satisfies Grant)
	);
}

export async function revokeAgentFolder() {
	await navigator.locks.request(LOCK, () => del('projects', KEY));
}

async function currentGrant(expected?: string) {
	const grant = await get<Grant>('projects', KEY);
	if (
		!grant ||
		(expected && grant.id !== expected) ||
		(await grant.handle.queryPermission(access)) !== 'granted'
	)
		throw new AgentError('Ask the user to choose the folder in Settings > AI apps.', 'needs_user');
	return grant;
}

export async function readAgentZip(name: string, signal: AbortSignal) {
	if (!supportsAgentFolder())
		throw new AgentError('This desktop app does not support an approved folder.', 'unsupported');
	try {
		if (!/\.zip$/i.test(name) || pathParts(name).length !== 1) throw new Error();
	} catch {
		throw new AgentError('Use the name of a ZIP directly in the approved folder.', 'invalid');
	}
	checkAbort(signal);
	const { handle, id } = await currentGrant();
	checkAbort(signal);
	let file: File;
	try {
		file = await (await handle.getFileHandle(name)).getFile();
	} catch (error) {
		checkAbort(signal);
		if (
			error instanceof DOMException &&
			['NotFoundError', 'TypeMismatchError'].includes(error.name)
		)
			throw new AgentError('That ZIP could not be found in the approved folder.', 'not_found');
		throw new AgentError('Could not read the ZIP in the approved folder.', 'failed');
	}
	checkAbort(signal);
	return {
		file,
		// Serialize the library commit against owner changes to the approved folder.
		commit: <T>(save: () => Promise<T>) =>
			navigator.locks.request(LOCK, { signal }, async () => {
				await currentGrant(id);
				checkAbort(signal);
				return save();
			})
	};
}
