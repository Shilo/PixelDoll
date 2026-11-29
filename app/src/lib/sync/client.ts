// Cloud Sync in a running app: the connection, one syncing tab per browser (Web Lock "pixeldoll-sync"), the triggers,
// and the actions Settings offers. Loaded only by dynamic import (connection.ts decides when).
import { completeSignIn, signInUrl, stripCallback, tokenSource } from './auth/auth.ts';
import type { AuthKV, Credentials, OAuthProvider } from './auth/auth.ts';
import { Engine, type ConflictNote, type Status } from './core/engine.ts';
import { IndexedSyncStore, MemoryStore } from './core/store.ts';
import { pixeldollLibrary } from './pixeldoll.ts';
import { Dropbox } from './providers/dropbox.ts';
import { GoogleDrive } from './providers/google-drive.ts';
import type { GitHubRepository } from './providers/github-api.ts';
import { SimProvider } from './providers/sim.ts';
import { SyncError, type Provider } from './providers/types.ts';
import { SyncSchedule } from './schedule.ts';
import { unzip } from '../store/zip.ts';
import { LocalizedError } from '../message.ts';
import { projectWrites } from '../store/db.ts';
import { CLOUD_SYNC_USED, CONNECTED_HINT, studioHooks } from './connection.ts';

export interface CloudState {
	provider?: OAuthProvider;
	email?: string;
	repository?: string;
	readOnly?: boolean;
	/** 'local': not connected. */
	status: Status | 'local';
	/** What went wrong, for 'failed' (provider text) and sign-in errors. */
	error?: string;
	syncedAt?: number;
	conflicts: number;
}

const timing = new SyncSchedule();
const store = new IndexedSyncStore();
const kv: AuthKV = {
	set: (key, value) => store.put('kv', `auth:${key}`, value),
	take: (key) => store.take('kv', `auth:${key}`)
};
const channel =
	typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('pixeldoll:sync');

let state: CloudState = { status: 'local', conflicts: 0 };
const listeners = new Set<(state: CloudState) => void>();
/** Svelte store contract: `$cloudSync` in components. */
export const cloudSync = {
	subscribe(listener: (state: CloudState) => void) {
		listeners.add(listener);
		listener(state);
		return () => listeners.delete(listener);
	}
};
/** Connected states the user has to act on. */
const ATTENTION = new Set<CloudState['status']>([
	'reconnect',
	'conflict',
	'cloud-full',
	'failed',
	'update',
	'missing'
]);
function publish(next: Partial<CloudState>, broadcast = true) {
	state = { ...state, ...next };
	studioHooks.attention(!!state.provider && (ATTENTION.has(state.status) || state.conflicts > 0));
	for (const listener of listeners) listener(state);
	if (broadcast) channel?.postMessage({ state });
}

let engine: Engine | undefined;
let provider: Provider | undefined;
let leader = false;
let running: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
let applying = 0;
let applied = 0;
const changedCharacters = new Set<string>();
let nextPoll = Infinity;
let syncing: Promise<unknown> | undefined;

interface TeamConnection {
	provider: 'github';
	accountId: string;
	repo: GitHubRepository;
	writes: boolean;
}

type Connection = Credentials | TeamConnection;
let active: Connection | undefined;
const credentials = () => store.get<Connection>('kv', 'credentials');

function sameConnection(a: Connection | undefined, b: Connection | undefined) {
	if (!a || !b) return a === b;
	if (a.accountId !== b.accountId || a.provider !== b.provider) return false;
	return a.provider === 'github'
		? b.provider === 'github' &&
				a.repo.id === b.repo.id &&
				a.repo.defaultBranch === b.repo.defaultBranch &&
				a.writes === b.writes
		: b.provider !== 'github' && a.refreshToken === b.refreshToken;
}

function hint(connected: boolean) {
	try {
		if (connected) {
			localStorage.setItem(CONNECTED_HINT, '1');
			localStorage.setItem(CLOUD_SYNC_USED, '1');
		} else localStorage.removeItem(CONNECTED_HINT);
	} catch {
		// Storage blocked: the app then only finds the connection when Settings opens Cloud Sync.
	}
}

async function providerFor(c: Connection): Promise<Provider> {
	if (c.provider === 'github') {
		const [{ githubSession }, { GitHubApi }, { GitHubProvider }] = await Promise.all([
			import('./github-connection.ts'),
			import('./providers/github-api.ts'),
			import('./providers/github.ts')
		]);
		const session = await githubSession();
		if (!session || session.accountId !== c.accountId)
			throw new SyncError('reconnect', 'Connect the GitHub account for this team library again.');
		return new GitHubProvider(new GitHubApi(session.token), c.repo, { writes: c.writes });
	}
	const token = tokenSource(c);
	return c.provider === 'google' ? new GoogleDrive(token) : new Dropbox(token);
}

/** Run engine work one at a time: in this tab, and across tabs (Resolve in one tab while another syncs), because
 *  every engine call reads and rewrites the same stored state. */
function serial<T>(work: () => Promise<T>): Promise<T> {
	const locked = () =>
		globalThis.navigator?.locks
			? (navigator.locks.request('pixeldoll-sync-state', work) as Promise<T>)
			: work();
	const next = running.then(locked, locked);
	running = next.catch(() => undefined);
	return next;
}

async function refreshConflicts() {
	if (engine) publish({ conflicts: [...(await engine.conflicts()).values()].flat().length });
}

const visible = () => document.visibilityState === 'visible';

/** One sync now in the syncing tab. Coalesce duplicate requests while it runs. */
export function syncNow(): Promise<unknown> {
	clearTimeout(timer);
	if (!leader) {
		if (active) channel?.postMessage({ request: true });
		return Promise.resolve();
	}
	return (syncing ??= serial(async () => {
		if (!engine || !sameConnection(await credentials(), active)) {
			timing.takeWrites();
			nextPoll = Date.now() + timing.nextPoll(true);
			return;
		}
		const current = engine;
		const hadWrites = timing.takeWrites();
		const before = applied;
		publish({ status: 'syncing' });
		const status = await current.sync();
		const complete = status === 'synced' || status === 'conflict';
		nextPoll = Date.now() + timing.nextPoll(hadWrites || applied !== before || !complete);
		publish({
			status,
			error: current.error,
			...(complete ? { syncedAt: Date.now() } : {})
		});
		await refreshConflicts();
	})
		.catch((error: unknown) => {
			// A failing lock or storage read can leave a due write. Retry after the poll delay.
			timing.takeWrites();
			nextPoll = Date.now() + timing.nextPoll(true);
			publish({
				status: error instanceof SyncError ? error.code : 'failed',
				error: error instanceof Error ? error.message : String(error)
			});
		})
		.finally(() => {
			syncing = undefined;
			schedule();
			notifyApplied();
		}));
}

function schedule() {
	clearTimeout(timer);
	if (!engine || !leader || !visible() || syncing || navigator.onLine === false) return;
	const due = Math.min(nextPoll, timing.saveAt);
	if (Number.isFinite(due)) timer = setTimeout(() => void syncNow(), Math.max(0, due - Date.now()));
}

function noteWrite(broadcast = true) {
	if (!engine) return;
	timing.wrote(Date.now());
	if (broadcast && !leader) channel?.postMessage({ wrote: true });
	else schedule();
}

let leadership: AbortController | undefined;
let releaseLeader: (() => void) | undefined;

function lead() {
	if (leadership || !engine || !visible()) return;
	const controller = (leadership = new AbortController());
	const wait = async () => {
		if (controller.signal.aborted || !visible() || !engine) return;
		leader = true;
		timing.reset();
		void syncNow();
		await new Promise<void>((resolve) => (releaseLeader = resolve));
	};
	const request = navigator.locks
		? navigator.locks.request('pixeldoll-sync', { signal: controller.signal }, wait)
		: wait();
	void request
		.catch((error: unknown) => {
			if (
				!controller.signal.aborted &&
				!(error instanceof DOMException && error.name === 'AbortError')
			)
				console.error('Cloud Sync could not schedule a sync.', error);
		})
		.finally(() => {
			leader = false;
			releaseLeader = undefined;
			leadership = undefined;
			if (controller.signal.aborted) lead();
		});
}

function leaveLeader(flush: boolean) {
	clearTimeout(timer);
	if (flush && leader && timing.dirty) void syncNow();
	leadership?.abort();
	releaseLeader?.();
}

let started = false;
/** Called once per page: finishes a sign-in that just returned, then syncs if connected. */
export async function start() {
	if (started) return;
	started = true;
	// Listen first: a tab that is not connected still follows another tab that connects.
	channel?.addEventListener('message', ({ data }) => {
		if (data?.state && !leader) publish(data.state, false);
		if (data?.request && leader) void syncNow();
		if (data?.wrote && leader) noteWrite(false);
		if (data?.connected !== undefined)
			void serial(reload).catch((error: unknown) =>
				publish(
					{ status: 'failed', error: error instanceof Error ? error.message : String(error) },
					false
				)
			);
	});
	document.addEventListener('visibilitychange', () => {
		if (visible()) lead();
		else leaveLeader(true);
	});
	addEventListener('online', () => {
		if (visible()) {
			timing.reset();
			if (leader) void syncNow();
			else lead();
		}
	});
	projectWrites.addEventListener('write', () => {
		if (!applying) noteWrite();
	});
	await finishSignIn();
	// AI-agent automation only (`npm run dev:agent`): connect with a test account's token from the .env when a script set
	// localStorage 'pixeldoll.agentSync' to google or dropbox. Statically false in every build.
	if (import.meta.env.DEV && import.meta.env.MODE === 'agent' && !(await credentials())) {
		let wanted: string | null = null;
		try {
			wanted = localStorage.getItem('pixeldoll.agentSync');
		} catch {
			// Optional storage unavailable: no agent connection.
		}
		if (wanted) {
			const response = await fetch(
				`/__dev/sync-credentials?provider=${encodeURIComponent(wanted)}`,
				{
					cache: 'no-store'
				}
			);
			if (response.ok) await store.put('kv', 'credentials', await response.json());
		}
	}
	await serial(async () => {
		const saved = await credentials();
		if (!saved) {
			hint(false);
			return;
		}
		if (!engine || !sameConnection(saved, active)) await connectEngine(saved);
		lead();
	});
}

/** The library sync writes through: its own writes do not schedule another sync, the user's writes meanwhile do. */
const library = {
	...pixeldollLibrary,
	async apply(...args: Parameters<typeof pixeldollLibrary.apply>) {
		applying++;
		try {
			const changed = await pixeldollLibrary.apply(...args);
			if (changed) {
				applied++;
				changedCharacters.add(args[0]);
			}
			return changed;
		} finally {
			applying--;
		}
	}
};

function notifyApplied() {
	if (!changedCharacters.size) return;
	const ids = [...changedCharacters];
	changedCharacters.clear();
	studioHooks.applied(ids);
}

async function connectEngine(saved: Connection) {
	engine = provider = undefined;
	active = saved;
	const team = saved.provider === 'github' ? saved : undefined;
	const account = team
		? `github:${team.repo.id}:${team.repo.defaultBranch}`
		: `${saved.provider}:${saved.accountId}`;
	hint(true);
	studioHooks.connected();
	publish(
		{
			provider: saved.provider,
			repository: team ? `${team.repo.owner}/${team.repo.name}` : undefined,
			readOnly: team ? !team.writes : undefined,
			email: saved.provider === 'github' ? undefined : saved.email,
			error: undefined,
			syncedAt: undefined,
			conflicts: 0,
			status: 'idle'
		},
		false
	);
	try {
		provider = await providerFor(saved);
		engine = new Engine(store, provider, library, { account, writes: team?.writes });
		await refreshConflicts();
	} catch (error) {
		engine = provider = undefined;
		publish({ status: error instanceof SyncError ? error.code : 'failed', error: String(error) });
	}
}

/** Another tab connected or disconnected: follow it. */
async function reload() {
	const saved = await credentials();
	if (saved) {
		await connectEngine(saved);
		if (leader) void syncNow();
		else lead();
	} else {
		engine = provider = active = undefined;
		leaveLeader(false);
		hint(false);
		publish(
			{
				provider: undefined,
				email: undefined,
				repository: undefined,
				readOnly: undefined,
				status: 'local',
				conflicts: 0
			},
			false
		);
	}
}

async function finishSignIn() {
	const url = new URL(location.href);
	if (!url.searchParams.has('state')) return;
	history.replaceState(history.state, '', stripCallback(url).href);
	try {
		const signedIn = await completeSignIn(url, kv);
		if (!signedIn) return;
		if (signedIn.provider === 'github') {
			await (await import('./github-connection.ts')).saveGitHubGrant(signedIn);
			if ((await credentials())?.provider === 'github') channel?.postMessage({ connected: true });
			return;
		}
		await serial(() => store.put('kv', 'credentials', signedIn));
		channel?.postMessage({ connected: true });
	} catch (error) {
		publish(
			{ status: 'failed', error: error instanceof Error ? error.message : String(error) },
			false
		);
	}
}

// ---- actions ----

export async function connect(kind: OAuthProvider) {
	location.assign(await signInUrl(kind, kv));
}

export async function connectTeamLibrary(repo: GitHubRepository, writes: boolean) {
	await serial(async () => {
		if (!repo.private || (writes && !repo.canPush))
			throw new SyncError('failed', 'Choose a private GitHub repository with the required access.');
		if (await credentials()) throw new SyncError('failed', 'Disconnect the current library first.');
		const session = await (await import('./github-connection.ts')).githubSession();
		if (!session) throw new SyncError('reconnect', 'Connect GitHub again.');
		const saved: TeamConnection = {
			provider: 'github',
			accountId: session.accountId,
			repo,
			writes
		};
		await store.put('kv', 'credentials', saved);
		await connectEngine(saved);
		lead();
		channel?.postMessage({ connected: true });
	});
	await syncNow();
}

async function forget() {
	await store.del('kv', 'credentials');
	engine = provider = active = undefined;
	leaveLeader(false);
	timing.takeWrites();
	hint(false);
	publish({
		provider: undefined,
		email: undefined,
		repository: undefined,
		readOnly: undefined,
		status: 'local',
		error: undefined,
		conflicts: 0
	});
	channel?.postMessage({ connected: false });
}

/** This device stops syncing; the cloud copy and other devices are untouched. */
export function disconnect() {
	const expected = active;
	return serial(async () => {
		if (sameConnection(await credentials(), expected)) await forget();
	});
}

/** Delete the whole cloud copy and disconnect. Local work stays. */
export function prepareCloudDeletion() {
	const expected = active;
	return () =>
		serial(async () => {
			const target = provider;
			const targetEngine = engine;
			if (
				!target ||
				!targetEngine ||
				!sameConnection(active, expected) ||
				!sameConnection(await credentials(), expected)
			)
				throw new LocalizedError(
					'The connection changed while checking. Try again.',
					'connectSheet.connectionChanged'
				);
			if (target.kind === 'github')
				throw new SyncError('failed', 'Manage the team library in GitHub.');
			await target.destroy();
			await targetEngine.forgetDestination();
			await forget();
		});
}

/** The cloud folder vanished and the user agreed to rebuild it from this device. */
function withCurrentEngine<T>(action: (current: Engine) => Promise<T>) {
	const expected = active;
	return serial(async () => {
		if (!engine || !sameConnection(await credentials(), expected)) return undefined;
		return action(engine);
	});
}

export const rebuild = () => withCurrentEngine((current) => current.rebuild()).then(syncNow);

export const conflicts = () =>
	serial(async () => (engine ? engine.conflicts() : new Map<string, ConflictNote[]>()));

export const resolve = (
	record: string,
	note: ConflictNote,
	keep: 'live' | 'other',
	body?: unknown
) =>
	withCurrentEngine(async (current) => {
		const done = await current.resolve(record, note, keep, body);
		await refreshConflicts();
		return done;
	}).then((done) => {
		notifyApplied();
		if (done) noteWrite();
		return done;
	});

/** A character as it syncs now (device-local fields stripped), to build a resolved body from. */
export const characterBody = async (record: string) =>
	(await pixeldollLibrary.read()).bodies.get(record);

export const versions = (record: string) =>
	serial(async () => (engine ? engine.history(record) : []));

export const restoreVersion = (record: string, rev: string) =>
	withCurrentEngine((current) => current.restore(record, rev)).then((done) => {
		notifyApplied();
		if (done) noteWrite();
		return done;
	});

/** Read a downloaded copy of the cloud folder (ZIPs from the provider's website) into the library. Nothing is written to
 *  the folder; a connected device then syncs the result as usual. Returns how many characters were added. */
export async function importFolder(zips: Uint8Array[]): Promise<number> {
	const folder = new SimProvider();
	for (const bytes of zips)
		for (const [name, data] of await unzip(bytes)) {
			// Provider downloads wrap the files in the folder's name ("PixelDoll/devices/…").
			const path = name.replace(
				/^(?:[^/]*\/)?(?=pixeldoll-sync\.json$|devices\/|revs\/|objects\/|packs\/)/,
				''
			);
			folder.files.set(path, { bytes: data, etag: path });
		}
	if (!folder.files.has('pixeldoll-sync.json'))
		throw new SyncError('failed', 'This is not a downloaded Cloud Sync folder.');
	// Only characters this device does not have are added: the import has no shared history with local work, so a merge
	// could pick its side without keeping the other.
	const restored: string[] = [];
	const counting = {
		...pixeldollLibrary,
		apply: async (...args: Parameters<typeof pixeldollLibrary.apply>) => {
			const [, expected, next] = args;
			if (expected !== undefined || next === undefined) return false;
			const done = await pixeldollLibrary.apply(...args);
			if (done) restored.push(args[0]);
			return done;
		}
	};
	const reader = new Engine(new MemoryStore(), folder, counting, { writes: false });
	const status = await reader.sync();
	if (restored.length) studioHooks.applied(restored);
	if (status !== 'synced' && status !== 'conflict')
		// The engine's own explanation, never the bare status name.
		throw new SyncError(status === 'update' ? 'update' : 'failed', reader.error ?? status);
	if (engine) noteWrite();
	return restored.length;
}
