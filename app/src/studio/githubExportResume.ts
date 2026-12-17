// Export's GitHub commit survives the GitHub sign-in redirect: its choices wait in this tab's session storage, and the
// page the sign-in returns to reopens Export with them. Nothing is committed until the user reviews and confirms again.
import { returnedFromSignIn } from '../lib/sync/connection.ts';
import { EXPORT_ENGINES, type Engine } from '../lib/store/manifest.ts';

const KEY = 'pixeldoll.githubExport';
const MAX_AGE_MS = 30 * 60_000;

export interface GitHubExportChoices {
	character: string;
	/** Export's own choices that change the files. */
	includeEditable: boolean;
	engine: Engine;
	walk?: string;
	/** The destination as far as it was chosen. */
	repo?: number;
	branch?: string;
	folder?: string;
}

export function rememberGitHubExport(choices: GitHubExportChoices) {
	try {
		sessionStorage.setItem(KEY, JSON.stringify({ ...choices, at: Date.now() }));
	} catch {
		// Storage blocked: after signing in, the user starts Export again.
	}
}

let pending: GitHubExportChoices | undefined | null = null;

/** The choices saved before the GitHub sign-in this page returned from. Read once per page. */
export function pendingGitHubExport(): GitHubExportChoices | undefined {
	if (pending !== null) return pending;
	pending = undefined;
	let saved: (GitHubExportChoices & { at?: unknown }) | null = null;
	try {
		saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
		sessionStorage.removeItem(KEY);
	} catch {
		// Storage blocked or unreadable: nothing to resume.
	}
	if (
		returnedFromSignIn &&
		typeof saved?.character === 'string' &&
		EXPORT_ENGINES.includes(saved.engine) &&
		typeof saved.at === 'number' &&
		Date.now() - saved.at < MAX_AGE_MS
	)
		pending = saved;
	return pending;
}

/** Export takes the choices for its character, once. */
export function takeGitHubExport(character: string) {
	const choices = pendingGitHubExport();
	if (choices?.character !== character) return undefined;
	pending = undefined;
	return choices;
}
