// A linked project folder is a browser File System Access handle, or on Desktop a folder the shell granted natively. The
// native kind keeps working after a restart without the browser's per-session permission, and an AI app can link one
// without a click inside PixelDoll. The desktop bridge loads only for native folders, so the web build never needs it.
import { directoryTarget, type FolderTarget } from './target.ts';

/** A folder the desktop shell granted, stored as plain data: the shell owns its path. */
export interface NativeFolder {
	native: string;
	name: string;
}

export type ProjectFolderHandle = FileSystemDirectoryHandle | NativeFolder;

export const isNativeFolder = (handle: unknown): handle is NativeFolder =>
	typeof (handle as Partial<NativeFolder> | undefined)?.native === 'string' &&
	typeof (handle as Partial<NativeFolder>).name === 'string';

/** Whether a stored value is a folder either kind can open. */
export const isFolderHandle = (handle: unknown): handle is ProjectFolderHandle =>
	isNativeFolder(handle) ||
	typeof (handle as FileSystemDirectoryHandle | undefined)?.getDirectoryHandle === 'function';

const native = () => import('../../desktop/projectFolder.ts');
const RW = { mode: 'readwrite' } as const;

export async function folderTarget(handle: ProjectFolderHandle): Promise<FolderTarget> {
	return isNativeFolder(handle) ? (await native()).nativeTarget(handle) : directoryTarget(handle);
}

/** Read and write access now. A native grant never needs asking again; it is 'denied' once its record is gone. */
export async function folderPermission(handle: ProjectFolderHandle): Promise<PermissionState> {
	return isNativeFolder(handle)
		? (await native()).nativeAccess(handle)
		: handle.queryPermission(RW);
}

/** Asks the browser again; must run straight from a click. A native grant has nothing to ask. */
export async function requestFolderPermission(
	handle: ProjectFolderHandle
): Promise<PermissionState> {
	return isNativeFolder(handle)
		? (await native()).nativeAccess(handle)
		: handle.requestPermission(RW);
}

/** Whether both name the same folder. The shell keeps one grant per folder, so native folders compare by grant. */
export async function sameFolderEntry(a: ProjectFolderHandle, b: ProjectFolderHandle) {
	if (isNativeFolder(a) || isNativeFolder(b))
		return isNativeFolder(a) && isNativeFolder(b) && a.native === b.native;
	return a === b || a.isSameEntry(b);
}

/** Where `inner` is inside `outer`, as folder names, or null when it is not. A browser folder and a native one cannot
 *  be compared, so they never nest. */
export async function folderWithin(
	outer: ProjectFolderHandle,
	inner: ProjectFolderHandle
): Promise<string[] | null> {
	if (isNativeFolder(outer) && isNativeFolder(inner))
		return (await native()).nativeWithin(outer, inner);
	if (isNativeFolder(outer) || isNativeFolder(inner)) return null;
	return outer.resolve(inner);
}

/** Whether a subfolder named `name` is there. Throws when that cannot be told, such as without access. */
export async function hasSubfolder(handle: ProjectFolderHandle, name: string) {
	if (isNativeFolder(handle)) return (await native()).nativeHasSubfolder(handle, name);
	try {
		await handle.getDirectoryHandle(name);
		return true;
	} catch (error) {
		if (error instanceof DOMException && error.name === 'NotFoundError') return false;
		throw error;
	}
}
