// Project folders the desktop shell grants natively (desktop/src-tauri/src/project_folder.rs): the shell opens its own
// folder dialog or checks a folder the user typed in their AI app, then reads and replaces files inside the grant. The
// errors it reports become the DOMExceptions and errors a browser folder throws, so the publisher treats both alike.
import type { NativeFolder } from '../lib/project-folder/folder.ts';
import {
	ChangedError,
	NotAFileError,
	pathParts,
	UnsafePathError,
	type FolderTarget
} from '../lib/project-folder/target.ts';
import { invoke, isDesktop, type DesktopRendererBuild } from './native.ts';

export const NATIVE_PROJECT_FOLDER = 'native-project-folder';

let supported: Promise<boolean> | undefined;

/** Whether this desktop shell grants project folders natively. Older shells keep the browser folder picker. */
export function nativeProjectFolders(): Promise<boolean> {
	if (!isDesktop()) return Promise.resolve(false);
	supported ??= invoke<DesktopRendererBuild>('desktop_build').then(
		(build) => build.rendererFeatures?.includes(NATIVE_PROJECT_FOLDER) === true,
		(error: unknown) => {
			console.warn('PixelDoll could not check native project folders.', error);
			supported = undefined;
			return false;
		}
	);
	return supported;
}

/** Opens the OS folder dialog, or (`typed`) grants a folder the user typed in their AI app once the shell checked it.
 *  Null when the user closed the dialog. Rejects with the shell's error code, such as folder_path_not_found. */
export async function chooseNativeFolder(typed?: string): Promise<NativeFolder | null> {
	const chosen = await invoke<{ id: string; name: string } | null>(
		'desktop_choose_project_folder',
		typed === undefined ? undefined : { path: typed }
	);
	return chosen && { native: chosen.id, name: chosen.name };
}

const domError = (name: string, text: string) => new DOMException(text, name);

/** The error a browser folder would throw for the shell's `code`. */
export function folderError(code: unknown, path = ''): unknown {
	switch (code) {
		case 'project_folder_missing':
			return domError('NotFoundError', 'The linked folder was moved or deleted.');
		case 'project_folder_unknown':
			return domError('NotAllowedError', 'PixelDoll no longer has access to this folder.');
		case 'project_folder_unsafe_path':
			return new UnsafePathError(path);
		case 'project_file_not_a_file':
			return new NotAFileError(path);
		case 'project_file_changed':
			return new ChangedError(path);
		case 'project_file_locked':
			return domError('NoModificationAllowedError', `${path} is in use or read-only.`);
		case 'project_folder_full':
			return domError('QuotaExceededError', 'The disk is full.');
		default:
			return code instanceof Error ? code : new Error(`Project folder: ${String(code)}`);
	}
}

const call = async <T>(path: string, work: () => Promise<T>): Promise<T> => {
	try {
		return await work();
	} catch (error) {
		throw folderError(error, path);
	}
};

export async function nativeAccess(folder: NativeFolder): Promise<PermissionState> {
	try {
		await invoke('desktop_project_folder_check', { grantId: folder.native });
		return 'granted';
	} catch (error) {
		// A moved folder still has its grant: the publish reports it missing, which choosing it again fixes.
		if (error === 'project_folder_missing') return 'granted';
		if (error === 'project_folder_unknown') return 'denied';
		throw folderError(error);
	}
}

export async function nativeWithin(outer: NativeFolder, inner: NativeFolder) {
	return invoke<string[] | null>('desktop_project_folder_within', {
		outer: outer.native,
		inner: inner.native
	});
}

/** Whether something named `name` is in the folder. A file there counts too: it is in the way like a folder. */
export async function nativeHasSubfolder(folder: NativeFolder, name: string) {
	const entry = await call(name, () =>
		invoke<'file' | 'directory' | 'missing'>('desktop_project_folder_entry', {
			grantId: folder.native,
			path: name
		})
	);
	return entry !== 'missing';
}

export function nativeTarget(folder: NativeFolder): FolderTarget {
	const grantId = folder.native;
	return {
		check: () => call('', () => invoke<void>('desktop_project_folder_check', { grantId })),
		async read(path) {
			pathParts(path);
			try {
				return new Uint8Array(
					await invoke<ArrayBuffer>('desktop_project_folder_read', { grantId, path })
				);
			} catch (error) {
				if (error === 'project_file_not_found') return null;
				throw folderError(error, path);
			}
		},
		async write(path, data, unchanged, existing, created) {
			pathParts(path);
			const { stage, createdHere } = await call(path, () =>
				invoke<{ stage: string; createdHere: boolean }>('desktop_project_folder_stage', data, {
					headers: {
						'x-pixeldoll-grant': grantId,
						'x-pixeldoll-path': encodeURIComponent(path),
						'x-pixeldoll-existing': existing ? '1' : '0'
					}
				})
			);
			try {
				if (unchanged && !(await unchanged(createdHere))) throw new ChangedError(path);
			} catch (error) {
				await invoke('desktop_project_folder_discard', { stage }).catch((discard: unknown) =>
					console.warn('PixelDoll could not drop a staged project folder file.', discard)
				);
				throw error;
			}
			// From here the file may exist even if the reply is lost.
			if (createdHere) created?.();
			await call(path, () => invoke<void>('desktop_project_folder_commit', { stage }));
		}
	};
}
