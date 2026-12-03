import { afterEach, expect, test, vi } from 'vitest';
import { installAutomation } from '../../src/studio/automation/bridge.ts';
import catalog from '../../src/studio/automation/catalog.json';
import { assertToolSupported, listTools } from '../../src/studio/automation/toolCatalog.ts';
import { callTool } from '../../src/studio/automation/tools.ts';

const { exportCharacter, exportToPicker, requestBudget } = vi.hoisted(() => ({
	exportCharacter: vi.fn(),
	exportToPicker: vi.fn(),
	requestBudget: vi.fn()
}));

vi.mock('../../src/studio/automation/freeTools.ts', () => ({
	freeTools: { export_character: exportCharacter }
}));
vi.mock('../../src/studio/automation/artifactTools.ts', () => ({
	exportCharacterToPicker: exportToPicker,
	saveShareMedia: vi.fn()
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	paidTools: { request_budget: requestBudget }
}));

afterEach(() => {
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});

test('preserves desktop metadata and restricts discovery by connection', () => {
	expect(listTools('desktop')).toEqual(catalog);
	for (const transport of ['assistant', 'webmcp', 'browser'] as const) {
		const tools = listTools(transport);
		const names = tools.map(({ name }) => name);
		expect(names).toEqual(expect.arrayContaining(['render_frames', 'set_outfit']));
		for (const native of [
			'import_local_character',
			'import_assets_from_zip',
			'share_media',
			'preview_library_backup',
			'restore_library_backup',
			'export_library_backup',
			'export_item',
			'export_move'
		]) {
			expect(names).not.toContain(native);
			expect(() => assertToolSupported(transport, native)).toThrow(
				'unavailable on this connection'
			);
		}
		const exported = tools.find(({ name }) => name === 'export_character')!;
		expect(exported.inputSchema.properties?.delivery?.enum).toEqual(['download']);
		expect(exported.annotations).not.toHaveProperty('desktop');
		for (const paid of [
			'request_budget',
			'create_character',
			'create_item',
			'add_move',
			'pose_equipment',
			'create_item_variations',
			'finish_item_variation'
		]) {
			expect(names.includes(paid)).toBe(
				transport === 'assistant' || (transport === 'webmcp' && paid !== 'request_budget')
			);
		}
	}
});

test('browser adapters reject undiscoverable calls and preserve the download route', async () => {
	type Call = (input: unknown) => Promise<unknown>;
	const webTools = new Map<string, Call>();
	const browser = {} as {
		pixeldoll?: { call(name: string, input: unknown): Promise<unknown> };
	};
	vi.stubGlobal('window', browser);
	vi.stubGlobal('document', {
		modelContext: {
			registerTool({ name, execute }: { name: string; execute: Call }) {
				webTools.set(name, execute);
			},
			unregisterTool(name: string) {
				webTools.delete(name);
			}
		},
		documentElement: { dataset: {} }
	});
	exportCharacter.mockResolvedValue({ data: 'download requested' });
	const uninstall = installAutomation();
	try {
		await expect(browser.pixeldoll!.call('request_budget', {})).resolves.toMatchObject({
			ok: false,
			data: { code: 'unsupported' }
		});
		await expect(browser.pixeldoll!.call('export_item', {})).resolves.toMatchObject({
			ok: false,
			data: { code: 'unsupported' }
		});
		await vi.waitFor(() => expect(webTools.has('export_character')).toBe(true));
		const webExport = webTools.get('export_character')!;
		const globalExport = (input: unknown) => browser.pixeldoll!.call('export_character', input);
		for (const call of [globalExport, webExport]) {
			await expect(call({ delivery: 'picker' })).resolves.toMatchObject({
				ok: false,
				data: { code: 'invalid' }
			});
			await expect(call({ delivery: 'download' })).resolves.toMatchObject({
				ok: true,
				data: 'download requested'
			});
		}
		expect(exportCharacter).toHaveBeenCalledTimes(2);
		expect(requestBudget).not.toHaveBeenCalled();
		expect(exportToPicker).not.toHaveBeenCalled();
	} finally {
		uninstall();
	}
	await vi.waitFor(() => expect(webTools.size).toBe(0));
});

test('desktop picker and assistant budget calls still reach their handlers', async () => {
	const signal = new AbortController().signal;
	exportToPicker.mockResolvedValue({ data: 'saved' });
	requestBudget.mockResolvedValue({ data: 'approval requested' });
	const delivery = { delivery: 'picker' };
	const budget = { generations: 2, purpose: 'Create a character' };
	await expect(
		callTool('export_character', delivery, signal, 'native', 'MCP', 'desktop')
	).resolves.toEqual({ data: 'saved' });
	await expect(
		callTool('request_budget', budget, signal, 'chat', 'Assistant', 'assistant')
	).resolves.toEqual({ data: 'approval requested' });
	expect(exportToPicker).toHaveBeenCalledWith(delivery, signal, 'native', 'MCP');
	expect(requestBudget).toHaveBeenCalledWith(budget, signal, 'chat', 'Assistant');
});
