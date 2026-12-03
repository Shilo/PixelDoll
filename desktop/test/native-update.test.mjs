import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { open, readFile } from 'node:fs/promises';
import { createServer as createTlsServer } from 'node:https';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = process.env.PIXELDOLL_UPDATER_TEST_ROOT;
const repository = process.env.GITHUB_REPOSITORY;
const handoff = process.env.PIXELDOLL_UPDATER_HANDOFF ?? 'restart';
const output = resolve(process.env.PIXELDOLL_UPDATER_OUTPUT ?? fileURLToPath(new URL('../target/updater', import.meta.url)));

async function until(label, read, timeout = 45_000) {
	const end = Date.now() + timeout;
	do {
		const value = await read();
		if (value) return value;
		await delay(150);
	} while (Date.now() < end);
	throw new Error(`Timed out waiting for ${label}.`);
}

async function listen(server, port = 0) {
	server.listen(port, '127.0.0.1');
	await once(server, 'listening');
	return server.address().port;
}

async function devtools(port, { exclude, settings = false } = {}) {
	const endpoint = `http://127.0.0.1:${port}/json/list`;
	const page = await until('the isolated Studio target', async () => {
		const response = await fetch(endpoint, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
		if (!response?.ok) return;
		return (await response.json()).find(
			(entry) => entry.type === 'page' && entry.url.startsWith('http://tauri.localhost/') &&
				entry.url.endsWith('/settings.html') === settings &&
				entry.webSocketDebuggerUrl && entry.webSocketDebuggerUrl !== exclude
		);
	});
	const url = new URL(page.webSocketDebuggerUrl);
	assert.equal(url.host, `127.0.0.1:${port}`);
	const requests = new Map();
	let sequence = 0;
	const socket = new WebSocket(url);
	await Promise.race([
		once(socket, 'open'),
		delay(5000, undefined, { ref: false }).then(() => { throw new Error('CDP socket did not open.'); })
	]);
	socket.addEventListener('message', ({ data }) => {
		const message = JSON.parse(data);
		requests.get(message.id)?.(message);
	});
	socket.addEventListener('close', () => {
		for (const receive of requests.values()) receive({ error: { message: 'CDP socket closed.' } });
	});
	async function evaluate(expression) {
		const id = ++sequence;
		const result = await new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				requests.delete(id);
				reject(new Error('CDP evaluation timed out.'));
			}, 10_000);
			requests.set(id, (message) => {
				clearTimeout(timer);
				requests.delete(id);
				if (message.error) reject(new Error(message.error.message));
				else resolve(message.result);
			});
			socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: {
				expression, awaitPromise: true, returnByValue: true
			} }));
		});
		if (result.exceptionDetails)
			throw new Error(result.result.description ?? result.result.value ?? result.exceptionDetails.text);
		return result.result.value;
	}
	return {
		url: page.webSocketDebuggerUrl,
		close: () => socket.close(),
		evaluate,
		invoke: (command, args = {}) => evaluate(
			`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`
		)
	};
}

test('signed NSIS upgrade stages quietly, refuses busy restart and relaunches with the same profile', { timeout: 180_000 }, async (t) => {
	assert.equal(repository, 'Shilo/pixeldoll-desktop-release-test');
	assert.equal(process.env.GITHUB_ACTIONS, 'true');
	assert(root?.startsWith(process.env.RUNNER_TEMP), 'Run from the private installer fixture.');
	const installPath = join(root, 'installed');
	const oldInstaller = join(output, 'PixelDoll_0.0.91_x64-setup.exe');
	const newInstaller = join(output, 'PixelDoll_0.0.92_x64-setup.exe');
	const installer = await readFile(newInstaller);
	const tampered = Buffer.from(installer);
	tampered[tampered.length - 1] ^= 1;
	const signature = (await readFile(newInstaller + '.sig', 'utf8')).trim();
	let offeredVersion = '0.0.93';
	let bytes = installer;
	let withdrawn = false;
	let unavailable = false;
	let manifests = 0;
	let downloads = 0;
	const tls = createTlsServer({
		cert: await readFile(join(root, 'localhost.pem')),
		key: await readFile(join(root, 'localhost.key'))
	}, (request, response) => {
		if (request.url === '/desktop.json') {
			manifests++;
			if (unavailable) {
				response.writeHead(503).end();
				return;
			}
			if (withdrawn) {
				response.writeHead(410).end();
				return;
			}
			response.setHeader('Content-Type', 'application/json');
			response.end(JSON.stringify({
				schema: 1,
				platforms: {
					'windows-x86_64': {
						version: offeredVersion, url: 'https://127.0.0.1:43179/setup.exe', signature
					},
					'linux-x86_64': { version: '0.0.92', tag: 'desktop-v0.0.92' }
				}
			}));
		} else if (request.url === '/setup.exe') {
			downloads++;
			response.end(bytes);
		} else {
			response.writeHead(404).end();
		}
	});
	const proxy = createServer((socket) => socket.destroy());
	const reserve = createServer();
	t.after(() => {
		tls.closeAllConnections();
		tls.close();
		proxy.close();
		reserve.close();
	});
	const [, proxyPort, debugPort] = await Promise.all([listen(tls, 43179), listen(proxy), listen(reserve)]);
	await new Promise((resolve) => reserve.close(resolve));
	const env = {
		...process.env,
		PIXELDOLL_DESKTOP_TEST_ROOT: root,
		PIXELDOLL_DESKTOP_TEST_WEBVIEW_PORTS: `${debugPort},${proxyPort}`
	};

	// NSIS expects /D= last and unquoted, even if the installation directory contains spaces.
	const setup = spawn(oldInstaller, ['/S', '/NS', `/D=${installPath}`], { windowsVerbatimArguments: true, env });
	assert.deepEqual(await once(setup, 'exit'), [0, null], 'the first version installed');
	const companionPath = join(installPath, 'pixeldoll-mcp.exe');
	const originalCompanion = await readFile(companionPath);
	const app = spawn(join(installPath, 'pixeldoll.exe'), { env, stdio: ['ignore', 'ignore', 'pipe'] });
	let diagnostics = '';
	app.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-4096); });
	t.after(() => {
		if (app.exitCode === null && !app.signalCode) app.kill();
		if (diagnostics) t.diagnostic(diagnostics.trim());
	});
	const studio = await devtools(debugPort);
	t.after(studio.close);
	const build = await until('desktop build metadata', () => studio.evaluate(
		"window.__TAURI__?.core.invoke('desktop_build')"
	));
	assert.equal(build.version, '0.0.91');
	assert.equal(build.nativeUpdater, true);
	assert.equal(build.testIsolation, true);
	const status = () => studio.invoke('desktop_native_update', { retry: false });
	const retry = () => studio.invoke('desktop_native_update', { retry: true });
	await until('the version-bound signature rejection', async () => (await status()).kind === 'failed');
	assert.equal(downloads, 1);

	offeredVersion = '0.0.92';
	bytes = tampered;
	assert.equal((await retry()).kind, 'checking');
	await until('the tampered installer rejection', async () => (await status()).kind === 'failed');
	assert.equal(downloads, 2);
	bytes = installer;
	assert.equal((await retry()).kind, 'checking');
	await until('the verified installer is staged', async () => (await status()).kind === 'ready');
	assert.equal(downloads, 3);
	assert.equal((await studio.invoke('desktop_build')).version, '0.0.91', 'staging leaves Studio running');
	assert((await readFile(join(root, 'native-update.stage'))).length > installer.length);
	const restart = () => studio.invoke('desktop_restart_to_update', { rendererGeneration: build.rendererGeneration });
	await assert.rejects(studio.invoke('desktop_authorize_update_restart'), /not allowed|denied/i);
	await studio.invoke('desktop_prepare_reload', { rendererGeneration: build.rendererGeneration, pending: true });
	await assert.rejects(restart(), /update_confirmation_required/, 'a hosted page cannot restart with its own fence');
	await studio.invoke('desktop_prepare_reload', { rendererGeneration: build.rendererGeneration, pending: false });
	await studio.evaluate(`localStorage.setItem('pixeldoll.native-update-qualification', 'kept')`);

	await studio.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', {
		key: ',', ctrlKey: true, cancelable: true
	}))`);
	await until('About in the Settings index', () => studio.evaluate(`(() => {
		const about = document.querySelector('[data-setting-section="about"]');
		if (!about) return false;
		about.click();
		return true;
	})()`));
	async function clickButton(target, label) {
		await until(label, () => target.evaluate(`(() => {
			const button = [...document.querySelectorAll('button')]
				.find((candidate) => candidate.textContent.trim() === ${JSON.stringify(label)});
			if (!button || button.disabled) return false;
			setTimeout(() => button.click(), 0);
			return true;
		})()`));
	}
	await clickButton(studio, 'Open desktop update settings');
	const settings = await devtools(debugPort, { settings: true });
	t.after(settings.close);
	await until('the installed settings IPC bridge', () =>
		settings.evaluate("typeof window.__TAURI__?.core?.invoke === 'function'"));
	await assert.rejects(settings.invoke('desktop_restart_to_update', { rendererGeneration: build.rendererGeneration }),
		/not allowed|denied/i);

	withdrawn = true;
	await clickButton(settings, 'Restart to update');
	await until('the withdrawn update to disappear', async () => (await status()).kind === 'current');
	await assert.rejects(readFile(join(root, 'native-update.stage')), { code: 'ENOENT' });
	assert.equal(app.exitCode, null, 'a withdrawn update leaves Studio running');
	withdrawn = false;
	assert.equal((await retry()).kind, 'checking');
	await until('the restored offer to stage again', async () => (await status()).kind === 'ready');

	const companion = spawn(companionPath, { env, stdio: ['pipe', 'ignore', 'ignore'] });
	t.after(() => companion.kill());
	await once(companion, 'spawn');
	const blockedInstaller = spawn(newInstaller, ['/S', '/UPDATE', '/PIXELDOLLNATIVERESTART'], { env });
	const [blockedExit] = await once(blockedInstaller, 'exit');
	assert.notEqual(blockedExit, 0, 'the installer independently refuses a running installation');
	assert.equal((await studio.invoke('desktop_build')).version, '0.0.91');
	await studio.invoke('desktop_show', { settings: true });
	await clickButton(settings, 'Restart to update');
	await until('the busy companion message in Studio',
		() => studio.evaluate('document.body.textContent.includes("Close connected AI apps and try again.")'));
	assert.equal(companion.exitCode, null, 'the companion stays under its AI host’s control');
	assert.equal(app.exitCode, null, 'Studio stays open when a companion is busy');
	companion.stdin.end();
	await once(companion, 'exit');
	await until('the previous restart notice to clear', () =>
		studio.evaluate('!document.querySelector(".studio-toast")?.textContent.includes("Close connected AI apps")'));

	if (handoff === 'restart') {
		await clickButton(studio, 'Open desktop update settings');
		await clickButton(settings, 'Restart to update');
	} else {
		unavailable = handoff === 'deferred';
		// Invoke from the already-loaded hidden settings target. Reopening it starts a client scan
		// that holds the registration lock. Observe process exit because Quit can close CDP first.
		await settings.evaluate(`setTimeout(() => void window.__TAURI__.core.invoke(
			'desktop_authorize_update_restart', { fixtureQuit: true }
		).catch(console.error), 0)`);
	}
	await until('Studio to exit for the installer', async () => app.exitCode !== null ||
		(await settings.evaluate('document.querySelector("[role=alert]")?.textContent')
			.catch(() => undefined).then((notice) => {
				if (notice) throw new Error(notice);
				return false;
			})));
	assert.equal(app.exitCode, 0);
	if (handoff !== 'restart') {
		if (handoff === 'quit') {
			await until('the passive installer to replace the companion and release its lease', async () => {
				const replaced = await readFile(companionPath).then((bytes) => !bytes.equals(originalCompanion), () => false);
				if (!replaced) return false;
				const lease = await open(join(installPath, '.pixeldoll-update.lock'), 'r+').catch(() => undefined);
				if (!lease) return false;
				await lease.close();
				return true;
			});
		} else {
			assert.equal(await readFile(join(root, 'native-update.deferred'), 'utf8'), '0.0.92');
			assert((await readFile(companionPath)).equals(originalCompanion));
		}
		unavailable = false;
		const nextLaunch = spawn(join(installPath, 'pixeldoll.exe'), { env, stdio: 'ignore' });
		t.after(() => nextLaunch.kill());
		if (handoff === 'deferred') {
			await until('the next launch to hand off to the passive installer', () => nextLaunch.exitCode !== null);
			assert.equal(nextLaunch.exitCode, 0);
		}
	}
	const upgraded = await devtools(debugPort, { exclude: studio.url });
	t.after(upgraded.close);
	const newBuild = await until('the automatically relaunched build', () => upgraded.evaluate(
		"window.__TAURI__?.core.invoke('desktop_build')"
	));
	assert.equal(newBuild.version, '0.0.92');
	assert.equal(newBuild.testIsolation, true);
	assert.equal(newBuild.nativeUpdater, true);
	assert.equal((await readFile(companionPath)).equals(originalCompanion), false, 'the new companion was installed with Studio');
	assert.equal(await upgraded.evaluate("localStorage.getItem('pixeldoll.native-update-qualification')"), 'kept');
	await until('the new build to recognize it is current', async () =>
		(await upgraded.invoke('desktop_native_update', { retry: false })).kind === 'current');
	assert.equal(manifests, handoff === 'deferred' ? 9 : 8);
	assert.equal(downloads, 4);
});
