import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { buildChanges, collectCommits, type Changes, type ReleaseCommit } from './changes.ts';
import { readJson, readSource, writeJson, type Index, type Source } from './data.ts';
import { git } from './git.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `ancestor` exists here and is reachable from `head`. */
export function reachable(cwd: string, ancestor: string, head: string) {
	const check = spawnSync('git', ['merge-base', '--is-ancestor', ancestor, head], {
		cwd,
		encoding: 'utf8'
	});
	if (check.status === 0) return true;
	// 1 means not an ancestor; 128 means the commit is not in this repository (history rewritten or not fetched).
	if (check.status === 1 || check.status === 128) return false;
	throw new Error(`Could not compare ${ancestor} with ${head}: ${check.error ?? check.stderr}`);
}

export type HistoryRepair = {
	version: string;
	source: Source;
	changes: Changes;
};

/**
 * A rewritten git history (for example to purge private data) gives every commit a new ID, while release tags are
 * rewritten along with it. Each listed release whose stored commit is no longer on `head` is rebuilt from the range
 * between its rewritten tags: the same commits must yield exactly the published change list, so only the IDs change
 * and no text or banner does. Anything that does not match stops the run instead of publishing the wrong range.
 */
export function planHistoryRepair(
	cwd: string,
	folder: string,
	index: Index,
	head: string,
	collect: (sha: string, previousSha?: string) => ReleaseCommit[] = (sha, previousSha) =>
		collectCommits(cwd, sha, previousSha)
): HistoryRepair[] {
	const repairs: HistoryRepair[] = [];
	let previous: string | undefined;
	// Oldest first, so each release's range starts at the repaired commit of the one before.
	for (const { version } of [...index.releases].reverse()) {
		const source = readSource(folder, version);
		const tag = tagCommit(cwd, version);
		if (!tag || !reachable(cwd, tag, head))
			throw new Error(
				`Tag v${version} is missing or not on main. After a history rewrite, rewrite and force-push the release tags too (git filter-repo does this by default).`
			);
		// The first release covers everything up to its tag and records the root commit as its start.
		const start = previous;
		const base = start ?? git(cwd, 'rev-list', '--max-parents=0', tag).split('\n')[0];
		previous = tag;
		if (source.sha === tag && source.previousSha === base) continue;
		const stored = readJson<Changes>(join(folder, version, 'changes.json'));
		const commits = collect(tag, start);
		const changes = buildChanges(commits);
		const text = (value: Changes) => ({
			total: value.total,
			groups: value.groups.map(({ kind, items }) => ({
				kind,
				items: items.map((item) => item.text)
			}))
		});
		if (commits.length !== source.commits.length || !same(text(changes), text(stored)))
			throw new Error(
				`v${version} no longer matches its published changes after the history rewrite. Check releases/reverts.json and the rewritten tags.`
			);
		const ids = new Map(source.commits.map((old, position) => [old, commits[position].sha]));
		const renamed = (old: string) => {
			const matches = source.commits.filter((sha) => sha.startsWith(old));
			if (matches.length !== 1)
				throw new Error(`v${version} cites commit ${old}, which is not in its range`);
			const sha = ids.get(matches[0])!;
			return sha.slice(0, Math.max(old.length, 7));
		};
		repairs.push({
			version,
			changes,
			source: {
				...source,
				sha: tag,
				previousSha: base,
				commits: commits.map((commit) => commit.sha),
				notes: {
					...source.notes,
					highlights: source.notes.highlights.map((entry) => ({
						...entry,
						commits: entry.commits.map(renamed)
					})),
					fixes: source.notes.fixes.map((entry) => ({
						...entry,
						commits: entry.commits.map(renamed)
					}))
				}
			}
		});
	}
	return repairs;
}

export function writeHistoryRepair(folder: string, repairs: HistoryRepair[]) {
	for (const { version, source, changes } of repairs) {
		writeJson(join(folder, version, 'source.json'), source);
		writeJson(join(folder, version, 'changes.json'), changes);
	}
}

function tagCommit(cwd: string, version: string) {
	const result = spawnSync(
		'git',
		['rev-parse', '--verify', '--quiet', `refs/tags/v${version}^{commit}`],
		{
			cwd,
			encoding: 'utf8'
		}
	);
	return result.status === 0 ? result.stdout.trim() : undefined;
}
