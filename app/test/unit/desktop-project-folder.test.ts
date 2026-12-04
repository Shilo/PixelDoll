// An agent's project folder tools: they use the link the user made, publish exactly their own request, never replace a
// file, and report how that request ended.
import { beforeEach, expect, it, vi } from 'vitest';
import type { FolderLink } from '../../src/lib/project-folder/links.ts';
import type { FolderRecord } from '../../src/lib/project-folder/plan.ts';
import { domError, files, memoryFolder } from './project-folder-memory.ts';

const studio = vi.hoisted(() => ({
	doc: { id: '', items: { hat: '' }, variants: {}, loading: false, error: '' },
	store: {
		project: { images: new Map(), manifest: { name: '', rig: { animations: [] } } },
		projects: [{ id: 'hero' }, { id: 'mage' }]
	},
	ui: { toast: null as unknown },
	toast: vi.fn(),
	prepareWorkspaceExport: vi.fn(),
	readCharacterForExport: vi.fn(),
	openProject: vi.fn(),
	openingProjectId: vi.fn(() => ''),
	openSettings: vi.fn(),
	buildExport: vi.fn(),
	getLink: vi.fn(),
	allLinks: vi.fn(),
	allDestinations: async () => [],
	addDestination: async () => {},
	updateLink: vi.fn(),
	replaceLink: vi.fn(),
	deleteLink: vi.fn(),
	deleteRecord: vi.fn(),
	readRecord: vi.fn(),
	recordWritten: vi.fn()
}));
const support = vi.hoisted(() => ({ value: 'supported' as string }));

vi.mock('../../src/studio/state.svelte.ts', () => ({
	...studio,
	lookOf: (_m: unknown, items: Record<string, string>, variants: Record<string, string>) => ({
		items,
		variants
	}),
	currentLook: () => ({ items: { ...studio.doc.items }, variants: { ...studio.doc.variants } }),
	dismissToast: () => (studio.ui.toast = null)
}));
vi.mock('../../src/studio/settingsNavigation.svelte.ts', () => ({
	openSettings: studio.openSettings
}));
vi.mock('../../src/studio/audio.svelte.ts', () => ({}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/exportLayering.ts', () => ({ exportActionLayering: vi.fn() }));
vi.mock('../../src/lib/export/build.ts', () => ({ buildExport: studio.buildExport }));
vi.mock('../../src/lib/store/export-settings.ts', () => ({ readExportSettings: async () => ({}) }));
vi.mock('../../src/lib/project-folder/support.ts', () => ({
	folderSupport: async () => support.value
}));
vi.mock('../../src/lib/project-folder/links.ts', () => ({
	...studio,
	recordKey: (link: FolderLink) => `${link.characterId}:${link.linkedAt}`
}));

const sprite = 'sprite.png';
const exported = (look: string) => ({ kind: 'requested', entries: files({ [sprite]: look }) });

beforeEach(() => {
	vi.resetModules();
	vi.resetAllMocks();
	vi.stubGlobal('__APP_VERSION__', 'test');
	vi.stubGlobal('__APP_COMMIT__', 'test');
	support.value = 'supported';
	studio.doc.error = '';
	studio.toast.mockReturnValue(true);
});

function destination(characterId: string) {
	const disk = memoryFolder();
	const queryPermission = vi.fn<() => Promise<PermissionState>>(async () => 'granted');
	const directory = {
		async *keys() {
			yield* disk.files.keys();
		},
		async getFileHandle(path: string, options?: FileSystemGetFileOptions) {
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
		requestPermission: vi.fn(async () => 'granted'),
		isSameEntry: async (other: unknown) => other === handle,
		getDirectoryHandle: async () => directory
	} as unknown as FileSystemDirectoryHandle;
	const link: FolderLink = {
		characterId,
		handle,
		subfolder: characterId,
		destinationId: 'game',
		engine: 'generic',
		auto: false,
		linkedAt: `link-${characterId}`
	};
	return { disk, link, queryPermission };
}

async function agentStudio() {
	const identity = <T>(value: T) => value;
	vi.stubGlobal('$state', Object.assign(identity, { raw: identity, snapshot: structuredClone }));
	vi.stubGlobal('navigator', {
		locks: { request: (_name: string, work: () => Promise<unknown>) => work() }
	});
	const hero = destination('hero');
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
		signal?: AbortSignal
	) => folderTools[name](args, signal ?? new AbortController().signal);
	return { api, call, hero, links };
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
	await expect(call('publish_project_folder')).resolves.toMatchObject({
		data: { result: 'not_linked' }
	});
	await expect(call('get_project_folder')).resolves.toMatchObject({ data: { linked: false } });
});

it('reports unsupported when this browser cannot write folders', async () => {
	support.value = 'unsupported';
	const { call } = await agentStudio();
	await expect(call('publish_project_folder')).resolves.toMatchObject({
		data: { result: 'unsupported' }
	});
	await expect(call('get_project_folder')).resolves.toMatchObject({ data: { supported: false } });
});

it('only acts on the open character it is named for, and on the link it was shown', async () => {
	const { call, hero } = await agentStudio();
	await expect(call('publish_project_folder', { characterId: 'mage' })).rejects.toMatchObject({
		code: 'invalid'
	});
	await expect(call('get_project_folder', {})).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		call('publish_project_folder', { characterId: 'hero', linkedAt: 'old-link' })
	).rejects.toMatchObject({ code: 'not_found' });
	expect(hero.disk.text(sprite)).toBeNull();
});

it('reports what it wrote, then that nothing changed', async () => {
	const { call, hero } = await agentStudio();
	const first = await call('publish_project_folder');
	expect(first.data).toMatchObject({ result: 'completed', written: 1 });
	expect(hero.disk.text(sprite)).toBe('hero');
	await expect(call('publish_project_folder')).resolves.toMatchObject({
		data: { result: 'unchanged', written: 0 }
	});
});

it('leaves a file the user changed, reporting its hash and path but not its contents', async () => {
	const { call, hero } = await agentStudio();
	hero.disk.set(sprite, 'my own sprite');
	const { data } = await call('publish_project_folder');
	expect(data).toMatchObject({
		result: 'conflict',
		conflicts: { total: 1, files: [{ path: 'hero/sprite.png', reason: 'not-ours' }] }
	});
	const found = (data as { conflicts: { files: { found: string }[] } }).conflicts.files[0].found;
	expect(found).toMatch(/^[0-9a-f]{64}$/);
	expect(JSON.stringify(data)).not.toContain('my own sprite');
	expect(hero.disk.text(sprite)).toBe('my own sprite');
});

it('asks the user to reconnect instead of asking the browser for access', async () => {
	const { call, hero } = await agentStudio();
	hero.queryPermission.mockResolvedValue('prompt');
	await expect(call('publish_project_folder')).resolves.toMatchObject({
		data: { result: 'reconnect' }
	});
	expect(
		(hero.link.handle as unknown as { requestPermission: () => void }).requestPermission
	).not.toHaveBeenCalled();
	expect(hero.disk.text(sprite)).toBeNull();
});

it('runs its own publish after a running one, never merged with it', async () => {
	const { api, call, hero } = await agentStudio();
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
	const agent = call('publish_project_folder');
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('my own sprite'));
	const found = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
	const approval = api.publishProjectFolder(new Map([['hero/sprite.png', found]]));
	release();
	await studioPublish;
	await approval;
	// The approval replaced the file for the user; the agent's own request still reports itself.
	expect(hero.disk.text(sprite)).toBe('hero');
	const result = (await agent).data as { result: string };
	expect(['unchanged', 'completed']).toContain(result.result);
	expect(studio.buildExport.mock.calls.length).toBeGreaterThanOrEqual(2);
});

it('stops before the first write when the call is canceled', async () => {
	const { call, hero } = await agentStudio();
	const controller = new AbortController();
	studio.buildExport.mockImplementation(
		async (_: unknown, o: { look: { items: { hat: string } } }) => {
			controller.abort();
			return exported(o.look.items.hat);
		}
	);
	await expect(
		call(
			'publish_project_folder',
			{ characterId: 'hero', linkedAt: 'link-hero' },
			controller.signal
		)
	).rejects.toMatchObject({
		code: 'canceled'
	});
	expect(hero.disk.text(sprite)).toBeNull();
});

it('reports a link the user replaced meanwhile instead of publishing into it', async () => {
	const { call, hero, links } = await agentStudio();
	studio.buildExport.mockImplementation(
		async (_: unknown, o: { look: { items: { hat: string } } }) => {
			links.set('hero', { ...hero.link, linkedAt: 'replacement' });
			return exported(o.look.items.hat);
		}
	);
	await expect(call('publish_project_folder')).resolves.toMatchObject({
		data: { result: 'link_changed' }
	});
	expect(hero.disk.text(sprite)).toBeNull();
});
