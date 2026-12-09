import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
	PLATFORM,
	assetsOf,
	compareVersions,
	decide,
	feedWith,
	parseSums,
	releaseBody
} from '../scripts/desktop-release.mjs';
import { repository } from '../scripts/version.mjs';

const published = (version) => ({ assets: assetsOf(version) });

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

test('the feed entry points at the published installer and keeps other platforms', () => {
	const mac = { version: '0.9.0', tag: 'desktop-v0.9.0', url: 'u', signature: 's' };
	const feed = feedWith({ schema: 1, platforms: { 'macos-aarch64': mac } }, {
		version: '1.0.1', installer: 'PixelDoll_1.0.1_x64-setup.exe', signature: 'sig', repository: 'Shilo/PixelDoll'
	});
	assert.deepEqual(feed, {
		schema: 1,
		platforms: {
			'macos-aarch64': mac,
			[PLATFORM]: {
				version: '1.0.1',
				tag: 'desktop-v1.0.1',
				url: 'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.0.1/PixelDoll_1.0.1_x64-setup.exe',
				signature: 'sig'
			}
		}
	});
	assert.equal(feedWith(undefined, { version: '1.0.0', installer: 'i', signature: 's', repository: 'r' }).schema, 1);
	assert.throws(() => feedWith({ schema: 2 }, { version: '1.0.0' }), /schema/);
});

test('SHA256SUMS parses strictly', () => {
	const digest = 'a'.repeat(64);
	assert.equal(parseSums(`${digest}  PixelDoll_1.0.0_x64-setup.exe\n`).get('PixelDoll_1.0.0_x64-setup.exe'), digest);
	assert.throws(() => parseSums(`${digest} one-space.exe\n`));
});

test('the release body names the installer and the SmartScreen step', () => {
	const body = releaseBody('1.0.0');
	assert.match(body, /PixelDoll_1\.0\.0_x64-setup\.exe/);
	assert.match(body, /More info/);
});

test('the workflow signs only after qualification and the updater pass, and publishes only from main', () => {
	const workflow = readFileSync(join(repository, '.github/workflows/desktop-release.yml'), 'utf8');
	const jobs = workflow.slice(workflow.indexOf('\njobs:'));
	const release = jobs.slice(jobs.indexOf('\n  release:'));
	assert.match(release, /needs: \[decide, package, qualify, updater\]/);
	assert.match(release, /needs\.qualify\.result == 'success'/);
	assert.match(release, /needs\.updater\.result == 'success'/);
	assert.match(jobs, /\n {2}updater:\n(?: {4}.*\n)*? {4}uses: \.\/\.github\/workflows\/desktop-updater-qualification\.yml\n/);
	// The updater's disposable key never meets the release key.
	const updater = readFileSync(join(repository, '.github/workflows/desktop-updater-qualification.yml'), 'utf8');
	assert.match(updater, /\n {2}workflow_call:\n/);
	assert.doesNotMatch(updater, /environment:|secrets\./);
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
