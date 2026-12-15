import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { preview } from '../../app/node_modules/vite/dist/node/index.js';

// Shared by the signed update rehearsals on macOS and Linux (native-update-macos.test.mjs,
// native-update-linux.test.mjs): the hosted Studio with a probe that reports to the test, and the signed update feed.

const app = fileURLToPath(new URL('../../app/', import.meta.url));

export async function until(label, check, timeout = 40_000) {
	const deadline = Date.now() + timeout;
	do {
		const value = await check();
		if (value) return value;
		await delay(200);
	} while (Date.now() < deadline);
	throw new Error(`Timed out waiting for ${label}.`);
}

/** Runs in the shell's webview: reports the build, the saved profile marker, update status changes and the companion
 *  notice, and runs the commands the test queues. */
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
		if (!build.nativeUpdater) throw new Error('The signed updater is unavailable.');
		const key = 'pixeldoll.native-update-qualification';
		if (build.version === '0.0.91') localStorage.setItem(key, 'kept');
		await fetch('/__report', {
			method: 'POST', body: JSON.stringify({ version: build.version, profile: localStorage.getItem(key) })
		});
		let lastStatus;
		setInterval(async () => {
			try {
				const command = await fetch('/__command', { cache: 'no-store' }).then((response) => response.text());
				if (!command) return;
				if (command === 'restart') await invoke('desktop_authorize_update_restart');
				else if (command === 'retry') {
					// A retry can fail again before the next poll sees it check, so its outcome is reported even unchanged.
					await invoke('desktop_native_update', { retry: true });
					lastStatus = undefined;
				}
				else await invoke('desktop_native_update', { retry: false, fixtureHandoff: command });
			} catch (error) { console.error(error); }
		}, 200);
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

/** Serves the built Pages site at http://127.0.0.1:4173/ with the probe. `fixture.command` queues a command for the
 *  page; `fixture.report(match)` finds a report and throws the page's error, if any. */
export async function hostedStudio(t) {
	const reports = [];
	const requests = [];
	const fixture = { reports, requests, command: '' };
	const html = (await readFile(join(app, 'dist/index.html'), 'utf8'))
		.replace('</head>', '<script src="/__probe.js"></script></head>');
	const pages = await preview({ root: app, configFile: false, preview: { host: '127.0.0.1', port: 4173, strictPort: true }, plugins: [{
		name: 'native-updater-fixture',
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
					response.end(fixture.command);
					fixture.command = '';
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
	fixture.report = (match) => {
		const failure = reports.find(({ error }) => error);
		if (failure) throw new Error(failure.error);
		return reports.find(match);
	};
	return fixture;
}

/** The signed update feed on https://127.0.0.1:43179 with the rehearsal TLS identity in `root`. Set `feed.unavailable`
 *  to answer 503; `feed.version` and `feed.bytes` change what it offers, `feed.downloads` counts package requests and
 *  `feed.onDownload` runs on each. */
export async function updateFeed(t, root, { platform, version, signature, path, bytes }) {
	const feed = { unavailable: false, version, bytes, downloads: 0, onDownload: undefined };
	const server = createServer({
		cert: await readFile(join(root, 'localhost.pem')),
		key: await readFile(join(root, 'localhost.key'))
	}, (request, response) => {
		if (request.url === '/desktop.json') {
			if (feed.unavailable) return response.writeHead(503).end();
			return response.end(JSON.stringify({ schema: 1, platforms: {
				[platform]: { version: feed.version, url: `https://127.0.0.1:43179${path}`, signature }
			} }));
		}
		if (request.url === path) {
			feed.downloads++;
			feed.onDownload?.();
			return response.end(feed.bytes);
		}
		response.writeHead(404).end();
	});
	server.listen(43179, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.closeAllConnections(); server.close(); });
	return feed;
}

/** Like the Windows rehearsal: the feed first offers a version its signature does not name, then altered bytes, and the
 *  shell downloads and refuses each before it stages the real package. Start the feed offering `offered`, a version
 *  above the signed one, and call this once the shell runs. */
export async function refusesUnverifiedUpdates(fixture, feed, { version, bytes }) {
	await until('the version-bound signature rejection', () => fixture.report(({ status }) => status === 'failed'));
	assert.equal(feed.downloads, 1);
	const tampered = Buffer.from(bytes);
	tampered[tampered.length - 1] ^= 1;
	Object.assign(feed, { version, bytes: tampered });
	const downloaded = await retry(fixture, feed);
	await until('the tampered package rejection', () => fixture.reports.slice(downloaded).some(({ status }) => status === 'failed'));
	assert.equal(feed.downloads, 2);
	feed.bytes = bytes;
	await retry(fixture, feed);
}

/** Asks the shell to check again until it downloads the package, and returns how many reports came before that
 *  download. The shell ignores a retry that meets its status lock held, and the status it then reports is stale. */
async function retry(fixture, feed) {
	const downloads = feed.downloads;
	let downloaded;
	feed.onDownload = () => { downloaded ??= fixture.reports.length; };
	try {
		for (let attempt = 1; ; attempt++) {
			fixture.command = 'retry';
			try {
				await until('the retried download', () => feed.downloads > downloads, 15_000);
				return downloaded;
			} catch (error) {
				if (attempt === 3) throw error;
			}
		}
	} finally {
		feed.onDownload = undefined;
	}
}

export const fixtureEnv = (root) => ({ PIXELDOLL_DESKTOP_TEST_ROOT: root, PIXELDOLL_DESKTOP_TEST_LIVE_URL: 'http://127.0.0.1:4173/' });
