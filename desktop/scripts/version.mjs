import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The desktop package version counts the commits that changed what the installer is built from, like the site's
// (app/version.ts), on its own line: the shell and companion update on their own cadence, and a commit that leaves the
// installer alone (tests, docs) must not offer every user an update. Only ever add to SHIPPED or remove from EXCLUDED:
// the other direction lowers the version, and the native updater installs only a higher one.
export const SHIPPED = ['desktop/**'];
export const EXCLUDED = ['desktop/test/**', 'desktop/**/*.md'];
export const pathspec = [
	...SHIPPED.map((path) => `:(top,glob)${path}`),
	...EXCLUDED.map((path) => `:(top,glob,exclude)${path}`)
];

/** The last commit before the first published desktop version (1.0.0 is the first counted commit after it). It may move
 *  only while no desktop version is published; after that, never change it. */
export const BASELINE = '65e3a8c2560b653f011554bede85f4941774ca3e';

/** The count of shipped commits since BASELINE as major.minor.patch, patch 0-99 and minor 0-9: 1 -> 1.0.0, 101 -> 1.1.0. */
export const formatDesktopVersion = (count) => {
	if (!Number.isSafeInteger(count) || count < 1) throw new Error('version: expected a positive commit count');
	const n = 999 + count;
	return `${Math.floor(n / 1000)}.${Math.floor(n / 100) % 10}.${n % 100}`;
};

export const repository = fileURLToPath(new URL('../../', import.meta.url));

/** The version of the desktop package built from `rev`. */
export function desktopVersion(cwd = repository, rev = 'HEAD', baseline = BASELINE) {
	const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
	// A shallow clone (actions/checkout's default) would count only the commits it has, so fail instead of shipping that.
	if (git('rev-parse', '--is-shallow-repository') !== 'false')
		throw new Error('version: full git history needed (actions/checkout fetch-depth: 0)');
	const commit = git('rev-parse', '--verify', '--end-of-options', rev + '^{commit}');
	try {
		git('merge-base', '--is-ancestor', baseline, commit);
	} catch {
		throw new Error(`version: ${rev} does not descend from the desktop version baseline ${baseline}`);
	}
	// --full-history and --no-merges, as for the site: whether a commit counts depends on that commit alone.
	const count = Number(
		git('rev-list', '--count', '--full-history', '--no-merges', `${baseline}..${commit}`, '--', ...pathspec)
	);
	if (!count) throw new Error('version: no desktop commit since the version baseline');
	return formatDesktopVersion(count);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(desktopVersion());
