// The repository folder a GitHub team library lives in. Chosen once at setup and fixed for the connection, so it is part
// of the destination's identity. Kept separate from the provider so startup code can read it without the GitHub API.
import type { GitHubRepository } from './providers/github-api.ts';

/** Every connection saved before the folder was configurable uses this folder. */
export const TEAM_FOLDER = 'pixeldoll-sync';
/** The format marker that makes a folder a team library. */
export const TEAM_MARKER = 'pixeldoll-sync.json';

/** A saved team library connection (IndexedDB "pixeldoll-sync", kv "credentials"). */
export interface TeamConnection {
	provider: 'github';
	accountId: string;
	repo: GitHubRepository;
	writes: boolean;
	/** Absent in connections saved before the folder was configurable: those use TEAM_FOLDER. */
	folder?: string;
}

export const folderOf = (team: TeamConnection) => team.folder ?? TEAM_FOLDER;

/** A folder path normalized without leading or trailing slashes, or undefined when it is not one a library may use. */
export function parseTeamFolder(input: string): string | undefined {
	const folder = input.trim().replace(/^\/+|\/+$/g, '');
	const parts = folder.split('/');
	if (
		!folder ||
		folder.length > 200 ||
		parts[0].toLowerCase() === '.github' ||
		parts.some(
			(part) =>
				!/^[A-Za-z0-9._-]+$/.test(part) ||
				part === '.' ||
				part === '..' ||
				part.toLowerCase() === '.git'
		)
	)
		return undefined;
	return folder;
}

/** Whether two repository folders are the same or one contains the other. Case-insensitive, like many checkouts. */
export function foldersOverlap(a: string, b: string) {
	const [x, y] = [a.toLowerCase(), b.toLowerCase()];
	return x === y || x.startsWith(y + '/') || y.startsWith(x + '/');
}
