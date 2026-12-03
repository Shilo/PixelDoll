import { errorMessage } from '../lib/i18n.ts';
import { desktopText as text } from '../locales/desktop/index.ts';
import { settingsNavigation } from '../studio/settingsNavigation.svelte.ts';
import { prepareForUpdate, toast, ui } from '../studio/state.svelte.ts';
import { updateNotice } from '../studio/updateNotice.svelte.ts';
import { fenceDesktopPageReload, invoke, type DesktopRendererBuild } from './native.ts';

let restarting = false;

export async function restartDesktopForUpdate() {
	if (restarting) return;
	restarting = true;
	let release: (() => Promise<unknown>) | undefined;
	let locked = false;
	try {
		const { rendererGeneration } = await invoke<DesktopRendererBuild>('desktop_build');
		release = await fenceDesktopPageReload();
		if (!release || !rendererGeneration) throw 'update_busy';
		await prepareForUpdate(() => updateNotice.aboutOpen && !settingsNavigation.fromExport);
		ui.sheetBusy = locked = true;
		await invoke('desktop_restart_to_update', { rendererGeneration });
	} catch (error) {
		const message =
			error === 'update_companion_running'
				? text('desktopUpdateCompanionRunning')
				: error === 'update_busy'
					? text('aiAccessWorkPending')
					: typeof error === 'string' && error.startsWith('update_')
						? text('desktopRestartFailed')
						: errorMessage(error);
		toast(message, { tone: 'warning' });
	} finally {
		try {
			await release?.();
		} catch (error) {
			console.warn('PixelDoll could not release the desktop reload fence.', error);
		}
		if (locked) ui.sheetBusy = false;
		restarting = false;
	}
}
