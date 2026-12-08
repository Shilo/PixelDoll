import { execFileSync } from 'node:child_process';
import {
	closeSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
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

const lockEntry =
	/("node_modules\/pixiful": \{\s*"version": "[^"]*",\s*"resolved": "git\+(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)Shilo\/pixiful\.git#)([^"]+)(",)(\s*"integrity": "[^"]*",)?/;

/** The committed lock follows Pixiful main by name; only an install pins it, and only while npm ci runs. */
export function setPixifulLockRef(text: string, ref: string): string {
	if (!lockEntry.test(text))
		throw new Error('The Pixiful lock entry must resolve to Shilo/pixiful.');
	return text.replace(
		lockEntry,
		(_, head: string, _ref: string, tail: string) => head + ref + tail
	);
}

export function readPixifulLockRef(text: string): string | undefined {
	return lockEntry.exec(text)?.[2];
}

function writePixifulLockRef(ref: string) {
	const text = readFileSync(lockfile, 'utf8');
	const next = setPixifulLockRef(text, ref);
	if (next !== text) writeFileSync(lockfile, next);
}

/** The exact commit npm installed, recorded in node_modules/.package-lock.json during the pinned npm ci. */
export function readPixifulCommit(path: string): string {
	const ref = readPixifulLockRef(readFileSync(path, 'utf8'));
	if (!ref || !shaPattern.test(ref))
		throw new Error(
			'The installed Pixiful lock must resolve to an exact Shilo/pixiful source commit.'
		);
	return ref;
}

function mainCommit(): string {
	const pinned = process.env.PIXIFUL_COMMIT;
	if (pinned) {
		if (!shaPattern.test(pinned)) throw new Error('PIXIFUL_COMMIT must be a full commit SHA.');
		return pinned;
	}
	const [commit, ref] = execFileSync(
		'git',
		['ls-remote', '--exit-code', '--heads', upstream, 'refs/heads/main'],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
	)
		.trim()
		.split(/\s+/);
	if (!shaPattern.test(commit) || ref !== 'refs/heads/main')
		throw new Error('Could not resolve Pixiful main.');
	return commit;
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

class BusyDependencies extends Error {}

/**
 * A native binary under `modules` that another process has loaded, such as a dev server or test run from this checkout.
 * Windows refuses to delete those files, so npm ci would stop halfway and leave node_modules broken. Opening for
 * writing changes nothing on disk and fails the same way for a loaded binary.
 */
export function busyDependency(modules: string): string | undefined {
	if (!existsSync(modules)) return;
	for (const name of readdirSync(modules, { recursive: true, encoding: 'utf8' })) {
		if (!/\.(?:node|exe)$/i.test(name)) continue;
		const path = join(modules, name);
		try {
			closeSync(openSync(path, 'r+'));
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return path;
			if (code !== 'ENOENT' && code !== 'EISDIR') throw error;
		}
	}
}

function install(commit: string, version: string) {
	const npm = process.env.npm_execpath;
	if (!npm) throw new Error('Use npm run pixiful:install to install the stamped Pixiful package.');
	const busy = busyDependency(join(app, 'node_modules'));
	if (busy)
		throw new BusyDependencies(
			`Pixiful ${version} at ${commit} needs a fresh install, but another process is using ${busy}. ` +
				'Stop the dev servers and test runs that use this checkout, then run npm run pixiful:install.'
		);
	console.log(`Installing dependencies with Pixiful ${version} at ${commit}`);
	writePixifulLockRef(commit);
	try {
		execFileSync(process.execPath, [npm, 'ci'], {
			cwd: app,
			stdio: 'inherit',
			env: { ...process.env, PIXIFUL_RELEASE_VERSION: version }
		});
	} finally {
		writePixifulLockRef('main');
	}
}

if (import.meta.main) {
	const [operation, sha] = process.argv.slice(2);
	if (operation === 'resolve') {
		console.log(await sourceVersion(sha));
	} else if (operation === 'ensure' || operation === 'install') {
		// npm writes the commit it resolved into the lock; PixelDoll always follows main instead.
		writePixifulLockRef('main');
		let commit: string;
		try {
			commit = mainCommit();
		} catch (error) {
			if (operation === 'install') throw error;
			const installed = existsSync(installedLock) && readPixifulCommit(installedLock);
			const running = installed && (await installedVersion(installed));
			if (!running) throw error;
			// Offline development keeps the stamped build already installed.
			console.warn(
				`Could not reach Pixiful main; using installed ${running} at ${installed}: ${error}`
			);
			process.exit(0);
		}
		const version = await sourceVersion(commit);
		if (operation === 'install' || (await installedVersion(commit)) !== version) {
			try {
				install(commit, version);
			} catch (error) {
				// A running server keeps working on the build it loaded, so starting beside it can too.
				if (
					operation === 'install' ||
					!(error instanceof BusyDependencies) ||
					!existsSync(join(app, 'node_modules', 'pixiful', 'dist', 'index.js'))
				)
					throw error;
				console.warn(`Keeping the installed Pixiful build. ${error.message}`);
				process.exit(0);
			}
			if ((await installedVersion(commit, true)) !== version)
				throw new Error(`Installed Pixiful does not match ${version} at ${commit}.`);
		}
	} else {
		throw new Error('Expected resolve <sha>, ensure, or install.');
	}
}
