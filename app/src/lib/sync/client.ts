// Cloud Sync in a running app: the connection, one syncing tab per browser (Web Lock "pixeldoll-sync"), the triggers,
// and the actions Settings offers. Loaded only by dynamic import (connection.ts decides when).
import {
	authKV,
	CANCELED,
	completeSignIn,
	desktopCallback,
	desktopHandoff,
	DropboxSignInError,
	invalidateSignIn,
	PENDING_LIFE_MS,
	signInUrl,
	tokenSource
} from './auth/auth.ts';
import type { AuthStore, Credentials, OAuthProvider } from './auth/auth.ts';
import { readSignIn, writeSignIn } from './auth/stored-sign-in.ts';
import { Engine, type ConflictChoice, type ConflictNote, type Status } from './core/engine.ts';
import { IndexedSyncStore, MemoryStore } from './core/store.ts';
import { pixeldollLibrary } from './pixeldoll.ts';
import { recoveryParts, restoreRecoveryPart, type RecoveryPart } from './recovery.ts';
import { Dropbox, dropboxAccount, revokeDropbox } from './providers/dropbox.ts';
import { GoogleDrive } from './providers/google-drive.ts';
import type { GitHubRepository } from './providers/github-api.ts';
import { SimProvider } from './providers/sim.ts';
import { SyncError, type Provider } from './providers/types.ts';
import { SyncSchedule } from './schedule.ts';
import { SYNC_TIMING } from './config.ts';
import { readDownloadedFolder } from './downloaded-folder.ts';
import { errorKey, errorText, LocalizedError } from '../message.ts';
import { isDesktop } from '../renderer.ts';
import { libraryCharacterExportIds, projectWrites, readCharacters } from '../store/db.ts';
import { addedCharacterExportId } from '../store/identity.ts';
import type { StoredProject } from '../store/project.ts';
import { rebindCopiedCharacter } from '../store/standing-archive.ts';
import {
	CLOUD_SYNC_USED,
	CONNECTED_HINT,
	signInFinished,
	studioHooks,
	takeSignInCallback
} from './connection.ts';
import { folderOf, parseTeamFolder, TEAM_FOLDER, type TeamConnection } from './team-folder.ts';

export const SYNC_LOCKS_REQUIRED =
	'Cloud Sync needs a browser that supports Web Locks. Your work stays on this device.';

function requireSyncLocks() {
	if (!navigator.locks) throw new LocalizedError(SYNC_LOCKS_REQUIRED, 'cloudSync.locksRequired');
}

export interface CloudState {
	provider?: OAuthProvider;
	/** The connected account's provider ID, to tell a changed connection apart. */
	account?: string;
	/** Known at once for Google. For Dropbox only after loadAccountEmail, and never saved. */
	email?: string;
	repository?: string;
	/** The team library's folder in its repository. */
	folder?: string;
	readOnly?: boolean;
	/** 'local': not connected. */
	status: Status | 'local';
	/** What went wrong, for 'failed' (provider text) and sign-in errors. */
	error?: string;
	/** A failed Dropbox return can be shown beside an already-active provider. */
	dropboxSignInFailed?: boolean;
	failedRecord?: string;
	syncedAt?: number;
	uploaded?: number;
	downloaded?: number;
	conflicts: number;
}

const timing = new SyncSchedule(SYNC_TIMING.saveDelayMs);
const store = new IndexedSyncStore();
function withPersonalSignInLock<T>(work: () => Promise<T>): Promise<T> {
	return navigator.locks
		? (navigator.locks.request('pixeldoll-sync-sign-in', work) as Promise<T>)
		: work();
}

const auth: AuthStore = {
	...authKV(store),
	lock: (scope, work, committing) =>
		scope === 'github'
			? import('./github-connection.ts').then(({ withGitHubGrantLock }) =>
					withGitHubGrantLock(work)
				)
			: committing
				? serial(() => withPersonalSignInLock(work))
				: withPersonalSignInLock(work),
	save: async (saved) => {
		if (saved.provider === 'github')
			await (await import('./github-connection.ts')).writeGitHubGrant(saved);
		else await writeSignIn(store, 'credentials', saved);
	}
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
	if (next.status && !next.failedRecord) delete state.failedRecord;
	if (next.status !== undefined && next.status !== 'syncing') {
		delete state.uploaded;
		delete state.downloaded;
	}
	studioHooks.attention(!!state.provider && (ATTENTION.has(state.status) || state.conflicts > 0));
	for (const listener of listeners) listener(state);
	if (broadcast) {
		// Each tab knows the email from its own connection.
		const { dropboxSignInFailed: _dropboxSignInFailed, email: _email, ...sharedState } = state;
		channel?.postMessage({ state: sharedState });
	}
}

let engine: Engine | undefined;
let provider: Provider | undefined;
let leader = false;
let running: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
let applying = 0;
let applied = 0;
const changedCharacters = new Set<string>();
const restoredLocalDeletions = new Map<string, string>();
let nextPoll = Infinity;
let syncing: Promise<unknown> | undefined;

type Connection = Credentials | TeamConnection;
let active: Connection | undefined;
const credentials = () => readSignIn<Connection>(store, 'credentials');

function sameConnection(a: Connection | undefined, b: Connection | undefined) {
	if (!a || !b) return a === b;
	if (a.accountId !== b.accountId || a.provider !== b.provider) return false;
	return a.provider === 'github'
		? b.provider === 'github' &&
				a.repo.id === b.repo.id &&
				a.repo.defaultBranch === b.repo.defaultBranch &&
				folderOf(a) === folderOf(b) &&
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
	studioHooks.connected(connected);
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
		return new GitHubProvider(new GitHubApi(session.token), c.repo, {
			writes: c.writes,
			folder: folderOf(c)
		});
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
		publish({ status: 'syncing', uploaded: 0, downloaded: 0 });
		const status = await current.sync();
		const complete = status === 'synced' || status === 'conflict';
		nextPoll = Date.now() + timing.nextPoll(hadWrites || applied !== before || !complete);
		publish({
			status,
			error: current.error,
			failedRecord: current.failedRecord,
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

/** Whether saved changes wait for the next upload. Only the syncing tab knows: others answer null. */
export const waitingToUpload = () => (leader && engine ? timing.dirty : null);

/** Retry can also recover a connection that failed before its engine was initialized. */
export async function retrySync() {
	if (!engine) await serial(reload);
	return syncNow();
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
	const locks = navigator.locks;
	if (leadership || !engine || !visible() || !locks) return;
	const controller = (leadership = new AbortController());
	const wait = async () => {
		if (controller.signal.aborted || !visible() || !engine) return;
		leader = true;
		timing.reset();
		void syncNow();
		await new Promise<void>((resolve) => (releaseLeader = resolve));
	};
	const request = locks.request('pixeldoll-sync', { signal: controller.signal }, wait);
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

let starting: Promise<void> | undefined;
/** Finishes a sign-in that just returned, then syncs if connected. Runs once per page; every caller waits for it. */
export function start() {
	return (starting ??= begin());
}

async function begin() {
	// Listen first: a tab that is not connected still follows another tab that connects.
	channel?.addEventListener('message', ({ data }) => {
		if (data?.state && !leader)
			publish(
				data.state.account === state.account ? data.state : { email: undefined, ...data.state },
				false
			);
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
				const [id, , next, , options] = args;
				changedCharacters.add(id);
				notifySoon();
				if (options?.restoresLocalDeletion && next)
					restoredLocalDeletions.set(id, (next as StoredProject).manifest.name);
			}
			return changed;
		} finally {
			applying--;
		}
	}
};

// A first download into an empty library can take minutes: show characters as they are written, not only when the
// whole pass ends.
let notifyTimer: ReturnType<typeof setTimeout> | undefined;
function notifySoon() {
	notifyTimer ??= setTimeout(() => {
		notifyTimer = undefined;
		notifyApplied();
	}, 1000);
}

function notifyApplied() {
	clearTimeout(notifyTimer);
	notifyTimer = undefined;
	if (!changedCharacters.size) return;
	const ids = [...changedCharacters];
	changedCharacters.clear();
	studioHooks.applied(ids);
	if (restoredLocalDeletions.size) {
		const names = [...restoredLocalDeletions.values()];
		restoredLocalDeletions.clear();
		studioHooks.restoredLocalDeletions(names);
	}
}

async function connectEngine(saved: Connection) {
	engine = provider = undefined;
	active = saved;
	const team = saved.provider === 'github' ? saved : undefined;
	// The default folder keeps the identity it had before folders were configurable, and with it this device's sync state.
	const account = team
		? `github:${team.repo.id}:${team.repo.defaultBranch}` +
			(folderOf(team) === TEAM_FOLDER ? '' : ':' + folderOf(team))
		: `${saved.provider}:${saved.accountId}`;
	hint(true);
	publish(
		{
			provider: saved.provider,
			account: saved.accountId,
			repository: team ? `${team.repo.owner}/${team.repo.name}` : undefined,
			folder: team && folderOf(team),
			readOnly: team ? !team.writes : undefined,
			email: saved.provider === 'github' ? undefined : saved.email,
			error: undefined,
			syncedAt: undefined,
			conflicts: 0,
			status: 'idle'
		},
		false
	);
	if (!navigator.locks) {
		// Without an origin-wide lock, two tabs can publish different heads for this device ID.
		publish({ status: 'failed', error: SYNC_LOCKS_REQUIRED }, false);
		return;
	}
	try {
		provider = await providerFor(saved);
		engine = new Engine(store, provider, library, {
			account,
			writes: team?.writes,
			onTransfer: (direction, files) => publish({ [direction]: files })
		});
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
				account: undefined,
				email: undefined,
				repository: undefined,
				folder: undefined,
				readOnly: undefined,
				status: 'local',
				conflicts: 0
			},
			false
		);
	}
}

/** How a Cloud Sync sign-in that came back to this app ended. */
export type SignInOutcome = { connected: true } | { declined: true } | { failed: string };
const signInWaiters = new Set<(outcome: SignInOutcome) => void>();

/** The next Google Drive or Dropbox sign-in that comes back to this app, for a caller that started one. It fails when
 *  the sign-in can no longer finish and rejects with the signal's reason when the caller stops waiting. */
export function nextSignIn(signal: AbortSignal): Promise<SignInOutcome> {
	return new Promise((resolve, reject) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', abort);
			signInWaiters.delete(settle);
		};
		const settle = (outcome: SignInOutcome) => {
			done();
			resolve(outcome);
		};
		const abort = () => {
			done();
			reject(signal.reason);
		};
		const timer = setTimeout(
			() => settle({ failed: 'The sign-in took too long. Please connect again.' }),
			PENDING_LIFE_MS
		);
		if (signal.aborted) return abort();
		signal.addEventListener('abort', abort, { once: true });
		signInWaiters.add(settle);
	});
}

function signInEnded(outcome: SignInOutcome) {
	for (const settle of [...signInWaiters]) settle(outcome);
}

async function finishSignIn() {
	const url = takeSignInCallback();
	if (!url) return;
	try {
		// A sign-in Desktop started came back to the system browser, which lacks its verifier: hand it to the app instead.
		const handoff = isDesktop() ? undefined : desktopHandoff(url);
		if (handoff) studioHooks.returnToDesktop(handoff);
		else await completeCallback(url);
	} finally {
		signInFinished();
	}
}

/** Desktop: completes the sign-in the shell received through pixeldoll://oauth, then connects this app. */
export async function finishDesktopSignIn(query: string) {
	await start();
	try {
		if (!(await completeCallback(desktopCallback(query)))) return;
		await serial(reload);
	} catch (error) {
		signInEnded({ failed: errorText(error) });
		publish({ status: 'failed', error: errorText(error) }, false);
		return;
	}
	signInEnded({ connected: true });
}

/** Completes a returned sign-in, reporting a failure where Settings shows it. Whether Cloud Sync's credentials changed. */
async function completeCallback(url: URL): Promise<boolean> {
	try {
		const signedIn = await completeSignIn(url, auth);
		if (!signedIn) return false;
		if (signedIn.provider === 'github') {
			if ((await credentials())?.provider === 'github') channel?.postMessage({ connected: true });
			return false;
		}
		// Noted before anything else, so a reload before the connection is read still finds it.
		hint(true);
		channel?.postMessage({ connected: true });
		return true;
	} catch (error) {
		signInEnded(
			error instanceof SyncError && error.message === CANCELED
				? { declined: true }
				: { failed: errorText(error) }
		);
		if (error instanceof DropboxSignInError) {
			publish({ dropboxSignInFailed: true }, false);
			studioHooks.dropboxSignInFailed();
			return false;
		}
		if (errorKey(error) === 'cloudSync.signInContextMissing') {
			studioHooks.signInUnfinished('elsewhere');
			return false;
		}
		publish(
			{ status: 'failed', error: error instanceof Error ? error.message : String(error) },
			false
		);
		return false;
	}
}

// ---- actions ----

/** Starts a sign-in and returns the provider's consent page address, for the caller to open. */
export async function signInLink(kind: OAuthProvider) {
	// GitHub sign-in is also used by Export and keeps its own grant-lock check.
	if (kind !== 'github') requireSyncLocks();
	const url = await signInUrl(kind, auth);
	if (state.dropboxSignInFailed) publish({ dropboxSignInFailed: false }, false);
	return url;
}

export async function connect(kind: OAuthProvider) {
	location.assign(await signInLink(kind));
}

/** Connect to the team library in `folder`, as the user reviewed it: `join` an existing library or `create` a new one.
 *  The folder is read again first, so a library never starts in a folder that changed since the review. */
export async function connectTeamLibrary(
	repo: GitHubRepository,
	writes: boolean,
	folder: string,
	expected: 'join' | 'create'
) {
	requireSyncLocks();
	await serial(async () => {
		if (!repo.private || (writes && !repo.canPush) || (expected === 'create' && !writes))
			throw new SyncError('failed', 'Choose a private GitHub repository with the required access.');
		if (parseTeamFolder(folder) !== folder)
			throw new SyncError('failed', `Invalid team library folder "${folder}".`);
		if (await credentials()) throw new SyncError('failed', 'Disconnect the current library first.');
		const [{ githubSession, withGitHubGrantLock }, { GitHubApi }, { inspectTeamFolder }] =
			await Promise.all([
				import('./github-connection.ts'),
				import('./providers/github-api.ts'),
				import('./providers/github.ts')
			]);
		// Outside the grant lock: reading GitHub can refresh the token, which takes that lock.
		const reader = await githubSession();
		if (!reader) throw new SyncError('reconnect', 'Connect GitHub again.');
		if ((await inspectTeamFolder(new GitHubApi(reader.token), repo, folder)) !== expected)
			throw new LocalizedError('The folder changed. Review it again.', 'github.folderChanged');
		const saved = await withGitHubGrantLock(async () => {
			const session = await githubSession();
			if (session?.accountId !== reader.accountId)
				throw new SyncError('reconnect', 'Connect GitHub again.');
			const connection: TeamConnection = {
				provider: 'github',
				accountId: reader.accountId,
				repo,
				writes,
				folder
			};
			await invalidateSignIn('github', auth);
			await withPersonalSignInLock(async () => {
				await invalidateSignIn('personal', auth);
				await store.put('kv', 'credentials', connection);
			});
			return connection;
		});
		await connectEngine(saved);
		lead();
		channel?.postMessage({ connected: true });
	});
	await syncNow();
}

async function forget() {
	const ending = active;
	await withPersonalSignInLock(async () => {
		await invalidateSignIn('personal', auth);
		await store.del('kv', 'credentials');
	});
	engine = provider = active = undefined;
	leaveLeader(false);
	timing.takeWrites();
	hint(false);
	publish({
		provider: undefined,
		account: undefined,
		email: undefined,
		repository: undefined,
		folder: undefined,
		readOnly: undefined,
		status: 'local',
		error: undefined,
		conflicts: 0
	});
	channel?.postMessage({ connected: false });
	// Google has no revocation for one device: it would end the sign-in on all of them, so its token is only deleted.
	// Disconnecting works offline too, so it never waits for Dropbox. The token is already gone from this device.
	if (ending?.provider === 'dropbox' && ending.refreshToken)
		void revokeDropbox(tokenSource(ending)).catch((error: unknown) =>
			console.warn('Dropbox could not be told that this device disconnected.', error)
		);
}

let readingEmail: Connection | undefined;
/** Read the Dropbox address for a screen that shows it. It stays in this tab's memory; without it the UI names only the
 *  provider. */
export async function loadAccountEmail() {
	const connection = active;
	if (connection?.provider !== 'dropbox' || state.email || readingEmail === connection) return;
	readingEmail = connection;
	try {
		const { email } = await dropboxAccount(tokenSource(connection));
		if (active === connection) publish({ email }, false);
	} catch (error) {
		// Offline or signed out: the sync status already says so.
		console.warn('The Dropbox account email could not be read.', error);
	} finally {
		if (readingEmail === connection) readingEmail = undefined;
	}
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

/** Run a Settings edit only for the connected library and when the device has write access. */
function withCurrentEngine<T>(action: (current: Engine) => Promise<T>, expected = active) {
	return serial(async () => {
		if (expected?.provider === 'github' && !expected.writes) return undefined;
		if (
			!engine ||
			!sameConnection(active, expected) ||
			!sameConnection(await credentials(), expected)
		)
			return undefined;
		return action(engine);
	});
}

/** The user agreed to rebuild a vanished cloud folder from this device. */
export const rebuild = () => withCurrentEngine((current) => current.rebuild()).then(syncNow);

export const conflicts = () =>
	serial(async () => (engine ? engine.conflicts() : new Map<string, ConflictNote[]>()));

export const resolve = (
	record: string,
	note: ConflictNote,
	keep: ConflictChoice,
	transform?: (body: unknown) => unknown
) =>
	withCurrentEngine(async (current) => {
		const done = await current.resolve(record, note, keep, transform);
		await refreshConflicts();
		return done;
	})
		.then((done) => {
			if (done) noteWrite();
			return done;
		})
		.finally(notifyApplied);

/** Keep the character on this device and save the other version under its own Library ID. Like any character added to
 *  the library, the copy keeps its Export ID unless another saved character holds it, and then gets a free one. */
export async function keepBothCharacters(record: string, note: ConflictNote) {
	// Read before the sync lock: a pull finishing in between can still bring in the same ID, a duplicate Export shows.
	const taken = libraryCharacterExportIds((await readCharacters([])).records.values());
	return resolve(record, note, {
		copy(body, id): StoredProject {
			const copy = { ...(body as StoredProject), id };
			rebindCopiedCharacter(copy, (body as StoredProject).id, id);
			const { name, exportId } = copy.manifest;
			copy.manifest = {
				...copy.manifest,
				exportId: addedCharacterExportId(id, name, exportId, taken)
			};
			return copy;
		}
	});
}

export const versions = (record: string) =>
	serial(async () => (engine ? engine.history(record) : []));

export const restoreVersion = (record: string, rev: string) =>
	withCurrentEngine((current) => current.restore(record, rev)).then((done) => {
		notifyApplied();
		if (done) noteWrite();
		return done;
	});

/** Bind every read and confirmation to the destination the user opened. */
export function openCloudRecovery() {
	const connection = active;
	const use = <T>(action: (current: Engine) => Promise<T>) =>
		connection ? withCurrentEngine(action, connection) : Promise.resolve(undefined);
	return {
		target: !connection
			? undefined
			: connection.provider === 'github'
				? connection.repo.owner + '/' + connection.repo.name + ' · ' + folderOf(connection)
				: (connection.provider === 'google' ? 'Google Drive' : 'Dropbox') +
					(state.email ? ' · ' + state.email : ''),
		readOnly: connection?.provider === 'github' && !connection.writes,
		async records() {
			return use(async (engine) => {
				const { records, incomplete } = await engine.recoveryRecords();
				return {
					records: records.map(({ record, at, body }) => ({
						record,
						at,
						name: (body as StoredProject | undefined)?.manifest.name
					})),
					incomplete
				};
			});
		},
		async versions(record: string, offset = 0, head?: string) {
			return use(async (engine) => {
				const page = await engine.recoveryVersions(record, offset, head);
				if (!page) return;
				const current = page.current as StoredProject | undefined;
				return {
					head: page.head,
					more: page.more,
					incomplete: page.incomplete,
					versions: page.versions
						.map(({ id, at, body }) => {
							const saved = body as StoredProject;
							return {
								id,
								at,
								name: saved.manifest.name,
								parts: current ? recoveryParts(saved, current) : undefined
							};
						})
						.filter(({ parts }) => parts === undefined || parts.length > 0)
				};
			});
		},
		async restore(
			record: string,
			head: string,
			rev: string,
			choice: 'character' | { part: RecoveryPart } | { copyName: string }
		) {
			try {
				const result = await use((engine) =>
					engine.recover(
						record,
						head,
						rev,
						choice === 'character'
							? { kind: 'character' }
							: 'part' in choice
								? {
										kind: 'part',
										apply: (current, before) =>
											restoreRecoveryPart(
												current as StoredProject,
												before as StoredProject,
												choice.part
											)
									}
								: {
										kind: 'copy',
										apply: (before, id) => {
											const copy = before as StoredProject;
											rebindCopiedCharacter(copy, copy.id, id);
											copy.id = id;
											copy.manifest.name = choice.copyName;
											delete copy.restoredFrom;
											delete copy.manifest.exportId;
											return copy;
										}
									}
					)
				);
				if (result === 'restored') noteWrite();
				return result ?? 'stale';
			} finally {
				notifyApplied();
			}
		}
	};
}

/** Read a downloaded copy of the cloud folder (ZIPs from the provider's website) into the library. Nothing is written to
 *  the folder; a connected device then syncs the result as usual. Returns how many characters were added. */
export async function importFolder(zips: Uint8Array[]): Promise<number> {
	const folder = new SimProvider();
	for (const [path, data] of await readDownloadedFolder(zips))
		folder.files.set(path, { bytes: data, etag: path });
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
