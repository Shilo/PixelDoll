import { get, writable } from 'svelte/store';
import { errorMessage } from '../lib/i18n.ts';
import { message } from '../lib/message.ts';
import { settingsNavigation } from '../studio/settingsNavigation.svelte.ts';
import { prepareForUpdate, toast, ui, updateBlocked } from '../studio/state.svelte.ts';
import { updateNotice } from '../studio/updateNotice.svelte.ts';
import {
	fenceDesktopPageReload,
	freezeInput,
	invoke,
	untilAborted,
	type DesktopRendererBuild
} from './native.ts';

export const desktopRestarting = writable(false);

export async function restartDesktopForUpdate(quiet = false) {
	if (get(desktopRestarting)) return;
	desktopRestarting.set(true);
	let release: (() => Promise<unknown>) | undefined;
	let locked = false;
	let handedOff = false;
	let thaw: (() => void) | undefined;
	let rendererGeneration: string | undefined;
	try {
		({ rendererGeneration } = await invoke<DesktopRendererBuild>('desktop_build'));
		const allowAbout = () => updateNotice.aboutOpen && !settingsNavigation.fromExport;
		if (!rendererGeneration || (quiet && updateBlocked(allowAbout))) throw 'update_busy';
		release = await fenceDesktopPageReload();
		if (!release) throw 'update_busy';
		// Work started during the final save, or while the install waits minutes for an administrator on Linux, would
		// not be saved before PixelDoll restarts, so nothing in the page takes input until the shell answers.
		thaw = freezeInput();
		// A save that never settles would leave the page frozen, so it gets the same bound as the save before Quit.
		await Promise.race([prepareForUpdate(allowAbout), untilAborted(AbortSignal.timeout(7_000))]);
		ui.sheetBusy = locked = true;
		await invoke('desktop_restart_to_update', { rendererGeneration });
		handedOff = true;
	} catch (error) {
		if (quiet) {
			// Not awaited: a reply that never comes must not keep Studio frozen.
			if (rendererGeneration)
				void invoke('desktop_restart_to_update', { rendererGeneration, declined: true }).catch(
					(error) => console.warn('PixelDoll could not defer the desktop update.', error)
				);
			return;
		}
		const notice =
			error === 'update_companion_running'
				? message('desktop.desktopUpdateCompanionRunning')
				: error === 'update_busy'
					? message('desktop.aiAccessWorkPending')
					: (typeof error === 'string' && error.startsWith('update_')) ||
						  (error instanceof Error && error.name === 'TimeoutError')
						? message('desktop.desktopRestartFailed')
						: errorMessage(error);
		toast(notice, { tone: 'warning' });
	} finally {
		// PixelDoll is exiting once the shell took the update, so the page stays frozen after the final save. Otherwise
		// input comes back before the release is awaited.
		if (!handedOff) {
			if (locked) ui.sheetBusy = false;
			thaw?.();
		}
		try {
			await release?.();
		} catch (error) {
			console.warn('PixelDoll could not release the desktop reload fence.', error);
		}
		desktopRestarting.set(false);
	}
}
