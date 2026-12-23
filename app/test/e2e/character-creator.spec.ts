import {
	openStudio,
	reloadStudio,
	equipmentMode,
	openAccount,
	noDisabledHover,
	creationPanel
} from './immersive-helpers.ts';
import { customPreset } from './character-presets.ts';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { CharacterApi } from '../fixtures/character-api.ts';
import { readFile } from 'node:fs/promises';
import { unzip } from '../../src/lib/store/zip.ts';
import { flipH } from '../../src/lib/rig/mirror.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import type { Manifest } from '../../src/lib/store/manifest.ts';
import { BASE_BODY, UNDERWEAR_BODY } from '../../src/studio/model.ts';
import { paintedPixels } from '../../src/studio/experience/bounds.ts';
import { modelPicker } from './model-picker.ts';
const fulfill = async (route: Route, response: Response) =>
	route.fulfill({
		status: response.status,
		headers: Object.fromEntries(response.headers),
		body: Buffer.from(await response.arrayBuffer())
	});

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText: async (text: string) => sessionStorage.setItem('creator-copy', text) }
		});
	});
	await context.route('https://*.pixellab.ai/**', (route) => route.abort()); // stay offline by default; a test's own route overrides this
});
async function open(page: Page, navigate = true) {
	if (navigate) await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const panel = creationPanel(page, 'New character');
	await expect(panel).toBeVisible();
	return panel;
}
async function characterImportMenu(page: Page) {
	await page
		.locator('.experience-header')
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	return page.getByRole('menu', { name: 'Import character', exact: true });
}
/** Leaves New character by its Back control: to Characters, or to the character it was opened from. */
const back = (page: Page) => page.getByRole('button', { name: /^Back to / }).click();
/** Opens New character's Advanced section (model, frame, seed, exact prompt) unless it is open. */
async function advanced(panel: Locator) {
	const row = panel.getByRole('button', { name: /^Advanced/ });
	if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
}
/** A prompt field with its own Copy, Enhance and Undo, found by the field's name. */
const promptField = (panel: Locator, name: string) =>
	panel
		.locator('.prompt-field')
		.filter({ has: panel.page().getByRole('textbox', { name, exact: true }) });
/** Picks a trait's option (Kind, Build, Proportions, Skin), now radios instead of a select. */
const pick = (panel: Locator, name: string, option: string) =>
	panel
		.getByRole('radiogroup', { name, exact: true })
		.getByRole('radio', { name: option, exact: true })
		.click();
/** A trait's checked option. */
const trait = (panel: Locator, name: string) =>
	panel.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { checked: true });
async function connect(page: Page) {
	await page
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('offline-fixture-not-a-real-key');
	await page
		.getByRole('dialog', { name: 'Connect PixelLab' })
		.getByRole('button', { name: 'Connect', exact: true })
		.click();
}

test('four overlapping creations keep independent rows and only the uninterrupted screen goes Ready', async ({
	page,
	context
}) => {
	test.setTimeout(120_000);
	const api = new CharacterApi();
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const gates = new Map(
		[1, 2, 3, 4].map((seed) => {
			let resolve!: () => void;
			const promise = new Promise<void>((release) => (resolve = release));
			return [seed, { promise, resolve }];
		})
	);
	const waiting = new Set<number>();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		const method = request.method();
		const body = request.postDataJSON();
		if (method === 'POST' && path === '/v2/create-character-v3' && body?.seed) {
			waiting.add(body.seed);
			await gates.get(body.seed)!.promise;
		}
		await fulfill(route, await api.handle(method, request.url(), body));
	});
	const sheet = await open(page);
	const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	const create = sheet.getByRole('button', { name: 'Create character', exact: true });
	const ready = sheet.getByRole('button', { name: 'Open character', exact: true });
	const library = page.getByRole('complementary', { name: 'Your characters' });
	const row = (seed: number) =>
		library.locator('.character-row').filter({ hasText: `Run ${seed}` });
	const saved = (seed: number) => row(seed).and(library.locator('[aria-pressed]'));
	try {
		for (const seed of [1, 2, 3, 4]) {
			if (seed > 1) await open(page, false);
			await expect(name).toHaveValue('');
			await expect(details).toHaveValue('');
			await name.fill(`Run ${seed}`);
			await details.fill(`A friendly humanoid scout holding lantern number ${seed}`);
			await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
			await advanced(sheet);
			await sheet.getByRole('textbox', { name: 'Seed', exact: true }).fill(String(seed));
			await create.click();
			if (seed === 1) await connect(page);
			await expect(
				sheet.getByRole('heading', { name: `Drawing Run ${seed}`, exact: true })
			).toBeVisible();
			if (seed < 4) {
				// Leaving mid-run detaches the screen; the run carries on as a pending row in the Characters list.
				await back(page);
				if (seed === 1) await page.getByRole('button', { name: 'Characters', exact: true }).click();
				await expect(row(seed).getByRole('progressbar')).toBeVisible();
				await expect(row(seed).getByRole('button')).toHaveCount(0);
			}
		}
		await expect.poll(() => [...waiting].sort(), { timeout: 60_000 }).toEqual([1, 2, 3, 4]);
		// The creation screen stands in for the Characters list, so the other runs are checked there after leaving.
		gates.get(2)!.resolve();
		await expect(ready).toHaveCount(0);
		await expect(sheet.getByRole('heading', { name: 'Drawing Run 4', exact: true })).toBeVisible();
		gates.get(4)!.resolve();
		await expect(ready).toBeVisible();
		await expect(sheet.getByRole('heading', { name: 'Run 4 is ready', exact: true })).toBeVisible();
		await back(page);
		await expect(saved(2)).toHaveCount(1);
		await expect(saved(4)).toHaveCount(1);
		expect(await library.locator('.pending-character').count()).toBe(2);
		await expect(row(1)).toContainText(/\d+×\d+ px frame/);
		await expect(row(1)).toContainText('2 directions');
		await expect(
			library.getByRole('progressbar', { name: /Run 1/, includeHidden: true })
		).toHaveAttribute('aria-valuetext', 'Drawing your character');
		await open(page, false);
		await expect(name).toHaveValue('');
		await details.fill('A draft that should remain open');
		for (const seed of [3, 1]) gates.get(seed)!.resolve();
		await expect(details).toHaveValue('A draft that should remain open');
		await expect(ready).toHaveCount(0);
		// Leaving keeps the typed draft without asking, the finished runs are saved, and New character restores it.
		await back(page);
		await expect(page.getByRole('alertdialog')).toHaveCount(0);
		for (const seed of [1, 2, 3, 4]) await expect(saved(seed)).toHaveCount(1);
		await open(page, false);
		await expect(details).toHaveValue('A draft that should remain open');
		await expect(ready).toHaveCount(0);
		const posts = api.calls.filter((call) => call.path === '/v2/create-character-v3');
		expect(posts.map((call) => call.body?.seed).sort()).toEqual([1, 2, 3, 4]);
		expect(errors).toEqual([]);
	} finally {
		for (const gate of gates.values()) gate.resolve();
	}
});

offlineCreation({ preset: 'Unique 8', size: 128, frame: 256, reverse: false, rows: 8 });

test.describe('creation safety', () => {
	test.use({ baseURL: `http://127.0.0.1:${process.env.DEV_PORT ?? '5298'}` });

	for (const [body, template, humanoid] of [
		['Four-legged', 'lion', false],
		['Humanoid', 'mannequin', true]
	] as const) {
		test(`Draw preserves the ${body} rig and Skeleton V3 eligibility after import and reload`, async ({
			page
		}) => {
			const requests: string[] = [];
			await page.route('https://*.pixellab.ai/**', (route) => {
				requests.push(route.request().method());
				return route.abort();
			});
			const panel = await open(page);
			const name = 'Juniper';
			await panel
				.getByRole('textbox', { name: 'Character name (optional)', exact: true })
				.fill(name);
			await panel.getByRole('link', { name: 'Body', exact: true }).click();
			await panel.getByRole('radio', { name: body, exact: true }).click();
			const menu = await characterImportMenu(page);
			await menu.getByRole('menuitem', { name: 'Draw…', exact: true }).click();
			await expect(page.getByRole('dialog', { name: `Draw ${name}`, exact: true })).toBeVisible();
			// Supply the strokes at the editor boundary. Save builds the real ZIP for the import preview.
			await page.evaluate(async () => {
				const drawingPath = '/src/studio/drawing.svelte.ts',
					imagePath = '/src/lib/image/png.ts';
				const { drawing, closeDrawing } = (await import(
					drawingPath
				)) as typeof import('../../src/studio/drawing.svelte.ts');
				const { makeImg } = (await import(
					imagePath
				)) as typeof import('../../src/lib/image/png.ts');
				const request = drawing.request!;
				const sprite = makeImg(request.width, request.height);
				for (let y = 16; y < 28; y++)
					sprite.data.fill(255, (y * sprite.w + 12) * 4, (y * sprite.w + 30) * 4);
				await request.save(new Map(request.facings.map((dir) => [dir, [sprite]])));
				closeDrawing(true);
			});
			const importer = page.getByRole('dialog', { name: 'Import from file', exact: true });
			await expect(importer.getByLabel('Character name', { exact: true })).toHaveValue(name);
			await importer.getByRole('button', { name: 'Import character', exact: true }).click();
			await expect(importer).toHaveCount(0);
			const savedBody = () =>
				page.evaluate(async (name) => {
					const statePath = '/src/studio/state.svelte.ts',
						pricingPath = '/src/studio/movePricing.ts';
					const { store } = (await import(
						statePath
					)) as typeof import('../../src/studio/state.svelte.ts');
					const project = store.project;
					if (project?.manifest.name !== name) return null;
					const { moveModelFitsBody } = (await import(
						pricingPath
					)) as typeof import('../../src/studio/movePricing.ts');
					const { rig } = project.manifest;
					return {
						template: rig.template,
						skeletonV3: moveModelFitsBody('skeleton-v3', rig)
					};
				}, name);
			const expected = { template, skeletonV3: humanoid };
			await expect.poll(savedBody).toEqual(expected);
			await page.reload();
			await expect.poll(savedBody, { timeout: 15_000 }).toEqual(expected);
			expect(requests).toEqual([]);
		});
	}

	test('all quality notes remain visible and failed clips come first', async ({
		page,
		context
	}) => {
		await context.route('https://*.pixellab.ai/**', (route) => route.abort());
		await openStudio(page, '/');
		await expect(page.locator('.world-actors').first()).toBeVisible();
		await page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts';
			const state = (await import(statePath)) as typeof import('../../src/studio/state.svelte.ts');
			const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
			const id = await state.copyDemo();
			const warnings = ['walk/east: silhouette bottom differs up to 2 px from standing reference'];
			await db.update<import('../../src/lib/store/project.ts').StoredProject>(
				'projects',
				id,
				(rec) => {
					rec!.rigQa = {
						warnings,
						clips: {
							'walk/west': {
								fails: ['estimated arm-joint difference 2.7 px from requested pose; review']
							}
						}
					};
					return rec!;
				}
			);
			state.creates.push({
				id,
				projectId: id,
				spec: {
					description: 'Fixture',
					name: 'Fixture',
					seed: 1,
					size: 48,
					directions: [{ id: 'south' }]
				},
				running: false,
				error: '',
				progress: null,
				views: []
			});
			state.openNewCharacter();
			state.createPresentation.id = id;
		});
		const notes = page.locator('.quality-notes');
		await expect(notes).toHaveAttribute('open', '');
		await expect(notes.locator('li')).toHaveCount(2);
		await expect(notes.locator('li').first()).toContainText(
			'Walk West: the arms are about 2.7 px away from the requested pose'
		);
		await expect(notes.locator('li').last()).toContainText('Walk East: the feet are up to 2 px');
	});

	test('an attempt opened over an unsent draft never discards it', async ({ page, context }) => {
		await context.route('https://*.pixellab.ai/**', (route) => route.abort());
		const sheet = await open(page);
		const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		const showAttempt = () =>
			page.evaluate(async () => {
				const statePath = '/src/studio/state.svelte.ts';
				const state = (await import(
					statePath
				)) as typeof import('../../src/studio/state.svelte.ts');
				if (!state.creates.length)
					state.creates.push({
						id: 'stopped',
						spec: {
							description: 'Other',
							name: 'Other',
							seed: 1,
							size: 64,
							frame: 80,
							directions: [{ id: 'south' }]
						},
						running: false,
						projectId: '',
						progress: null,
						error: 'Stopped',
						views: []
					} as never);
				state.reviewFailedCreate('stopped');
			});
		const reopen = () =>
			page.evaluate(async () => {
				const statePath = '/src/studio/state.svelte.ts';
				const state = (await import(
					statePath
				)) as typeof import('../../src/studio/state.svelte.ts');
				state.openNewCharacter();
			});
		// Closing also steps back in the browser's history, which would close a screen opened before it lands.
		const closed = async () => {
			await expect(sheet).toHaveCount(0);
			await expect.poll(() => page.evaluate(() => history.state?.creator)).toBeUndefined();
		};
		await name.fill('Unsent hero');
		// Over the open form, then over nothing, as its notice and Activity do.
		for (let opened = 0; opened < 2; opened++) {
			await showAttempt();
			await expect(sheet.getByRole('button', { name: /^Edit setup/ })).toBeVisible();
			await back(page);
			await closed();
		}
		await reopen();
		await expect(name).toHaveValue('Unsent hero');
		// Leaving the form keeps it for this session only, so a reload after leaving opens a fresh form.
		await back(page);
		await closed();
		await page.reload();
		// Opened from the character, so the reload returns to it.
		await expect(page.getByRole('heading', { name: 'Adventurer', level: 1 })).toBeVisible({
			timeout: 20_000
		});
		await expect(sheet).toHaveCount(0);
		await reopen();
		await expect(name).toHaveValue('');
	});

	test('Edit setup restores the explicit seed of a failed creation after reload', async ({
		page,
		context
	}) => {
		const api = new CharacterApi();
		const sent: number[] = [];
		await context.route('https://*.pixellab.ai/**', async (route) => {
			const request = route.request();
			const url = new URL(request.url());
			if (request.method() === 'POST' && url.pathname === '/v2/create-character-v3') {
				sent.push(request.postDataJSON().seed);
				await route.fulfill({ status: 422, json: { message: 'Offline fixture stopped creation' } });
			} else
				await fulfill(
					route,
					await api.handle(request.method(), request.url(), request.postDataJSON())
				);
		});
		const sheet = await open(page);
		const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
		const seed = sheet.getByRole('textbox', { name: 'Seed', exact: true });
		await name.fill('Remember this setup');
		await details.fill('A plain human');
		await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
		const sprite = makeImg(16, 16);
		sprite.data.fill(255, 0, 512);
		await sheet.locator('.reference input[type=file]').setInputFiles({
			name: 'setup-hero.png',
			mimeType: 'image/png',
			buffer: Buffer.from(await encodePngBytes(sprite))
		});
		await expect(sheet.getByText('setup-hero.png', { exact: true })).toBeVisible();
		await advanced(sheet);
		await seed.fill('231');
		await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
		await connect(page);
		await expect(sheet.getByRole('button', { name: /^Edit setup/ })).toBeVisible();
		expect(sent).toEqual([231]);
		await page.reload();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const statePath = '/src/studio/state.svelte.ts';
					const state = (await import(
						statePath
					)) as typeof import('../../src/studio/state.svelte.ts');
					const run = state.creates.find(({ spec }) => spec.name === 'Remember this setup');
					if (!run || !run.error || run.running) return false;
					state.reviewFailedCreate(run.id);
					return true;
				})
			)
			.toBe(true);
		await sheet.getByRole('button', { name: /^Edit setup/ }).click();
		await expect(name).toHaveValue('Remember this setup');
		await expect(details).toHaveValue('A plain human');
		await expect(sheet.getByText('setup-hero.png', { exact: true })).toBeVisible();
		await advanced(sheet);
		await expect(seed).toHaveValue('231');
		expect(sent).toEqual([231]);
	});

	test('Edit setup opens the stopped attempt, and replaces an unsent draft only when told to', async ({
		page
	}) => {
		const sheet = await open(page);
		const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		await name.fill('Unsent hero');
		await page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts';
			const state = (await import(statePath)) as typeof import('../../src/studio/state.svelte.ts');
			state.creates.push({
				id: 'stopped',
				spec: {
					description: 'A calm wolf',
					exactPrompt: true,
					bodyType: 'four-legged',
					name: 'Wolf',
					seed: 1,
					size: 72,
					frame: 96,
					directions: [{ id: 'south' }]
				},
				running: false,
				projectId: '',
				progress: null,
				error: 'Stopped',
				views: []
			});
			state.reviewFailedCreate('stopped');
		});
		const saved = () =>
			page.evaluate(
				() => JSON.parse(localStorage.getItem('pixeldoll.studio.creatorDraft') ?? 'null')?.name
			);
		const edit = sheet.getByRole('button', { name: /^Edit setup/ });
		const question = page.getByRole('alertdialog', { name: 'Replace your unsent character?' });
		await edit.click();
		await question.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(edit).toBeVisible();
		expect(await saved()).toBe('Unsent hero');

		// Another tab types a newer one while the question is open: it is asked about again.
		await edit.click();
		await page.evaluate(() => {
			const key = 'pixeldoll.studio.creatorDraft';
			const draft = JSON.parse(localStorage.getItem(key)!);
			localStorage.setItem(key, JSON.stringify({ ...draft, name: 'Newer hero' }));
		});
		const replace = question.getByRole('button', { name: 'Replace', exact: true });
		await replace.click();
		await expect(question.getByRole('alert')).toBeVisible();
		expect(await saved()).toBe('Newer hero');
		await replace.click();
		await expect(name).toHaveValue('Wolf');
		await expect(
			sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
		).toHaveValue('A calm wolf');
		await expect(sheet.getByRole('radio', { name: 'Four-legged', exact: true })).toBeChecked();
		await expect.poll(saved).toBe('Wolf');

		// With no room to save its setup, the stopped attempt stays.
		await page.evaluate(async () => {
			const statePath = '/src/studio/state.svelte.ts';
			const state = (await import(statePath)) as typeof import('../../src/studio/state.svelte.ts');
			state.creates.push({
				id: 'second',
				spec: {
					description: 'A calm bear',
					exactPrompt: true,
					name: 'Bear',
					seed: 1,
					size: 64,
					directions: [{ id: 'south' }]
				},
				running: false,
				projectId: '',
				progress: null,
				error: 'Stopped',
				views: []
			});
			state.reviewFailedCreate('second');
			const setItem = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key, value) {
				if (key === 'pixeldoll.studio.creatorDraft')
					throw new DOMException('full', 'QuotaExceededError');
				setItem.call(this, key, value);
			};
		});
		await edit.click();
		await replace.click();
		await expect(name).toHaveValue('Bear');
		expect(
			await page.evaluate(async () => {
				const statePath = '/src/studio/state.svelte.ts';
				return (await import(statePath)).creates.map(({ id }: { id: string }) => id);
			})
		).toEqual(['second']);
	});

	for (const outcome of ['finishes', 'fails'] as const)
		test(`closing while Edit setup's deletion ${outcome} keeps a newer draft from another tab`, async ({
			page
		}) => {
			const sheet = await open(page);
			const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
			await name.fill('Unsent hero');
			await page.evaluate(async (outcome) => {
				const statePath = '/src/studio/state.svelte.ts';
				const state = (await import(
					statePath
				)) as typeof import('../../src/studio/state.svelte.ts');
				// Holds the deletion until the test lets it settle.
				const remove = IDBObjectStore.prototype.delete;
				IDBObjectStore.prototype.delete = function (key) {
					const request = remove.call(this, key);
					if (key === 'studio-create:stopped') {
						const settle = (type: string, on: boolean) =>
							Object.defineProperty(this.transaction, type, {
								set: (done: () => void) => {
									if (!on) return;
									document.documentElement.dataset.deleting = 'yes';
									addEventListener('settle-deletion', () => done(), { once: true });
								}
							});
						settle('oncomplete', outcome === 'finishes');
						settle('onabort', outcome === 'fails');
					}
					return request;
				};
				state.creates.push({
					id: 'stopped',
					spec: {
						description: 'A calm wolf',
						exactPrompt: true,
						bodyType: 'four-legged',
						name: 'Wolf',
						seed: 1,
						size: 72,
						frame: 96,
						directions: [{ id: 'south' }]
					},
					running: false,
					projectId: '',
					progress: null,
					error: 'Stopped',
					views: []
				});
				state.reviewFailedCreate('stopped');
			}, outcome);
			const saved = () =>
				page.evaluate(
					() => JSON.parse(localStorage.getItem('pixeldoll.studio.creatorDraft') ?? 'null')?.name
				);
			await sheet.getByRole('button', { name: /^Edit setup/ }).click();
			await page
				.getByRole('alertdialog', { name: 'Replace your unsent character?' })
				.getByRole('button', { name: 'Replace', exact: true })
				.click();
			await expect(page.locator('html')).toHaveAttribute('data-deleting', 'yes');
			expect(await saved()).toBe('Wolf');
			await back(page);
			await expect(sheet).toHaveCount(0);
			await page.evaluate(() => {
				const key = 'pixeldoll.studio.creatorDraft';
				const draft = JSON.parse(localStorage.getItem(key)!);
				localStorage.setItem(key, JSON.stringify({ ...draft, name: 'Newer hero' }));
				dispatchEvent(new Event('settle-deletion'));
			});
			const attempts = () =>
				page.evaluate(async () => {
					const statePath = '/src/studio/state.svelte.ts';
					const state = (await import(
						statePath
					)) as typeof import('../../src/studio/state.svelte.ts');
					return state.creates.map(({ running }) => running);
				});
			await expect.poll(attempts).toEqual(outcome === 'finishes' ? [] : [false]);
			await open(page, false);
			await expect(name).toHaveValue('Newer hero');
			expect(await saved()).toBe('Newer hero');
		});

	test('a missing reference image stops Create on a phone until it is added or given up', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const panel = await open(page);
		const sprite = makeImg(16, 16);
		sprite.data.fill(255, 0, 512);
		const image = {
			name: 'hero.png',
			mimeType: 'image/png',
			buffer: Buffer.from(await encodePngBytes(sprite))
		};
		const create = panel.getByRole('button', { name: 'Create character', exact: true });
		const without = panel.getByRole('button', { name: 'Continue without image', exact: true });
		const drop = panel.locator('.reference .drop');
		const savedId = () =>
			page.evaluate(
				() => JSON.parse(localStorage.getItem('pixeldoll.studio.creatorDraft') ?? '{}').referenceId
			);
		const loseSavedImage = async () => {
			await expect.poll(savedId).toBeTruthy();
			await page.evaluate(
				async (id) => {
					const path = '/src/lib/store/db.ts';
					const { del } = await import(path);
					await del('projects', `creator-reference:${id}`);
				},
				await savedId()
			);
			await page.reload();
		};
		// Nothing typed: the image alone is worth a reminder.
		await panel.locator('.reference input[type=file]').setInputFiles(image);
		await expect(create).not.toHaveAttribute('aria-disabled', 'true');
		// A reload while the screen is open restores the unsent reference with the draft.
		await expect.poll(savedId).toBeTruthy();
		await page.reload();
		await expect(panel.getByText('hero.png', { exact: true })).toBeVisible();
		await expect(create).not.toHaveAttribute('aria-disabled', 'true');
		await loseSavedImage();
		await expect(create).toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
		await expect(create).toHaveAccessibleDescription(/Choose your reference image again/);
		await expect(without).toBeVisible();
		// Create leads to the image, to add it again. It stays pressable, so the click is forced past Playwright's
		// aria-disabled check.
		await create.click({ force: true });
		await expect(drop).toBeFocused();
		const chooser = page.waitForEvent('filechooser');
		await drop.press('Enter');
		await (await chooser).setFiles(image);
		await expect(create).not.toHaveAttribute('aria-disabled', 'true');
		await expect(without).toHaveCount(0);
		await panel.getByRole('button', { name: 'Remove reference', exact: true }).click();
		// Taken out on purpose, so it is not missing.
		await expect(without).toHaveCount(0);

		const details = panel.getByRole('textbox', { name: 'Describe the character', exact: true });
		await details.fill('A calm hero');
		await panel.locator('.reference input[type=file]').setInputFiles(image);
		await expect(panel.getByText('hero.png', { exact: true })).toBeVisible();
		await loseSavedImage();
		await expect(create).toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
		await without.press('Enter');
		await expect(create).not.toHaveAttribute('aria-disabled', 'true');
		// Never Create itself: a held Enter would press it.
		await expect(drop).toBeFocused();
		await expect(details).toHaveValue('A calm hero');

		await page.evaluate(() => {
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (value, key) {
				if (String(key).startsWith('creator-reference:')) {
					IDBObjectStore.prototype.put = put;
					throw new DOMException('full', 'QuotaExceededError');
				}
				return put.call(this, value, key);
			};
		});
		await panel.locator('.reference input[type=file]').setInputFiles(image);
		await expect(
			panel.getByText('This image could not be saved with the draft.', { exact: false })
		).toBeVisible();
		await expect(panel.getByText('hero.png', { exact: true })).toBeVisible();
		await expect(create).not.toHaveAttribute('aria-disabled', 'true');
	});

	test('same seeded output creates separate projects and a resumed workflow preserves its identity', async ({
		page,
		context
	}) => {
		test.setTimeout(180_000);
		const api = new CharacterApi();
		await context.route('https://*.pixellab.ai/**', async (route) => {
			const req = route.request();
			await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
		});
		const sheet = await open(page);
		const configure = async (name: string) => {
			await sheet
				.getByRole('textbox', { name: 'Character name (optional)', exact: true })
				.fill(name);
			await sheet
				.getByRole('textbox', { name: 'Describe the character', exact: true })
				.fill('A plain human');
			await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
			await advanced(sheet); // Seed is under Advanced
			await sheet.getByRole('textbox', { name: 'Seed', exact: true }).fill('4242');
		};
		await configure('Keep my outfit');
		await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
		await connect(page);
		await expect(sheet.getByRole('button', { name: 'Open character', exact: true })).toBeVisible({
			timeout: 120_000
		});
		await sheet
			.getByRole('img', { name: /^Keep my outfit/ })
			.first()
			.click({ button: 'right' });
		const actions = sheet.getByRole('menu', { name: 'Actions for Keep my outfit', exact: true });
		await expect(actions.getByRole('menuitem', { name: 'Rename…', exact: true })).toBeVisible();
		await page.keyboard.press('Escape');
		await sheet.getByRole('button', { name: 'Open character', exact: true }).click();
		const first = await page.evaluate(async () => {
			const modulePath = '/src/lib/store/db.ts';
			const { all, update } = (await import(
				modulePath
			)) as typeof import('../../src/lib/store/db.ts');
			const records = await all<import('../../src/lib/store/project.ts').StoredProject>('projects');
			const rec = records.find((r) => r.manifest?.name === 'Keep my outfit')!;
			await update<typeof rec>('projects', rec.id, (current) => {
				current!.manifest.presets.push({
					id: 'precious-outfit',
					name: 'Saved outfit',
					items: { body: 'base' },
					variants: {}
				});
				return current!;
			});
			return rec.id;
		});
		await page.locator('.project-btn').click();
		await page
			.locator('#project-menu')
			.getByRole('button', { name: 'New character', exact: true })
			.click();
		await configure('Separate character');
		await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
		await expect(sheet.getByRole('button', { name: 'Open character', exact: true })).toBeVisible({
			timeout: 120_000
		});
		const saved = await page.evaluate(async () => {
			const modulePath = '/src/lib/store/db.ts';
			const { all } = (await import(modulePath)) as typeof import('../../src/lib/store/db.ts');
			return (await all<import('../../src/lib/store/project.ts').StoredProject>('projects')).filter(
				(r) => r.manifest?.name === 'Keep my outfit' || r.manifest?.name === 'Separate character'
			);
		});
		expect(saved).toHaveLength(2);
		expect(
			saved.find((r) => r.id === first)?.manifest.presets.some((p) => p.id === 'precious-outfit')
		).toBe(true);
		const second = saved.find((r) => r.id !== first)!;
		expect(second.manifest.name).toBe('Separate character');
		expect(api.calls.filter((c) => c.path === '/v2/create-character-v3')).toHaveLength(1); // cached art reused, local identities separate
		await page.evaluate(async () => {
			const modulePath = '/src/lib/store/db.ts';
			const { put, CREATE_DRAFT_PREFIX } = (await import(
				modulePath
			)) as typeof import('../../src/lib/store/db.ts');
			const statePath = '/src/studio/state.svelte.ts';
			const { creates, createPresentation, REQUEST_TEXT } = (await import(
				statePath
			)) as typeof import('../../src/studio/state.svelte.ts');
			const creating = creates.find((run) => run.id === createPresentation.id)!;
			const id = CREATE_DRAFT_PREFIX + creating.id;
			await put('projects', id, {
				id,
				spec: JSON.parse(JSON.stringify(creating.spec)),
				requestText: REQUEST_TEXT
			});
		});
		// The reload reopens New character on the resumed attempt, which finishes behind it.
		await page.reload();
		await expect
			.poll(
				async () =>
					page.evaluate(async () => {
						const modulePath = '/src/lib/store/db.ts';
						const { all, CREATE_DRAFT_PREFIX } = (await import(
							modulePath
						)) as typeof import('../../src/lib/store/db.ts');
						return !(await all<{ id: string }>('projects')).some((record) =>
							record.id.startsWith(CREATE_DRAFT_PREFIX)
						);
					}),
				{ timeout: 30_000 }
			)
			.toBe(true);
		expect(
			await page.evaluate(async () => {
				const modulePath = '/src/lib/store/db.ts';
				const { all } = (await import(modulePath)) as typeof import('../../src/lib/store/db.ts');
				return (await all<{ id: string; manifest?: unknown }>('projects')).filter(
					(r) => r.id.startsWith('rig-') && r.manifest
				).length;
			})
		).toBe(2);
		expect(api.calls.filter((c) => c.path === '/v2/create-character-v3')).toHaveLength(1);
	});
});

async function chooseSkeletonMove(sheet: Locator) {
	// Advanced is a side column toggle on wide sheets.
	const model = modelPicker(sheet);
	if (!(await model.isVisible())) await sheet.getByRole('button', { name: /^Advanced/ }).click();
	await model.selectOption('skeleton-v3');
}

test('Add a move queues behind the running move and runs it next', async ({ page, context }) => {
	test.setTimeout(150_000);
	const api = new CharacterApi();
	let held = true;
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		// keep the first move running: its pose jobs report processing until released, as a busy PixelLab queue does
		if (
			held &&
			path.startsWith('/v2/background-jobs/') &&
			api.calls.some((c) => c.path === '/v2/animate-with-skeleton-v3')
		)
			return route.fulfill({ json: { id: path.split('/').pop(), status: 'processing' } });
		await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A plain human');
	await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
	await connect(page);
	await sheet
		.getByRole('button', { name: 'Open character', exact: true })
		.click({ timeout: 90_000 });
	await equipmentMode(page, 'Moves');
	const newMove = page.getByRole('button', { name: 'New move…', exact: true });
	await newMove.click();
	const move = creationPanel(page, 'New move');
	await expect(page.getByRole('button', { name: /Add idle \+ walk/i })).toHaveCount(0);
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('walk');
	await move.getByRole('button', { name: /^Generate / }).click();
	// Paying lands on Moves with the move generating there.
	await expect(move).toHaveCount(0);
	await newMove.click();
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('walk');
	await expect(move).toContainText('Walk is already queued.');
	await expect(move.getByRole('button', { name: /^Queue Walk/ })).toBeDisabled();
	await expect(move.getByRole('button', { name: 'Inspect API calls', exact: true })).toHaveCount(0);
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('idle');
	await expect(move).toContainText('It waits for the move in progress, then runs by itself.');
	await move.getByRole('button', { name: /^Queue Idle/ }).click();
	await expect(move).toHaveCount(0);
	await expect(page.locator('.move-row', { hasText: 'Idle' })).toContainText('Queued');
	await page.locator('[data-trail="moves.openRunning"]').click();
	const progress = page.getByRole('dialog', { name: 'New move', exact: true });
	await expect(progress).toContainText('Queued next: Idle');
	await progress.getByRole('button', { name: 'Queue another move', exact: true }).click();
	const draft = move.getByRole('textbox', { name: 'Describe the motion', exact: true });
	await draft.fill('jump softly');
	held = false;
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	// Leaving keeps the typed prompt for the session without asking.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	// The creation screen covers the Moves list, so both moves are awaited there after leaving.
	await expect(
		page.locator('.move-list button').filter({ hasText: 'Idle' }).filter({ hasText: 'Review move' })
	).toBeVisible({
		timeout: 120_000
	});
	await newMove.click();
	await expect(draft).toHaveValue('jump softly');
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	await equipmentMode(page, 'States');
	await expect(page.getByRole('button', { name: /Idle Review move/ })).toHaveCount(0);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: /Walk Review move/ }).click();
	await review.getByRole('button', { name: 'Save move', exact: true }).click();
	await page.getByRole('button', { name: /Idle Review move/ }).click();
	await review.getByRole('button', { name: 'Save move', exact: true }).click();
	await expect(page.locator('.move-list .move-row b')).toHaveText(['Walk', 'Idle']);
});

test('a failed required measurement stops the queued idle without paying for an art reroll', async ({
	page,
	context
}) => {
	test.setTimeout(120_000);
	const api = new CharacterApi();
	let releaseMeasurement!: () => void;
	const measurement = new Promise<void>((resolve) => {
		releaseMeasurement = resolve;
	});
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request(),
			body = req.postDataJSON();
		if (new URL(req.url()).pathname === '/v2/estimate-skeleton') await measurement;
		const response = await api.handle(req.method(), req.url(), body);
		await fulfill(
			route,
			new URL(req.url()).pathname === '/v2/estimate-skeleton'
				? Response.json({ keypoints: [], usage: { type: 'generations', generations: 0.1 } })
				: response
		);
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A plain human');
	await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
	await connect(page);
	// Creation only draws. The failed joint check belongs to the move.
	await expect(sheet.getByRole('button', { name: 'Open character', exact: true })).toBeVisible({
		timeout: 90_000
	});
	expect(
		api.calls.filter(
			(c) => c.path === '/v2/estimate-skeleton' || c.path === '/v2/animate-with-skeleton-v3'
		)
	).toHaveLength(0);
	await expect(sheet.getByRole('button', { name: /Add idle \+ walk/i })).toHaveCount(0);
	await sheet.getByRole('button', { name: 'Open character', exact: true }).click();
	await equipmentMode(page, 'Moves');
	const newMove = page.getByRole('button', { name: 'New move…', exact: true });
	await newMove.click();
	const move = creationPanel(page, 'New move');
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('idle');
	await chooseSkeletonMove(move);
	await move.getByRole('button', { name: /^Generate / }).click();
	try {
		await newMove.click();
		await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('walk');
		await move.getByRole('button', { name: /^Queue Walk/ }).click();
	} finally {
		releaseMeasurement();
	}
	await page.locator('[data-trail="moves.openRunning"]').click();
	const progress = page.getByRole('dialog', { name: 'New move', exact: true });
	await expect(progress).toContainText(/no usable pose was found/i, { timeout: 90_000 });
	await expect(progress).toContainText('Queued next: Walk');
	expect(api.calls.filter((c) => c.path === '/v2/animate-with-skeleton-v3')).toHaveLength(0);
	const saved = await page.evaluate(
		() =>
			new Promise<string[][]>((resolve, reject) => {
				const r = indexedDB.open('pixeldoll');
				r.onerror = () => reject(r.error);
				r.onsuccess = () => {
					const db = r.result,
						q = db.transaction('projects').objectStore('projects').getAll();
					q.onsuccess = () => {
						db.close();
						resolve(
							q.result
								.filter((p: { manifest?: Manifest }) => p.manifest)
								.map((p: { manifest: Manifest }) => p.manifest.rig.animations.map((a) => a.id))
						);
					};
					q.onerror = () => reject(q.error);
				};
			})
	);
	expect(saved).toEqual([['default']]);
});

test('New character applies saved starting choices without writing back form edits', async ({
	page
}) => {
	await openStudio(page, '/');
	const key = 'pixeldoll.creation.characters';
	const values = { model: 'pro', body: 68, frame: 112, directions: 'four', clothing: 'none' };
	await page.evaluate(({ key, values }) => localStorage.setItem(key, JSON.stringify(values)), {
		key,
		values
	});
	const expectSaved = async () => {
		const panel = await open(page, false);
		await advanced(panel);
		await expect(modelPicker(panel)).toHaveAttribute('value', 'pro');
		await expect(panel.getByRole('spinbutton', { name: 'Body size' })).toHaveValue('68');
		await expect(panel.getByRole('spinbutton', { name: 'Frame size' })).toHaveValue('112');
		await expect(panel.getByRole('radio', { name: 'Top-down 4', exact: true })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(panel.getByRole('radio', { name: 'Nothing worn' })).toBeChecked();
		return panel;
	};
	const panel = await expectSaved();
	await panel.getByRole('radio', { name: 'Underwear' }).click();
	await panel.getByRole('spinbutton', { name: 'Body size' }).fill('72');
	await modelPicker(panel).selectOption('v3');
	// Leaving keeps the edited draft for this session without asking; the saved choices stay as they were.
	await back(page);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await open(page, false);
	await advanced(panel);
	await expect(panel.getByRole('radio', { name: 'Underwear' })).toBeChecked();
	await expect(panel.getByRole('spinbutton', { name: 'Body size' })).toHaveValue('72');
	await expect(modelPicker(panel)).toHaveAttribute('value', 'v3');
	expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)).toEqual(values);
	// A reload while the screen is open reopens it with the draft saved on this device.
	await page.reload();
	await expect(panel.getByRole('spinbutton', { name: 'Body size' })).toHaveValue('72', {
		timeout: 20_000
	});
	await back(page);
	await expect(panel).toHaveCount(0);
	// Back steps through history; the reload must not land before it does.
	await expect.poll(() => page.evaluate(() => history.state?.creator)).toBeUndefined();
	// Leaving ends the saved draft, so after a reload the saved choices open again, over the character it was opened from.
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Adventurer', level: 1 })).toBeVisible({
		timeout: 20_000
	});
	await expect(panel).toHaveCount(0);
	await expectSaved();
});

test('New character leaves by Escape and browser Back, keeps its draft, and a reload reopens it', async ({
	page
}) => {
	await openStudio(page, '/');
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	const library = page.getByRole('complementary', { name: 'Your characters' });
	await expect(library).toBeVisible();
	const panel = await open(page, false);
	const details = panel.getByRole('textbox', { name: 'Describe the character', exact: true });
	// While New character is up, the cast is not interactive and Characters' list is covered.
	await expect(page.getByRole('application')).toHaveCount(0);
	await expect(library).toHaveCount(0);
	// A paste cut to the limit says so, and the input event that follows the paste does not clear it.
	await details.evaluate((field) => {
		const clipboardData = new DataTransfer();
		clipboardData.setData('text', 'x'.repeat(2001));
		field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	});
	await details.fill('A kept knight');
	await expect(page.getByText(/^Only the first 2,000 characters fit/)).toBeVisible();
	// Escape inside a text field steps out of the field first; the next Escape leaves.
	await details.press('Escape');
	await expect(panel).toBeVisible();
	await expect(page.getByRole('heading', { name: 'New character', level: 1 })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
	await expect(library).toBeVisible();
	await open(page, false);
	await panel.getByRole('radio', { name: 'Top-down 8', exact: true }).focus();
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
	await open(page, false);
	await expect(details).toHaveValue('A kept knight');
	// Draw… draws what this form shows, even after another tab saved a different draft.
	await panel
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Knight');
	await page.evaluate((key) => {
		const saved = JSON.parse(localStorage.getItem(key)!);
		localStorage.setItem(key, JSON.stringify({ ...saved, name: 'Archer' }));
	}, 'pixeldoll.studio.creatorDraft');
	const menu = await characterImportMenu(page);
	await expect(menu.getByRole('menuitem')).toHaveText([
		'From file…',
		'From PixelLab…',
		'From Cloud Sync…',
		'Draw…'
	]);
	await menu.getByRole('menuitem', { name: 'Draw…', exact: true }).click();
	const drawing = page.getByRole('dialog', { name: 'Draw Knight', exact: true });
	await expect(drawing).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(drawing).toHaveCount(0);
	await characterImportMenu(page);
	await menu.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const importer = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await importer.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(details).toHaveValue('A kept knight');
	await page.goBack();
	await expect(panel).toHaveCount(0);
	await expect(library).toBeVisible();
	await open(page, false);
	// A reload reopens the open screen with its draft; Back still leaves to Characters.
	await page.reload();
	await expect(details).toHaveValue('A kept knight', { timeout: 20_000 });
	await back(page);
	await expect(panel).toHaveCount(0);
	await expect(library).toBeVisible();
	// Opened from a character's Studio, every way out returns to that character.
	await page.locator('.customize-action').click();
	await expect(page.locator('.experience-stage')).toBeVisible();
	await open(page, false);
	await page.goBack();
	await expect(panel).toHaveCount(0);
	await expect(page.locator('.experience-stage')).toBeVisible();
	await open(page, false);
	await back(page);
	await expect(page.locator('.experience-stage')).toBeVisible();
});

test('visible size fields, auto frame, preset deselection and stage positions stay consistent', async ({
	page,
	context
}) => {
	const calls: string[] = [];
	await context.route('https://*.pixellab.ai/**', async (route) => {
		calls.push(route.request().url());
		await route.abort();
	});
	const sheet = await open(page),
		body = sheet
			.locator('#creation-game')
			.getByRole('spinbutton', { name: 'Body size', exact: true });
	const custom = customPreset(sheet, 'Body size presets');
	await advanced(sheet);
	const frame = sheet.getByRole('spinbutton', { name: 'Frame size', exact: true });
	// The stage stands the character being made on a fixed feet line, whatever its size.
	const subject = page.getByRole('img', { name: /^Size guide:/ });
	const feet = async () => {
		const box = (await subject.boundingBox())!;
		return box.y + box.height;
	};
	const ground = await feet();
	for (const [size, expected] of [
		[32, 48],
		[48, 64],
		[64, 80],
		[96, 128],
		[128, 160]
	]) {
		const preset = sheet.getByRole('radio', { name: String(size), exact: true });
		await preset.click();
		await expect(preset).toBeChecked();
		await expect(body).toHaveCount(0);
		await expect(subject.locator('canvas')).toHaveJSProperty('width', size);
		await expect(frame).toHaveValue(String(expected));
		await expect(subject).toHaveAccessibleName(
			`Size guide: ${size} pixel body canvas inside a ${expected} pixel frame, South`
		);
		expect(await feet()).toBeCloseTo(ground, 0);
	}
	await custom.click();
	await expect(body).toBeFocused();
	await expect(body).toHaveValue('128');
	await body.fill('64');
	await expect(custom).toBeChecked();
	await expect(frame).toHaveValue('80');
	await frame.fill('112');
	await expect(sheet.getByRole('button', { name: 'Auto', exact: true })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await body.fill('48');
	await expect(frame).toHaveValue('112');
	await sheet.getByRole('button', { name: 'Auto', exact: true }).click();
	await expect(frame).toHaveValue('64');
	await sheet.getByRole('button', { name: 'Auto', exact: true }).click();
	await expect(frame).toBeFocused();
	await expect(sheet.locator('.pixel-input > span')).toHaveText(['px', 'px']);
	expect(calls).toEqual([]);
	await body.fill('64.5');
	const note = sheet.locator('.creation-note');
	const create = sheet.getByRole('button', { name: 'Create character', exact: true });
	await expect(note).toContainText('whole pixels');
	await expect(create).toHaveAttribute('aria-disabled', 'true');
	// A blocked Create moves focus to what blocks it, by pointer (it stays pressable, so the click is forced past
	// Playwright's aria-disabled check) and by keyboard.
	await create.click({ force: true });
	await expect(body).toBeFocused();
	await create.focus();
	await page.keyboard.press('Enter');
	await expect(body).toBeFocused();
	await body.fill('64');
	await frame.fill('80');
	// Only the untouched appearance is left to fix.
	await expect(note).toHaveText('Describe the character first');
	expect(calls).toEqual([]);
});

test('appearance tooltips stay next to their trigger and inside the viewport', async ({ page }) => {
	const sheet = await open(page);
	for (const name of ['Directions', 'Kind']) {
		const trigger = sheet.getByRole('button', { name, exact: true });
		await trigger.scrollIntoViewIfNeeded();
		await trigger.click();
		const tip = sheet.getByRole('tooltip');
		await expect(tip).toBeVisible();
		await expect(tip).toHaveAttribute('data-positioned', '');
		await expect(tip.locator('.bu-popover-arrow')).toBeVisible();
		const r = (await trigger.boundingBox())!,
			t = (await tip.boundingBox())!;
		expect(t.x).toBeGreaterThanOrEqual(0);
		expect(t.x + t.width).toBeLessThanOrEqual(page.viewportSize()!.width);
		expect(t.y + t.height).toBeLessThanOrEqual(page.viewportSize()!.height);
		expect(
			Math.min(Math.abs(t.y - r.y - r.height), Math.abs(r.y - t.y - t.height))
		).toBeLessThanOrEqual(8);
		await page.keyboard.press('Escape');
	}
});

test('Paste attaches a clipboard image as the reference and explains an empty clipboard', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		navigator.clipboard.read = async () => {
			if (sessionStorage.getItem('clipboard-text'))
				return [new ClipboardItem({ 'text/plain': new Blob(['text'], { type: 'text/plain' }) })];
			const canvas = document.createElement('canvas');
			canvas.width = 12;
			canvas.height = 20;
			canvas.getContext('2d')!.fillRect(0, 0, 12, 20);
			const png = await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!)));
			return [new ClipboardItem({ 'image/png': png })];
		};
	});
	const sheet = await open(page);
	const paste = sheet.getByRole('button', { name: 'Paste from clipboard', exact: true });
	await page.evaluate(() => sessionStorage.setItem('clipboard-text', '1'));
	await paste.click();
	const empty = sheet.getByRole('alert').filter({ hasText: 'The clipboard has no image.' });
	await expect(empty).toBeVisible();
	await page.evaluate(() => sessionStorage.removeItem('clipboard-text'));
	await paste.click();
	const attachment = sheet.getByRole('button', {
		name: 'Choose a different reference image',
		exact: true
	});
	await expect(attachment).toHaveAccessibleDescription(/clipboard\.png/);
	await expect(attachment.getByText('12 × 20 px', { exact: true })).toBeVisible();
	await expect(empty).toHaveCount(0);
	// The stage shows the attached picture in place of the mannequin.
	await expect(page.locator('.unborn-art')).toHaveJSProperty('tagName', 'IMG');
});

test('linked prompt is lossless, copy is exact, and trait choices follow the exact prompt', async ({
	page
}) => {
	const sheet = await open(page);
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await details.pressSequentially('A freckled elf ');
	await expect(details).toHaveValue('A freckled elf ');
	await pick(sheet, 'Kind', 'Elf');
	await sheet.getByRole('button', { name: 'Copy description', exact: true }).click();
	expect(await page.evaluate(() => sessionStorage.getItem('creator-copy'))).toBe('A freckled elf');
	await advanced(sheet);
	const prompt = sheet.getByRole('textbox', { name: 'Exact prompt', exact: true });
	expect(await prompt.inputValue()).toContain('Kind: Elf');
	const exact =
		'Not an elf.\n\nKind: Orc\nBuild: Broad\nProportions: Chibi\nSkin: Pale\nKeep this  \n';
	await prompt.fill(exact);
	await sheet.getByRole('button', { name: 'Copy exact prompt', exact: true }).click();
	expect(await page.evaluate(() => sessionStorage.getItem('creator-copy'))).toBe(exact);
	for (const [name, value] of [
		['Kind', 'Orc'],
		['Build', 'Broad'],
		['Proportions', 'Chibi'],
		['Skin', 'Pale']
	])
		await expect(trait(sheet, name)).toHaveAccessibleName(value);
	await pick(sheet, 'Build', 'Rounded');
	await expect(prompt).toHaveValue(exact.replace('Build: Broad', 'Build: Rounded'));
});

test('editor help opens only from its help icons', async ({ page }) => {
	const sheet = await open(page),
		details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true }),
		directionsHelp = sheet.getByRole('button', { name: 'Directions', exact: true });
	await details.hover();
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await details.focus();
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await sheet.getByRole('radio', { name: 'Top-down 8', exact: true }).focus();
	await page.keyboard.press('Shift+Tab');
	await expect(directionsHelp).toBeFocused();
	await expect(sheet.getByRole('tooltip')).toContainText('Choose the views to keep and animate');
	await page.keyboard.press('Escape');
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await directionsHelp.hover();
	await expect(sheet.getByRole('tooltip')).toContainText('Choose the views to keep and animate');
	await expect(directionsHelp).toHaveAccessibleDescription(/Choose the views to keep and animate/);
	await page.mouse.move(0, 0);
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await directionsHelp.click();
	await expect(sheet.getByRole('tooltip')).toContainText('Choose the views to keep and animate');
	await page.keyboard.press('Escape');
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await advanced(sheet);
	const promptHelp = sheet.getByRole('button', { name: 'Prompt help', exact: true });
	await promptHelp.scrollIntoViewIfNeeded();
	await promptHelp.hover();
	await expect(sheet.getByRole('tooltip')).toContainText(
		'This exact text is sent to the selected model'
	);
	await page.mouse.move(0, 0);
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await promptHelp.click();
	await expect(sheet.getByRole('tooltip')).toContainText(
		'This exact text is sent to the selected model'
	);
	await page.keyboard.press('Escape');
	await expect(sheet.getByRole('tooltip')).toHaveCount(0);
	await expect(sheet).toBeVisible();
});

test('all direction presets, reverse mirrors and source promotion keep a valid plan', async ({
	page
}) => {
	const sheet = await open(page);
	const custom = customPreset(sheet, 'Direction presets');
	const compass = sheet
		.locator('#creation-game')
		.getByRole('group', { name: 'Facing directions', exact: true });
	for (const [preset, unique, selected] of [
		['Top-down 8', 5, 8],
		['Top-down 4', 3, 4],
		['Diagonal 4', 2, 4],
		['Side-scroller 2', 1, 2],
		['Unique 8', 8, 8]
	] as const) {
		await sheet.getByRole('radio', { name: preset, exact: true }).click();
		await expect(sheet.getByRole('radio', { name: preset, exact: true })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(compass).toHaveCount(0);
		await custom.click();
		await expect(compass).toBeVisible();
		await expect(compass.locator('.direction[aria-pressed=true]')).toHaveCount(selected);
		await expect(compass.locator('.mirror[aria-pressed=true]')).toHaveCount(selected - unique);
		// The stage's floor marks follow: filled for drawn facings, hollow for mirrored ones.
		await expect(page.locator('.unborn-ring .drawn')).toHaveCount(unique);
		await expect(page.locator('.unborn-ring .mirrored')).toHaveCount(selected - unique);
		const angle = sheet.getByRole('radiogroup', { name: 'Facing angle' });
		if (preset === 'Diagonal 4')
			await expect(page.locator('.unborn')).toHaveAccessibleName(/South-east/);
		if (preset !== 'Side-scroller 2') {
			await expect(angle).toHaveCount(0);
			continue;
		}
		await expect(angle.locator('label')).toHaveText([
			'Side profile 0°',
			'Slight turn 22.5°',
			'Three-quarter 45°'
		]);
		const lines = await angle.getByText('Three-quarter', { exact: true }).evaluate((label) => {
			const text = document.createRange();
			text.selectNodeContents(label);
			return text.getClientRects().length;
		});
		expect(lines).toBe(1);
		await expect(angle.getByRole('radio', { name: 'Side profile 0°' })).toBeChecked();
		const canvas = page.getByRole('img', { name: /Side profile/ }).locator('canvas');
		const profile = await canvas.evaluate((image: HTMLCanvasElement) => image.toDataURL());
		await angle.getByRole('radio', { name: 'Slight turn 22.5°' }).check();
		const slightTurn = await page
			.getByRole('img', { name: /Slight turn/ })
			.locator('canvas')
			.evaluate((image: HTMLCanvasElement) => image.toDataURL());
		expect(slightTurn).not.toBe(profile);
	}
	await sheet.getByRole('radio', { name: 'Top-down 8', exact: true }).click();
	// Hand-edited facings (seven of them) match no preset, and the receipt says so.
	await custom.click();
	const north = compass.getByRole('button', { name: 'N direction', exact: true });
	await north.click();
	await expect(custom).toBeChecked();
	await expect(sheet.getByRole('button', { name: 'Facings edited', exact: true })).toBeVisible();
	// Recap values focus the selected camera and size and the compass in Describe.
	await sheet.getByRole('radio', { name: 'High top-down', exact: true }).click();
	await sheet.getByRole('radio', { name: '96', exact: true }).click();
	const recap = sheet.locator('.creation-recap');
	await recap.getByRole('button', { name: 'High top-down', exact: true }).click();
	await expect(sheet.getByRole('radio', { name: 'High top-down', exact: true })).toBeFocused();
	await recap.getByRole('button', { name: '96 px', exact: true }).click();
	await expect(sheet.getByRole('radio', { name: '96', exact: true })).toBeFocused();
	await recap.getByRole('button', { name: 'Facings edited', exact: true }).click();
	await expect(sheet.locator('[id$="-facings"] button').first()).toBeFocused();
	await sheet.getByRole('radio', { name: 'Low top-down', exact: true }).click();
	await north.click();
	// Restoring the preset's directions keeps the compass open until another preset is selected.
	await expect(custom).toBeChecked();
	await expect(compass.locator('.direction[aria-pressed=true]')).toHaveCount(8);
	await expect(recap.getByRole('button', { name: 'Facings edited', exact: true })).toHaveCount(0);
	for (const [east, west] of [
		['NE', 'NW'],
		['E', 'W'],
		['SE', 'SW']
	]) {
		await sheet.getByRole('button', { name: `Mirror ${east}`, exact: true }).click();
		await expect(
			sheet.getByRole('button', { name: `Mirror ${west}`, exact: true })
		).toHaveAttribute('aria-pressed', 'false');
		await sheet.getByRole('button', { name: `${west} direction`, exact: true }).click();
		await expect(
			sheet.getByRole('button', { name: `Mirror ${east}`, exact: true })
		).toHaveAttribute('aria-pressed', 'false');
	}
	for (const dir of ['N', 'NE', 'E', 'SE', 'S'])
		await sheet.getByRole('button', { name: `${dir} direction`, exact: true }).click();
	await expect(
		sheet.getByRole('button', { name: 'Create character', exact: true })
	).toHaveAttribute('aria-disabled', 'true');
	await expect(sheet.locator('.creation-note')).toContainText('Choose at least one direction');
});

test('V3 enhance connects once, preserves settings, undo restores exactly, and failures never retry', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request(),
			response = await api.handle(req.method(), req.url(), req.postDataJSON());
		await fulfill(route, response);
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A freckled elf');
	await sheet.getByRole('radio', { name: '96', exact: true }).click();
	await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
	await advanced(sheet);
	const field = promptField(sheet, 'Exact prompt');
	// Advanced opens below the fold; measured in view so the panel's scroll does not count as a shift.
	await field.scrollIntoViewIfNeeded();
	const original = await sheet
		.getByRole('textbox', { name: 'Exact prompt', exact: true })
		.inputValue();
	const enhanceWidth = (await field
		.getByRole('button', { name: 'Enhance', exact: true })
		.boundingBox())!.width;
	const copyBefore = await field
		.getByRole('button', { name: 'Copy exact prompt', exact: true })
		.boundingBox();
	await field.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	// Connect opened over the screen, which stayed mounted, so the enhancement that asked for it finishes once.
	await expect(field.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	expect(
		(await field.getByRole('button', { name: 'Undo', exact: true }).boundingBox())!.width
	).toBe(enhanceWidth);
	expect(
		await field.getByRole('button', { name: 'Copy exact prompt', exact: true }).boundingBox()
	).toEqual(copyBefore);
	const enhance = api.calls.filter((c) => c.path === '/v2/enhance-character-v3-prompt');
	expect(enhance).toHaveLength(1);
	expect(enhance[0].body).toMatchObject({
		description: original,
		image_size: { width: 96, height: 96 },
		view: 'side'
	});
	await field.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(sheet.getByRole('textbox', { name: 'Exact prompt', exact: true })).toHaveValue(
		original
	);
	await sheet.getByRole('textbox', { name: 'Exact prompt', exact: true }).fill('[fail] a dwarf');
	await field.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(sheet.getByRole('status').and(sheet.locator('.creator-message'))).toContainText(
		'Your text was kept'
	);
	await expect(sheet.getByRole('textbox', { name: 'Exact prompt', exact: true })).toHaveValue(
		'[fail] a dwarf'
	);
	expect(api.calls.filter((c) => c.path === '/v2/enhance-character-v3-prompt')).toHaveLength(2);
});

test('Appearance enhancement sends all selected hints and keeps them linked without duplicate prompt lines', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('Pointed ears');
	for (const [name, value] of [
		['Kind', 'Elf'],
		['Build', 'Broad'],
		['Proportions', 'Chibi'],
		['Skin', 'Brown']
	])
		await pick(sheet, name, value);
	const details = promptField(sheet, 'Describe the character');
	await advanced(sheet);
	const exact = sheet.getByRole('textbox', { name: 'Exact prompt', exact: true });
	// Preserve prose on both sides of a trait line so rebuilding from the description alone would fail Undo.
	const before = (await exact.inputValue())
		.replace('Pointed ears', 'A freckled face')
		.replace('Kind: Elf', 'Kind: Elf\nPointed ears');
	await exact.fill(before);
	await details.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	await expect(details.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	expect(
		api.calls.find((c) => c.path === '/v2/enhance-character-v3-prompt')?.body?.description
	).toBe(before);
	for (const [name, value] of [
		['Kind', 'Elf'],
		['Build', 'Broad'],
		['Proportions', 'Chibi'],
		['Skin', 'Brown']
	])
		await expect(trait(sheet, name)).toHaveAccessibleName(value);
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('A freckled face\nPointed ears\nSubtle freckles and expressive eyes.');
	await details.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(exact).toHaveValue(before);
	await details.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(details.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	expect((await exact.inputValue()).match(/Kind: Elf/g)).toHaveLength(1);
});

test('Appearance enhancement cannot clear selected hints with repeated clauses or erase details with an empty rewrite', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	let response = 'Sharper ears\nKind: Human\nKind: Orc\nBuild: Rounded';
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		if (new URL(req.url()).pathname === '/v2/enhance-character-v3-prompt')
			await route.fulfill({
				json: { enhanced_prompt: response, usage: { type: 'generations', generations: 0.05 } }
			});
		else await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('Pointed ears');
	await pick(sheet, 'Kind', 'Elf');
	await pick(sheet, 'Build', 'Broad');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('Sharper ears');
	await expect(trait(sheet, 'Kind')).toHaveAccessibleName('Elf');
	await expect(trait(sheet, 'Build')).toHaveAccessibleName('Broad');
	await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
	response = 'Kind: Orc\nBuild: Rounded';
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(sheet.getByRole('status').and(sheet.locator('.creator-message'))).toContainText(
		'Your text was kept'
	);
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('Pointed ears');
	await expect(trait(sheet, 'Kind')).toHaveAccessibleName('Elf');
});

test('oversized enhanced prompt can be reviewed, shortened and undone, and an empty answer is distinct', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	let result = `Kind: Orc\n${'A copper-trimmed traveler with a red cloak. '.repeat(65)}A gold clasp.`;
	let calls = 0;
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		if (new URL(req.url()).pathname === '/v2/enhance-character-v3-prompt') {
			calls++;
			await route.fulfill({ json: { enhanced_prompt: result } });
		} else await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	const field = promptField(sheet, 'Describe the character');
	await details.fill('Pointed ears');
	await pick(sheet, 'Kind', 'Elf');
	await pick(sheet, 'Build', 'Broad');
	await advanced(sheet);
	const exact = sheet.getByRole('textbox', { name: 'Exact prompt', exact: true });
	const original = await exact.inputValue();
	const enhance = field.getByRole('button', { name: 'Enhance', exact: true });
	const useShortened = sheet.getByRole('button', { name: 'Use shortened text', exact: true });

	await enhance.click();
	await connect(page);
	await expect(useShortened).toBeVisible();
	await expect(exact).toHaveValue(original);
	await sheet.getByText('Review returned text', { exact: true }).click();
	await expect(sheet.getByRole('textbox', { name: 'Full returned text' })).toHaveValue(result);
	await sheet.getByRole('button', { name: 'Copy returned text', exact: true }).click();
	expect(await page.evaluate(() => sessionStorage.getItem('creator-copy'))).toBe(result);
	const shortened = await sheet.getByRole('textbox', { name: 'Text to use' }).inputValue();
	expect(shortened).toContain('copper-trimmed traveler');
	expect(shortened).not.toContain('A gold clasp.');
	await useShortened.click();
	await expect(details).toHaveValue(shortened);
	await expect(details).toBeFocused();
	expect((await exact.inputValue()).length).toBeLessThanOrEqual(2000);
	await expect(trait(sheet, 'Kind')).toHaveAccessibleName('Elf');
	await field.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(exact).toHaveValue(original);
	expect(calls).toBe(1);

	await enhance.click();
	await expect(useShortened).toBeVisible();
	await details.fill('New description');
	await details.fill('Pointed ears');
	await expect(useShortened).toHaveCount(0);

	await enhance.click();
	await expect(useShortened).toBeVisible();
	await pick(sheet, 'Kind', 'Human');
	await expect(useShortened).toHaveCount(0);

	await enhance.click();
	await expect(useShortened).toBeVisible();
	await sheet.getByRole('button', { name: 'Dismiss returned text', exact: true }).click();
	await expect(details).toHaveValue('Pointed ears');
	await expect(details).toBeFocused();
	await expect(useShortened).toHaveCount(0);

	result = '  \n  ';
	await enhance.click();
	await expect(sheet.getByText('PixelLab returned no text. Your text was kept.')).toBeVisible();
	await expect(details).toHaveValue('Pointed ears');
	await expect(useShortened).toHaveCount(0);
	expect(calls).toBe(5);
});

test('leaving while Enhance runs leaves the field usable when New character opens again', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request();
		if (new URL(request.url()).pathname === '/v2/enhance-character-v3-prompt') {
			await held;
			await route.fulfill({ json: { enhanced_prompt: 'A calm face' } }).catch(() => {});
		} else
			await fulfill(
				route,
				await api.handle(request.method(), request.url(), request.postDataJSON())
			);
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('Freckles');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	await expect(sheet.getByRole('button', { name: /^Enhancing/ })).toBeVisible();
	// Leaving cancels the request; the restored form must not stay busy or take the late answer.
	await back(page);
	await open(page, false);
	await expect(sheet.getByRole('button', { name: 'Enhance', exact: true })).toBeEnabled();
	release();
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('Freckles');
});

test('Appearance enhancement preserves coverage and changing base clothing clears stale Undo', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	let returnedBody = BASE_BODY;
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request();
		if (new URL(request.url()).pathname === '/v2/enhance-character-v3-prompt') {
			await route.fulfill({ json: { enhanced_prompt: `A calm face\n${returnedBody}` } });
		} else
			await fulfill(
				route,
				await api.handle(request.method(), request.url(), request.postDataJSON())
			);
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('Freckles');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await expect(details).toHaveValue('A calm face');
	await expect(sheet.getByRole('radio', { name: 'Underwear', exact: true })).toBeChecked();
	const nude = sheet.getByRole('radio', { name: 'Nothing worn', exact: true });
	await expect(nude).not.toBeChecked();
	await nude.check();
	await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
	returnedBody = UNDERWEAR_BODY;
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('Freckles');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(sheet.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
	await expect(nude).toBeChecked();
	await expect(details).toHaveValue('A calm face');
	await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(details).toHaveValue('Freckles');
	await expect(nude).toBeChecked();
	await advanced(sheet);
	await expect(sheet.getByRole('textbox', { name: 'Exact prompt', exact: true })).toHaveValue(
		`Freckles\n${BASE_BODY}`
	);
});

test('late enhancement cannot overwrite edits or reopen a closed form', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request(),
			response = await api.handle(req.method(), req.url(), req.postDataJSON());
		await fulfill(route, response).catch(() => {});
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('[slow] an elf');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connect(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('My newer text');
	await expect(sheet.getByRole('status').and(sheet.locator('.creator-message'))).toContainText(
		'Settings changed'
	);
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('My newer text');
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('[slow] another elf');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	// Leaving keeps the draft without asking.
	await back(page);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await expect(sheet).toHaveCount(0);
	await expect
		.poll(() => api.calls.filter((c) => c.path === '/v2/enhance-character-v3-prompt').length)
		.toBe(2);
	await expect(sheet).toHaveCount(0);
	await open(page, false);
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('[slow] another elf');
});

test('canceling the connection keeps the input and drops the pending paid action', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	const connectSheet = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A friendly elf');
	await sheet.getByRole('button', { name: 'Enhance', exact: true }).click();
	await connectSheet.getByRole('button', { name: 'Close', exact: true }).click();
	// Choices beyond the defaults are named on the receipt and carried into Connect from the request itself.
	await sheet.getByRole('radio', { name: 'Four-legged', exact: true }).click();
	await advanced(sheet);
	await modelPicker(sheet).selectOption('pro');
	await customPreset(sheet, 'Direction presets').click();
	await sheet
		.locator('#creation-game')
		.getByRole('group', { name: 'Facing directions', exact: true })
		.getByRole('button', { name: 'N direction', exact: true })
		.click();
	const bought = /7 directions · .+ · Facings edited · Four-legged · [^·]*Pro[^·]* · Standing only/;
	const recap = sheet.locator('.creation-recap');
	await expect(recap.getByRole('button', { name: 'Facings edited', exact: true })).toBeVisible();
	await expect(recap.locator('.creation-scope')).toHaveText([
		'Four-legged',
		/Pro/,
		'Standing only'
	]);
	// Create waits for Connect the same way: canceling keeps New character and its input, and pays nothing.
	await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
	await expect(connectSheet).toBeVisible();
	await expect(connectSheet).toContainText(bought);
	await connectSheet.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('A friendly elf');
	await openAccount(page);
	await connect(page);
	await expect(connectSheet).toHaveCount(0);
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveValue('A friendly elf');
	// Advanced is still open, so the exact prompt has an Enhance of its own.
	await expect(
		sheet
			.getByRole('region', { name: 'Appearance', exact: true })
			.getByRole('button', { name: 'Enhance', exact: true })
	).toBeEnabled();
	await expect(sheet.getByRole('button', { name: 'Create character', exact: true })).toBeVisible();
	expect(api.calls.filter((c) => c.path === '/v2/enhance-character-v3-prompt')).toEqual([]);
	expect(api.calls.filter((c) => c.path === '/v2/create-character-v3')).toEqual([]);
});

test('an accepted fit warning is shown beside Create anyway before anything is paid', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const req = route.request();
		await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
	});
	const sheet = await open(page);
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A tall knight');
	await advanced(sheet);
	await sheet.getByRole('spinbutton', { name: 'Frame size', exact: true }).fill('72');
	const warning =
		'A 72 px frame leaves less room than 80 px around a 64 px body. Parts of the character may not fit.';
	const create = sheet.getByRole('button', { name: 'Create anyway', exact: true });
	await expect(create).toBeVisible();
	await expect(sheet.locator('.creation-note')).toContainText(warning);
	await expect(create).toHaveAccessibleDescription(new RegExp(warning.replace(/\./g, '\\.')));
	// A long warning on a short phone must not squeeze out the field or the priced action.
	await page.setViewportSize({ width: 320, height: 452 });
	await expect(create).toBeInViewport({ ratio: 1 });
	await expect
		.poll(() => sheet.locator('.creation-page').evaluate((el) => el.clientHeight))
		.toBeGreaterThanOrEqual(96);
	await create.click();
	await expect(page.getByRole('dialog', { name: 'Connect PixelLab' })).toBeVisible();
	expect(api.calls.filter((c) => c.path === '/v2/create-character-v3')).toEqual([]);
	await expect(sheet.locator('.creation-note')).toContainText(warning);
});

test.describe('touch tablet', () => {
	test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } });
	test('choices and mirror controls keep 44px targets without overflowing the panel', async ({
		page
	}) => {
		const sheet = await open(page);
		await advanced(sheet);
		await customPreset(sheet, 'Direction presets').click();
		const small = await sheet
			.locator('button[role=radio], .mirror, .direction')
			.evaluateAll((elements) =>
				elements.flatMap((el) => {
					const r = el.getBoundingClientRect();
					return r.width && (r.width < 44 || r.height < 44)
						? [`${el.textContent} ${r.width}×${r.height}`]
						: [];
				})
			);
		expect(small).toEqual([]);
		expect(
			await sheet.locator('.creation-page').evaluate((el) => el.scrollWidth <= el.clientWidth)
		).toBe(true);
	});
});

for (const viewport of [
	{ width: 320, height: 568 },
	{ width: 599, height: 540 },
	{ width: 600, height: 900 },
	{ width: 844, height: 390 },
	{ width: 1280, height: 500 },
	{ width: 1920, height: 1080 }
])
	test(`New character fits ${viewport.width}×${viewport.height} without clipped controls`, async ({
		page
	}) => {
		await page.setViewportSize(viewport);
		const sheet = await open(page);
		const create = sheet.getByRole('button', { name: 'Create character', exact: true });
		await expect(create).toBeInViewport({ ratio: 1 });
		const fitsAcross = () =>
			sheet.locator('.creation-page').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
		expect(await fitsAcross()).toBe(true);
		// Screen readers get the context for the choices even when a blocker takes the shortcuts' place.
		const foot = sheet.locator('.creation-foot');
		await expect(foot).toContainText('Hard to change later:');
		const compact = await foot.evaluate((el) => el.classList.contains('compact'));
		if (viewport.height <= 600) expect(compact).toBe(true);
		if (compact) {
			const lead = foot.getByText(/^Hard to change later:/);
			await expect(lead).toBeAttached();
			expect(await lead.evaluate((el) => getComputedStyle(el).display)).not.toBe('none');
		}
		for (const value of await sheet.locator('.creation-recap > button').all())
			expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
		// The price rides on the paid action: shown in full inside the button, and its description.
		const price = create.locator('.creation-estimate');
		await expect(price).toHaveText(/^· ~\d/);
		const displayedPrice = (await price.innerText()).replace(/^·\s*/, '');
		// Its description says it in words, then what it buys.
		await expect(create).toHaveAccessibleDescription(
			new RegExp(
				`^Estimated ${displayedPrice.replace(/^~/, '')}.*Hard to change later:.*Standing only`
			)
		);
		expect(
			await price.evaluate((el) => {
				const box = el.getBoundingClientRect(),
					button = el.closest('button')!.getBoundingClientRect();
				return box.left >= button.left && box.right <= button.right && box.bottom <= button.bottom;
			})
		).toBe(true);
		const drop = sheet.getByRole('button', { name: 'Add image', exact: true });
		if (viewport.height <= 540 && viewport.width >= 600) {
			await drop.scrollIntoViewIfNeeded();
			await expect(drop).toBeInViewport({ ratio: 1 });
			await drop.focus();
			const chooser = page.waitForEvent('filechooser');
			await drop.press('Enter');
			await (await chooser).setFiles([]);
			await expect(drop).toBeFocused();
		}
		// Typing on a short panel (the one with the compact receipt) keeps only the description and the action in view;
		// the rest stays mounted.
		const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
		await details.click();
		const game = sheet.locator('#creation-game');
		if (compact) {
			await expect(game).toBeHidden();
			await expect(details).toBeInViewport();
			await expect(create).toBeInViewport({ ratio: 1 });
		} else await expect(game).toBeAttached();
		await details.fill('A friendly dwarf');
		// Leaving the description (Tab reaches the action next) brings every section back.
		await create.focus();
		await expect(game).toBeVisible();
		expect(await fitsAcross()).toBe(true);
		// Only the description collapses a short panel: Name, focused, stays on screen.
		const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		await name.focus();
		await expect(name).toBeFocused();
		await expect(name).toBeInViewport();
		await expect(game).toBeVisible();
		// The scope shares the shortcuts' row. The detailed timing belongs with the model.
		const scope = foot.locator('.creation-recap .creation-scope');
		await expect(scope).toBeVisible();
		await expect(scope).toContainText('Standing only');
		await expect(foot).not.toContainText('Keeps running if you leave.');
		if (viewport.width === 320) {
			const clothing = sheet.getByRole('radiogroup', { name: 'Base clothing' });
			await clothing.scrollIntoViewIfNeeded();
			await expect(clothing).toBeInViewport({ ratio: 1 });
			for (const label of ['Underwear', 'Nothing worn']) {
				const text = clothing.getByText(label, { exact: true });
				expect(
					await text.evaluate((element) => {
						const range = document.createRange();
						range.selectNodeContents(element);
						return range.getClientRects().length;
					})
				).toBe(1);
			}
			const max = 80;
			await drop.scrollIntoViewIfNeeded();
			await expect(drop).toHaveAccessibleDescription(
				`Use a front-facing sprite. Max ${max} × ${max} px, 8 MB.`
			);
			const emptyHeight = (await drop.boundingBox())!.height;
			const picker = sheet.locator('.reference input[type=file]');
			const image = await page.evaluate((max) => {
				const canvas = document.createElement('canvas');
				canvas.width = max * 2;
				canvas.height = max;
				const context = canvas.getContext('2d')!;
				context.fillStyle = 'white';
				context.fillRect(0, 0, canvas.width, canvas.height);
				context.fillStyle = 'black';
				context.fillRect(5, 5, 16, 16);
				return canvas.toDataURL().split(',')[1];
			}, max);
			const filename = `${'character-revision-'.repeat(6)}sprite.png`;
			await picker.setInputFiles({
				name: filename,
				mimeType: 'image/png',
				buffer: Buffer.from(image, 'base64')
			});
			const attachment = sheet.getByRole('button', {
				name: 'Choose a different reference image',
				exact: true
			});
			await expect(attachment).toBeVisible();
			await expect(attachment).toHaveAccessibleDescription(/sprite\.png/);
			const dimensions = attachment.getByText(`${max} × ${max / 2} px`, { exact: true });
			const name = attachment.getByText(filename, { exact: true });
			expect((await dimensions.boundingBox())!.y).toBeCloseTo((await name.boundingBox())!.y);
			expect(await dimensions.evaluate((size) => size.scrollWidth === size.clientWidth)).toBe(true);
			expect(await name.evaluate((file) => file.scrollWidth > file.clientWidth)).toBe(true);
			await expect(
				sheet.locator('.reference > small').filter({ hasText: 'Resized from' })
			).toHaveText(`Resized from ${max * 2} × ${max} to ${max} × ${max / 2} px.`);
			const source = (await attachment.locator('image').getAttribute('href'))!;
			const prepared = await decodePngBytes(Buffer.from(source.split(',')[1], 'base64'));
			expect([prepared.w, prepared.h]).toEqual([max, max / 2]);
			expect(prepared.data.every((value) => value === 0 || value === 255)).toBe(true);
			const browserSession = await page.context().newCDPSession(page);
			await browserSession.send('Page.setInterceptFileChooserDialog', {
				enabled: true,
				cancel: true
			});
			await picker.evaluate((input) =>
				input.addEventListener(
					'cancel',
					(event) => {
						if (event.isTrusted) input.setAttribute('data-browser-cancelled', 'true');
					},
					{ once: true }
				)
			);
			await attachment.click();
			await expect(picker).toHaveAttribute('data-browser-cancelled', 'true');
			await browserSession.send('Page.setInterceptFileChooserDialog', { enabled: false });
			await browserSession.detach();
			await expect(sheet).toBeVisible();
			await expect(attachment).toBeFocused();
			await expect(attachment).toHaveAccessibleDescription(/sprite\.png/);
			const bounds = (await attachment.boundingBox())!;
			const remove = (await sheet.getByRole('button', { name: 'Remove reference' }).boundingBox())!;
			expect(remove.y).toBeCloseTo(bounds.y, 0);
			expect(remove.height).toBeCloseTo(bounds.height, 0);
			expect(bounds.height).toBeCloseTo(emptyHeight, 0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
			expect(bounds.height).toBeGreaterThanOrEqual(44);
			await picker.setInputFiles({
				name: 'broken.png',
				mimeType: 'image/png',
				buffer: Buffer.from('not a PNG')
			});
			await expect(sheet.getByText(/No reference attached/)).toBeVisible();
			await expect(attachment).toHaveCount(0);
		}
		await advanced(sheet);
		const autoHeight = await sheet.getByRole('button', { name: 'Auto', exact: true }).boundingBox();
		const frameHeight = await sheet
			.getByRole('spinbutton', { name: 'Frame size', exact: true })
			.boundingBox();
		expect(autoHeight!.height).toBeCloseTo(frameHeight!.height, 0);
		await customPreset(sheet, 'Direction presets').click();
		await expect(sheet.locator('.direction').first()).toBeInViewport({ ratio: 1 });
		const arrowWidths = await sheet
			.locator('.direction')
			.evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().width));
		expect(arrowWidths).toHaveLength(8);
		expect(arrowWidths.every((width) => width >= 44)).toBe(true);
		await sheet.getByRole('textbox', { name: 'Seed', exact: true }).fill('123');
		const camera = sheet.getByRole('button', { name: 'Camera', exact: true });
		await camera.scrollIntoViewIfNeeded();
		await camera.click();
		const tooltip = sheet.getByRole('tooltip');
		await expect(tooltip).toBeVisible();
		const tip = await tooltip.boundingBox();
		expect(tip!.x).toBeGreaterThanOrEqual(0);
		expect(tip!.x + tip!.width).toBeLessThanOrEqual(viewport.width);
		await page.keyboard.press('Escape');
		await expect(sheet).toBeVisible();
		expect(await fitsAcross()).toBe(true);
		await expect(create).toBeInViewport({ ratio: 1 });
		// Wide prompt fields keep Copy then Enhance in their own footer.
		expect(
			await promptField(sheet, 'Exact prompt')
				.locator('.prompt-actions > button')
				.evaluateAll((elements) => elements.map((el) => el.getAttribute('aria-label')))
		).toEqual(['Copy exact prompt', 'Enhance']);
	});

test('New character keeps wider fallback-font labels and actions readable', async ({
	page,
	context
}) => {
	await context.route('https://*.pixellab.ai/**', (route) => route.abort());
	for (const [index, width] of [320, 350, 360, 390, 900].entries()) {
		await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
		// Reloading reopens New character, so later widths start from the restored form.
		const sheet = index
			? (await page.reload(), creationPanel(page, 'New character'))
			: await open(page);
		await page.addStyleTag({
			content: '.creation-rail { font-family: Verdana, sans-serif !important; }'
		});
		// Tile and chip labels wrap inside their own target rather than overflow it.
		expect(
			await sheet.locator('button[role=radio]').evaluateAll((buttons) =>
				buttons.flatMap((button) => {
					const range = document.createRange();
					range.selectNodeContents(button);
					const text = range.getBoundingClientRect(),
						rect = button.getBoundingClientRect();
					return rect.width && (text.left < rect.left - 0.5 || text.right > rect.right + 0.5)
						? [button.textContent]
						: [];
				})
			)
		).toEqual([]);
		// Labels fitting is insufficient if an adjacent control intercepts their clicks.
		await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
		await expect(
			sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true })
		).toHaveAttribute('aria-checked', 'true');
		await sheet.getByRole('radio', { name: 'Top-down 8', exact: true }).click();
		// Enhance sits inside the details field.
		const field = await sheet
			.getByRole('textbox', { name: 'Describe the character', exact: true })
			.boundingBox();
		const wand = await sheet.getByRole('button', { name: 'Enhance', exact: true }).boundingBox();
		expect(wand!.x + wand!.width).toBeLessThanOrEqual(field!.x + field!.width);
		expect(wand!.y).toBeGreaterThanOrEqual(field!.y);
	}
});

offlineCreation({
	preset: 'Side-scroller 2',
	size: 48,
	frame: 81,
	reverse: true,
	rows: 2
});

type CreationCase = {
	preset: string;
	size: number;
	frame: number;
	reverse: boolean;
	rows: number;
};
function offlineCreation(config: CreationCase) {
	test(
		config.reverse
			? 'offline creation, persistence and export: Side-scroller 2, 81px'
			: 'offline creation opens all eight independent views at the maximum frame size',
		async ({ page, context }) => {
			test.setTimeout(180_000);
			const api = new CharacterApi(),
				errors: string[] = [];
			page.on('pageerror', (e) => errors.push(e.message));
			await context.route('https://*.pixellab.ai/**', async (route) => {
				const req = route.request();
				await fulfill(route, await api.handle(req.method(), req.url(), req.postDataJSON()));
			});
			const sheet = await open(page);
			await sheet
				.getByRole('textbox', { name: 'Describe the character', exact: true })
				.fill('A friendly humanoid with freckles');
			await sheet
				.getByRole('textbox', { name: 'Character name (optional)', exact: true })
				.fill('Offline creator test');
			await sheet.getByRole('radio', { name: config.preset, exact: true }).click();
			await sheet.getByRole('radio', { name: String(config.size), exact: true }).click();
			await advanced(sheet);
			await sheet
				.getByRole('spinbutton', { name: 'Frame size', exact: true })
				.fill(String(config.frame));
			if (config.reverse) {
				await customPreset(sheet, 'Direction presets').click();
				await sheet.getByRole('button', { name: 'Mirror E', exact: true }).click();
			}
			const exact = await sheet
				.getByRole('textbox', { name: 'Exact prompt', exact: true })
				.inputValue();
			await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
			await connect(page);
			await expect(sheet.locator('.review-grid figure')).toHaveCount(config.rows, {
				timeout: 90_000
			});
			await expect(sheet.getByRole('button', { name: 'Open character', exact: true })).toBeVisible({
				timeout: 150_000
			});
			const preview = await sheet
				.locator('.review-grid canvas')
				.first()
				.evaluate((element: HTMLCanvasElement) => ({ w: element.width, h: element.height }));
			expect(preview.w).toBe(config.frame * 2);
			expect(preview.h).toBe(config.frame * 2);
			const creates = api.calls.filter((c) => c.path === '/v2/create-character-v3');
			expect(creates).toHaveLength(1);
			expect(creates[0].body).toMatchObject({
				description: exact,
				image_size: { width: config.size, height: config.size }
			});
			expect(creates[0].body).not.toHaveProperty('direction_images');
			// Default-first: creation makes no animation; each move is explicitly approved afterward.
			expect(
				api.calls.filter(
					(c) =>
						c.path === '/v2/animate-with-skeleton-v3' ||
						c.path === '/v2/characters/animations' ||
						c.path === '/v2/estimate-skeleton'
				)
			).toHaveLength(0);
			await sheet.getByRole('button', { name: 'Open character', exact: true }).click();
			await expect(page.locator('.project-btn')).toContainText('Offline creator test');
			// Only the mirrored case needs moves. Both sizes verify the saved rig through a real export.
			if (config.reverse) {
				await page.locator('.project-btn').click();
				await page
					.locator('#project-menu')
					.getByRole('button', { name: 'New character', exact: true })
					.click();
				await expect(
					sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
				).toBeVisible();
				await back(page);
				await equipmentMode(page, 'Moves');
				const move = creationPanel(page, 'New move');
				const review = page.getByRole('dialog', { name: 'Review move', exact: true });
				const moves = ['Idle', 'Walk'];
				for (const name of moves) {
					if (name === 'Walk') {
						await reloadStudio(page);
						await equipmentMode(page, 'Moves');
						await expect(page.getByRole('button', { name: 'More actions for Idle' })).toBeVisible();
					}
					await page.getByRole('button', { name: 'New move…', exact: true }).click();
					await move
						.getByRole('combobox', { name: 'Action', exact: true })
						.selectOption(name.toLowerCase());
					await chooseSkeletonMove(move);
					if (name === 'Idle')
						await expect(move.getByText(/gens for starting joints/i)).toBeVisible();
					else await expect(move.getByText(/gens for starting joints/i)).toHaveCount(0);
					// These views can't be registered with PixelLab, so Walk is drawn from its description instead of being blocked.
					await expect(move.getByText('so this action is drawn from a description')).toHaveCount(
						name === 'Walk' ? 1 : 0
					);
					await move.getByRole('button', { name: /^Generate / }).click();
					if (name === 'Walk') await connect(page);
					const row = page.getByRole('button', { name: `${name} Review move`, exact: true });
					const save = review.getByRole('button', { name: 'Save move', exact: true });
					await expect(row.or(save).first()).toBeVisible({ timeout: 120_000 });
					if (!(await review.isVisible())) await row.click();
					await save.click();
					await expect(page.getByRole('button', { name: `More actions for ${name}` })).toBeVisible({
						timeout: 30_000
					});
				}
				await expect(page.locator('.move-list .move-row b')).toHaveText(moves, {
					timeout: 150_000
				});
				await page.getByRole('button', { name: 'Share character' }).click();
				const share = page.getByRole('dialog', { name: 'Share character preview' }),
					shareMove = share.getByRole('button', { name: /^States and moves:/ });
				await expect(shareMove).toHaveAttribute('value', 'default');
				await shareMove.click();
				const shareMenu = share.getByRole('menu', { name: 'States and moves', exact: true });
				await expect(shareMenu.getByRole('menuitemradio')).toHaveText([
					'All moves',
					'Idle',
					'Walk',
					'All states',
					'Standing',
					'Everything'
				]);
				await shareMenu.getByRole('menuitemradio', { name: 'Standing', exact: true }).click();
				await expect(share.getByRole('switch')).toBeDisabled();
				await expect(share.getByRole('switch')).not.toBeChecked();
				await noDisabledHover(page, share.locator('.share-animate'));
				await expect(share.getByRole('button', { name: 'Download PNG' })).toBeEnabled();
				await shareMove.click();
				await shareMenu.getByRole('menuitemradio', { name: 'All states', exact: true }).click();
				await expect(shareMove).toHaveAttribute('value', '__all_states__');
				await expect(share.getByRole('button', { name: 'Download PNG' })).toBeEnabled();
				await shareMove.click();
				await shareMenu.getByRole('menuitemradio', { name: 'Walk', exact: true }).click();
				await expect(share.getByRole('switch')).toBeEnabled();
				await expect(share.getByRole('switch')).toBeChecked();
				await page.keyboard.press('Escape');
				const raw = api.calls.filter((c) => c.path === '/v2/animate-with-skeleton-v3');
				expect(raw).toHaveLength(moves.length);
				expect(
					raw.every((c) => (c.body as unknown as { direction: string }).direction === 'west')
				).toBe(true);
				const moveCanvas = page.locator('.move-thumb canvas').first();
				const thumbnail = await moveCanvas.evaluate((canvas: HTMLCanvasElement) => ({
					w: canvas.width,
					h: canvas.height,
					data: Array.from(
						canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
					)
				}));
				expect(
					paintedPixels({ ...thumbnail, data: new Uint8ClampedArray(thumbnail.data) })
				).toEqual({
					left: 0,
					top: 0,
					right: thumbnail.w,
					bottom: thumbnail.h
				});
				const thumbnailBox = (await moveCanvas.boundingBox())!;
				expect(thumbnailBox.width).toBeLessThanOrEqual(56);
				expect(thumbnailBox.height).toBeLessThanOrEqual(56);
			}
			await reloadStudio(page);
			await expect(page.locator('.project-btn')).toContainText('Offline creator test');
			await page.getByRole('button', { name: 'Export', exact: true }).click();
			await page.getByRole('radio', { name: /PNG \+ JSON/ }).click();
			await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
			const downloaded = page.waitForEvent('download');
			await page.getByRole('button', { name: /Download ZIP/ }).click();
			const zipBytes = await readFile((await (await downloaded).path())!);
			const entries = await unzip(new Uint8Array(zipBytes));
			const manifest = JSON.parse(
				new TextDecoder().decode(entries.get('manifest.json'))
			) as Manifest;
			expect(manifest.rig.animations[0]).toMatchObject({ id: 'standing', kind: 'state' });
			expect(manifest.rig.cell).toEqual({ w: config.frame, h: config.frame });
			expect(manifest.rig.directions).toHaveLength(config.rows);
			expect(Object.keys(manifest.rig.rest!)).toHaveLength(8);
			expect(manifest.exportId).toBe('offline_creator_test');
			expect(manifest.rig.baseItem).toBe('base');
			if (!config.reverse) {
				expect(manifest.rig.directions.every((d) => !d.mirrorOf)).toBe(true);
				expect(new Set(manifest.rig.directions.map((d) => d.id)).size).toBe(8);
				const standing = await decodePngBytes(entries.get('layers/base/standing.png')!);
				expect([standing.w, standing.h]).toEqual([config.frame, config.frame * config.rows]);
				expect(errors).toEqual([]);
				return;
			}
			const image = await decodePngBytes(entries.get('layers/base/idle.png')!);
			// The first standalone Idle keeps its approved eight-frame count while it fits Standing.
			expect(image.w).toBe(config.frame * 8);
			expect(image.h).toBe(config.frame * config.rows);
			const first = {
				w: config.frame,
				h: config.frame,
				data: new Uint8ClampedArray(config.frame * config.frame * 4)
			};
			const second = { ...first, data: new Uint8ClampedArray(first.data.length) };
			for (let y = 0; y < config.frame; y++) {
				first.data.set(
					image.data.subarray(y * image.w * 4, (y * image.w + config.frame) * 4),
					y * config.frame * 4
				);
				second.data.set(
					image.data.subarray(
						(y + config.frame) * image.w * 4,
						((y + config.frame) * image.w + config.frame) * 4
					),
					y * config.frame * 4
				);
			}
			expect(first.data).toEqual(flipH(second).data);
			expect(manifest.rig.directions).toEqual([{ id: 'east', mirrorOf: 'west' }, { id: 'west' }]);
			await page.locator('.project-btn').click();
			await page
				.locator('#project-menu')
				.getByRole('button', { name: 'New character', exact: true })
				.click();
			await page.getByRole('button', { name: 'Import character', exact: true }).click();
			await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
			await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
				name: 'custom-character.zip',
				mimeType: 'application/zip',
				buffer: zipBytes
			});
			const imported = page.getByRole('img', { name: 'Character import preview', exact: true });
			await expect(imported).toBeVisible();
			expect((await imported.boundingBox())!.width).toBeLessThanOrEqual(256);
			expect(await imported.locator('canvas').getAttribute('width')).toBe(
				String(config.frame * Math.max(1, Math.min(3, Math.floor(256 / config.frame))))
			);
			await page.getByLabel('Character name', { exact: true }).fill('Restored custom frame');
			await page
				.getByRole('dialog', { name: 'Import from file', exact: true })
				.getByRole('button', { name: 'Import character', exact: true })
				.click();
			await expect(page.locator('.project-btn')).toContainText('Restored custom frame', {
				timeout: 30_000
			});
			const checks = api.calls.filter((c) => c.path === '/v2/estimate-skeleton').length;
			await page.locator('.project-btn').click();
			await page.getByRole('menuitem', { name: /Set up character/ }).click();
			const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
			await setup.getByRole('button', { name: /^Register with PixelLab.*0\.25 gens$/ }).click();
			await connect(page);
			await expect(setup).toContainText('Ready. You can add equipment', { timeout: 60_000 });
			const registrations = api.calls.filter(
				(c) => c.path === '/v2/create-character-v3' && c.body?.reference_image
			);
			expect(registrations).toHaveLength(1);
			expect(Object.keys(registrations[0].body!.direction_images!)).toHaveLength(7);
			const estimates = api.calls.filter((c) => c.path === '/v2/estimate-skeleton');
			expect(estimates).toHaveLength(checks);
			expect(errors).toEqual([]);
		}
	);
}

test('Standard saves artwork from a south sprite without V3 registration', async ({
	page,
	context
}) => {
	const api = new CharacterApi();
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request();
		await fulfill(route, await api.handle(request.method(), request.url(), request.postDataJSON()));
	});
	const sheet = await open(page);
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	const name = sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true });
	await expect(name).toHaveAttribute('placeholder', 'Character');
	await details.fill('A traveling knight');
	await expect(name).toHaveAttribute('placeholder', 'Knight');
	await name.fill('Rowan');
	await details.fill('A front-facing explorer');
	await expect(name).toHaveValue('Rowan');
	await name.clear();
	await expect(name).toHaveValue('');
	await expect(name).toHaveAttribute('placeholder', 'Explorer');
	await advanced(sheet);
	await modelPicker(sheet).selectOption('standard');
	await sheet.getByRole('radio', { name: '48', exact: true }).click();
	const sprite = makeImg(24, 32);
	for (let row = 8; row < 28; row++)
		for (let column = 8; column < 16; column++)
			sprite.data.set([222, 80, 40, 255], (row * 24 + column) * 4);
	await sheet.locator('input[type=file]').setInputFiles({
		name: 'south.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(sprite))
	});
	await expect(sheet.getByText('south.png', { exact: true })).toBeVisible();
	await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
	await connect(page);
	await expect(sheet.getByRole('button', { name: 'Open character', exact: true })).toBeVisible();
	const identities = await page.evaluate(
		() =>
			new Promise<Pick<Manifest, 'name' | 'exportId'>[]>((resolve, reject) => {
				const open = indexedDB.open('pixeldoll');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const db = open.result;
					const query = db.transaction('projects').objectStore('projects').getAll();
					query.onsuccess = () => {
						db.close();
						resolve(
							query.result.flatMap(({ manifest }: { manifest?: Manifest }) =>
								manifest ? [{ name: manifest.name, exportId: manifest.exportId }] : []
							)
						);
					};
					query.onerror = () => reject(query.error);
				};
			})
	);
	expect(identities).toEqual([{ name: 'Explorer', exportId: 'explorer' }]);
	const draw = api.calls.find(
		({ path }) => path === '/v2/create-character-with-8-directions'
	)?.body;
	expect(draw).toMatchObject({ mode: 'standard', image_size: { width: 48, height: 48 } });
	expect(Object.keys(draw?.directions ?? {})).toEqual(['south']);
	const south = draw?.directions;
	if (!south || Array.isArray(south) || !south.south) throw new Error('Missing south sprite');
	const padded = await decodePngBytes(Buffer.from(south.south.base64, 'base64'));
	expect([padded.w, padded.h]).toEqual([48, 48]);
	const expected = makeImg(48, 48);
	for (let row = 0; row < sprite.h; row++)
		expected.data.set(
			sprite.data.subarray(row * 24 * 4, (row + 1) * 24 * 4),
			((row + 8) * 48 + 12) * 4
		);
	expect(Buffer.from(padded.data)).toEqual(Buffer.from(expected.data));
	expect(api.calls.filter(({ path }) => path === '/v2/create-character-v3')).toHaveLength(0);
	expect(api.calls.filter(({ path }) => path === '/v2/estimate-skeleton')).toHaveLength(0);
});

test('switching the model keeps Advanced open and base clothing shows both choices', async ({
	page
}) => {
	const sheet = await open(page);
	await advanced(sheet);
	const create = sheet.getByRole('button', { name: 'Create character', exact: true });
	const advancedRow = sheet.getByRole('button', { name: /^Advanced/ });
	const model = modelPicker(sheet);
	// Each choice names its practical use, its real model and a live price; one is recommended, the cheapest is marked.
	await model.open();
	const names = [
		/^Consistent character views, V3, ~\d+(–\d+)? gens, Recommended$/,
		/^Specific character designs, Pro, ~\d+(–\d+)? gens$/,
		/^Picture-guided style, Pro Flash, ~\d+(–\d+)? gens$/,
		/^Slim, simple characters, Standard, ~\d+(–\d+)? gens, Lowest cost$/
	];
	await expect(model.rows).toHaveCount(names.length);
	for (const [index, name] of names.entries())
		await expect(model.rows.nth(index)).toHaveAccessibleName(name);
	// The menu is keyboard-driven like the app's other menus: arrows move, Escape closes back on the field.
	await page.keyboard.press('ArrowDown');
	await expect(model.rows.nth(1)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(model.menu).toBeHidden();
	await expect(model).toBeFocused();
	// The tradeoffs under the choice are part of the field: a click there opens the same list.
	await model.getByText('Uses heavy shading and colors can shift.', { exact: true }).click();
	await expect(model.menu).toBeVisible();
	const drop = sheet.getByRole('button', { name: 'Add image', exact: true });
	await model.selectOption('standard');
	await expect(drop).toBeVisible();
	await expect(drop).toBeEnabled();
	await expect(sheet.getByText('Character sprite (optional)', { exact: true })).toBeVisible();
	await expect(drop).toHaveAccessibleDescription(
		/Use a front-facing sprite\. Max \d+ × \d+ px, 8 MB\./
	);
	await model.selectOption('v3');
	await expect(drop).toBeEnabled();
	const missedDrop = await sheet.evaluate((dialog) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File(['unexpected'], 'missed.png', { type: 'image/png' }));
		return !dialog.dispatchEvent(
			new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
		);
	});
	expect(missedDrop).toBe(true);
	await expect(drop).toBeVisible();
	await drop.evaluate((element) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File([], 'guide.png', { type: 'image/png' }));
		element.dispatchEvent(
			new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true })
		);
	});
	await expect(drop).toHaveAttribute('data-variant', 'primary');
	await drop.evaluate(async (element) => {
		const canvas = document.createElement('canvas');
		canvas.width = 160;
		canvas.height = 96;
		canvas.getContext('2d')!.fillRect(8, 8, 32, 64);
		const blob = await new Promise<Blob>((resolve) => canvas.toBlob((result) => resolve(result!)));
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File([blob], 'guide.png', { type: 'image/png' }));
		element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
	});
	const attachment = sheet.getByRole('button', {
		name: 'Choose a different reference image',
		exact: true
	});
	await expect(attachment).toHaveAccessibleDescription(/guide\.png/);
	await expect(attachment).toContainText('80 × 48 px');
	const remove = sheet.getByRole('button', { name: 'Remove reference', exact: true });
	await model.selectOption('standard');
	await customPreset(sheet, 'Body size presets').click();
	const body = sheet.getByRole('spinbutton', { name: 'Body size', exact: true });
	await expect(create).toHaveAttribute('aria-disabled', 'true');
	await body.fill('96');
	await expect(attachment).toBeVisible();
	await expect(attachment).toBeEnabled();
	await expect(attachment).toContainText('guide.png');
	await expect(remove).toBeEnabled();
	await expect(create).toHaveAttribute('aria-disabled', 'false');
	await model.selectOption('pro');
	await expect(attachment).toBeEnabled();
	await expect(remove).toBeEnabled();
	await expect(sheet.getByText(/sketch or character design/)).toBeVisible();
	await model.selectOption('pro-flash');
	await expect(sheet.getByText(/use artwork as a style guide/i)).toBeVisible();
	await expect(attachment).toHaveAccessibleDescription(/guide\.png/);
	await remove.click();
	await expect(drop).toBeFocused();
	await model.selectOption('pro');
	await expect(advancedRow).toHaveAttribute('aria-expanded', 'true');
	await expect(sheet.getByRole('combobox', { name: 'Outline', exact: true })).toHaveCount(0);
	// The model's limits (MODELS) drive the body field: a size V3 accepts survives switching to Pro, which explains and
	// blocks it instead of clamping it.
	await model.selectOption('v3');
	await body.fill('172');
	await expect(body).not.toHaveAttribute('aria-invalid', 'true');
	// The list says what Pro needs before it is picked, instead of an unexplained "Unavailable".
	await model.open();
	await expect(model.rows.nth(1)).toHaveAccessibleName(
		/^Specific character designs, Pro, Not for these settings$/
	);
	await expect(model.rows.nth(1)).toHaveAccessibleDescription(
		/Body size must be 32–168 whole pixels with Pro\./
	);
	await model.selectOption('pro');
	await expect(body).toHaveValue('172');
	await expect(body).toHaveAttribute('max', '168');
	await expect(body).toHaveAttribute('aria-invalid', 'true');
	await expect(sheet.locator('.field-error')).toHaveText(
		'Body size must be 32–168 whole pixels with Pro.'
	);
	await expect(create).toHaveAttribute('aria-disabled', 'true');
	await model.selectOption('v3');
	await expect(body).toHaveAttribute('max', '256');
	await expect(sheet.locator('.field-error')).toHaveCount(0);
	// Without the reference image the untouched template still needs a description.
	await expect(create).toHaveAttribute('aria-disabled', 'true');
	await sheet
		.getByRole('textbox', { name: 'Describe the character', exact: true })
		.fill('A calm face');
	await expect(create).toHaveAttribute('aria-disabled', 'false');
	await expect(advancedRow).toHaveAttribute('aria-expanded', 'true');
	await expect(sheet.getByRole('combobox', { name: 'Outline', exact: true })).toBeVisible();
	// The 44 px floor is for one-line fields only: the prompt fields keep their own taller size.
	await expect(
		sheet.getByRole('textbox', { name: 'Describe the character', exact: true })
	).toHaveCSS('min-height', '82px');
	await expect(sheet.getByRole('textbox', { name: 'Exact prompt', exact: true })).toHaveCSS(
		'min-height',
		'160px'
	);
	const clothing = sheet.getByRole('radiogroup', { name: 'Base clothing' });
	const underwear = clothing.getByRole('radio', { name: 'Underwear', exact: true });
	const nothingWorn = clothing.getByRole('radio', { name: 'Nothing worn', exact: true });
	await expect(underwear).toBeChecked();
	await expect(nothingWorn).toBeVisible();
	expect((await clothing.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	for (const radio of [underwear, nothingWorn]) {
		const target = (await radio.boundingBox())!;
		expect(target.width).toBeGreaterThanOrEqual(48);
	}
	await nothingWorn.click();
	await expect(nothingWorn).toBeChecked();
	await expect(underwear).not.toBeChecked();
	await sheet
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Discard me');
	const details = sheet.getByRole('textbox', { name: 'Describe the character', exact: true });
	await details.fill('Discard these details');
	const enhance = promptField(sheet, 'Describe the character').getByRole('button', {
		name: 'Enhance',
		exact: true
	});
	await expect(enhance).toBeEnabled();
	await page.evaluate(() => {
		const decode = window.createImageBitmap;
		window.createImageBitmap = async (source) => {
			window.createImageBitmap = decode;
			await new Promise<void>((resolve) =>
				document.addEventListener('release-reference-decode', () => resolve(), { once: true })
			);
			return decode(source);
		};
	});
	const sprite = makeImg(320, 48);
	sprite.data[3] = 255;
	await sheet.locator('.reference input[type=file]').setInputFiles({
		name: 'fresh-draft.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(sprite))
	});
	await expect(sheet.getByRole('button', { name: 'Opening image', exact: true })).toBeVisible();
	await expect(enhance).toBeDisabled();
	await model.selectOption('pro');
	await page.evaluate(() => document.dispatchEvent(new Event('release-reference-decode')));
	await expect(attachment).toContainText('320 × 48 px');
	await expect(sheet.locator('.reference > small').filter({ hasText: 'Resized from' })).toHaveCount(
		0
	);
	// Leaving keeps the whole draft without asking, the reference included, and New character restores it.
	await back(page);
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await open(page, false);
	await expect(
		sheet.getByRole('textbox', { name: 'Character name (optional)', exact: true })
	).toHaveValue('Discard me');
	await expect(details).toHaveValue('Discard these details');
	await expect(body).toHaveValue('172');
	await expect(nothingWorn).toBeChecked();
	await expect(underwear).not.toBeChecked();
	await expect(attachment).toContainText('fresh-draft.png');
	// Advanced opens by itself when the restored draft changed something there.
	await expect(advancedRow).toHaveAttribute('aria-expanded', 'true');
	await expect(modelPicker(sheet)).toHaveAttribute('value', 'pro');
	await remove.click();
	await expect(drop).toBeVisible();
	await drop.evaluate((element) => {
		const dataTransfer = new DataTransfer();
		const bytes = new Uint8Array(8 * 1024 * 1024 + 1);
		dataTransfer.items.add(new File([bytes], 'too-large.png', { type: 'image/png' }));
		element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
	});
	await expect(sheet.getByRole('alert')).toContainText('no larger than 8 MB');
});
