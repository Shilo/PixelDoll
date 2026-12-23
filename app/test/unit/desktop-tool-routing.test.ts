import { afterEach, expect, test, vi } from 'vitest';
import { deferred } from './deferred.ts';
import { desktopStudioWorkPending } from '../../src/lib/renderer.ts';
import { installAutomation } from '../../src/studio/automation/bridge.ts';
import { AgentError, type Json } from '../../src/studio/automation/contract.ts';
import { listTools } from '../../src/studio/automation/toolCatalog.ts';
import { callTool } from '../../src/studio/automation/tools.ts';

const { handlers, setView, panel, activity, paidHandler, exportToDestination, exportMove, mode } =
	vi.hoisted(() => ({
		setView: vi.fn(),
		panel: { show: vi.fn(), hide: vi.fn(), fit: vi.fn() },
		handlers: {
			render_frames: vi.fn(),
			export_character: vi.fn(),
			open_character: vi.fn(),
			save_outfit: vi.fn(),
			wear_items: vi.fn()
		},
		activity: vi.fn(),
		paidHandler: vi.fn(),
		exportToDestination: vi.fn(),
		exportMove: vi.fn(),
		mode: { workspaceCopy: false }
	}));
vi.mock('../../src/lib/store/workspace-mode.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/store/workspace-mode.ts')>()),
	get workspaceCopy() {
		return mode.workspaceCopy;
	}
}));
vi.mock('../../src/studio/automation/freeTools.ts', () => ({ freeTools: handlers }));
vi.mock('../../src/studio/automation/settingsTools.ts', () => ({
	settingsTools: { set_view: setView }
}));
vi.mock('../../src/studio/automation/panel.ts', () => ({ createEvidencePanel: () => panel }));
vi.mock('../../src/studio/automation/artifactTools.ts', () => ({
	exportCharacterToDestination: exportToDestination,
	exportMoveToDestination: exportMove,
	saveShareMedia: vi.fn()
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ getActivity: activity }));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	paidTools: { create_item: paidHandler }
}));

afterEach(() => {
	mode.workspaceCopy = false;
	vi.resetAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

test('waits for Desktop edits before updating and leaves read-only calls cancelable', async () => {
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
	const reading = deferred<{ data: string }>();
	const writing = deferred<{ data: string }>();
	activity.mockReturnValue(reading.promise);
	handlers.wear_items.mockReturnValue(writing.promise);
	const { signal } = new AbortController();
	const read = callTool('get_activity', {}, signal, 'reader');
	expect(desktopStudioWorkPending()).toBe(false);
	const write = callTool('wear_items', { characterId: 'fixture', wear: ['hat'] }, signal);
	expect(desktopStudioWorkPending()).toBe(true);
	writing.resolve({ data: 'saved' });
	await expect(write).resolves.toEqual({ data: 'saved' });
	expect(desktopStudioWorkPending()).toBe(false);
	reading.resolve({ data: 'activity' });
	await read;
});

test('an export without a delivery saves to the approved folder, which a workspace copy lacks', async () => {
	const { signal } = new AbortController();
	exportToDestination.mockResolvedValue({ data: 'folder' });
	handlers.export_character.mockResolvedValue({ data: 'download' });
	const args = { characterId: 'saved', engine: 'unity' };
	await callTool('export_character', args, signal, undefined, undefined, 'desktop');
	expect(exportToDestination.mock.calls[0][0]).toEqual({ ...args, delivery: 'folder' });
	mode.workspaceCopy = true;
	await callTool('export_character', args, signal, undefined, undefined, 'desktop');
	expect(handlers.export_character.mock.calls[0][0]).toEqual(args);
	mode.workspaceCopy = false;
	await callTool(
		'export_character',
		{ ...args, delivery: 'download' },
		signal,
		undefined,
		undefined,
		'desktop'
	);
	expect(handlers.export_character.mock.calls[1][0]).toEqual({ ...args, delivery: 'download' });
});

test('an item, Move or Share save without a delivery uses the folder, or the picker in a workspace copy', async () => {
	const { signal } = new AbortController();
	exportMove.mockResolvedValue({ data: { result: 'saved' } });
	const args = { characterId: 'saved', clipId: 'walk' };
	await callTool('export_move', args, signal, 'session', undefined, 'desktop');
	expect(exportMove.mock.calls[0][0]).toEqual({ ...args, delivery: 'folder' });
	// A picker call is known to wait for the user, so it answers through the pending-interaction path.
	mode.workspaceCopy = true;
	await callTool('export_move', args, signal, 'session', undefined, 'desktop');
	expect(exportMove.mock.calls[1][0]).toEqual({ ...args, delivery: 'picker' });
});

test('discovers the shared catalog and reports registrations without loading a handler', async () => {
	const signal = new AbortController().signal;
	const registerTool = vi.fn();
	const browser = {} as {
		pixeldoll?: { tools(): { name: string; inputSchema: { type: string } }[] };
	};
	const dataset = {};
	const browserTools = listTools('browser');
	const webmcpTools = listTools('webmcp');
	vi.stubGlobal('window', browser);
	vi.stubGlobal('document', { modelContext: { registerTool }, documentElement: { dataset } });
	const uninstall = installAutomation();
	try {
		expect(browser.pixeldoll!.tools().map(({ name }) => name)).toEqual(
			browserTools.map(({ name }) => name)
		);
		browser.pixeldoll!.tools()[0].inputSchema.type = 'altered';
		expect(browser.pixeldoll!.tools()[0].inputSchema.type).toBe('object');
		await vi.waitFor(() => expect(dataset).toEqual({ webmcp: String(webmcpTools.length) }));
		expect(registerTool.mock.calls.map(([tool]) => tool.name)).toEqual(
			webmcpTools.map(({ name }) => name)
		);
		expect(registerTool.mock.calls[0][1].signal.aborted).toBe(false);
		expect(handlers.open_character).not.toHaveBeenCalled();
		await expect(callTool('constructor', {}, signal)).rejects.toMatchObject({ code: 'not_found' });
	} finally {
		uninstall();
	}
	expect(browser.pixeldoll).toBeUndefined();
	expect(registerTool.mock.calls[0][1].signal.aborted).toBe(true);
});

test('evidence from an earlier render gives way to the view set_view reports', async () => {
	const browser = {} as { pixeldoll?: { call(name: string, args: Json): Promise<Json> } };
	vi.stubGlobal('window', browser);
	vi.stubGlobal('document', { documentElement: { dataset: {} } });
	const page = { rows: [], columns: [] };
	handlers.render_frames.mockResolvedValue({
		data: {},
		images: [{ label: 'walk', width: 1, height: 1, scale: 1, page }]
	});
	panel.fit.mockReturnValue({ shown: 1, clipped: false });
	const view = { characterId: 'one', allDirections: true };
	const uninstall = installAutomation();
	try {
		await browser.pixeldoll!.call('render_frames', { characterId: 'one' });
		expect(panel.show).toHaveBeenCalledOnce();
		// A refused call changed nothing, so the evidence stays to look at.
		setView.mockRejectedValueOnce(new AgentError('A window is open.', 'needs_user'));
		expect(await browser.pixeldoll!.call('set_view', view)).toMatchObject({ ok: false });
		expect(panel.hide).not.toHaveBeenCalled();
		setView.mockResolvedValue({ data: { allDirections: true } });
		// Nor does a call that only reads the view.
		await browser.pixeldoll!.call('set_view', { characterId: 'one' });
		expect(panel.hide).not.toHaveBeenCalled();
		expect(await browser.pixeldoll!.call('set_view', view)).toMatchObject({ ok: true });
		expect(panel.hide).toHaveBeenCalledOnce();
	} finally {
		uninstall();
	}
});

test('validates explicit character guards and snapshots arguments before queueing calls across clients', async () => {
	const { signal } = new AbortController();
	await expect(callTool('wear_items', { wear: ['hat'] }, signal)).rejects.toThrow(
		'needs "characterId"'
	);
	await expect(callTool('open_character', null, signal)).rejects.toThrow('must be an object');
	await expect(
		callTool('open_character', { characterId: 'one', extra: true }, signal)
	).rejects.toThrow('unknown property');
	await expect(
		callTool('open_character', JSON.parse('{"characterId":"one","__proto__":{}}'), signal)
	).rejects.toThrow('unknown property');

	const started = deferred<void>();
	const finish = deferred<{ data: string }>();
	handlers.open_character.mockImplementation(() => {
		started.resolve();
		return finish.promise;
	});
	handlers.wear_items.mockResolvedValue({ data: 'outfit' });
	activity.mockResolvedValue({ data: 'activity' });
	const opening = callTool('open_character', { characterId: 'one' }, signal, 'first');
	await started.promise;
	const mutable = { characterId: 'one', wear: ['hat'] };
	const editing = callTool('wear_items', mutable, signal, 'second');
	mutable.wear[0] = 'boots';
	try {
		await expect(callTool('get_activity', {}, signal, 'second')).resolves.toEqual({
			data: 'activity'
		});
		expect(handlers.wear_items).not.toHaveBeenCalled();
	} finally {
		finish.resolve({ data: 'opened' });
	}
	await expect(opening).resolves.toEqual({ data: 'opened' });
	await expect(editing).resolves.toEqual({ data: 'outfit' });
	expect(handlers.wear_items).toHaveBeenCalledWith(
		{ characterId: 'one', wear: ['hat'] },
		signal,
		'second',
		undefined
	);
	expect(activity).toHaveBeenCalledWith({}, signal, 'second');
});

test('enforces JSON Schema string limits in Unicode code points', async () => {
	const { signal } = new AbortController();
	handlers.save_outfit.mockResolvedValue({ data: 'saved' });
	const args = { characterId: 'one', name: '😀'.repeat(80) };
	await expect(callTool('save_outfit', args, signal)).resolves.toEqual({ data: 'saved' });
	await expect(callTool('save_outfit', { ...args, name: `${args.name}a` }, signal)).rejects.toThrow(
		'at most 80 characters'
	);
	expect(handlers.save_outfit).toHaveBeenCalledOnce();
});

test('cancels queued tools before invoking any handler and passes the caller to paid tools', async () => {
	const running = deferred<{ data: string }>();
	handlers.open_character.mockReturnValue(running.promise);
	paidHandler.mockResolvedValue({ data: 'quote' });
	const controller = new AbortController();
	const signal = new AbortController().signal;
	const call = callTool('open_character', { characterId: 'one' }, signal);
	const args = { characterId: 'one', slot: 'head', prompt: 'hat', dryRun: true };
	const canceled = callTool('create_item', args, controller.signal, 'first');
	controller.abort();
	running.resolve({ data: 'opened' });
	await call;
	await expect(canceled).rejects.toMatchObject({ code: 'canceled' });
	expect(paidHandler).not.toHaveBeenCalled();
	await expect(callTool('create_item', args, signal, 'second', 'Fixture client')).resolves.toEqual({
		data: 'quote'
	});
	expect(paidHandler).toHaveBeenCalledWith(args, signal, 'second', 'Fixture client');
});
