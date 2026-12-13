import { hasDesktopFeature, isDesktop } from './native.ts';

interface SaveHost {
	isSecureContext?: boolean;
	showSaveFilePicker?: unknown;
}

/** Whether the webview has the File System Access save picker (Windows), which Save As prefers. */
export function hasSavePicker(): boolean {
	const host = window as Window & SaveHost;
	return !!host.isSecureContext && typeof host.showSaveFilePicker === 'function';
}

/**
 * Whether the desktop host can save an artifact to a destination the user picks.
 * Web builds use the download route. Hosts without the File System Access API (macOS and Linux desktop) save through
 * the shell's own dialog once it advertises `native-save-as`.
 */
export function supportsArtifactSave(): boolean {
	return isDesktop() && (hasSavePicker() || hasDesktopFeature('native-save-as'));
}
