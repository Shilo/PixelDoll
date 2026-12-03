// Runs against the Pages build using Chromium's real tool discovery API.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { offlineLaunch } from '../test/no-live-api.ts';

const server = await preview({
	configFile: false,
	build: { outDir: 'dist' },
	preview: { host: '127.0.0.1', port: 0, strictPort: true }
});
try {
	const address = server.httpServer.address();
	assert(address && typeof address !== 'string');
	const url = `http://127.0.0.1:${address.port}/`;
	const browser = await chromium.launch({
		args: [...offlineLaunch.args, '--enable-features=WebMCP']
	});
	try {
		const context = await browser.newContext({ viewport: { width: 390, height: 700 } });
		const posts = [];
		await context.route('https://*.pixellab.ai/**', (route) => {
			const request = route.request();
			if (request.method() === 'GET' && new URL(request.url()).pathname === '/v2/balance')
				return route.fulfill({
					json: {
						subscription: { type: 'generations', status: 'active', generations: 42, total: 100 },
						credits: { type: 'usd', usd: 0 }
					}
				});
			if (request.method() === 'POST') posts.push(request.url());
			return route.abort();
		});
		await context.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem('pixeldoll.welcomed', '1');
			localStorage.setItem('pixellabApiKey', 'fixture-key-no-network');
		});
		const page = await context.newPage();
		await page.goto(url);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Help…', exact: true }).click();
		await page
			.getByRole('group', { name: 'Help', exact: true })
			.getByRole('button', { name: 'AI apps' })
			.click();
		const toggle = page.getByRole('switch', { name: 'Use AI with this browser tab' });
		await toggle.waitFor();
		assert.deepEqual(await page.webmcp.tools(), []);
		await toggle.check();
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		await toggle.uncheck();
		await page.waitForFunction(() => document.documentElement.dataset.webmcp === undefined);
		assert.deepEqual(await page.webmcp.tools(), []);
		await toggle.check();
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		await page.keyboard.press('Escape');
		await page.locator('dialog.settings-sheet[open]').waitFor({ state: 'hidden' });
		assert.equal(await page.evaluate(() => typeof window.pixeldoll), 'undefined');
		const names = (await page.webmcp.tools()).map(({ name }) => name);
		assert(names.includes('render_frames'));
		assert(names.includes('prepare_character_reference'));
		assert(names.includes('request_budget'));
		assert(!names.includes('import_local_character'));
		const requested = await page.webmcp.callTool('request_budget', {
			generations: 2,
			purpose: 'Preview the browser spending prompt'
		});
		assert.equal(requested.ok, true, JSON.stringify(requested));
		await page.getByRole('button', { name: /^Approve 2/ }).click();
		assert.equal((await page.webmcp.callTool('get_activity', {})).data.budget.active, true);
		await page.reload();
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		assert.equal((await page.webmcp.callTool('get_activity', {})).data.budget.active, false);
		const preview = await page.webmcp.callTool('render_frames', {
			move: 'walk',
			directions: ['north'],
			frames: [0]
		});
		assert.equal(preview.ok, true);
		assert.equal(preview.images.length, 1);
		await page.locator('[data-agent-evidence] canvas').waitFor();
		await page.keyboard.press('Escape');

		const prepared = await page.webmcp.callTool('prepare_character_reference', {
			name: 'Green knight',
			details: 'A green knight with short dark hair'
		});
		assert.equal(prepared.ok, true, JSON.stringify(prepared));
		const picker = page.locator('input[type=file][accept*=image]');
		await picker.setInputFiles('public/fixtures/s2/layers/body/base/main/walk.png');
		await page.locator('.reference-thumbnail').waitFor();
		assert.match(
			await page
				.getByRole('button', { name: /Create/ })
				.last()
				.textContent(),
			/gens/
		);
		assert.deepEqual(posts, []);
	} finally {
		await browser.close();
	}
} finally {
	await server.close();
}
