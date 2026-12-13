// Whether this browser can write into a folder the user picks. Firefox, Safari and every iOS browser cannot (they lack the
// File System Access API); Brave can once its flag is on, so it gets an optional hint instead of silence. A Desktop shell
// that advertises native-project-folder grants folders itself, so macOS and Linux, whose webviews lack the API, can link
// one too.
import { hasDesktopFeature, isDesktop, type DesktopFeature } from '../renderer.ts';

export type FolderSupport = 'supported' | 'brave-disabled' | 'unsupported';

/** Brave's switch for the API; pages cannot open brave:// links, so the hint shows it for copying. */
export const BRAVE_FLAG = 'brave://flags/#file-system-access-api';

interface Env {
	isSecureContext?: boolean;
	self?: unknown;
	top?: unknown;
	showDirectoryPicker?: unknown;
	FileSystemHandle?: { prototype?: { queryPermission?: unknown; requestPermission?: unknown } };
	navigator?: { brave?: { isBrave?: () => Promise<boolean> }; locks?: unknown };
}

// undefined means even Brave's flag cannot help in this context.
function folderPickerSupport(env: Env): boolean | undefined {
	try {
		// Pickers refuse insecure pages and cross-origin frames.
		if (!env.isSecureContext || env.self !== env.top) return;
		const handle = env.FileSystemHandle?.prototype;
		return (
			typeof env.showDirectoryPicker === 'function' &&
			typeof handle?.queryPermission === 'function' &&
			typeof handle?.requestPermission === 'function' &&
			// Tabs publishing into one folder take turns through Web Locks; without them two could write at once.
			!!env.navigator?.locks
		);
	} catch (error) {
		console.warn('Could not check project folder support', error);
	}
}

/** Whether this browser has the folder picker. On its own it says nothing about native Desktop folders. */
export function supportsFolderPublishing(env: Env = globalThis as Env): boolean {
	return folderPickerSupport(env) === true;
}

const NATIVE_PROJECT_FOLDER: DesktopFeature = 'native-project-folder';
// Native folders still need Web Locks: tabs publishing into one folder take turns through them.
const nativeFolders = (advertised: boolean, env: Env) => advertised && !!env.navigator?.locks;

/** Whether a project folder can be linked here, through the picker or the Desktop shell. Reads the shell features
 *  Desktop startup already loaded; folderSupport waits for them. */
export function supportsProjectFolders(env: Env = globalThis as Env): boolean {
	return (
		supportsFolderPublishing(env) || nativeFolders(hasDesktopFeature(NATIVE_PROJECT_FOLDER), env)
	);
}

export async function folderSupport(env: Env = globalThis as Env): Promise<FolderSupport> {
	const supported = folderPickerSupport(env);
	if (supported === true) return 'supported';
	if (isDesktop()) {
		// Loaded on demand so the web build never pulls the desktop chunk in.
		const { loadDesktopFeatures } = await import('../../desktop/native.ts');
		if (nativeFolders((await loadDesktopFeatures()).has(NATIVE_PROJECT_FOLDER), env))
			return 'supported';
	}
	if (supported === undefined) return 'unsupported';
	try {
		const brave = env.navigator?.brave;
		if (typeof brave?.isBrave === 'function' && (await brave.isBrave())) return 'brave-disabled';
	} catch (error) {
		console.warn('Could not check project folder support', error);
	}
	return 'unsupported';
}
