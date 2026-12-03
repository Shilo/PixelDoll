// Exercise the deployed route with and without the native bridge. Native IPC is covered by desktop.yml.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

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
		const page = await browser.newPage();
		await page.goto(`${origin}/desktop/`);
		await page.waitForURL(`${origin}/`);
		await page.close();

		const studio = await browser.newPage();
		await studio.addInitScript(() => {
			window.__TAURI__ = {
				core: {
					invoke(command, args) {
						switch (command) {
							case 'desktop_build':
								return Promise.resolve({ rendererAbi: 1, rendererGeneration: '1' });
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
		await studio.goto(`${origin}/desktop/`);
		await studio.waitForFunction(() => window.desktopSmokePoll?.catalog?.length > 0);
		const poll = await studio.evaluate(() => window.desktopSmokePoll);
		assert.equal(poll.abi, 1);
		assert.equal(poll.rendererGeneration, '1');
		assert(poll.catalog.some(({ name }) => name === 'render_frames'));
		await studio.waitForFunction(async () =>
			Boolean((await navigator.serviceWorker.getRegistration())?.active)
		);
		assert.equal(
			await studio.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope),
			`${origin}/desktop/`
		);
		const introduction = studio.locator('.library-hint');
		await introduction
			.getByText('PixelDoll Desktop keeps its library separate', { exact: false })
			.waitFor();
		await introduction.getByRole('button', { name: 'Restore from backup' }).click();
		await studio.locator('button[data-setting="restore"]').waitFor();
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
