import {
	authKV,
	githubTokenSource,
	invalidateSignIn,
	type GitHubCredentials,
	type GitHubGrantStore
} from './auth/auth.ts';
import { readSignIn, writeSignIn } from './auth/stored-sign-in.ts';
import { SYNC_CONFIG } from './config.ts';
import { IndexedSyncStore } from './core/store.ts';
import { SyncError } from './providers/types.ts';
import { folderOf, type TeamConnection } from './team-folder.ts';

const store = new IndexedSyncStore();
const key = 'github-grant';

export function withGitHubGrantLock<T>(work: () => Promise<T>): Promise<T> {
	if (!navigator.locks)
		throw new SyncError('failed', 'This browser cannot safely share a GitHub sign-in across tabs.');
	return navigator.locks.request('pixeldoll-github-grant', work) as Promise<T>;
}

const grants: GitHubGrantStore = {
	read: async () => {
		const saved = await readSignIn<GitHubCredentials>(store, key);
		return saved?.refreshToken ? saved : undefined;
	},
	write: (grant) => writeSignIn(store, key, grant),
	lock: withGitHubGrantLock
};

export async function connectGitHub() {
	await (await import('./client.ts')).connect('github');
}

/** The callback already holds the grant lock when saving. */
export function writeGitHubGrant(grant: GitHubCredentials) {
	return grants.write(grant);
}

export function disconnectGitHub() {
	return withGitHubGrantLock(async () => {
		await invalidateSignIn('github', authKV(store));
		await store.del('kv', key);
	});
}

export const githubInstallUrl = () =>
	`https://github.com/apps/${encodeURIComponent(SYNC_CONFIG.githubAppSlug)}/installations/new`;

let current: { grant: string; token: ReturnType<typeof githubTokenSource> } | undefined;

/** Read the shared sign-in without exposing its token to the Studio. */
export async function githubSession() {
	const saved = await grants.read();
	if (!saved) return undefined;
	if (current?.grant !== saved.grant)
		current = { grant: saved.grant, token: githubTokenSource(saved.grant, grants) };
	return { accountId: saved.accountId, login: saved.login, token: current.token };
}

/** The team library this device syncs with, so an export can keep out of its folder. */
export async function connectedTeamLibrary() {
	const saved = await store.get<{ provider: string }>('kv', 'credentials');
	if (saved?.provider !== 'github') return undefined;
	const team = saved as TeamConnection;
	return { repo: team.repo, folder: folderOf(team) };
}
