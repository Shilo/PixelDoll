import {
	deleteAgentFolderGrant,
	getAgentFolderGrant,
	saveAgentFolderGrant
} from '../lib/project-folder/links.ts';
import { supportsFolderPublishing } from '../lib/project-folder/support.ts';
import { pathParts } from '../lib/project-folder/target.ts';
import { MAX_ZIP_BYTES } from '../lib/store/zip.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { AgentError, checkAbort } from '../studio/automation/contract.ts';
import { folderRequest } from './agentExport.ts';
import { desktopChannel, invoke, isDesktop, type DesktopRendererBuild } from './native.ts';

const LOCK = 'pixeldoll-desktop-agent-folder';
const access = { mode: 'read' } as const;
const CHANNEL_DELIVERY_TIMEOUT_MS = 30_000;

export const supportsAgentFolder = (native = false) =>
	isDesktop() &&
	!workspaceCopy &&
	(supportsFolderPublishing() || (native && !!globalThis.navigator?.locks));

interface NativeFolderStatus {
	id: string;
	name: string;
	ready: boolean;
}

export type AgentZipCommit = <T>(save: () => Promise<T>, signal?: AbortSignal) => Promise<T>;

interface AgentZip {
	file: File;
	commit: AgentZipCommit;
}

async function nativeStatus() {
	try {
		return await invoke<NativeFolderStatus | null>('desktop_import_folder_status');
	} catch {
		throw new AgentError('Could not read the approved folder settings.', 'failed');
	}
}

export async function usesNativeFolder() {
	if (supportsAgentFolder()) return false;
	if (supportsAgentFolder(true)) {
		const build = await invoke<DesktopRendererBuild>('desktop_build').catch(() => {
			throw new AgentError(
				'Could not check whether this desktop app supports approved folders.',
				'failed'
			);
		});
		if (build.rendererFeatures?.includes('agent-import-folder')) return true;
	}
	throw new AgentError(
		'This desktop app does not support an approved folder. Omit fileName to use the picker.',
		'unsupported'
	);
}

export async function agentFolderStatus(): Promise<{
	name: string;
	ready: boolean;
	reconnect?: () => Promise<PermissionState>;
} | null> {
	if (await usesNativeFolder()) return nativeStatus();
	const grant = await getAgentFolderGrant();
	if (!grant) return null;
	const { handle } = grant;
	return {
		name: handle.name,
		ready: (await handle.queryPermission(access)) === 'granted',
		reconnect: () => handle.requestPermission(access)
	};
}

/** `path`: a folder the user typed in their AI app, which only the native folder accepts. */
export async function chooseAgentFolder(path?: string) {
	if (!supportsAgentFolder() && (await usesNativeFolder())) {
		await navigator.locks.request(LOCK, () =>
			invoke('desktop_choose_import_folder', path === undefined ? undefined : { path })
		);
		return;
	}
	if (path !== undefined) throw new Error('A typed folder path needs the native folder.');
	const handle = await showDirectoryPicker({ ...access, id: 'pixeldoll-agent-folder' });
	await navigator.locks.request(LOCK, () =>
		saveAgentFolderGrant({ id: crypto.randomUUID(), handle })
	);
}

export async function revokeAgentFolder() {
	const native = await usesNativeFolder();
	await navigator.locks.request(LOCK, () =>
		native ? invoke<void>('desktop_remove_import_folder') : deleteAgentFolderGrant()
	);
}

const folderNeeded = (native = false) =>
	new AgentError(
		native
			? 'Ask the user to choose the folder in Settings > AI apps.'
			: 'Ask the user to reconnect or choose the folder in Settings > AI apps.',
		'needs_user',
		[folderRequest('intake')]
	);

const folderChanged = () =>
	new AgentError(
		'The approved folder changed during this call. Inspect the ZIP in the new folder before importing.',
		'not_ready'
	);

async function currentGrant(expected?: string) {
	const grant = await getAgentFolderGrant();
	if (
		!grant ||
		(expected && grant.id !== expected) ||
		(await grant.handle.queryPermission(access)) !== 'granted'
	)
		throw folderNeeded();
	return grant;
}

export async function readAgentZip(name: string, signal: AbortSignal): Promise<AgentZip> {
	try {
		if (!/\.zip$/i.test(name) || pathParts(name).length !== 1) throw new Error();
	} catch {
		throw new AgentError('Use the name of a ZIP directly in the approved folder.', 'invalid');
	}
	checkAbort(signal);
	if (await usesNativeFolder()) return readNativeZip(name, signal);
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
			throw new AgentError(
				`That ZIP could not be found in the approved folder “${handle.name}”.`,
				'not_found'
			);
		throw new AgentError('Could not read the ZIP in the approved folder.', 'failed');
	}
	checkAbort(signal);
	return {
		file,
		// Serialize the library commit against owner changes to the approved folder.
		commit: (save, commitSignal = signal) =>
			navigator.locks.request(LOCK, { signal: commitSignal }, async () => {
				await currentGrant(id);
				checkAbort(commitSignal);
				return save();
			})
	};
}

async function readNativeZip(name: string, signal: AbortSignal): Promise<AgentZip> {
	const folder = await nativeStatus();
	checkAbort(signal);
	if (!folder?.ready) throw folderNeeded(true);
	const grantId = folder.id;
	let abort: (() => void) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let waitingForBytes = true;
	try {
		const data = new Promise<ArrayBuffer | number[]>((resolve, reject) => {
			abort = () => reject(new AgentError('The call was canceled.', 'canceled'));
			signal.addEventListener('abort', abort, { once: true });
			try {
				const bytes = desktopChannel<ArrayBuffer | number[]>((raw) => {
					waitingForBytes = false;
					resolve(raw);
				});
				void invoke('desktop_read_agent_zip', { grantId, filename: name, bytes }).then(() => {
					// Tauri can complete the command before the WebView fetches the channel payload.
					if (waitingForBytes)
						timer = setTimeout(
							() => reject('import_zip_delivery_failed'),
							CHANNEL_DELIVERY_TIMEOUT_MS
						);
				}, reject);
			} catch (error) {
				reject(error);
			}
		});
		const raw = await data;
		checkAbort(signal);
		if (raw instanceof ArrayBuffer ? raw.byteLength > MAX_ZIP_BYTES : raw.length > MAX_ZIP_BYTES)
			throw 'import_zip_too_large';
		const contents = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
		const file = new File([contents], name);
		return {
			file,
			commit: async (save, commitSignal = signal) => {
				// Filesystem checks may stall. Only the grant check and save need to exclude revocation.
				checkAbort(commitSignal);
				await verifyNativeGrant(grantId, true);
				checkAbort(commitSignal);
				return navigator.locks.request(LOCK, { signal: commitSignal }, async () => {
					await verifyNativeGrant(grantId, false);
					checkAbort(commitSignal);
					return save();
				});
			}
		};
	} catch (error) {
		checkAbort(signal);
		if (error === 'import_folder_expired') throw folderNeeded(true);
		if (error === 'import_folder_changed') throw folderChanged();
		if (error === 'import_zip_delivery_failed')
			throw new AgentError(
				'PixelDoll did not receive the ZIP from the approved folder. Try the same request again.',
				'failed'
			);
		if (error === 'import_zip_not_found')
			throw new AgentError(
				`That ZIP could not be found in the approved folder “${folder.name}”.`,
				'not_found'
			);
		if (error === 'import_zip_too_large')
			throw new AgentError('Choose a ZIP smaller than 64 MB.', 'invalid');
		if (error === 'invalid_import_zip')
			throw new AgentError('Use the name of a ZIP directly in the approved folder.', 'invalid');
		throw new AgentError('Could not read the ZIP in the approved folder.', 'failed');
	} finally {
		waitingForBytes = false;
		clearTimeout(timer);
		if (abort) signal.removeEventListener('abort', abort);
	}
}

async function verifyNativeGrant(grantId: string, checkFolder: boolean) {
	try {
		await invoke('desktop_check_import_grant', { grantId, checkFolder });
	} catch (error) {
		if (error === 'import_folder_expired') throw folderNeeded(true);
		if (error === 'import_folder_changed') throw folderChanged();
		throw new AgentError('Could not verify the approved folder before saving.', 'failed');
	}
}
