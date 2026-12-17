// Cloud copy management, Cloud Recovery, the GitHub team library and Commit to GitHub for AI apps: the same calls Studio
// makes, the user's approval where Studio asks, the target checked again after it, and never a token in a result.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';

const SECRET = 'ghs_TOKEN_never_shown';
const EMAIL = 'owner@example.com';
const repo = {
	id: 7,
	owner: 'team',
	name: 'art',
	defaultBranch: 'main',
	private: true,
	canPush: true
};
const head = { name: 'main', sha: 'h1', treeSha: 't1', protected: false, etag: null };
const s = vi.hoisted(() => ({
	configured: true,
	github: true,
	state: {} as Record<string, unknown>,
	disconnect: vi.fn(async () => {}),
	rebuild: vi.fn(async () => {}),
	remove: vi.fn(async () => {}),
	prepareCloudDeletion: vi.fn(),
	connectTeamLibrary: vi.fn(async (..._args: unknown[]) => {}),
	session: undefined as undefined | { accountId: string; login: string; token: unknown },
	records: vi.fn(),
	versions: vi.fn(),
	restore: vi.fn(),
	importFolder: vi.fn(async (_zips: Uint8Array[]) => 2),
	reviewTeamFolder: vi.fn(),
	api: {} as Record<string, ReturnType<typeof vi.fn>>,
	files: [{ name: 'knight.png', data: new Uint8Array([1]) }],
	projects: [{ id: 'rig-a', name: 'Knight' }] as { id: string; name: string; demo?: boolean }[]
}));

vi.mock('../../src/lib/app.svelte.ts', () => ({ app: { key: '', remembered: false } }));
vi.mock('whisper-i18n/svelte', () => ({
	t: (key: string, vars?: { name?: string }) => vars?.name ?? key
}));
vi.mock('../../src/lib/i18n.ts', () => ({ displayDate: () => '' }));
vi.mock('../../src/lib/sync/config.ts', () => ({
	syncConfigured: () => s.configured,
	githubConfigured: () => s.github
}));
vi.mock('../../src/lib/sync/client.ts', () => ({
	SYNC_LOCKS_REQUIRED: 'locks',
	start: async () => {},
	cloudSync: {
		subscribe(listener: (value: unknown) => void) {
			listener(s.state);
			return () => {};
		}
	},
	disconnect: s.disconnect,
	rebuild: s.rebuild,
	prepareCloudDeletion: s.prepareCloudDeletion,
	connectTeamLibrary: s.connectTeamLibrary,
	importFolder: s.importFolder,
	openCloudRecovery: () => ({
		target: `Google Drive · ${EMAIL}`,
		readOnly: false,
		records: s.records,
		versions: s.versions,
		restore: s.restore
	})
}));
vi.mock('../../src/lib/sync/github-connection.ts', () => ({
	githubSession: async () => s.session,
	connectedTeamLibrary: async () => undefined
}));
vi.mock('../../src/lib/sync/providers/github-api.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/sync/providers/github-api.ts')>()),
	GitHubApi: class {
		constructor(readonly token: unknown) {
			Object.assign(this, s.api);
		}
	}
}));
vi.mock('../../src/lib/sync/providers/github.ts', () => ({ reviewTeamFolder: s.reviewTeamFolder }));
vi.mock('../../src/studio/download.svelte.ts', () => ({
	githubExportFiles: async () => ({ files: s.files, fileId: 'knight' })
}));
vi.mock('../../src/desktop/agentFolder.ts', () => ({
	readAgentZip: async (name: string) => ({ file: new File([name], name) })
}));
vi.mock('../../src/studio/cloudSyncReminder.svelte.ts', () => ({
	cloudSyncReminderOff: () => false,
	enableCloudSyncReminders: vi.fn(),
	stopCloudSyncReminders: vi.fn()
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: { id: 'rig-a' },
	store: { projects: s.projects },
	refreshRecentlyDeleted: async () => {}
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/cloudSyncAttention.svelte.ts', () => ({
	clearCloudSignInRecovery: () => {}
}));

const { cloudTools } = await import('../../src/studio/automation/cloudTools.ts');
const { githubTools } = await import('../../src/studio/automation/githubTools.ts');
const { GitHubUncertainWrite } = await import('../../src/lib/sync/providers/github-api.ts');

const signal = () => new AbortController().signal;

/** The approval prompts PixelDoll showed, answered by `answer`, after `during` runs while the prompt is open. */
function prompts(answer: boolean, during?: () => void) {
	const shown: Approval[] = [];
	const stop = subscribeApproval((approval) => {
		if (!approval) return;
		shown.push(approval);
		during?.();
		queueMicrotask(() => answerApproval(approval.id, answer));
	});
	stopPrompts = stop;
	return shown;
}
let stopPrompts = () => {};

const preview = (overwritten: { path: string; found: string }[] = []) => ({
	added: ['knight.png'],
	replaced: [],
	overwritten,
	removed: [],
	kept: [],
	unchanged: 0,
	blocked: [],
	otherExport: false,
	owned: ['knight.png']
});

beforeEach(() => {
	s.configured = true;
	s.github = true;
	s.state = { provider: 'google', account: '1', email: EMAIL, status: 'synced', conflicts: 0 };
	s.session = { accountId: '1', login: 'octo', token: SECRET };
	s.prepareCloudDeletion.mockReturnValue(s.remove);
	s.api = {
		listRepositories: vi.fn(async () => [repo]),
		listBranches: vi.fn(async () => [{ name: 'main', sha: 'h1', protected: false }]),
		getRepository: vi.fn(async () => repo),
		getBranch: vi.fn(async () => ({ kind: 'branch', branch: head })),
		exportTouchesLibrary: vi.fn(async () => false),
		previewSubtree: vi.fn(async () => preview()),
		exportSubtree: vi.fn(async () => ({ kind: 'committed', sha: 'c0ffee', treeSha: 't2' }))
	};
});
afterEach(() => {
	stopPrompts();
	vi.clearAllMocks();
});

test('manage_or_delete_cloud_copy disconnects only after the user approves a prompt naming the cloud copy', async () => {
	const declined = prompts(false);
	await expect(
		cloudTools.manage_or_delete_cloud_copy({ action: 'disconnect' }, signal(), 's', 'Agent')
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.disconnect).not.toHaveBeenCalled();
	expect(declined[0]).toMatchObject({
		kind: 'recoverable',
		clientLabel: 'Agent',
		purpose: {
			key: 'desktop.syncPurpose.disconnect',
			vars: { destination: `Google Drive · ${EMAIL}` }
		}
	});
	stopPrompts();
	prompts(true);
	const { data } = await cloudTools.manage_or_delete_cloud_copy({ action: 'disconnect' }, signal());
	expect(s.disconnect).toHaveBeenCalledOnce();
	expect(JSON.stringify(data)).not.toContain(EMAIL);
});

test('manage_or_delete_cloud_copy refuses when the connection changed while the user was asked', async () => {
	prompts(true, () => {
		s.state = { ...s.state, account: `${String(s.state.account)}.changed` };
	});
	for (const action of ['disconnect', 'delete'])
		await expect(
			cloudTools.manage_or_delete_cloud_copy({ action }, signal())
		).rejects.toMatchObject({
			code: 'not_ready'
		});
	expect(s.disconnect).not.toHaveBeenCalled();
	expect(s.remove).not.toHaveBeenCalled();
});

test('manage_or_delete_cloud_copy deletes and rebuilds only where Settings offers them', async () => {
	prompts(true);
	await expect(
		cloudTools.manage_or_delete_cloud_copy({ action: 'rebuild' }, signal())
	).rejects.toMatchObject({ code: 'not_ready' });
	s.state = { ...s.state, status: 'missing' };
	await cloudTools.manage_or_delete_cloud_copy({ action: 'rebuild' }, signal());
	expect(s.rebuild).toHaveBeenCalledOnce();
	await cloudTools.manage_or_delete_cloud_copy({ action: 'delete' }, signal());
	// Bound to the connection open when it was asked for, as in Settings.
	expect(s.prepareCloudDeletion.mock.invocationCallOrder[0]).toBeLessThan(
		s.remove.mock.invocationCallOrder[0]
	);
	s.state = { provider: 'github', repository: 'team/art', folder: 'lib', status: 'synced' };
	await expect(
		cloudTools.manage_or_delete_cloud_copy({ action: 'delete' }, signal())
	).rejects.toMatchObject({
		code: 'unsupported'
	});
	expect(s.remove).toHaveBeenCalledOnce();
});

test('Cloud Recovery lists deleted characters and restores a version, a part or a copy', async () => {
	s.records.mockResolvedValue({
		records: [{ record: 'gone', at: Date.UTC(2026, 10, 1), name: 'Ghost' }],
		incomplete: false
	});
	const listed = await cloudTools.list_cloud_recovery({}, signal());
	expect(listed.data).toEqual({
		deleted: [{ record: 'gone', name: 'Ghost', deletedAt: '2026-11-01T00:00:00.000Z' }],
		truncated: false,
		incomplete: false
	});
	expect(JSON.stringify(listed.data)).not.toContain(EMAIL);
	s.versions.mockResolvedValue({
		head: 'H',
		more: undefined,
		incomplete: false,
		versions: [
			{ id: 'v1', at: 1, name: 'Knight', parts: [{ kind: 'item', id: 'hat', name: 'Hat' }] }
		]
	});
	s.restore.mockResolvedValue('restored');
	const part = await cloudTools.restore_from_cloud(
		{ record: 'rig-a', head: 'H', versionId: 'v1', restore: 'item', partId: 'hat' },
		signal()
	);
	expect(s.restore).toHaveBeenLastCalledWith('rig-a', 'H', 'v1', {
		part: { kind: 'item', id: 'hat', name: 'Hat' }
	});
	expect(part.data).toMatchObject({ restored: 'item', partId: 'hat' });
	await cloudTools.restore_from_cloud(
		{ record: 'rig-a', head: 'H', versionId: 'v1', restore: 'copy' },
		signal()
	);
	expect(s.restore).toHaveBeenLastCalledWith('rig-a', 'H', 'v1', { copyName: 'Knight' });
	s.restore.mockResolvedValue('stale');
	await expect(
		cloudTools.restore_from_cloud(
			{ record: 'rig-a', head: 'H', versionId: 'v1', restore: 'copy' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(
		cloudTools.restore_from_cloud(
			{ record: 'rig-a', head: 'H', versionId: 'v1', restore: 'character' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_ready' });
});

test('import_cloud_folder adds the characters from the approved folder ZIPs', async () => {
	const { data } = await cloudTools.import_cloud_folder(
		{ fileNames: ['a.zip', 'b.zip', 'a.zip'] },
		signal()
	);
	expect(data).toEqual({ added: 2 });
	expect(s.importFolder.mock.calls[0][0]).toHaveLength(2);
});

test('connect_team_library needs the user signed in, their approval and no library connected', async () => {
	s.state = { status: 'local', conflicts: 0 };
	s.reviewTeamFolder.mockResolvedValue({ kind: 'create', writes: true });
	s.session = undefined;
	await expect(
		githubTools.connect_team_library({ repository: 'team/art' }, signal())
	).rejects.toMatchObject({ code: 'needs_user', next: [{ tool: 'open_studio' }] });
	s.session = { accountId: '1', login: 'octo', token: SECRET };
	const declined = prompts(false);
	await expect(
		githubTools.connect_team_library({ repository: 'team/art', folder: 'lib' }, signal())
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(declined[0].purpose).toEqual({
		key: 'desktop.syncPurpose.createLibrary',
		vars: { destination: 'team/art · lib' }
	});
	expect(s.connectTeamLibrary).not.toHaveBeenCalled();
	stopPrompts();
	prompts(true);
	const { data } = await githubTools.connect_team_library(
		{ repository: 'Team/Art', folder: 'lib' },
		signal()
	);
	expect(s.connectTeamLibrary).toHaveBeenCalledWith(repo, true, 'lib', 'create');
	expect(data).toMatchObject({ repository: 'team/art', library: 'created', readOnly: false });
	expect(JSON.stringify(data)).not.toContain(SECRET);
	// Changing the library starts with a disconnect.
	s.state = { provider: 'github', repository: 'team/art', status: 'synced' };
	await expect(
		githubTools.connect_team_library({ repository: 'team/art' }, signal())
	).rejects.toMatchObject({ code: 'not_ready' });
	expect(s.connectTeamLibrary).toHaveBeenCalledOnce();
});

test('publish_github commits only after the user approves the repository and branch', async () => {
	const call = (extra: Record<string, unknown> = {}) =>
		githubTools.publish_github(
			{ characterId: 'rig-a', engine: 'godot', repository: 'team/art', ...extra },
			signal(),
			's',
			'Agent'
		);
	const declined = prompts(false);
	await expect(call()).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.api.exportSubtree).not.toHaveBeenCalled();
	expect(declined[0].purpose).toMatchObject({
		key: 'desktop.syncPurpose.githubCommit',
		vars: { repository: 'team/art', branch: 'main', folder: 'pixeldoll/knight/godot' }
	});
	stopPrompts();
	prompts(true);
	const { data } = await call({ message: 'Knight' });
	expect(s.api.exportSubtree).toHaveBeenCalledWith(
		expect.objectContaining({
			branch: 'main',
			folder: 'pixeldoll/knight/godot',
			message: 'Knight',
			mode: 'direct',
			expectedHead: head,
			entries: s.files
		})
	);
	expect(data).toMatchObject({ result: 'committed', commit: 'c0ffee', repository: 'team/art' });
	const listed = await githubTools.list_github_repositories({ repository: 'team/art' }, signal());
	for (const result of [data, listed.data]) expect(JSON.stringify(result)).not.toContain(SECRET);
});

test('publish_github asks before replacing others files and refuses a branch that moved', async () => {
	prompts(true);
	s.api.previewSubtree.mockResolvedValue(preview([{ path: 'notes.txt', found: 'abc' }]));
	await expect(
		githubTools.publish_github(
			{ characterId: 'rig-a', engine: 'godot', repository: 'team/art' },
			signal()
		)
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.api.exportSubtree).not.toHaveBeenCalled();
	s.api.exportSubtree.mockResolvedValueOnce({ kind: 'conflict', path: 'x', head });
	await expect(
		githubTools.publish_github(
			{ characterId: 'rig-a', engine: 'godot', repository: 'team/art', replaceOthers: true },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_ready' });
	expect(s.api.exportSubtree.mock.calls[0][0].overwrite).toEqual(new Map([['notes.txt', 'abc']]));
	s.api.exportSubtree.mockRejectedValueOnce(new GitHubUncertainWrite('failed', 'lost'));
	await expect(
		githubTools.publish_github(
			{ characterId: 'rig-a', engine: 'godot', repository: 'team/art', replaceOthers: true },
			signal()
		)
	).rejects.toMatchObject({ code: 'failed' });
});

test('cloud copy and GitHub tools are listed only where they can work', async () => {
	const { listTools } = await import('../../src/studio/automation/toolCatalog.ts');
	const names = () => listTools('assistant').map(({ name }) => name);
	const cloud = [
		'manage_cloud_copy',
		'delete_cloud_copy',
		'list_cloud_recovery',
		'restore_from_cloud'
	];
	const github = ['list_github_repositories', 'connect_team_library', 'publish_github'];
	expect(names()).toEqual(expect.arrayContaining([...cloud, ...github]));
	// The split tool still runs under its old name, but only its two halves are listed.
	expect(names()).not.toContain('manage_or_delete_cloud_copy');
	expect(names()).not.toContain('import_cloud_folder');
	s.configured = false;
	s.github = false;
	for (const name of [...cloud, ...github]) expect(names()).not.toContain(name);
});
