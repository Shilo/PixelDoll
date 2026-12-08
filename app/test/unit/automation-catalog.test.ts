import { afterEach, expect, test, vi } from 'vitest';
import {
	browserToolsEnabled,
	clearCopiedBrowserToolsConsent,
	requestBrowserTools
} from '../../src/lib/renderer.ts';
import { EXPORT_ENGINES } from '../../src/lib/store/manifest.ts';
import { installAutomation } from '../../src/studio/automation/bridge.ts';
import catalog from '../../src/studio/automation/catalog.json';
import instructions from '../../src/studio/automation/instructions.md?raw';
import guide from '../../src/studio/automation/guide.md?raw';
import { AgentError, UUID_V4_PATTERN } from '../../src/studio/automation/contract.ts';
import {
	APP_PROFILES,
	assertToolSupported,
	ALIASES,
	COMPACT_TOOLS,
	forOlderShell,
	listTools,
	PROXIES,
	preferredExportDelivery,
	unavailableTools,
	waitsForUser
} from '../../src/studio/automation/toolCatalog.ts';
import {
	cancelInteractions,
	INTERACTION_GRACE_MS,
	interactionsFor
} from '../../src/studio/automation/interactions.ts';
import { callTool } from '../../src/studio/automation/tools.ts';
import { PAID_BY_KIND } from '../../src/studio/automation/next.ts';

const { exportCharacter, exportToPicker, requestBudget, requestControl } = vi.hoisted(() => ({
	exportCharacter: vi.fn(),
	exportToPicker: vi.fn(),
	requestBudget: vi.fn(),
	requestControl: vi.fn()
}));

vi.mock('../../src/studio/automation/freeTools.ts', () => ({
	freeTools: { export_character: exportCharacter }
}));
vi.mock('../../src/studio/automation/artifactTools.ts', () => ({
	exportCharacterToDestination: exportToPicker,
	saveShareMedia: vi.fn()
}));
vi.mock('../../src/studio/automation/paid/index.ts', () => ({
	paidTools: { request_budget: requestBudget, request_operation_control: requestControl }
}));

afterEach(() => {
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});

// Desktop has one window, so it never lists the browser tab handoff.
const intakeCatalog = catalog
	// confirm_request is listed only for AI apps whose owner lets them confirm in chat.
	.filter(({ name }) => name !== 'request_tab_handoff' && name !== 'confirm_request')
	// The broker reads which profiles list each tool (the core loop in both, a proxy in Compact only, an alias in
	// neither) and which tools are proxies.
	.map((tool) =>
		COMPACT_TOOLS.has(tool.name) || PROXIES.has(tool.name) || ALIASES.has(tool.name)
			? {
					...tool,
					annotations: {
						...tool.annotations,
						desktop: {
							...(tool.annotations as { desktop?: object }).desktop,
							list: COMPACT_TOOLS.has(tool.name)
								? 'both'
								: PROXIES.has(tool.name)
									? 'compact'
									: 'none',
							...(PROXIES.has(tool.name) && { proxy: true })
						}
					}
				}
			: tool
	)
	.map((tool) =>
		tool.name === 'create_character'
			? { ...tool, description: expect.stringContaining('Use referenceZip') }
			: tool
	);
const folderPublishTools = [
	'publish_project_folder',
	'plan_project_folder_publish',
	'manage_project_folder'
];

test('gives a shell without tool-policy-2 only the timeout classes and listing words it reads', () => {
	const legacy = forOlderShell([
		{ name: 'slow', annotations: { desktop: { timeout: 45, list: ['full', 'compact'] } } },
		{ name: 'long', annotations: { desktop: { timeout: 200, list: ['compact', 'minimal'] } } },
		{ name: 'lean', annotations: { desktop: { list: ['minimal'] as never } } },
		{ name: 'full', annotations: { desktop: { list: ['full'] } } },
		{ name: 'old', annotations: { desktop: { timeout: 'interactive', list: 'both' } } },
		{ name: 'plain' }
	]);
	expect(legacy.map(({ annotations }) => annotations?.desktop)).toEqual([
		{ timeout: 'standard', list: 'both' },
		{ timeout: 'interactive', list: 'compact' },
		{ list: 'none' },
		{},
		{ timeout: 'interactive', list: 'both' },
		undefined
	]);
	// Today's catalog, with every option and connection on, is already readable by such a shell.
	const tools = listTools('desktop', true, true, true, true, true, true);
	expect(forOlderShell(tools)).toEqual(tools);
	for (const { annotations } of tools) {
		const desktop = (annotations as { desktop?: { timeout?: unknown; list?: unknown } }).desktop;
		expect([undefined, 'standard', 'interactive', 'pickerDelivery']).toContain(desktop?.timeout);
		expect([undefined, 'full', 'both', 'compact', 'none']).toContain(desktop?.list);
	}
});

test('keeps the one-page catalog and server instructions within their context budgets', () => {
	// What an AI app receives: the broker strips `annotations.desktop` and marks always-loaded tools in `_meta`.
	const received = ({ annotations, ...tool }: (typeof catalog)[number]) => {
		const { desktop, ...rest } = annotations as { desktop?: { alwaysLoad?: boolean } };
		return {
			...tool,
			annotations: rest,
			...(desktop?.alwaysLoad && { _meta: { 'anthropic/alwaysLoad': true } })
		};
	};
	const size = (tools: typeof catalog) =>
		new TextEncoder().encode(JSON.stringify(tools.map(received))).length;
	// Full never lists the proxies or the aliases; Compact lists only the core loop and the proxies.
	const full = catalog.filter(({ name }) => !PROXIES.has(name) && !ALIASES.has(name));
	const bytes = size(full);
	expect(catalog).toHaveLength(145);
	// VS Code sends at most 128 tools per request: Full stays within it with every option and connection on.
	expect(full.filter(({ name }) => name !== 'request_tab_handoff').length).toBeLessThanOrEqual(128);
	for (const [alias, tool] of ALIASES) {
		expect(catalog.some(({ name }) => name === alias)).toBe(true);
		expect(catalog.some(({ name }) => name === tool) && !ALIASES.has(tool)).toBe(true);
	}
	expect(bytes).toBeLessThanOrEqual(165_000);
	expect(Math.ceil(bytes / 4)).toBeLessThanOrEqual(41_250);
	const compact = catalog.filter(({ name }) => COMPACT_TOOLS.has(name) || PROXIES.has(name));
	expect(compact).toHaveLength(COMPACT_TOOLS.size + PROXIES.size);
	expect(size(compact)).toBeLessThanOrEqual(40_000);
	expect(new TextEncoder().encode(instructions).length).toBeLessThanOrEqual(2_048);
	const first = instructions.slice(0, 512);
	// The entry point and the paid recovery rules come first, so a client that truncates still keeps them.
	for (const rule of [
		'pixeldoll_overview',
		'Call one to start it',
		'repeat the identical call',
		'instead of buying twice'
	])
		expect(first).toContain(rule);
	// The overview's guide, returned on every transport, carries the paid options in full.
	expect(new TextEncoder().encode(guide).length).toBeLessThanOrEqual(2_048);
	for (const option of ['dryRun', 'request_budget', 'maxGenerations', 'expectedQuote'])
		expect(guide).toContain(option);
	expect(guide).toContain('acceptWarnings only after the user agrees');
	const enhance = catalog.find(({ name }) => name === 'enhance_prompt')!;
	expect(Object.keys(enhance.inputSchema.properties!)).toEqual([
		'kind',
		'text',
		'context',
		'dryRun',
		'maxGenerations',
		'budgetGenerations',
		'expectedQuote',
		'requestId',
		'quoteDetail'
	]);
});

test('generation tool discovery offers model guidance beside dryRun, not in the description', () => {
	const generationNames = [
		'create_character',
		'setup_character_rig',
		'create_item',
		'add_move',
		'pose_equipment',
		'create_try_on_looks',
		'finish_try_on_look',
		'create_state',
		'fit_state_joints',
		'edit_appearance'
	];
	// Codex rejects an input schema over 5,000 bytes by default; the margin leaves room for one more option.
	const oversized = (tools: ReturnType<typeof listTools>) =>
		tools
			.filter(
				({ inputSchema }) => new TextEncoder().encode(JSON.stringify(inputSchema)).length > 4_500
			)
			.map(({ name }) => name);
	expect(oversized(listTools('desktop', true, true, true, true, true, true))).toEqual([]);
	for (const transport of ['desktop', 'assistant', 'webmcp'] as const) {
		const tools = listTools(transport);
		expect(oversized(tools)).toEqual([]);
		expect(new TextEncoder().encode(JSON.stringify(tools)).length).toBeLessThan(256 * 1024);
		for (const name of generationNames) {
			const tool = tools.find((candidate) => candidate.name === name);
			// A dry run is for comparing options, so the description leads with starting the work.
			expect(tool?.description).not.toContain('dryRun');
			expect(
				(tool?.inputSchema.properties?.quoteDetail as { description: string }).description
			).toContain('modelGuidance');
		}
	}
});

test('the desktop profile table stays within what installed shells can read', () => {
	// desktop/mcp/src/broker.rs (ProfileTable::registered) skips entries past these rules and falls back to its compiled
	// table without a known default, so a table that breaks them would ship silently.
	const profiles = ['full', 'compact'];
	expect(profiles).toContain(APP_PROFILES.default);
	expect(APP_PROFILES.apps.length).toBeLessThanOrEqual(32);
	for (const [name, profile] of APP_PROFILES.apps) {
		expect(name.trim(), name).not.toBe('');
		expect([...name].length, name).toBeLessThanOrEqual(80);
		expect(name, name).toBe(name.toLowerCase());
		expect(profiles, name).toContain(profile);
	}
});

test('every description opens with what the tool does, and paid tools say so', () => {
	const paid = new Set([...Object.values(PAID_BY_KIND), 'enhance_prompt']);
	for (const transport of ['desktop', 'assistant', 'webmcp'] as const)
		for (const { name, description } of listTools(transport)) {
			expect(description, name).not.toMatch(/^(Paid|Free|Desktop only)\./);
			if (paid.has(name)) expect(description, name).toContain('Paid.');
		}
});

test('preserves desktop metadata and restricts discovery by connection', () => {
	vi.stubGlobal('window', {
		__TAURI__: { core: { invoke: vi.fn() } },
		isSecureContext: true,
		showSaveFilePicker: vi.fn()
	});
	vi.stubGlobal('navigator', { locks: {} });
	expect(listTools('desktop', true, true, true, true, true)).toEqual(
		intakeCatalog.filter(({ name }) => !folderPublishTools.includes(name))
	);
	expect(
		listTools('desktop', true, true, true, true, true, true).map(({ name }) => name)
	).toContain('confirm_request');
	for (const transport of ['assistant', 'webmcp', 'browser'] as const) {
		const tools = listTools(transport);
		const names = tools.map(({ name }) => name);
		expect(names).toEqual(expect.arrayContaining(['render_frames', 'wear_items']));
		expect(names.includes('cancel_operation')).toBe(transport === 'assistant');
		for (const native of [
			'import_local_character',
			'inspect_local_character_zip',
			'plan_import',
			'apply_import',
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
		expect(exported.inputSchema.properties).not.toHaveProperty('requestId');
		expect(exported.annotations).not.toHaveProperty('desktop');
		for (const paid of [
			'request_budget',
			'create_character',
			'create_item',
			'add_move',
			'pose_equipment',
			'create_try_on_looks',
			'finish_try_on_look'
		]) {
			expect(names.includes(paid)).toBe(
				transport === 'assistant' || (transport === 'webmcp' && paid !== 'request_budget')
			);
			if (transport === 'webmcp' && paid !== 'request_budget') {
				const description = tools.find(({ name }) => name === paid)?.description;
				expect(description).toContain('asks the user to approve each paid tool call');
				expect(description).not.toContain('budget');
			}
		}
	}
});

test('only tools that can reach PixelLab are marked open world', () => {
	expect(
		catalog.filter(({ annotations }) => annotations.openWorldHint).map(({ name }) => name)
	).toEqual([
		'create_character',
		'enhance_prompt',
		'setup_character_rig',
		'create_item',
		'cancel_draft',
		'add_move',
		'pose_equipment',
		'accept_new_move',
		'list_pixellab_characters',
		'import_pixellab_character',
		'link_pixellab_character',
		'create_try_on_looks',
		'finish_try_on_look',
		'create_state',
		'continue_state',
		'accept_new_state',
		'fit_state_joints',
		'edit_appearance',
		'resume_queue',
		'choose_paid_option',
		// The Compact proxies reach the tools above by name.
		'pixeldoll_read',
		'pixeldoll_change'
	]);
});

test('the overview explains which tools a connection lacks', () => {
	expect(unavailableTools('webmcp')).toEqual(
		expect.arrayContaining([
			{ why: 'Needs PixelDoll Desktop.', tools: expect.arrayContaining(['share_media']) },
			{
				why: expect.stringContaining('approve each paid call'),
				tools: expect.arrayContaining(['request_budget'])
			}
		])
	);
	expect(unavailableTools('browser')).toEqual(
		expect.arrayContaining([
			{
				why: expect.stringContaining('connected AI app'),
				tools: expect.arrayContaining(['create_item'])
			}
		])
	);
});

test('character ZIP export advertises every Studio engine', () => {
	const tool = assertToolSupported('desktop', 'export_character');
	expect(tool.inputSchema.properties?.engine?.enum).toEqual(EXPORT_ENGINES);
});

test('publish and plan discovery require folder support while folder status remains visible', () => {
	const transports = ['desktop', 'assistant', 'webmcp', 'browser'] as const;
	const inspect = 'get_project_folder';
	const args = {
		characterId: 'hero',
		linkedAt: '2026-12-03T00:00:00.000Z 6f0bcb7a-0fda-4a87-91d6-a4cc2e86e0e8'
	};
	const input = (name: string) =>
		name === 'publish_project_folder'
			? { ...args, planId: 'abc' }
			: name === 'manage_project_folder'
				? { ...args, action: 'auto_on' }
				: args;
	for (const transport of transports) {
		const names = listTools(transport).map(({ name }) => name);
		expect(names).toContain(inspect);
		for (const name of folderPublishTools) {
			expect(names).not.toContain(name);
			if (transport !== 'desktop')
				expect(() => assertToolSupported(transport, name, args)).toThrow('unavailable');
		}
	}
	for (const name of folderPublishTools)
		expect(assertToolSupported('desktop', name, input(name)).name).toBe(name);
	expect(() => assertToolSupported('desktop', 'publish_project_folder', args)).toThrow('planId');
	vi.stubGlobal('isSecureContext', true);
	vi.stubGlobal('showDirectoryPicker', vi.fn());
	for (const name of folderPublishTools)
		expect(listTools('webmcp').map((tool) => tool.name)).not.toContain(name);
	vi.stubGlobal('FileSystemHandle', {
		prototype: { queryPermission: vi.fn(), requestPermission: vi.fn() }
	});
	vi.stubGlobal('navigator', { locks: {} });
	vi.stubGlobal('window', {
		__TAURI__: { core: { invoke: vi.fn() } },
		isSecureContext: true,
		showSaveFilePicker: vi.fn()
	});
	expect(listTools('desktop', true, true, false, true, true)).toEqual(intakeCatalog);
	expect(
		listTools('desktop', true).find(({ name }) => name === 'export_character')?.inputSchema
			.properties
	).not.toHaveProperty('requestId');
	for (const transport of transports) {
		for (const name of folderPublishTools) {
			const available =
				name !== 'publish_project_folder' || transport === 'desktop' || transport === 'assistant';
			expect(listTools(transport).some((tool) => tool.name === name)).toBe(available);
			if (available) expect(assertToolSupported(transport, name, input(name)).name).toBe(name);
			else expect(() => assertToolSupported(transport, name, input(name))).toThrow('unavailable');
		}
	}
	expect(
		assertToolSupported('desktop', 'plan_project_folder_publish', args).annotations
	).toMatchObject({ readOnlyHint: true, consequentialHint: false });
});

test('desktop discovery hides picker-only tools and keeps the download route without a save picker', () => {
	const desktop = {
		__TAURI__: { core: { invoke: vi.fn() } },
		isSecureContext: true
	};
	vi.stubGlobal('window', desktop);
	const names = listTools('desktop').map(({ name }) => name);
	for (const name of ['share_media', 'export_item', 'export_move', 'export_library_backup']) {
		expect(names).not.toContain(name);
		// Existing desktop clients may still call these by name; the handler reports the missing picker.
		expect(assertToolSupported('desktop', name).name).toBe(name);
	}
	const exported = listTools('desktop').find(({ name }) => name === 'export_character')!;
	expect(exported.inputSchema.properties?.delivery?.enum).toEqual(['download']);
	expect(exported.description).toBe(
		'Download a character or saved outfit ZIP with optional contents. Manage the saved file at its destination.'
	);
	expect(exported.inputSchema.properties?.options?.properties?.includeEditable?.type).toBe(
		'boolean'
	);
	expect(exported.annotations).not.toHaveProperty('desktop');
	expect(
		listTools('desktop', true).find(({ name }) => name === 'export_character')!.inputSchema
			.properties?.delivery?.enum
	).toEqual(['download', 'folder']);
	// Without a picker, the file tools save only to the approved folder, recovering by requestId only with replay.
	for (const name of ['share_media', 'export_item', 'export_move']) {
		const schema = (replay: boolean) =>
			listTools('desktop', true, replay).find((tool) => tool.name === name)!.inputSchema.properties;
		expect(schema(false)?.delivery?.enum).toEqual(['folder']);
		expect(schema(false)).not.toHaveProperty('requestId');
		expect(schema(true)).toHaveProperty('requestId');
	}
	// Next steps and recipes name the verified delivery the calling connection was offered, never a download.
	expect(preferredExportDelivery('desktop', true)).toBe('folder');
	// Listing another connection's catalog without folder delivery changes no other connection's advice.
	listTools('desktop');
	expect(preferredExportDelivery('desktop', true)).toBe('folder');
	expect(preferredExportDelivery('browser', true)).toBeUndefined();
	expect(assertToolSupported('desktop', 'export_character', { delivery: 'picker' }).name).toBe(
		'export_character'
	);

	vi.stubGlobal('window', { ...desktop, showSaveFilePicker: vi.fn() });
	expect(listTools('desktop').map(({ name }) => name)).toEqual(
		expect.arrayContaining(['share_media', 'export_item', 'export_move', 'export_library_backup'])
	);
	expect(
		listTools('desktop').find(({ name }) => name === 'share_media')!.inputSchema.properties
	).toMatchObject({ delivery: { enum: ['picker'] } });
	// Frame ZIPs save the same way: without an approved folder only the picker is offered.
	for (const name of ['export_frames', 'export_direction_version'])
		expect(
			listTools('desktop').find((tool) => tool.name === name)!.inputSchema.properties?.delivery
				?.enum
		).toEqual(['picker']);
	expect(
		listTools('desktop', true, true).find(({ name }) => name === 'export_move')!.inputSchema
			.properties?.delivery?.enum
	).toEqual(['folder', 'picker']);
	expect(
		listTools('desktop').find(({ name }) => name === 'export_character')!.inputSchema.properties
			?.delivery?.enum
	).toEqual(['download', 'picker']);
	expect(preferredExportDelivery('desktop')).toBe('picker');
	expect(preferredExportDelivery('desktop', true)).toBe('folder');
});

test('read-only native folder discovery does not advertise browser folder publishing', () => {
	vi.stubGlobal('navigator', { locks: {} });
	const desktop = listTools('desktop', false, false, true).map(({ name }) => name);
	expect(desktop).toEqual(
		expect.arrayContaining(['inspect_local_character_zip', 'plan_import', 'apply_import'])
	);
	for (const name of folderPublishTools) expect(desktop).not.toContain(name);
	expect(listTools('desktop').map(({ name }) => name)).not.toEqual(
		expect.arrayContaining(['inspect_local_character_zip', 'plan_import'])
	);
	for (const tool of ['create_character', 'create_state', 'edit_appearance']) {
		const referenceSchema = (nativeImport: boolean) =>
			listTools('desktop', false, false, nativeImport).find(({ name }) => name === tool)
				?.inputSchema.properties;
		expect(referenceSchema(true)).toHaveProperty('referenceZip');
		expect(referenceSchema(false)).not.toHaveProperty('referenceZip');
	}
	const backupPreview = (nativeImport: boolean) =>
		listTools('desktop', false, false, nativeImport).find(
			({ name }) => name === 'preview_library_backup'
		)?.inputSchema.properties;
	expect(backupPreview(true)).toHaveProperty('fileName');
	expect(backupPreview(false)).toEqual({});
	for (const transport of ['assistant', 'webmcp'] as const)
		for (const tool of ['create_character', 'create_state', 'edit_appearance'])
			expect(assertToolSupported(transport, tool).inputSchema.properties).not.toHaveProperty(
				'referenceZip'
			);
	// add_move reads a planned import's motion or its frames from the same folder.
	const addMove = (nativeImport: boolean) =>
		listTools('desktop', false, false, nativeImport).find(({ name }) => name === 'add_move')
			?.inputSchema.properties;
	for (const field of ['importedMotion', 'frameZip']) {
		expect(addMove(true)).toHaveProperty(field);
		expect(addMove(false)).not.toHaveProperty(field);
		for (const transport of ['assistant', 'webmcp'] as const)
			expect(assertToolSupported(transport, 'add_move').inputSchema.properties).not.toHaveProperty(
				field
			);
	}
	expect(addMove(false)).toHaveProperty('startFrom');
});

test('paid results save through the picker only where the desktop can confirm a save', () => {
	const delivery = () =>
		listTools('desktop', false, false, false).find(({ name }) => name === 'choose_paid_option')
			?.inputSchema.properties?.delivery;
	expect(
		assertToolSupported('assistant', 'choose_paid_option').inputSchema.properties?.delivery
	).toMatchObject({ enum: ['download'] });
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } }, isSecureContext: true });
	expect(delivery()).toMatchObject({ enum: ['download'] });
	vi.stubGlobal('window', {
		__TAURI__: { core: { invoke: vi.fn() } },
		isSecureContext: true,
		showSaveFilePicker: vi.fn()
	});
	expect(delivery()).toMatchObject({ enum: ['download', 'picker'] });
});

test('only the backup-folder feature exposes private folder delivery', () => {
	const desktop = {
		__TAURI__: { core: { invoke: vi.fn() } },
		isSecureContext: true
	};
	const backup = (nativeBackup: boolean) =>
		listTools('desktop', true, true, true, nativeBackup).find(
			({ name }) => name === 'export_library_backup'
		);
	vi.stubGlobal('window', desktop);
	expect(backup(false)).toBeUndefined();
	expect(backup(true)?.inputSchema).toMatchObject({
		properties: { delivery: { enum: ['folder'] }, requestId: { type: 'string' } },
		required: ['delivery', 'requestId']
	});
	vi.stubGlobal('window', { ...desktop, showSaveFilePicker: vi.fn() });
	expect(backup(false)?.inputSchema.properties).toEqual({});
	expect(backup(true)?.inputSchema.properties).toHaveProperty('requestId');
	expect(backup(true)?.inputSchema.required).toBeUndefined();
});

test('WebMCP Try On descriptions tell callers to expect individual approval prompts', () => {
	for (const name of ['create_try_on_looks', 'finish_try_on_look']) {
		const tool = assertToolSupported('webmcp', name);
		expect(tool.description).toContain('asks the user to approve each paid tool call');
		expect(tool.description).not.toContain('budget');
		for (const transport of ['desktop', 'assistant'] as const)
			expect(assertToolSupported(transport, name).inputSchema.properties).toHaveProperty(
				'budgetGenerations'
			);
	}
});

test.each([
	{ type: 'navigate', opener: null, retained: false },
	{ type: 'back_forward', opener: null, retained: false },
	{ type: 'reload', opener: {}, retained: false },
	{ type: 'reload', opener: null, retained: true }
])('stored WebMCP consent on $type with opener $opener is retained: $retained', (scenario) => {
	const key = 'pixeldoll.webmcp';
	const storage = new Map<string, string>();
	const browser = { opener: null as object | null };
	vi.stubGlobal('window', browser);
	vi.stubGlobal('performance', { getEntriesByType: () => [{ type: scenario.type }] });
	vi.stubGlobal('sessionStorage', {
		getItem: (key: string) => storage.get(key),
		setItem: (key: string, value: string) => storage.set(key, value),
		removeItem: (key: string) => storage.delete(key)
	});
	requestBrowserTools(true);
	browser.opener = scenario.opener;
	clearCopiedBrowserToolsConsent();
	expect(browserToolsEnabled()).toBe(scenario.retained);
	expect(storage.has(key)).toBe(scenario.retained);
	requestBrowserTools(true);
	expect(browserToolsEnabled()).toBe(true);
	expect(browser.opener).toBeNull();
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
	// A call that can wait for the user runs under its own signal, which the call's cancel aborts while it is open.
	expect(exportToPicker).toHaveBeenCalledWith(delivery, expect.any(AbortSignal), 'native', 'MCP');
	expect(requestBudget).toHaveBeenCalledWith(budget, signal, 'chat', 'Assistant');
});

test('a budget request waiting for its answer does not hold up other calls', async () => {
	let answer: (result: unknown) => void = () => {};
	requestBudget.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
	exportCharacter.mockResolvedValue({ data: 'download requested' });
	const signal = new AbortController().signal;
	const asking = callTool(
		'request_budget',
		{ generations: 2, purpose: 'Draw a knight' },
		signal,
		'a',
		'App A'
	);
	await vi.waitFor(() => expect(requestBudget).toHaveBeenCalledOnce());
	await expect(callTool('export_character', {}, signal, 'b', 'App B')).resolves.toEqual({
		data: 'download requested'
	});
	answer({ data: { answer: 'allowed' } });
	await expect(asking).resolves.toEqual({ data: { answer: 'allowed' } });
});

test('a call still waiting for the user returns an activityId and reports its outcome later', async () => {
	vi.useFakeTimers();
	try {
		const answers: ((result: Promise<unknown>) => void)[] = [];
		exportToPicker.mockImplementation(
			() => new Promise((resolve) => answers.push((result) => resolve(result)))
		);
		const start = async () => {
			const call = callTool(
				'export_character',
				{ delivery: 'picker' },
				new AbortController().signal,
				'native',
				'MCP',
				'desktop'
			);
			await vi.advanceTimersByTimeAsync(INTERACTION_GRACE_MS);
			return (await call).data as { activityId: string };
		};
		const saved = await start();
		expect(saved).toMatchObject({
			tool: 'export_character',
			outcome: 'pending',
			next: [{ tool: 'get_activity', args: { ids: [saved.activityId] } }]
		});
		expect(interactionsFor('native')).toEqual([
			{
				kind: 'interaction',
				activityId: saved.activityId,
				tool: 'export_character',
				outcome: 'pending'
			}
		]);
		expect(interactionsFor('other')).toEqual([]);
		answers[0](Promise.resolve({ data: { delivery: 'verified' } }));
		await vi.waitFor(() =>
			expect(interactionsFor('native')[0]).toMatchObject({
				outcome: 'done',
				result: { delivery: 'verified' }
			})
		);

		const declined = await start();
		answers[1](Promise.reject(new AgentError('The user canceled the save.', 'needs_user')));
		await vi.waitFor(() =>
			expect(interactionsFor('native')[1]).toMatchObject({
				activityId: declined.activityId,
				outcome: 'failed',
				error: { code: 'needs_user', error: 'The user canceled the save.' }
			})
		);

		await start();
		const signal = exportToPicker.mock.calls[2][1] as AbortSignal;
		cancelInteractions((session) => session === 'native');
		expect(signal.aborted).toBe(true);
		expect(interactionsFor('native')).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});

test('a pending interaction frees the tool queue and refuses a second prompt until it settles', async () => {
	vi.useFakeTimers();
	try {
		let answer: (result: unknown) => void = () => {};
		requestControl.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
		exportToPicker.mockResolvedValue({ data: { delivery: 'verified' } });
		exportCharacter.mockResolvedValue({ data: 'download requested' });
		const signal = new AbortController().signal;
		const control = { activityId: 'a1', characterId: 'k1' };
		const asking = callTool('request_operation_control', control, signal, 'native', 'MCP');
		await vi.advanceTimersByTimeAsync(INTERACTION_GRACE_MS);
		const pending = (await asking).data as { activityId: string; outcome: string };
		expect(pending.outcome).toBe('pending');

		// A queued call no longer waits behind the open prompt.
		await expect(
			callTool('export_character', { delivery: 'download' }, signal, 'native', 'MCP')
		).resolves.toMatchObject({ data: 'download requested' });

		// A second prompt from this connection names the first; another connection is told to ask the user.
		const same = await callTool(
			'export_character',
			{ delivery: 'picker' },
			signal,
			'native',
			'MCP'
		).catch((error: unknown) => error);
		expect(same).toBeInstanceOf(AgentError);
		expect(same).toMatchObject({
			code: 'busy',
			message: expect.stringContaining(pending.activityId),
			next: [{ tool: 'get_activity', args: { ids: [pending.activityId] } }]
		});
		const other = await callTool(
			'request_operation_control',
			control,
			signal,
			'other',
			'MCP'
		).catch((error: unknown) => error);
		expect(other).toMatchObject({ code: 'busy', stopAction: expect.any(String) });
		expect(exportToPicker).not.toHaveBeenCalled();
		expect(requestControl).toHaveBeenCalledTimes(1);

		// The answer still reaches get_activity, and the next prompt may open.
		answer({ data: { control: 'granted' } });
		await vi.waitFor(() =>
			expect(interactionsFor('native')).toEqual([
				expect.objectContaining({
					activityId: pending.activityId,
					outcome: 'done',
					result: { control: 'granted' }
				})
			])
		);
		await expect(
			callTool('export_character', { delivery: 'picker' }, signal, 'native', 'MCP')
		).resolves.toEqual({ data: { delivery: 'verified' } });

		// Ending the connection closes a waiting prompt and frees the slot.
		requestControl.mockImplementation(() => new Promise(() => {}));
		const again = callTool('request_operation_control', control, signal, 'native', 'MCP');
		await vi.advanceTimersByTimeAsync(INTERACTION_GRACE_MS);
		await again;
		const promptSignal = requestControl.mock.calls[1][1] as AbortSignal;
		cancelInteractions((session) => session === 'native');
		expect(promptSignal.aborted).toBe(true);
		requestControl.mockResolvedValue({ data: { control: 'granted' } });
		await expect(
			callTool('request_operation_control', control, signal, 'other', 'MCP')
		).resolves.toMatchObject({ data: { control: 'granted' } });
	} finally {
		cancelInteractions(() => true);
		vi.useRealTimers();
	}
});

test('every requestId shares one UUID v4 schema that the handlers check the same way', () => {
	const ids = catalog.flatMap(({ inputSchema }) => {
		const id = (inputSchema.properties as Record<string, Record<string, unknown>>).requestId;
		return id ? [id] : [];
	});
	expect(ids.length).toBeGreaterThan(9);
	for (const id of ids)
		expect(id).toMatchObject({
			type: 'string',
			minLength: 36,
			maxLength: 36,
			pattern: UUID_V4_PATTERN
		});
});

type Schema = Record<string, unknown> & {
	required?: string[];
	properties?: Record<string, Schema>;
	items?: Schema;
	anyOf?: Schema[];
	additionalProperties?: boolean | Schema;
};
/** Every property schema in the catalog with its tool and path. */
const properties = catalog.flatMap(({ name, inputSchema }) => {
	const found: { path: string; name: string; schema: Schema; required: boolean }[] = [];
	const walk = (schema: Schema, path: string) => {
		for (const [key, value] of Object.entries(schema.properties ?? {})) {
			found.push({
				path: `${name}.${path}${key}`,
				name: key,
				schema: value,
				required: schema.required?.includes(key) === true
			});
			walk(value, `${path}${key}.`);
		}
		if (schema.items) walk(schema.items, path);
	};
	walk(inputSchema as unknown as Schema, '');
	return found;
});

test('every catalog property is described or covered by the shared instructions', () => {
	const sharedPaidFields = new Set([
		'dryRun',
		'expectedQuote',
		'requestId',
		'maxGenerations',
		'budgetGenerations'
	]);
	const missing = properties.filter(({ name, schema, path, required }) => {
		if (typeof schema.description === 'string' && schema.description.trim()) return false;
		if (name === 'characterId' && required) return false;
		return !sharedPaidFields.has(name) || path.split('.').length !== 2;
	});
	expect(missing.map(({ path }) => path)).toEqual([]);
});

test('catalog schemas use only keywords the validator checks', () => {
	const checked = new Set([
		'type',
		'anyOf',
		'description',
		'properties',
		'required',
		'items',
		'enum',
		'minimum',
		'maximum',
		'minLength',
		'maxLength',
		'pattern',
		'minItems',
		'maxItems',
		'uniqueItems',
		'additionalProperties'
	]);
	const unchecked = new Set<string>();
	const walk = (schema: Schema) => {
		for (const key of Object.keys(schema)) if (!checked.has(key)) unchecked.add(key);
		for (const value of Object.values(schema.properties ?? {})) walk(value);
		if (schema.items) walk(schema.items);
		for (const option of schema.anyOf ?? []) walk(option);
		if (typeof schema.additionalProperties === 'object') walk(schema.additionalProperties);
	};
	for (const { inputSchema } of catalog) walk(inputSchema as unknown as Schema);
	expect([...unchecked]).toEqual([]);
});

test('every id shares one length limit, except the UUID requestId, the exportId name and PixelLab links', () => {
	const exceptions = new Set(['requestId', 'exportId', 'pixelLabId']);
	const limits = properties.flatMap(({ path, name, schema }) => {
		const id = schema.type === 'array' ? schema.items : schema;
		return /Ids?$/.test(name) && !exceptions.has(name) && id?.type === 'string'
			? [[path, id.maxLength]]
			: [];
	});
	expect(limits.length).toBeGreaterThan(100);
	expect(limits.filter(([, limit]) => limit !== 200)).toEqual([]);
});

test('every tool sets each hint', () => {
	const hints = [
		'readOnlyHint',
		'consequentialHint',
		'untrustedContentHint',
		'destructiveHint',
		'openWorldHint'
	];
	for (const { name, annotations } of catalog)
		for (const hint of hints)
			expect(typeof (annotations as Record<string, unknown>)[hint], `${name}.${hint}`).toBe(
				'boolean'
			);
});

test('tool wording matches deletion, approval, and transport contracts', () => {
	const desktopOnly = new Set(
		unavailableTools('assistant').find(({ why }) => why === 'Needs PixelDoll Desktop.')?.tools
	);
	expect(desktopOnly.size).toBeGreaterThan(0);
	// Desktop-only tools are listed only on Desktop, so their descriptions need no "Desktop only." prefix.
	const elsewhere = new Set(
		(['assistant', 'webmcp'] as const).flatMap((transport) =>
			listTools(transport).map(({ name }) => name)
		)
	);
	for (const name of [
		'set_preferences',
		'reset_preferences_or_delete_suggestions',
		'edit_or_delete_prompt_suggestions',
		'set_view',
		'open_studio',
		'copy_demo_character',
		'prepare_character_reference',
		'manage_sync'
	])
		expect(catalog.find((tool) => tool.name === name)?.annotations.readOnlyHint, name).toBe(false);

	for (const { name, title, description, annotations } of catalog) {
		expect(annotations.destructiveHint, name).toBe(name.split('_').includes('delete'));
		if (annotations.destructiveHint) {
			expect(title, name).toMatch(/\bdelete\b/i);
			expect(description, name).toMatch(/\bpermanently deletes?\b/i);
			expect(description, name).not.toMatch(/\bmove\b[^.]*\bto Trash\b/i);
		}
		if (name.startsWith('trash_') || name === 'edit_slot') {
			expect(annotations.destructiveHint, name).toBe(false);
			expect(title, name).toMatch(/\bmove\b.*\bto Trash\b/i);
			expect(description, name).toMatch(/\bmove\b[^.]*\bto Trash\b/i);
			expect(title + description, name).not.toMatch(/\bdelet(?:e|es|ed|ion)\b/i);
		}
		// Tab handoff waits for another tab to finish its jobs without prompting the user.
		if (waitsForUser(name, { delivery: 'picker' }) && name !== 'request_tab_handoff')
			expect(description, name).toMatch(/\buser approval\b/i);
		if (desktopOnly.has(name)) expect(elsewhere.has(name), name).toBe(false);
		if (annotations.readOnlyHint) expect(annotations.untrustedContentHint, name).toBe(true);
	}
});

test('only mutating tools whose repeat changes nothing more are marked idempotent', () => {
	const idempotent = catalog.filter(
		({ annotations }) => (annotations as { idempotentHint?: boolean }).idempotentHint
	);
	expect(idempotent.filter(({ annotations }) => annotations.readOnlyHint)).toEqual([]);
	// Not set_color (each call adds an undo step) or the exports and imports that replay only with a requestId.
	expect(idempotent.map(({ name }) => name).sort()).toEqual([
		'cancel_operation',
		'copy_demo_character',
		'delete_failed_character',
		'edit_identity',
		'open_character',
		'reset_preferences_or_delete_suggestions',
		'resolve_stopped_move',
		'resume_queue',
		'set_item_follow',
		'set_item_handedness',
		'set_mount_seat',
		'set_play_role'
	]);
});

test('a refusal leaves callTool with the default next step for its code, filtered by transport', async () => {
	const signal = new AbortController().signal;
	exportCharacter.mockRejectedValue(
		new AgentError('Work blocks this.', 'busy', undefined, 'paid:7')
	);
	await expect(
		callTool('export_character', { delivery: 'download' }, signal, 'native', 'MCP', 'desktop')
	).rejects.toMatchObject({
		code: 'busy',
		next: [{ tool: 'get_activity', args: { ids: ['paid:7'], waitSeconds: 110 } }]
	});
	const own = [{ tool: 'open_character', why: 'Open it.' }];
	exportCharacter.mockRejectedValue(new AgentError('Not open.', 'not_ready', own));
	await expect(
		callTool('export_character', { delivery: 'download' }, signal, 'native', 'MCP', 'desktop')
	).rejects.toMatchObject({ next: own });
});

test('render_play_sequence offers a GIF only where a verified save can take it', () => {
	const schema = (tools: ReturnType<typeof listTools>) =>
		tools.find(({ name }) => name === 'render_play_sequence')!.inputSchema.properties!;
	for (const transport of ['assistant', 'webmcp', 'browser'] as const) {
		const tools = listTools(transport);
		const properties = schema(tools);
		expect(
			tools.find(({ name }) => name === 'render_play_sequence')?.annotations.readOnlyHint
		).toBe(true);
		expect(properties.output?.enum).toEqual(['frames']);
		expect(properties).not.toHaveProperty('delivery');
		expect(properties).not.toHaveProperty('requestId');
	}
	// Desktop without a picker or approved folder still renders frames.
	vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } }, isSecureContext: true });
	expect(schema(listTools('desktop')).output?.enum).toEqual(['frames']);
	const folder = schema(listTools('desktop', true));
	expect(folder.output?.enum).toEqual(['frames', 'gif']);
	expect(folder.delivery?.enum).toEqual(['folder']);
});

test('the catalog supports explicit item fitting scopes and per-pair paid review', () => {
	const item = { characterId: 'rig-fixture', slot: 'head', prompt: 'a hat' };
	for (const poseOn of [undefined, 'all', ['walk'], []])
		expect(assertToolSupported('desktop', 'create_item', { ...item, poseOn }).name).toBe(
			'create_item'
		);
	expect(() =>
		assertToolSupported('desktop', 'create_item', { ...item, poseOn: 'walk' })
	).toThrow();
	const review = { activityId: 'paid:fixture', itemId: 'hat', moveId: 'walk', direction: 'south' };
	expect(assertToolSupported('desktop', 'review_paid_attempt', review).name).toBe(
		'review_paid_attempt'
	);
	expect(() =>
		assertToolSupported('desktop', 'review_paid_attempt', { ...review, direction: 'up' })
	).toThrow();
});
