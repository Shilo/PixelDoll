import { creationPanel, openStudio, openAccount } from './immersive-helpers.ts';
import { customPreset } from './character-presets.ts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASE_BODY, UNDERWEAR_BODY } from '../../src/studio/model.ts';

// Real UI and fetch serialization, fake transport. Every create POST is captured then refused before any generation.
// Direction source plans are inspected separately: the initial V3 POST intentionally generates all eight originals.
test.use({ baseURL: `http://127.0.0.1:${process.env.DEV_PORT ?? '5298'}` });
test.setTimeout(180_000);
type Body = {
	description: string;
	image_size: { width: number; height: number };
	view: string;
	seed: number;
	[key: string]: unknown;
};
type PlanCall = {
	method: string;
	path: string;
	body?: { direction?: string; directions?: string[]; n_directions?: number };
};

async function setup(page: Page) {
	const posted: Body[] = [],
		unexpected: string[] = [];
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		localStorage.setItem('pixeldoll.developerMode', '1');
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText: async (text: string) => sessionStorage.setItem('matrix-copy', text) }
		});
	});
	await page.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request(),
			path = new URL(request.url()).pathname;
		if (request.method() === 'GET' && path === '/v2/balance') {
			await route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: {
						type: 'generations',
						status: 'active',
						plan: 'Tier 3: fixture',
						generations: 10000,
						total: 10000
					}
				}
			});
		} else if (request.method() === 'POST' && path === '/v2/create-character-v3') {
			posted.push(JSON.parse(request.postData()!) as Body);
			await route.fulfill({ status: 422, json: { detail: 'Offline matrix capture complete' } });
		} else {
			unexpected.push(`${request.method()} ${path}`);
			await route.abort();
		}
	});
	await openStudio(page, '/');
	await openAccount(page);
	const connection = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	await connection
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('offline-matrix-not-a-real-key');
	await connection.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(connection).toHaveCount(0);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const sheet = creationPanel(page, 'New character');
	await sheet
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Local library name only');
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A calm face');
	async function submit(seed: string) {
		const before = posted.length;
		await openAdvanced(sheet); // Seed is under Advanced
		await sheet.getByRole('textbox', { name: 'Seed', exact: true }).fill(seed);
		await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
		await expect.poll(() => posted.length).toBe(before + 1);
		await expect(sheet).toContainText('Offline matrix capture complete');
		const body = posted[before];
		expect(Object.keys(body).sort()).toEqual([
			'description',
			'image_size',
			'no_background',
			'seed',
			'template_id',
			'view'
		]);
		expect(body.template_id).toBe('mannequin');
		expect(body.no_background).toBe(true);
		expect(body).not.toHaveProperty('name');
		expect(body).not.toHaveProperty('projectId');
		expect(body).not.toHaveProperty('reference_image');
		expect(body).not.toHaveProperty('direction_images');
		expect(body).not.toHaveProperty('n_directions'); // V3's from-scratch default is eight, independent of kept views.
		expect(unexpected).toEqual([]);
		await sheet.getByRole('button', { name: 'Edit setup…', exact: true }).click();
		await expect(
			sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
		).toBeVisible();
		return body;
	}
	return { sheet, submit, posted };
}

/** Opens New character's Advanced section (seed, frame, exact prompt, API calls) when it is closed. */
async function openAdvanced(sheet: Locator) {
	const row = sheet.getByRole('button', { name: /^Advanced/, expanded: false });
	if (await row.count()) await row.click();
}
/** The exact prompt lives in Advanced now that the Appearance and Prompt tabs are gone. */
async function exactPrompt(sheet: Locator) {
	await openAdvanced(sheet);
	return sheet.getByRole('textbox', { name: 'Exact prompt', exact: true });
}

/** Creation plans one artwork draw. Per-direction preparation belongs to the later action that needs it. */
async function plannedCreation(page: Page, sheet: Locator) {
	await openAdvanced(sheet);
	await sheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const peek = page.locator('[popover][aria-label="API calls"]:popover-open');
	await peek.getByRole('button', { name: 'Copy all calls', exact: true }).click();
	const plan = JSON.parse((await page.evaluate(() => sessionStorage.getItem('matrix-copy')))!) as {
		format: string;
		calls: PlanCall[];
	};
	expect(plan.format).toBe('pixeldoll-calls/1');
	const purchases = plan.calls.filter((call) => call.method === 'POST');
	expect(purchases.map((call) => call.path)).toEqual(['/create-character-v3']);
	expect(purchases[0].body).not.toHaveProperty('direction_images');
	await peek.getByRole('button', { name: 'Close API calls', exact: true }).click();
}

// Unit tests cover combinations. Exercise one complete request per distinct prompt path.
test('creator controls and exact custom text reach the initial HTTP JSON', async ({ page }) => {
	const { sheet, submit, posted } = await setup(page);
	const clothing = sheet.getByRole('radiogroup', { name: 'Base clothing' });
	const underwear = clothing.getByRole('radio', { name: 'Underwear', exact: true });
	const nothingWorn = clothing.getByRole('radio', { name: 'Nothing worn', exact: true });
	const create = sheet.getByRole('button', { name: 'Create character', exact: true });
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await expect(underwear).toBeChecked();
	// The untouched template in either base clothing describes no character yet, so nothing can be bought.
	await details.fill('');
	await expect(create).toBeDisabled();
	await nothingWorn.click();
	await expect(create).toBeDisabled();
	await underwear.click();
	await details.fill('A calm face');

	expect((await submit('343')).description).toBe(`A calm face\n${UNDERWEAR_BODY}`);
	await underwear.focus();
	await page.keyboard.press('ArrowRight');
	await expect(nothingWorn).toBeChecked();
	await sheet
		.getByRole('radiogroup', { name: 'Skin', exact: true })
		.getByRole('radio', { name: 'Tan', exact: true })
		.click();
	await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await customPreset(sheet, 'Direction presets').click();
	await sheet.getByRole('button', { name: 'W direction', exact: true }).click();
	await expect(sheet.locator('.direction[aria-pressed=true]')).toHaveCount(1);
	await openAdvanced(sheet); // Frame size is under Advanced
	const body = sheet.getByRole('spinbutton', { name: 'Body size', exact: true }),
		frame = sheet.getByRole('spinbutton', { name: 'Frame size', exact: true });
	await customPreset(sheet, 'Body size presets').click();
	await body.fill('73');
	await expect(create).toBeDisabled();
	expect(posted).toHaveLength(1);
	await body.fill('76');
	await expect(frame).toHaveValue('96');
	await frame.fill('129');
	await sheet
		.getByRole('radiogroup', { name: 'Camera', exact: true })
		.getByRole('radio', { name: 'High top-down', exact: true })
		.click();
	await plannedCreation(page, sheet);
	expect(await submit('0')).toMatchObject({
		view: 'high top-down',
		seed: 0,
		image_size: { width: 76, height: 76 },
		description: `A calm face\nSkin: Tan\n${BASE_BODY}`
	});
	const exact = '  My exact custom prompt.\n\nKeep this spacing  \nKind: Orc\n';
	await (await exactPrompt(sheet)).fill(exact);
	// Neither choice claims a body line the text no longer has.
	await expect(clothing.getByRole('radio', { checked: true })).toHaveCount(0);
	await expect(sheet.getByText('This prompt sets no base clothing')).toBeVisible();
	const custom = await submit('');
	expect(custom.description).toBe(exact);
	expect(Number.isInteger(custom.seed) && custom.seed >= 1 && custom.seed <= 2_000_000_000).toBe(
		true
	);
});
