import { afterEach, expect, test, vi } from 'vitest';

const s = vi.hoisted(() => ({
	desktop: false,
	listeners: new Set<() => void>(),
	queue: {
		role: 'leader' as string,
		requestHandoff: vi.fn(),
		subscribe(fn: () => void) {
			s.listeners.add(fn);
			return () => s.listeners.delete(fn);
		}
	},
	cleanUp: vi.fn(async () => ({ jobs: 3, blobs: 2 })),
	blocked: '' as string,
	confirm: vi.fn(async () => {}),
	requestUpdate: vi.fn(),
	pwa: { available: { version: '2.0.0' }, ready: true } as {
		available: { version: string } | null;
		ready: boolean;
	},
	invoke: vi.fn(),
	status: [] as ({ id: string; name: string; ready: boolean } | null)[],
	choose: vi.fn(async () => {}),
	ask: vi.fn(async (_prompt: object, pick: () => Promise<unknown>) => pick())
}));

vi.mock('svelte-whisper/svelte', () => ({ t: (key: string) => key, getLocale: () => 'en' }));
vi.mock('../../src/lib/renderer.ts', () => ({ isDesktop: () => s.desktop }));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({ queue: s.queue }));
vi.mock('../../src/lib/pwa.ts', async () => {
	const { readable } = await import('svelte/store');
	return { pwa: readable(s.pwa), requestUpdate: s.requestUpdate };
});
vi.mock('../../src/lib/releases.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/releases.ts')>()),
	fetchReleaseIndex: async () => [{ version: '2.0.0', date: '2026-12-01' }],
	fetchReleaseNotes: async () => ({
		locale: 'en',
		notes: { headline: 'New', intro: 'Intro', highlights: [], fixes: [] }
	})
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	cleanUp: s.cleanUp,
	updateBlocked: () => s.blocked
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/automation/paid/approval.ts', () => ({ confirmIrreversible: s.confirm }));
vi.mock('../../src/desktop/native.ts', () => ({ invoke: s.invoke }));
vi.mock('../../src/desktop/agentExport.ts', () => ({
	zipFolderStatus: async () => s.status.shift() ?? null,
	chooseZipFolder: s.choose
}));
vi.mock('../../src/desktop/folderPrompt.ts', () => ({ askForFolder: s.ask }));

const { appTools } = await import('../../src/studio/automation/appTools.ts');
const call = (name: string, args: Record<string, unknown> = {}) =>
	appTools[name](args, new AbortController().signal, 'session-a', 'Claude');

afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	s.desktop = false;
	s.queue.role = 'leader';
	s.blocked = '';
	s.listeners.clear();
});

test('delete_finished_activity clears only after the user approves, and only in the tab that runs the jobs', async () => {
	s.queue.role = 'follower';
	await expect(call('delete_finished_activity')).rejects.toMatchObject({ code: 'busy' });
	expect(s.confirm).not.toHaveBeenCalled();
	s.queue.role = 'leader';
	const { data } = await call('delete_finished_activity');
	expect(s.confirm).toHaveBeenCalledWith(
		{ key: 'desktop.clearActivityPurpose' },
		'Claude',
		expect.any(AbortSignal)
	);
	expect(s.cleanUp).toHaveBeenCalledAfter(s.confirm);
	expect(data).toMatchObject({ result: 'cleared', jobs: 3, images: 2 });
	s.confirm.mockRejectedValueOnce(new Error('declined'));
	await expect(call('delete_finished_activity')).rejects.toThrow('declined');
	expect(s.cleanUp).toHaveBeenCalledOnce();
});

test('request_tab_handoff asks the leading tab and answers once this tab leads', async () => {
	s.queue.role = 'follower';
	const pending = call('request_tab_handoff');
	await vi.waitFor(() => expect(s.queue.requestHandoff).toHaveBeenCalledWith(true));
	s.queue.role = 'leader';
	for (const listener of s.listeners) listener();
	expect((await pending).data).toEqual({ role: 'leader' });
	expect(s.listeners.size).toBe(0);
	s.desktop = true;
	await expect(call('request_tab_handoff')).rejects.toMatchObject({ code: 'unsupported' });
});

test('install_app_update installs only the approved ready version and refuses while work runs', async () => {
	vi.stubGlobal('__APP_VERSION__', '1.0.0');
	const notes = await call('get_release_notes');
	expect(notes.data).toMatchObject({
		version: '2.0.0',
		newerThanThisApp: true,
		updateReady: { kind: 'studio', version: '2.0.0' }
	});
	await expect(call('install_app_update', { version: '1.9.0' })).rejects.toMatchObject({
		code: 'not_ready'
	});
	s.blocked = 'Finish or dismiss pending generation work in Activity before updating.';
	await expect(call('install_app_update', { version: '2.0.0' })).rejects.toMatchObject({
		code: 'busy'
	});
	expect(s.confirm).not.toHaveBeenCalled();
	s.blocked = '';
	const { data } = await call('install_app_update', { version: '2.0.0' });
	expect(s.requestUpdate).toHaveBeenCalledAfter(s.confirm);
	expect(data).toMatchObject({ result: 'restarting', version: '2.0.0' });
});

test('request_folder_access opens the picker only through the PixelDoll prompt', async () => {
	await expect(
		call('request_folder_access', { kind: 'export', reason: 'Save the knight' })
	).rejects.toMatchObject({ code: 'unsupported' });
	s.desktop = true;
	s.status = [null, { id: 'g', name: 'Exports', ready: true }];
	const { data } = await call('request_folder_access', {
		kind: 'export',
		reason: 'Save the knight'
	});
	expect(s.ask).toHaveBeenCalledWith(
		expect.objectContaining({ reason: 'Save the knight', title: 'desktop.agentExportTitle' }),
		expect.any(Function),
		expect.any(AbortSignal),
		'Claude'
	);
	expect(s.choose).toHaveBeenCalledWith('export');
	expect(data).toEqual({ kind: 'export', result: 'granted', folder: 'Exports', changed: true });
	s.status = [{ id: 'g', name: 'Exports', ready: true }];
	await call('request_folder_access', { kind: 'export', reason: 'Again' });
	expect(s.ask).toHaveBeenCalledOnce();
});
