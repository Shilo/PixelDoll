// Cloud Sync and project folder management for AI apps: status without secrets, the same sync and choices Studio makes,
// and the user's approval before anything that reaches other devices or overwrites the user's files.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ConflictNote } from '../../src/lib/sync/core/engine.ts';
import {
	bindContext,
	type ElicitAnswer,
	type Question
} from '../../src/studio/automation/callContext.ts';
import { nextSteps } from '../../src/studio/automation/next.ts';
import {
	answerApproval,
	subscribeApproval,
	type Approval
} from '../../src/studio/automation/paid/approval.ts';

const SECRET = 'ghs_TOKEN_never_shown';
const s = vi.hoisted(() => ({
	configured: true,
	state: {} as Record<string, unknown>,
	conflicts: new Map<string, unknown[]>(),
	versions: [] as { id: string; depth: number; current: boolean; at?: number; deleted?: boolean }[],
	resolve: vi.fn(async (..._args: unknown[]) => true as boolean | undefined),
	keepBothCharacters: vi.fn(async (..._args: unknown[]) => true),
	restoreVersion: vi.fn(async (..._args: unknown[]) => true),
	desktop: false,
	desktopSignIn: true,
	reloadBlocker: undefined as Error | undefined,
	signIn: { connected: true } as Record<string, unknown>,
	connect: vi.fn(async (_provider: string) => {}),
	signInLink: vi.fn(
		async (_provider: string) =>
			'https://accounts.google.com/o/oauth2/v2/auth?state=d.abcdefghijklmnop'
	),
	invoke: vi.fn(async (command: string, _args?: unknown): Promise<unknown> => {
		if (command === 'desktop_signin_ticket')
			return { url: `http://127.0.0.1:49152/s/${'c'.repeat(64)}`, ticket: 'c'.repeat(64) };
		if (command === 'desktop_ticket_close') return undefined;
		throw new Error('PixelDoll desktop is unavailable.');
	}),
	clearRecovery: vi.fn(),
	syncNow: vi.fn(async () => {}),
	retrySync: vi.fn(async () => {}),
	session: undefined as undefined | { accountId: string; login: string; token: unknown },
	reminderOff: false,
	enableReminders: vi.fn(),
	stopReminders: vi.fn(),
	doc: { id: 'rig-a' },
	store: { project: { manifest: {} }, projects: [{ id: 'rig-a', name: 'Knight' }] },
	folder: {
		link: null as null | Record<string, unknown>,
		status: { kind: 'idle' } as Record<string, unknown>,
		offer: null as null | { linkedAt: string; files: unknown[] }
	},
	setAuto: vi.fn(async () => {}),
	unlink: vi.fn(async (_linkedAt?: string) => true),
	keepFiles: vi.fn(async () => {}),
	publish: vi.fn(async () => {}),
	adopt: vi.fn(async () => {}),
	leave: vi.fn(async () => {}),
	release: vi.fn(async () => {})
}));

vi.mock('svelte-whisper', () => ({ t: (key: string) => key }));
vi.mock('../../src/lib/i18n.ts', () => ({
	displayDate: (at: number) => new Date(at).toISOString().slice(0, 10),
	displayNestedMessage: (value: string | { key: string }) =>
		typeof value === 'string' ? value : value.key
}));
vi.mock('../../src/lib/sync/config.ts', () => ({
	syncConfigured: () => s.configured,
	githubConfigured: () => s.configured,
	SYNC_CONFIG: { googleClientId: 'g', dropboxAppKey: '', githubClientId: '', tokenEndpoint: 't' },
	redirectUri: () => 'https://pixeldoll.app/'
}));
vi.mock('../../src/lib/renderer.ts', async (original) => ({
	...(await original<typeof import('../../src/lib/renderer.ts')>()),
	isDesktop: () => s.desktop
}));
vi.mock('../../src/desktop/native.ts', async (original) => ({
	...(await original<typeof import('../../src/desktop/native.ts')>()),
	desktopSignInSupported: async () => s.desktopSignIn,
	invoke: s.invoke
}));
vi.mock('../../src/studio/cloudSyncAttention.svelte.ts', () => ({
	clearCloudSignInRecovery: s.clearRecovery
}));
vi.mock('../../src/lib/sync/client.ts', () => ({
	start: async () => {},
	cloudSync: {
		subscribe(listener: (value: unknown) => void) {
			listener(s.state);
			return () => {};
		}
	},
	conflicts: async () => s.conflicts,
	versions: async () => s.versions,
	resolve: s.resolve,
	keepBothCharacters: s.keepBothCharacters,
	restoreVersion: s.restoreVersion,
	connect: s.connect,
	signInLink: s.signInLink,
	nextSignIn: async () => s.signIn,
	syncNow: s.syncNow,
	retrySync: s.retrySync,
	waitingToUpload: () => false
}));
vi.mock('../../src/lib/sync/github-connection.ts', () => ({
	githubSession: async () => s.session
}));
vi.mock('../../src/studio/cloudSyncReminder.svelte.ts', () => ({
	cloudSyncReminderOff: () => s.reminderOff,
	enableCloudSyncReminders: s.enableReminders,
	stopCloudSyncReminders: s.stopReminders
}));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: s.doc,
	store: s.store,
	openingProjectId: () => '',
	updateBlocker: () => s.reloadBlocker
}));
vi.mock('../../src/studio/automation/activity.ts', () => ({ ready: async () => {} }));
vi.mock('../../src/studio/projectFolder.svelte.ts', () => ({
	projectFolder: s.folder,
	checkFolderSupport: async () => 'supported',
	loadFolderLink: async () => {},
	folderPath: () => 'Game/knight',
	runtimePath: () => null,
	previewFolderPublish: vi.fn(),
	publishObserved: vi.fn(),
	setFolderAutoPublish: s.setAuto,
	unlinkProjectFolder: s.unlink,
	keepProjectFolderFiles: s.keepFiles,
	publishProjectFolder: s.publish,
	adoptMatchingFiles: s.adopt,
	leaveMatchingFiles: s.leave,
	releaseKeptFiles: s.release
}));

const { cloudTools } = await import('../../src/studio/automation/cloudTools.ts');
const { folderTools } = await import('../../src/studio/automation/folderTools.ts');
const { sha256 } = await import('../../src/lib/image/hash.ts');

const signal = () => new AbortController().signal;
const hex = (c: string) => c.repeat(64);
const itemNote: ConflictNote = {
	path: ['manifest', 'items', 'hat'],
	base: { id: 'hat', name: 'Hat' },
	a: { id: 'hat', name: 'Red hat' },
	b: { id: 'hat', name: 'Blue hat' },
	aRev: hex('a'),
	bRev: hex('b')
};
const deletionNote: ConflictNote = {
	path: [],
	base: {},
	a: { manifest: { name: 'Knight' } },
	b: undefined,
	aRev: hex('c'),
	bRev: hex('d')
};
const idOf = async (note: ConflictNote) =>
	(await sha256(`${note.path.join('/')}:${note.aRev}:${note.bRev}`)).slice(0, 24);

/** The approval prompts PixelDoll showed, answered by `answer`. */
function prompts(answer: boolean) {
	const shown: Approval[] = [];
	const stop = subscribeApproval((approval) => {
		if (!approval) return;
		shown.push(approval);
		queueMicrotask(() => answerApproval(approval.id, answer));
	});
	return { shown, stop };
}
let stopPrompts = () => {};

beforeEach(() => {
	s.configured = true;
	s.desktop = false;
	s.desktopSignIn = true;
	s.reloadBlocker = undefined;
	s.signIn = { connected: true };
	s.state = {
		provider: 'google',
		email: 'owner@example.com',
		status: 'synced',
		syncedAt: Date.UTC(2026, 11, 1),
		conflicts: 2
	};
	s.conflicts = new Map([['rig-a', [itemNote, deletionNote]]]);
	s.versions = [
		{ id: hex('1'), depth: 2, current: true, at: Date.UTC(2026, 11, 2) },
		{ id: hex('2'), depth: 1, current: false, at: Date.UTC(2026, 10, 2) },
		{ id: hex('3'), depth: 0, current: false, deleted: true }
	];
	s.session = { accountId: '1', login: 'octo', token: SECRET };
	s.reminderOff = false;
	s.folder.link = {
		characterId: 'rig-a',
		linkedAt: 'L1',
		handle: { name: 'Game' },
		engine: 'godot',
		auto: false
	};
	s.folder.status = { kind: 'idle' };
	s.folder.offer = null;
});
afterEach(() => {
	stopPrompts();
	vi.clearAllMocks();
});

test('get_sync_status reports state, conflicts, versions and GitHub without tokens or emails', async () => {
	const { data } = await cloudTools.get_sync_status({ characterId: 'rig-a' }, signal());
	expect(data).toMatchObject({
		available: true,
		connected: true,
		provider: 'google',
		state: 'synced',
		lastSyncedAt: '2026-12-01T00:00:00.000Z',
		waitingToUpload: false,
		cloudFull: false,
		conflicts: [
			{
				characterId: 'rig-a',
				character: 'Knight',
				conflictId: await idOf(itemNote),
				kind: 'item',
				name: 'Red hat',
				otherIsDeletion: false,
				keepBoth: true
			},
			{ kind: 'character', otherIsDeletion: true, keepBoth: false }
		],
		revisions: [{ revisionId: hex('2'), at: '2026-11-02T00:00:00.000Z' }],
		reminders: 'on',
		github: { signedIn: true, login: 'octo' }
	});
	const text = JSON.stringify(data);
	expect(text).not.toContain(SECRET);
	expect(text).not.toContain('owner@example.com');
	expect(nextSteps('get_sync_status', {}, data, () => true)[0]).toMatchObject({
		tool: 'resolve_sync_conflict',
		args: { characterId: 'rig-a', conflictId: await idOf(itemNote) }
	});
});

test('get_sync_status shows a team library and where Cloud Sync cannot be connected', async () => {
	s.state = {
		provider: 'github',
		repository: 'team/art',
		folder: 'pixeldoll-sync',
		readOnly: true,
		status: 'failed',
		error: 'Server said no',
		conflicts: 0
	};
	const { data } = await cloudTools.get_sync_status({}, signal());
	expect(data).toMatchObject({
		teamLibrary: { repository: 'team/art', folder: 'pixeldoll-sync', readOnly: true },
		state: 'failed',
		error: 'Server said no',
		conflicts: []
	});
	s.state = { status: 'local', conflicts: 0 };
	const local = await cloudTools.get_sync_status({}, signal());
	// Dropbox has no app key in this configuration.
	expect(local.data).toMatchObject({ available: true, connected: false, canConnect: ['google'] });
	expect(nextSteps('get_sync_status', {}, local.data, () => true)).toEqual([
		expect.objectContaining({ tool: 'connect_cloud_sync' }),
		expect.objectContaining({ tool: 'open_studio', args: { screen: 'cloud' } })
	]);
	// An older Desktop cannot take the sign-in back, so only Studio is offered.
	s.desktop = true;
	s.desktopSignIn = false;
	const oldShell = await cloudTools.get_sync_status({}, signal());
	expect(oldShell.data).not.toHaveProperty('canConnect');
	expect(nextSteps('get_sync_status', {}, oldShell.data, () => true)).toEqual([
		expect.objectContaining({ tool: 'open_studio', args: { screen: 'cloud' } })
	]);
	s.configured = false;
	expect((await cloudTools.get_sync_status({}, signal())).data).toEqual({
		available: false,
		connected: false,
		reminders: 'off'
	});
});

test('connect_cloud_sync in a browser tab starts the Settings sign-in only after the user approves', async () => {
	s.state = { status: 'local', conflicts: 0 };
	const declined = prompts(false);
	stopPrompts = declined.stop;
	const args = { provider: 'google', reason: 'Back up my characters' };
	await expect(cloudTools.connect_cloud_sync(args, signal(), 's', 'Agent')).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect(declined.shown[0]).toMatchObject({
		kind: 'signIn',
		clientLabel: 'Agent',
		purpose: { key: 'desktop.syncPurpose.connectReload', vars: { provider: 'Google Drive' } }
	});
	expect(s.connect).not.toHaveBeenCalled();
	declined.stop();

	const allowed = prompts(true);
	stopPrompts = allowed.stop;
	const { data } = await cloudTools.connect_cloud_sync(args, signal(), 's', 'Agent');
	expect(s.clearRecovery).toHaveBeenCalledOnce();
	expect(s.connect).toHaveBeenCalledWith('google');
	expect(data).toMatchObject({ provider: 'google', outcome: 'leaving' });
});

test('connect_cloud_sync refuses busy tabs, connected libraries and providers it cannot finish', async () => {
	const shown = prompts(true);
	stopPrompts = shown.stop;
	const call = (provider = 'google') =>
		cloudTools.connect_cloud_sync({ provider, reason: 'Sync' }, signal(), 's', 'Agent');
	await expect(call()).rejects.toMatchObject({ code: 'not_ready' });
	s.state = { status: 'local', conflicts: 0 };
	s.reloadBlocker = new Error('Wait for PixelDoll to finish processing your generation work.');
	await expect(call()).rejects.toMatchObject({ code: 'busy' });
	s.reloadBlocker = undefined;
	await expect(call('dropbox')).rejects.toMatchObject({ code: 'unsupported' });
	s.desktop = true;
	s.desktopSignIn = false;
	await expect(call()).rejects.toMatchObject({ code: 'unsupported' });
	s.state = { provider: 'dropbox', status: 'reconnect', conflicts: 0 };
	s.desktopSignIn = true;
	await expect(call()).rejects.toMatchObject({ code: 'not_ready' });
	expect(shown.shown).toHaveLength(0);
	expect(s.connect).not.toHaveBeenCalled();
});

test('connect_cloud_sync on Desktop waits for the sign-in to come back', async () => {
	s.desktop = true;
	s.state = { status: 'local', conflicts: 0 };
	const allowed = prompts(true);
	stopPrompts = allowed.stop;
	const call = () =>
		cloudTools.connect_cloud_sync({ provider: 'google', reason: 'Sync' }, signal(), 's', 'Agent');
	expect((await call()).data).toEqual({ provider: 'google', outcome: 'connected' });
	expect(allowed.shown[0].purpose).toMatchObject({ key: 'desktop.syncPurpose.connect' });
	s.signIn = { declined: true };
	await expect(call()).rejects.toMatchObject({ code: 'needs_user' });
	s.signIn = { failed: 'no-drive-access' };
	await expect(call()).rejects.toMatchObject({ code: 'not_ready' });
	s.connect.mockRejectedValueOnce(new Error('This browser cannot share one sync across tabs.'));
	await expect(call()).rejects.toThrow('cannot share one sync');
	expect(s.connect).toHaveBeenCalledTimes(4);
});

test('connect_cloud_sync on Desktop opens the sign-in launcher in an AI app that opens URLs', async () => {
	s.desktop = true;
	s.state = { status: 'local', conflicts: 0 };
	const windowPrompts = prompts(true);
	stopPrompts = windowPrompts.stop;
	const call = (answer: ElicitAnswer) => {
		const controller = new AbortController();
		const asked: Question[] = [];
		bindContext(controller.signal, {
			transport: 'desktop',
			modes: ['form', 'url'],
			raise(question) {
				asked.push(question);
				question.answer({ open: answer }, 'continuation');
			}
		});
		const result = cloudTools.connect_cloud_sync(
			{ provider: 'google', reason: 'Sync' },
			controller.signal,
			's',
			'Claude'
		);
		return { result, asked };
	};
	const opened = call({ action: 'accept' });
	expect((await opened.result).data).toEqual({ provider: 'google', outcome: 'connected' });
	const question = opened.asked[0].requests.open;
	expect(question).toMatchObject({
		mode: 'url',
		url: `http://127.0.0.1:49152/s/${'c'.repeat(64)}`
	});
	expect(question.message).toContain('desktop.signInTitle');
	expect(question.message).toContain('desktop.syncPurpose.connect');
	expect(s.invoke).toHaveBeenCalledWith('desktop_signin_ticket', {
		url: 'https://accounts.google.com/o/oauth2/v2/auth?state=d.abcdefghijklmnop'
	});
	expect(s.invoke).toHaveBeenCalledWith('desktop_ticket_close', { ticket: 'c'.repeat(64) });
	// The AI app's question is the approval: no window prompt, and the system browser is not opened directly.
	expect(windowPrompts.shown).toHaveLength(0);
	expect(s.connect).not.toHaveBeenCalled();

	await expect(call({ action: 'decline' }).result).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.connect).not.toHaveBeenCalled();

	// An AI app that could not open it leaves the sign-in to PixelDoll's window.
	expect((await call({ action: 'cancel', reason: 'unsupported' }).result).data).toEqual({
		provider: 'google',
		outcome: 'connected'
	});
	expect(windowPrompts.shown).toHaveLength(1);
	expect(s.connect).toHaveBeenCalledOnce();
});

test('manage_sync runs Studio sync, Retry after a failure, and sets the reminder', async () => {
	const { data } = await cloudTools.manage_sync({ action: 'sync' }, signal());
	expect(s.syncNow).toHaveBeenCalledOnce();
	expect(data).toMatchObject({ state: 'synced', conflicts: 2 });
	expect(JSON.stringify(data)).not.toContain('owner@example.com');
	s.state = { ...s.state, status: 'failed' };
	await cloudTools.manage_sync({ action: 'sync' }, signal());
	expect(s.retrySync).toHaveBeenCalledOnce();
	s.state = { ...s.state, status: 'reconnect' };
	await expect(cloudTools.manage_sync({ action: 'sync' }, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	s.state = { status: 'local', conflicts: 0 };
	await expect(cloudTools.manage_sync({ action: 'sync' }, signal())).rejects.toMatchObject({
		code: 'needs_user'
	});
	expect((await cloudTools.manage_sync({ action: 'reminders_off' }, signal())).data).toEqual({
		reminders: 'off'
	});
	expect(s.stopReminders).toHaveBeenCalledOnce();
	await cloudTools.manage_sync({ action: 'reminders_on' }, signal());
	expect(s.enableReminders).toHaveBeenCalledOnce();
});

test('resolve_sync_conflict settles only after the user approves, naming what reaches other devices', async () => {
	const conflictId = await idOf(itemNote);
	const declined = prompts(false);
	stopPrompts = declined.stop;
	await expect(
		cloudTools.resolve_sync_conflict(
			{ characterId: 'rig-a', conflictId, keep: 'this' },
			signal(),
			's',
			'Agent'
		)
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.resolve).not.toHaveBeenCalled();
	expect(declined.shown[0]).toMatchObject({
		kind: 'irreversible',
		clientLabel: 'Agent',
		purpose: { key: 'desktop.syncPurpose.keepThis', vars: { what: 'Knight · Red hat' } }
	});
	declined.stop();

	const allowed = prompts(true);
	stopPrompts = allowed.stop;
	const { data } = await cloudTools.resolve_sync_conflict(
		{ characterId: 'rig-a', conflictId, keep: 'this' },
		signal(),
		's',
		'Agent'
	);
	expect(s.resolve).toHaveBeenCalledWith('rig-a', itemNote, 'live');
	expect(data).toMatchObject({ resolved: true, kept: 'this' });

	await cloudTools.resolve_sync_conflict(
		{ characterId: 'rig-a', conflictId: await idOf(deletionNote), keep: 'other' },
		signal(),
		's'
	);
	expect(allowed.shown[1].purpose).toMatchObject({
		key: 'desktop.syncPurpose.keepDeletion',
		vars: { what: 'Knight' }
	});
	expect(s.resolve).toHaveBeenLastCalledWith('rig-a', deletionNote, 'other');
});

test('resolve_sync_conflict refuses unknown conflicts, keep both where not offered, and read-only libraries', async () => {
	await expect(
		cloudTools.resolve_sync_conflict(
			{ characterId: 'rig-a', conflictId: 'nope', keep: 'this' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found' });
	await expect(
		cloudTools.resolve_sync_conflict(
			{ characterId: 'rig-a', conflictId: await idOf(deletionNote), keep: 'both' },
			signal()
		)
	).rejects.toMatchObject({ code: 'invalid' });
	s.state = { ...s.state, provider: 'github', readOnly: true };
	await expect(
		cloudTools.resolve_sync_conflict(
			{ characterId: 'rig-a', conflictId: await idOf(itemNote), keep: 'this' },
			signal()
		)
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(s.resolve).not.toHaveBeenCalled();
});

test('apply_sync_revision restores directly on personal sync, keeping the replaced version', async () => {
	const { data } = await cloudTools.apply_sync_revision(
		{ characterId: 'rig-a', revisionId: hex('2') },
		signal()
	);
	expect(s.restoreVersion).toHaveBeenCalledWith('rig-a', hex('2'));
	expect(data).toMatchObject({ restored: true, note: expect.stringContaining('history') });
});

test('apply_sync_revision on a team library restores only after approval', async () => {
	s.state = { ...s.state, provider: 'github', repository: 'team/art', email: undefined };
	const declined = prompts(false);
	stopPrompts = declined.stop;
	await expect(
		cloudTools.apply_sync_revision({ characterId: 'rig-a', revisionId: hex('2') }, signal())
	).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.restoreVersion).not.toHaveBeenCalled();
	expect(declined.shown[0].purpose).toMatchObject({
		key: 'desktop.syncPurpose.restore',
		vars: { character: 'Knight', date: '2026-11-02' }
	});
	declined.stop();
	const allowed = prompts(true);
	stopPrompts = allowed.stop;
	const { data } = await cloudTools.apply_sync_revision(
		{ characterId: 'rig-a', revisionId: hex('2') },
		signal()
	);
	expect(s.restoreVersion).toHaveBeenCalledWith('rig-a', hex('2'));
	expect(data).toMatchObject({ characterId: 'rig-a', revisionId: hex('2'), restored: true });
	expect(allowed.shown[0]).toMatchObject({ kind: 'recoverable' });
	// The current version and deletions are not earlier versions.
	for (const revisionId of [hex('1'), hex('3')])
		await expect(
			cloudTools.apply_sync_revision({ characterId: 'rig-a', revisionId }, signal())
		).rejects.toMatchObject({ code: 'not_found' });
});

test('manage_project_folder switches auto publish, keeps conflicts and answers the matching files offer', async () => {
	const call = (action: string, linkedAt = 'L1') =>
		folderTools.manage_project_folder({ characterId: 'rig-a', linkedAt, action }, signal());
	expect((await call('auto_on')).data).toMatchObject({ action: 'auto_on', linked: true });
	expect(s.setAuto).toHaveBeenCalledWith(true);
	await call('auto_off');
	expect(s.setAuto).toHaveBeenLastCalledWith(false);
	await call('release_kept');
	expect(s.release).toHaveBeenCalledOnce();
	await expect(call('keep_conflicts')).rejects.toMatchObject({ code: 'not_ready' });
	await expect(call('adopt_matching')).rejects.toMatchObject({ code: 'not_ready' });

	s.folder.status = {
		kind: 'blocked',
		linkedAt: 'L1',
		conflicts: [{ kind: 'conflict', path: 'knight/walk.png', reason: 'edited', found: hex('e') }]
	};
	await call('keep_conflicts');
	expect(s.keepFiles).toHaveBeenCalledWith(['knight/walk.png'], 'L1');
	s.folder.offer = { linkedAt: 'L1', files: [{ path: 'knight/a.png' }] };
	expect((await folderTools.get_project_folder({ characterId: 'rig-a' }, signal())).data).toEqual(
		expect.objectContaining({ matchingFiles: 1 })
	);
	await call('adopt_matching');
	await call('leave_matching');
	expect(s.adopt).toHaveBeenCalledOnce();
	expect(s.leave).toHaveBeenCalledOnce();
	// A link the agent did not read is never changed.
	expect((await call('auto_on', 'L0')).data).toMatchObject({ result: 'link_changed' });
	expect(s.setAuto).toHaveBeenCalledTimes(2);
});

test('manage_project_folder replaces conflicts and unlinks only after the user approves', async () => {
	s.folder.status = {
		kind: 'blocked',
		linkedAt: 'L1',
		conflicts: [{ kind: 'conflict', path: 'knight/walk.png', reason: 'edited', found: hex('e') }]
	};
	const call = (action: string) =>
		folderTools.manage_project_folder(
			{ characterId: 'rig-a', linkedAt: 'L1', action },
			signal(),
			's',
			'Agent'
		);
	const declined = prompts(false);
	stopPrompts = declined.stop;
	await expect(call('replace_conflicts')).rejects.toMatchObject({ code: 'needs_user' });
	await expect(call('unlink')).rejects.toMatchObject({ code: 'needs_user' });
	expect(s.publish).not.toHaveBeenCalled();
	expect(s.unlink).not.toHaveBeenCalled();
	expect(declined.shown.map(({ purpose }) => purpose)).toEqual([
		{ key: 'desktop.folderPurpose.replace', vars: { count: 1, folder: 'Game/knight' } },
		{ key: 'desktop.folderPurpose.unlink', vars: { folder: 'Game/knight' } }
	]);
	declined.stop();
	const allowed = prompts(true);
	stopPrompts = allowed.stop;
	await call('replace_conflicts');
	expect(s.publish).toHaveBeenCalledWith(new Map([['knight/walk.png', hex('e')]]), 'L1');
	await call('unlink');
	expect(s.unlink).toHaveBeenCalledExactlyOnceWith('L1');
	// Another character's link open by the time the user approves is left alone.
	s.unlink.mockResolvedValueOnce(false);
	expect((await call('unlink')).data).toMatchObject({ result: 'link_changed' });

	// A folder where a file belongs cannot be replaced, so nothing is asked.
	s.folder.status = {
		kind: 'blocked',
		linkedAt: 'L1',
		conflicts: [{ kind: 'conflict', path: 'knight', reason: 'folder', found: 'not-a-file' }]
	};
	await expect(call('replace_conflicts')).rejects.toMatchObject({ code: 'needs_user' });
	expect(allowed.shown).toHaveLength(3);
});

test('Cloud Sync changes are listed only where Cloud Sync can be connected', async () => {
	const { listTools } = await import('../../src/studio/automation/toolCatalog.ts');
	const names = () => listTools('assistant').map(({ name }) => name);
	expect(names()).toEqual(
		expect.arrayContaining([
			'get_sync_status',
			'connect_cloud_sync',
			'manage_sync',
			'resolve_sync_conflict',
			'apply_sync_revision'
		])
	);
	s.configured = false;
	expect(names()).toContain('get_sync_status');
	expect(names()).not.toContain('manage_sync');
	expect(names()).not.toContain('connect_cloud_sync');
	expect(names()).not.toContain('resolve_sync_conflict');
	expect(names()).not.toContain('apply_sync_revision');
	s.configured = true;
	// Desktop lists the sign-in only when its shell takes the sign-in back from the browser.
	const desktop = (signIn: boolean) =>
		listTools('desktop', false, false, false, false, signIn).map(({ name }) => name);
	expect(desktop(false)).not.toContain('connect_cloud_sync');
	expect(desktop(true)).toContain('connect_cloud_sync');
});
