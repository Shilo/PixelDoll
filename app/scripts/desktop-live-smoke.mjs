// Exercise the single root build in a browser: an ordinary visitor never touches the desktop graph, while a native
// shell (detected through the Tauri bridge) loads it, warms it into the existing PWA cache, and still starts offline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const worker = readFileSync('dist/sw.js', 'utf8');
const inventory = JSON.parse(/^const DESKTOP_FILES = (.*);$/m.exec(worker)?.[1] ?? 'null');
assert(Array.isArray(inventory) && inventory.length, 'the root build must carry desktop files');
const desktopPaths = new Set(inventory.map((file) => file.path.split('?')[0]));
const html = readFileSync('dist/index.html', 'utf8');
const shellReferences = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)].map(
	([, path]) => path.replace(/^\.?\//, '').split('?')[0]
);
assert(
	!shellReferences.some((path) => desktopPaths.has(path)),
	'the app shell must not preload desktop files'
);

const server = await preview({
	configFile: false,
	preview: { host: '127.0.0.1', port: 0, strictPort: true }
});
try {
	const address = server.httpServer.address();
	assert(address && typeof address !== 'string');
	const origin = `http://127.0.0.1:${address.port}`;
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext();
		const studioMounted = () =>
			Boolean(
				document.querySelector('#app')?.children.length &&
				!document.querySelector('#startup-message')
			);

		// Ordinary web: no Tauri bridge, so the desktop chunks must never be requested.
		const web = await context.newPage();
		const requested = [];
		web.on('request', (request) => {
			const url = new URL(request.url());
			if (url.origin === origin) requested.push(decodeURIComponent(url.pathname).slice(1));
		});
		await web.goto(`${origin}/`);
		await web.waitForFunction(studioMounted);
		const leaked = requested.filter((path) => desktopPaths.has(path));
		assert.equal(leaked.length, 0, `ordinary web requested ${leaked.join(', ')}`);
		await web.close();

		// Native shell: the same root page detects the bridge and starts the tool dispatcher.
		const studio = await context.newPage();
		await studio.addInitScript(() => {
			window.__TAURI__ = {
				core: {
					invoke(command, args) {
						switch (command) {
							case 'desktop_build':
								return Promise.resolve({
									rendererAbiMin: 1,
									rendererAbiMax: 1,
									rendererGeneration: '1'
								});
							case 'desktop_next':
								window.desktopSmokePoll = args;
								return new Promise(() => {});
							default:
								return Promise.reject(new Error(`Unexpected native command: ${command}`));
						}
					}
				},
				event: { listen: async () => () => {} }
			};
		});
		await studio.goto(`${origin}/`);
		await studio.waitForFunction(() => window.desktopSmokePoll?.catalog?.tools?.length > 0);
		const poll = await studio.evaluate(() => window.desktopSmokePoll);
		assert.equal(poll.abi, 1);
		assert.equal(poll.rendererGeneration, '1');
		assert(poll.catalog.tools.some(({ name }) => name === 'render_frames'));
		assert.equal(
			poll.catalog.tools.find(({ name }) => name === 'request_budget')?.annotations.desktop
				?.clientName,
			true
		);

		assert.equal(
			await studio.evaluate(() => navigator.serviceWorker.ready.then((r) => r.scope)),
			`${origin}/`
		);
		// The shell stages desktop files itself after it verifies the current release: no test-side message.
		const missingDesktop = async () =>
			studio.evaluate(
				async (paths) =>
					(
						await Promise.all(
							paths.map(async (path) =>
								(await caches.match(new URL(path, location.href).href)) ? null : path
							)
						)
					).filter(Boolean),
				[...desktopPaths]
			);
		const warmDeadline = Date.now() + 45_000;
		let missing = await missingDesktop();
		while (missing.length && Date.now() < warmDeadline) {
			await new Promise((resolve) => setTimeout(resolve, 250));
			missing = await missingDesktop();
		}
		assert.equal(missing.length, 0, `desktop files were not warmed: ${missing.join(', ')}`);

		// The first document is uncontrolled because the worker registered after it loaded. One online reload
		// gives the navigation its permanent controller, as an installed shell gets on its next launch.
		await studio.reload();
		await studio.waitForFunction(studioMounted);
		await studio.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
		await studio.waitForFunction(() => window.desktopSmokePoll?.catalog?.tools?.length > 0);

		// Offline: the warmed desktop graph must still mount and start the dispatcher.
		await context.setOffline(true);
		await studio.reload();
		await studio.waitForFunction(studioMounted);
		await studio.waitForFunction(() => window.desktopSmokePoll?.catalog?.tools?.length > 0);

		// Import character offers Cloud Sync to bring browser characters into the desktop library.
		await studio.getByRole('button', { name: 'New character', exact: true }).first().click();
		await studio.getByRole('button', { name: 'Import character', exact: true }).click();
		await studio.getByRole('menuitem', { name: 'From Cloud Sync…', exact: true }).click();
		await studio.locator('[data-setting="cloud-sync"]').waitFor();
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
