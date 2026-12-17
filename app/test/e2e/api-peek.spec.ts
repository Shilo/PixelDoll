import { creationPanel, openStudio } from './immersive-helpers.ts';
import { expect, test, type Page } from '@playwright/test';
import { encodePngBytes } from '../../src/lib/image/pngraw.ts';

const peek = (page: Page) => page.locator('[popover][aria-label="API calls"]:popover-open');

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		if (!new URLSearchParams(location.search).has('developer-default'))
			localStorage.setItem('pixeldoll.developerMode', '1');
		// Exercise Copy without replacing the person's system clipboard.
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: async (value: string) => {
					sessionStorage.setItem('api-peek-copy', value);
				}
			}
		});
	});
});

async function developerSettings(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Developer', exact: true }).click();
	return settings;
}

test('Developer mode defaults to off, persists, and closes an open inspector when disabled', async ({
	page,
	context
}) => {
	const path = '/?developer-default';
	await openStudio(page, path);
	const settings = await developerSettings(page);
	const mode = settings.getByRole('switch', { name: 'Developer mode', exact: true });
	const history = settings.getByRole('button', { name: 'Inspect all API calls', exact: true });
	const preview = settings.locator('.developer-preview');
	await expect(mode).not.toBeChecked();
	await expect(history).toHaveCount(0);
	await expect(preview.getByText('Preview', { exact: true })).toBeVisible();
	await expect(preview.getByText('Example activity', { exact: true })).toBeVisible();
	// The practice sample is docked open as a single-open scope list; the job row numbers its disclosure and Copy ID.
	const sample = preview.getByRole('group', { name: 'API calls', exact: true });
	const balance = sample.getByRole('button', { name: 'Refresh balance', exact: true });
	const job = sample.locator('.scope-toggle').filter({ hasText: 'job-example-0001' });
	const copyId = sample.getByRole('button', { name: 'Copy ID job-example-0001', exact: true });
	await expect(balance).toHaveAttribute('aria-expanded', 'true');
	await expect(sample.locator('.peek-call')).toHaveCount(1);
	await expect(sample.locator('.peek-call')).toContainText('/balance');
	await expect(job).toHaveAttribute('aria-expanded', 'false');
	await expect(job.locator('[data-step="2"]')).toHaveCount(1);
	await expect(copyId).toHaveAttribute('data-step', '3');
	await expect(sample.locator('[data-step]')).toHaveCount(2);
	await job.click();
	await expect(job).toHaveAttribute('aria-expanded', 'true');
	await expect(balance).toHaveAttribute('aria-expanded', 'false');
	await expect(sample.locator('.peek-call')).toHaveCount(1);
	await expect(sample.locator('.peek-call')).toContainText('/create-character-v3');
	await sample.getByRole('button', { name: 'Show background calls', exact: true }).click();
	await expect(sample.locator('.peek-call')).toHaveCount(3);
	await expect(
		sample.locator('.peek-call').filter({ hasText: '/background-jobs/job-example-0001' })
	).toBeVisible();
	await expect(sample.locator('.peek-call').filter({ hasText: '/balance' })).toBeVisible();
	await sample.getByRole('button', { name: 'Hide background calls', exact: true }).click();
	await expect(sample.locator('.peek-call')).toHaveCount(1);
	await expect(sample.locator('.peek-call')).toContainText('/create-character-v3');
	await copyId.click();
	await expect(sample.getByRole('status')).toHaveText('ID copied');
	await expect
		.poll(() => page.evaluate(() => sessionStorage.getItem('api-peek-copy')))
		.toBe('job-example-0001');
	await job.click();
	await expect(job).toHaveAttribute('aria-expanded', 'false');
	await expect(sample.locator('.peek-call')).toHaveCount(0);
	await expect(sample.getByRole('button', { name: 'Copy all calls', exact: true })).toBeDisabled();
	const sampleTrigger = preview.getByRole('button', { name: 'Inspect API calls', exact: true });
	await sampleTrigger.click();
	await expect(sample).toBeHidden();
	await expect(sampleTrigger).toHaveAttribute('aria-expanded', 'false');
	await sampleTrigger.click();
	await expect(balance).toHaveAttribute('aria-expanded', 'true');
	await expect(peek(page)).toHaveCount(0);
	await expect(mode).not.toBeChecked();
	await mode.check();
	await expect(history).toBeVisible();
	await expect(sample).toBeVisible();
	await page.reload();
	await developerSettings(page);
	await expect(mode).toBeChecked();
	await history.click();
	await expect(peek(page)).toBeVisible();
	const other = await context.newPage();
	await openStudio(other, path);
	const otherSettings = await developerSettings(other);
	await otherSettings.getByRole('switch', { name: 'Developer mode', exact: true }).uncheck();
	await expect(peek(page)).toHaveCount(0);
	await expect(history).toHaveCount(0);
	await expect(mode).not.toBeChecked();
	await other.close();
	await settings.getByRole('button', { name: 'Appearance', exact: true }).click();
	await settings.getByRole('button', { name: 'Language', exact: true }).click();
	await settings.getByRole('button', { name: 'Deutsch German', exact: true }).click();
	await page.getByRole('button', { name: 'Entwicklung', exact: true }).click();
	const balanceCall = page.locator('.developer-preview .peek-call').filter({ hasText: '/balance' });
	await balanceCall.locator('summary').click();
	await expect(
		balanceCall.getByRole('button', { name: 'Endpunkt GET /balance, Kontostand abfragen kopieren' })
	).toBeVisible();
});

async function newCharacter(page: Page) {
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'Add character', exact: true })
		.click();
	await page.getByRole('menuitem', { name: 'Create…', exact: true }).click();
	await expect(characterPanel(page)).toBeVisible();
}
/** New character is a creation screen; its API calls sit in Advanced, which starts closed. */
const characterPanel = (page: Page) => creationPanel(page, 'New character');
async function openAdvanced(page: Page) {
	const row = characterPanel(page).getByRole('button', { name: /^Advanced/ });
	await expect(row).toBeVisible();
	if ((await row.getAttribute('aria-expanded')) === 'false') await row.click();
}

async function expectSinglePeek(page: Page) {
	const panel = characterPanel(page);
	await openAdvanced(page);
	const inspect = panel.getByRole('button', { name: 'Inspect API calls', exact: true });
	await expect(panel.locator('.api-peek-trigger')).toHaveCount(1);
	await expect(inspect).toHaveAttribute('title', 'PixelLab API calls');
	await expect(inspect.locator('svg')).toHaveCount(1);
	await inspect.scrollIntoViewIfNeeded();
	// The trigger scrolls with the form, above the pinned receipt's Create button.
	const icon = await inspect.boundingBox(),
		primary = await panel.locator('[data-trail="creation.action"]').boundingBox();
	expect(icon).not.toBeNull();
	expect(primary).not.toBeNull();
	expect(icon!.y + icon!.height).toBeLessThanOrEqual(primary!.y);
}

test('request preview follows the current character draft and copying never submits it', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
		await route.abort();
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await newCharacter(page);
	await expectSinglePeek(page);
	const sheet = characterPanel(page);
	const prompt = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await prompt.fill('a cheerful dwarf with freckles');
	await sheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	await expect(peek(page)).toBeVisible();
	await expect(peek(page).locator('summary', { hasText: '/create-character-v3' })).toHaveCount(1);
	await expect(peek(page).locator('summary', { hasText: '/estimate-skeleton' })).toHaveCount(0);
	const character = peek(page)
		.locator('details')
		.filter({ has: page.locator('summary', { hasText: '/create-character-v3' }) })
		.first();
	await expect(character.locator(':scope > summary')).toContainText('POST');
	await character.locator(':scope > summary').click();
	const endpoint = character.locator('code').getByText('/create-character-v3', { exact: true });
	await expect(endpoint).toBeVisible();
	await endpoint.dblclick({ position: { x: 18, y: 7 } });
	expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('create');
	const copyEndpoint = character.getByRole('button', {
		name: /^Copy endpoint POST \/create-character-v3/
	});
	await character.locator(':scope > summary').focus();
	await page.keyboard.press('Tab');
	await expect(copyEndpoint).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(peek(page).getByRole('status')).toHaveText(/^Endpoint copied: POST/);
	expect(await page.evaluate(() => sessionStorage.getItem('api-peek-copy'))).toBe(
		'/create-character-v3'
	);
	await expect(character).toContainText('a cheerful dwarf with freckles');
	// Field/value presentation stays readable without opening a raw JSON document.
	await expect(character.locator('dl:visible').first()).toBeVisible();
	await expect(character.locator('dt')).not.toHaveCount(0);
	const bulkCopy = peek(page).getByRole('button', { name: 'Copy all calls', exact: true });
	const holdBulkCopy = async () => {
		await page.evaluate(() => {
			const clipboard = navigator.clipboard;
			const writeText = clipboard.writeText;
			clipboard.writeText = async (value) => {
				clipboard.writeText = writeText;
				await new Promise<void>((resolve) => {
					window.addEventListener('finish-bulk-copy', () => resolve(), { once: true });
				});
				await writeText.call(clipboard, value);
			};
		});
		await bulkCopy.click();
	};
	const finishBulkCopy = () =>
		page.evaluate(() => {
			window.dispatchEvent(new Event('finish-bulk-copy'));
			return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		});
	await holdBulkCopy();
	await copyEndpoint.click();
	await expect(peek(page).getByRole('status')).toHaveText(/^Endpoint copied: POST/);
	await finishBulkCopy();
	await expect(peek(page).getByRole('status')).toHaveText(/^Endpoint copied: POST/);
	await expect(copyEndpoint).toBeFocused();
	await bulkCopy.click();
	await expect(peek(page).getByRole('status')).toHaveText(/^Copied \d+ calls$/);
	const copied = await page.evaluate(() => sessionStorage.getItem('api-peek-copy'));
	expect(copied).toContain('/create-character-v3');
	expect(copied).toContain('a cheerful dwarf with freckles');
	expect(copied).not.toMatch(/Bearer |Authorization|pixellabApiKey/);
	const exported = JSON.parse(copied!) as { total: { generations: number }; calls: unknown[] };
	expect(exported.total.generations).toBeGreaterThan(0);
	await expect(peek(page).locator('footer')).toContainText('Estimated total');
	await expect(peek(page).locator('footer')).toContainText(`${exported.calls.length} calls`);
	await holdBulkCopy();
	await peek(page).getByRole('button', { name: 'Close API calls', exact: true }).click();
	await expect(peek(page)).toHaveCount(0);
	await prompt.fill('a patient elf with silver hair');
	await sheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	await expect(peek(page)).toBeVisible();
	const reopenedStatus = await peek(page).getByRole('status').innerText();
	await finishBulkCopy();
	await expect(peek(page).getByRole('status')).toHaveText(reopenedStatus);
	const updated = peek(page)
		.locator('details')
		.filter({ has: page.locator('summary', { hasText: '/create-character-v3' }) })
		.first();
	await updated.locator(':scope > summary').click();
	await expect(updated).toContainText('a patient elf with silver hair');
	await expect(updated).not.toContainText('a cheerful dwarf with freckles');
	await peek(page).getByRole('button', { name: 'Enhance details', exact: true }).click();
	await expect(peek(page).locator('.peek-call')).toHaveCount(1);
	await expect(peek(page).locator('.peek-call')).toContainText('/enhance-character-v3-prompt');
	expect(requests).toEqual([]);
});

test('a failed or policy-refused job shows its final status and error in the peek and Copy', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/v2/edit-animation-v2')
			return route.fulfill({
				status: 202,
				json: {
					background_job_id:
						route.request().postDataJSON().seed === 1 ? 'stalled-job' : 'refused-job'
				}
			});
		if (path === '/v2/background-jobs/stalled-job')
			return route.fulfill({
				json: {
					id: 'stalled-job',
					status: 'failed',
					last_response: { code: 3006, error: 'Generation failed' }
				}
			});
		if (path === '/v2/background-jobs/refused-job')
			return route.fulfill({
				json: {
					id: 'refused-job',
					status: 'failed',
					last_response: { code: 5000, error: 'Request rejected by content filter' }
				}
			});
		await route.fulfill({
			json: { subscription: { generations: 100, total: 100 }, credits: { usd: 0 } }
		});
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// Intercepted fixture responses: no real credential is obtained and nothing is generated.
	await page.evaluate(async () => {
		const path = '/src/lib/pixellab/client.ts';
		const { api } = await import(path);
		for (const [seed, job] of [
			[1, 'stalled-job'],
			[2, 'refused-job']
		] as const) {
			await api(
				'offline-fixture-not-a-key',
				'POST',
				'/edit-animation-v2',
				{ description: 'stockings', seed },
				undefined,
				{ label: 'Stockings' }
			);
			await api(
				'offline-fixture-not-a-key',
				'GET',
				`/background-jobs/${job}`,
				undefined,
				undefined,
				{ label: 'Stockings' }
			);
		}
	});
	await (
		await developerSettings(page)
	)
		.getByRole('button', { name: 'Inspect all API calls', exact: true })
		.click();
	await peek(page).getByRole('button', { name: 'Show background calls', exact: true }).click();
	for (const [job, text] of [
		['stalled-job', 'Job failed: Generation failed (PixelLab code 3006)'],
		['refused-job', 'Job refused by content policy: Request rejected by content filter']
	]) {
		const poll = peek(page)
			.locator('details')
			.filter({ has: page.locator('summary', { hasText: job }) });
		await poll.locator('summary').click();
		await expect(poll).toContainText(text);
	}
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const copied = JSON.parse(
		(await page.evaluate(() => sessionStorage.getItem('api-peek-copy')))!
	) as { calls: { endpoint: string; job?: unknown }[] };
	expect(
		copied.calls.filter((call) => call.job).map(({ endpoint, job }) => ({ endpoint, job }))
	).toEqual([
		{
			endpoint: '/background-jobs/stalled-job',
			job: { status: 'failed', error: 'Generation failed (PixelLab code 3006)', code: 3006 }
		},
		{
			endpoint: '/background-jobs/refused-job',
			job: {
				status: 'failed',
				error: 'Request rejected by content filter (PixelLab code 5000)',
				code: 5000,
				policy: true
			}
		}
	]);
});

test('automatic account checks remain inspectable without flooding the default global list', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		requests.push(`${route.request().method()} ${path}`);
		expect(route.request().method()).toBe('GET');
		expect(path).toBe('/v2/balance');
		await route.fulfill({
			json: { subscription: { generations: 100, total: 100 }, credits: { usd: 0 } }
		});
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// A fully intercepted free read exercises the same transport as automatic balance refreshes.
	// A deliberately invalid fixture value never obtains or uses a real credential.
	await page.evaluate(async () => {
		const path = '/src/lib/pixellab/client.ts';
		const { api } = await import(path);
		await api('offline-fixture-not-a-key', 'GET', '/balance');
	});
	await (
		await developerSettings(page)
	)
		.getByRole('button', { name: 'Inspect all API calls', exact: true })
		.click();
	await expect(peek(page)).toBeVisible();
	await expect(peek(page).locator('details summary').filter({ hasText: '/balance' })).toHaveCount(
		0
	);
	await expect(peek(page).locator('footer')).toContainText('0 gens');
	await expect(peek(page).locator('footer')).toContainText('1 call');
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const copied = await page.evaluate(() => sessionStorage.getItem('api-peek-copy'));
	expect(copied).toContain('/balance'); // Hidden rows are still included in Copy all.
	expect(copied).not.toContain('offline-fixture-not-a-key');
	await peek(page).getByRole('button', { name: 'Show background calls', exact: true }).click();
	const balance = peek(page)
		.locator('details')
		.filter({ has: page.locator('summary', { hasText: '/balance' }) })
		.first();
	await expect(balance.locator('summary')).toContainText('GET');
	await balance.locator('summary').press('Space');
	await expect(balance).toHaveAttribute('open', '');
	await expect(balance).toContainText(/200|complete|success/i);
	await peek(page).getByRole('button', { name: 'Hide background calls', exact: true }).click();
	await expect(peek(page).locator('details summary').filter({ hasText: '/balance' })).toHaveCount(
		0
	);
	expect(requests).toEqual(['GET /v2/balance']);
});

test('recorded generation, automatic measurement and repair show full inputs and count usage once', async ({
	page,
	context
}, info) => {
	const image = {
		type: 'base64',
		format: 'png',
		base64:
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
	};
	const first = [
		{ label: 'neck', x: 0.5, y: 0.25, z_index: 1 },
		{ label: 'left_hand', x: 0.125, y: 0.625, z_index: 2 }
	];
	const body = {
		description:
			'A woodland ranger with short silver hair, a long green cloak, brown walking boots, a small brass belt buckle, and a calm expression. Keep the original pixel edges and carefully preserve the complete final sentence.',
		action: 'walk slowly',
		direction: 'south',
		first_frame: image,
		first_frame_keypoints: first,
		keypoints: [first, first.map((point) => ({ ...point, y: point.y + 0.0625 })), first],
		seed: 713
	};
	const requests: { method: string; path: string; body: unknown }[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		requests.push({ method: request.method(), path, body: request.postDataJSON() });
		if (request.method() === 'POST' && path === '/v2/animate-with-skeleton-v3') {
			await route.fulfill({
				json: {
					background_job_id: 'offline-motion',
					usage: { type: 'generations', generations: 1.5 }
				}
			});
		} else if (request.method() === 'GET' && path === '/v2/background-jobs/offline-motion') {
			await route.fulfill({
				json: { status: 'completed', usage: { type: 'generations', generations: 1.5 } }
			});
		} else if (request.method() === 'POST' && path === '/v2/estimate-skeleton') {
			await route.fulfill({ json: { usage: { type: 'generations', generations: 0.1 } } });
		} else if (request.method() === 'POST' && path === '/v2/inpaint-v3') {
			await route.fulfill({ json: { usage: { type: 'usd', usd: 0.04 } } });
		} else if (request.method() === 'GET' && path === '/v2/balance') {
			await route.fulfill({
				json: { subscription: { generations: 100, total: 100 }, credits: { usd: 0 } }
			});
		} else {
			await route.abort();
			throw new Error(`Unexpected intercepted request: ${request.method()} ${path}`);
		}
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// All responses are fixtures intercepted above. No generation workflow or real account is started.
	await page.evaluate(
		async ({ body, image }) => {
			const path = '/src/lib/pixellab/client.ts',
				{ api } = await import(path);
			const key = 'offline-fixture-not-a-key';
			const context = { activityScope: 'offline-motion-fixture' };
			await api(key, 'POST', '/animate-with-skeleton-v3', body, undefined, {
				...context,
				label: 'Create fixture motion'
			});
			await api(key, 'GET', '/background-jobs/offline-motion', undefined, undefined, context);
			await api(key, 'GET', '/background-jobs/offline-motion', undefined, undefined, context);
			await api(key, 'POST', '/estimate-skeleton', { image }, undefined, {
				...context,
				label: 'Automatic joint measurement'
			});
			await api(
				key,
				'POST',
				'/inpaint-v3',
				{
					description: 'Repair a stray pixel',
					inpainting_image: { image, size: { width: 1, height: 1 } },
					mask_image: { image, size: { width: 1, height: 1 } },
					seed: 714
				},
				undefined,
				{ ...context, label: 'Automatic quality repair' }
			);
			await api(key, 'GET', '/balance', undefined, undefined, context);
		},
		{ body, image }
	);
	await (
		await developerSettings(page)
	)
		.getByRole('button', { name: 'Inspect all API calls', exact: true })
		.click();
	const rows = peek(page).locator('.peek-call');
	await expect(rows).toHaveCount(3); // Automatic paid work remains in the foreground list.
	const skeleton = rows.filter({
		has: page.locator(':scope > summary', { hasText: '/animate-with-skeleton-v3' })
	});
	const measurement = rows.filter({
		has: page.locator(':scope > summary', { hasText: '/estimate-skeleton' })
	});
	const repair = rows.filter({ has: page.locator(':scope > summary', { hasText: '/inpaint-v3' }) });
	await expect(skeleton.locator(':scope > summary')).toContainText('1.5 gens');
	await expect(measurement.locator(':scope > summary')).toContainText('0.1 gens');
	await expect(repair.locator(':scope > summary')).toContainText('$0.040');
	await expect(peek(page).locator('footer')).toContainText(/1\.6 gens.*\$0\.040/s);
	await expect(peek(page).locator('footer')).toContainText('6 calls');
	await skeleton.locator(':scope > summary').click();
	await skeleton.locator('summary[title="description"]').click();
	await expect(skeleton.locator('summary[title="description"]').locator('..')).toHaveAttribute(
		'open',
		''
	);
	await expect(skeleton.locator('summary[title="description"]').locator('..')).toContainText(
		body.description
	);
	await expect(skeleton.locator('dl[title="first_frame"]')).toContainText('PNG');
	await expect(skeleton.locator('dl[title="first_frame"]')).toContainText('Included in copy');
	await skeleton.locator('summary[title="keypoints"]').click();
	await skeleton.locator('summary[title="keypoints.0"]').click();
	await skeleton.locator('summary[title="keypoints.0.0"]').click();
	await expect(skeleton.locator('dl[title="keypoints.0.0.label"]')).toContainText('neck');
	await expect(skeleton.locator('dl[title="keypoints.0.0.x"]')).toContainText('0.5');
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const copied = await page.evaluate(() => sessionStorage.getItem('api-peek-copy'));
	const exported = JSON.parse(copied!) as {
		calls: { method: string; endpoint: string; body: unknown }[];
		totals: { generations: number; usd: number; pending: number; unknown: number };
	};
	expect(exported.calls).toHaveLength(6);
	expect(
		exported.calls.find((call) => call.endpoint === '/animate-with-skeleton-v3')?.body
	).toEqual(body);
	expect(
		exported.calls.filter((call) => call.endpoint === '/background-jobs/offline-motion')
	).toHaveLength(2);
	expect(exported.totals).toMatchObject({ generations: 1.6, usd: 0.04, pending: 0, unknown: 0 });
	expect(copied).not.toMatch(/offline-fixture-not-a-key|authorization|Bearer/i);
	await peek(page).getByRole('button', { name: 'Show background calls', exact: true }).click();
	await expect(rows).toHaveCount(6);
	await expect(peek(page).locator('footer')).toContainText(/1\.6 gens.*\$0\.040/s);
	expect(requests).toHaveLength(6);
	expect(requests[0].body).toEqual(body);
});

test('a pending reported charge does not hide a separate terminal unknown cost', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// Model two independent response outcomes without making even an intercepted API request.
	await page.evaluate(async () => {
		const path = '/src/lib/pixellab/activity.ts';
		const { beginActivityCall, finishActivityCall } = await import(path);
		const unknown = beginActivityCall('POST', 'https://api.pixellab.ai/v2/inpaint-v3', {
			description: 'Unknown repair charge'
		});
		finishActivityCall(unknown, 200, true, {});
		const pending = beginActivityCall(
			'POST',
			'https://api.pixellab.ai/v2/animate-with-skeleton-v3',
			{ description: 'Reported charge with unfinished job' }
		);
		finishActivityCall(pending, 200, true, {
			background_job_id: 'unfinished-offline-fixture',
			usage: { type: 'generations', generations: 2 }
		});
	});
	await (
		await developerSettings(page)
	)
		.getByRole('button', { name: 'Inspect all API calls', exact: true })
		.click();
	const footer = peek(page).locator('footer');
	await expect(footer).toContainText('2 gens');
	await expect(footer).toContainText('1 unknown');
	await expect(footer).toContainText('1 pending');
	const unknown = peek(page)
		.locator('.peek-call')
		.filter({ has: page.locator(':scope > summary', { hasText: '/inpaint-v3' }) });
	await expect(unknown.locator(':scope > summary')).toContainText('Unknown');
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const copied = await page.evaluate(() => sessionStorage.getItem('api-peek-copy'));
	const exported = JSON.parse(copied!) as {
		calls: {
			endpoint: string;
			cost: { generations: number | null; usd: number | null };
			usagePending: boolean;
		}[];
		totals: { generations: number; usd: number; unknown: number; pending: number };
	};
	expect(exported.totals).toEqual({ generations: 2, usd: 0, unknown: 1, pending: 1 });
	expect(exported.calls.find((call) => call.endpoint === '/inpaint-v3')).toMatchObject({
		cost: { generations: null, usd: null },
		usagePending: false
	});
	expect(
		exported.calls.find((call) => call.endpoint === '/animate-with-skeleton-v3')
	).toMatchObject({ cost: { generations: 2, usd: 0 }, usagePending: true });
	expect(requests).toEqual([]);
});

test('an action peek includes its shared balance check without another operation’s requests', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/lib/pixellab/activity.ts';
		const { beginActivityCall, finishActivityCall } = await import(path);
		const own = beginActivityCall(
			'POST',
			'https://api.pixellab.ai/v2/create-character-v3',
			{ description: 'Own fixture request' },
			{ label: 'Own operation request', activityScope: 'scope-one', queueId: 'own-job' }
		);
		finishActivityCall(own, 200, true, { usage: { type: 'generations', generations: 2 } });
		const unrelated = beginActivityCall(
			'POST',
			'https://api.pixellab.ai/v2/create-character-v3',
			{ description: 'Other fixture request' },
			{ label: 'Unrelated operation request', activityScope: 'scope-two', queueId: 'other-job' }
		);
		finishActivityCall(unrelated, 200, true, { usage: { type: 'generations', generations: 5 } });
		const shared = beginActivityCall('GET', 'https://api.pixellab.ai/v2/balance', undefined, {
			label: 'Shared automatic balance refresh',
			relatedScopes: ['scope-one', 'scope-two'],
			relatedQueueIds: ['own-job', 'other-job']
		});
		finishActivityCall(shared, 200, true, {});
		const statePath = '/src/studio/state.svelte.ts';
		const { creates, reviewFailedCreate } = (await import(
			statePath
		)) as typeof import('../../src/studio/state.svelte.ts');
		const spec = {
			description: 'Fixture character',
			name: 'Scope fixture',
			seed: 1,
			size: 48,
			directions: [{ id: 'south' as const }],
			activityScope: 'scope-one'
		};
		creates.push({
			id: 'rig-scope',
			spec,
			error: 'Fixture stopped',
			running: false,
			projectId: '',
			progress: null,
			views: []
		});
		reviewFailedCreate('rig-scope');
	});
	const sheet = characterPanel(page);
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const rows = peek(page).locator('.peek-call');
	await expect(rows).toHaveCount(1);
	await expect(rows).toContainText('Own operation request');
	await expect(peek(page)).not.toContainText('Unrelated operation request');
	await peek(page).getByRole('button', { name: 'Show background calls', exact: true }).click();
	await expect(rows).toHaveCount(2);
	await expect(rows.filter({ hasText: '/balance' })).toContainText(
		'Shared automatic balance refresh'
	);
	await expect(peek(page)).not.toContainText('Unrelated operation request');
	await expect(peek(page).locator('footer')).toContainText('2 gens');
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const copied = await page.evaluate(() => sessionStorage.getItem('api-peek-copy'));
	const exported = JSON.parse(copied!) as {
		calls: { endpoint: string; body: unknown }[];
		totals: { generations: number };
	};
	expect(exported.calls).toHaveLength(2);
	expect(exported.calls.map((call) => call.endpoint)).toEqual(['/create-character-v3', '/balance']);
	expect(exported.calls[0].body).toEqual({ description: 'Own fixture request' });
	expect(exported.totals.generations).toBe(2);
	expect(requests).toEqual([]);
});

test('mirrored saved requests show their payload and updated charge without sending them again', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const dbPath = '/src/lib/store/db.ts',
			queuePath = '/src/lib/pixellab/queue.ts',
			statePath = '/src/studio/state.svelte.ts';
		const db = await import(dbPath),
			{ queue } = await import(queuePath),
			{ ui } = await import(statePath);
		await db.put('jobs', 'mirrored-request', {
			id: 'mirrored-request',
			label: 'Mirrored character',
			method: 'POST',
			endpoint: '/create-character-v3',
			params: { description: 'a saved dwarf request', seed: 17 },
			inputs: [],
			requestHash: 'offline-fixture',
			state: 'done',
			attempts: 1,
			requestStarted: true,
			nextAt: 0,
			createdAt: 1000,
			submittedAt: 1001,
			finishedAt: 1002,
			gens: 2,
			usd: 0,
			jobs: [
				{
					id: 'mirrored-job',
					status: 'completed',
					done: true,
					results: [],
					usage: { type: 'generations', generations: 2 }
				},
				{
					id: 'mirrored-failed-job',
					status: 'failed',
					done: true,
					results: [],
					failedAtProvider: true,
					errorCode: 3006,
					error: 'Generation failed (PixelLab code 3006)',
					usage: { type: 'generations', generations: 0 }
				}
			]
		});
		queue.role = 'follower';
		await queue.sync();
		ui.sheet = 'activity';
	});
	const activity = page.getByRole('dialog', { name: 'Activity', exact: true });
	await activity
		.locator('.sheet-head')
		.getByRole('button', { name: 'Inspect API calls', exact: true })
		.click();
	const scope = peek(page).locator('.scope-toggle').filter({ hasText: 'mirrored-request' });
	if ((await scope.count()) && (await scope.getAttribute('aria-expanded')) === 'false')
		await scope.click();
	await peek(page).getByRole('button', { name: 'Copy ID mirrored-request', exact: true }).click();
	await expect(peek(page).getByRole('status')).toHaveText('ID copied');
	expect(await page.evaluate(() => sessionStorage.getItem('api-peek-copy'))).toBe(
		'mirrored-request'
	);
	await expect(peek(page).locator('.peek-call')).toHaveCount(1);
	await expect(peek(page).locator('footer')).toContainText('2 gens');
	await peek(page).locator('.peek-call > summary').click();
	const endpoint = peek(page).getByRole('button', {
		name: /^Copy endpoint POST \/create-character-v3/
	});
	await endpoint.click();
	await expect(peek(page).getByRole('status')).toHaveText(/^Endpoint copied: POST/);
	expect(await page.evaluate(() => sessionStorage.getItem('api-peek-copy'))).toBe(
		'/create-character-v3'
	);
	await page.evaluate(async () => {
		navigator.clipboard.writeText = async () => {
			throw new DOMException('Clipboard unavailable', 'NotAllowedError');
		};
	});
	await endpoint.press('Space');
	await expect(peek(page).getByRole('status')).toHaveText(
		'Could not copy automatically. Use the endpoint field to copy manually.'
	);
	const manual = peek(page).getByRole('textbox', { name: 'Endpoint for manual copy' });
	await expect(manual).toBeFocused();
	await expect(manual).toHaveAttribute('readonly', '');
	await expect(manual).toHaveValue('/create-character-v3');
	expect(
		await manual.evaluate((field: HTMLInputElement) =>
			field.value.slice(field.selectionStart!, field.selectionEnd!)
		)
	).toBe('/create-character-v3');
	await expect(peek(page).locator('.request-endpoint code')).toBeVisible();
	const download = page.waitForEvent('download');
	await peek(page).getByRole('button', { name: 'Copy all calls', exact: true }).click();
	expect((await download).suggestedFilename()).toBe('pixeldoll-calls.json');
	await expect(peek(page).getByRole('status')).toHaveText('Saved calls as JSON');
	await expect(peek(page)).toContainText('Saved request');
	await expect(peek(page)).toContainText('a saved dwarf request');
	await expect(peek(page)).toContainText(
		'Job mirrored-failed-job failed: Generation failed (PixelLab code 3006)'
	);
	await page.evaluate(async () => {
		const dbPath = '/src/lib/store/db.ts',
			queuePath = '/src/lib/pixellab/queue.ts';
		const db = await import(dbPath),
			{ queue } = await import(queuePath);
		const record = await db.get('jobs', 'mirrored-request');
		record.jobs[0].usage.generations = 3;
		record.gens = 3;
		await db.put('jobs', record.id, record);
		await queue.sync();
	});
	await expect(peek(page).locator('footer')).toContainText('3 gens');
	await expect(peek(page).locator('.peek-call')).toHaveCount(1);
	expect(requests).toEqual([]);
});

for (const sameUrl of [false, true])
	test(`refreshing a library character downloads fresh previews with ${sameUrl ? 'the same' : 'a changed'} URL`, async ({
		page,
		context
	}, info) => {
		let version = 0;
		let failPreview: false | 'http' | 'image' = false;
		let releasePreview!: () => void, requestedPreview!: () => void;
		const heldPreview = new Promise<void>((resolve) => {
				releasePreview = resolve;
			}),
			previewRequested = new Promise<void>((resolve) => {
				requestedPreview = resolve;
			});
		const downloads: string[] = [];
		const uuid = '5352683c-54aa-4617-b303-e942e472c66d';
		const png = Buffer.from(
			await encodePngBytes({ w: 1, h: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) })
		);
		await context.addInitScript(() => {
			const requests: { cache: RequestCache; credentials: RequestCredentials }[] = [];
			Object.defineProperty(window, '__previewFetchOptions', { value: requests });
			const fetch = window.fetch;
			window.fetch = (input, options) => {
				const href =
					typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				const url = new URL(href, document.baseURI);
				if (url.hostname === 'api.pixellab.ai' && url.pathname.startsWith('/preview-')) {
					const request = new Request(input, options);
					requests.push({ cache: request.cache, credentials: request.credentials });
				}
				return fetch.call(window, input, options);
			};
		});
		await context.addCookies([
			{
				name: 'preview-cookie',
				value: 'must-not-send',
				domain: 'api.pixellab.ai',
				path: '/',
				secure: true,
				sameSite: 'None'
			}
		]);
		await context.route('https://api.pixellab.ai/**', async (route) => {
			const path = new URL(route.request().url()).pathname;
			expect(route.request().method()).toBe('GET');
			if (path === '/v2/balance')
				await route.fulfill({
					json: { subscription: { generations: 100, total: 100 }, credits: { usd: 0 } }
				});
			else if (path === '/v2/characters') {
				version++;
				await route.fulfill({
					json: {
						total: 1,
						characters: [
							{
								id: uuid,
								name: 'Refresh fixture',
								directions: 4,
								animation_count: 1,
								preview_url: `https://api.pixellab.ai/preview-${sameUrl ? 1 : version}.png`
							}
						]
					}
				});
			} else if (/^\/preview-[12]\.png$/.test(path)) {
				expect(route.request().headers().authorization).toBeUndefined();
				expect(route.request().headers().cookie).toBeUndefined();
				downloads.push(path);
				if (downloads.length === 1) {
					requestedPreview();
					await heldPreview;
				}
				if (failPreview === 'http')
					await route.fulfill({ status: 503, body: 'Preview unavailable' });
				else
					await route.fulfill({
						contentType: 'image/png',
						body: failPreview === 'image' ? Buffer.from('not a PNG') : png
					});
			} else {
				await route.abort();
				throw new Error(`Unexpected fixture request ${path}`);
			}
		});
		await openStudio(
			page,
			info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
		);
		await expect(page.locator('.world-actors').first()).toBeVisible();
		await page.evaluate(async () => {
			const appPath = '/src/lib/app.svelte.ts',
				statePath = '/src/studio/state.svelte.ts';
			const { setKey } = await import(appPath),
				{ ui } = await import(statePath);
			setKey('offline-fixture-not-a-key', false);
			ui.sheet = 'importPixelLab';
		});
		const image = page.locator('.library-character img');
		await previewRequested;
		try {
			await expect(image).toBeHidden();
			expect(
				await page.locator('.preview-frame').evaluate((node) => {
					const box = node.getBoundingClientRect();
					return { width: box.width, height: box.height };
				})
			).toEqual({ width: 48, height: 48 });
		} finally {
			releasePreview();
		}
		await expect
			.poll(() =>
				image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
			)
			.toBe(1);
		await expect(image).toBeVisible();
		expect(
			await page.locator('.preview-frame').evaluate((node) => {
				const box = node.getBoundingClientRect();
				return { width: box.width, height: box.height };
			})
		).toEqual({ width: 48, height: 48 });
		await expect(image).toHaveAttribute('src', /^blob:/);
		const firstSource = await image.getAttribute('src');
		await page.getByRole('button', { name: 'Refresh', exact: true }).click();
		await expect
			.poll(() => downloads)
			.toEqual(['/preview-1.png', sameUrl ? '/preview-1.png' : '/preview-2.png']);
		await expect
			.poll(() =>
				image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
			)
			.toBe(1);
		await expect(image).toHaveAttribute('src', /^blob:/);
		expect(await image.getAttribute('src')).not.toBe(firstSource);
		expect(
			await page.evaluate(async (url) => {
				try {
					await fetch(url!);
					return true;
				} catch {
					return false;
				}
			}, firstSource)
		).toBe(false);
		await page
			.locator('.sheet-head')
			.getByRole('button', { name: 'Inspect API calls', exact: true })
			.click();
		await peek(page)
			.getByRole('button', { name: 'Refresh character library', exact: true })
			.click();
		await peek(page).getByRole('button', { name: 'Show background calls', exact: true }).click();
		await expect(
			peek(page).locator('.peek-call > summary').filter({ hasText: 'preview-' })
		).toHaveCount(2);
		await page.keyboard.press('Escape');
		if (sameUrl) {
			failPreview = 'http';
			await page.getByRole('button', { name: 'Refresh', exact: true }).click();
			await expect(
				page.getByRole('img', { name: 'Preview unavailable. Refresh to retry.', exact: true })
			).toBeVisible();
			await expect(image).toBeHidden();
			failPreview = false;
			await page.getByRole('button', { name: 'Refresh', exact: true }).click();
			await expect(image).toBeVisible();
			await expect
				.poll(() =>
					image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
				)
				.toBe(1);
			await expect(
				page.getByRole('img', { name: 'Preview unavailable. Refresh to retry.', exact: true })
			).toHaveCount(0);
			failPreview = 'image';
			await page.getByRole('button', { name: 'Refresh', exact: true }).click();
			await expect(
				page.getByRole('img', { name: 'Preview unavailable. Refresh to retry.', exact: true })
			).toBeVisible();
			await expect(image).toBeHidden();
			failPreview = false;
			await page.getByRole('button', { name: 'Refresh', exact: true }).click();
			await expect(image).toBeVisible();
			await expect
				.poll(() =>
					image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth)
				)
				.toBe(1);
		}
		const lastSource = await image.getAttribute('src');
		// Routing disables Chromium's HTTP cache and may omit synthesized cache headers. Check the actual Fetch API contract.
		expect(
			await page.evaluate(
				() =>
					(
						window as unknown as {
							__previewFetchOptions: { cache: RequestCache; credentials: RequestCredentials }[];
						}
					).__previewFetchOptions
			)
		).toEqual(
			Array.from({ length: sameUrl ? 6 : 2 }, () => ({ cache: 'no-store', credentials: 'omit' }))
		);
		await page
			.getByRole('dialog', { name: 'Import from PixelLab', exact: true })
			.getByRole('button', { name: 'Close', exact: true })
			.click();
		expect(
			await page.evaluate(async (url) => {
				try {
					await fetch(url!);
					return true;
				} catch {
					return false;
				}
			}, lastSource)
		).toBe(false);
	});

test('attached phone peeks stay above their sheet and dismiss without losing the draft', async ({
	page,
	context
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await newCharacter(page);
	await expectSinglePeek(page);
	const sheet = characterPanel(page);
	const prompt = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await prompt.fill('a tiny woodland ranger');
	const inspect = sheet.getByRole('button', { name: 'Inspect API calls', exact: true });
	await inspect.click();
	await expect(peek(page)).toBeVisible();
	await expect(peek(page)).toHaveAttribute('data-positioned', '');
	await expect(peek(page).locator('.bu-popover-arrow')).toBeVisible();
	const firstCall = peek(page).locator('.peek-call').first();
	await firstCall.locator(':scope > summary').click();
	const copyEndpoint = firstCall.getByRole('button', { name: /^Copy endpoint / });
	await copyEndpoint.scrollIntoViewIfNeeded();
	const target = (await copyEndpoint.boundingBox())!;
	expect(target.width).toBeGreaterThanOrEqual(44);
	expect(target.height).toBeGreaterThanOrEqual(44);
	const touch = await context.newCDPSession(page);
	await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [{ x: target.x + target.width / 2, y: target.y + target.height / 2 }]
	});
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect(peek(page).getByRole('status')).toHaveText(/^Endpoint copied:/);
	await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await touch.detach();
	// New character is a screen, not a dialog: the nonmodal native popover opens no dialog of its own.
	await expect(page.locator('dialog[open]')).toHaveCount(0);
	for (const viewport of [
		{ width: 390, height: 844 },
		{ width: 320, height: 700 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(viewport);
		await expectSinglePeek(page);
		// The trigger now scrolls with New character's form, and a peek whose trigger a resize scrolls out of view closes
		// by design (focus.ts); reopen it from the trigger, back in view, to check where it attaches.
		if (!(await peek(page).count())) await inspect.click();
		await expect(peek(page)).toBeVisible();
		await expect(async () => {
			// the popover repositions on the next resize frame
			const bounds = await peek(page).boundingBox();
			const pointer = await peek(page).locator('.bu-popover-arrow').boundingBox();
			const trigger = await inspect.boundingBox();
			const side = await peek(page).getAttribute('data-side');
			expect(bounds).not.toBeNull();
			expect(pointer).not.toBeNull();
			expect(trigger).not.toBeNull();
			expect(bounds!.x).toBeGreaterThanOrEqual(0);
			expect(bounds!.y).toBeGreaterThanOrEqual(0);
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
			expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
			const gap =
				side === 'top'
					? trigger!.y - pointer!.y - pointer!.height
					: side === 'bottom'
						? pointer!.y - trigger!.y - trigger!.height
						: side === 'left'
							? trigger!.x - pointer!.x - pointer!.width
							: pointer!.x - trigger!.x - trigger!.width;
			expect(Math.abs(gap)).toBeLessThanOrEqual(2);
		}).toPass();
	}
	await page.keyboard.press('Escape');
	await expect(peek(page)).toHaveCount(0);
	await expect(sheet).toBeVisible();
	await expect(prompt).toHaveValue('a tiny woodland ranger');
	await inspect.click();
	await expect(peek(page)).toBeVisible();
	const lastControl = peek(page)
		.locator(':is(button:not([disabled]), summary, [tabindex="0"]):visible')
		.last();
	await lastControl.focus();
	await expect(lastControl).toBeFocused();
	await page.keyboard.press('Tab');
	await expect
		.poll(() => peek(page).evaluate((element) => element.contains(document.activeElement)))
		.toBe(false);
	await peek(page).getByRole('button', { name: 'Close API calls', exact: true }).click();
	await expect(prompt).toHaveValue('a tiny woodland ranger');
	await expect(page.locator('dialog[open]')).toHaveCount(0);
	// Leaving keeps the typed draft for the next visit instead of asking to discard it.
	// Opened from the Studio, Back returns there.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	expect(requests).toEqual([]);
});
