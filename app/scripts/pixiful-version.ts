import { execFileSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const upstream = 'https://github.com/Shilo/pixiful.git';
const shaPattern = /^[0-9a-f]{40}$/;
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const app = resolve(import.meta.dirname, '..');
const lockfile = join(app, 'package-lock.json');
const installedLock = join(app, 'node_modules', '.package-lock.json');
const cache = resolve(
	process.env.PIXIFUL_VERSION_CACHE ??
		join(
			process.env.LOCALAPPDATA ?? process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'),
			'pixeldoll',
			'pixiful-versions-v1'
		)
);

export function readPixifulCommit(path: string): string {
	const lock = JSON.parse(readFileSync(path, 'utf8'));
	const resolved = lock.packages?.['node_modules/pixiful']?.resolved;
	const match =
		typeof resolved === 'string' &&
		/^git\+(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)Shilo\/pixiful\.git#([0-9a-f]{40})$/.exec(
			resolved
		);
	if (!match)
		throw new Error('The Pixiful lock must resolve to an exact Shilo/pixiful source commit.');
	return match[1];
}

async function countVersion(commit: string): Promise<string> {
	const temp = resolve(tmpdir());
	const work = mkdtempSync(join(temp, 'pixeldoll-pixiful-history-'));
	const git = (...args: string[]) =>
		execFileSync('git', args, {
			cwd: work,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'inherit']
		});
	try {
		git('init', '--quiet');
		git('remote', 'add', 'origin', upstream);
		git('config', 'remote.origin.promisor', 'true');
		git('config', 'remote.origin.partialclonefilter', 'blob:none');
		git('fetch', '--quiet', '--no-tags', '--filter=blob:none', 'origin', commit);
		const script = join(work, 'release-plan.mjs');
		writeFileSync(script, git('show', `${commit}:scripts/release-plan.mjs`));
		const calculator = await import(pathToFileURL(script).href);
		const counted = calculator.countVersion(work, commit);
		if (counted.commit !== commit || !versionPattern.test(counted.version))
			throw new Error('Pixiful did not return a numeric version for the requested commit.');
		return counted.version;
	} finally {
		if (dirname(work) === temp) rmSync(work, { recursive: true, force: true });
	}
}

async function sourceVersion(commit: string): Promise<string> {
	if (!shaPattern.test(commit)) throw new Error('A full Pixiful commit SHA is required.');
	const path = join(cache, `${commit}.json`);
	let saved: { commit?: unknown; version?: unknown } | undefined;
	try {
		saved = JSON.parse(readFileSync(path, 'utf8'));
	} catch (error) {
		if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT')
			console.warn(`Recalculating Pixiful version after a cache read failed: ${error}`);
	}
	const requested = process.env.PIXIFUL_RELEASE_VERSION;
	if (requested && (!versionPattern.test(requested) || process.env.PIXIFUL_COMMIT !== commit))
		throw new Error('The CI version stamp must be numeric and match the Pixiful lock commit.');
	if (
		saved?.commit === commit &&
		typeof saved.version === 'string' &&
		versionPattern.test(saved.version)
	) {
		if (requested && requested !== saved.version)
			throw new Error('Pixiful cached version disagrees with the CI version stamp.');
		return saved.version;
	}
	const version = requested ?? (await countVersion(commit));
	mkdirSync(cache, { recursive: true });
	const staging = `${path}.${randomUUID()}.tmp`;
	writeFileSync(staging, JSON.stringify({ commit, version }));
	renameSync(staging, path);
	return version;
}

async function installedVersion(commit: string, fresh = false): Promise<string | undefined> {
	if (!existsSync(join(app, 'node_modules', 'pixiful', 'dist', 'index.js'))) return;
	try {
		if (readPixifulCommit(installedLock) !== commit) return;
		if (!fresh) return (await import('pixiful/version')).pixifulVersion;
		// npm replaced the files, but the current process can still have the old module cached.
		return execFileSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				'import { pixifulVersion } from "pixiful/version"; process.stdout.write(pixifulVersion);'
			],
			{ cwd: app, encoding: 'utf8' }
		);
	} catch (error) {
		console.warn(`Could not verify the installed Pixiful build: ${error}`);
	}
}

if (import.meta.main) {
	const [operation, sha] = process.argv.slice(2);
	if (operation === 'resolve') {
		console.log(await sourceVersion(sha));
	} else if (operation === 'ensure' || operation === 'install') {
		const commit = readPixifulCommit(lockfile);
		const version = await sourceVersion(commit);
		if (operation === 'install' || (await installedVersion(commit)) !== version) {
			const npm = process.env.npm_execpath;
			if (!npm)
				throw new Error('Use npm run pixiful:install to install the stamped Pixiful package.');
			console.log(`Installing dependencies with Pixiful ${version} at ${commit}`);
			execFileSync(process.execPath, [npm, 'ci'], {
				cwd: app,
				stdio: 'inherit',
				env: { ...process.env, PIXIFUL_RELEASE_VERSION: version }
			});
			if ((await installedVersion(commit, true)) !== version)
				throw new Error(`Installed Pixiful does not match ${version} at ${commit}.`);
		}
	} else {
		throw new Error('Expected resolve <sha>, ensure, or install.');
	}
}
