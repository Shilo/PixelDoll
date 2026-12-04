import { isDesktop } from './native.ts';

interface SaveHost {
	isSecureContext?: boolean;
	showSaveFilePicker?: unknown;
}

/**
 * Whether the desktop host can save an artifact to a destination the user picks.
 * Web builds use the download route, and hosts without the File System Access API
 * (macOS and Linux desktop) cannot confirm a save destination.
 */
export function supportsArtifactSave(): boolean {
	if (!isDesktop()) return false;
	const host = window as Window & SaveHost;
	return !!host.isSecureContext && typeof host.showSaveFilePicker === 'function';
}
