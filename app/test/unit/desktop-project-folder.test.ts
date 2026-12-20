// An agent's project folder tools: they use the link the user made, publish exactly their own request, never replace a
// file, and report how that request ended.
import { beforeEach, expect, it, vi } from 'vitest';
import type { FolderLink } from '../../src/lib/project-folder/links.ts';
import type { FolderRecord } from '../../src/lib/project-folder/plan.ts';
import { runtimeKey } from '../../src/lib/project-folder/layout.ts';
import { sha256 } from '../../src/lib/image/hash.ts';
import { domError, files, memoryFolder } from './project-folder-memory.ts';

const studio = vi.hoisted(() => ({
	doc: { id: '', items: { hat: '' }, variants: {}, loading: false, error: '' },
	store: {
		project: { images: new Map(), manifest: { name: '', rig: { animations: [] } } },
		projects: [{ id: 'hero' }, { id: 'mage' }]
	},
	ui: { toast: null as unknown },
	currentLiveRoleChoices: vi.fn<() => Record<string, string> | undefined>(() => undefined),
	toast: vi.fn(),
	hasUnsavedCharacterEdits: vi.fn(() => false),
	characterEditRevision: vi.fn(() => 0),
	prepareWorkspaceExport: vi.fn(),
	readCharacterForExport: vi.fn(),
	openProject: vi.fn(),
	openingProjectId: vi.fn(() => ''),
	openSettings: vi.fn(),
	buildExport: vi.fn(),
	readExportSettings: vi.fn(async () => ({})),
	getLink: vi.fn(),
	allLinks: vi.fn(),
	allDestinations: async () => [],
	addDestination: vi.fn(),
	updateLink: vi.fn(),
	replaceLink: vi.fn(),
	deleteLink: vi.fn(),
	deleteRecord: vi.fn(),
	readFloor: vi.fn(async () => 0),
	raiseFloor: vi.fn(),
	setKept: vi.fn(),
	readRecord: vi.fn(),
	recordWritten: vi.fn()
}));
const support = vi.hoisted(() => ({ value: 'supported' as string }));
const prompt = vi.hoisted(() => ({
	ask: vi.fn(async (_prompt: object, pick: () => Promise<unknown>) => pick())
}));
vi.mock('../../src/desktop/folderPrompt.ts', () => ({ askForFolder: prompt.ask }));

vi.mock('../../src/studio/state.svelte.ts', () => ({
	linkedRevision: () => '',
	...studio,
	lookOf: (_m: unknown, items: Record<string, string>, variants: Record<string, string>) => ({
		items,
		variants
	}),
	currentLook: () => ({ items: { ...studio.doc.items }, variants: { ...studio.doc.variants } }),
	dismissToast: () => (studio.ui.toast = null),
	characterName: () => 'hero'
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({
	openSettings: studio.openSettings
}));
vi.mock('../../src/studio/audio.svelte.ts', () => ({}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/exportLayering.ts', () => ({ exportActionLayering: vi.fn() }));
vi.mock('../../src/studio/experience/liveViews.ts', () => ({
	currentLiveLayering: vi.fn(),
	currentLiveRoleChoices: studio.currentLiveRoleChoices,
	currentRidingPose: vi.fn(),
	exportPlayRoles: vi.fn()
}));
vi.mock('../../src/lib/export/build.ts', () => ({ buildExport: studio.buildExport }));
vi.mock('../../src/lib/store/export-settings.ts', () => ({
	readExportSettings: studio.readExportSettings
}));
vi.mock('../../src/lib/project-folder/support.ts', () => ({
	folderSupport: async () => support.value
}));
vi.mock('../../src/lib/project-folder/links.ts', () => ({
	...studio,
	recordKey: (link: FolderLink) => `${link.characterId}:${link.linkedAt}`
}));

const sprite = 'sprite.png';
const exported = (look: string) => ({ kind: 'requested', entries: files({ [sprite]: look }) });
const preview = 'plan_project_folder_publish';
const publish = 'publish_project_folder';

beforeEach(() => {
	vi.resetModules();
	vi.resetAllMocks();
	vi.stubGlobal('__APP_VERSION__', 'test');
	vi.stubGlobal('__APP_COMMIT__', 'test');
	support.value = 'supported';
	studio.doc.error = '';
	studio.toast.mockReturnValue(true);
});

function destination(characterId: string, engine: FolderLink['engine']) {
	const disk = memoryFolder();
	const queryPermission = vi.fn<() => Promise<PermissionState>>(async () => 'granted');
	const requestPermission = vi.fn(async () => 'granted');
	const write = vi.fn();
	const create = vi.fn();
	const directory = {
		async *keys() {
			yield* disk.files.keys();
		},
		async getFileHandle(path: string, options?: FileSystemGetFileOptions) {
			if (options?.create) create(path);
			if (!disk.files.has(path)) {
				if (!options?.create) throw domError('NotFoundError');
				disk.set(path, '');
			}
			return {
				async getFile() {
					const bytes = disk.files.get(path);
					if (!bytes) throw domError('NotFoundError');
					return new File([new Uint8Array(bytes)], path, { lastModified: 1 });
				},
				async createWritable() {
					write(path);
					let staged = new Uint8Array();
					return {
						async write(bytes: Uint8Array) {
							staged = bytes.slice();
						},
						async close() {
							disk.files.set(path, staged);
						},
						async abort() {}
					};
				}
			};
		}
	};
	const handle = {
		name: `${characterId}\u0007 game`,
		keys: directory.keys,
		queryPermission,
		requestPermission,
		isSameEntry: async (other: unknown) => other === handle,
		getDirectoryHandle: async (path: string, options?: FileSystemGetDirectoryOptions) => {
			if (options?.create) create(path);
			return directory;
		}
	} as unknown as FileSystemDirectoryHandle;
	const link: FolderLink = {
		characterId,
		handle,
		subfolder: characterId,
		destinationId: 'game',
		engine,
		auto: false,
		linkedAt: `link-${characterId}`
	};
	return { disk, link, queryPermission, requestPermission, write, create };
}

async function agentStudio(engine: FolderLink['engine'] = 'generic') {
	const identity = <T>(value: T) => value;
	vi.stubGlobal('$state', Object.assign(identity, { raw: identity, snapshot: structuredClone }));
	vi.stubGlobal('navigator', {
		locks: { request: (_name: string, work: () => Promise<unknown>) => work() }
	});
	const hero = destination('hero', engine);
	const links = new Map<string, FolderLink>([['hero', hero.link]]);
	const records = new Map<string, { written: Record<string, string>; kept: string[] }>();
	const record = (key: string) => records.get(key) ?? { written: {}, kept: [] };
	studio.getLink.mockImplementation(async (id: string) => links.get(id) ?? null);
	studio.allLinks.mockImplementation(async () => [...links.values()]);
	studio.updateLink.mockImplementation(async (id: string, linkedAt: string, patch: FolderLink) => {
		const link = links.get(id);
		if (link?.linkedAt !== linkedAt) return null;
		const next = { ...link, ...patch };
		links.set(id, next);
		return next;
	});
	studio.readRecord.mockImplementation(async (key: string): Promise<FolderRecord> =>
		structuredClone(record(key))
	);
	studio.recordWritten.mockImplementation(
		async (key: string, path: string, hash: string | null) => {
			const entry = record(key);
			if (hash === null) delete entry.written[path];
			else entry.written[path] = hash;
			records.set(key, entry);
		}
	);
	studio.readCharacterForExport.mockImplementation(async (id: string) => ({
		project: { images: new Map(), manifest: { name: id, rig: { animations: [] } } },
		current: { items: { hat: id }, variants: {} }
	}));
	studio.buildExport.mockImplementation(
		async (_: unknown, o: { look: { items: { hat: string } } }) => exported(o.look.items.hat)
	);
	const api = await import('../../src/studio/projectFolder.svelte.ts');
	const { folderTools } = await import('../../src/studio/automation/folderTools.ts');
	studio.doc.id = 'hero';
	studio.doc.items = { hat: 'hero' };
	studio.store.project = { images: new Map(), manifest: { name: 'hero', rig: { animations: [] } } };
	await api.loadFolderLink('hero');
	const call = (
		name: string,
		args: Record<string, unknown> = { characterId: 'hero', linkedAt: hero.link.linkedAt },
		signal?: AbortSignal,
		session = 'session-a'
	) => folderTools[name](args, signal ?? new AbortController().signal, session);
	const review = async () => {
		const { data } = await call(preview);
		expect(data).toHaveProperty('planId', expect.any(String));
		return {
			characterId: 'hero',
			linkedAt: hero.link.linkedAt,
			planId: (data as { planId: string }).planId
		};
	};
	return { api, call, hero, links, records, review };
}

it('reports the open character’s link without handing the agent any path or grant', async () => {
	const { call, hero } = await agentStudio();
	const { data } = await call('get_project_folder');
	expect(data).toMatchObject({
		characterId: 'hero',
		supported: true,
		linked: true,
		access: 'granted',
		link: { path: 'hero? game/hero/', engine: 'generic', auto: false, linkedAt: hero.link.linkedAt }
	});
	hero.queryPermission.mockResolvedValue('prompt');
	expect((await call('get_project_folder')).data).toMatchObject({
		access: 'prompt',
		state: 'reconnect'
	});
});

it('says plainly when the browser cannot publish or nothing is linked', async () => {
	const { call, links } = await agentStudio();
	links.delete('hero');
	await expect(call(preview)).resolves.toMatchObject({
		data: { result: 'not_linked' }
	});
	await expect(call('get_project_folder')).resolves.toMatchObject({ data: { linked: false } });
});

it('reports unsupported when this browser cannot write folders', async () => {
	support.value = 'unsupported';
	const { call } = await agentStudio();
	await expect(call(preview)).resolves.toMatchObject({
		data: { result: 'unsupported' }
	});
	await expect(call('get_project_folder')).resolves.toMatchObject({ data: { supported: false } });
	await expect(
		call('request_project_folder', { characterId: 'hero', action: 'link', reason: 'Publish' })
	).resolves.toMatchObject({ data: { result: 'unsupported' } });
});

it('only acts on the open character it is named for, and on the link it was shown', async () => {
	const { call, hero } = await agentStudio();
	await expect(call('publish_project_folder', { characterId: 'mage' })).rejects.toMatchObject({
		code: 'invalid'
	});
	await expect(call('get_project_folder', {})).rejects.toMatchObject({ code: 'invalid' });
	await expect(call(preview, { characterId: 'hero', linkedAt: 'old-link' })).rejects.toMatchObject({
		code: 'not_found'
	});
	expect(hero.disk.text(sprite)).toBeNull();
});

it.each([undefined, 'webmcp:browser'])(
	'reviews a folder without publish authority for session %s',
	async (session) => {
		const { hero, review } = await agentStudio();
		const { folderTools } = await import('../../src/studio/automation/folderTools.ts');
		const request = await review();
		const signal = new AbortController().signal;
		const { data } = await folderTools[preview](request, signal, session);
		expect(data).toMatchObject({
			result: 'ready',
			counts: { create: 1 },
			files: [{ path: 'hero/sprite.png', kind: 'create' }]
		});
		expect(data).not.toHaveProperty('planId');
		await expect(folderTools[publish](request, signal, session)).rejects.toMatchObject({
			code: 'unsupported'
		});
		expect(hero.create).not.toHaveBeenCalled();
		expect(studio.updateLink).not.toHaveBeenCalled();
	}
);

it('reports what it wrote, then that nothing changed', async () => {
	const { call, hero, review } = await agentStudio();
	studio.buildExport.mockImplementation(async (_, { look, exportedAt }) => ({
		kind: 'requested',
		entries: files({
			[sprite]: look.items.hat,
			'manifest.json': JSON.stringify({ export: { exportedAt } })
		})
	}));
	const request = await review();
	const time = studio.buildExport.mock.lastCall?.[1].exportedAt as string;
	expect(typeof time).toBe('string');
	studio.doc.items = { hat: 'live-preview' };
	const first = await call(publish, request);
	expect(first.data).toMatchObject({ result: 'completed', written: 2 });
	expect(hero.disk.text(sprite)).toBe('hero');
	expect(hero.disk.text('manifest.json')).toBe(JSON.stringify({ export: { exportedAt: time } }));
	expect(studio.prepareWorkspaceExport).not.toHaveBeenCalled();
	studio.updateLink.mockClear();
	hero.write.mockClear();
	await expect(call(publish, await review())).resolves.toMatchObject({
		data: { result: 'unchanged', written: 0 }
	});
	expect(studio.updateLink).toHaveBeenCalledWith('hero', hero.link.linkedAt, {
		exportedAt: time,
		publishedAt: expect.any(String),
		inputs: expect.any(String),
		files: {
			'hero/sprite.png': await sha256('hero'),
			'hero/manifest.json': await sha256(JSON.stringify({ export: { exportedAt: time } }))
		}
	});
	expect(hero.write).not.toHaveBeenCalled();
});

it('offers matching character files to the owner and releases old runtime keeps on an unchanged publish', async () => {
	const { api, call, hero, records, review } = await agentStudio('godot');
	const { runtimeRevision } = await import('../../src/lib/export/export.ts');
	const revision = runtimeRevision('godot')!;
	const key = runtimeKey(hero.link.destinationId, 'godot');
	studio.readFloor.mockResolvedValue(revision - 1);
	studio.buildExport.mockResolvedValue({
		...exported('hero'),
		bundle: { engine: 'godot', revision, files: files({ 'runtime.gd': 'runtime' }) }
	});
	records.set(key, { written: {}, kept: ['runtime.gd'] });
	hero.disk.set(sprite, 'hero');
	hero.disk.set('runtime.gd', 'runtime');

	await expect(call(publish, await review())).resolves.toMatchObject({
		data: { result: 'unchanged', kept: 0, written: 0 }
	});
	expect(studio.setKept).toHaveBeenCalledWith(key, [], false);
	expect(api.projectFolder.offer).toEqual({
		linkedAt: hero.link.linkedAt,
		files: [{ path: 'hero/sprite.png', kind: 'foreign', found: await sha256('hero') }]
	});
	expect(studio.raiseFloor).not.toHaveBeenCalled();
	expect(studio.recordWritten).not.toHaveBeenCalled();
	expect(hero.create).not.toHaveBeenCalled();
});

it('previews the same folder plan as publish, bound to saved edits and the exact link', async () => {
	const { api, call, hero, links, records } = await agentStudio('godot');
	const { runtimeRevision } = await import('../../src/lib/export/export.ts');
	const revision = runtimeRevision('godot')!;
	const tool = 'plan_project_folder_publish';
	const prior = '2026-01-01T00:00:00.000Z';
	const manifest = (exportedAt: string) => JSON.stringify({ export: { exportedAt } });
	const entries = (look: string, time: string) =>
		files({ [sprite]: look, 'manifest.json': manifest(time), 'new.png': 'new' });
	const publishExport = async (
		_: unknown,
		{ look, exportedAt }: { look: { items: { hat: string } }; exportedAt: string }
	) => ({
		kind: 'requested',
		entries: entries(look.items.hat, exportedAt),
		retime: (time: string) => entries(look.items.hat, time),
		bundle: { engine: 'godot', revision, files: files({ 'runtime.gd': 'runtime' }) }
	});
	studio.buildExport.mockImplementation(publishExport);
	studio.readFloor.mockResolvedValue(revision);
	records.set(runtimeKey(hero.link.destinationId, 'godot'), {
		written: {},
		kept: ['runtime.gd']
	});
	hero.disk.set('manifest.json', manifest(prior));
	hero.disk.set(sprite, 'owner sprite');
	const status = api.projectFolder.status;
	const request = { characterId: 'hero', linkedAt: hero.link.linkedAt };

	studio.hasUnsavedCharacterEdits.mockReturnValueOnce(true);
	await expect(call(tool)).resolves.toMatchObject({ data: { result: 'unsaved' } });
	expect(studio.buildExport).not.toHaveBeenCalled();
	await expect(call(tool, { ...request, linkedAt: 'older-link' })).rejects.toMatchObject({
		code: 'not_found'
	});
	studio.doc.items = { hat: 'live-preview' };
	studio.buildExport.mockImplementationOnce(async (project, options) => {
		studio.characterEditRevision.mockReturnValue(1);
		return publishExport(project, options);
	});
	await expect(call(tool)).rejects.toMatchObject({ code: 'not_ready' });
	studio.characterEditRevision.mockReturnValue(0);
	studio.buildExport.mockImplementationOnce(async (project, options) => {
		studio.currentLiveRoleChoices.mockReturnValue({ idle: 'walk' });
		return publishExport(project, options);
	});
	await expect(call(tool)).rejects.toMatchObject({ code: 'not_ready' });
	studio.currentLiveRoleChoices.mockReturnValue(undefined);
	studio.readExportSettings.mockResolvedValueOnce({}).mockResolvedValueOnce({ fps: 30 });
	await expect(call(tool)).rejects.toMatchObject({ code: 'not_ready' });
	const controller = new AbortController();
	const retimeAfterAbort = vi.fn();
	studio.buildExport.mockImplementationOnce(async (project, options) => {
		controller.abort();
		const built = await publishExport(project, options);
		return { ...built, retime: retimeAfterAbort.mockImplementation(built.retime) };
	});
	await expect(call(tool, request, controller.signal)).rejects.toMatchObject({ code: 'canceled' });
	expect(retimeAfterAbort).not.toHaveBeenCalled();

	const found = await sha256('owner sprite');
	const expectedConflicts = [
		{ path: 'pixeldoll-godot/runtime.gd', reason: 'deleted', found: 'deleted' },
		{ path: 'hero/sprite.png', reason: 'not-ours', found }
	];
	await expect(call(tool)).resolves.toEqual({
		data: {
			...request,
			result: 'conflict',
			total: 4,
			truncated: false,
			counts: { create: 1, unchanged: 0, foreign: 1, update: 0, restore: 0, conflict: 2, kept: 0 },
			files: [
				...expectedConflicts.map((file) => ({ ...file, kind: 'conflict' })),
				{ path: 'hero/new.png', kind: 'create' },
				{ path: 'hero/manifest.json', kind: 'foreign' }
			],
			next: expect.stringContaining('manage_project_folder keep_conflicts')
		}
	});
	expect(studio.readCharacterForExport).toHaveBeenCalledWith('hero');
	expect(studio.buildExport).toHaveBeenCalledWith(
		expect.anything(),
		expect.objectContaining({
			look: { items: { hat: 'hero' }, variants: {} }
		})
	);

	studio.readFloor.mockResolvedValueOnce(revision - 1);
	await expect(call(tool)).resolves.toMatchObject({
		data: {
			counts: { create: 2, conflict: 1 },
			files: expect.arrayContaining([{ path: 'pixeldoll-godot/runtime.gd', kind: 'create' }])
		}
	});
	studio.buildExport.mockImplementationOnce(async (project, options) => {
		links.set('hero', { ...hero.link, linkedAt: 'replacement' });
		return publishExport(project, options);
	});
	await expect(call(tool)).rejects.toMatchObject({ code: 'not_found' });
	links.set('hero', hero.link);
	hero.queryPermission.mockResolvedValueOnce('prompt');
	await expect(call(tool)).resolves.toMatchObject({ data: { result: 'reconnect' } });
	hero.queryPermission.mockResolvedValueOnce('granted').mockResolvedValueOnce('prompt');
	await expect(call(tool)).resolves.toMatchObject({ data: { result: 'reconnect' } });
	expect(api.projectFolder.status).toBe(status);
	expect(hero.disk.text(sprite)).toBe('owner sprite');
	expect(hero.disk.text('manifest.json')).toBe(manifest(prior));
	for (const untouched of [
		hero.create,
		hero.write,
		hero.requestPermission,
		studio.prepareWorkspaceExport,
		studio.toast,
		studio.updateLink,
		studio.replaceLink,
		studio.deleteLink,
		studio.addDestination,
		studio.recordWritten,
		studio.deleteRecord,
		studio.setKept,
		studio.raiseFloor
	])
		expect(untouched).not.toHaveBeenCalled();

	await expect(call(publish)).resolves.toMatchObject({
		data: { result: 'stale_plan' }
	});
});

it('leaves a file the user changed, reporting its hash and path but not its contents', async () => {
	const { call, hero } = await agentStudio();
	hero.disk.set(sprite, 'my own sprite');
	const { data } = await call(preview);
	expect(data).toMatchObject({
		result: 'conflict',
		files: [{ path: 'hero/sprite.png', reason: 'not-ours' }]
	});
	expect(data).not.toHaveProperty('planId');
	const found = (data as { files: { found: string }[] }).files[0].found;
	expect(found).toMatch(/^[0-9a-f]{64}$/);
	expect(JSON.stringify(data)).not.toContain('my own sprite');
	expect(hero.disk.text(sprite)).toBe('my own sprite');
});

it('asks the user to reconnect instead of asking the browser for access', async () => {
	const { api, call, hero, review } = await agentStudio();
	const request = await review();
	hero.queryPermission.mockResolvedValueOnce('granted').mockResolvedValueOnce('prompt');
	await expect(call(publish, request)).resolves.toMatchObject({
		data: { result: 'reconnect' }
	});
	expect(api.projectFolder.status).toEqual({ kind: 'reconnect' });
	expect(hero.requestPermission).not.toHaveBeenCalled();
	expect(hero.create).not.toHaveBeenCalled();
	expect(hero.disk.text(sprite)).toBeNull();
});

it('reconnects the linked folder only from the click in the PixelDoll prompt', async () => {
	const args = { characterId: 'hero', action: 'reconnect', reason: 'Publish the new hat' };
	const { call, hero } = await agentStudio();
	prompt.ask.mockImplementation(async (_prompt, pick) => pick());
	hero.queryPermission.mockResolvedValue('prompt');
	hero.requestPermission.mockImplementation(async () => {
		hero.queryPermission.mockResolvedValue('granted');
		return 'granted';
	});
	const { data } = await call('request_project_folder', args);
	expect(prompt.ask).toHaveBeenCalledWith(
		expect.objectContaining({ subject: 'hero', reason: 'Publish the new hat' }),
		expect.any(Function),
		expect.any(AbortSignal),
		undefined
	);
	expect(hero.requestPermission).toHaveBeenCalledOnce();
	expect(data).toMatchObject({ result: 'reconnected', linked: true, access: 'granted' });
});

it('runs its own publish after a running one, never merged with it', async () => {
	const { api, call, hero, review } = await agentStudio();
	const request = await review();
	hero.disk.set(sprite, 'my own sprite');
	let release!: () => void;
	const hold = new Promise<void>((resolve) => (release = resolve));
	const building = new Promise<void>((resolve) => {
		studio.buildExport.mockImplementationOnce(async () => {
			resolve();
			await hold;
			return exported('hero');
		});
	});
	const studioPublish = api.publishProjectFolder();
	await building;
	// The user approves replacing exactly what they saw while the agent's call is already waiting.
	const agent = call(publish, request);
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('my own sprite'));
	const found = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
	const approval = api.publishProjectFolder(new Map([['hero/sprite.png', found]]));
	release();
	await studioPublish;
	await approval;
	// The approval replaced the file for the user; the agent's own request still reports itself.
	expect(hero.disk.text(sprite)).toBe('hero');
	await expect(agent).resolves.toMatchObject({ data: { result: 'stale_plan' } });
	expect(studio.buildExport.mock.calls.length).toBeGreaterThanOrEqual(2);
});

it('stops before the first write when the call is canceled', async () => {
	const { call, hero, review } = await agentStudio();
	const request = await review();
	const controller = new AbortController();
	hero.queryPermission.mockResolvedValueOnce('granted').mockImplementationOnce(async () => {
		controller.abort();
		return 'granted';
	});
	await expect(call(publish, request, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	await expect(call(publish, request)).resolves.toMatchObject({ data: { result: 'stale_plan' } });
	expect(hero.disk.text(sprite)).toBeNull();
	expect(studio.updateLink).not.toHaveBeenCalled();
	expect(studio.recordWritten).not.toHaveBeenCalled();
});

it('stops before starting disk writes when canceled during runtime bookkeeping', async () => {
	const { call, hero, review } = await agentStudio('godot');
	const { runtimeRevision } = await import('../../src/lib/export/export.ts');
	const revision = runtimeRevision('godot')!;
	studio.buildExport.mockResolvedValue({
		...exported('hero'),
		bundle: { engine: 'godot', revision, files: files({ 'runtime.gd': 'runtime' }) }
	});
	const request = await review();
	const controller = new AbortController();
	studio.raiseFloor.mockImplementationOnce(async () => controller.abort());

	await expect(call(publish, request, controller.signal)).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(studio.raiseFloor).toHaveBeenCalled();
	expect(studio.recordWritten).not.toHaveBeenCalled();
	expect(studio.updateLink).not.toHaveBeenCalled();
	expect(hero.create).not.toHaveBeenCalled();
});

it('reports a link the user replaced meanwhile instead of publishing into it', async () => {
	const { call, hero, links, review } = await agentStudio();
	const request = await review();
	studio.buildExport.mockImplementation(
		async (_: unknown, o: { look: { items: { hat: string } } }) => {
			links.set('hero', { ...hero.link, linkedAt: 'replacement' });
			return exported(o.look.items.hat);
		}
	);
	await expect(call(publish, request)).resolves.toMatchObject({
		data: { result: 'link_changed' }
	});
	expect(hero.disk.text(sprite)).toBeNull();
});

it('only accepts the same session and consumes its successful plan once', async () => {
	const { call, hero, review } = await agentStudio();
	const request = await review();
	await expect(call(publish, request, undefined, 'session-b')).resolves.toMatchObject({
		data: { result: 'stale_plan' }
	});
	expect(hero.create).not.toHaveBeenCalled();
	await expect(call(publish, request)).resolves.toMatchObject({ data: { result: 'completed' } });
	await expect(call(publish, request)).resolves.toMatchObject({ data: { result: 'stale_plan' } });
});

it('refuses an expired plan without creating files', async () => {
	const { call, hero, review } = await agentStudio();
	const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
	try {
		const request = await review();
		clock.mockReturnValue(5 * 60_000);
		await expect(call(publish, request)).resolves.toMatchObject({ data: { result: 'stale_plan' } });
		expect(hero.create).not.toHaveBeenCalled();
	} finally {
		clock.mockRestore();
	}
});

it.each(['settings', 'saved outfit', 'Play roles', 'disk', 'ownership', 'keeps', 'floor'] as const)(
	'refuses %s drift before any export or bookkeeping writes',
	async (change) => {
		const { call, hero, records, review } = await agentStudio('godot');
		const { runtimeRevision } = await import('../../src/lib/export/export.ts');
		const revision = runtimeRevision('godot')!;
		const key = runtimeKey(hero.link.destinationId, 'godot');
		studio.buildExport.mockImplementation(async (_, { look, roles }) => ({
			...exported(`${look.items.hat}${roles?.idle?.[0]?.clip ?? ''}`),
			bundle: { engine: 'godot', revision, files: files({ 'runtime.gd': 'runtime' }) }
		}));
		const { exportPlayRoles } = await import('../../src/studio/experience/liveViews.ts');
		const request = await review();
		switch (change) {
			case 'settings':
				studio.readExportSettings.mockResolvedValueOnce({}).mockResolvedValue({ fps: 30 });
				break;
			case 'saved outfit':
				studio.readCharacterForExport.mockImplementationOnce(async (id) => {
					const original = await studio.readCharacterForExport(id);
					studio.readCharacterForExport.mockResolvedValue({
						...original,
						current: { items: { hat: 'new look' }, variants: {} }
					});
					return original;
				});
				break;
			case 'Play roles':
				vi.mocked(exportPlayRoles).mockReturnValue({
					idle: [{ clip: 'new-idle', directions: ['south'] }]
				});
				break;
			case 'disk':
				studio.readExportSettings
					.mockImplementationOnce(async () => ({}))
					.mockImplementationOnce(async () => {
						hero.disk.set(sprite, 'owner sprite');
						return {};
					});
				break;
			case 'ownership':
				records.set(`${hero.link.characterId}:${hero.link.linkedAt}`, {
					written: { 'previous.png': await sha256('owned') },
					kept: []
				});
				break;
			case 'keeps':
				records.set(key, { written: {}, kept: ['runtime.gd'] });
				break;
			case 'floor':
				studio.readFloor.mockResolvedValueOnce(0).mockResolvedValue(revision);
				break;
		}
		await expect(call(publish, request)).resolves.toMatchObject({ data: { result: 'stale_plan' } });
		expect(hero.disk.text(sprite)).toBe(change === 'disk' ? 'owner sprite' : null);
		for (const write of [
			hero.create,
			hero.write,
			studio.recordWritten,
			studio.updateLink,
			studio.setKept,
			studio.raiseFloor
		])
			expect(write).not.toHaveBeenCalled();
	}
);

it.each(['subfolder', 'handle'] as const)(
	'refuses a changed %s on the same link ID',
	async (field) => {
		const { call, hero, links, review } = await agentStudio();
		const request = await review();
		const other = destination('mage', 'generic');
		links.set('hero', { ...hero.link, [field]: other.link[field] });
		await expect(call(publish, request)).resolves.toMatchObject({
			data: { result: 'link_changed' }
		});
		for (const write of [hero.create, other.create, studio.recordWritten, studio.updateLink])
			expect(write).not.toHaveBeenCalled();
	}
);
