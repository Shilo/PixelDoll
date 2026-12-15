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
		await page.locator('.customize-action').waitFor();
		assert.equal(await page.locator('[data-tip="ai-apps"]').count(), 0);
		await page.locator('.customize-action').click();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
		await page.getByRole('heading', { name: 'Adventurer copy', exact: true }).waitFor();
		await page.getByRole('button', { name: 'Characters', exact: true }).click();
		const setupTip = page.locator('[data-tip="ai-apps"]');
		const snooze = page
			.locator('.cloud-reminder')
			.getByRole('button', { name: 'Remind me later', exact: true });
		await snooze.waitFor();
		assert.equal(await setupTip.count(), 0);
		await snooze.click();
		await snooze.waitFor({ state: 'hidden' });
		assert.equal(await setupTip.count(), 0);
		await page.locator('.customize-action').click();
		await page.getByRole('button', { name: 'Characters', exact: true }).click();
		await setupTip.getByRole('button', { name: 'Open AI apps' }).click();
		assert.equal(await setupTip.count(), 0);
		const toggle = page.getByRole('switch', { name: 'Use AI with this browser tab' });
		await toggle.waitFor();
		assert.deepEqual(await page.webmcp.tools(), []);
		await toggle.check();
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		const otherTab = await context.newPage();
		// Simulate Duplicate tab by supplying the copied opt-in before Studio starts, with no opener.
		await otherTab.addInitScript(() => sessionStorage.setItem('pixeldoll.webmcp', '1'));
		await otherTab.goto(url);
		await otherTab.waitForFunction(() => !document.querySelector('#startup-message'));
		assert.equal(await otherTab.evaluate(() => sessionStorage.getItem('pixeldoll.webmcp')), null);
		assert.deepEqual(await otherTab.webmcp.tools(), []);
		await otherTab.close();
		const popup = page.waitForEvent('popup');
		await page.evaluate(() => void window.open(location.href, '_blank', 'opener'));
		const openedTab = await popup;
		await openedTab.waitForFunction(
			() => document.readyState === 'complete' && !document.querySelector('#startup-message')
		);
		assert.deepEqual(await openedTab.webmcp.tools(), []);
		await openedTab.close();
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
		assert(!names.includes('request_budget'));
		assert(names.includes('create_character'));
		assert(!names.includes('import_local_character'));
		const overview = await page.webmcp.callTool('pixeldoll_overview', {});
		assert.equal(overview.data.transport, 'webmcp', JSON.stringify(overview));
		const topic = async (name) =>
			(await page.webmcp.callTool('pixeldoll_overview', { topic: name })).data;
		assert.match((await topic('guide')).guide, /copy_demo_character/);
		assert(
			(await topic('unavailable')).unavailableTools.some(({ tools }) =>
				tools.includes('request_budget')
			)
		);
		assert.doesNotMatch((await topic('create')).recipe, /request_budget/);
		const quote = await page.webmcp.callTool('create_character', {
			details: 'A green knight with short dark hair',
			dryRun: true,
			quoteDetail: 'full'
		});
		assert.equal(quote.ok, true, JSON.stringify(quote));
		assert.equal(quote.data.modelGuidance.choice.id, 'v3');
		assert.match(quote.data.modelGuidance.approval, /each paid call/);
		assert.deepEqual(
			quote.data.next.map(({ tool }) => tool),
			['create_character']
		);
		assert.match(quote.data.requestId, /^[0-9a-f-]{36}$/);
		const requested = page.webmcp.callTool('create_character', {
			details: 'A green knight with short dark hair',
			acceptWarnings: true,
			requestId: quote.data.requestId,
			expectedQuote: quote.data.quote
		});
		const dialog = page.getByRole('alertdialog', { name: 'Approve this PixelLab request?' });
		await dialog.getByRole('button', { name: /^Approve/ }).waitFor();
		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		assert.equal((await requested).data.code, 'canceled');
		await page.waitForFunction(async () => {
			const worker = (await navigator.serviceWorker.getRegistration())?.active;
			const cached = await caches.keys();
			if (!worker || !cached.some((key) => key.startsWith('pixeldoll-static:'))) return false;
			const source = await (await fetch(worker.scriptURL)).text();
			const optional = JSON.parse(/^const DESKTOP_FILES = (.*);$/m.exec(source)[1]);
			for (const { path } of optional) {
				if (!(await caches.match(new URL(path, location.href).href))) return false;
			}
			return true;
		});
		// The first visit can be uncontrolled until the next navigation. Check adoption online before going offline.
		await page.reload();
		await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		await context.setOffline(true);
		await page.reload();
		await page.waitForFunction(() => Number(document.documentElement.dataset.webmcp) > 0);
		// Offline, the activity still answers; an inactive budget is left out of the reply.
		const activity = await page.webmcp.callTool('get_activity', {});
		assert.equal(activity.ok, true, JSON.stringify(activity));
		assert.notEqual(activity.data.budget?.active, true);
		// The free first prompt: the back view of the standing pose, with no move named.
		const preview = await page.webmcp.callTool('render_frames', {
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
