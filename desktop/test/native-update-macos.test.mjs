import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixtureEnv as fixtureEnvOf, hostedStudio, refusesUnverifiedUpdates, until, updateFeed } from './native-update-fixture.mjs';

const packages = fileURLToPath(new URL('../target/updater/', import.meta.url));
// One universal app serves both Mac feed entries; each runner reads the entry for its own architecture.
const platform = process.arch === 'arm64' ? 'macos-aarch64' : 'macos-x86_64';
const handoff = process.env.PIXELDOLL_UPDATER_HANDOFF;

test('signed Mac update replaces the app bundle and keeps the hosted Studio profile', { timeout: 160_000 }, async (t) => {
	assert.equal(process.platform, 'darwin');
	assert.equal(process.env.GITHUB_ACTIONS, 'true');
	assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Runs only on a GitHub-hosted runner.');
	assert.equal(process.env.GITHUB_REPOSITORY, 'Shilo/PixelDoll');
	assert(['restart', 'quit', 'deferred'].includes(handoff));
	const root = await realpath(process.env.PIXELDOLL_UPDATER_TEST_ROOT);
	assert.match(root, /^\/private\/tmp\/pd-mac-updater\./);
	const archive = (version) => join(packages, `PixelDoll_${version}_universal.app.tar.gz`);
	const next = await readFile(archive('0.0.92'));
	const signature = (await readFile(archive('0.0.92') + '.sig', 'utf8')).trim();
	execFileSync('tar', ['-xzf', archive('0.0.91'), '-C', root]);
	const [name] = (await readdir(root)).filter((file) => file.endsWith('.app'));
	assert(name);
	const bundle = join(root, name);
	const shell = join(bundle, 'Contents/MacOS/pixeldoll');
	const companion = join(bundle, 'Contents/MacOS/pixeldoll-mcp');
	const oldCompanion = await readFile(companion);
	// Both binaries run natively on Apple silicon and Intel.
	for (const binary of [shell, companion])
		assert.deepEqual(execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim().split(' ').sort(), ['arm64', 'x86_64']);
	const version = () => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
	assert.equal(version(), '0.0.91');
	const feed = await updateFeed(t, root, { platform, version: '0.0.93', signature, path: '/update.app.tar.gz', bytes: next });
	const pages = await hostedStudio(t);
	const { reports, requests, report } = pages;
	t.after(async () => {
		t.diagnostic(JSON.stringify({ reports, requests }));
		const processes = spawnSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' });
		const fixtureProcesses = processes.stdout?.split('\n').filter((line) => line.includes(root));
		if (fixtureProcesses?.length) t.diagnostic(fixtureProcesses.join('\n'));
		const log = await readFile(join(root, 'launch.stderr'), 'utf8').catch(() => undefined);
		if (log) t.diagnostic(log);
	});
	const fixtureEnv = fixtureEnvOf(root);
	const env = { ...process.env, ...fixtureEnv };
	const original = spawn(shell, { env, stdio: ['ignore', 'ignore', 'inherit'] });
	t.after(() => { spawnSync('/usr/bin/pkill', ['-f', `^${shell}$`], { stdio: 'ignore' }); });
	await refusesUnverifiedUpdates(pages, feed, { version: '0.0.92', bytes: next });
	await until('native staging', () => report(({ status }) => status === 'ready'));
	await until('the hosted renderer to finish loading saved work', () => report(({ rendererReady }) => rendererReady));
	assert.equal(version(), '0.0.91');
	if (handoff === 'restart') {
		const held = spawn(companion, { env, stdio: ['pipe', 'pipe', 'inherit'] });
		t.after(() => held.kill());
		// Initialize stdio to prove the companion acquired its shared install lease.
		const initialized = once(held.stdout, 'data');
		held.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
			protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Mac update fixture', version: '1' }
		} }) + '\n');
		await Promise.race([
			initialized,
			delay(10_000, undefined, { ref: false }).then(() => assert.fail('The fixture companion did not initialize.'))
		]);
		pages.command = 'restart';
		await until('an installed companion to block restart', () => report(({ companionNotice }) => companionNotice === true));
		assert.equal(original.exitCode, null);
		assert.equal(version(), '0.0.91');
		const exited = once(held, 'exit');
		held.stdin.end();
		await exited;
		await until('the companion notice to clear', () => report(({ companionNotice }) => companionNotice === false));
	}
	// Simulate an already-approved browser download without changing runner security settings.
	execFileSync('xattr', ['-w', 'com.apple.quarantine', '0081;00000000;PixelDollFixture;', bundle]);
	assert.match(execFileSync('xattr', ['-p', 'com.apple.quarantine', bundle], { encoding: 'utf8' }), /PixelDollFixture/);
	feed.unavailable = handoff === 'deferred';
	pages.command = handoff === 'restart' ? 'restart' : 'quit';
	await until('old process to exit', () => original.exitCode !== null);
	assert.equal(original.exitCode, 0);
	if (handoff !== 'deferred') {
		assert.equal(version(), '0.0.92');
		assert(!execFileSync('xattr', ['-r', bundle], { encoding: 'utf8' }).includes('com.apple.quarantine'));
	}
	if (handoff === 'deferred') {
		assert.equal(await readFile(join(root, 'native-update.deferred'), 'utf8'), '0.0.92');
		assert.equal(version(), '0.0.91');
		feed.unavailable = false;
		spawn(shell, { env, stdio: ['ignore', 'ignore', 'inherit'] });
	} else if (handoff === 'quit') {
		// Quitting installs without relaunching: past the relaunch helper's 10 s wait, nothing has opened the update.
		await delay(15_000);
		assert.equal(report(({ version }) => version === '0.0.92'), undefined);
		const running = execFileSync('/bin/ps', ['-axo', 'command='], { encoding: 'utf8' }).split('\n').map((line) => line.trim());
		assert(!running.some((command) => command === shell || command.startsWith(`${shell} `)), 'Quit relaunched PixelDoll.');
		execFileSync('/usr/bin/open', ['-n', '--stderr', join(root, 'launch.stderr'), ...Object.entries(fixtureEnv).flatMap(([key, value]) => ['--env', `${key}=${value}`]), bundle]);
	}
	const updated = await until('updated bundle to open hosted Studio', () => report(({ version }) => version === '0.0.92'));
	assert.equal(updated.profile, 'kept');
	assert.equal(version(), '0.0.92');
	assert(!(await readFile(companion)).equals(oldCompanion));
	execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
	assert(!execFileSync('xattr', ['-r', bundle], { encoding: 'utf8' }).includes('com.apple.quarantine'));
	t.diagnostic(`${handoff}: Mac app and companion updated, hosted Studio kept its profile, and the bundle has no quarantine attribute.`);
});
