import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { preview } from '../../app/node_modules/vite/dist/node/index.js';

const app = fileURLToPath(new URL('../../app/', import.meta.url));
const packages = fileURLToPath(new URL('../target/updater/', import.meta.url));
const platform = process.arch === 'arm64' ? 'macos-aarch64' : 'macos-x86_64';
const architecture = platform.slice('macos-'.length);
const handoff = process.env.PIXELDOLL_UPDATER_HANDOFF;

async function until(label, check, timeout = 40_000) {
	const deadline = Date.now() + timeout;
	do {
		const value = await check();
		if (value) return value;
		await delay(200);
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for ${label}.`);
}

function browserProbe() {
	const tauri = window.__TAURI__;
	const report = (entry) => fetch('/__report', { method: 'POST', body: JSON.stringify(entry) });
	window.__TAURI__ = { ...tauri, core: {
		...tauri.core,
		invoke: async (command, args) => {
			if (command === 'desktop_native_update' && args?.rendererReady) await report({ rendererReady: true });
			if (command === 'desktop_restart_to_update' && args?.declined) await report({ declined: true });
			return tauri.core.invoke(command, args);
		}
	} };
	const ready = async () => {
		const invoke = window.__TAURI__?.core?.invoke;
		if (!invoke) return;
		const build = await invoke('desktop_build');
		if (!build.nativeUpdater) throw new Error('The signed Mac updater is unavailable.');
		const key = 'pixeldoll.native-update-qualification';
		if (build.version === '0.0.91') localStorage.setItem(key, 'kept');
		await fetch('/__report', {
			method: 'POST', body: JSON.stringify({ version: build.version, profile: localStorage.getItem(key) })
		});
		setInterval(async () => {
			try {
				const command = await fetch('/__command', { cache: 'no-store' }).then((response) => response.text());
				if (!command) return;
				if (command === 'restart') await invoke('desktop_authorize_update_restart');
				else await invoke('desktop_native_update', { retry: false, fixtureHandoff: command });
			} catch (error) { console.error(error); }
		}, 200);
		let lastStatus;
		let companionNotice = false;
		const watch = setInterval(async () => {
			const notice = document.body.textContent.includes('Close connected AI apps and try again.');
			if (notice !== companionNotice) {
				companionNotice = notice;
				await fetch('/__report', { method: 'POST', body: JSON.stringify({ companionNotice }) });
			}
			const status = (await invoke('desktop_native_update', { retry: false })).kind;
			if (status === lastStatus) return;
			lastStatus = status;
			await fetch('/__report', { method: 'POST', body: JSON.stringify({ status }) });
			if (status === 'current' && build.version === '0.0.92') clearInterval(watch);
		}, 200);
	};
	addEventListener('load', () => void ready().catch((error) => {
		void fetch('/__report', { method: 'POST', body: JSON.stringify({ error: String(error) }) });
	}));
}

test('signed Mac update replaces the app bundle and keeps the hosted Studio profile', { timeout: 160_000 }, async (t) => {
	assert.equal(process.platform, 'darwin');
	assert.equal(process.env.GITHUB_ACTIONS, 'true');
	assert.equal(process.env.GITHUB_REPOSITORY, 'Shilo/pixeldoll-desktop-release-test');
	assert(['restart', 'quit', 'deferred'].includes(handoff));
	const root = await realpath(process.env.PIXELDOLL_UPDATER_TEST_ROOT);
	assert.match(root, /^\/private\/tmp\/pd-mac-updater\./);
	const archive = (version) => join(packages, `PixelDoll_${version}_${architecture}.app.tar.gz`);
	const next = await readFile(archive('0.0.92'));
	const signature = (await readFile(archive('0.0.92') + '.sig', 'utf8')).trim();
	execFileSync('tar', ['-xzf', archive('0.0.91'), '-C', root]);
	const [name] = (await readdir(root)).filter((file) => file.endsWith('.app'));
	assert(name);
	const bundle = join(root, name);
	const shell = join(bundle, 'Contents/MacOS/pixeldoll');
	const companion = join(bundle, 'Contents/MacOS/pixeldoll-mcp');
	const oldCompanion = await readFile(companion);
	const version = () => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
	assert.equal(version(), '0.0.91');
	let unavailable = false;
	const feed = createServer({
		cert: await readFile(join(root, 'localhost.pem')),
		key: await readFile(join(root, 'localhost.key'))
	}, (request, response) => {
		if (request.url === '/desktop.json') {
			if (unavailable) return response.writeHead(503).end();
			return response.end(JSON.stringify({ schema: 1, platforms: {
				[platform]: { version: '0.0.92', url: 'https://127.0.0.1:43179/update.app.tar.gz', signature }
			} }));
		}
		if (request.url === '/update.app.tar.gz') return response.end(next);
		response.writeHead(404).end();
	});
	feed.listen(43179, '127.0.0.1');
	await once(feed, 'listening');
	t.after(() => { feed.closeAllConnections(); feed.close(); });
	const reports = [];
	const requests = [];
	t.after(async () => {
		t.diagnostic(JSON.stringify({ reports, requests }));
		const processes = spawnSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' });
		const fixtureProcesses = processes.stdout?.split('\n').filter((line) => line.includes(root));
		if (fixtureProcesses?.length) t.diagnostic(fixtureProcesses.join('\n'));
		const log = await readFile(join(root, 'launch.stderr'), 'utf8').catch(() => undefined);
		if (log) t.diagnostic(log);
	});
	let command = '';
	const html = (await readFile(join(app, 'dist/index.html'), 'utf8'))
		.replace('</head>', '<script src="/__probe.js"></script></head>');
	const pages = await preview({ root: app, configFile: false, preview: { host: '127.0.0.1', port: 4173, strictPort: true }, plugins: [{
		name: 'mac-updater-fixture',
		configurePreviewServer(server) {
			server.middlewares.use((request, response, next) => {
				const path = request.url?.split('?')[0];
				if (path === '/' || path === '/index.html') {
					requests.push(request.url);
					return response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html);
				}
				// This fixture injects a probe into the document, so the Pages worker's index hash does not match.
				if (path === '/sw.js') return response.writeHead(404).end();
				if (path === '/__probe.js') return response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(`(${browserProbe.toString()})();`);
				if (path === '/__command') {
					response.end(command);
					command = '';
					return;
				}
				if (path !== '/__report') return next();
				let body = '';
				request.on('data', (chunk) => { body += chunk; });
				request.on('end', () => { reports.push(JSON.parse(body)); response.writeHead(204).end(); });
			});
		}
	}] });
	t.after(async () => { pages.httpServer.closeAllConnections(); await pages.close(); });
	const fixtureEnv = { PIXELDOLL_DESKTOP_TEST_ROOT: root, PIXELDOLL_DESKTOP_TEST_LIVE_URL: 'http://127.0.0.1:4173/' };
	const env = { ...process.env, ...fixtureEnv };
	const original = spawn(shell, { env, stdio: ['ignore', 'ignore', 'inherit'] });
	t.after(() => { spawnSync('/usr/bin/pkill', ['-f', `^${shell}$`], { stdio: 'ignore' }); });
	const report = (match) => {
		const failure = reports.find(({ error }) => error);
		if (failure) throw new Error(failure.error);
		return reports.find(match);
	};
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
		command = 'restart';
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
	unavailable = handoff === 'deferred';
	command = handoff === 'restart' ? 'restart' : 'quit';
	await until('old process to exit', () => original.exitCode !== null);
	assert.equal(original.exitCode, 0);
	if (handoff !== 'deferred') {
		assert.equal(version(), '0.0.92');
		assert(!execFileSync('xattr', ['-r', bundle], { encoding: 'utf8' }).includes('com.apple.quarantine'));
	}
	if (handoff === 'deferred') {
		assert.equal(await readFile(join(root, 'native-update.deferred'), 'utf8'), '0.0.92');
		assert.equal(version(), '0.0.91');
		unavailable = false;
		spawn(shell, { env, stdio: ['ignore', 'ignore', 'inherit'] });
	} else if (handoff === 'quit') {
		assert.equal(report(({ version }) => version === '0.0.92'), undefined);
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
