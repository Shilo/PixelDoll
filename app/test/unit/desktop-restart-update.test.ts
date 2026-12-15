// Restart to update freezes Studio through the final save; once the shell takes the update PixelDoll is exiting, and
// every other outcome must give input back even if the shell stops answering.
import { get } from 'svelte/store';
import { afterEach, expect, test, vi } from 'vitest';

const ui = vi.hoisted(() => ({ sheetBusy: false }));
const thaw = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../src/studio/state.svelte.ts', () => ({
	prepareForUpdate: async () => {},
	toast: vi.fn(),
	ui,
	updateBlocked: () => false
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({
	settingsNavigation: { fromExport: false }
}));
vi.mock('../../src/studio/updateNotice.svelte.ts', () => ({ updateNotice: { aboutOpen: false } }));
vi.mock('../../src/lib/i18n.ts', () => ({ errorMessage: String }));
vi.mock('../../src/lib/message.ts', () => ({ message: (key: string) => ({ key }) }));
vi.mock('../../src/desktop/native.ts', () => ({
	fenceDesktopPageReload: async () => release,
	freezeInput: () => thaw,
	invoke,
	untilAborted: () => new Promise(() => {})
}));

afterEach(() => {
	vi.clearAllMocks();
	ui.sheetBusy = false;
});

test('Studio stays frozen once the shell has taken the update', async () => {
	invoke.mockImplementation(async (command: string) =>
		command === 'desktop_build' ? { rendererGeneration: '3' } : undefined
	);
	const { restartDesktopForUpdate } = await import('../../src/desktop/restartUpdate.ts');
	await restartDesktopForUpdate();
	expect(invoke).toHaveBeenLastCalledWith('desktop_restart_to_update', { rendererGeneration: '3' });
	expect(thaw).not.toHaveBeenCalled();
	expect(ui.sheetBusy).toBe(true);
});

test('a quiet restart that fails thaws Studio even when the shell never answers its decline', async () => {
	invoke.mockImplementation(async (command: string, args?: { declined?: boolean }) => {
		if (command === 'desktop_build') return { rendererGeneration: '3' };
		if (args?.declined) return new Promise(() => {});
		throw 'update_failed';
	});
	const { desktopRestarting, restartDesktopForUpdate } =
		await import('../../src/desktop/restartUpdate.ts');
	await restartDesktopForUpdate(true);
	expect(release).toHaveBeenCalledOnce();
	expect(get(desktopRestarting)).toBe(false);
	expect(invoke).toHaveBeenLastCalledWith('desktop_restart_to_update', {
		rendererGeneration: '3',
		declined: true
	});
	expect(thaw).toHaveBeenCalledOnce();
	expect(ui.sheetBusy).toBe(false);
});
