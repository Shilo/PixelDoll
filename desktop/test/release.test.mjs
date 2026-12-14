import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
	FEED_KEYS,
	PLATFORMS,
	assetsOf,
	compareVersions,
	decide,
	downloadsOf,
	feedWith,
	offeredVersion,
	packagesFor,
	parseSums,
	releaseBody
} from '../scripts/desktop-release.mjs';
import { repository } from '../scripts/version.mjs';

const published = (version) => ({ assets: assetsOf(version) });
const digest = (name) => createHash('sha256').update(name).digest('hex');
function writeFiles(directory, files) {
	mkdirSync(directory, { recursive: true });
	for (const file of files) writeFileSync(join(directory, file), file);
}

test('a run builds only a version the feed does not offer, and resumes from what is published and served', () => {
	assert.equal(decide({ version: '1.0.0' }).action, 'build');
	assert.equal(decide({ version: '1.0.1', feedVersion: '1.0.0', liveVersion: '1.0.0' }).action, 'build');
	assert.equal(decide({ version: '1.0.0', feedVersion: '1.0.0', liveVersion: '1.0.0' }).action, 'none');
	assert.equal(decide({ version: '1.0.0', feedVersion: '1.1.0', liveVersion: '1.1.0' }).action, 'none', 'Never offer a lower version.');
	// The feed commit landed but its deploy did not: only deploy.
	assert.equal(decide({ version: '1.0.1', feedVersion: '1.0.1', liveVersion: '1.0.0' }).action, 'deploy');
	assert.equal(decide({ version: '1.0.0', feedVersion: '1.0.0' }).action, 'deploy', 'The site serves no feed yet.');
	// Published, feed behind: only the feed is left, whatever the site serves.
	assert.equal(decide({ version: '1.0.1', feedVersion: '1.0.0', liveVersion: '1.0.0', release: published('1.0.1') }).action, 'feed');
	// A published release without its assets cannot be repaired by replacing bytes.
	assert.throws(() => decide({ version: '1.0.1', release: { assets: [] } }), /published without/);
});

test('versions compare numerically', () => {
	assert.ok(compareVersions('1.0.10', '1.0.9') > 0);
	assert.ok(compareVersions('1.1.0', '1.0.99') > 0);
	assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('a release holds every platform: downloads, update payloads with signatures, and the checksums', () => {
	assert.deepEqual(downloadsOf('1.0.0'), [
		'PixelDoll_1.0.0_x64-setup.exe', 'PixelDoll_1.0.0_universal.dmg', 'PixelDoll_1.0.0_amd64.deb'
	]);
	assert.deepEqual([...assetsOf('1.0.0')].sort(), [
		'PixelDoll_1.0.0_amd64.deb', 'PixelDoll_1.0.0_amd64.deb.sig',
		'PixelDoll_1.0.0_universal.app.tar.gz', 'PixelDoll_1.0.0_universal.app.tar.gz.sig', 'PixelDoll_1.0.0_universal.dmg',
		'PixelDoll_1.0.0_x64-setup.exe', 'PixelDoll_1.0.0_x64-setup.exe.sig', 'SHA256SUMS'
	]);
	// The keys each shell reads (desktop/src-tauri/src/native_update.rs platform_target) and the site lists.
	assert.deepEqual(FEED_KEYS, ['windows-x86_64', 'macos-aarch64', 'macos-x86_64', 'linux-x86_64']);
	const site = readFileSync(join(repository, 'app/src/lib/desktopReleases.ts'), 'utf8');
	for (const key of FEED_KEYS) assert.match(site, new RegExp(`'${key}'`));
});

test('a version counts as offered only when every platform offers it', () => {
	const entry = (version) => ({ version });
	const all = (version) => ({ schema: 1, platforms: Object.fromEntries(FEED_KEYS.map((key) => [key, entry(version)])) });
	assert.equal(offeredVersion(all('1.0.2')), '1.0.2');
	assert.equal(offeredVersion(undefined), undefined);
	assert.equal(offeredVersion({ schema: 1, platforms: { 'windows-x86_64': entry('1.0.2') } }), undefined);
	const mixed = all('1.0.3');
	mixed.platforms['linux-x86_64'] = entry('1.0.1');
	assert.equal(offeredVersion(mixed), '1.0.1', 'The lowest platform decides.');
});

test('the feed points every platform at its published update payload and keeps other entries', () => {
	const other = { version: '0.9.0', tag: 'desktop-v0.9.0', url: 'u', signature: 's' };
	const signatures = Object.fromEntries(PLATFORMS.map(({ installer }) => [installer('1.0.1'), `sig:${installer('1.0.1')}`]));
	const feed = feedWith({ schema: 1, platforms: { 'other-platform': other } }, {
		version: '1.0.1', signatures, repository: 'Shilo/PixelDoll'
	});
	const asset = (name) => `https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.0.1/${name}`;
	const at = (name, download = name) => ({
		version: '1.0.1',
		tag: 'desktop-v1.0.1',
		url: asset(name),
		download: asset(download),
		signature: `sig:${name}`
	});
	assert.deepEqual(feed, {
		schema: 1,
		platforms: {
			'other-platform': other,
			'windows-x86_64': at('PixelDoll_1.0.1_x64-setup.exe'),
			'macos-aarch64': at('PixelDoll_1.0.1_universal.app.tar.gz', 'PixelDoll_1.0.1_universal.dmg'),
			'macos-x86_64': at('PixelDoll_1.0.1_universal.app.tar.gz', 'PixelDoll_1.0.1_universal.dmg'),
			'linux-x86_64': at('PixelDoll_1.0.1_amd64.deb')
		}
	});
	assert.throws(() => feedWith(undefined, { version: '1.0.1', signatures: {}, repository: 'r' }), /No updater signature/);
	assert.throws(() => feedWith(feed, { version: '1.0.0', signatures, repository: 'r' }), /roll it back/, 'An older rerun never lowers it.');
	assert.deepEqual(feedWith(feed, { version: '1.0.1', signatures, repository: 'Shilo/PixelDoll' }), feed, 'A rerun of the same release changes nothing.');
	assert.throws(() => feedWith({ schema: 2 }, { version: '1.0.0', signatures }), /schema/);
});

test('the draft takes each signed package only from the decided commit and version', () => {
	const root = mkdtempSync(join(tmpdir(), 'pixeldoll-release-'));
	try {
		const directories = PLATFORMS.map(({ feed, installer, download }, index) => {
			const directory = join(root, String(index));
			const files = [...new Set([installer('1.0.0'), download('1.0.0')])];
			writeFiles(directory, files);
			writeFileSync(join(directory, 'candidate.json'), JSON.stringify({
				schema: 1, version: '1.0.0', sha: 'abc', platforms: feed, installer: installer('1.0.0'), download: download('1.0.0'),
				signature: 'sig', sha256: Object.fromEntries(files.map((file) => [file, digest(file)]))
			}));
			return directory;
		});
		const packages = packagesFor(directories, { version: '1.0.0', sha: 'abc' });
		assert.deepEqual(packages.map(({ installer }) => installer), PLATFORMS.map(({ installer }) => installer('1.0.0')));
		assert.throws(() => packagesFor(directories, { version: '1.0.1', sha: 'abc' }), /not 1\.0\.1/);
		assert.throws(() => packagesFor(directories, { version: '1.0.0', sha: 'def' }), /not def/);
		assert.throws(() => packagesFor([...directories].reverse(), { version: '1.0.0', sha: 'abc' }), /does not hold/);
		assert.throws(() => packagesFor(directories.slice(1), { version: '1.0.0', sha: 'abc' }), /Expected 3/);
		writeFileSync(join(directories[2], 'PixelDoll_1.0.0_amd64.deb'), 'changed');
		assert.throws(() => packagesFor(directories, { version: '1.0.0', sha: 'abc' }), /packaged digest/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('SHA256SUMS parses strictly', () => {
	const digest = 'a'.repeat(64);
	assert.equal(parseSums(`${digest}  PixelDoll_1.0.0_x64-setup.exe\n`).get('PixelDoll_1.0.0_x64-setup.exe'), digest);
	assert.throws(() => parseSums(`${digest} one-space.exe\n`));
});

test('the release body names each download and how to open it', () => {
	const body = releaseBody('1.0.0');
	for (const name of downloadsOf('1.0.0')) assert.ok(body.includes(name), name);
	assert.match(body, /More info/);
	assert.match(body, /Open Anyway/);
	assert.match(body, /sudo apt install/);
});

test('the workflow signs only after qualification and the updater pass, and publishes only from main', () => {
	const workflow = readFileSync(join(repository, '.github/workflows/desktop-release.yml'), 'utf8');
	const jobs = workflow.slice(workflow.indexOf('\njobs:'));
	const release = jobs.slice(jobs.indexOf('\n  release:'));
	assert.match(release, /needs: \[decide, package-windows, package-macos, package-linux, qualify, qualify-unix, updater, updater-unix\]/);
	for (const job of ['qualify', 'qualify-unix', 'updater', 'updater-unix'])
		assert.match(release, new RegExp(`needs\\.${job}\\.result == 'success'`));
	assert.match(jobs, /\n {2}updater:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/desktop-updater-qualification\.yml\n/);
	assert.match(jobs, /\n {2}updater-unix:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/desktop-updater-unix\.yml\n/);
	assert.match(jobs, /\n {2}qualify-unix:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/desktop-live-unix\.yml\n/);
	// The updater's disposable key never meets the release key.
	for (const file of ['desktop-updater-qualification.yml', 'desktop-updater-unix.yml', 'desktop-live-unix.yml']) {
		const called = readFileSync(join(repository, '.github/workflows', file), 'utf8');
		assert.match(called, /\n {2}workflow_call:\n/);
		assert.doesNotMatch(called, /environment:|secrets\./);
	}
	assert.match(release, /environment: desktop-release/);
	// The private key appears in the release job only.
	assert.equal(jobs.indexOf('TAURI_SIGNING_PRIVATE_KEY'), jobs.indexOf('TAURI_SIGNING_PRIVATE_KEY', jobs.indexOf('\n  release:')));
	assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
	// Half an hour after the notes release, on the same days.
	const notes = /cron: "(\d+) (\d+) \* \* ([\d,]+)"/.exec(readFileSync(join(repository, '.github/workflows/release.yml'), 'utf8'));
	const desktop = /cron: "(\d+) (\d+) \* \* ([\d,]+)"/.exec(workflow);
	assert.equal(Number(desktop[1]) + Number(desktop[2]) * 60 - (Number(notes[1]) + Number(notes[2]) * 60), 30);
	assert.equal(desktop[3], notes[3]);
});

test('the committed updater key is a minisign public key', () => {
	const key = readFileSync(join(repository, 'desktop/updater.pub'), 'utf8').trim();
	assert.match(Buffer.from(key, 'base64').toString(), /^untrusted comment: minisign public key: [0-9A-F]{16}\n/);
});
