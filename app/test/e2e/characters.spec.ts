import {
	controlAt,
	currentCharacterAction,
	openStudio,
	reloadStudio,
	equipmentMode,
	equipmentGroup,
	newItem,
	selectedItemDetails,
	openClipTool,
	openItemSection,
	pickItem,
	pointOf,
	openPlaybackPicker,
	skipTips,
	watchArrival,
	creationPanel,
	DEMO_COUNT
} from './immersive-helpers.ts';
import './setup-concurrency.ts';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeImg, type Img } from '../../src/lib/image/png.ts';
import { encodePngBytes, decodePngBytes } from '../../src/lib/image/pngraw.ts';
import { zip, unzip } from '../../src/lib/store/zip.ts';
import { CURRENT_FORMAT } from '../../src/lib/store/manifest.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import type { DressedRecord, StoredProject } from '../../src/lib/store/project.ts';
import { projectEntries, readCharacterZip } from '../../src/lib/store/import.ts';
import { splitBase } from '../../src/lib/dress/regions.ts';
import { composeCell } from '../../src/lib/compose/compose.ts';
import { loadFixture } from '../../src/lib/compose/fixture.ts';
import { DEFAULT_MOVE } from '../../src/lib/rig/rig.ts';
import { modelPicker } from './model-picker.ts';

const ID = 'f6a0bdc5-354e-4682-8df3-55fc3d118737';
const moreOptions = 'button[popovertarget="experience-options"]';

test('State enhancement ignores a late answer after switching pose ideas away and back', async ({
	page,
	context
}, info) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	let calls = 0;
	await context.route('https://*.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance')) {
			await route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		} else if (path.endsWith('/enhance-animation-v3-prompt')) {
			calls++;
			await held;
			await route.fulfill({ json: { enhanced_prompt: 'Keep the left arm raised.' } });
		} else await route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		await (await import(path)).copyDemo();
	});
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	const state = creationPanel(page, 'New state');
	const ideas = state.getByRole('group', { name: 'Pose ideas' });
	const crossed = ideas.getByRole('button', { name: 'Arms crossed', exact: true });
	const text = state.getByRole('textbox', { name: 'Describe the pose', exact: true });
	try {
		await crossed.click();
		const original = await text.inputValue();
		await state.getByRole('button', { name: 'Enhance', exact: true }).click();
		await expect.poll(() => calls).toBe(1);
		await ideas.getByRole('button', { name: 'Hands on hips', exact: true }).click();
		await expect(text).not.toHaveValue(original);
		await crossed.click();
		await expect(text).toHaveValue(original);
		release();
		await expect(page.getByText('Settings changed. Your text was kept.')).toBeVisible();
		await expect(text).toHaveValue(original);
		await expect(state.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
		expect(calls).toBe(1);
	} finally {
		release();
	}
});

test('Edit appearance makes reviewed character and equipment copies from saved pixels', async ({
	page,
	context
}) => {
	const project = await loadFixture((path) =>
		readFile(new URL(`../../public/fixtures/s2/${path}`, import.meta.url))
	);
	const { rig, items } = project.manifest;
	const body = items.find(({ id }) => id === rig.baseItem)!;
	const hat = items.find(({ id }) => id === 'hat_wizard')!;
	hat.untucks = ['hair'];
	hat.follow = 'turn';
	for (const { layers } of [body, hat])
		for (const layer of layers) {
			layer.cells![DEFAULT_MOVE] = Object.fromEntries(
				Object.entries(layer.cells!.walk!).map(([direction, cells]) => [direction, [cells[0]]])
			);
		}
	const archive = await zip(await projectEntries(project));
	const posted: {
		description: string;
		method: string;
		reference_image?: { image: { base64: string }; width: number; height: number };
		edit_images: { image: { type: string; base64: string } }[];
	}[] = [];
	const enhanced: { action: string; last_frame?: { base64: string } }[] = [];
	const pngs = new Map<string, { type: string; base64: string }[]>();
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					subscription: {
						type: 'generations',
						status: 'trial',
						plan: 'Free trial',
						generations: 40,
						total: 40
					},
					credits: { usd: 0 }
				}
			});
		if (path.endsWith('/enhance-animation-v3-prompt') && route.request().method() === 'POST') {
			enhanced.push(route.request().postDataJSON());
			return route.fulfill({
				json: {
					usage: { type: 'generations', generations: 0.05 },
					enhanced_prompt: 'Give the hat a broader, flatter brim'
				}
			});
		}
		if (path.endsWith('/edit-images-v2') && route.request().method() === 'POST') {
			const payload = route.request().postDataJSON() as (typeof posted)[number];
			const id = `appearance-${posted.push(payload)}`;
			pngs.set(
				id,
				await Promise.all(
					payload.edit_images.map(async ({ image }, index) => {
						const png = await decodePngBytes(Buffer.from(image.base64, 'base64'));
						const pixel = png.data.findIndex((a, i) => i % 4 === 3 && a === 255);
						if (id === 'appearance-1' && index === 1) png.data.fill(0);
						// A visible change: the lowest bits of a body's grays are its region marks.
						else png.data[pixel - 3] ^= 8;
						return {
							type: 'base64',
							base64: Buffer.from(await encodePngBytes(png)).toString('base64')
						};
					})
				)
			);
			return route.fulfill({ status: 202, json: { background_job_id: id } });
		}
		const id = path.split('/').pop()!;
		if (pngs.has(id))
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					created_at: '',
					last_response: { images: pngs.get(id) },
					usage: { type: 'generations', generations: 10 }
				}
			});
		return route.fulfill({ status: 404, json: {} });
	});
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-appearance-key')
	);
	await openStudio(page, '/');
	const nameMenu = page.locator('.project-btn');
	await nameMenu.click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'appearance.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await page.getByLabel('Character name', { exact: true }).fill('Appearance source');
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(nameMenu).toContainText('Appearance source');

	const read = () =>
		page.evaluate(
			() =>
				new Promise<StoredProject[]>((resolve, reject) => {
					const request = indexedDB.open('pixeldoll');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const q = request.result.transaction('projects').objectStore('projects').getAll();
						q.onsuccess = () => {
							request.result.close();
							resolve(q.result.filter((value) => !!value?.manifest));
						};
						q.onerror = () => reject(q.error);
					};
				})
		);
	const source = (await read()).find(({ manifest }) => manifest.name === 'Appearance source')!;
	const edit = page.getByRole('dialog', { name: /^Edited copy of / });
	const action = /^Make copy with new look…$/;
	const characterEditor = async () => {
		await nameMenu.click();
		await currentCharacterAction(page, action);
		await expect(edit).toBeVisible();
	};
	await characterEditor();
	const choices = edit.getByRole('radiogroup', { name: 'Choose an edit' });
	await expect(choices.getByRole('radio', { name: 'Underwear', exact: true })).toBeChecked();
	const viewport = page.viewportSize()!;
	for (const size of [
		{ width: 320, height: 568 },
		{ width: 568, height: 320 }
	]) {
		await page.setViewportSize(size);
		await expect(choices).toBeVisible();
		await expect
			.poll(() =>
				choices.evaluate((group) => {
					const sheet = group.closest('.sheet-body')!.getBoundingClientRect();
					const control = group.getBoundingClientRect();
					const label = document.createRange();
					label.selectNodeContents(group.querySelector('.bu-segment-face > span')!);
					return (
						control.left >= sheet.left - 1 &&
						control.right <= sheet.right + 1 &&
						control.bottom <= sheet.bottom + 1 &&
						group.scrollWidth <= group.clientWidth + 1 &&
						label.getClientRects().length === 1 &&
						Math.abs(control.height - 44) <= 1
					);
				})
			)
			.toBe(true);
	}
	await page.setViewportSize(viewport);
	const underwear = choices.getByRole('radio', { name: 'Underwear', exact: true });
	await underwear.focus();
	await underwear.press('ArrowRight');
	await expect(choices.getByRole('radio', { name: 'Nothing worn', exact: true })).toBeChecked();
	await expect(edit.getByRole('img', { name: 'Original', exact: true })).toBeVisible();
	const generate = edit.getByRole('button', { name: /^Create new character ·/ });
	await expect(generate).toBeEnabled();
	expect(posted).toHaveLength(0);
	await generate.click();
	await expect(edit.getByRole('heading', { name: 'Review the edit' })).toBeVisible();
	expect(posted).toHaveLength(1);
	expect(posted[0].description).toContain('nothing worn');
	await reloadStudio(page);
	// After a reload the copy waits among the characters, one click from its review.
	await nameMenu.click();
	await page.getByRole('menuitem', { name: 'Character selection', exact: true }).click();
	await page
		.getByRole('button', {
			name: 'Ready to review… · Edited copy of Appearance source',
			exact: true
		})
		.click();
	const saveCharacter = edit.getByRole('button', { name: 'Save as new character', exact: true });
	await expect(saveCharacter).toBeEnabled();
	await expect(edit.getByText(/Saving this copy keeps the original artwork/)).toContainText('East');
	await expect(
		edit.locator('header').getByRole('button', { name: 'Download paid results' })
	).toBeVisible();
	await expect(edit.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
	expect(posted).toHaveLength(1);
	await saveCharacter.click();
	await expect(edit).toBeHidden();
	await expect
		.poll(async () =>
			(await read())
				.find(({ manifest }) => manifest.name === 'Appearance source (edited)')
				?.manifest.rig.animations.map(({ id }) => id)
		)
		.toEqual(['default']);
	expect((await read()).find(({ id }) => id === source.id)!.manifest.rig.baseHash).toBe(
		source.manifest.rig.baseHash
	);
	const editedBody = (await read()).find(
		({ manifest }) => manifest.name === 'Appearance source (edited)'
	)!.manifest.items[0].layers[0].cells![DEFAULT_MOVE];
	const originalBody = source.manifest.items.find(({ id }) => id === source.manifest.rig.baseItem)!
		.layers[0].cells![DEFAULT_MOVE];
	expect(editedBody.east).toEqual(originalBody.east);
	expect(editedBody.south).not.toEqual(originalBody.south);
	await nameMenu.click();
	await page
		.locator('#project-menu')
		.getByRole('menuitemradio', { name: 'Appearance source', exact: true })
		.click();
	await equipmentGroup(page, 'Head');
	await pickItem(page, hat.name);
	const details = await selectedItemDetails(page);
	await details.getByRole('button', { name: 'Item actions', exact: true }).click();
	await page.getByRole('menuitem', { name: action }).click();
	const editItem = edit.getByRole('button', { name: /^Create new item ·/ });
	await expect(edit.getByRole('radio')).toHaveCount(0);
	await expect(edit.getByRole('button', { name: 'Back to Item' })).toBeVisible();
	const instructions = edit.getByRole('textbox', { name: 'What should change?' });
	await instructions.fill('Make the brim broader');
	const referenceImage = makeImg(32, 32);
	referenceImage.data.set([150, 45, 20, 255], (16 * 32 + 16) * 4);
	const reference = await encodePngBytes(referenceImage);
	await edit.locator('input[type=file]').setInputFiles({
		name: 'reference.png',
		mimeType: 'image/png',
		buffer: Buffer.from(reference)
	});
	await expect(editItem).toBeEnabled();
	await expect(edit.getByRole('button', { name: 'Copy prompt' })).toBeEnabled();
	await edit.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(instructions).toHaveValue('Give the hat a broader, flatter brim');
	expect(enhanced).toHaveLength(1);
	expect(enhanced[0].action).toBe('Make the brim broader');
	expect(enhanced[0].last_frame?.base64).toBeTruthy();
	await edit.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(instructions).toHaveValue('Make the brim broader');
	expect(posted).toHaveLength(1);
	await editItem.click();
	const worn = edit.getByRole('switch', { name: 'Show on character', exact: true });
	await expect(worn).toBeVisible();
	// Closed, an item's copy waits beside it in the Wardrobe.
	await edit.getByRole('button', { name: 'Close', exact: true }).click();
	const waiting = page.getByRole('button', { name: `${hat.name} (edited), Ready to review` });
	await waiting.click();
	await expect(worn).toBeVisible();
	await worn.check();
	await expect(edit.getByRole('img', { name: 'Edited', exact: true })).toBeVisible();
	await edit.getByRole('button', { name: 'Save as new item', exact: true }).click();
	await expect(edit).toBeHidden();
	await expect(waiting).toHaveCount(0);
	const saved = (await read()).find(({ id }) => id === source.id)!;
	expect(saved.manifest.items.find(({ id }) => id === hat.id)).toMatchObject({
		layers: source.manifest.items.find(({ id }) => id === hat.id)!.layers,
		untucks: ['hair'],
		follow: 'turn'
	});
	expect(saved.manifest.items.find(({ name }) => name === `${hat.name} (edited)`)).toMatchObject({
		untucks: ['hair'],
		follow: 'turn'
	});
	const editedHat = page.getByRole('dialog', { name: `${hat.name} (edited)`, exact: true });
	await expect(editedHat).toBeVisible();
	await openItemSection(editedHat, 'Outfit');
	await expect(
		editedHat.getByRole('switch', { name: 'Show all of Hair under it', exact: true })
	).toBeChecked();
	await expect(editedHat).not.toContainText('This item may partly cover Hair.');
	expect(posted).toHaveLength(2);
	expect(posted[1].description).toContain('Make the brim broader');
	expect(posted[1].method).toBe('edit_with_reference');
	expect(posted[1].reference_image).toMatchObject({ width: 32, height: 32 });
	expect(posted[1].reference_image?.image.base64).toBe(enhanced[0].last_frame?.base64);
	expect(pageErrors).toEqual([]);
});

test.describe('first Studio render in French', () => {
	test.use({ locale: 'fr-CA' });

	test('detects the browser language before rendering and remembers an explicit choice', async ({
		page
	}) => {
		const french = JSON.parse(
			await readFile(new URL('../../src/locales/fr.json', import.meta.url), 'utf8')
		) as typeof import('../../src/locales/fr.json');
		const label = french.toolbar.moreOptions;
		expect(label).not.toBe('More options');
		await page.addInitScript((selector) => {
			const observer = new MutationObserver(() => {
				const label = document.querySelector(selector)?.getAttribute('aria-label');
				if (!label) return;
				document.documentElement.dataset.firstOptionsLabel = label;
				observer.disconnect();
			});
			observer.observe(document, { childList: true, subtree: true, attributes: true });
		}, moreOptions);
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
		await expect(page.locator('html')).toHaveAttribute('data-first-options-label', label);
		await page
			.getByRole('button', { name: french.newCharacterButton.newCharacter, exact: true })
			.first()
			.click();
		const draft = page.getByRole('region', { name: french.create.sheet.title, exact: true });
		const name = draft.getByRole('textbox', {
			name: `${french.import.characterName} ${french.common.optional}`,
			exact: true
		});
		await name.fill('Draft hero');
		await expect(name).toHaveValue('Draft hero');
		// New character is a screen: its localized Back leaves it, keeping the draft without asking.
		await page
			.getByRole('button', {
				name: new RegExp('^' + french.common.backTo.replace('{place}', ''))
			})
			.click();
		await expect(draft).toBeHidden();
		await page.getByRole('button', { name: label, exact: true }).click();
		const settingsTitle = french.export.sheet.settings;
		await page.getByRole('button', { name: `${settingsTitle}…`, exact: true }).click();
		const settings = page.getByRole('dialog', { name: settingsTitle, exact: true });
		await settings
			.getByRole('button', { name: french.experience.tabWardrobe, exact: true })
			.click();
		const filters = settings.getByRole('group', { name: french.sharedVisibility.heading });
		await expect(
			filters.getByRole('switch', { name: french.sharedVisibility.hideAll, exact: true })
		).toBeVisible();
		await expect(filters.locator('.row-name strong').first()).toHaveText(
			french.sharedVisibility.allEmphasis
		);
		await settings.getByRole('button', { name: french.common.close, exact: true }).click();
		await page.getByRole('button', { name: label, exact: true }).click();
		const frenchPicker = page.getByRole('button', { name: french.language.label, exact: true });
		await expect(frenchPicker).toHaveAccessibleDescription('Français');
		await frenchPicker.click();
		const frenchMenu = page.getByRole('group', { name: french.language.label, exact: true });
		await expect(frenchMenu.getByRole('button').first()).toHaveText('Automatique (Français)');
		await expect(frenchMenu.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
		await expect(
			frenchMenu.getByRole('button', { name: 'Deutsch Allemand', exact: true })
		).toBeVisible();
		await frenchMenu.getByRole('button', { name: 'English Anglais', exact: true }).click();
		await expect(page.getByRole('button', { name: 'More options', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Language', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		// The draft left in French survives the language switch.
		await expect(
			creationPanel(page, 'New character').getByRole('textbox', {
				name: 'Character name (optional)',
				exact: true
			})
		).toHaveValue('Draft hero');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		// The reload reopens the untouched New character form. Language is checked from Characters.
		await expect(creationPanel(page, 'New character')).toBeVisible();
		await page.getByRole('button', { name: /^Back to / }).click();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const picker = page.getByRole('button', { name: 'Language', exact: true });
		await expect(picker).toHaveAccessibleDescription('English');
		await picker.focus();
		await page.keyboard.press('Enter');
		const menu = page.getByRole('group', { name: 'Language', exact: true });
		await expect(menu.getByRole('button', { name: 'Deutsch German', exact: true })).toBeVisible();
		await expect(menu.getByRole('button', { name: 'English', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		const automatic = menu.getByRole('button', { name: 'Auto (Français)', exact: true });
		await expect(automatic).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem('pixeldoll.locale')))
			.toBeNull();
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
		await page.getByRole('button', { name: label, exact: true }).click();
		const connectLabel = french.connectSheet.titleConnectPixelLab;
		await page.getByRole('button', { name: `${connectLabel}…`, exact: true }).click();
		const connect = page.getByRole('dialog', { name: connectLabel, exact: true });
		await expect(
			connect.getByLabel(french.connectSheet.secretApiKey, { exact: true })
		).toHaveAttribute('placeholder', /^pixl_[a-f0-9]{32}$/);
		await expect(
			connect.getByRole('button', { name: french.common.close, exact: true })
		).toBeVisible();
	});
});

test.describe('first Studio render in Traditional Chinese', () => {
	test.use({ locale: 'zh-TW', hasTouch: true });

	// A reader of Traditional Chinese reads Simplified far more easily than English, and nobody lists
	// every variant of their language: with no Traditional catalog, Chinese is still Chinese.
	test('shows Simplified Chinese rather than English', async ({ page }) => {
		const chinese = JSON.parse(
			await readFile(new URL('../../src/locales/zh-Hans.json', import.meta.url), 'utf8')
		) as typeof import('../../src/locales/zh-Hans.json');
		await page.setViewportSize({ width: 320, height: 640 });
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans');
		await page.getByRole('button', { name: chinese.toolbar.moreOptions, exact: true }).click();
		const trigger = page.getByRole('button', { name: chinese.language.label, exact: true });
		await expect(trigger.getByText('简体中文', { exact: true })).toBeVisible();
		await trigger.tap();
		const picker = page.getByRole('group', { name: chinese.language.label, exact: true });
		await expect(picker.getByRole('button').first()).toHaveText(
			chinese.language.auto.replace('{language}', '简体中文')
		);
		await expect(picker.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
		await expect(picker.locator('.language-option > [lang]:first-child')).toHaveText([
			'Bahasa Indonesia',
			'Deutsch',
			'English',
			'Español',
			'Français',
			'Português (Brasil)',
			'Türkçe',
			'한국어',
			'日本語',
			'简体中文'
		]);
	});
});

test.describe('first Studio render with a stalled Japanese catalog', () => {
	test.use({ locale: 'ja-JP' });

	test('opens in English and switches to Japanese when the catalog arrives', async ({ page }) => {
		const japanese = JSON.parse(
			await readFile(new URL('../../src/locales/ja.json', import.meta.url), 'utf8')
		) as typeof import('../../src/locales/ja.json');
		let release!: () => void, markRequested!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const requested = new Promise<void>((resolve) => {
			markRequested = resolve;
		});
		await page.route(/\/assets\/ja-[^/]+\.js$/, async (route) => {
			markRequested();
			await held;
			await route.continue();
		});
		try {
			await page.goto('/', { waitUntil: 'commit' });
			await requested;
			await expect(page.getByRole('button', { name: 'More options', exact: true })).toBeVisible();
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		} finally {
			release();
		}
		await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
		await expect(
			page.getByRole('button', { name: japanese.toolbar.moreOptions, exact: true })
		).toBeVisible();
	});
});

test('the demo quick ZIP carries its Play mode clips', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto(
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	// This can be the shard's first Vite load.
	await expect(page.locator('.customize-action')).toBeEnabled({ timeout: 20_000 });
	await page
		.getByRole('button', { name: 'More actions for Adventurer (demo)', exact: true })
		.click();
	const downloaded = page.waitForEvent('download');
	await page.getByRole('menuitem', { name: 'Download ZIP', exact: true }).click();
	const files = await unzip(new Uint8Array(await readFile((await (await downloaded).path())!)));
	const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
	// The demo has no saved record, yet its Play mode walk and attack still reach the game files.
	expect(manifest.export.roles.walk[0].clip).toBe('walk');
	expect([...manifest.export.roles.walk[0].directions].sort()).toEqual([
		'east',
		'north',
		'south',
		'west'
	]);
	// Cross punch faces south only; every other aim plays the attack made from the walk, shipped as its own clip.
	expect(manifest.export.roles.attack).toEqual([
		{ clip: 'cross-punch', directions: ['south'] },
		{ clip: 'walk-attack', directions: ['south', 'east', 'north', 'west'] }
	]);
	expect(manifest.rig.animations.some((clip: { id: string }) => clip.id === 'walk-attack')).toBe(
		true
	);
});

test('unselected demo shows its facts after reload', async ({ page }, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto(
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	// This can be the shard's first Vite load.
	await expect(page.locator('.customize-action')).toBeEnabled({ timeout: 20_000 });
	await expect(page.locator('.selected-name-text')).toHaveText('Adventurer Demo');
	await expect(page.locator('.character-row strong .badge')).toHaveText(
		Array.from({ length: DEMO_COUNT }, () => 'Demo')
	);
	const demoActions = page.getByRole('button', {
		name: 'More actions for Adventurer (demo)',
		exact: true
	});
	await demoActions.click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const demoWindow = page.locator('dialog.character-window[open]');
	await openItemSection(demoWindow, 'Cost');
	await expect(demoWindow.getByText('Demo art is free', { exact: true })).toBeVisible();
	await expect(demoWindow.getByText('$0.00 · 0 gens', { exact: true })).toBeVisible();
	await demoWindow.getByRole('button', { name: 'Close', exact: true }).click();
	await page
		.getByRole('button', { name: 'More actions for Adventurer (demo)', exact: true })
		.click();
	await page.getByRole('menuitem', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('.selected-name-text')).toHaveText('Adventurer copy');
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const state = await import(path);
		await state.renameProject('Saved hero');
	});
	const savedActions = page.getByRole('button', {
		name: 'More actions for Saved hero',
		exact: true
	});
	await expect(savedActions).toHaveAttribute('title', 'More actions for Saved hero');
	await expect(savedActions.locator('svg')).toHaveCount(1);
	await savedActions.click();
	await expect(page.getByRole('menuitem', { name: 'Make editable copy', exact: true })).toHaveCount(
		0
	);
	// Cost estimate: opens from the character's View and edit window, beside its recorded cost, prices the copy and
	// follows an input change.
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const savedWindow = page.locator('dialog.character-window[open]');
	await openItemSection(savedWindow, 'Cost');
	await expect(savedWindow.getByText('Demo art is free', { exact: true })).toBeVisible();
	await expect(savedWindow.getByText('$0.00 · 0 gens', { exact: true })).toBeVisible();
	await savedWindow.getByRole('button', { name: /^Cost estimate/ }).click();
	const estimate = page.getByRole('dialog', { name: 'Cost estimate', exact: true });
	// Opened from the window, its Back returns there.
	await expect(
		estimate.getByRole('button', { name: 'Back to Saved hero', exact: true })
	).toBeVisible();
	const amount = estimate.locator('.amount');
	await expect(amount).toHaveText(/^\$\d+\.\d\d$/);
	const before = await amount.textContent();
	await estimate.getByRole('button', { name: 'Increase Moves', exact: true }).click();
	await expect(amount).not.toHaveText(before!);
	// Reset stays in place: it only turns inactive once the inputs match the character again.
	const reset = estimate.getByRole('button', { name: 'Reset estimate', exact: true });
	await reset.click();
	await expect(amount).toHaveText(before!);
	await expect(reset).toHaveAttribute('aria-disabled', 'true');
	// Plan budgets several characters: three cost three times one.
	await estimate.getByRole('radio', { name: 'Plan', exact: true }).check();
	await expect(estimate.getByText('Estimate for 1 new character', { exact: true })).toBeVisible();
	await expect(estimate.getByRole('spinbutton', { name: 'Additional states' })).toHaveValue('0');
	await expect(estimate.getByText('Standing is included with the character.')).toBeVisible();
	const readout = estimate.locator('.readout');
	await expect(readout).toContainText(/gens? · 1 billing month/);
	const details = estimate.locator('details.details > summary');
	await details.click();
	const quota = estimate.locator('.receipt > .line').first();
	await expect(quota).toContainText('Fits in 1 billing month');
	const tier = estimate.getByRole('combobox', { name: /^Tier/ });
	await tier.selectOption('0');
	await expect(readout).not.toContainText('billing month');
	await expect(quota).toContainText('Choose a paid plan to see how many months you’ll need.');
	await tier.selectOption('2');
	await expect(quota).toContainText('5,000 gens / month');
	await estimate.getByRole('spinbutton', { name: 'Characters', exact: true }).fill('3000');
	await expect(readout).toContainText(/gens? · [\d,]+ billing months/);
	await expect(quota).toContainText(/Fits in [\d,]+ billing months/);
	await reset.click();
	await details.click();
	const cents = async () => Math.round(Number((await amount.textContent())!.slice(1)) * 100);
	await estimate.getByRole('button', { name: 'Increase Moves', exact: true }).click();
	const one = await cents();
	await estimate.getByRole('button', { name: 'Increase Characters', exact: true }).click();
	await estimate.getByRole('button', { name: 'Increase Characters', exact: true }).click();
	await expect(estimate.getByText('Estimate for 3 new characters', { exact: true })).toBeVisible();
	expect(Math.abs((await cents()) - 3 * one)).toBeLessThanOrEqual(2);
	// Copy hands over the open tab as Discord Markdown, without touching the system clipboard.
	await page.evaluate(() => {
		navigator.clipboard.writeText = async (value) => void ((window as any).costReport = value);
	});
	await estimate.getByRole('button', { name: 'Copy report as Markdown', exact: true }).click();
	await expect(estimate.getByRole('status').filter({ hasText: 'Report copied' })).toHaveCount(1);
	const report = await page.evaluate(() => (window as any).costReport as string);
	expect(report.startsWith(`## Cost estimate · Plan\n**${await amount.textContent()}**\n`)).toBe(
		true
	);
	expect(report).toContain('\n-# Estimate for 3 new characters\n');
	expect(report).toMatch(/gens? · 1 billing month\n/);
	expect(report).toContain('\n### Settings\n');
	expect(report).toContain('\n- Characters · 3\n');
	expect(report).toContain(
		'\n- Additional states · 0 · Standing is included with the character.\n'
	);
	expect(report).toContain('\n- Fits in 1 billing month · ');
	expect(report).toMatch(/\n- Moves · 1 move · \*\*\$\d+\.\d\d\*\* · [\d.,]+ gens?\n  - /);
	// A much bigger planned character crosses the item design price bands (a 160 px frame).
	const three = await cents();
	await estimate.locator('input[aria-labelledby="cost-size"]').fill('128');
	await expect(estimate.getByText('160 px frame', { exact: true })).toBeVisible();
	await expect.poll(cents).toBeGreaterThan(three);
	await estimate.getByRole('radio', { name: 'Saved hero', exact: true }).check();
	await estimate.locator('details.details > summary').click();
	const setupSpend = estimate.locator('.line').filter({ hasText: 'Recorded setup spend' });
	await expect(setupSpend).toContainText('0 gens');
	await estimate.getByRole('button', { name: 'Set up character', exact: true }).click();
	await expect(estimate).toHaveCount(0);
	const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
	await expect(setup.getByRole('button', { name: /^Set up.*3\.25 gens$/ })).toBeEnabled();
	await setup.getByRole('button', { name: 'Close', exact: true }).click();
	await savedActions.click();
	await page.keyboard.press('Escape');
	await page
		.getByRole('button', { name: 'More actions for Adventurer (demo)', exact: true })
		.click();
	await page.getByRole('menuitem', { name: 'Make editable copy', exact: true }).click();
	await expect(
		page
			.locator('.cast-library')
			.getByRole('menu', {
				name: 'Actions for Adventurer (demo)',
				exact: true,
				includeHidden: true
			})
			.getByRole('menuitem', {
				name: 'Make editable copy',
				exact: true,
				includeHidden: true
			})
	).toBeEnabled();
	await expect(page.locator('.selected-name-text')).toHaveText('Saved hero');
	await expect(page.locator('.cast-library .character-row')).toHaveCount(1 + DEMO_COUNT);
	await page.reload();
	const rows = page.locator('.cast-library .character-row');
	await expect(rows.filter({ hasText: 'Saved hero' })).toHaveAttribute('aria-pressed', 'true');
	await expect(
		rows.filter({ hasText: 'Adventurer' }).locator('.character-sizes > span')
	).toHaveText([/^\d+×\d+ px body$/, '· 64×64 px frame']);
	await expect(rows.filter({ hasText: 'Adventurer' }).locator('.character-counts')).toHaveText(
		'4 directions · 1 state · 2 moves · 6 items'
	);
	await expect(rows.filter({ hasText: 'Adventurer' })).toHaveAttribute('aria-pressed', 'false');
	await expect
		.poll(() =>
			rows.locator('canvas').evaluateAll(
				(elements, count) =>
					elements.length === count &&
					elements.every((element) => {
						const canvas = element as HTMLCanvasElement;
						const { width, height } = canvas;
						const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
						const visible = (x: number, y: number) => pixels[(y * width + x) * 4 + 3] > 0;
						const bounds = canvas.getBoundingClientRect();
						return (
							bounds.width === 64 &&
							bounds.height === 64 &&
							getComputedStyle(canvas).objectFit === 'contain' &&
							Array.from({ length: width }, (_, x) => x).some((x) => visible(x, 0)) &&
							Array.from({ length: width }, (_, x) => x).some((x) => visible(x, height - 1)) &&
							Array.from({ length: height }, (_, y) => y).some((y) => visible(0, y)) &&
							Array.from({ length: height }, (_, y) => y).some((y) => visible(width - 1, y))
						);
					}),
				1 + DEMO_COUNT
			)
		)
		.toBe(true);
	await rows.filter({ hasText: 'Adventurer' }).click();
	await expect(rows.filter({ hasText: 'Adventurer' })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
	await page.reload();
	await expect(rows.filter({ hasText: 'Adventurer' })).toHaveAttribute('aria-pressed', 'true');
	await expect(rows.locator('.character-counts')).toHaveText([
		'4 directions · 1 state · 2 moves · 6 items',
		'4 directions · 2 states · 2 moves · 0 items', // the Griffin
		'4 directions · 1 state · 2 moves · 6 items'
	]);
	await page.locator('.customize-action').click();
	await expect(page.locator('.name-text')).toHaveText('Adventurer Demo');
	await expect(page.locator('.name-facts')).toHaveText(
		'64×64 px frame · 4 directions · 1 state · 2 moves · 6 items'
	);
	await page.getByRole('tab', { name: 'Moves', exact: true }).click();
	const moveDetails = page
		.getByRole('tabpanel', { name: 'Moves', exact: true })
		.locator('details')
		.filter({ hasText: 'pivot' });
	await expect(moveDetails.locator('summary')).not.toContainText('…');
	await moveDetails.locator('summary').click();
	await expect(moveDetails.getByText(/^64×64 px, pivot /)).toBeVisible();
	await expect(moveDetails.getByText(/^\d+×\d+ px$/)).toBeVisible();
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText('Saved hero');
	const viewport = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 700 });
	await expect(page.locator('.name-text')).toBeVisible();
	await expect(page.locator('.name-text')).toHaveText('Saved hero');
	await page.setViewportSize(viewport);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Make editable copy', exact: true })).toHaveCount(
		0
	);
});

test('character actions download and delete an unopened character without selecting it', async ({
	page
}, info) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto(
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	// This can be the shard's first Vite load. Wait for the demo before checking the library.
	await expect(page.locator('.customize-action')).toBeEnabled({ timeout: 20_000 });
	await expect(page.locator('.character-row')).toHaveCount(DEMO_COUNT);
	const target = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const state = await import(path);
		const id = await state.copyDemo();
		await state.renameProject('Disposable hero');
		await state.openProject('fixture:s2');
		return id;
	});
	const row = page.locator('.cast-library .character-entry').filter({ hasText: 'Disposable hero' });
	const selected = page.locator('.cast-library .character-row[aria-pressed=true]');
	const touch = await page.context().newCDPSession(page);
	for (const target of [row.locator('.character-row'), row.locator('.character-more')]) {
		const box = (await target.boundingBox())!;
		await touch.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
		});
		await expect(
			page.getByRole('menu', { name: 'Actions for Disposable hero', exact: true })
		).toBeVisible();
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(
			page.getByRole('menu', { name: 'Actions for Disposable hero', exact: true })
		).toBeVisible();
		await expect(selected).toContainText('Adventurer');
		await page.keyboard.press('Escape');
	}
	await row.locator('.character-row').click({ button: 'right' });
	const menu = page.getByRole('menu', { name: 'Actions for Disposable hero', exact: true });
	await expect(menu).toBeVisible();
	await expect(selected).toContainText('Adventurer');
	const actions = await menu.getByRole('menuitem').allTextContents();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Select Disposable hero', exact: true }).click({
		button: 'right'
	});
	await expect(menu.getByRole('menuitem')).toHaveText(actions);
	await expect(selected).toContainText('Adventurer');
	const downloaded = page.waitForEvent('download');
	await menu.getByRole('menuitem', { name: 'Download ZIP', exact: true }).click();
	const download = await downloaded;
	const imported = await readCharacterZip(new Uint8Array(await readFile((await download.path())!)));
	expect(imported.project.manifest.name).toBe('Disposable hero');
	expect(imported.project.manifest.exportId).toBe('adventurer_copy');
	expect(download.suggestedFilename()).toBe('Disposable hero.pixeldoll.zip');
	expect(imported.project.manifest.items.length).toBeGreaterThan(1);
	await row.locator('.character-more').click({ button: 'right' });
	await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	await expect(
		page.getByRole('alertdialog', { name: 'Move Disposable hero to Trash?' })
	).toBeVisible();
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await row.locator('.character-row').focus();
	await page.keyboard.press('Shift+F10');
	await menu.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	// A storage write still running holds the deletion, so repeated Escape lands on the busy alert. Nothing may run between
	// the presses: Playwright's checks count as user activity, which stops Chromium from forcing a dialog closed.
	const release = await page.evaluateHandle(async () => {
		let held = true;
		for (const { name } of await indexedDB.databases()) {
			const opening = indexedDB.open(name!);
			await new Promise((resolve) => (opening.onsuccess = resolve));
			if (!opening.result.objectStoreNames.contains('projects')) continue;
			const projects = opening.result.transaction('projects', 'readwrite').objectStore('projects');
			const hold = () => {
				if (held) projects.count().onsuccess = hold;
				else opening.result.close();
			};
			hold();
		}
		return () => (held = false);
	});
	const deleting = page.getByRole('alertdialog');
	await deleting.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(deleting.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
	for (let press = 0; press < 4; press++) await page.keyboard.press('Escape', { delay: 50 });
	await expect(deleting).toBeVisible();
	await release.evaluate((done) => done());
	await expect(row).toHaveCount(0);
	await expect(selected).toContainText('Adventurer');
	expect(
		await page.evaluate(async (id) => {
			const path = '/src/lib/store/db.ts';
			return !!(await (await import(path)).get('projects', id));
		}, target)
	).toBe(false);

	const demoMenu = page.getByRole('menu', { name: 'Actions for Adventurer (demo)', exact: true });
	await page.locator('.selected-name').click({ button: 'right' });
	await expect(demoMenu.getByRole('menuitem', { name: 'Make editable copy' })).toBeVisible();
	const demoActions = await demoMenu.getByRole('menuitem').allTextContents();
	await page.keyboard.press('Escape');
	await page.locator('.customize-action').click();
	await page.locator('.name-menu').click({ button: 'right' });
	await expect(demoMenu.getByRole('menuitem')).toHaveText(demoActions);
	await page.keyboard.press('Escape');
	const stage = page.locator('.world-stage');
	for (const view of ['Preview', 'Top-down', 'Side-scroller']) {
		await page.getByRole('button', { name: view, exact: true }).click();
		await expect(stage).toHaveAttribute('data-presentation', /still|animation/);
		const hit = await stage.locator('.world-actors').evaluate((canvas: HTMLCanvasElement) => {
			const { width, height } = canvas;
			const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					if (pixels[(y * width + x) * 4 + 3] === 255)
						return { x: (x + 0.5) / devicePixelRatio, y: (y + 0.5) / devicePixelRatio };
				}
			}
			throw new Error('No character pixels on the stage');
		});
		await page.mouse.click(hit.x, hit.y, { button: 'right' });
		// Only Preview offers the menu; the live views keep right-click for attacking.
		if (view === 'Preview') {
			await expect(demoMenu.getByRole('menuitem')).toHaveText(demoActions);
			await page.keyboard.press('Escape');
		} else await expect(demoMenu).toBeHidden();
	}
});

test('character rows keep their ⋮ out of sight until hover or keyboard focus on desktop', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto('/');
	const row = page.locator('.cast-library .character-entry').first();
	const pick = row.locator('.character-row');
	const more = row.locator('.character-more');
	await expect(pick).toBeVisible();
	await page.mouse.move(0, 0);
	await expect(more).toHaveCSS('opacity', '0');
	await expect(pick).toHaveCSS('padding-right', '12px');
	await pick.hover();
	await expect(more).toHaveCSS('opacity', '1');
	await expect(pick).toHaveCSS('padding-right', '48px');
	await page.mouse.move(0, 0);
	await expect(more).toHaveCSS('opacity', '0');
	await expect(pick).toHaveCSS('padding-right', '12px');
	// Keyboard focus reveals it, Tab reaches it, and Enter opens it.
	await page.keyboard.press('Tab');
	await pick.focus();
	await expect(more).toHaveCSS('opacity', '1');
	await expect(pick).toHaveCSS('padding-right', '48px');
	await page.keyboard.press('Tab');
	await expect(more).toBeFocused();
	await expect(more).toHaveCSS('opacity', '1');
	await page.keyboard.press('Enter');
	await expect(more).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Escape');
	await expect(more).toBeFocused();
	await expect(more).toHaveCSS('opacity', '1');
	// An open menu keeps it visible after the pointer leaves.
	await page.mouse.move(0, 0);
	await more.click();
	await expect(more).toHaveAttribute('aria-expanded', 'true');
	await page.mouse.move(0, 0);
	await expect(more).toHaveCSS('opacity', '1');
	await expect(pick).toHaveCSS('padding-right', '48px');

	await page.keyboard.press('Escape');
	await page.locator('.customize-action').click();
	await page.locator('.name-menu').click();
	const menuRow = page.locator('#project-menu .character-entry').first();
	const menuPick = menuRow.getByRole('menuitemradio');
	const menuMore = menuRow.locator('.character-more');
	await expect(menuMore).toHaveCSS('opacity', '0');
	await expect(menuPick).toHaveCSS('padding-right', '12px');
	await menuPick.hover();
	await expect(menuMore).toHaveCSS('opacity', '1');
	await expect(menuPick).toHaveCSS('padding-right', '48px');
	await menuMore.click();
	await expect(menuMore).toHaveAttribute('aria-expanded', 'true');
});

test.describe('character actions on a touch screen', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('the ⋮ stays visible without hover', async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem(
				'pixeldoll.tips',
				'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
			);
			localStorage.setItem('pixeldoll.visited', '1');
		});
		await page.goto('/');
		const more = page.locator('.cast-library .character-more').first();
		await expect(more).toBeVisible();
		await expect(more).toHaveCSS('opacity', '1');
		await expect(page.locator('.cast-library .character-row').first()).toHaveCSS(
			'padding-right',
			'48px'
		);
		expect(
			await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)
		).toBe(false);
	});
});

test.describe('Characters export', () => {
	test.use({ serviceWorkers: 'block' });

	test('the Characters header exports the selected character without opening customization', async ({
		page
	}) => {
		await skipTips(page);
		await page.addInitScript(() => localStorage.setItem('pixeldoll.visited', '1'));
		await page.setViewportSize({ width: 1440, height: 850 });
		let release!: () => void;
		const held = new Promise<void>((resolve) => (release = resolve));
		const exportModule = /\/assets\/ExportSheet-[^/]+\.js(?:\?.*)?$/;
		// Startup warms the sheet module, so hold its request before navigating to the app.
		await page.route(exportModule, async (route) => {
			await held;
			await route.continue();
		});
		const requested = page.waitForRequest(exportModule);
		await page.goto('/');
		const selection = page.locator('.experience.selection');
		const header = selection.locator('.experience-header');
		const exportButton = header.getByRole('button', { name: 'Export', exact: true });
		await selection.getByRole('button', { name: 'Select Griffin (demo)', exact: true }).click();
		const griffin = selection.getByRole('heading', { name: 'Griffin', exact: true });
		await expect(griffin).toBeVisible();
		const next = await selection
			.getByRole('button', { name: 'Next character', exact: true })
			.boundingBox();
		await exportButton.click();
		try {
			await requested;
			await expect(selection.locator('.selection-world')).toHaveAttribute('inert', '');
			await page.mouse.click(next!.x + next!.width / 2, next!.y + next!.height / 2);
		} finally {
			release();
		}
		const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
		await sheet.getByRole('radio', { name: /PNG \+ JSON/ }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			sheet.getByRole('button', { name: /^Download ZIP/ }).click()
		]);
		const files = await unzip(await readFile(await download.path()));
		const path = [...files.keys()].find((name) => name.endsWith('manifest.json'));
		expect(path).toBeDefined();
		const manifest = JSON.parse(new TextDecoder().decode(files.get(path!)));
		expect(manifest.name).toBe('Griffin');
		await expect(sheet).toHaveCount(0);
		await expect(selection).toBeVisible();
		await expect(exportButton).toBeFocused();
		await page.setViewportSize({ width: 320, height: 568 });
		await expect(exportButton).toBeInViewport({ ratio: 1 });
		await expect(selection).toHaveAttribute('data-overflow', /audio/);
		await expect
			.poll(() => header.evaluate((node) => node.scrollWidth - node.clientWidth))
			.toBeLessThanOrEqual(1);
		await exportButton.click();
		await expect(sheet).toBeVisible();
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(exportButton).toBeFocused();
		const search = selection.getByRole('searchbox', { name: 'Search characters', exact: true });
		await search.fill('No character has this name');
		await expect(exportButton).toBeDisabled();
		await search.clear();
		await expect(exportButton).toBeEnabled();
		await exportButton.click();
		await expect(sheet).toBeVisible();
		await page.setViewportSize({ width: 240, height: 568 });
		await expect(selection).toHaveAttribute('data-overflow', /export/);
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();
		const more = header.getByRole('button', { name: 'More options', exact: true });
		await expect(more).toBeFocused();
		await more.click();
		await page.locator('#experience-options .mobile-export').click();
		await expect(sheet).toBeVisible();
		await sheet.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(more).toBeFocused();
	});
});

test('the New character header button opens creation directly on desktop and phone', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.goto('/');
	for (const width of [1440, 390]) {
		await page.setViewportSize({ width, height: 850 });
		const more = page.getByRole('button', { name: 'More options', exact: true });
		await expect(more).toHaveAttribute('title', 'More options');
		await expect(more.locator('svg')).toHaveCount(1);
		const create = page.getByRole('button', { name: 'New character', exact: true });
		await expect(create).toHaveCount(1);
		const trigger = page
			.locator('.experience-header')
			.getByRole('button', { name: 'New character', exact: true });
		const label = trigger.getByText('New character', { exact: true });
		if (width === 1440) {
			await expect(label).toBeVisible();
		} else {
			await expect(label).toBeHidden();
			await expect(trigger.locator('svg:visible')).toHaveCount(1);
		}
		await trigger.click();
		await expect(creationPanel(page, 'New character')).toBeVisible();
		await expect(page.getByRole('menu')).toHaveCount(0);
		const importTrigger = page.locator('.experience-header').getByRole('button', {
			name: 'Import character',
			exact: true
		});
		await importTrigger.click();
		const menu = page.getByRole('menu', { name: 'Import character', exact: true });
		await expect(
			menu.locator('[role="menuitem"] > svg[data-surface-chevron][aria-hidden="true"]')
		).toHaveCount(4);
		await expect(menu.getByRole('menuitem')).toHaveText([
			'From file…',
			'From PixelLab…',
			'From Cloud Sync…',
			'Draw…'
		]);
		if (width === 1440) {
			// Closing the drawing surface returns to the creation form.
			await menu.getByRole('menuitem', { name: 'Draw…', exact: true }).click();
			const drawing = page.getByRole('dialog', { name: 'Draw My character', exact: true });
			await drawing.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
			await expect(page.getByRole('dialog')).toHaveCount(0);
			await importTrigger.click();
		}
		await menu.getByRole('menuitem', { name: 'From Cloud Sync…', exact: true }).click();
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		await expect(settings.locator('[data-setting="cloud-sync"]')).toBeFocused();
		await settings.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(importTrigger).toBeFocused();
		await importTrigger.click();
		await menu.getByRole('menuitem', { name: 'From file…', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Import from file', exact: true })).toBeVisible();
		await expect(page.getByRole('tablist', { name: 'Import source' })).toHaveCount(0);
		await page
			.getByRole('dialog', { name: 'Import from file', exact: true })
			.getByRole('button', { name: 'Close', exact: true })
			.click();
		await importTrigger.click();
		await menu.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
		await expect(
			page.getByRole('dialog', { name: 'Import from PixelLab', exact: true })
		).toBeVisible();
		await expect(
			page.getByLabel('Direct import (connection optional)', { exact: true })
		).toBeVisible();
		await page
			.getByRole('dialog', { name: 'Import from PixelLab', exact: true })
			.getByRole('button', { name: 'Close', exact: true })
			.click();
		await page.keyboard.press('Escape');
		await expect(trigger).toBeFocused();
	}
});

async function multiStateImportZip(incompatible = false) {
	const image = makeImg(48, 48);
	image.data.set([180, 100, 80, 255], (30 * 48 + 24) * 4);
	return zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					states: [
						{
							character: { id: ID, name: 'Base appearance', view: 'low top-down' },
							frames: {
								rotations: { south: 'sprite.png' },
								animations: { walk: { south: ['sprite.png'] } }
							}
						},
						{
							character: {
								id: 'punch-state',
								name: 'Punch appearance',
								view: incompatible ? 'side' : 'low top-down'
							},
							frames: {
								rotations: { south: 'sprite.png' },
								animations: { right_punch: { south: ['sprite.png'] } }
							}
						},
						{
							character: { id: 'still-state', name: 'Still appearance', view: 'low top-down' },
							frames: { rotations: { south: 'sprite.png' }, animations: {} }
						}
					]
				})
			)
		},
		{ name: 'sprite.png', data: await encodePngBytes(image) }
	]);
}

/** The research artifact was saved by an earlier preview; restamp its unchanged artwork in the current format. */
async function currentArtifact(bytes: Uint8Array) {
	const files = await unzip(bytes),
		project = JSON.parse(new TextDecoder().decode(files.get('project.json')!));
	project.manifest.format = CURRENT_FORMAT;
	for (const item of project.manifest.items) if (item.qa) item.qa.clips ??= {};
	files.set('project.json', new TextEncoder().encode(JSON.stringify(project)));
	return Buffer.from(await zip([...files].map(([name, data]) => ({ name, data }))));
}

test('experimental native attack imports with warnings and exact frame stepping without paid requests', async ({
	page,
	context
}) => {
	const requests: string[] = [],
		errors: string[] = [];
	await context.route('https://*.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
		return route.abort();
	});
	page.on('pageerror', (error) => errors.push(error.message));
	const bytes = await currentArtifact(
			await readFile(
				new URL('../../../docs/research/artifacts/2026-11-02-east-axe-studio.zip', import.meta.url)
			)
		),
		native = await unzip(
			await readFile(
				new URL('../../../docs/research/artifacts/2026-11-02-gripped-axe-east.zip', import.meta.url)
			)
		);
	const source = await Promise.all(
		Array.from({ length: 8 }, (_, i) => decodePngBytes(native.get(`preview/${i}.png`)!))
	);
	const normalized = (await readCharacterZip(bytes)).project;
	await splitBase(normalized); // Studio's documented shirt/shorts blue-bit tagging, not an image tolerance.
	const expected = source.map((original, i) => {
		const rendered = composeCell(
			normalized,
			{ body: 'base', main_hand: 'axe' },
			'axe-attack',
			'east',
			i
		)!;
		expect(rendered.data.length).toBe(original.data.length);
		expect(
			rendered.data.findIndex((v, q) =>
				q % 4 === 2 ? (v & ~1) !== (original.data[q] & ~1) : v !== original.data[q]
			),
			'Only the declared blue region bit may change'
		).toBe(-1);
		return rendered;
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'experimental-east-axe.zip',
		mimeType: 'application/zip',
		buffer: bytes
	});
	await expect(
		page.getByRole('img', { name: 'Character import preview', exact: true })
	).toBeVisible();
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(
		page.getByRole('heading', { name: 'EXPERIMENTAL east axe review', exact: true })
	).toBeVisible();
	await equipmentGroup(page, 'Main hand');
	// Status shows on the tile itself and in its accessible name.
	await expect(
		page
			.locator('.equipment-scroll')
			.getByRole('region', { name: 'Main hand', exact: true })
			.getByRole('button', { name: /, needs a look/ })
	).toBeVisible();
	await page.getByRole('button', { name: 'View frames', exact: true }).click();
	const inspect = page.getByRole('dialog', { name: 'View frames', exact: true });
	await expect(inspect).toBeVisible();
	const pause = inspect.getByRole('button', { name: 'Pause', exact: true });
	if (await pause.count()) await pause.click();
	await inspect.getByRole('combobox', { name: 'Move', exact: true }).selectOption('axe-attack');
	const next = inspect.getByRole('button', { name: 'Next frame', exact: true }),
		previous = inspect.getByRole('button', { name: 'Previous frame', exact: true });
	const pixels = () =>
		inspect
			.getByRole('img')
			.locator('canvas')
			.evaluate((canvas: HTMLCanvasElement) => {
				const factor = canvas.width / 144,
					raw = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data,
					out: number[] = [];
				for (let y = 0; y < 144; y++)
					for (let x = 0; x < 144; x++) {
						const q =
							(Math.floor((y + 0.5) * factor) * canvas.width + Math.floor((x + 0.5) * factor)) * 4;
						out.push(...raw.subarray(q, q + 4));
					}
				return out;
			});
	for (let i = 0; i < 8; i++) {
		await expect(inspect.getByText(`Frame ${i + 1} of 8`, { exact: true })).toBeVisible();
		await expect
			.poll(
				async () => {
					const actual = await pixels(),
						q = actual.findIndex((v, j) => v !== expected[i].data[j]);
					return q < 0
						? null
						: {
								index: q,
								x: Math.floor(q / 4) % 144,
								y: Math.floor(q / 4 / 144),
								actual: actual.slice(q - (q % 4), q - (q % 4) + 4),
								expected: Array.from(expected[i].data.slice(q - (q % 4), q - (q % 4) + 4))
							};
				},
				{ message: `Studio frame ${i + 1} must match every native RGBA pixel` }
			)
			.toBeNull();
		await next.click();
	}
	await expect(inspect.getByText('Frame 1 of 8', { exact: true })).toBeVisible();
	await previous.click();
	await expect(inspect.getByText('Frame 8 of 8', { exact: true })).toBeVisible();
	await page.keyboard.press('.');
	await expect(inspect.getByText('Frame 1 of 8', { exact: true })).toBeVisible();
	await expect(inspect.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	await inspect.getByRole('combobox', { name: 'Move', exact: true }).selectOption('default');
	await expect(next).toBeDisabled();
	await expect(previous).toBeDisabled();
	await expect(inspect.getByText('Frame 1 of 1', { exact: true })).toBeVisible();
	for (const size of [
		{ width: 390, height: 844 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(size);
		await expect(next).toBeInViewport();
		await expect(previous).toBeInViewport();
		await expect(inspect.getByText('Frame 1 of 1', { exact: true })).toBeInViewport();
	}
	await inspect.getByRole('button', { name: 'Close', exact: true }).click();
	await page.setViewportSize({ width: 1280, height: 720 });
	const empty = page
		.locator('.equipment-scroll')
		.getByRole('button', { name: 'Empty main hand', exact: true });
	await empty.click();
	await expect(empty).toHaveAttribute('aria-pressed', 'true');
	await page
		.locator('.equipment-scroll')
		.getByRole('button', { name: /^Experimental palm-gripped axe(,|$)/ })
		.click();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Axe attack', exact: true }).check();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: 'Back to Export', exact: true })
		.click();
	await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download ZIP/ }).click();
	const exported = await unzip(await readFile((await (await downloading).path())!)),
		project = JSON.parse(new TextDecoder().decode(exported.get('.pixeldoll/project.json')!));
	expect(
		project.manifest.items.every(
			(item: { qa: { status: string; unmeasured: boolean } }) =>
				item.qa.status === 'warn' && item.qa.unmeasured === true
		)
	).toBe(true);
	const attack = project.manifest.rig.animations.find((a: { id: string }) => a.id === 'axe-attack');
	expect(attack.loop).toBe(false);
	expect(attack.frames.map((f: { ms: number }) => f.ms)).toEqual([
		120, 120, 80, 80, 80, 120, 100, 220
	]);
	const engineManifest = JSON.parse(new TextDecoder().decode(exported.get('manifest.json')!));
	expect(
		engineManifest.rig.animations.find((a: { id: string }) => a.id === 'axe-attack').loop
	).toBe(false);
	const roundtrip = (
		await readCharacterZip(await zip([...exported].map(([name, data]) => ({ name, data }))))
	).project;
	for (let i = 0; i < 8; i++)
		expect(
			composeCell(roundtrip, { body: 'base', main_hand: 'axe' }, 'axe-attack', 'east', i)?.data
		).toEqual(expected[i].data);
	expect(project.manifest.rig.directions).toEqual([{ id: 'east' }]);
	expect(requests).toEqual([]);
	expect(errors).toEqual([]);
});
test.beforeEach(async ({ context }) => {
	await skipTips(context);
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://*.pixellab.ai/**', (route) => route.abort()); // stay offline by default; a test's own route overrides this
});

test('device import previews a dropped ZIP and offers a keyboard-accessible file picker', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://*.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
		return route.abort();
	});
	const image = makeImg(48, 48);
	image.data.set([180, 100, 80, 255], (30 * 48 + 24) * 4);
	const bytes = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(JSON.stringify({ name: 'Drop preview' }))
		},
		{ name: 'rotations/south.png', data: await encodePngBytes(image) }
	]);
	await openStudio(page, '/');
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await page.getByRole('button', { name: 'New character', exact: true }).click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true }),
		drop = dialog.getByRole('region', { name: 'Character ZIP drop area', exact: true });
	const transfer = await page.evaluateHandle((bytes) => {
		const data = new DataTransfer();
		data.items.add(new File([new Uint8Array(bytes)], 'character.ZIP', { type: 'application/zip' }));
		return data;
	}, Array.from(bytes));
	await drop.dispatchEvent('dragenter', { dataTransfer: transfer });
	await expect(drop).toContainText('Release ZIP to preview');
	// Crossing the button inside the drop surface must not reset its active state.
	await drop
		.getByRole('button', { name: 'Choose files', exact: true })
		.dispatchEvent('dragenter', { dataTransfer: transfer });
	await drop
		.getByRole('button', { name: 'Choose files', exact: true })
		.dispatchEvent('dragleave', { dataTransfer: transfer });
	await expect(drop).toContainText('Release ZIP to preview');
	await drop.dispatchEvent('dragleave', { dataTransfer: transfer });
	await expect(drop).toContainText('Drop a character ZIP here');
	await drop.dispatchEvent('dragover', { dataTransfer: transfer });
	await drop.dispatchEvent('drop', { dataTransfer: transfer });
	await expect(
		dialog.getByRole('img', { name: 'Character import preview', exact: true })
	).toBeVisible();
	await expect(dialog.getByLabel('Character name', { exact: true })).toHaveValue('Drop preview');
	// Back drops the staged review, so it asks first.
	await dialog.getByRole('button', { name: 'Back', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	const choosing = page.waitForEvent('filechooser');
	await dialog.getByRole('button', { name: 'Choose files', exact: true }).focus();
	await page.keyboard.press('Enter');
	await (
		await choosing
	).setFiles({ name: 'character.ZIP', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
	await expect(dialog.getByLabel('Character name', { exact: true })).toHaveValue('Drop preview');
	await dialog.getByRole('button', { name: 'Back', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await drop.dispatchEvent('drop', { dataTransfer: transfer });
	await expect(dialog.getByRole('button', { name: 'Import character', exact: true })).toBeEnabled();
	await expect(dialog.getByRole('switch', { name: 'Review pose setup after import' })).toHaveCount(
		0
	);
	await expect(dialog).not.toContainText('Set up the pose rig to fit gear');
	await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Drop preview');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('dialog', { name: 'Set up character', exact: true })).toHaveCount(0);
	// Neither the import dialog nor its underlying creator should block Forward to the imported character.
	await expect
		.poll(() => page.evaluate(() => history.state.viewEntry))
		.toEqual({ studio: true, sheet: false });
	await page.goBack();
	await expect(page.getByRole('complementary', { name: 'Your characters' })).toBeVisible();
	await page.goForward();
	await expect(page.getByRole('tablist', { name: 'Customization panels' })).toBeVisible();
	await expect(page.locator('.project-btn')).toContainText('Drop preview');
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	expect(requests).toEqual([]);
	const wrongId = '00000000-0000-4000-8000-000000000001';
	const wrongImage = makeImg(48, 48);
	wrongImage.data.set([100, 150, 20, 255], (30 * 48 + 24) * 4);
	const wrongZip = await zip([
		{ name: 'metadata.json', data: new TextEncoder().encode('{}') },
		{ name: 'rotations/south.png', data: await encodePngBytes(wrongImage) }
	]);
	await context.route('https://api.pixellab.ai/v2/characters/*/zip', (route) => {
		expect(route.request().method()).toBe('GET');
		expect(route.request().headers().authorization).toBeUndefined();
		return route.fulfill({
			contentType: 'application/zip',
			body: Buffer.from(route.request().url().includes(wrongId) ? wrongZip : bytes)
		});
	});
	await expect(move.getByRole('combobox', { name: 'Action', exact: true })).toBeEnabled();
	await expect(
		move.getByRole('button', { name: 'Link PixelLab character', exact: true })
	).toHaveCount(0);
	await expect(move).not.toContainText('Templates use the original character’s standing artwork.');
	await page.getByRole('button', { name: /^Back to / }).click();
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
	await setup.getByRole('button', { name: 'Link PixelLab character', exact: true }).click();
	const linking = page.getByRole('dialog', { name: 'PixelLab character link', exact: true });
	const link = linking.getByLabel('PixelLab character ID or creator link', { exact: true });
	const viewLink = (dialog: Locator) =>
		dialog.getByRole('link', { name: 'View in PixelLab', exact: true });
	await expect(link).toBeFocused();
	await expect(linking.locator('[data-trail="setup.start"]')).toHaveCount(0);
	await link.fill('invalid-character');
	await link.press('Enter');
	await expect(
		linking.getByText('Enter a PixelLab character ID or creator link.', { exact: true })
	).toBeVisible();
	await link.fill(wrongId);
	await link.press('Enter');
	await expect(linking.getByText(/^The standing views don’t match/)).toBeVisible();
	await link.fill(`https://www.pixellab.ai/create-character/${ID}`);
	await link.press('Enter');
	await expect(viewLink(setup)).toHaveAttribute('href', new RegExp(ID));
	await setup.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('getting-up');
	await expect(move.getByRole('button', { name: /^Generate Getting up/ })).toContainText(
		'Connect PixelLab'
	);
	await page.getByRole('button', { name: /^Back to / }).click();
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	const replacementId = '00000000-0000-4000-8000-000000000002';
	await setup.getByRole('button', { name: 'Replace link', exact: true }).click();
	await link.fill(wrongId);
	await link.press('Enter');
	await expect(linking.getByText(/^The standing views don’t match/)).toBeVisible();
	await expect(viewLink(linking)).toHaveAttribute('href', new RegExp(ID));
	await link.fill(replacementId);
	await link.press('Enter');
	await expect(viewLink(setup)).toHaveAttribute('href', new RegExp(replacementId));
	const savedLink = setup.getByRole('region', { name: 'PixelLab character link' });
	await expect(savedLink.getByText('Linked', { exact: true })).toBeVisible();
	const savedId = savedLink.getByLabel('PixelLab character ID', { exact: true });
	const copyId = savedLink.getByRole('button', { name: 'Copy ID', exact: true });
	await expect(savedId).toHaveAttribute('type', 'password');
	await expect(savedId).not.toBeEditable();
	await expect(copyId).toBeDisabled();
	await savedLink.getByRole('button', { name: 'Show character ID', exact: true }).click();
	await expect(savedId).toHaveAttribute('type', 'text');
	await expect(savedId).toHaveValue(replacementId);
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await copyId.click();
	await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(replacementId);
	await savedLink.getByRole('button', { name: 'Hide character ID', exact: true }).click();
	await expect(savedId).toHaveAttribute('type', 'password');
	await expect(copyId).toBeDisabled();
	const imported = await page.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('pixeldoll');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const records = await new Promise<StoredProject[]>((resolve, reject) => {
			const request = db.transaction('projects').objectStore('projects').getAll();
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		db.close();
		return records
			.filter((rec) => rec.manifest?.name === 'Drop preview')
			.map((rec) => rec.character?.id);
	});
	expect(imported).toEqual([replacementId]);
	await context.route('https://api.pixellab.ai/v2/balance', (route) =>
		route.fulfill({
			json: {
				credits: { type: 'usd', usd: 0 },
				subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
			}
		})
	);
	await context.route(`https://api.pixellab.ai/v2/characters/${replacementId}`, (route) =>
		route.fulfill({
			json: {
				id: replacementId,
				template_id: 'mannequin',
				rotation_urls: { south: 'https://example.com/south.png' }
			}
		})
	);
	await setup.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const actions = move.getByRole('combobox', { name: 'Action', exact: true });
	await actions.selectOption('getting-up');
	await move.getByRole('button', { name: /^Generate Getting up/ }).click();
	await page
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('test-only-not-a-real-key');
	await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(actions).toHaveValue('getting-up');
	await expect(move.getByRole('button', { name: /^Generate Getting up/ })).toBeEnabled();
	await transfer.dispose();
	expect(requests).toEqual([]);
});

test('device import validates dropped files and picker files before previewing', async ({
	page
}) => {
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true }),
		drop = dialog.getByRole('region', { name: 'Character ZIP drop area', exact: true });
	for (const [files, message] of [
		[[{ name: 'first.zip' }, { name: 'second.zip' }], 'Choose one character ZIP at a time.'],
		[[{ name: 'sprite.png' }], 'Choose a ZIP file exported from PixelLab or PixelDoll.'],
		[[{ name: 'large.zip', size: 64 * 1024 * 1024 + 1 }], 'Choose a ZIP smaller than 64 MB.']
	] as const) {
		const transfer = await page.evaluateHandle((files) => {
			const data = new DataTransfer();
			for (const entry of files) {
				const file = new File(['invalid'], entry.name, { type: 'application/zip' });
				if ('size' in entry) Object.defineProperty(file, 'size', { value: entry.size });
				data.items.add(file);
			}
			return data;
		}, files);
		await drop.dispatchEvent('drop', { dataTransfer: transfer });
		await expect(dialog.getByRole('alert')).toHaveText(message);
		await expect(
			dialog.getByRole('button', { name: 'Import character', exact: true })
		).toBeDisabled();
		await expect(dialog.getByRole('button', { name: 'Choose files', exact: true })).toBeEnabled();
		await transfer.dispose();
	}
	const picker = dialog.getByLabel('Character ZIP', { exact: true });
	await picker.setInputFiles({
		name: 'sprite.png',
		mimeType: 'image/png',
		buffer: Buffer.from('invalid')
	});
	// The picker takes images too: one that cannot be read says so, as a wrong choice of file.
	await expect(dialog.getByRole('alert')).toHaveText(
		'This image could not be opened. Choose a different file.'
	);
	const file = { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('invalid') };
	await picker.setInputFiles(file);
	await expect(dialog.getByRole('alert')).not.toHaveText(
		'Choose a ZIP file exported from PixelLab or PixelDoll.'
	);
	await expect(picker).toHaveValue('');
	await picker.setInputFiles(file);
	await expect(dialog.getByRole('alert')).toBeVisible();
	// A file that fails to import can be reported; the wrong choices of file above cannot (their exact text has no Report).
	await expect(
		dialog.getByRole('alert').getByRole('button', { name: 'Report this problem', exact: true })
	).toBeVisible();
	await expect(
		dialog.getByRole('button', { name: 'Import character', exact: true })
	).toBeDisabled();
});

test('device import ignores extra drops while reading and cancels without a late preview', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		const read = File.prototype.arrayBuffer;
		File.prototype.arrayBuffer = async function () {
			if (this.name === 'held.zip')
				await new Promise<void>((resolve) => {
					(window as unknown as { releaseImportRead: () => void }).releaseImportRead = resolve;
				});
			return read.call(this);
		};
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true }),
		drop = dialog.getByRole('region', { name: 'Character ZIP drop area', exact: true });
	const transfer = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		data.items.add(new File(['invalid'], 'held.zip', { type: 'application/zip' }));
		return data;
	});
	// Outside the drop surface, files cannot navigate the page or start an import.
	await expect(drop).toBeVisible();
	expect(
		await page.evaluate(
			(data) =>
				document.body.dispatchEvent(
					new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
				),
			transfer
		)
	).toBe(false);
	await expect(drop).toContainText('Drop a character ZIP here');
	await drop.dispatchEvent('drop', { dataTransfer: transfer });
	await expect(drop).toContainText('Reading your ZIP…');
	const second = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		data.items.add(new File(['invalid'], 'extra.png', { type: 'image/png' }));
		return data;
	});
	await drop.dispatchEvent('drop', { dataTransfer: second });
	await expect(drop).toContainText('Reading your ZIP…');
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await page.evaluate(() =>
		(window as unknown as { releaseImportRead: () => void }).releaseImportRead()
	);
	// Leave creation too: its reference drop handling is independent of the dismissed import.
	await page.locator('.experience-header .header-back').click();
	await expect(page.locator('.project-btn')).toBeVisible();
	expect(
		await page.evaluate(
			(data) =>
				document.body.dispatchEvent(
					new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
				),
			transfer
		)
	).toBe(true);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await expect(drop).toContainText('Drop a character ZIP here');
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await transfer.dispose();
	await second.dispose();
});

test('device import includes sibling moves and preserves explicit selections when changing standing poses', async ({
	page
}) => {
	const bytes = await multiStateImportZip();
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await dialog.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'multi-state.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await expect(dialog.locator('.import-preview')).toContainText('2 moves');
	const moves = dialog.getByRole('group', { name: 'Moves to import', exact: true }),
		base = moves.getByRole('checkbox', { name: /^Base appearance/ }),
		punch = moves.getByRole('checkbox', { name: /^Punch appearance/ });
	const states = dialog.getByRole('group', { name: 'Also import as states', exact: true });
	const punchState = states.getByRole('checkbox', { name: 'Punch appearance', exact: true });
	await expect(punchState).toBeChecked();
	await expect(
		states.getByRole('checkbox', { name: 'Still appearance', exact: true })
	).toBeChecked();
	await expect(dialog.locator('.import-preview')).toContainText('3 states · 2 moves');
	await punchState.uncheck();
	await expect(dialog.locator('.import-preview')).toContainText('2 states · 2 moves');
	await expect(moves).toContainText('Moves keep their state’s look.');
	await expect(base).toBeChecked();
	await expect(base).toBeEnabled();
	await expect(punch).toBeChecked();
	await dialog.getByLabel('Character name', { exact: true }).fill('Keep my character name');
	await punch.uncheck();
	await expect(dialog.locator('.import-preview')).toContainText('1 move');
	await expect(dialog.getByLabel('Character name', { exact: true })).toHaveValue(
		'Keep my character name'
	);
	await punch.check();
	await expect(dialog.locator('.import-preview')).toContainText('2 moves');
	await dialog
		.getByRole('combobox', { name: 'Standing pose state', exact: true })
		.selectOption('punch-state');
	await expect(base).toBeEnabled();
	await expect(base).toBeChecked();
	await expect(punch).toBeEnabled();
	await expect(dialog.getByLabel('Character name', { exact: true })).toHaveValue(
		'Keep my character name'
	);
	await base.uncheck();
	await expect(dialog.locator('.import-preview')).toContainText('1 move');
	await dialog
		.getByRole('combobox', { name: 'Standing pose state', exact: true })
		.selectOption('still-state');
	await expect(punchState).not.toBeChecked();
	await expect(
		states.getByRole('checkbox', { name: 'Base appearance', exact: true })
	).toBeChecked();
	await expect(base).not.toBeChecked();
	await expect(punch).toBeChecked();
	await expect(punch).toBeEnabled();
	await expect(dialog.locator('.import-preview')).toContainText('1 move');
	await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect((await openPlaybackPicker(page)).getByRole('menuitemradio')).toHaveText([
		'Right punch',
		'Standing',
		'Base appearance'
	]);
	await page.keyboard.press('Escape');
	await reloadStudio(page);
	await expect((await openPlaybackPicker(page)).getByRole('menuitemradio')).toHaveText([
		'Right punch',
		'Standing',
		'Base appearance'
	]);
	await page.keyboard.press('Escape');
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Right punch', exact: true }).click();
	await openClipTool(page, /^Create state from/);
	const capture = creationPanel(page);
	await expect(capture.getByRole('radio', { name: 'Right punch', exact: true })).toBeChecked();
	// The stage holds the source frame: no play control while New state is open.
	await expect(page.getByRole('button', { name: /^(Pause|Play)$/ })).toHaveCount(0);
});

test('New move and New state import a linked character’s missing artwork from PixelLab for free', async ({
	page,
	context
}) => {
	const PUNCH = '1d2c3b4a-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
		STILL = '2e3d4c5b-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
	const im = makeImg(48, 48);
	for (let y = 15; y < 44; y++) im.data.set([180, 100, 80, 255], (y * 48 + 24) * 4);
	const sprite = await encodePngBytes(im);
	const state = (id: string, name: string, animations: Record<string, unknown>) => ({
		character: { id, name, view: 'low top-down' },
		frames: { rotations: { south: 'sprite.png' }, animations }
	});
	const character = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					states: [
						state(ID, 'Base appearance', { walk: { south: ['sprite.png'] } }),
						state(PUNCH, 'Punch appearance', { right_punch: { south: ['sprite.png'] } }),
						state(STILL, 'Still appearance', {})
					]
				})
			)
		},
		{ name: 'sprite.png', data: sprite }
	]);
	const calls: string[] = [];
	let failNextZip = false;
	let failNextEquipment = false;
	await context.route('https://api.pixellab.ai/**', (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		calls.push(`${req.method()} ${path}`);
		if (req.method() !== 'GET') return route.abort();
		if (path.endsWith('/equipment/export')) {
			expect(req.headers().authorization).toBe('Bearer test-only-not-a-real-key');
			if (failNextEquipment) {
				failNextEquipment = false;
				return route.fulfill({ status: 503, json: { detail: 'Equipment unavailable' } });
			}
			return route.fulfill({
				status: 404,
				json: { detail: 'This character has no equipment yet' }
			});
		}
		if (path === `/v2/characters/${ID}/zip`) {
			expect(req.headers().authorization).toBeUndefined();
			if (failNextZip) {
				failNextZip = false;
				return route.fulfill({ status: 500, json: { detail: 'Server error' } });
			}
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(character) });
		}
		if (path === '/v2/characters') return route.fulfill({ json: { total: 0, characters: [] } });
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		return route.abort();
	});
	// The linked original arrives without its Walk move or its Still State, which PixelLab still has.
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const library = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
	await library.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
	await library.getByRole('button', { name: 'Preview character', exact: true }).click();
	await expect(library.locator('.import-preview')).toContainText('2 moves');
	const moves = library.getByRole('group', { name: 'Moves to import', exact: true });
	await moves.getByRole('checkbox', { name: /^Base appearance/ }).uncheck();
	await moves.getByRole('checkbox', { name: /^Punch appearance/ }).uncheck();
	await library
		.getByRole('group', { name: 'Also import as states', exact: true })
		.getByRole('checkbox', { name: 'Still appearance', exact: true })
		.uncheck();
	await library.getByLabel('Character name', { exact: true }).fill('Linked hero');
	await library.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Linked hero');
	const clips = async (names: string[]) => {
		const picker = await openPlaybackPicker(page);
		const found: number[] = [];
		for (const name of names)
			found.push(await picker.getByRole('menuitemradio', { name, exact: true }).count());
		await page.keyboard.press('Escape');
		return found;
	};
	expect(await clips(['Walk', 'Right punch', 'Punch appearance', 'Still appearance'])).toEqual([
		0, 0, 1, 0
	]);
	const toolbar = page.locator('.experience-header');
	const sameBody = 'Made for this character. Its frames fit as they are.';
	// New move: From PixelLab… connects first, then offers only the standing State's own moves.
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await expect(creationPanel(page, 'New move')).toBeVisible();
	await toolbar.getByRole('button', { name: 'Import moves', exact: true }).click();
	const moveMenu = page.getByRole('menu', { name: 'Import moves', exact: true });
	await expect(moveMenu.getByRole('menuitem').nth(0)).toHaveText('From file…');
	await expect(moveMenu.getByRole('menuitem').nth(1)).toHaveText('From PixelLab…');
	failNextZip = true;
	await moveMenu.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const key = page.getByLabel('Paste your Secret API key', { exact: true });
	await key.fill('test-only-not-a-real-key');
	await page
		.getByRole('dialog')
		.filter({ has: key })
		.getByRole('button', { name: 'Connect', exact: true })
		.click();
	const moveSheet = page.getByRole('dialog', { name: 'Import moves', exact: true });
	await expect(moveSheet).toContainText('From the linked PixelLab character');
	// A failed download keeps the sheet open with a way to read it again.
	failNextEquipment = true;
	await moveSheet.getByRole('button', { name: 'Try again', exact: true }).click();
	const equipmentWarning = moveSheet.getByText(
		'Some PixelLab equipment could not be loaded. Importing now leaves that equipment out.'
	);
	await expect(equipmentWarning).toBeVisible();
	await expect(
		moveSheet.getByRole('status').filter({ hasText: 'From Base appearance' })
	).toBeFocused();
	await moveSheet.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(moveSheet.getByRole('status').filter({ hasText: sameBody })).toBeVisible();
	await expect(equipmentWarning).toHaveCount(0);
	await expect(moveSheet).toContainText('From Base appearance on PixelLab');
	await expect(moveSheet.getByRole('checkbox')).toHaveCount(1);
	await expect(moveSheet.getByRole('checkbox', { name: 'Walk', exact: true })).toBeChecked();
	await expect(moveSheet).not.toContainText('Right punch');
	await expect(moveSheet).not.toContainText('Still appearance');
	await expect(moveSheet.getByText('Free. No generations.', { exact: true })).toBeVisible();
	expect(calls.filter((call) => call.endsWith('/equipment/export'))).toEqual([
		`GET /v2/characters/${ID}/equipment/export`,
		`GET /v2/characters/${ID}/equipment/export`
	]);
	await moveSheet.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(moveSheet).toBeHidden({ timeout: 30_000 });
	await page.getByRole('button', { name: /^Back to / }).click();
	// New state: already connected, it offers the compatible sibling State that is missing and names the one present.
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	await toolbar.getByRole('button', { name: 'Import states', exact: true }).click();
	await page
		.getByRole('menu', { name: 'Import states', exact: true })
		.getByRole('menuitem', { name: 'From PixelLab…', exact: true })
		.click();
	const stateSheet = page.getByRole('dialog', { name: 'Import states', exact: true });
	await expect(stateSheet.getByRole('status').filter({ hasText: sameBody })).toBeVisible();
	expect(calls).toEqual(
		expect.arrayContaining([
			`GET /v2/characters/${PUNCH}/equipment/export`,
			`GET /v2/characters/${STILL}/equipment/export`
		])
	);
	await expect(stateSheet.getByRole('checkbox')).toHaveCount(1);
	await expect(
		stateSheet.getByRole('checkbox', { name: 'Still appearance', exact: true })
	).toBeChecked();
	await expect(stateSheet.locator('.row').filter({ hasText: 'Punch appearance' })).toContainText(
		'Already on this character'
	);
	await expect(stateSheet).not.toContainText('Walk');
	const peer = await context.newPage();
	await peer.goto(new URL('/__auth-peer', page.url()).href);
	await peer.evaluate(() => localStorage.setItem('pixellabAuthForget', crypto.randomUUID()));
	await peer.close();
	await expect(stateSheet).toContainText(
		'The character or PixelLab connection changed. Try again.'
	);
	await expect(stateSheet.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
	await stateSheet.getByRole('button', { name: 'Try again', exact: true }).click();
	await key.fill('test-only-not-a-real-key');
	await page
		.getByRole('dialog')
		.filter({ has: key })
		.getByRole('button', { name: 'Connect', exact: true })
		.click();
	await expect(stateSheet.getByRole('checkbox', { name: 'Still appearance' })).toBeChecked();
	await stateSheet.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(stateSheet).toBeHidden({ timeout: 30_000 });
	await page.getByRole('button', { name: /^Back to / }).click();
	await reloadStudio(page);
	expect(await clips(['Walk', 'Right punch', 'Punch appearance', 'Still appearance'])).toEqual([
		1, 0, 1, 1
	]);
	// Every PixelLab call was a free read: the ZIP, equipment and the connection check.
	expect(calls.filter((call) => !call.startsWith('GET '))).toEqual([]);
});

test('character directions can be mirrored and unlinked on import and after saving', async ({
	page
}) => {
	const directions = [
		'south',
		'south-east',
		'east',
		'north-east',
		'north',
		'north-west',
		'south-west'
	];
	const rotations = await Promise.all(
		directions.map(async (direction, index) => {
			const sprite = makeImg(48, 48);
			sprite.data.set([180, 100, 80, 255], (30 * 48 + 16 + index) * 4);
			// A second pixel lower down, so moving the art up can cut the body without erasing it (Adjust frame).
			sprite.data.set([180, 100, 80, 255], (34 * 48 + 16 + index) * 4);
			return { name: `rotations/${direction}.png`, data: await encodePngBytes(sprite) };
		})
	);
	const archive = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(JSON.stringify({ name: 'Direction test hero' }))
		},
		...rotations
	]);
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const importer = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await importer.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'directions.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await importer.getByText('Directions', { exact: true }).click();
	const presets = importer.getByRole('group', { name: 'Direction presets' });
	await expect(presets.getByRole('button', { name: 'Unique 8' })).toBeDisabled();
	await presets.getByRole('button', { name: 'Top-down 4' }).click();
	await expect(importer.locator('.import-preview')).toContainText('4 directions');
	await presets.getByRole('button', { name: 'Top-down 8' }).click();
	await expect(importer.locator('.import-preview')).toContainText('8 directions');
	await expect(importer.getByText(/This import replaces the original artwork/)).toContainText(
		'North west'
	);
	const options = importer.getByRole('group', { name: 'Directions to import' });
	const westDirection = options.getByRole('button', { name: 'West direction', exact: true });
	const westMirror = options.getByRole('button', { name: 'Mirror West from East', exact: true });
	await westMirror.click();
	await expect(westDirection).toHaveAttribute('aria-pressed', 'true');
	await expect(westMirror).toHaveAttribute('aria-pressed', 'false');
	await westMirror.click();
	await expect(westMirror).toHaveAttribute('aria-pressed', 'true');
	await expect(westDirection).toHaveAttribute('aria-pressed', 'true');
	await westDirection.click();
	await expect(westDirection).toHaveAttribute('aria-pressed', 'false');
	await westDirection.focus();
	await westDirection.press('Space');
	await expect(westMirror).toHaveAttribute('aria-pressed', 'true');
	await expect(importer.getByRole('combobox', { name: 'Preview direction' })).toHaveValue('west');
	await options.getByRole('button', { name: 'South direction', exact: true }).click();
	await expect(importer.locator('.import-preview')).toContainText('7 directions');
	await options
		.getByRole('button', { name: 'Mirror South west from South east', exact: true })
		.click();
	await options
		.getByRole('button', { name: 'Mirror South east from South west', exact: true })
		.click();
	await expect(importer.locator('.import-preview')).toContainText('7 directions');
	await options.getByRole('button', { name: 'South direction', exact: true }).click();
	await expect(importer.locator('.import-preview')).toContainText('8 directions');
	await importer.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(importer).toBeHidden();
	const openDirections = async () => {
		await page.locator('.project-btn').click();
		await page
			.getByRole('button', { name: 'More actions for Direction test hero', exact: true })
			.click();
		const menu = page.getByRole('menu', { name: 'Actions for Direction test hero', exact: true });
		// Whole-character commands only, ending with Rename, Download ZIP and Move to Trash; frame and directions are in
		// its window.
		await expect(menu.getByRole('menuitem')).toHaveText([
			'View and edit…',
			// This test character has no editable frames, so the row says why it is unavailable.
			/^Open in image editor…/,
			'Make copy with new look…',
			'Rename…',
			'Download ZIP',
			'Move to Trash…'
		]);
		await menu.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
		const window = page.locator('dialog.character-window[open]');
		await openItemSection(window, 'Frame & directions');
		await window.getByRole('button', { name: /^Directions/ }).click();
	};
	await openDirections();
	const settings = page.getByRole('dialog', { name: 'Directions', exact: true });
	const kept = settings.getByRole('group', { name: 'Directions to keep' });
	const west = kept.getByRole('button', { name: 'West direction · Mirrors East', exact: true });
	const east = kept.getByRole('button', { name: 'East direction', exact: true });
	const northWest = kept.getByRole('button', {
		name: 'North west direction · Mirrors North east',
		exact: true
	});
	const southEast = kept.getByRole('button', {
		name: 'South east direction · Mirrors South west',
		exact: true
	});
	const savedWestMirror = kept.getByRole('button', {
		name: 'Mirror West from East',
		exact: true
	});
	await expect(northWest).toHaveAttribute('aria-pressed', 'true');
	await expect(southEast).toHaveAttribute('aria-pressed', 'true');
	await expect(west).toHaveAttribute('aria-pressed', 'true');
	const review = settings.getByRole('button', { name: 'Review removal' });
	await east.click();
	await expect(settings.getByRole('status')).toContainText('Keep East');
	await expect(review).toBeDisabled();
	await east.click();
	await savedWestMirror.click();
	await expect(kept.getByRole('button', { name: 'West direction', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	const reviewChanges = settings.getByRole('button', { name: 'Review changes' });
	await reviewChanges.click();
	const replacement = page.getByRole('alertdialog', { name: 'Change directions?', exact: true });
	await expect(replacement).toContainText(
		'Turning off mirroring for West keeps the current frames'
	);
	await expect(replacement.getByRole('img', { name: 'West', exact: true })).toBeVisible();
	await expect(replacement.getByRole('button', { name: 'Cancel' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(settings).toBeVisible();
	await reviewChanges.click();
	await replacement.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(settings).toBeHidden();
	await reloadStudio(page);
	await openDirections();
	await expect(savedWestMirror).toHaveAttribute('aria-pressed', 'false');
	await savedWestMirror.click();
	await reviewChanges.click();
	await expect(replacement).toContainText('replaces the artwork for West');
	await replacement.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(settings).toBeHidden();
	await reloadStudio(page);
	const openFrame = async () => {
		await page.locator('.project-btn').click();
		await page
			.getByRole('button', { name: 'More actions for Direction test hero', exact: true })
			.click();
		await page
			.getByRole('menu', { name: 'Actions for Direction test hero', exact: true })
			.getByRole('menuitem', { name: 'View and edit…', exact: true })
			.click();
		const window = page.locator('dialog.character-window[open]');
		await openItemSection(window, 'Frame & directions');
		await window.getByRole('button', { name: /^Adjust frame/ }).click();
		return page.getByRole('dialog', { name: 'Adjust frame', exact: true });
	};
	let frame = await openFrame();
	await expect(frame.getByRole('spinbutton', { name: 'Frame size' })).toHaveValue('64');
	const view = frame.getByRole('combobox', { name: 'View', exact: true });
	await expect(view.locator('option')).toHaveCount(8);
	await view.selectOption({ label: 'North-east' });
	await expect(frame.getByLabel('North-east view in a 64 px frame')).toBeVisible();
	const viewport = page.viewportSize()!;
	for (const size of [
		viewport,
		{ width: 240, height: 320 },
		{ width: 320, height: 568 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(size);
		await expect
			.poll(() =>
				frame.locator('.sheet-body').evaluate((body) => body.scrollWidth - body.clientWidth)
			)
			.toBe(0);
		await expect
			.poll(() =>
				frame.locator('.frame-outline').evaluate((outline) => {
					const canvas = outline.querySelector('canvas')!;
					return canvas.getBoundingClientRect().width <= outline.getBoundingClientRect().width;
				})
			)
			.toBe(true);
	}
	await page.setViewportSize(viewport);
	await page.keyboard.press('Escape');
	await expect(frame).toBeHidden();
	await openDirections();
	await expect(west).toHaveAttribute('aria-pressed', 'true');
	await northWest.click();
	await southEast.click();
	await expect(settings.getByRole('img', { name: 'North-west will be removed' })).toBeVisible();
	await page.setViewportSize({ width: 320, height: 568 });
	const preview = settings.getByRole('list', { name: 'Character base preview' });
	await expect.poll(() => preview.evaluate((strip) => strip.clientHeight >= 72)).toBe(true);
	await page.setViewportSize(viewport);
	await review.click();
	const confirmation = page.getByRole('alertdialog', { name: 'Remove 2 directions?', exact: true });
	await expect(
		confirmation.getByRole('list', { name: 'Character base preview' }).getByRole('listitem')
	).toHaveText(['N', 'NE', 'W', 'E', 'SW', 'S']);
	await expect(confirmation).toContainText('North west');
	await expect(confirmation).toContainText('South east');
	await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(settings).toBeVisible();
	await review.click();
	await confirmation.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(settings).toBeHidden();
	// The removal is one history step: Undo brings the directions back and Redo removes them again.
	const undo = page.locator('.header-undo'),
		redo = page.locator('.header-redo');
	await expect(undo).toHaveAccessibleName('Undo Change directions');
	await undo.click();
	await expect(redo).toHaveAccessibleName('Redo Change directions');
	await openDirections();
	await expect(northWest).toHaveAttribute('aria-pressed', 'true');
	await expect(southEast).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	await redo.click();
	await expect(undo).toHaveAccessibleName('Undo Change directions');
	await reloadStudio(page);
	await openDirections();
	await expect(northWest).toHaveCount(0);
	await expect(southEast).toHaveCount(0);
	await expect(
		kept.getByRole('button', { name: 'North west direction', exact: true })
	).toHaveAttribute('aria-pressed', 'false');
	await expect(
		kept.getByRole('button', { name: 'South east direction', exact: true })
	).toHaveAttribute('aria-pressed', 'false');
	await expect(west).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(settings).toBeHidden();
	// Adjust frame: move the mirrored character and resize its frame for free, saved across a reload and undone from its
	// notice.
	// Saves made before export ids existed have none; loading fills a default, and saving must not read that as a change.
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const r = indexedDB.open('pixeldoll');
				r.onerror = () => reject(r.error);
				r.onsuccess = () => {
					const db = r.result,
						store = db.transaction('projects', 'readwrite').objectStore('projects'),
						all = store.getAll();
					all.onsuccess = () => {
						const rec = all.result.find((p) => p?.manifest?.name === 'Direction test hero');
						if (!rec) return reject(new Error('Direction test hero not stored'));
						delete rec.manifest.exportId;
						store.put(rec, rec.id).onsuccess = () => {
							db.close();
							resolve();
						};
					};
				};
			})
	);
	await reloadStudio(page);
	frame = await openFrame();
	await expect(view.locator('option')).toHaveCount(6);
	const size = frame.getByRole('spinbutton', { name: 'Frame size', exact: true });
	const position = frame.getByRole('slider', { name: 'Character in its frame', exact: true });
	await expect(size).toHaveValue('64');
	await expect(position).toHaveAttribute('aria-valuetext', 'Not moved');
	const save = frame.getByRole('button', { name: 'Save', exact: true });
	await expect(save).toBeDisabled();
	await frame.getByRole('button', { name: 'Make room', exact: true }).click();
	await expect(frame.getByRole('status')).toContainText(
		'This character already has room for moves.'
	);
	await frame.getByRole('button', { name: 'Up', exact: true }).click();
	await frame.getByRole('button', { name: 'Up', exact: true }).click();
	await expect(position).toHaveAttribute('aria-valuetext', 'Moved up 2 px');
	await position.focus();
	await page.keyboard.press('Shift+ArrowUp');
	await page.keyboard.press('ArrowDown');
	await expect(position).toHaveAttribute('aria-valuetext', 'Moved up 5 px');
	await size.fill('81');
	await expect(save).toBeDisabled();
	// A typed size far past the limit is refused in text and never drawn (drawing it would freeze the page).
	await size.fill('100000');
	await expect(save).toBeDisabled();
	await expect(frame).toContainText('Frame must be');
	await size.fill('80');
	await expect(frame).toContainText('Items copy exactly only between characters');
	await save.click();
	await expect(frame).toBeHidden();
	const notice = page.locator('.toast');
	await expect(notice).toContainText('Frame adjusted');
	await expect(notice).toContainText('Moved up 5 px');
	await reloadStudio(page);
	frame = await openFrame();
	await expect(size).toHaveValue('80');
	await size.fill('64');
	await save.click();
	await expect(frame).toBeHidden();
	// The notice's Undo is the history step's: Redo then makes the change again.
	await notice.getByRole('button', { name: /Frame adjusted/ }).click();
	await expect(page.locator('.header-redo')).toHaveAccessibleName('Redo Adjust frame');
	frame = await openFrame();
	await expect(size).toHaveValue('80');
	await page.keyboard.press('Escape');
	await expect(frame).toBeHidden();
	await page.locator('.header-redo').click();
	await expect(page.locator('.header-undo')).toHaveAccessibleName('Undo Adjust frame');
	frame = await openFrame();
	await expect(size).toHaveValue('64');
	// Trim removes the empty space without cutting anything, so it saves at once.
	await frame.getByRole('button', { name: 'Trim', exact: true }).click();
	await expect(frame.getByRole('status').filter({ hasText: 'Trimmed.' })).toBeVisible();
	const trimmed = Number(await size.inputValue());
	expect(trimmed).toBeLessThan(64);
	await save.click();
	await expect(frame).toBeHidden();
	frame = await openFrame();
	await expect(size).toHaveValue(String(trimmed));
	await frame.getByRole('button', { name: 'Trim', exact: true }).click();
	await expect(frame).toContainText('There is no empty space left to trim.');
	// Moving the art past its edge names what it cuts; Save then asks first, with before and after previews of each.
	await position.focus();
	const clipped = frame.getByRole('status').filter({ hasText: 'This cuts off part of:' });
	for (let rows = 0; rows < trimmed && !(await clipped.isVisible()); rows++)
		await page.keyboard.press('ArrowUp');
	await expect(clipped).toContainText('Character body');
	const moved = await position.getAttribute('aria-valuetext');
	const cropSave = frame.getByRole('button', { name: 'Save…', exact: true });
	await cropSave.click();
	const crop = page.getByRole('alertdialog', { name: 'Cut off artwork?', exact: true });
	const cut = crop.getByRole('list', { name: 'Artwork that gets cut' }).getByRole('listitem');
	await expect(cut).toHaveCount(1);
	await expect(cut).toContainText('Character body');
	await expect(cut.getByRole('img', { name: /^Character body before cropping/ })).toBeVisible();
	await expect(cut.getByRole('img', { name: /^Character body after cropping/ })).toBeVisible();
	// Undo ends with the page, so the alert offers the character's ZIP before anything is cut.
	const backup = page.waitForEvent('download');
	await crop.getByRole('button', { name: 'Download backup', exact: true }).click();
	expect((await backup).suggestedFilename()).toMatch(/\.zip$/);
	await crop.getByRole('button', { name: 'Back', exact: true }).click();
	await expect(crop).toBeHidden();
	await expect(frame).toBeVisible();
	await expect(cropSave).toBeFocused();
	await cropSave.click();
	await crop.getByRole('button', { name: 'Save and crop', exact: true }).click();
	await expect(frame).toBeHidden();
	await expect(notice).toContainText(moved!);
	// The crop is one history step: its notice's Undo brings the cut pixels back, and the Trim before it undoes too.
	await notice.getByRole('button', { name: /Frame adjusted/ }).click();
	frame = await openFrame();
	await expect(size).toHaveValue(String(trimmed));
	await frame.getByRole('button', { name: 'Trim', exact: true }).click();
	await expect(frame).toContainText('There is no empty space left to trim.');
	await page.keyboard.press('Escape');
	await expect(frame).toBeHidden();
	await page.locator('.header-undo').click();
	frame = await openFrame();
	await expect(size).toHaveValue('64');
	await page.keyboard.press('Escape');
	await expect(frame).toBeHidden();
	await openDirections();
	for (const name of [/^North direction/, /^North east direction/, /^South west direction/]) {
		await kept.getByRole('button', { name }).click();
	}
	await review.click();
	const sparseReview = page.getByRole('alertdialog', { name: 'Remove 3 directions?' });
	const sparsePreview = sparseReview.getByRole('list', { name: 'Character base preview' });
	await expect(sparsePreview.getByRole('img').nth(0)).toHaveAccessibleName(
		'West direction · Mirrors East'
	);
	await expect(sparsePreview.getByRole('img').nth(1)).toHaveAccessibleName('South');
	await expect(sparsePreview.getByRole('img').nth(2)).toHaveAccessibleName('East');
	await sparseReview.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(settings).toBeHidden();
	await openDirections();
	await expect(preview.getByRole('img').nth(1)).toHaveAccessibleName('South');
});

test('browser Back respects an atomic import and closes sheets after it finishes', async ({
	page
}) => {
	const bytes = await multiStateImportZip();
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await dialog.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'multi-state.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await expect(dialog.locator('.import-preview')).toContainText('2 moves');
	// Pause the real content-hash work that opening the saved copy performs, without mocking the sheet's busy state.
	await page.evaluate(() => {
		const subtle = crypto.subtle,
			original = subtle.digest;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		Object.defineProperty(subtle, 'digest', {
			configurable: true,
			value: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
				await gate;
				return original.call(subtle, algorithm, data);
			}
		});
		(window as unknown as { releaseImport: () => void }).releaseImport = () => {
			Object.defineProperty(subtle, 'digest', { configurable: true, value: original });
			release();
		};
	});
	try {
		await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
		await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
		await page.goBack();
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
	} finally {
		await page.evaluate(() => (window as unknown as { releaseImport: () => void }).releaseImport());
	}
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await expect(dialog).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('standing state updates retain the preview, optional moves, edited names and dialog geometry', async ({
	page
}) => {
	const bytes = await multiStateImportZip();
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true }),
		name = dialog.getByLabel('Character name', { exact: true });
	await dialog.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'multi-state.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await expect(dialog.locator('.import-preview')).toContainText('2 moves');
	await name.fill(''); // An intentionally cleared name must not be overwritten during updates.
	await page.evaluate(() => {
		const control = window as unknown as {
			holdImportDigest: boolean;
			releaseImportDigest: () => void;
		};
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		crypto.subtle.digest = async (...args: Parameters<SubtleCrypto['digest']>) => {
			if (control.holdImportDigest) {
				control.holdImportDigest = false;
				await new Promise<void>((resolve) => {
					control.releaseImportDigest = resolve;
				});
			}
			return digest(...args);
		};
	});
	for (const [index, size] of [
		{ width: 1440, height: 900 },
		{ width: 390, height: 844 },
		{ width: 844, height: 390 }
	].entries()) {
		await page.setViewportSize(size);
		// The resize event, and the sheet placement it selects, arrive at the next rendering step, not before this returns.
		await page.evaluate(
			() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
		);
		const bounds = await dialog.boundingBox();
		await page.evaluate(() => {
			(window as unknown as { holdImportDigest: boolean }).holdImportDigest = true;
		});
		await dialog
			.getByRole('combobox', { name: 'Standing pose state', exact: true })
			.selectOption(index % 2 ? ID : 'punch-state');
		try {
			await expect(dialog.getByRole('status')).toContainText('Updating preview');
			await expect(dialog.getByRole('img', { name: 'Character import preview' })).toBeVisible();
			await expect(dialog.getByRole('region', { name: 'Character ZIP drop area' })).toHaveCount(0);
			await expect(
				dialog.getByRole('button', { name: 'Import and edit', exact: true })
			).toBeDisabled();
			await expect(dialog.getByRole('button', { name: 'Working…', exact: true })).toBeDisabled();
			expect(await dialog.boundingBox()).toEqual(bounds);
		} finally {
			await page.evaluate(() =>
				(window as unknown as { releaseImportDigest: () => void }).releaseImportDigest()
			);
		}
		await expect(dialog.getByRole('status')).toHaveCount(0);
		expect(await dialog.boundingBox()).toEqual(bounds);
		await expect(name).toHaveValue('');
	}
	for (const checkbox of await dialog
		.getByRole('group', { name: 'Moves to import' })
		.getByRole('checkbox')
		.all())
		await checkbox.uncheck();
	for (const checkbox of await dialog
		.getByRole('group', { name: 'Also import as states' })
		.getByRole('checkbox')
		.all())
		await checkbox.uncheck();
	await expect(dialog.locator('.import-preview')).toContainText('0 moves');
	await name.fill('Static rotations only');
	await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect((await openPlaybackPicker(page)).getByRole('menuitemradio')).toHaveText([
		'Standing'
	]);
});

test('failed standing state updates retain the old preview but block saving until recovery', async ({
	page
}) => {
	const bytes = await multiStateImportZip(true);
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await dialog.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'incompatible.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await expect(dialog.locator('.import-preview')).toContainText('1 move');
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await dialog.getByLabel('Character name', { exact: true }).fill('Preserved through failure');
	const bounds = await dialog.boundingBox();
	const state = dialog.getByRole('combobox', { name: 'Standing pose state', exact: true });
	await state.selectOption('punch-state');
	await expect(dialog.getByRole('alert')).toContainText('different character size or camera view');
	await expect(dialog.getByRole('img', { name: 'Character import preview' })).toBeVisible();
	await expect(dialog.getByRole('region', { name: 'Character ZIP drop area' })).toHaveCount(0);
	await expect(
		dialog.getByRole('button', { name: 'Import character', exact: true })
	).toBeDisabled();
	expect(await dialog.boundingBox()).toEqual(bounds);
	await state.selectOption(ID);
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	await expect(dialog.getByLabel('Character name', { exact: true })).toHaveValue(
		'Preserved through failure'
	);
	await expect(dialog.getByRole('button', { name: 'Import character', exact: true })).toBeEnabled();
});

test('a paper doll picked from PixelLab brings its equipment, and a failed equipment download can be retried', async ({
	page,
	context
}) => {
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	const body = makeImg(48, 48),
		cap = makeImg(48, 48),
		wave = makeImg(48, 48),
		waveCap = makeImg(48, 48);
	for (let y = 15; y < 44; y++) {
		body.data.set([180, 100, 80, 255], (y * 48 + 24) * 4);
		wave.data.set([180, 100, 80, 255], (y * 48 + 25) * 4);
	}
	cap.data.set([40, 160, 60, 255], (14 * 48 + 24) * 4);
	waveCap.data.set([40, 160, 60, 255], (14 * 48 + 25) * 4);
	const bodyPng = await encodePngBytes(body);
	const character = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					states: [
						{
							character: { id: ID, name: 'Paper hero', view: 'high top-down' },
							folder: 'Idle',
							frames: { rotations: { south: 'Idle/rotations/south.png' } }
						}
					]
				})
			)
		},
		{ name: 'Idle/rotations/south.png', data: bodyPng }
	]);
	const equipment = await zip([
		{
			name: 'outfit.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					character: 'Paper hero',
					canvas: { width: 48, height: 48 },
					directions: ['south'],
					draw_order: ['head'],
					items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
					// A move only the equipment has: it comes in with the retried download.
					animations: [{ name: 'wave', folder: 'wave-1', framing: {} }]
				})
			)
		},
		{ name: 'bare/rotations/south.png', data: bodyPng },
		{ name: 'items/head-cap-1/rotations/south.png', data: await encodePngBytes(cap) },
		{ name: 'bare/animations/wave-1/south/frame_000.png', data: await encodePngBytes(wave) },
		{
			name: 'items/head-cap-1/animations/wave-1/south/frame_000.png',
			data: await encodePngBytes(waveCap)
		}
	]);
	let equipmentCalls = 0;
	await context.route('https://api.pixellab.ai/**', (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		if (req.method() !== 'GET') return route.abort();
		if (path.endsWith('/equipment/export')) {
			expect(req.headers().authorization).toBe('Bearer test-only-not-a-real-key');
			// The first download fails; Try again gets it.
			return ++equipmentCalls === 1
				? route.fulfill({ status: 500, json: { detail: 'Server error' } })
				: route.fulfill({ contentType: 'application/zip', body: Buffer.from(equipment) });
		}
		if (path.endsWith('/zip')) {
			expect(req.headers().authorization).toBeUndefined();
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(character) });
		}
		if (path === '/v2/characters') return route.fulfill({ json: { total: 0, characters: [] } });
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		return route.abort();
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
	await dialog.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
	await dialog.getByRole('button', { name: 'Preview character', exact: true }).click();
	// The body still comes in, with the reason and a way to get the items.
	const notice = dialog.getByRole('status').filter({ hasText: 'equipment items for now' });
	await expect(notice).toContainText('PixelLab’s equipment download failed (500).');
	await expect(dialog.locator('.import-preview')).not.toContainText('equipment item');
	await notice.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(dialog.locator('.import-preview')).toContainText('1 equipment item');
	await expect(notice).toHaveCount(0);
	await dialog.getByLabel('Character name', { exact: true }).fill('Paper hero');
	await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Paper hero');
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<unknown[]>((resolve, reject) => {
						const request = indexedDB.open('pixeldoll');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const q = request.result.transaction('projects').objectStore('projects').getAll();
							q.onsuccess = () => {
								request.result.close();
								resolve(
									q.result
										.filter((value) => value?.manifest?.name === 'Paper hero')
										.map((value) => [
											value.manifest.rig.view,
											value.character?.id,
											value.manifest.items
												.filter((item: { slot: string }) => item.slot !== 'body')
												.map((item: { name: string }) => item.name),
											Object.keys(value.manifest.presets[0].items),
											value.manifest.rig.animations.map((clip: { id: string }) => clip.id)
										])
								);
							};
							q.onerror = () => reject(q.error);
						};
					})
			)
		)
		.toEqual([['high top-down', ID, ['Cap'], ['body', 'head'], ['default', 'wave']]]);
	expect(equipmentCalls).toBe(2);
});

// PixelLab refuses another account's equipment with the same 404 as a character it does not have; only the character's
// own answer (403, "You don't have permission to view this character") says whose it is, so nothing else is called
// another account's.
const NOT_YOURS =
	'Your PixelLab account doesn’t own this character, so any items and the moves drawn with them are left out.';
for (const [owner, answer] of [
	[
		'another account',
		{ status: 403, json: { detail: "You don't have permission to view this character" } }
	],
	['nobody PixelLab knows', { status: 404, json: { detail: 'Character not found' } }],
	[
		'a refusal not about this character',
		{ status: 403, json: { detail: 'This API token lacks permission to read character details' } }
	]
] as const)
	test(`equipment PixelLab refuses names another account only when PixelLab says so: ${owner}`, async ({
		page,
		context
	}) => {
		await page.addInitScript(() =>
			localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
		);
		const body = makeImg(48, 48);
		for (let y = 15; y < 44; y++) body.data.set([180, 100, 80, 255], (y * 48 + 24) * 4);
		const character = await zip([
			{
				name: 'metadata.json',
				data: new TextEncoder().encode(
					JSON.stringify({
						states: [
							{
								character: { id: ID, name: 'Borrowed hero', view: 'high top-down' },
								folder: 'Idle',
								frames: { rotations: { south: 'Idle/rotations/south.png' } }
							}
						]
					})
				)
			},
			{ name: 'Idle/rotations/south.png', data: await encodePngBytes(body) }
		]);
		const asked: string[] = [];
		await context.route('https://api.pixellab.ai/**', (route) => {
			const req = route.request(),
				path = new URL(req.url()).pathname;
			if (req.method() !== 'GET') return route.abort();
			asked.push(path);
			if (path.endsWith('/equipment/export'))
				return route.fulfill({ status: 404, json: { detail: `Character ${ID} not found` } });
			if (path === `/v2/characters/${ID}`) {
				expect(req.headers().authorization).toBe('Bearer test-only-not-a-real-key');
				return route.fulfill(answer);
			}
			if (path.endsWith('/zip'))
				return route.fulfill({ contentType: 'application/zip', body: Buffer.from(character) });
			if (path === '/v2/characters') return route.fulfill({ json: { total: 0, characters: [] } });
			if (path === '/v2/balance')
				return route.fulfill({
					json: {
						credits: { type: 'usd', usd: 0 },
						subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
					}
				});
			return route.abort();
		});
		await openStudio(page, '/');
		await page.locator('.project-btn').click();
		await page
			.locator('#project-menu')
			.getByRole('button', { name: 'New character', exact: true })
			.click();
		await page.getByRole('button', { name: 'Import character', exact: true }).click();
		await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
		await dialog.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
		await dialog.getByRole('button', { name: 'Preview character', exact: true }).click();
		await expect(dialog.locator('.import-preview')).toBeVisible();
		const checks = () => asked.filter((path) => path === `/v2/characters/${ID}`).length;
		if (owner === 'another account') {
			const notice = dialog.getByRole('status').filter({ hasText: NOT_YOURS });
			await expect(notice).toBeVisible();
			// Trying again cannot change whose character it is.
			await expect(notice.getByRole('button')).toHaveCount(0);
			expect(checks()).toBe(1);
			// Forgotten in another tab: whose it is no longer applies, and connecting is offered instead.
			const peer = await context.newPage();
			await peer.goto(new URL('/__auth-peer', page.url()).href);
			await peer.evaluate(() => localStorage.setItem('pixellabAuthForget', crypto.randomUUID()));
			await expect(notice).toHaveCount(0);
			await expect(dialog).toContainText(
				'Connect PixelLab to bring a paper doll’s equipment items too.'
			);
			await peer.close();
		} else {
			const notice = dialog.getByRole('status').filter({ hasText: 'equipment items for now' });
			await expect(notice).toContainText('PixelLab’s equipment download failed (404).');
			await expect(notice.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
			await expect(dialog).not.toContainText(NOT_YOURS);
			expect(checks()).toBe(1);
		}
		// The body imports either way.
		await dialog.getByLabel('Character name', { exact: true }).fill('Borrowed hero');
		await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
		await expect(page.locator('.project-btn')).toContainText('Borrowed hero');
	});

test('another State PixelLab keeps to another account is named for that State, after one trying again can fix', async ({
	page,
	context
}) => {
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	const WAVE = '0b8f6a3e-9c2d-4e71-8a55-3d6f1c2b7e90',
		JUMP = '6c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5';
	const figure = (x: number) => {
		const im = makeImg(48, 48);
		for (let y = 15; y < 44; y++) im.data.set([180, 100, 80, 255], (y * 48 + x) * 4);
		return im;
	};
	const cap = (x: number) => {
		const im = makeImg(48, 48);
		im.data.set([40, 160, 60, 255], (14 * 48 + x) * 4);
		return im;
	};
	const idle = await encodePngBytes(figure(24)),
		jump = await encodePngBytes(figure(28));
	const state = (id: string, name: string) => ({
		character: { id, name, view: 'high top-down' },
		folder: name,
		frames: { rotations: { south: `${name}/rotations/south.png` } }
	});
	const character = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					states: [state(ID, 'Idle'), state(WAVE, 'Wave'), state(JUMP, 'Jump')]
				})
			)
		},
		{ name: 'Idle/rotations/south.png', data: idle },
		{ name: 'Wave/rotations/south.png', data: await encodePngBytes(figure(26)) },
		{ name: 'Jump/rotations/south.png', data: jump }
	]);
	const equipment = async (body: Uint8Array, x: number) =>
		zip([
			{
				name: 'outfit.json',
				data: new TextEncoder().encode(
					JSON.stringify({
						character: 'Paper hero',
						canvas: { width: 48, height: 48 },
						directions: ['south'],
						draw_order: ['head'],
						items: [{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }],
						animations: []
					})
				)
			},
			{ name: 'bare/rotations/south.png', data: body },
			{ name: 'items/head-cap-1/rotations/south.png', data: await encodePngBytes(cap(x)) }
		]);
	const idleEquipment = await equipment(idle, 24),
		jumpEquipment = await equipment(jump, 28);
	const asked: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		if (req.method() !== 'GET') return route.abort();
		asked.push(path);
		if (path.endsWith('/equipment/export')) {
			if (path.includes(ID))
				return route.fulfill({ contentType: 'application/zip', body: Buffer.from(idleEquipment) });
			if (path.includes(WAVE))
				return route.fulfill({ status: 404, json: { detail: `Character ${WAVE} not found` } });
			// Jump's first download fails; Try again gets it.
			return asked.filter((call) => call === path).length === 1
				? route.fulfill({ status: 500, json: { detail: 'Server error' } })
				: route.fulfill({ contentType: 'application/zip', body: Buffer.from(jumpEquipment) });
		}
		if (path === `/v2/characters/${WAVE}`)
			return route.fulfill({
				status: 403,
				json: { detail: "You don't have permission to view this character" }
			});
		if (path.endsWith('/zip'))
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(character) });
		if (path === '/v2/characters') return route.fulfill({ json: { total: 0, characters: [] } });
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		return route.abort();
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
	await dialog.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
	await dialog.getByRole('button', { name: 'Preview character', exact: true }).click();
	// The failure trying again can fix is named first, with Try again.
	const failed = dialog.getByRole('status').filter({ hasText: 'equipment items for now' });
	await expect(failed).toContainText('PixelLab’s equipment download failed (500).');
	await expect(failed).toContainText(
		'Some of its States import without their equipment items for now.'
	);
	await expect(dialog).not.toContainText('doesn’t own this character');
	const checks = () => asked.filter((path) => path === `/v2/characters/${WAVE}`).length;
	expect(checks()).toBe(1);
	await failed.getByRole('button', { name: 'Try again', exact: true }).click();
	// Jump's cap comes in; Wave's refusal is named for Wave alone, without asking PixelLab whose it is again.
	const wave = dialog.getByRole('status').filter({
		hasText:
			'Your PixelLab account doesn’t own its “Wave” State, so that State imports without its equipment items.'
	});
	await expect(wave).toBeVisible();
	await expect(wave.getByRole('button')).toHaveCount(0);
	await expect(failed).toHaveCount(0);
	await expect(dialog).not.toContainText('doesn’t own this character');
	expect(checks()).toBe(1);
	expect(asked.filter((path) => path.endsWith(`${WAVE}/equipment/export`))).toHaveLength(1);
});

test('a failed equipment download of another State keeps the standing items and names that State', async ({
	page,
	context
}) => {
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	const POSE = '0b8f6a3e-9c2d-4e71-8a55-3d6f1c2b7e90';
	const figure = (x: number) => {
		const im = makeImg(48, 48);
		for (let y = 15; y < 44; y++) im.data.set([180, 100, 80, 255], (y * 48 + x) * 4);
		return im;
	};
	const mark = (x: number, rgb: [number, number, number]) => {
		const im = makeImg(48, 48);
		im.data.set([...rgb, 255], (14 * 48 + x) * 4);
		return im;
	};
	const idle = await encodePngBytes(figure(24)),
		pose = await encodePngBytes(figure(26));
	const character = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					states: [
						{
							character: { id: ID, name: 'Paper hero', view: 'high top-down' },
							folder: 'Idle',
							frames: { rotations: { south: 'Idle/rotations/south.png' } }
						},
						{
							character: { id: POSE, name: 'Wave', view: 'high top-down' },
							folder: 'Wave',
							frames: { rotations: { south: 'Wave/rotations/south.png' } }
						}
					]
				})
			)
		},
		{ name: 'Idle/rotations/south.png', data: idle },
		{ name: 'Wave/rotations/south.png', data: pose }
	]);
	const outfit = (items: object[]) =>
		new TextEncoder().encode(
			JSON.stringify({
				character: 'Paper hero',
				canvas: { width: 48, height: 48 },
				directions: ['south'],
				draw_order: ['neck', 'head'],
				items,
				animations: []
			})
		);
	const idleEquipment = await zip([
		{
			name: 'outfit.json',
			data: outfit([{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-1' }])
		},
		{ name: 'bare/rotations/south.png', data: idle },
		{
			name: 'items/head-cap-1/rotations/south.png',
			data: await encodePngBytes(mark(24, [40, 160, 60]))
		}
	]);
	const poseEquipment = await zip([
		{
			name: 'outfit.json',
			data: outfit([
				{ slot: 'head', name: 'Cap', worn: true, folder: 'items/head-cap-7' },
				{ slot: 'neck', name: 'Scarf', worn: true, folder: 'items/neck-scarf-8' }
			])
		},
		{ name: 'bare/rotations/south.png', data: pose },
		{
			name: 'items/head-cap-7/rotations/south.png',
			data: await encodePngBytes(mark(26, [40, 160, 60]))
		},
		{
			name: 'items/neck-scarf-8/rotations/south.png',
			data: await encodePngBytes(mark(27, [200, 40, 40]))
		}
	]);
	const calls: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		if (req.method() !== 'GET') return route.abort();
		if (path.endsWith('/equipment/export')) {
			calls.push(path);
			if (path.includes(ID))
				return route.fulfill({ contentType: 'application/zip', body: Buffer.from(idleEquipment) });
			// The Wave State's first download fails; Try again gets it.
			return calls.filter((call) => call.includes(POSE)).length === 1
				? route.fulfill({ status: 500, json: { detail: 'Server error' } })
				: route.fulfill({ contentType: 'application/zip', body: Buffer.from(poseEquipment) });
		}
		if (path.endsWith('/zip'))
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(character) });
		if (path === '/v2/characters') return route.fulfill({ json: { total: 0, characters: [] } });
		if (path === '/v2/balance')
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		return route.abort();
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
	await dialog.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
	await dialog.getByRole('button', { name: 'Preview character', exact: true }).click();
	// The standing State's item still comes in; the note names the State without its own.
	const notice = dialog.getByRole('status').filter({ hasText: 'equipment items for now' });
	await expect(notice).toContainText('PixelLab’s equipment download failed (500).');
	await expect(notice).toContainText(
		'Its “Wave” State imports without its equipment items for now.'
	);
	await expect(dialog.locator('.import-preview')).toContainText('2 states');
	await expect(dialog.locator('.import-preview')).toContainText('1 equipment item');
	await notice.getByRole('button', { name: 'Try again', exact: true }).click();
	// The same cap on both States is one item; the scarf only the Wave State wears is its own, not worn.
	await expect(dialog.locator('.import-preview')).toContainText('2 equipment items');
	await expect(notice).toHaveCount(0);
	await dialog.getByLabel('Character name', { exact: true }).fill('Two States');
	await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Two States');
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<unknown[]>((resolve, reject) => {
						const request = indexedDB.open('pixeldoll');
						request.onerror = () => reject(request.error);
						request.onsuccess = () => {
							const q = request.result.transaction('projects').objectStore('projects').getAll();
							q.onsuccess = () => {
								request.result.close();
								resolve(
									q.result
										.filter((value) => value?.manifest?.name === 'Two States')
										.map((value) => [
											value.manifest.items
												.filter((item: { slot: string }) => item.slot !== 'body')
												.map((item: { name: string; coverage: string[] }) => [
													item.name,
													item.coverage.length
												]),
											Object.keys(value.manifest.presets[0].items)
										])
								);
							};
							q.onerror = () => reject(q.error);
						};
					})
			)
		)
		.toEqual([
			[
				[
					['Scarf', 1],
					['Cap', 2]
				],
				['body', 'head']
			]
		]);
	// Try again downloads every State's equipment again.
	expect(calls.filter((call) => call.includes(POSE))).toHaveLength(2);
});

test('a canceled library error cannot affect a newly opened device ZIP preview', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	let release!: () => void, loaded!: () => void;
	const held = new Promise<void>((resolve) => {
			release = resolve;
		}),
		requested = new Promise<void>((resolve) => {
			loaded = resolve;
		});
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (path.endsWith('/characters')) {
			loaded();
			await held;
			return route.fulfill({ status: 503, body: 'Library temporarily unavailable' });
		}
		return route.abort();
	});
	const bytes = await multiStateImportZip();
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true });
	await requested;
	try {
		await dialog.getByRole('button', { name: 'Close', exact: true }).click();
		await page.getByRole('button', { name: 'Import character', exact: true }).click();
		await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
		await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
			name: 'local.zip',
			mimeType: 'application/zip',
			buffer: Buffer.from(bytes)
		});
		await expect(page.locator('.import-preview')).toContainText('2 moves');
	} finally {
		release();
	}
	const device = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await expect(device.getByRole('alert')).toHaveCount(0);
	await expect(device.locator('.import-preview')).toContainText('2 moves');
	// The staged review asks before it is dropped.
	await device.getByRole('button', { name: 'Close', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	await expect(page.getByRole('dialog').getByRole('alert')).toContainText('503');
	await expect(page.getByRole('dialog')).not.toContainText('No characters found');
});

test('Character details opens measured animation joints without a Standing measurement', async ({
	page
}, info) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await page.evaluate(async () => {
		const state = (await import(
			'/src/studio/state.svelte.ts' as string
		)) as typeof import('../../src/studio/state.svelte.ts');
		const db = (await import(
			'/src/lib/store/db.ts' as string
		)) as typeof import('../../src/lib/store/db.ts');
		const { LABELS } = (await import(
			'/src/lib/rig/poses.ts' as string
		)) as typeof import('../../src/lib/rig/poses.ts');
		const id = await state.copyDemo();
		await db.update<StoredProject>('projects', id, (record) => {
			if (!record) throw new Error('Expected a saved fixture.');
			const { rig, items } = record.manifest;
			delete rig.rest;
			const walk = rig.animations.find(({ id }) => id === 'walk')!;
			const east = items.find(({ id }) => id === rig.baseItem)!.layers[0].cells!.walk!.east!;
			const cell = walk.frames[2].cell;
			const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5 }));
			(walk.sources ??= {}).east = {
				route: 'import',
				reference: east[cell]!,
				measured: east.map((_, index) => (index === cell ? points : [])),
				keypoints: east.map(() => points),
				provenance: []
			};
			return record;
		});
		await state.openProject(id);
		state.showFrame('walk', 'west', 2);
	});
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'View and edit…');
	const character = page.locator('dialog.character-window[open]');
	await openItemSection(character, 'Frame & directions');
	await expect(character.getByRole('button', { name: 'Edit standing joints' })).toHaveCount(0);
	await expect(
		character.getByRole('button', { name: 'Open in image editor…', exact: true })
	).toHaveText('Open in image editor…');
	const trigger = character.getByRole('button', { name: 'Edit joints', exact: true });
	await expect(trigger).toHaveAccessibleDescription('Walk · East, frame 3');
	await trigger.click();

	const editor = page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
	await expect
		.poll(() =>
			editor.evaluate((node) => {
				const theme = getComputedStyle(node);
				return ['surface-solid', 'label', 'accent'].every((token) =>
					Boolean(theme.getPropertyValue(`--pixiful-${token}`).trim())
				);
			})
		)
		.toBe(true);
	await expect(
		editor.getByRole('combobox', { name: 'Animation' }).locator('option:checked')
	).toHaveText('Walk');
	await expect(
		editor.getByRole('combobox', { name: 'Facing' }).locator('option:checked')
	).toHaveText('East');
	const editorState = await editor.evaluate(async (node) => {
		const editor = node as import('pixiful').PixelEditorElement;
		const { activeOccurrence, hostTool } = (await editor.getController()).getState();
		return { activeOccurrence, hostTool };
	});
	expect(editorState).toEqual({ activeOccurrence: 2, hostTool: 'Joints' });
	await editor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(trigger).toBeFocused();
	await character.getByRole('button', { name: 'Close', exact: true }).click();

	await page.evaluate(async () => {
		const state = (await import(
			'/src/studio/state.svelte.ts' as string
		)) as typeof import('../../src/studio/state.svelte.ts');
		const db = (await import(
			'/src/lib/store/db.ts' as string
		)) as typeof import('../../src/lib/store/db.ts');
		const other = state.doc.id;
		await state.openProject(state.DEMO);
		await db.update<DressedRecord>('projects', other, (record) => {
			if (!record) throw new Error('Expected a saved fixture.');
			const helmet = record.manifest.items.find(({ name }) => name === 'Steel helmet')!;
			record.manifest.presets[0].items[helmet.slot] = helmet.id;
			record.dress = { current: { items: {}, variants: {} } };
			return record;
		});
		Object.assign(state.ui, { anim: 'walk', details: other, sheet: 'details' });
	});
	await character.getByRole('button', { name: /^More options for .* facing South$/ }).click();
	await page.getByRole('menuitem', { name: 'Open in image editor…', exact: true }).click();
	await expect(editor.getByRole('combobox', { name: 'Facing' })).toBeVisible();
	expect(
		await editor.evaluate(async (node) => {
			const { layers } = (
				await (node as import('pixiful').PixelEditorElement).getController()
			).getState();
			return layers.find(({ name }) => name === 'Steel helmet')?.visible;
		})
	).toBe(false);
});

test('Character details edit and recover Standing joints on the drawn facing without equipment', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	const id = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			posesPath = '/src/lib/rig/poses.ts';
		const state = await import(statePath);
		const db = await import(dbPath);
		const { LABELS } = await import(posesPath);
		const id = await state.copyDemo();
		const rec: StoredProject = await db.get('projects', id);
		const { rig } = rec.manifest;
		const body = rec.manifest.items.find(({ id }) => id === rig.baseItem)!;
		rec.manifest.items = [body];
		rec.manifest.presets = [];
		rig.rest = {
			east: {
				image: body.layers[0].cells!.default!.east![0]!,
				keypoints: LABELS.map((label: string, index: number) => ({
					label,
					x: 0.5,
					y: (index + 1) / 20
				}))
			}
		};
		await db.put('projects', id, rec);
		await state.openProject(id);
		return id;
	});
	const read = () =>
		page.evaluate(async (id): Promise<StoredProject> => {
			const dbPath = '/src/lib/store/db.ts';
			return (await import(dbPath)).get('projects', id);
		}, id);
	const before = await read();
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'View and edit…');
	const character = page.locator('dialog.character-window[open]');
	// A Standing preview offers the standing joints, since Standing pixels are not editable; a mirrored facing names
	// the facing whose joints it edits.
	const westPreview = character.getByRole('button', { name: /^More options for .* facing West$/ });
	await westPreview.click();
	const westMenu = page.getByRole('menu', { name: /facing West$/ });
	await expect(westMenu.getByRole('menuitem')).toHaveText([
		'Enlarge',
		'Edit standing joints · East'
	]);
	await westMenu
		.getByRole('menuitem', { name: 'Edit standing joints · East', exact: true })
		.click();
	const previewEditor = page
		.getByRole('dialog', { name: /^Image editor/ })
		.locator('pixiful-editor');
	const expectStandingEast = async () => {
		await expect(
			previewEditor.getByRole('combobox', { name: 'Animation' }).locator('option:checked')
		).toHaveText('Standing reference');
		await expect(
			previewEditor.getByRole('combobox', { name: 'Facing' }).locator('option:checked')
		).toHaveText('East');
	};
	await expectStandingEast();
	await previewEditor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(westPreview).toBeFocused();
	const eastPreview = character.getByRole('button', { name: /^More options for .* facing East$/ });
	await eastPreview.click();
	const eastMenu = page.getByRole('menu', { name: /facing East$/ });
	await expect(eastMenu.getByRole('menuitem')).toHaveText(['Enlarge', 'Edit standing joints']);
	await eastMenu.getByRole('menuitem', { name: 'Edit standing joints', exact: true }).click();
	await expectStandingEast();
	await previewEditor.getByRole('button', { name: 'Close Pixiful', exact: true }).click();
	await expect(eastPreview).toBeFocused();
	await openItemSection(character, 'Frame & directions');
	const direction = character.getByRole('combobox', { name: 'Direction', exact: true });
	await expect(direction.getByRole('option')).toHaveText(['East', 'West direction · Mirrors East']);
	await direction.selectOption('west');
	await expect(character.getByRole('button', { name: /^Edit standing joints/ })).toHaveCount(1);
	const trigger = character.getByRole('button', { name: 'Edit standing joints', exact: true });
	await expect(trigger).toHaveAccessibleDescription(/Standing reference · East/);
	await trigger.click();

	const editor = page.getByRole('dialog', { name: /^Image editor/ });
	const host = editor.locator('pixiful-editor');
	const close = host.getByRole('button', { name: 'Close Pixiful', exact: true });
	// Unsaved edits always ask first, even with a saved recoverable draft; Don't save leaves that draft.
	const closeWithoutSaving = async () => {
		await close.click();
		await host
			.getByRole('dialog', { name: 'Save changes before closing?' })
			.getByRole('button', { name: "Don't save", exact: true })
			.click();
	};
	const save = host.getByRole('button', { name: 'Save', exact: true });
	await expect(
		host.getByRole('combobox', { name: 'Animation' }).locator('option:checked')
	).toHaveText('Standing reference');
	await expect(host.getByRole('combobox', { name: 'Facing' }).locator('option:checked')).toHaveText(
		'East'
	);
	await page.setViewportSize({ width: 1600, height: 900 });
	await expect(editor).toHaveCSS('width', '1600px');
	await expect(editor).toHaveCSS('height', '900px');
	await page.setViewportSize({ width: 390, height: 844 });
	const options = host.getByRole('button', { name: /^(Options|Tool options|More options)$/ });
	await expect(options).toBeInViewport();
	await expect(save).toBeInViewport();
	await expect(close).toBeInViewport();
	const mainMenu = host.getByRole('button', { name: /^(?:Main menu|Document):/ });
	await mainMenu.click();
	await expect(host.getByRole('menuitem', { name: 'Recover work…' })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await options.click();
	const tools = host.getByRole('dialog', { name: 'Tool options' });
	await tools.getByRole('combobox', { name: 'Choose a joint' }).selectOption('NOSE');
	const position = editor.locator('[data-joint-position]');
	await expect(position).toHaveText('Nose. X 32 · Y 3.2 px');
	await tools.getByRole('button', { name: 'Right', exact: true }).click();
	await expect(position).toHaveText('Nose. X 33 · Y 3.2 px');
	await page.keyboard.press('Escape');
	await expect(tools).toBeHidden();
	await expect(save).toHaveAccessibleDescription(/Draft saved\./);
	await closeWithoutSaving();
	await expect(editor).toBeHidden();
	await expect(trigger).toBeFocused();
	expect((await read()).standingRevisions).toEqual(before.standingRevisions);

	const countDrafts = (seed = false) =>
		page.evaluate(
			async ({ id, seed }) => {
				const storePath = '/src/lib/frames/unified-draft.ts';
				const dbPath = '/src/lib/store/db.ts';
				const { unifiedDraftBinding, unifiedDraftStore } = await import(storePath);
				const db = await import(dbPath);
				const binding = await unifiedDraftBinding(await db.get('projects', id));
				const store = unifiedDraftStore(id);
				const entries = await store.list(binding);
				if (!seed) return entries.length;
				const existing = await store.resume(binding, entries[0]);
				for (let i = 0; i < 7; i++) await store.write(binding, existing);
				await db.update(
					'projects',
					`dress-unified-frame-editor:${id}`,
					(bucket: { drafts: Array<{ updatedAt: number }> }) => ({
						...bucket,
						drafts: bucket.drafts.map((draft) => ({ ...draft, updatedAt: entries[0].updatedAt }))
					})
				);
				return (await store.list(binding)).length;
			},
			{ id, seed }
		);
	expect(await countDrafts(true)).toBe(8);
	// The seeded records share one owner. Simulate an editor still holding that owner's lock.
	const ownerLock = await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = await import(dbPath);
		const key = `dress-unified-frame-editor:${projectId}`;
		const { drafts } = await db.get('projects', key);
		const name = `${key}:owner:${drafts[0].owner}`;
		await new Promise<void>((acquired) => {
			void navigator.locks.request(name, () => {
				acquired();
				return new Promise<void>((release) => {
					window.addEventListener('test-draft-owner-closed', () => release(), { once: true });
				});
			});
		});
		return name;
	}, id);
	await page.setViewportSize({ width: 1440, height: 900 });
	await trigger.click();
	const notice = host.getByRole('button', { name: 'View drafts' });
	const badge = mainMenu.locator('.recovery-badge');
	await expect(badge).toBeHidden();
	await page.evaluate(async (lock) => {
		window.dispatchEvent(new Event('test-draft-owner-closed'));
		await navigator.locks.request(lock, () => {});
		document.dispatchEvent(new Event('visibilitychange'));
	}, ownerLock);
	await expect(notice).toBeVisible();
	await expect(badge).toBeVisible();
	await host.getByRole('combobox', { name: 'Choose a joint' }).selectOption('NOSE');
	await host.getByRole('button', { name: 'Right', exact: true }).click();
	await save.click();
	await expect(save).toHaveAccessibleDescription(/This edit is too large to recover automatically/);
	// Recovery occupies one Main row even with a full draft store.
	await mainMenu.click();
	await expect(host.getByRole('menuitem', { name: /draft/i })).toHaveCount(0);
	const recoveryRow = host.getByRole('menuitem', { name: 'Recover work…' });
	await expect(recoveryRow).toHaveAccessibleDescription('Draft edits are available.');
	await recoveryRow.click();
	const recovery = host.getByRole('dialog', { name: 'Recover work' });
	await expect(recovery.getByRole('radio')).toHaveCount(8);
	await expect(recovery.getByRole('radio', { name: /#1.*Joint edits.*Nose/ })).toBeVisible();
	await expect(recovery.getByRole('radio', { name: /#8.*Joint edits.*Nose/ })).toBeVisible();
	await expect(recovery.getByRole('button', { name: 'Recover', exact: true })).toBeDisabled();
	await expect(
		recovery.getByText('Save or undo your current edits before recovering a draft.')
	).toBeVisible();
	await recovery.getByRole('button', { name: 'Discard…', exact: true }).click();
	const discardRecovery = host.getByRole('dialog', { name: 'Discard changes?' });
	await expect(discardRecovery.getByText('This draft will be permanently deleted.')).toBeVisible();
	await discardRecovery.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(recovery.getByRole('radio')).toHaveCount(8);
	await recovery.getByRole('button', { name: 'Discard…', exact: true }).click();
	await discardRecovery.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(recovery.getByRole('radio')).toHaveCount(7);
	await recovery.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(recovery).toBeHidden();
	await expect(badge).toBeHidden();
	await expect(save).toHaveAccessibleDescription(/Draft saved\./);
	// Unsaved joints hold the editor open however often Escape is pressed, with no check between presses to mask a close.
	for (let press = 0; press < 4; press++) await page.keyboard.press('Escape', { delay: 50 });
	await expect(host).toBeVisible();

	await host.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(position).toHaveText('Nose. X 32 · Y 3.2 px');
	const hideBody = host.getByRole('button', { name: 'Hide Body', exact: true });
	const layers = host.getByRole('list', { name: 'Layers' });
	if (!(await layers.isVisible())) await host.getByRole('button', { name: 'Layers' }).click();
	// Pixiful shows a layer's eye only while the row is hovered or focused.
	await layers.getByRole('button', { name: 'Body', exact: true }).hover();
	await hideBody.click();
	await closeWithoutSaving();
	await expect(editor).toBeHidden();
	await expect.poll(() => countDrafts()).toBe(7);

	await trigger.click();
	await expect(badge).toBeHidden();
	await expect(notice).toBeHidden();
	await mainMenu.click();
	await expect(recoveryRow.locator('.recovery-badge')).toHaveCount(0);
	await recoveryRow.click();
	await recovery.getByRole('button', { name: 'Recover', exact: true }).click();
	await expect(recovery).toBeHidden();
	await save.click();
	await expect(host.getByRole('button', { name: 'Save', exact: true })).toHaveAccessibleDescription(
		/Saved to /
	);
	const after = await read();
	expect(after.standingRevisions?.east?.after).toEqual([
		{ label: 'NOSE', x: 0.5 + 1 / before.manifest.rig.cell.w, y: 0.05 }
	]);
	expect(after.standingRevisions?.west).toBeUndefined();
	expect(after.manifest.items).toEqual(before.manifest.items);
	expect(after.manifest.rig.rest).toEqual(before.manifest.rig.rest);
	await mainMenu.click();
	await host.getByRole('menuitem', { name: 'Recover work…' }).click();
	await expect(recovery.getByRole('radio')).toHaveCount(6);
	await expect(recovery.getByRole('button', { name: 'Recover', exact: true })).toBeDisabled();
	await expect(
		recovery.getByText('Out of date. The character changed after this draft.').first()
	).toBeVisible();
	await recovery.getByRole('button', { name: 'Cancel', exact: true }).click();
	await host.getByRole('combobox', { name: 'Choose a joint' }).selectOption('NOSE');
	await host.getByRole('button', { name: 'Right', exact: true }).click();
	await expect(save).toHaveAccessibleDescription(/Draft saved\./);
	await page.evaluate(async (id) => {
		const storePath = '/src/lib/frames/unified-draft.ts';
		const dbPath = '/src/lib/store/db.ts';
		const { unifiedDraftBinding, unifiedDraftStore } = await import(storePath);
		const db = await import(dbPath);
		const binding = await unifiedDraftBinding(await db.get('projects', id));
		const peer = unifiedDraftStore(id);
		const draft = (await peer.list(binding)).find((entry: { stale: boolean }) => !entry.stale)!;
		await peer.discard(draft);
	}, id);
	await close.click();
	const discard = host.getByRole('dialog', { name: 'Save changes before closing?' });
	await expect(discard).toBeVisible();
	await discard.getByRole('button', { name: "Don't save", exact: true }).click();
	await expect(editor).toBeHidden();
	await expect(trigger).toBeFocused();
	await character.getByRole('button', { name: 'Close', exact: true }).click();
	await page.getByRole('button', { name: 'Undo Frame edit', exact: true }).click();
	await expect.poll(async () => (await read()).standingRevisions).toEqual(before.standingRevisions);

	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts',
			statePath = '/src/studio/state.svelte.ts';
		const db = await import(dbPath);
		const state = await import(statePath);
		const rec: StoredProject = await db.get('projects', projectId);
		const { rig, items } = rec.manifest;
		const cells = items.find(({ id }) => id === rig.baseItem)!.layers[0].cells!;
		// Two displayed facings per move exceed 256 native move contexts using existing pixels.
		for (let i = 0; i < 129; i++) {
			const clip = `extra-move-${i}`;
			rig.animations.push({ id: clip, cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] });
			cells[clip] = { east: [rig.rest!.east!.image] };
		}
		await db.put('projects', projectId, rec);
		await state.openProject(projectId);
	}, id);
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'View and edit…');
	await openItemSection(character, 'Frame & directions');
	await direction.selectOption('west');
	await expect(character.getByRole('button', { name: /^Edit standing joints/ })).toHaveCount(1);
	await trigger.click();
	await expect(
		editor
			.getByRole('alert')
			.filter({ hasText: 'This character is too large for the image editor.' })
	).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Edit standing joints', exact: true })).toHaveCount(
		0
	);
	await expect(host.getByRole('application')).toBeHidden();
	await editor.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(trigger).toBeFocused();
});

test('suspicious imported walking joints plan a priced frozen-frame alternative before any API request', async ({
	page,
	context
}, info) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
		return route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const planned = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			posesPath = '/src/lib/rig/poses.ts';
		const s = await import(statePath),
			db = await import(dbPath),
			{ LABELS } = await import(posesPath);
		await s.copyDemo();
		const rec = await db.get('projects', s.doc.id),
			rig = rec.manifest.rig;
		const points = LABELS.map((label: string) => {
			const side = label.startsWith('LEFT') ? -1 : label.startsWith('RIGHT') ? 1 : 0;
			const name = label.replace(/^(LEFT|RIGHT) /, '');
			const [spread, y] = (
				{
					NOSE: [0, 0.2],
					NECK: [0, 0.35],
					SHOULDER: [0.15, 0.35],
					ELBOW: [0.2, 0.5],
					ARM: [0.22, 0.65],
					HIP: [0.1, 0.62],
					KNEE: [0.11, 0.77],
					LEG: [0.12, 0.93],
					EYE: [0.06, 0.17],
					EAR: [0.12, 0.19]
				} as Record<string, number[]>
			)[name];
			return { label, x: 0.5 + side * spread, y };
		});
		const broken = points.map((p: { label: string; x: number; y: number }) =>
			/SHOULDER|HIP/.test(p.label)
				? { ...p, x: 1 - p.x }
				: p.label === 'LEFT EAR'
					? { ...p, x: 0.62 }
					: p
		);
		const base = rec.manifest.items.find((i: { slot: string }) => i.slot === 'body').layers[0];
		rig.rest = {};
		for (const d of rig.directions.filter((d: { mirrorOf?: string }) => !d.mirrorOf)) {
			rig.rest[d.id] = { image: base.cells.walk[d.id][0], keypoints: points };
			for (const a of rig.animations) {
				a.sources ??= {};
				a.sources[d.id] = {
					route: 'import',
					reference: rig.rest[d.id].image,
					keypoints: Array.from({ length: a.cells }, (_, i) =>
						a.id === 'walk' && d.id === 'south' && i === 0 ? broken : points
					),
					provenance: []
				};
			}
		}
		rec.character = { id: 'synthetic-imported-pose', looks: 'Synthetic pose fixture' };
		const vest = rec.manifest.items.find((i: { id: string }) => i.id === 'vest_leather');
		vest.route = 'skeleton-pose';
		vest.key = 'green';
		vest.dressed = Object.fromEntries(
			Object.entries(rig.rest).map(([dir, rest]) => [dir, (rest as { image: string }).image])
		);
		for (const layer of vest.layers) delete layer.cells.walk.south;
		await db.put('projects', s.doc.id, rec);
		await s.openProject(s.doc.id);
		const plansPath = '/src/studio/apiPlans.ts',
			{ itemPlan, movePlan } = await import(plansPath);
		const createPath = '/src/studio/create.ts',
			{ missingItemMoves, itemMoveOffer } = await import(createPath);
		const calls = itemPlan(
			{ rec, project: s.store.project },
			{ name: 'Coat', slot: 'torso_inner', prompt: 'long coat and boots' }
		);
		// Reuse the design (the default) follows the joints; an explicit redraw on the move now draws on its frames instead.
		const move = missingItemMoves(rec.manifest, vest.id, 'skeleton', 0).find(
			(spec: { id: string }) => spec.id === 'walk'
		);
		const offer = itemMoveOffer(rec.manifest, [move]),
			extension = movePlan(rec, offer.specs[0]);
		return {
			gens: calls.reduce((n: number, c: { generations?: number }) => n + (c.generations ?? 0), 0),
			posts: calls
				.filter((c: { method: string }) => c.method === 'POST')
				.map((c: { path: string }) => c.path),
			extensionGens: offer.gens,
			extension: extension.filter((c: { method: string }) => c.method === 'POST')
		};
	});
	await newItem(page, 'Body');
	const sheet = creationPanel(page, 'New item');
	await sheet.locator('textarea').fill('long coat and boots');
	expect(planned.posts).toEqual(['/edit-animation-v2']);
	expect(planned.gens).toBe(10);
	await expect(sheet.getByRole('alert')).toHaveCount(0);
	const make = sheet.getByRole('button', { name: 'Make item', exact: true });
	await expect(make).toContainText(`~${planned.gens} gens`);
	await expect(make).toBeEnabled();
	await sheet.getByRole('button', { name: /^Advanced/ }).click();
	await sheet.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const api = page.getByRole('dialog', { name: 'API calls', exact: true });
	await expect(api.locator('.peek-call')).toHaveCount(1);
	await expect(api.locator('.peek-call')).toContainText('/edit-animation-v2');
	await expect(api).not.toContainText('/inpaint-v3');
	await expect(api).not.toContainText('/animate-with-skeleton-v3');
	await api.getByRole('button', { name: 'Close API calls', exact: true }).click();
	// Back leaves at once: the typed prompt is kept for the session, not asked about.
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(sheet).toHaveCount(0);

	expect(planned.extensionGens).toBe(10);
	expect(planned.extension).toHaveLength(1);
	expect(planned.extension[0]).toMatchObject({ path: '/inpaint-v3', generations: 10 });
	await pickItem(page, 'Leather vest');
	const pane = await selectedItemDetails(page);
	await openItemSection(pane, 'Moves & states');
	await expect(pane.getByRole('button', { name: /^Generate \d+ moves?/ })).toContainText(
		'~10 gens'
	);
	await pane.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const frozen = api.locator('.peek-call').filter({ hasText: planned.extension[0].label });
	await expect(frozen).toHaveCount(1);
	await expect(frozen).toContainText('/inpaint-v3');
	await expect(frozen.locator('.call-price')).toHaveText('~10 gens');
	await frozen.locator('summary').click();
	await expect(frozen).toContainText('suspicious imported joints');
	await expect(frozen).toContainText('frozen body frames');
	expect(requests).toEqual([]);
});

test('saved garment issues wait for explicit acceptance, preserve their notes and never submit a retry', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
		return route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	const garmentName = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts';
		const s = await import(statePath),
			db = await import(dbPath);
		await s.copyDemo();
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((i: { slot: string }) => i.slot === 'torso_inner');
		item.qa = {
			minKeyKept: 1,
			maxKeyOutside: 0,
			minAreaRatio: 1,
			maxAreaCV: 0,
			maxPaletteDist: 0,
			clipPx: 0,
			status: 'warn',
			rerolls: 0,
			cells: {},
			clips: {},
			missingLowerFrames: 2,
			footwearReviewFrames: 1,
			waistReviewFrames: 1,
			facingReviewFrames: 1
		};
		await db.put('projects', s.doc.id, rec);
		return item.name;
	});
	await reloadStudio(page);
	await pickItem(page, garmentName);
	const pane = await selectedItemDetails(page);
	await expect(pane.locator('.window-status')).toContainText('Needs a look');
	// Quality is already open, and says why, when checks found an issue.
	const itemPane = page.locator('dialog.item-detail[open]');
	await expect(itemPane.locator('summary').filter({ hasText: 'Quality' })).toContainText(
		'Needs a look'
	);
	const quality = itemPane
		.locator('summary')
		.filter({ hasText: 'Quality' })
		.first()
		.locator('xpath=..');
	await expect(quality).toHaveAttribute('open', '');
	await openItemSection(itemPane, 'Quality');
	await expect(
		itemPane.getByText('Some lower clothing is missing compared with the standing design', {
			exact: true
		})
	).toBeVisible();
	await expect(
		pane.getByText('Footwear differs from the standing design; inspect the feet', { exact: true })
	).toBeVisible();
	await expect(
		pane.getByText('The waist band differs from the standing design; inspect the clothing', {
			exact: true
		})
	).toBeVisible();
	await expect(
		pane.getByText('Some frames resemble the opposite view; inspect the torso', { exact: true })
	).toBeVisible();
	await expect(
		pane.getByText('PixelLab returned an unexpected image', { exact: true })
	).toHaveCount(0);
	await expect(pane).toContainText('No paid retry was started');
	const before = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			s = await import(statePath),
			db = await import(dbPath);
		const rec = await db.get('projects', s.doc.id),
			item = rec.manifest.items.find((i: { id: string }) => i.id === s.ui.selected);
		return { id: item.id, projectId: s.doc.id, item };
	});
	// A move stopped on another character never holds this free accept; a stopped move whose review involves the item does.
	// A running items-only fit of another item never does either (Dead Zone report 3c).
	const stoppedMove = (projectId: string, items: string[], running = false) =>
		page.evaluate(
			async ({ projectId, items, running }) => {
				const statePath = '/src/studio/state.svelte.ts',
					s = await import(statePath);
				Object.assign(s.moving, {
					spec:
						items.length || projectId
							? {
									id: 'cast',
									action: 'cast',
									frames: 8,
									items,
									seed: 1,
									...(running ? { itemsOnly: true } : {})
								}
							: null,
					projectId,
					error: projectId && !running ? 'Cast stopped' : '',
					done: false
				});
			},
			{ projectId, items, running }
		);
	await openItemSection(pane, 'Quality');
	const accept = pane.getByRole('button', { name: 'Accept as is', exact: true });
	await stoppedMove('another-character', [before.id]);
	await expect(accept).toBeEnabled();
	await stoppedMove(before.projectId, ['another-item'], true);
	await expect(accept).toBeEnabled();
	await stoppedMove(before.projectId, [before.id]);
	await expect(accept).toBeDisabled();
	await expect(
		pane.getByRole('status').filter({ hasText: 'The stopped Cast move still includes this item.' })
	).toBeVisible();
	await stoppedMove('', []);
	await accept.click();
	await expect(pane.locator('.window-status')).toHaveText('Accepted');
	await expect(pane.getByRole('button', { name: 'Accept as is', exact: true })).toHaveCount(0);
	await expect(
		pane.getByText('Some frames resemble the opposite view; inspect the torso', { exact: true })
	).toBeVisible();
	const after = await page.evaluate(async ({ id, projectId }) => {
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath),
			rec = await db.get('projects', projectId);
		return rec.manifest.items.find((i: { id: string }) => i.id === id);
	}, before);
	expect(after).toEqual({ ...before.item, qa: { ...before.item.qa, status: 'accepted' } });
	await reloadStudio(page);
	await pickItem(page, before.item.name);
	await selectedItemDetails(page);
	await expect(pane.locator('.window-status')).toHaveText('Accepted');
	await openItemSection(itemPane, 'Quality');
	await expect(
		pane.getByText('Some lower clothing is missing compared with the standing design', {
			exact: true
		})
	).toBeVisible();
	expect(requests).toEqual([]);
});

test('a standing consistency stop cannot keep an item before its requested walking coverage exists', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests.push(route.request().method());
		return route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await equipmentGroup(page, 'Body');
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			s = await import(statePath);
		await s.copyDemo();
		const p = s.store.project,
			item = p.manifest.items.find((i: { slot: string }) => i.slot === 'torso_inner');
		const dirs = p.manifest.rig.directions
			.filter((d: { mirrorOf?: string }) => !d.mirrorOf)
			.map((d: { id: string }) => d.id);
		s.ui.playing = false;
		s.ui.anim = 'walk';
		const calls = [
			{
				kind: 'dress',
				cells: dirs.map((d: string) => `rest/${d}/0`),
				seed: 1,
				rerolls: 0,
				old: []
			},
			...dirs.map((d: string) => ({
				kind: 'pose',
				cells: Array.from({ length: 8 }, (_, i) => `walk/${d}/${i}`),
				seed: 2,
				rerolls: 0,
				old: []
			}))
		];
		s.gens.push({
			draft: {
				rigId: s.doc.id,
				spec: {
					id: item.id,
					name: 'Unresolved standing design',
					slot: item.slot,
					prompt: 'white waistband',
					key: 'green',
					method: 'skel',
					anims: ['walk'],
					dirs
				},
				calls,
				keySwitched: false,
				log: []
			},
			input: { name: 'Unresolved standing design', slot: item.slot, prompt: 'white waistband' },
			phase: 'review',
			status: 'Standing design needs review'
		});
		s.store.results = {
			...s.store.results,
			[item.id]: {
				cells: [],
				qa: { qa: { status: 'warn' }, warnings: [], failCalls: new Map(), softCalls: new Map() },
				g1: new Map([
					[
						0,
						'D2 keyframe north: the requested wraparound waist band is missing compared with the other standing views'
					]
				]),
				preview: p
			}
		};
		await s.openGenerationReview(item.id);
	});
	const review = page.locator('.gen');
	await expect(review.locator('.badge.look')).toContainText('Needs a look');
	await expect(review.getByRole('button', { name: 'Keep it', exact: true })).toBeDisabled();
	await expect(review.locator('.badge.clean')).toHaveCount(0);
	expect(requests).toEqual([]);
});

test('canceling a downloading import closes it and cannot reopen a late preview', async ({
	page,
	context
}, info) => {
	const im = makeImg(48, 48);
	im.data.set([180, 100, 80, 255], (30 * 48 + 24) * 4);
	const data = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(JSON.stringify({ name: 'Late preview' }))
		},
		{ name: 'rotations/south.png', data: await encodePngBytes(im) }
	]);
	let finish!: () => void;
	const held = new Promise<void>((resolve) => {
		finish = resolve;
	});
	const calls: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		calls.push(route.request().method());
		await held;
		await route
			.fulfill({ contentType: 'application/zip', body: Buffer.from(data) })
			.catch(() => {});
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	await page.getByLabel('Direct import (connection optional)', { exact: true }).fill(ID);
	await page.getByRole('button', { name: 'Preview character', exact: true }).click();
	try {
		await expect(page.getByRole('dialog').getByRole('status')).toContainText(
			'Preparing your character'
		);
		await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
	} finally {
		finish();
	}
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await expect(page.getByRole('dialog')).not.toContainText('PixelLab could not find');
	await expect(
		page
			.getByRole('dialog', { name: 'Import from file', exact: true })
			.getByRole('button', { name: 'Import character', exact: true })
	).toBeDisabled();
	await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
	await expect(creationPanel(page, 'New character')).toBeVisible();
	await page.locator('.experience-header .header-back').click();
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
	expect(calls).toEqual(['GET']);
});

test('device import roundtrip, duplicate copies, persistence and local deletion', async ({
	page,
	context
}) => {
	const requests: string[] = [],
		errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download ZIP/ }).click();
	const bytes = await readFile((await (await download).path())!);
	async function importCopy(name: string) {
		await page.locator('.project-btn').click();
		await page
			.locator('#project-menu')
			.getByRole('button', { name: 'New character', exact: true })
			.click();
		await page.getByRole('button', { name: 'Import character', exact: true }).click();
		await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
		await page
			.getByLabel('Character ZIP', { exact: true })
			.setInputFiles({ name: 'saved-character.zip', mimeType: 'application/zip', buffer: bytes });
		await expect(page.getByRole('img', { name: 'Character import preview' })).toBeVisible();
		const appearanceNote = page
			.locator('.bu-notice[data-size="compact"]')
			.filter({ hasText: 'Clothes drawn on the body' });
		await page.getByLabel('Character name', { exact: true }).fill(name);
		await expect(appearanceNote.locator('code')).toHaveText(['Make copy with new look…']);
		const setup = page.getByRole('switch', { name: 'Review pose setup after import' });
		await expect(setup).toHaveCount(0);
		await page
			.getByRole('dialog', { name: 'Import from file', exact: true })
			.getByRole('button', { name: 'Import character', exact: true })
			.click();
		// Saving then reopening a full character decodes every frame; parallel workers can stretch it past 10s.
		await expect(page.locator('.project-btn')).toContainText(name, { timeout: 30_000 });
		await expect(page.getByRole('dialog', { name: 'Set up character', exact: true })).toHaveCount(
			0
		);
	}
	await importCopy('Imported one');
	await page.getByRole('button', { name: 'Make copy with new look…', exact: true }).click();
	const appearance = page.getByRole('dialog', { name: /^Edited copy of / });
	await expect(appearance).toContainText('Imported one');
	await appearance.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	await expect(move.getByRole('combobox', { name: 'Action', exact: true })).toBeVisible();
	await move
		.getByRole('textbox', { name: 'Describe the motion', exact: true })
		.fill('Reach carefully');
	const startingJoints = move.getByText(/includes up to [\d.]+ gens for starting joints/i);
	await expect(startingJoints).toBeVisible();
	await expect(move.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await move.getByRole('button', { name: /^Advanced/ }).click();
	await modelPicker(move).selectOption('pixminimax');
	await expect(startingJoints).toHaveCount(0);
	await expect(move.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'View and edit…');
	const details = page.getByRole('dialog', { name: 'Imported one', exact: true });
	await details.locator('summary').filter({ hasText: 'Existing appearance' }).click();
	await details
		.getByRole('textbox', { name: 'Existing appearance' })
		.fill('A copper-haired adventurer');
	await details.getByRole('button', { name: 'Save description' }).click();
	await expect(details.getByRole('status').filter({ hasText: 'Description saved' })).toBeVisible();
	await details.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Imported one');
	await importCopy('Imported two');
	await page.locator('.project-btn').click();
	const otherCharacter = page.getByRole('menuitemradio', { name: 'Imported one', exact: true });
	const currentCharacter = page.getByRole('menuitemradio', { name: 'Imported two', exact: true });
	await expect(otherCharacter).not.toBeChecked();
	await expect(currentCharacter).toBeChecked();
	await expect(currentCharacter).not.toHaveCSS(
		'background-color',
		await otherCharacter.evaluate((row) => getComputedStyle(row).backgroundColor)
	);
	await expect(currentCharacter.locator(':scope > svg')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'More actions for Imported two' })).toBeVisible();
	await currentCharacterAction(page, 'Move to Trash…');
	await expect(page.getByRole('alertdialog')).toContainText('Imported two');
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Imported two');
	// All characters created by this test are disposable fixtures in an isolated browser context.
	for (const remaining of ['Imported one', 'Adventurer (demo)']) {
		await page.locator('.project-btn').click();
		await currentCharacterAction(page, 'Move to Trash…');
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Move to Trash', exact: true })
			.click();
		await expect(page.locator('.project-btn')).toContainText(remaining.replace(/ \(demo\)$/, ''), {
			timeout: 30_000
		});
	}
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
	await page.locator('.project-btn').click();
	// The demo's own menu keeps Move to Trash in place, unavailable, and says why.
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'More actions for Adventurer (demo)', exact: true })
		.click();
	const demoDelete = page
		.getByRole('menu', { name: 'Actions for Adventurer (demo)', exact: true })
		.getByRole('menuitem', { name: 'Move to Trash…', exact: true });
	await expect(demoDelete).toHaveAttribute('aria-disabled', 'true');
	await expect(demoDelete).toHaveAccessibleDescription(
		'The demo character can’t be moved to the Trash'
	);
	await demoDelete.click({ force: true });
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
	await expect(page.getByRole('menuitemradio', { name: /^Imported/ })).toHaveCount(0);
	expect(errors).toEqual([]);
	expect(requests).toEqual([]);
});

test('Import pages bring moves and items back free from the character ZIP, by browsing or dropping', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method());
		await route.abort();
	});
	await openStudio(page, '/');
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /Download ZIP/ }).click();
	const bytes = await readFile((await (await download).path())!);
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page
		.getByLabel('Character ZIP', { exact: true })
		.setInputFiles({ name: 'hero.pixeldoll.zip', mimeType: 'application/zip', buffer: bytes });
	await page.getByLabel('Character name', { exact: true }).fill('Move owner');
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText('Move owner', { timeout: 30_000 });
	await equipmentMode(page, 'Moves');
	const punch = page.locator('.move-list .move-row').filter({ hasText: 'Cross punch' });
	await punch.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await expect(punch).toHaveCount(0);
	const zipFile = { name: 'hero.pixeldoll.zip', mimeType: 'application/zip', buffer: bytes };
	/** Drags the ZIP over `target` (dragenter and dragover); the returned function drops it there. */
	const dragZip = async (target: Locator) => {
		const transfer = await page.evaluateHandle((base64) => {
			const data = new DataTransfer();
			const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			data.items.add(new File([raw], 'hero.pixeldoll.zip', { type: 'application/zip' }));
			return data;
		}, Buffer.from(bytes).toString('base64'));
		await target.dispatchEvent('dragenter', { dataTransfer: transfer });
		await target.dispatchEvent('dragover', { dataTransfer: transfer });
		return () => target.dispatchEvent('drop', { dataTransfer: transfer });
	};
	const sameBody = 'Made for this character. Its frames fit as they are.';
	// The toolbar opens Import moves over New move and gets focus back before browsing for the ZIP. The imported
	// character has a Standing pose to draw on, so Import moves is a menu that also offers drawing.
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const newMove = creationPanel(page, 'New move');
	await expect(newMove).toBeVisible();
	const toolbar = page.locator('.experience-header');
	const importMoves = toolbar.getByRole('button', { name: 'Import moves', exact: true });
	await expect(importMoves).toHaveAttribute('aria-haspopup', 'menu');
	await expect(importMoves.locator('svg:not([data-surface-chevron])')).toBeVisible();
	await expect(importMoves.getByText('Import moves…', { exact: true })).toBeVisible();
	const fromFile = page.getByRole('menuitem', { name: 'From file…', exact: true });
	await importMoves.click();
	await expect(page.getByRole('menuitem', { name: 'Draw…', exact: true })).toBeVisible();
	await fromFile.click();
	const sheet = page.getByRole('dialog', { name: 'Import moves', exact: true });
	await expect(sheet.getByRole('heading', { name: 'Import moves', exact: true })).toBeFocused();
	await sheet.getByRole('button', { name: 'Back to New move', exact: true }).click();
	await expect(importMoves).toBeFocused();
	await importMoves.click();
	await fromFile.click();
	await sheet.getByLabel('PixelDoll ZIP', { exact: true }).setInputFiles(zipFile);
	await expect(sheet.getByRole('status')).toHaveText(sameBody);
	await expect(sheet.getByRole('checkbox', { name: 'Cross punch', exact: true })).toBeChecked();
	await expect(sheet).toContainText('Already on this character');
	await sheet.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(sheet).toBeHidden({ timeout: 30_000 });
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(punch).toHaveCount(1);
	await reloadStudio(page);
	await equipmentMode(page, 'Moves');
	await expect(punch).toHaveCount(1);
	// A ZIP dragged over Moves or States says what dropping does, and opens that Import page reading it.
	const panel = page.locator('#customization-panel'),
		hint = panel.locator('.drop-hint');
	let drop = await dragZip(panel);
	await expect(hint).toHaveText('Drop to import moves');
	await drop();
	await expect(hint).toHaveCount(0);
	await expect(sheet.getByRole('status')).toHaveText(sameBody);
	await expect(sheet).toContainText('Already on this character');
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'States');
	drop = await dragZip(panel);
	await expect(hint).toHaveText('Drop to import states');
	await drop();
	const stateSheet = page.getByRole('dialog', { name: 'Import states', exact: true });
	await expect(stateSheet.getByRole('status')).toHaveText(sameBody);
	// Dropped on States, it is its own sheet with nothing to go back to.
	await expect(
		stateSheet.getByRole('button', { name: 'Back to New state', exact: true })
	).toHaveCount(0);
	await stateSheet.getByRole('button', { name: 'Close', exact: true }).click();
	// Import states returns to New state even when it was opened from a move.
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const capture = page.locator('dialog[open] [data-trail="clipWindow.addState"]');
	await page
		.locator('dialog[open] details:has([data-trail="clipWindow.addState"]) > summary')
		.click();
	await capture.click();
	const newState = creationPanel(page);
	const importStates = toolbar.getByRole('button', { name: 'Import states', exact: true });
	await page.setViewportSize({ width: 320, height: 568 });
	await expect(importStates).toHaveAttribute('aria-haspopup', 'menu');
	await importStates.click();
	await fromFile.click();
	await expect(stateSheet.getByRole('heading', { name: 'Import states' })).toBeFocused();
	await stateSheet.getByRole('button', { name: 'Back to New state', exact: true }).click();
	await expect(importStates).toBeFocused();
	// Back names the move's window it returns to and stays whole in the top bar on narrow and short screens.
	const backToWalk = page.getByRole('button', { name: 'Back to Walk', exact: true });
	for (const viewport of [
		{ width: 320, height: 568 },
		{ width: 568, height: 320 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(viewport);
		await expect(backToWalk).toBeInViewport({ ratio: 1 });
	}
	await backToWalk.click();
	const clipWindow = page.locator('dialog.clip-window[open]');
	await expect(clipWindow).toBeVisible();
	await expect(newState).toHaveCount(0);
	await clipWindow.getByRole('button', { name: 'Close', exact: true }).click();
	await page.setViewportSize({ width: 1280, height: 800 });
	// Items: trash one, then New item opens Import items over it and gets its typed draft back; Import items takes the
	// ZIP dropped on it.
	await equipmentMode(page, 'Wardrobe');
	const hat = page.locator('.equipment-scroll .item-tile', { hasText: 'Wizard hat' });
	await page.getByRole('button', { name: 'More options for Wizard hat', exact: true }).click();
	await page.getByRole('menuitem', { name: /^Move to Trash/ }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await expect(hat).toHaveCount(0);
	await page.getByRole('button', { name: 'More options for Steel helmet', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Add to favorites', exact: true }).click();
	const favorites = page.getByRole('button', { name: 'Favorites', exact: true });
	await favorites.click();
	await expect(favorites).toHaveAttribute('aria-pressed', 'true');
	await page.locator('[data-slot-button="head"]').hover();
	await page.getByRole('button', { name: 'New head item', exact: true }).first().click();
	const itemSheet = creationPanel(page, 'New item');
	const prompt = itemSheet.getByRole('textbox', { name: 'Describe the item', exact: true });
	await prompt.fill('a straw hat');
	await expect(
		itemSheet.getByRole('textbox', { name: 'Item name (optional)', exact: true })
	).toHaveAttribute('placeholder', 'Straw hat');
	const importItems = toolbar.getByRole('button', { name: 'Import items', exact: true });
	await expect(importItems.locator('svg:not([data-surface-chevron])')).toBeVisible();
	await expect(importItems).toHaveAttribute('aria-haspopup', 'menu');
	await importItems.click();
	await fromFile.click();
	const items = page.getByRole('dialog', { name: 'Import items', exact: true });
	await expect(items.getByRole('heading', { name: 'Import items', exact: true })).toBeFocused();
	await items.getByRole('button', { name: 'Back to New item', exact: true }).click();
	await expect(prompt).toHaveValue('a straw hat');
	await expect(importItems).toBeFocused();
	await prompt.fill('');
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(itemSheet).toHaveCount(0);
	const headMore = page.getByRole('button', { name: 'More actions for Head', exact: true });
	const importFromCategory = page.getByRole('menuitem', { name: 'Import items…', exact: true });
	await page.locator('[data-slot-button="head"]').hover();
	await headMore.click();
	await importFromCategory.click();
	await expect(items.getByRole('heading', { name: 'Import items', exact: true })).toBeFocused();
	const area = items.getByRole('region', { name: 'PixelDoll ZIP drop area', exact: true });
	drop = await dragZip(area);
	await expect(area).toContainText('Release ZIP to preview');
	await drop();
	await expect(items.getByRole('checkbox', { name: 'Wizard hat', exact: true })).toBeChecked();
	await expect(items).toContainText('Fits this character exactly');
	await expect(items).toContainText('Already on this character');
	await items.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(items).toBeHidden({ timeout: 30_000 });
	await expect(hat).toHaveCount(1);
	await expect(favorites).toHaveAttribute('aria-pressed', 'false');
	// Dropped on the Wardrobe, the ZIP opens Import items with nothing left to bring.
	drop = await dragZip(panel);
	await expect(hint).toHaveText('Drop to import items');
	await drop();
	// Opened on its Import page, the sheet starts on that page's title, not in the hidden form.
	await expect(items.getByRole('heading', { name: 'Import items', exact: true })).toBeFocused();
	await expect(items).toContainText('Already on this character');
	await expect(items.getByRole('checkbox')).toHaveCount(0);
	await expect(items.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
	await items.getByRole('button', { name: 'Close', exact: true }).click();
	expect(requests).toEqual([]);
});

test('PixelLab library connection, pagination and direct import use only free reads', async ({
	page,
	context
}) => {
	await page.addInitScript(() => localStorage.setItem('pixeldoll.developerMode', '1'));
	const im = makeImg(48, 48);
	for (let y = 12; y < 43; y++)
		for (let x = 18; x < 30; x++) im.data.set([180, 120, 80, 255], (y * 48 + x) * 4);
	const data = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(JSON.stringify({ name: 'Library hero' }))
		},
		{ name: 'rotations/south.png', data: await encodePngBytes(im) }
	]);
	const calls: string[] = [];
	let releaseNext!: () => void,
		requestedNext!: () => void,
		holdNext = true;
	const nextPage = new Promise<void>((resolve) => {
			releaseNext = resolve;
		}),
		nextRequested = new Promise<void>((resolve) => {
			requestedNext = resolve;
		});
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const req = route.request(),
			url = new URL(req.url());
		calls.push(`${req.method()} ${url.pathname}${url.search}`);
		if (req.method() !== 'GET') return route.abort();
		if (url.pathname.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (url.pathname === '/v2/characters') {
			if (url.searchParams.get('offset') === '20' && holdNext) {
				holdNext = false;
				requestedNext();
				await nextPage;
			}
			return route.fulfill({
				json: {
					total: 21,
					characters:
						url.searchParams.get('offset') === '20'
							? [{ id: ID, name: 'Page two hero', directions: 1, animation_count: 0 }]
							: Array.from({ length: 20 }, (_, i) => ({
									id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
									name:
										i === 1
											? 'Library hero with a long red beard, silver helmet, embroidered plate armor and a broad double-bladed axe held across the body, standing with both feet visible and a readable silhouette'
											: i
												? `Library hero ${i + 1}`
												: 'Library hero',
									directions: 1,
									animation_count: 0
								}))
				}
			});
		}
		if (url.pathname.endsWith('/equipment/export')) {
			expect(req.headers().authorization).toBe('Bearer test-only-not-a-real-key');
			return route.fulfill({
				status: 404,
				json: { detail: 'This character has no equipment yet' }
			});
		}
		if (url.pathname.endsWith('/zip')) {
			expect(req.headers().authorization).toBeUndefined();
			return route.fulfill({ contentType: 'application/zip', body: Buffer.from(data) });
		}
		if (url.pathname === `/v2/characters/${ID}`)
			return route.fulfill({
				json: {
					id: ID,
					template_id: 'mannequin',
					rotation_urls: { south: 'https://example.com/south.png' }
				}
			});
		return route.abort();
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From PixelLab…', exact: true }).click();
	await page.getByRole('button', { name: 'Connect PixelLab to browse your characters' }).click();
	await page
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('test-only-not-a-real-key');
	await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(
		page.getByRole('button', { name: 'Library hero 1 direction', exact: true })
	).toBeVisible();
	await expect(page.locator('.character-library .library-character')).toHaveCount(20);
	const dialog = page.getByRole('dialog', { name: 'Import from PixelLab', exact: true }),
		library = dialog.locator('.character-library');
	const direct = dialog.getByRole('textbox', {
			name: 'Direct import (connection optional)',
			exact: true
		}),
		preview = dialog.getByRole('button', { name: 'Preview character', exact: true });
	await expect(dialog).not.toContainText('Browse your account’s available characters');
	await expect(dialog).not.toContainText('An ID or shared creator link works');
	await expect(preview).toHaveText('Preview');
	await expect(direct).toHaveAttribute('placeholder', 'Paste a character ID or creator link');
	for (const size of [
		{ width: 1440, height: 900, tall: true, note: true },
		{ width: 605, height: 882, tall: true, note: false },
		{ width: 390, height: 844, tall: true, note: false },
		{ width: 320, height: 568, tall: false, note: false },
		{ width: 844, height: 390, tall: false, note: false }
	]) {
		await page.setViewportSize(size);
		await direct.scrollIntoViewIfNeeded();
		await expect(direct).toBeInViewport();
		await expect(preview).toBeInViewport();
		await expect(dialog.getByRole('button', { name: 'Next page', exact: true })).toBeInViewport();
		const geometry = await dialog.evaluate((node) => {
			const field = node
					.querySelector<HTMLInputElement>('#import-character-id')!
					.getBoundingClientRect(),
				button = node
					.querySelector<HTMLButtonElement>('[aria-label="Preview character"]')!
					.getBoundingClientRect(),
				list = node.querySelector('.character-library')!.getBoundingClientRect(),
				modal = node.getBoundingClientRect();
			return {
				field: {
					left: field.left,
					right: field.right,
					top: field.top,
					bottom: field.bottom,
					width: field.width
				},
				button: { left: button.left, top: button.top, bottom: button.bottom },
				listHeight: list.height,
				modal: { left: modal.left, right: modal.right, top: modal.top, bottom: modal.bottom }
			};
		});
		expect(geometry.field.right).toBeLessThanOrEqual(geometry.button.left);
		expect(geometry.field.width).toBeGreaterThanOrEqual(80);
		expect(geometry.field.top).toBeLessThan(geometry.button.bottom);
		expect(geometry.button.top).toBeLessThan(geometry.field.bottom);
		expect(geometry.modal.left).toBeGreaterThanOrEqual(0);
		expect(geometry.modal.right).toBeLessThanOrEqual(size.width);
		expect(geometry.modal.top).toBeGreaterThanOrEqual(0);
		expect(geometry.modal.bottom).toBeLessThanOrEqual(size.height);
		if (size.tall) expect(geometry.listHeight).toBeGreaterThan(260);
		const note = dialog.getByText('Free · saves a new local copy', { exact: true });
		if (size.note) await expect(note).toBeVisible();
		else await expect(note).toBeHidden();
	}
	await page.setViewportSize({ width: 605, height: 882 });
	const positions = () =>
		dialog.evaluate((node) =>
			[
				node,
				...[
					'.character-library',
					'.direct-import',
					'[aria-label="Previous page"]',
					'[aria-label="Next page"]',
					'.sheet-foot'
				].map((selector) => node.querySelector(selector)!)
			].map((element) => {
				const box = element.getBoundingClientRect();
				return { x: box.x, y: box.y, width: box.width, height: box.height };
			})
		);
	const firstPagePositions = await positions();
	const stable = async () => {
		const current = await positions();
		for (const [index, box] of current.entries())
			for (const key of ['x', 'y', 'width', 'height'] as const)
				expect(box[key]).toBeCloseTo(firstPagePositions[index][key], 0);
	};
	await expect(page.getByText('1–20 of 21', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Previous page', exact: true })).toBeDisabled();
	await expect(dialog.getByRole('button', { name: 'Next page', exact: true })).toHaveText('');
	await page.getByRole('button', { name: 'Next page', exact: true }).click();
	await nextRequested;
	try {
		await expect(library).toHaveAttribute('aria-busy', 'true');
		await expect(library.getByRole('status')).toHaveText('Loading characters…');
		await expect(library.locator('.library-character').first()).toBeDisabled();
		await stable();
	} finally {
		releaseNext();
	}
	await expect(page.getByRole('button', { name: /Page two hero/ })).toBeVisible();
	await expect(page.getByText('21–21 of 21', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
	await stable();
	await page.getByRole('button', { name: 'Previous page', exact: true }).click();
	await expect(page.getByText('1–20 of 21', { exact: true })).toBeVisible();
	await stable();
	await page.getByRole('button', { name: 'Next page', exact: true }).click();
	await page.getByRole('button', { name: /Page two hero/ }).click();
	await expect(page.getByRole('img', { name: 'Character import preview' })).toBeVisible();
	await expect(
		dialog
			.locator('.bu-notice[data-size="compact"]')
			.filter({ hasText: 'Clothes drawn on the body' })
	).toBeVisible();
	// No equipment is the routine answer, not a problem.
	await expect(dialog).not.toContainText('equipment items for now');
	// Back drops the staged review, so it asks first.
	await dialog.getByRole('button', { name: 'Back', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
	await dialog
		.locator('.sheet-head')
		.getByRole('button', { name: 'Inspect API calls', exact: true })
		.click();
	await page
		.locator('.api-peek:popover-open')
		.getByRole('button', { name: 'Preview Page two hero', exact: true })
		.click();
	await expect(page.locator('.peek-call')).toContainText([
		`/characters/${ID}/zip`,
		`/characters/${ID}/equipment/export`
	]);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: /Page two hero/ }).click();
	await expect(page.getByRole('img', { name: 'Character import preview' })).toBeVisible();
	await expect(dialog).not.toContainText('Set up the pose rig to fit gear');
	await expect(dialog.getByRole('switch', { name: 'Review pose setup after import' })).toHaveCount(
		0
	);
	await page
		.getByRole('dialog', { name: 'Import from PixelLab', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText('Library hero');
	await expect(page.getByRole('dialog', { name: 'Set up character', exact: true })).toHaveCount(0);
	await expect(page.locator('.world-loading')).toBeHidden();
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	const actions = move.getByRole('combobox', { name: 'Action', exact: true });
	await actions.selectOption('walk');
	await expect(actions).toHaveValue('walk');
	await expect(move.getByRole('button', { name: /^Generate Walk/ })).toBeEnabled();
	await actions.selectOption('getting-up');
	await expect(actions).toHaveValue('getting-up');
	await expect(move.getByRole('button', { name: /^Generate Getting up/ })).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(move).toHaveCount(0);
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Move to Trash…');
	// Queue state is persisted by the real application, and deletion must refuse in-flight paid work.
	await page.evaluate(async () => {
		await new Promise<void>((resolve, reject) => {
			const r = indexedDB.open('pixeldoll');
			r.onerror = () => reject(r.error);
			r.onsuccess = () => {
				const db = r.result,
					t = db.transaction('projects', 'readwrite');
				t.objectStore('projects').put(
					{
						id: 'studio-create:rig-fixture',
						spec: { name: 'Pending fixture', projectId: 'rig-fixture', directions: [] },
						status: 'running',
						requestText: 7
					},
					'studio-create:rig-fixture'
				);
				t.oncomplete = () => {
					db.close();
					resolve();
				};
			};
		});
	});
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await expect(page.getByRole('alert')).toContainText('pending generation work');
	expect(calls.every((c) => c.startsWith('GET '))).toBe(true);
	expect(calls).toContain(`GET /v2/characters/${ID}/zip`);
	expect(calls).toContain(`GET /v2/characters/${ID}/equipment/export`);
	expect(calls).toContain(`GET /v2/characters/${ID}`);
});

test('imported artwork gets the shared rig, weapon plan and new-move pipeline', async ({
	page,
	context
}) => {
	page.setDefaultTimeout(10_000);
	const im = makeImg(64, 64);
	for (let y = 10; y < 60; y++)
		for (let x = 25; x < 38; x++) im.data.set([180, 100, 90, 255], (y * 64 + x) * 4);
	const image = await encodePngBytes(im),
		base64 = Buffer.from(image).toString('base64');
	const data = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(
				JSON.stringify({
					name: 'Rig parity fixture',
					prompt: 'red hair, blue coat and boots',
					view: 'side'
				})
			)
		},
		...['south', 'east', 'north', 'west'].map((d) => ({ name: `rotations/${d}.png`, data: image }))
	]);
	const keypoints = LABELS.map((label, i) => ({
		label,
		x: (25 + (i % 4)) / 64,
		y: (12 + Math.floor(i / 4) * 8) / 64
	}));
	const jobs = new Map<string, number>(),
		ridingInputs = new Map<string, string>(),
		posts: { path: string; body: Record<string, unknown> }[] = [],
		errors: string[] = [];
	let stateImages: { type: 'base64'; base64: string }[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const req = route.request(),
			path = new URL(req.url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (path.endsWith('/characters/managed-parity-fixture')) return route.fulfill({ status: 404 });
		if (path.endsWith('/background-jobs/generated-state'))
			return route.fulfill({
				json: {
					id: 'generated-state',
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 10 },
					last_response: { images: stateImages }
				}
			});
		if (req.method() === 'POST') {
			const body = req.postDataJSON() as Record<string, unknown>;
			posts.push({ path, body });
			if (path.endsWith('/enhance-animation-v3-prompt'))
				return route.fulfill({
					json: {
						usage: { type: 'generations', generations: 0.05 },
						enhanced_prompt: 'Lift both open hands to shoulder height, palms forward'
					}
				});
			if (path.endsWith('/edit-images-v2')) {
				// Like PixelLab's measured drift: the edited character comes back 3 px higher in its cell.
				stateImages = await Promise.all(
					(body.edit_images as { image: { type: 'base64'; base64: string } }[]).map(
						async ({ image }) => {
							const source = await decodePngBytes(Buffer.from(image.base64, 'base64'));
							const raised = makeImg(source.w, source.h);
							raised.data.set(source.data.subarray(3 * source.w * 4));
							return {
								type: 'base64' as const,
								base64: Buffer.from(await encodePngBytes(raised)).toString('base64')
							};
						}
					)
				);
				return route.fulfill({ status: 202, json: { background_job_id: 'generated-state' } });
			}
			if (path.endsWith('/estimate-skeleton'))
				return route.fulfill({
					json: { keypoints, usage: { type: 'generations', generations: 0.1 } }
				});
			if (path.endsWith('/create-character-v3'))
				return route.fulfill({
					json: {
						character_id: 'managed-parity-fixture',
						usage: { type: 'generations', generations: 0.25 }
					}
				});
			if (path.endsWith('/animate-with-skeleton-v3')) {
				const id = `pose-${jobs.size}`;
				jobs.set(id, (body.keypoints as unknown[]).length);
				if (String(body.action).startsWith('Hold a still riding pose.'))
					ridingInputs.set(id, (body.first_frame as { base64: string }).base64);
				return route.fulfill({ json: { background_job_id: id } });
			}
		}
		const count = jobs.get(path.split('/').pop()!);
		if (count)
			return route.fulfill({
				json: {
					id: path.split('/').pop(),
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 2 },
					last_response: {
						images: Array.from({ length: count }, () => ({
							type: 'base64',
							base64: ridingInputs.get(path.split('/').pop()!) ?? base64
						}))
					}
				}
			});
		return route.abort();
	});
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page
		.getByLabel('Character ZIP', { exact: true })
		.setInputFiles({ name: 'hero.zip', mimeType: 'application/zip', buffer: Buffer.from(data) });
	await page
		.getByRole('dialog', { name: 'Import from file', exact: true })
		.getByRole('button', { name: 'Import character', exact: true })
		.click();
	await expect(page.locator('.project-btn')).toContainText('Rig parity fixture');
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	await expect(page.getByRole('button', { name: /^Set up.*0.35 gens$/ })).toBeEnabled();
	await expect(page.getByLabel('Existing appearance')).toHaveValue('red hair, blue coat and boots');
	await page.getByRole('button', { name: /^Set up.*0.35 gens$/ }).click();
	const connection = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await expect(connection).toContainText(
		'Connecting starts generation for Rig parity fixture · Standing.'
	);
	await expect(connection.getByRole('button', { name: /^Connect/ })).toContainText('0.35 gens');
	await page
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('test-only-not-a-real-key');
	await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(page.getByRole('dialog')).toContainText(
		'Ready. You can add equipment and moves fitted to this character.',
		{ timeout: 30_000 }
	);
	await page.getByRole('button', { name: 'Start dressing up' }).click();
	const read = () =>
		page.evaluate(
			async () =>
				new Promise<StoredProject>((resolve, reject) => {
					const r = indexedDB.open('pixeldoll');
					r.onerror = () => reject(r.error);
					r.onsuccess = () => {
						const db = r.result,
							q = db.transaction('projects').objectStore('projects').getAll();
						q.onsuccess = () => {
							db.close();
							resolve(
								q.result.find((r: StoredProject) => r.manifest?.name === 'Rig parity fixture')
							);
						};
						q.onerror = () => reject(q.error);
					};
				})
		);
	const before = await read();
	expect(before.character).toEqual({
		id: 'managed-parity-fixture',
		looks: 'red hair, blue coat and boots'
	});
	// The description new moves send changes for free, without a new registration; setup reuses its paid joint check.
	await page.locator('.project-btn').click();
	await page.getByRole('menuitem', { name: 'Set up character…', exact: true }).click();
	const setup = page.getByRole('dialog', { name: 'Set up character', exact: true });
	await expect(
		setup.getByRole('button', { name: /^Register with PixelLab.*0.25 gens$/ })
	).toBeEnabled();
	await expect(setup.getByRole('combobox', { name: 'Standing reference' })).toHaveCount(0);
	const appearance = setup.getByRole('textbox', { name: /Existing appearance/ });
	await expect(appearance).toHaveValue('red hair, blue coat and boots');
	await appearance.fill('bald, gray tunic, bare feet');
	const replaceLink = setup.getByRole('button', { name: 'Replace link', exact: true });
	await replaceLink.click();
	const linkEditor = page.getByRole('dialog', { name: 'PixelLab character link', exact: true });
	await expect(linkEditor.getByRole('button', { name: /^Register with PixelLab/ })).toHaveCount(0);
	await linkEditor.getByRole('button', { name: 'Back to Set up character', exact: true }).click();
	await expect(replaceLink).toBeFocused();
	await expect(appearance).toHaveValue('bald, gray tunic, bare feet');
	await setup.getByRole('button', { name: 'Save description', exact: true }).click();
	await expect(setup).toContainText('Description saved. New moves use it.');
	await expect(setup.getByRole('button', { name: 'Save description', exact: true })).toBeDisabled();
	expect((await read()).character).toEqual({
		id: 'managed-parity-fixture',
		looks: 'bald, gray tunic, bare feet'
	});
	// Setting up a rigged character again only reconnects it: no joint check, and every pose, anchor and skeleton stays.
	const rigged = await read(),
		checks = posts.filter((p) => p.path.endsWith('/estimate-skeleton')).length;
	await setup.getByRole('button', { name: /^Register with PixelLab.*0.25 gens$/ }).click();
	await expect(setup).toContainText(
		'Ready. You can add equipment and moves fitted to this character.',
		{ timeout: 30_000 }
	);
	await setup.getByRole('button', { name: 'Start dressing up' }).click();
	const reconnected = await read();
	expect(posts.filter((p) => p.path.endsWith('/estimate-skeleton'))).toHaveLength(checks);
	expect(posts.filter((p) => p.path.endsWith('/create-character-v3'))).toHaveLength(2);
	expect(posts.findLast((p) => p.path.endsWith('/create-character-v3'))!.body.description).toBe(
		'bald, gray tunic, bare feet'
	);
	expect(reconnected.manifest.rig).toEqual(rigged.manifest.rig);
	expect(reconnected.skeletons).toEqual(rigged.skeletons);
	expect(reconnected.rigQa).toEqual(rigged.rigQa);
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	const emptyCapture = creationPanel(page);
	const emptySources = emptyCapture.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	await expect(emptySources.getByRole('radio')).toHaveText(['Standing']);
	await expect(emptySources.getByRole('radio', { name: 'Standing', exact: true })).toBeChecked();
	// The description leads; left empty, the pose is saved as it is, free.
	await expect(emptyCapture.getByRole('textbox', { name: 'Describe the pose' })).toHaveValue('');
	await expect(page.getByText(/^Frame \d+ of \d+$/)).toHaveCount(0);
	await expect(
		emptyCapture.getByRole('button', { name: 'Create state', exact: true })
	).toBeEnabled();
	await page.getByRole('button', { name: /^Back to /, exact: false }).click();
	await expect(emptyCapture).toHaveCount(0);
	expect(before.manifest.rig.rest?.west?.keypoints).toHaveLength(18);
	expect(
		(before.rigQa as { clips: Record<string, { adherence: number | null }> }).clips['default/south']
			.adherence
	).toBeNull();
	await newItem(page, 'Main hand');
	const item = creationPanel(page, 'New item');
	await expect(
		item
			.getByRole('radiogroup', { name: 'Slot', exact: true })
			.getByRole('radio', { name: 'Main hand', exact: true })
	).toBeChecked();
	await item.getByRole('button', { name: /^Advanced/ }).click();
	// The import added room for moves (feet 4 px above a 64 px canvas edge: 64 -> 80), so held items pad to 112 px.
	expect(before.manifest.rig.cell).toEqual({ w: 80, h: 80 });
	await expect(item).toContainText('112 px canvas');
	await page.getByRole('button', { name: /^Back to / }).click();
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const move = creationPanel(page, 'New move');
	await move.getByRole('combobox', { name: 'Action', exact: true }).selectOption('idle');
	await move.getByRole('button', { name: /^Advanced/ }).click();
	await modelPicker(move).selectOption('skeleton-v3');
	// Item fitting is chosen after the body move is saved.
	await expect(move.locator('.model-trigger')).toHaveCount(1);
	await page.getByRole('button', { name: /^Generate / }).click();
	// Generating returns to Moves; the running move's progress opens its review when it is ready.
	await page
		.locator('[data-trail="moves.openRunning"], [data-trail="moves.openQueued"]')
		.first()
		.click();
	const review = page.getByRole('dialog', { name: 'Review move', exact: true });
	await review.getByRole('button', { name: 'Save move', exact: true }).click({ timeout: 45_000 });
	await expect(review).not.toBeVisible();
	// The list row follows the saved move without a reload: the summary is not a stale copy from before the save.
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect(
		page
			.locator('.cast-library .character-row')
			.filter({ hasText: 'Rig parity fixture' })
			.locator('.character-counts')
	).toHaveText('4 directions · 1 state · 1 move · 0 items');
	const after = await read(),
		idle = after.manifest.rig.animations.find((a) => a.id === 'idle')!;
	expect(after.manifest.items[0].layers[0].cells!.default).toEqual(
		before.manifest.items[0].layers[0].cells!.default
	);
	expect(Object.keys(before.manifest.items[0].layers[0].cells!.default)).toEqual([
		'south',
		'east',
		'north',
		'west'
	]);
	expect(after.manifest.rig.baseHash).not.toBe('sha256:');
	expect(idle.cells).toBe(4);
	expect(idle.itemDrawing).toBeUndefined();
	expect(Object.keys(idle.sources!)).toEqual(['south', 'east', 'north', 'west']);
	expect(
		Object.values(idle.sources!).every((s) => s.route === 'skeleton-v3' && s.measured?.length === 4)
	).toBe(true);
	expect(posts.filter((p) => p.path.endsWith('/estimate-skeleton'))).toHaveLength(1);
	const registration = posts.find((p) => p.path.endsWith('/create-character-v3'))!.body;
	expect(registration.view).toBe('side');
	expect(Object.keys(registration.direction_images as object).sort()).toEqual([
		'east',
		'north',
		'west'
	]);
	expect(registration.description).toBe('red hair, blue coat and boots');
	expect(posts.filter((p) => p.path.endsWith('/create-character-v3'))).toHaveLength(2);
	expect(posts.filter((p) => p.path.endsWith('/animate-with-skeleton-v3'))).toHaveLength(4);
	expect(
		posts
			.filter((p) => p.path.endsWith('/animate-with-skeleton-v3'))
			.every((p) => p.body.description === 'bald, gray tunic, bare feet')
	).toBe(true);
	expect(
		posts
			.filter((p) => p.path.endsWith('/animate-with-skeleton-v3'))
			.every((p) => p.body.view === 'side')
	).toBe(true);
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Rig parity fixture');
	const posted = posts.length;
	await equipmentMode(page, 'States');
	await expect(page.getByRole('combobox', { name: 'Source move' })).toHaveCount(0);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Idle', exact: true }).click();
	await page.evaluate(() => {
		const original = crypto.subtle.digest;
		let release!: () => void;
		const pending = new Promise<void>((resolve) => (release = resolve));
		crypto.subtle.digest = async function (...args: Parameters<SubtleCrypto['digest']>) {
			await pending;
			return original.apply(this, args);
		};
		(window as unknown as { releaseCapture: () => void }).releaseCapture = () => {
			crypto.subtle.digest = original;
			release();
		};
	});
	const createState = creationPanel(page);
	const idleWindow = await openClipTool(page, /^Create state from/);
	const captureTool = idleWindow.getByRole('button', { name: /^Create state from/ });
	// Back returns to the move's window, on the tool that opened New state.
	await page.getByRole('button', { name: 'Back to Idle', exact: true }).click();
	await expect(createState).toHaveCount(0);
	await expect(captureTool).toBeFocused();
	expect((await read()).manifest).toEqual(after.manifest);
	await captureTool.click();
	await expect(createState).toBeVisible();
	idle.frames[0].ms += 1;
	await page.evaluate(
		(record) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('pixeldoll');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result;
					const transaction = database.transaction('projects', 'readwrite');
					transaction.objectStore('projects').put(record, record.id);
					transaction.onabort = () => {
						database.close();
						reject(transaction.error);
					};
					transaction.oncomplete = () => {
						database.close();
						resolve();
					};
				};
			}),
		after
	);
	await createState.getByRole('button', { name: 'Create state', exact: true }).click();
	await expect(createState.getByText('The source changed.', { exact: false })).toBeVisible();
	await expect(
		createState.getByRole('button', { name: 'Create state', exact: true })
	).toBeDisabled();
	expect((await read()).manifest).toEqual(after.manifest);
	await createState.getByRole('button', { name: 'Reload source', exact: true }).click();
	await expect(
		createState.getByRole('button', { name: 'Create state', exact: true })
	).toBeEnabled();
	await page.keyboard.press('Escape');
	await expect(createState).toHaveCount(0);
	await captureTool.click();
	// The source bar under the stage and the Pose section show and step the same source frame.
	const sourceBar = page
		.getByRole('group', { name: 'Starting pose', exact: true })
		.filter({ has: page.getByRole('button', { name: 'Next frame', exact: true }) });
	const nextFrame = sourceBar.getByRole('button', { name: 'Next frame', exact: true });
	await expect(createState.getByRole('radio', { name: 'Idle', exact: true })).toBeChecked();
	const stateName = createState.getByRole('textbox', {
		name: 'State name (optional)',
		exact: true
	});
	await expect(stateName).toHaveValue('');
	await expect(stateName).toHaveAttribute('placeholder', 'Idle pose');
	await expect(nextFrame).toBeDisabled();
	await expect(sourceBar.getByText('Frame 4 of 4', { exact: true })).toBeVisible();
	await expect(createState.getByRole('radio', { name: 'Frame 4 of 4', exact: true })).toBeChecked();
	await sourceBar.getByRole('button', { name: 'Previous frame', exact: true }).click();
	await expect(sourceBar.getByText('Frame 3 of 4', { exact: true })).toBeVisible();
	await expect(createState.getByRole('radio', { name: 'Frame 3 of 4', exact: true })).toBeChecked();
	await expect(nextFrame).toBeEnabled();
	await createState.getByRole('button', { name: 'Idle, frame 3', exact: true }).click();
	await expect(createState.getByRole('radio', { name: 'Frame 3 of 4', exact: true })).toBeFocused();
	// The stage stays on that frame: New state never plays the Studio's preview.
	await expect(page.getByRole('button', { name: /^(Pause|Play)$/ })).toHaveCount(0);
	await page.locator('#world-stage').focus();
	await page.keyboard.press('2');
	await expect(page.locator('#world-stage')).not.toHaveClass(/\blive\b/);
	await expect(sourceBar.getByText('Frame 3 of 4', { exact: true })).toBeVisible();
	await expect(
		createState
			.locator('#creation-pose')
			.getByText('Leave this empty to save the starting pose as it is, free.', { exact: true })
	).toBeVisible();
	const createButton = createState.getByRole('button', { name: 'Create state', exact: true });
	await expect(createButton.locator('.creation-estimate')).toHaveText('· Free');
	await expect(createButton).toHaveAccessibleDescription(
		/Free\. Nothing is sent to PixelLab\..*Idle, frame 3.*Body only\. Your items are safe\./
	);
	await stateName.fill('Standing');
	await expect(createButton).toBeDisabled();
	await stateName.fill('Rest pose');
	try {
		await createButton.click();
		await expect(createState.getByRole('button', { name: 'Saving state…' })).toBeDisabled();
		// Leaving while it saves never prompts or cancels: the copy still lands in States.
		await page.keyboard.press('Escape');
		await expect(createState).toHaveCount(0);
	} finally {
		await page.evaluate(() =>
			(window as unknown as { releaseCapture: () => void }).releaseCapture()
		);
	}
	await expect(page.getByText('Captured state', { exact: true })).toBeVisible();
	await idleWindow.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(
		page.getByRole('tablist', { name: 'Customization panels', exact: true }).getByRole('tab', {
			name: 'States',
			exact: true
		})
	).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('.clip-trigger[data-variant="quiet"]')).toHaveAttribute(
		'value',
		'rest-pose'
	);
	const captured = await read();
	const body = captured.manifest.items.find(({ id }) => id === captured.manifest.rig.baseItem)!;
	const cells = body.layers[0].cells!;
	const chosenCell = idle.frames.at(-2)!.cell;
	expect(chosenCell).not.toBe(idle.frames.at(-1)!.cell);
	expect(captured.manifest.rig.animations.find(({ id }) => id === 'rest-pose')).toMatchObject({
		kind: 'state',
		cells: 1
	});
	for (const direction of ['south', 'east', 'north', 'west'] as const)
		expect(cells['rest-pose'][direction]).toEqual([cells.idle[direction]![chosenCell]]);
	const panel = page.getByRole('tabpanel', { name: 'States', exact: true });
	const addState = panel.getByRole('button', { name: 'New state…', exact: true });
	await expect(panel.locator('[data-trail="moves.addState"] + details')).toBeVisible();
	await addState.click();
	// A saved copy uses up the input: New state starts fresh, from Standing.
	const sources = createState.getByRole('radiogroup', { name: 'Starting pose', exact: true });
	await expect(sources.getByRole('radio')).toHaveText(['Standing', 'Idle', 'Rest pose']);
	const standing = sources.getByRole('radio', { name: 'Standing', exact: true });
	await expect(standing).toBeChecked();
	// Keyboard: End reaches the last source, Home returns to Standing, and Right picks Idle.
	await standing.focus();
	await page.keyboard.press('End');
	await expect(sources.getByRole('radio', { name: 'Rest pose', exact: true })).toBeFocused();
	await page.keyboard.press('Home');
	await expect(standing).toBeFocused();
	await page.keyboard.press('ArrowRight');
	const idleSource = sources.getByRole('radio', { name: 'Idle', exact: true });
	await expect(idleSource).toBeFocused();
	await expect(idleSource).toBeChecked();
	await expect(stateName).toHaveAttribute('placeholder', 'Idle pose');
	await expect(sourceBar.getByText('Frame 4 of 4', { exact: true })).toBeVisible();
	// An index link scrolls to its section and moves focus to its heading.
	await createState
		.getByRole('navigation', { name: 'Sections', exact: true })
		.getByRole('link', { name: 'Start from', exact: true })
		.click();
	await expect(createState.getByRole('heading', { name: 'Start from', exact: true })).toBeFocused();
	// Leaving keeps the input for this session: it is there again when New state reopens, not Standing.
	await sourceBar.getByRole('button', { name: 'Previous frame', exact: true }).click();
	await page.getByRole('button', { name: /^Back to /, exact: false }).click();
	await expect(createState).toHaveCount(0);
	await expect(addState).toBeFocused();
	await addState.click();
	await expect(idleSource).toBeChecked();
	await expect(createState.getByRole('radio', { name: 'Frame 3 of 4', exact: true })).toBeChecked();
	await expect(stateName).toHaveAttribute('placeholder', 'Idle pose');
	await page.keyboard.press('Escape');
	await expect(addState).toBeFocused();
	await equipmentMode(page, 'Moves');
	await expect(
		page
			.getByRole('tabpanel', { name: 'Moves', exact: true })
			.locator('[data-trail="moves.add"] + details')
	).toBeVisible();
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	const moveSheet = creationPanel(page, 'New move');
	// New move picks its start frame with the same source tiles and frame strip as New state, and the stage's source
	// bar steps the same frame.
	const startFrom = (name: string) =>
		moveSheet
			.getByRole('radiogroup', { name: 'Starting pose', exact: true })
			.getByRole('radio', { name, exact: true });
	const pickStart = (name: string) => startFrom(name).click();
	const startFrame = (frame: number) =>
		moveSheet.getByRole('radio', { name: `Frame ${frame} of 4`, exact: true });
	const startBar = page
		.getByRole('group', { name: 'Start from', exact: true })
		.filter({ has: page.getByRole('button', { name: 'Next frame', exact: true }) });
	const previousStartFrame = startBar.getByRole('button', { name: 'Previous frame', exact: true });
	await expect(startFrom('Standing')).toBeChecked();
	await pickStart('Idle');
	await expect(startFrame(4)).toBeChecked();
	await previousStartFrame.click();
	await previousStartFrame.click();
	await expect(startFrame(2)).toBeChecked();
	await expect(startBar.getByText('Frame 2 of 4', { exact: true })).toBeVisible();
	await expect(previousStartFrame).toBeFocused();
	// Reaching the first frame disables Previous, so focus moves to Next.
	await previousStartFrame.click();
	await expect(startBar.getByRole('button', { name: 'Next frame', exact: true })).toBeFocused();
	await page.getByRole('button', { name: /^Back to / }).click();
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'More actions for Rest pose', exact: true }).click();
	await page.getByRole('menuitem', { name: /^Move to Trash/ }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	// A higher-priority notice can take the toast; the history step is the durable signal that it moved to Trash.
	await expect(
		page.getByRole('button', { name: 'Undo Move Rest pose to Trash', exact: true })
	).toBeVisible();
	const remaining = await read();
	expect(remaining.manifest.rig.animations).toEqual(after.manifest.rig.animations);
	expect(posts).toHaveLength(posted);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await moveSheet.getByRole('combobox', { name: 'Action', exact: true }).selectOption('slash');
	await moveSheet.getByRole('button', { name: /^Advanced/ }).click();
	await modelPicker(moveSheet).selectOption('skeleton-v3');
	await pickStart('Idle');
	await startFrame(2).click();
	await expect(startBar.getByText('Frame 2 of 4', { exact: true })).toBeVisible();
	await moveSheet.getByRole('button', { name: /^Generate / }).click();
	const connect = page.getByRole('dialog', { name: 'Connect PixelLab' });
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('test-only-not-a-real-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await page
		.locator('[data-trail="moves.openRunning"], [data-trail="moves.openQueued"]')
		.first()
		.click();
	await expect(review).toBeVisible({ timeout: 45_000 });
	const pending = await read();
	expect(pending.manifest.rig.animations.some(({ id }) => id === 'slash')).toBe(false);
	expect(pending.moveReviews?.slash?.spec.startFrom).toMatchObject({ clip: 'idle', cell: 1 });
	await review.getByRole('button', { name: /^Regenerate/ }).click();
	await expect(startFrom('Idle')).toBeChecked();
	await expect(startFrame(2)).toBeChecked();
	await page.getByRole('button', { name: /^Back to / }).click();
	await equipmentMode(page, 'States');
	await addState.click();
	const newState = createState;
	// A paid edit starts from the chosen Move frame (kept from the last visit), not Standing.
	await expect(idleSource).toBeChecked();
	await expect(sourceBar.getByText('Frame 3 of 4', { exact: true })).toBeVisible();
	const instructions = newState.getByRole('textbox', { name: 'Describe the pose' });
	// Invalid instructions fail the local quote check. Clearing them should bring
	// back the free copy, not offer to retry an impossible quote.
	await instructions.fill('x'.repeat(2001));
	const retryPrice = newState.getByRole('button', { name: 'Try again', exact: true });
	await expect(retryPrice).toBeVisible();
	await instructions.clear();
	await expect(retryPrice).toHaveCount(0);
	await expect(
		newState
			.getByRole('button', { name: 'Create state', exact: true })
			.locator('.creation-estimate')
	).toHaveText('· Free');
	await expect(newState.getByRole('button', { name: 'Generate state', exact: true })).toHaveCount(
		0
	);
	// The Riding pose idea fills editable instructions and names the State for mounted riding.
	const ideas = newState.getByRole('group', { name: 'Pose ideas' });
	const ridingIdea = ideas.getByRole('button', { name: 'Riding', exact: true });
	await ridingIdea.click();
	await expect(instructions).toHaveValue(/^Hold a still riding pose\. Preserve the direction/);
	await expect(stateName).toHaveAttribute('placeholder', 'Riding');
	// Riding stays pressed through edits; pressing it again releases it and its suggested name.
	await instructions.press('End');
	await instructions.pressSequentially(' Hold a lance.');
	await expect(ridingIdea).toHaveAttribute('aria-pressed', 'true');
	await expect(stateName).toHaveAttribute('placeholder', 'Riding');
	await ridingIdea.click();
	await expect(instructions).toHaveValue(/Hold a lance\.$/);
	await expect(stateName).toHaveAttribute('placeholder', 'Hold a still riding pose');
	// The kept text is the user's own now, so the ideas step aside until the box is cleared.
	await expect(ideas).toHaveCount(0);
	await instructions.clear();
	// Other ideas only fill text: pressed and naming the State while the text is theirs, released by any edit.
	const armsCrossed = ideas.getByRole('button', { name: 'Arms crossed', exact: true });
	await armsCrossed.click();
	await expect(armsCrossed).toHaveAttribute('aria-pressed', 'true');
	await expect(stateName).toHaveAttribute('placeholder', 'Arms crossed');
	await instructions.press('End');
	await instructions.pressSequentially(' Smile.');
	await expect(stateName).toHaveAttribute('placeholder', 'Fold both arms across the chest');
	await stateName.fill('Ready stance');
	await instructions.fill('Raise both hands');
	// Enhance grounds the instructions in the chosen source frame, then Undo restores them.
	await newState.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(instructions).toHaveValue('Lift both open hands to shoulder height, palms forward');
	const enhanced = posts.filter(({ path }) => path.endsWith('/enhance-animation-v3-prompt'));
	expect(enhanced).toHaveLength(1);
	expect(enhanced[0].body).toMatchObject({
		action: 'Raise both hands',
		engine: 'v3',
		first_frame: { type: 'base64', format: 'png' }
	});
	expect(enhanced[0].body).not.toHaveProperty('last_frame');
	await newState.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(instructions).toHaveValue('Raise both hands');
	// With a reference, Enhance also sends it as the pose to move toward.
	const pose = makeImg(32, 32);
	for (let row = 4; row < 30; row++)
		for (let column = 10; column < 22; column++)
			pose.data.set([40, 90, 200, 255], (row * 32 + column) * 4);
	await newState.locator('input[type=file]').setInputFiles({
		name: 'pose.png',
		mimeType: 'image/png',
		buffer: Buffer.from(await encodePngBytes(pose))
	});
	await expect(newState.getByText('pose.png', { exact: true })).toBeVisible();
	// A reference alone still makes a paid pose, never the free copy.
	await instructions.clear();
	await expect(newState.getByRole('button', { name: 'Generate state', exact: true })).toBeVisible();
	await expect(newState.getByRole('button', { name: 'Create state', exact: true })).toHaveCount(0);
	await instructions.fill('Raise both hands');
	await newState.getByRole('button', { name: 'Enhance', exact: true }).click();
	await expect(instructions).toHaveValue('Lift both open hands to shoulder height, palms forward');
	const withReference = posts.filter(({ path }) => path.endsWith('/enhance-animation-v3-prompt'));
	expect(withReference).toHaveLength(2);
	const sent = withReference[1].body as {
		first_frame: { base64: string };
		last_frame: { type: string; format: string; base64: string };
	};
	expect(sent).toMatchObject({ action: 'Raise both hands', engine: 'v3' });
	expect(sent.last_frame).toMatchObject({ type: 'base64', format: 'png' });
	expect(await decodePngBytes(Buffer.from(sent.last_frame.base64, 'base64'))).toMatchObject({
		w: 32,
		h: 32
	});
	expect(sent.first_frame.base64).toBe(
		(enhanced[0].body as { first_frame: { base64: string } }).first_frame.base64
	);
	await newState.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(instructions).toHaveValue('Raise both hands');
	await newState.getByRole('button', { name: 'Remove reference', exact: true }).click();
	const statePosts = () =>
		posts.filter(
			({ path }) => path.endsWith('/edit-images-v2') || path.endsWith('/create-character-state')
		);
	// The price arrives by itself; the one Generate state button enables once it is shown.
	const generateState = newState.getByRole('button', { name: 'Generate state', exact: true });
	await expect(generateState).toBeEnabled();
	// A file decode can outlive the already displayed quote. The shortcut must wait for the replacement too.
	await page.evaluate(() => {
		const bitmap = window.createImageBitmap;
		let release!: () => void;
		const waiting = new Promise<void>((resolve) => (release = resolve));
		window.createImageBitmap = (async (...args: Parameters<typeof createImageBitmap>) => {
			if (args[0] instanceof File && args[0].name === 'replacement-pose.png') await waiting;
			return bitmap(...args);
		}) as typeof createImageBitmap;
		(window as Window & { releasePose?: () => void }).releasePose = () => {
			window.createImageBitmap = bitmap;
			release();
		};
	});
	try {
		await newState.locator('input[type=file]').setInputFiles({
			name: 'replacement-pose.png',
			mimeType: 'image/png',
			buffer: Buffer.from(await encodePngBytes(pose))
		});
		await expect(generateState).toBeDisabled();
		await instructions.press('Control+Enter');
		await expect(newState).toBeVisible();
		expect(statePosts()).toHaveLength(0);
	} finally {
		await page.evaluate(() => (window as Window & { releasePose?: () => void }).releasePose?.());
	}
	await expect(newState.getByText('replacement-pose.png', { exact: true })).toBeVisible();
	await newState.getByRole('button', { name: 'Remove reference', exact: true }).click();
	await expect(generateState).toBeEnabled();
	// Plain Enter in the name field does not approve a paid request.
	await stateName.press('Enter');
	await expect(newState.getByText('This state will be saved in PixelDoll only.')).toBeVisible();
	expect(statePosts()).toHaveLength(0);
	await generateState.click();
	// Like a Move, the State generates in the background: the sheet closes and the States list tracks it.
	await expect(newState).toBeHidden();
	const pendingRow = page
		.getByRole('tabpanel', { name: 'States', exact: true })
		.getByRole('button', { name: /^Ready stance/ });
	await expect(pendingRow).toContainText('Ready to review');
	// Like a saved State, the result waiting for review shows its view in the row.
	await expect
		.poll(() =>
			pendingRow.locator('.move-thumb canvas').evaluate((canvas: HTMLCanvasElement) =>
				canvas
					.getContext('2d')!
					.getImageData(0, 0, canvas.width, canvas.height)
					.data.some((value, index) => index % 4 === 3 && value > 0)
			)
		)
		.toBe(true);
	await pendingRow.click();
	const stateReview = page.getByRole('dialog', { name: 'Ready stance', exact: true });
	await expect(stateReview.getByText('Review Ready stance before saving.')).toBeVisible();
	expect(statePosts()).toHaveLength(1);
	expect(statePosts()[0]?.body).toMatchObject({
		method: 'edit_with_text',
		description: 'Raise both hands'
	});
	const attempt = await read();
	expect(attempt.manifest.rig.animations.some(({ id }) => id === 'ready-stance')).toBe(false);
	expect(Object.values(attempt.stateGenerations ?? {}).map(({ source }) => source)).toEqual([
		{ clip: 'idle', frame: 2 }
	]);
	await stateReview.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	await equipmentMode(page, 'States');
	await pendingRow.click();
	await expect(stateReview.getByText('Review Ready stance before saving.')).toBeVisible();
	// The source frame changing after generating (as Fix frames would) only warns: the paid State still lines up, so Save stays.
	const write = (record: StoredProject) =>
		page.evaluate(
			(stored) =>
				new Promise<void>((resolve, reject) => {
					const request = indexedDB.open('pixeldoll');
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const database = request.result;
						const transaction = database.transaction('projects', 'readwrite');
						transaction.objectStore('projects').put(stored, stored.id);
						transaction.onabort = () => {
							database.close();
							reject(transaction.error);
						};
						transaction.oncomplete = () => {
							database.close();
							resolve();
						};
					};
				}),
			record
		);
	const unchanged = await read(),
		edited = structuredClone(unchanged),
		editedIdle = edited.manifest.rig.animations.find(({ id }) => id === 'idle')!,
		editedSouth = edited.manifest.items.find(({ id }) => id === edited.manifest.rig.baseItem)!
			.layers[0].cells!.idle.south!,
		editedCell = editedIdle.frames[2].cell,
		redrawn = `sha256:${'e'.repeat(64)}` as const;
	// Every body frame of this fixture is one image, so the redrawn source frame is a copy of it under a new name.
	await page.evaluate(
		([from, to]) =>
			new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('pixeldoll');
				request.onerror = () => reject(request.error);
				request.onsuccess = () => {
					const database = request.result,
						blobs = database.transaction('blobs', 'readwrite').objectStore('blobs'),
						got = blobs.get(from);
					got.onsuccess = () => blobs.put(got.result, to);
					blobs.transaction.oncomplete = () => {
						database.close();
						resolve();
					};
					blobs.transaction.onabort = () => reject(blobs.transaction.error);
				};
			}),
		[editedSouth[editedCell]!.slice(7), redrawn.slice(7)]
	);
	editedSouth[editedCell] = redrawn;
	await write(edited);
	await reloadStudio(page);
	await equipmentMode(page, 'States');
	await pendingRow.click();
	await expect(
		stateReview.getByText('The frame this state started from changed after generating.', {
			exact: false
		})
	).toBeVisible();
	await expect(stateReview.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
	await stateReview.getByRole('button', { name: 'Close', exact: true }).click();
	await write(unchanged);
	await reloadStudio(page);
	await equipmentMode(page, 'States');
	await pendingRow.click();
	await expect(stateReview.getByText('Review Ready stance before saving.')).toBeVisible();
	// Grounding is offered on by default; turned off, Save keeps the returned placement.
	const ground = stateReview.getByRole('switch', { name: 'Align to source' });
	await expect(ground).toBeChecked();
	await ground.uncheck();
	await stateReview.getByRole('button', { name: 'Save', exact: true }).click();
	// With no PixelLab key connected now, the joints its price included are left to fit from Moves.
	await expect(
		page.getByText(/^The State was saved, but its joints could not be measured/)
	).toBeVisible();
	await expect(pendingRow.filter({ hasText: 'Ready to review' })).toHaveCount(0);
	await expect(page.locator('.clip-trigger[data-variant="quiet"]')).toHaveAttribute(
		'value',
		'ready-stance'
	);
	expect(
		(await read()).manifest.rig.animations.find(({ id }) => id === 'ready-stance')
	).toMatchObject({ kind: 'state', cells: 1 });
	// The built app has no module paths to import, so read the stored PNG bytes straight from IndexedDB.
	const saved = await read();
	const savedCells = saved.manifest.items.find(({ id }) => id === saved.manifest.rig.baseItem)!
		.layers[0].cells!;
	const sourceCell = saved.manifest.rig.animations.find(({ id }) => id === 'idle')!.frames[2].cell;
	const pngs = await page.evaluate(
		(keys) =>
			Promise.all(
				keys.map(
					(key) =>
						new Promise<number[]>((resolve, reject) => {
							const r = indexedDB.open('pixeldoll');
							r.onerror = () => reject(r.error);
							r.onsuccess = () => {
								const q = r.result.transaction('blobs').objectStore('blobs').get(key);
								q.onsuccess = async () => {
									r.result.close();
									resolve(Array.from(new Uint8Array(await (q.result as Blob).arrayBuffer())));
								};
							};
						})
				)
			),
		[savedCells.idle.south![sourceCell]!, savedCells['ready-stance'].south![0]!].map((hash) =>
			hash.slice(7)
		)
	);
	const bottoms = await Promise.all(
		pngs.map(async (bytes) => {
			const image = await decodePngBytes(Uint8Array.from(bytes));
			for (let y = image.h - 1; y >= 0; y--)
				for (let x = 0; x < image.w; x++) if (image.data[(y * image.w + x) * 4 + 3]) return y;
			return -1;
		})
	);
	expect(bottoms[1]).toBe(bottoms[0] - 3);
	expect(statePosts()).toHaveLength(1);
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'New move…', exact: true }).click();
	await moveSheet.getByRole('combobox', { name: 'Action', exact: true }).selectOption('cast');
	if (!(await startFrom('Standing').isVisible()))
		await moveSheet.getByRole('button', { name: /^Advanced/ }).click();
	await pickStart('Ready stance');
	const jointPosts = () => posts.filter(({ path }) => path.endsWith('/estimate-skeleton')).length;
	const beforeJointFit = jointPosts();
	await moveSheet.getByRole('button', { name: 'Connect PixelLab', exact: true }).click();
	await connect
		.getByLabel('Paste your Secret API key', { exact: true })
		.fill('test-only-not-a-real-key');
	await connect.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(startFrom('Ready stance')).toBeVisible();
	await expect(moveSheet.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await expect(moveSheet.getByText(/gens for starting joints/)).toBeVisible();
	await moveSheet.getByRole('button', { name: 'Check joint fitting cost' }).click();
	expect(jointPosts()).toBe(beforeJointFit);
	await moveSheet.getByRole('button', { name: /^Measure joints/ }).click();
	const saveJoints = moveSheet.getByRole('button', { name: 'Save joints', exact: true });
	await expect(saveJoints).toBeEnabled();
	const savedSource = async () =>
		(await read()).manifest.rig.animations.find(({ id }) => id === 'ready-stance')?.sources;
	expect(await savedSource()).toBeUndefined();
	await saveJoints.click();
	await expect.poll(async () => (await savedSource())?.south?.measured?.[0]?.length).toBe(18);
	await expect(moveSheet.getByRole('button', { name: /^Generate / })).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	await equipmentMode(page, 'States');
	await addState.click();
	await expect(standing).toBeChecked();
	await ridingIdea.click();
	await expect(newState.getByText('Skeleton V3', { exact: true })).toBeVisible();
	const beforeRide = posts.length;
	await newState.getByRole('button', { name: 'Generate state', exact: true }).click();
	const ridingRow = panel.getByRole('button', { name: 'Riding Ready to review', exact: true });
	await ridingRow.click();
	const ridingReview = page.getByRole('dialog', { name: 'Riding', exact: true });
	await expect(ridingReview.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
	const ridingPosts = posts.slice(beforeRide);
	expect(ridingPosts).toHaveLength(4);
	for (const { path, body } of ridingPosts) {
		expect(path).toBe('/v2/animate-with-skeleton-v3');
		expect(body.keypoints).toHaveLength(3);
		expect(body.no_background).toBe(true);
	}
	await ridingReview.getByRole('button', { name: 'Save', exact: true }).click();
	await expect
		.poll(async () => (await read()).manifest.rig.anchors?.hip?.riding?.south?.length)
		.toBe(1);
	expect((await read()).manifest.rig.animations.find(({ id }) => id === 'riding')).toMatchObject({
		kind: 'state',
		cells: 1,
		source: { endpoint: '/animate-with-skeleton-v3' }
	});
	expect(errors).toEqual([]);
});

test('a managed State reloads its child without another submission', async ({
	page,
	context
}, info) => {
	const parent = 'managed-state-parent';
	const child = 'managed-state-child';
	const job = 'managed-state-job';
	const posts: unknown[] = [];
	const postPaths: string[] = [];
	const pageErrors: string[] = [];
	const directions = ['south', 'east', 'north', 'west'];
	let images: Record<string, number[]>;
	const marker = [17, 231, 93, 255];
	const markerOffset = (32 * 64 + 32) * 4;
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (route.request().method() === 'POST') postPaths.push(path);
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (path.endsWith('/create-character-state')) {
			posts.push(route.request().postDataJSON());
			return route.fulfill({ status: 202, json: { background_job_id: job, character_id: child } });
		}
		if (path.endsWith(`/background-jobs/${job}`))
			return route.fulfill({
				json: {
					id: job,
					status: 'completed',
					created_at: '',
					last_response: { character_id: child },
					usage: { type: 'generations', generations: 10 }
				}
			});
		const id = path.split('/').pop()!;
		if (id === parent || id === child)
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					size: { width: 64, height: 64 },
					directions: directions.length,
					rotation_urls: Object.fromEntries(
						directions.map((direction) => [
							direction,
							`https://api.pixellab.ai/qa-state-rotations/${id}/${direction}`
						])
					)
				}
			});
		if (path.startsWith('/qa-state-rotations/') && images[id]) {
			let bytes = Uint8Array.from(images[id]);
			if (path.startsWith(`/qa-state-rotations/${child}/`)) {
				const image = await decodePngBytes(bytes);
				expect(Array.from(image.data.slice(markerOffset, markerOffset + 4))).not.toEqual(marker);
				image.data.set(marker, markerOffset);
				bytes = Uint8Array.from(await encodePngBytes(image));
			}
			return route.fulfill({
				headers: { 'access-control-allow-origin': '*' },
				contentType: 'image/png',
				body: Buffer.from(bytes)
			});
		}
		return route.abort();
	});
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	await openStudio(
		page,
		info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!
	);
	const result = await page.evaluate(
		async ({ parent, directions }) => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts';
			const studio = await import(statePath),
				db = await import(dbPath);
			const projectId = await studio.copyDemo();
			const record: StoredProject = await db.get('projects', projectId);
			record.character = { id: parent, looks: 'Demo test fixture' };
			// Characters saved without an export id load with a default one; the freshness checks must not call that a change.
			delete record.manifest.exportId;
			await db.put('projects', projectId, record);
			const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem)!;
			const cells = base.layers[0].cells!.default;
			return {
				projectId,
				images: Object.fromEntries(
					await Promise.all(
						directions.map(async (direction) => {
							const hash = cells[direction as keyof typeof cells]?.[0] ?? cells.east?.[0];
							if (!hash) throw new Error(`Missing Standing fixture for ${direction}`);
							const blob: Blob = await db.getBlob(hash.slice(7));
							return [direction, Array.from(new Uint8Array(await blob.arrayBuffer()))];
						})
					)
				)
			};
		},
		{ parent, directions }
	);
	images = result.images;
	await equipmentMode(page, 'States');
	const addState = page.getByRole('button', { name: 'New state…', exact: true });
	await addState.click();
	const dialog = creationPanel(page);
	const panel = dialog;
	// A built-in move's name the character lacks is accepted and kept as the label, under an id the Idle move never uses.
	await panel.getByRole('textbox', { name: 'State name (optional)', exact: true }).fill('Idle');
	await expect(
		panel.getByRole('textbox', { name: 'State name (optional)', exact: true })
	).toHaveAttribute('aria-invalid', 'false');
	await panel.getByRole('textbox', { name: 'Describe the pose' }).fill('Hold a potion');
	const generate = panel.getByRole('button', { name: 'Generate state', exact: true });
	await expect(generate).toBeEnabled();
	expect(posts).toHaveLength(0);
	await generate.click();
	await expect(dialog).toBeHidden();
	const row = page
		.getByRole('tabpanel', { name: 'States', exact: true })
		.getByRole('button', { name: /^Idle/ });
	await row.click();
	const reviewSheet = page.getByRole('dialog', { name: 'Idle', exact: true });
	const review = reviewSheet.getByText('Review Idle before saving.');
	await expect(review).toBeVisible();
	expect(posts).toEqual([
		expect.objectContaining({ character_id: parent, edit_description: 'Hold a potion' })
	]);
	// Activity and failure notices name the job after the State, not its internal id.
	const labels = await page.evaluate(async () => {
		const queuePath = '/src/lib/pixellab/queue.ts';
		const { queue } = await import(queuePath);
		return queue
			.snapshot()
			.jobs.filter(({ tag }: { tag: string }) => tag === 'studio-state')
			.map(({ label }: { label: string }) => label);
	});
	expect(labels).toEqual(['Idle']);
	const postsBeforeReload = postPaths.slice();
	await reviewSheet.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	await equipmentMode(page, 'States');
	await row.click();
	await expect(review).toBeVisible();
	await reviewSheet.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('State saved', { exact: true })).toBeVisible();
	const stored = await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = await import(dbPath);
		const record: StoredProject = await db.get('projects', projectId);
		const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem)!;
		const hash = base.layers[0].cells!.state_idle.south![0]!;
		const blob: Blob = await db.getBlob(hash.slice(7));
		return {
			child: record.managedStates?.state_idle,
			clip: record.manifest.rig.animations.find(({ id }) => id === 'state_idle'),
			image: Array.from(new Uint8Array(await blob.arrayBuffer()))
		};
	}, result.projectId);
	const image = await decodePngBytes(Uint8Array.from(stored.image));
	expect(stored.child).toBe(child);
	expect(stored.clip).toMatchObject({ name: 'Idle', kind: 'state' });
	expect(Array.from(image.data.slice(markerOffset, markerOffset + 4))).toEqual(marker);
	expect(postPaths).toEqual(postsBeforeReload);
	expect(pageErrors).toEqual([]);
});

test('a paid State review keeps its usable facings and names missing, undownloaded and canceled ones', async ({
	page,
	context
}, info) => {
	const parent = 'partial-state-parent';
	const child = 'partial-state-child';
	const job = 'partial-state-job';
	const requests: string[] = [];
	const pageErrors: string[] = [];
	const directions = ['south', 'east', 'north', 'west'];
	let images: Record<string, number[]> = {};
	// The east download fails until it is released; north never comes back.
	let eastDownloads = false;
	// The saved State's joint checks wait until its saved notice was seen, then fail.
	let releaseJoints!: () => void;
	const jointsReleased = new Promise<void>((resolve) => (releaseJoints = resolve));
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const path = new URL(route.request().url()).pathname;
		requests.push(`${route.request().method()} ${path}`);
		if (path.endsWith('/estimate-skeleton')) {
			await jointsReleased;
			return route.abort();
		}
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		if (path.endsWith('/create-character-state'))
			return route.fulfill({ status: 202, json: { background_job_id: job, character_id: child } });
		if (path.endsWith(`/background-jobs/${job}`))
			return route.fulfill({
				json: {
					id: job,
					status: 'completed',
					created_at: '',
					last_response: { character_id: child },
					usage: { type: 'generations', generations: 10 }
				}
			});
		const id = path.split('/').pop()!;
		if (id === parent || id === child)
			return route.fulfill({
				json: {
					id,
					status: 'completed',
					size: { width: 64, height: 64 },
					directions: directions.length,
					rotation_urls: Object.fromEntries(
						directions.map((direction) => [
							direction,
							id === child && direction === 'north'
								? null
								: `https://api.pixellab.ai/qa-state-rotations/${id}/${direction}`
						])
					)
				}
			});
		if (path.startsWith('/qa-state-rotations/') && images[id]) {
			if (path === `/qa-state-rotations/${child}/east` && !eastDownloads) return route.abort();
			return route.fulfill({
				headers: { 'access-control-allow-origin': '*' },
				contentType: 'image/png',
				body: Buffer.from(Uint8Array.from(images[id]))
			});
		}
		return route.abort();
	});
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	await openStudio(
		page,
		info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!
	);
	const result = await page.evaluate(
		async ({ parent, directions }) => {
			const statePath = '/src/studio/state.svelte.ts',
				dbPath = '/src/lib/store/db.ts';
			const studio = await import(statePath),
				db = await import(dbPath);
			const projectId = await studio.copyDemo();
			const record: StoredProject = await db.get('projects', projectId);
			record.character = { id: parent, looks: 'Demo test fixture' };
			delete record.manifest.exportId;
			await db.put('projects', projectId, record);
			const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem)!;
			const cells = base.layers[0].cells!.default;
			return {
				projectId,
				images: Object.fromEntries(
					await Promise.all(
						directions.map(async (direction) => {
							const hash = cells[direction as keyof typeof cells]?.[0] ?? cells.east?.[0];
							if (!hash) throw new Error(`Missing Standing fixture for ${direction}`);
							const blob: Blob = await db.getBlob(hash.slice(7));
							return [direction, Array.from(new Uint8Array(await blob.arrayBuffer()))];
						})
					)
				)
			};
		},
		{ parent, directions }
	);
	images = result.images;
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'New state…', exact: true }).click();
	const dialog = creationPanel(page);
	await dialog.getByRole('textbox', { name: 'State name (optional)', exact: true }).fill('Potion');
	await dialog.getByRole('textbox', { name: 'Describe the pose' }).fill('Hold a potion');
	const generate = dialog.getByRole('button', { name: 'Generate state', exact: true });
	await expect(generate).toBeEnabled();
	await generate.click();
	await expect(dialog).toBeHidden();
	const states = page.getByRole('tabpanel', { name: 'States', exact: true });
	await states.getByRole('button', { name: /^Potion/ }).click();
	const review = page.getByRole('dialog', { name: 'Potion', exact: true });
	await expect(review.getByText('Review Potion before saving.')).toBeVisible();
	const tryAgain = review.getByRole('button', { name: 'Try again', exact: true });
	const saveWithout = review.getByRole('button', { name: 'Save without them', exact: true });
	// North came back empty; east may still download, so the free Try again leads and saving says what it gives up.
	await expect(review.getByText(/^No usable view came back facing North\./)).toBeVisible();
	await expect(
		review.getByText(/^The view facing East could not be downloaded\. Try again first/)
	).toBeVisible();
	await expect(tryAgain).toHaveAttribute('data-variant', 'primary');
	await expect(saveWithout).toHaveAttribute('data-variant', 'outline');
	await expect(saveWithout).toBeEnabled();
	const submitted = requests.filter((request) => request.startsWith('POST')).length;
	expect(submitted).toBe(1);
	const beforeRetry = requests.length;
	eastDownloads = true;
	await tryAgain.click();
	await expect(review.getByText(/could not be downloaded/)).toHaveCount(0);
	await expect(review.getByText(/^No usable view came back facing North\./)).toBeVisible();
	const save = review.getByRole('button', { name: 'Save', exact: true });
	await expect(save).toHaveAttribute('data-variant', 'primary');
	// Reading again cannot bring back a blank view, so Try again leaves once every download succeeded.
	await expect(tryAgain).toHaveCount(0);
	// Try again only reads the paid result again.
	expect(requests.slice(beforeRetry).length).toBeGreaterThan(0);
	expect(requests.slice(beforeRetry).every((request) => request.startsWith('GET '))).toBe(true);
	await save.click();
	await expect(page.getByText('State saved', { exact: true })).toBeVisible();
	// Its price included measuring its joints, which runs once it is saved; a failed check is never resent.
	const jointChecks = () => requests.filter((request) => request.endsWith('/estimate-skeleton'));
	await expect.poll(() => jointChecks().length).toBeGreaterThan(0);
	releaseJoints();
	await expect(
		page.getByText(/^The State was saved, but its joints could not be measured/)
	).toBeVisible();
	const saved = await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = await import(dbPath);
		const record: StoredProject = await db.get('projects', projectId);
		const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem)!;
		// The saved State is the last move added.
		const id = record.manifest.rig.animations.at(-1)?.id;
		return { id, views: id ? Object.keys(base.layers[0].cells![id]).sort() : null };
	}, result.projectId);
	// The demo draws west as a mirror of east, so only the drawn facings are stored; north stays without art.
	expect(saved).toEqual({ id: expect.stringContaining('potion'), views: ['east', 'south'] });
	// A batch canceled before it was made is named apart, and saving says those views will not be made.
	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts',
			projectPath = '/src/lib/store/project.ts',
			sourcePath = '/src/studio/stateGenerationSource.ts';
		const db = await import(dbPath),
			{ loadProject } = await import(projectPath),
			{ stateGenerationSource } = await import(sourcePath);
		const { rec, project } = await loadProject(projectId);
		const frame = { clip: 'default', frame: 0 };
		const source = stateGenerationSource(project, frame)!;
		const [kept, canceled] = source.views.map(({ direction }: { direction: string }) => direction);
		const base = rec.manifest.items.find(
			({ id }: { id: string }) => id === rec.manifest.rig.baseItem
		)!;
		const sha = base.layers[0].cells!.default[kept]![0]!.slice(7);
		const token = 'canceled-state-attempt';
		const endpoint = '/edit-image-pro-flash';
		rec.stateGenerations = {
			...rec.stateGenerations,
			[token]: {
				token,
				id: 'wave',
				description: 'Wave',
				source: frame,
				sourceVersion: source.version,
				plan: {
					endpoint,
					method: 'text',
					cellSize: { width: 64, height: 64 },
					batches: [
						{ transport: 'cells', facingIds: [kept] },
						{ transport: 'cells', facingIds: [canceled] }
					],
					cost: { kind: 'fixed', minGenerations: 2, maxGenerations: 2 }
				}
			}
		};
		await db.put('projects', projectId, rec);
		for (const [index, state] of (['done', 'canceled'] as const).entries())
			await db.put('jobs', `canceled-state-${index}`, {
				id: `canceled-state-${index}`,
				label: 'Wave',
				tag: 'studio-state',
				activityScope: `state:${token}:${index}`,
				method: 'POST',
				endpoint,
				params: {},
				inputs: [],
				requestHash: `canceled-state-hash-${index}`,
				state,
				attempts: 1,
				nextAt: 0,
				createdAt: Date.now(),
				finishedAt: Date.now(),
				jobs:
					state === 'done'
						? [
								{
									id: `canceled-state-job-${index}`,
									status: 'completed',
									done: true,
									results: [{ label: '0', sha }]
								}
							]
						: [],
				gens: state === 'done' ? 1 : 0,
				usd: 0
			});
	}, result.projectId);
	await reloadStudio(page);
	await equipmentMode(page, 'States');
	await expect(states.getByRole('button', { name: /^Wave/ })).toContainText('Ready to review');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: /^Activity/ }).click();
	const pending = page
		.getByRole('dialog', { name: 'Activity', exact: true })
		.getByRole('region', { name: 'Pending work' });
	await expect(pending).toContainText('Ready to review');
	await pending.getByRole('button', { name: /^Open State · Wave/ }).click();
	const canceledReview = page.getByRole('dialog', { name: 'Wave', exact: true });
	await expect(canceledReview.getByText('Review Wave before saving.')).toBeVisible();
	await expect(
		canceledReview.getByText(/^The view facing \S+ was canceled before it was made\./)
	).toBeVisible();
	await expect(canceledReview.getByText(/^No usable view came back/)).toHaveCount(0);
	await expect(canceledReview.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(
		0
	);
	// On a phone the footer note takes its own row instead of being squeezed beside the buttons.
	await page.setViewportSize({ width: 390, height: 844 });
	const footerNote = canceledReview.locator('.state-footer > p');
	await expect.poll(async () => (await footerNote.boundingBox())?.width ?? 0).toBeGreaterThan(200);
	const saveCanceled = canceledReview.getByRole('button', {
		name: 'Save without them',
		exact: true
	});
	await expect(saveCanceled).toHaveAttribute('data-variant', 'primary');
	await saveCanceled.click();
	await expect(canceledReview).toBeHidden();
	await expect(states.getByText('Ready to review')).toHaveCount(0);
	expect(
		requests.filter(
			(request) => request.startsWith('POST') && !request.endsWith('/estimate-skeleton')
		).length
	).toBe(submitted);
	// One check per usable facing (south and east), each failed and not resent.
	expect(jointChecks()).toHaveLength(2);
	expect(pageErrors).toEqual([]);
});

test('a State interrupted after its first batch sends only the unqueued views after a new quote', async ({
	page,
	context
}, info) => {
	type Image = { type: 'base64'; base64: string };
	const posts: { path: string; image: Image }[] = [];
	const results = new Map<string, Image>();
	const pageErrors: string[] = [];
	const markerOffset = (32 * 64 + 32) * 4;
	const markerOf = (index: number) => [233, 17 + index * 40, 151, 255];
	let releaseFirst = false;
	let trial = false;
	let firstPolled!: () => void;
	const polled = new Promise<void>((resolve) => (firstPolled = resolve));
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('dialog', (dialog) => dialog.accept());
	await context.route('https://api.pixellab.ai/**', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (path.endsWith('/balance'))
			return route.fulfill({
				json: trial
					? {
							credits: { type: 'usd', usd: 2 },
							subscription: { type: 'generations', status: 'trial', generations: 0, total: 40 }
						}
					: {
							credits: { type: 'usd', usd: 0 },
							subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
						}
			});
		if (path.endsWith('/pro-flash/capabilities'))
			return route.fulfill({
				json: {
					operations: { edit: { edit_methods: ['text'], sizes: [{ width: 64, height: 64 }] } }
				}
			});
		if (path.endsWith('/pro-flash/cost')) return route.fulfill({ json: { total: 3 } });
		if (request.method() === 'POST') {
			const body = request.postDataJSON() as { image: Image };
			const index = posts.length;
			posts.push({ path, image: body.image });
			if (!path.endsWith('/edit-image-pro-flash')) return route.abort();
			const image = await decodePngBytes(Buffer.from(body.image.base64, 'base64'));
			image.data.set(markerOf(index), markerOffset);
			const base64 = Buffer.from(await encodePngBytes(image)).toString('base64');
			results.set(`flash-job-${index}`, { type: 'base64', base64 });
			return route.fulfill({ status: 202, json: { background_job_id: `flash-job-${index}` } });
		}
		const job = path.split('/background-jobs/')[1];
		const result = job && results.get(job);
		if (result) {
			if (job === 'flash-job-0' && !releaseFirst) {
				firstPolled();
				return route.fulfill({ json: { id: job, status: 'processing', created_at: '' } });
			}
			return route.fulfill({
				json: {
					id: job,
					status: 'completed',
					created_at: '',
					usage: { type: 'generations', generations: 3 },
					last_response: { images: [result] }
				}
			});
		}
		return route.abort();
	});
	await page.addInitScript(() =>
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key')
	);
	await openStudio(
		page,
		info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!
	);
	const projectId = await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		return (await import(statePath)).copyDemo();
	});
	const stored = () =>
		page.evaluate(async (projectId) => {
			const dbPath = '/src/lib/store/db.ts';
			const db = await import(dbPath);
			const record: StoredProject = await db.get('projects', projectId);
			const jobs: { activityScope?: string; state: string }[] = await db.all('jobs');
			const [attempt] = Object.values(record.stateGenerations ?? {});
			const token = attempt?.token;
			return {
				attempt,
				jobs: jobs.filter(
					({ activityScope }) => token && activityScope?.startsWith(`state:${token}:`)
				)
			};
		}, projectId);
	const flashPosts = () => posts.filter(({ path }) => path.endsWith('/edit-image-pro-flash'));
	await equipmentMode(page, 'States');
	const addState = page.getByRole('button', { name: 'New state…', exact: true });
	await addState.click();
	const dialog = creationPanel(page);
	const panel = dialog;
	await panel
		.getByRole('textbox', { name: 'State name (optional)', exact: true })
		.fill('Torch ready');
	await panel.getByRole('textbox', { name: 'Describe the pose' }).fill('Hold a torch');
	// The open list quotes every model; the closed field keeps only the chosen name, and the footer shows the same price.
	await panel.getByRole('button', { name: /^Advanced/ }).click();
	const model = modelPicker(panel);
	await model.open();
	const listed = model.menu.locator('[value="pro-flash"]');
	// Every price includes measuring the saved State's joints.
	await expect(listed).toHaveAccessibleName(/^Clean pose edits, Pro Flash, ~[\d.]+ gens$/);
	const price = (await listed.locator('.row-price').textContent())!;
	// Exact and estimated prices share one unit, and the cheapest choice for this draft is marked.
	await expect(model.menu.locator('[value="pixen"]')).toHaveAccessibleName(
		/^Rough pose drafts, Pixen, ~?[\d.]+ gens?, Lowest cost$/
	);
	await listed.click();
	await expect(model).toHaveAttribute('value', 'pro-flash');
	await expect(model).toContainText('Clean pose edits');
	await expect(model).toContainText('Pro Flash');
	const generate = panel.getByRole('button', { name: 'Generate state', exact: true });
	await expect(generate).toBeEnabled();
	const estimate = generate.locator('.creation-estimate');
	await expect(estimate).toBeVisible();
	await expect(estimate).toHaveText(`· ${price}`);
	await generate.click();
	await polled;
	expect(flashPosts()).toHaveLength(1);
	const row = page
		.getByRole('tabpanel', { name: 'States', exact: true })
		.getByRole('button', { name: /^Torch ready/ });
	await expect(row).toContainText('Generating state…');
	// Nothing waits on it: another State can be started while this one runs.
	await addState.click();
	await expect(panel.getByRole('textbox', { name: 'Describe the pose' })).toHaveValue('');
	await page.getByRole('button', { name: /^Back to /, exact: false }).click();
	const interrupted = await stored();
	const batches = interrupted.attempt!.plan.batches.length;
	expect(batches).toBeGreaterThan(1);
	expect(interrupted.attempt!.continuation?.unqueued).toEqual(
		Array.from({ length: batches - 1 }, (_, index) => index + 1)
	);
	// Two more States were saved: one whose tab closed before any batch was sent, so it has no views to keep, and one
	// whose first batch finished with a picture this device no longer has.
	await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts',
			hashPath = '/src/lib/image/hash.ts';
		const db = await import(dbPath),
			{ sha256 } = await import(hashPath);
		const interrupted: StoredProject = await db.get('projects', projectId);
		const [{ token: running }] = Object.values(interrupted.stateGenerations!);
		const [job] = (await db.all('jobs')).filter(
			({ activityScope }: { activityScope?: string }) => activityScope === `state:${running}:0`
		);
		for (const [token, id, sent] of [
			['never-sent-state', 'shield-up', 0],
			['lost-view-state', 'bow-drawn', 1]
		] as const) {
			const credential = await sha256(`${token}:${localStorage.getItem('pixellabApiKey')}`);
			if (sent)
				await db.put('jobs', token, {
					...job,
					id: token,
					activityScope: `state:${token}:0`,
					requestHash: token,
					state: 'done',
					jobs: [
						{
							...job.jobs[0],
							id: token,
							done: true,
							status: 'completed',
							results: [{ label: '0', sha: token }]
						}
					]
				});
			await db.update('projects', projectId, (record: StoredProject) => {
				const attempt = record.stateGenerations![running];
				const unsent = structuredClone(attempt);
				Object.assign(unsent, { token, id });
				delete unsent.measureJoints;
				Object.assign(unsent.continuation!, {
					credential,
					unqueued: attempt.plan.batches.map((_, index) => index).slice(sent)
				});
				record.stateGenerations![token] = unsent;
				return record;
			});
		}
	}, projectId);
	// The tab closes while batch 0 runs: later batches stay durably unqueued, batch 0 resumes polling.
	// The account is a Trial with only USD credits left when the user comes back.
	trial = true;
	await reloadStudio(page);
	releaseFirst = true;
	await expect
		.poll(async () => (await stored()).jobs.map(({ state }) => state), { timeout: 30_000 })
		.toEqual(['done']);
	await equipmentMode(page, 'States');
	const usdFunding =
		'PixelLab may use USD credits if your generation allowance cannot cover this request.';
	// Both ways to buy the views never sent name their price and the possible USD charge on the button itself.
	async function expectRemainingQuote(review: Locator, views: number) {
		await review.getByRole('button', { name: 'Check remaining cost', exact: true }).click();
		const generate = review.getByRole('button', { name: 'Generate remaining views', exact: true });
		await expect(generate).toBeEnabled();
		await expect(review.getByText(usdFunding)).toBeVisible();
		await expect(generate).toHaveAccessibleDescription(
			new RegExp(`\\b${views * 3} gens\\b.*${usdFunding.replaceAll('.', '\\.')}`)
		);
	}
	for (const [name, left, notice] of [
		[
			'Shield up',
			batches,
			'You can finish the views that were never sent. Completed views will be kept.'
		],
		// The paid view that cannot be read is named, and it never keeps the unsent ones from being bought.
		[
			'Bow drawn',
			batches - 1,
			/^No usable view came back facing \w+\. You can still finish the views that were never sent\.$/
		]
	] as const) {
		const unsent = page.getByRole('dialog', { name, exact: true });
		await page
			.getByRole('tabpanel', { name: 'States', exact: true })
			.getByRole('button', { name: new RegExp(`^${name}`) })
			.click();
		await expectRemainingQuote(unsent, left);
		await expect(unsent.getByText(notice)).toBeVisible();
		await expect(
			unsent.getByText(`Views kept: 0. Views to generate: ${left}.`, { exact: true })
		).toBeVisible();
		await unsent.getByRole('button', { name: 'Discard', exact: true }).click();
		await unsent.getByRole('button', { name: 'Confirm discard', exact: true }).click();
		await expect(unsent).toBeHidden();
	}
	expect(flashPosts()).toHaveLength(1);
	// The finished batch is a free review; the views never sent are a separately priced choice from it.
	await expect(row).toContainText('Ready to review');
	await row.click();
	const review = page.getByRole('dialog', { name: 'Torch ready', exact: true });
	await expect(review.getByText('Review Torch ready before saving.')).toBeVisible();
	await expect(review.getByText(/was not made yet/)).toBeVisible();
	await expect(
		review.getByRole('button', { name: 'Save without them', exact: true })
	).toBeVisible();
	await expectRemainingQuote(review, batches - 1);
	await expect(
		review.getByText(`Views kept: 1. Views to generate: ${batches - 1}.`, { exact: true })
	).toBeVisible();
	expect(flashPosts()).toHaveLength(1);
	await review.getByRole('button', { name: 'Generate remaining views', exact: true }).click();
	// The remaining views also send in the background: the sheet closes at once and the row reopens the result.
	await review.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(review).toBeHidden();
	await expect(row).toContainText('Ready to review');
	await row.click();
	await expect(review.getByText('Review Torch ready before saving.')).toBeVisible();
	expect(flashPosts()).toHaveLength(batches);
	expect(new Set(flashPosts().map(({ image }) => image.base64)).size).toBe(batches);
	await review.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('State saved', { exact: true })).toBeVisible();
	const saved = await page.evaluate(async (projectId) => {
		const dbPath = '/src/lib/store/db.ts';
		const db = await import(dbPath);
		const record: StoredProject = await db.get('projects', projectId);
		const base = record.manifest.items.find(({ id }) => id === record.manifest.rig.baseItem)!;
		return {
			attempts: record.stateGenerations ?? {},
			views: await Promise.all(
				Object.values(base.layers[0].cells!['torch-ready']).map(async (hashes) => {
					const blob: Blob = await db.getBlob(hashes![0]!.slice(7));
					return Array.from(new Uint8Array(await blob.arrayBuffer()));
				})
			)
		};
	}, projectId);
	expect(saved.attempts).toEqual({});
	expect(saved.views).toHaveLength(batches);
	const sent = await Promise.all(
		flashPosts().map(async ({ image }) => decodePngBytes(Buffer.from(image.base64, 'base64')))
	);
	const matched = await Promise.all(
		saved.views.map(async (bytes) => {
			const view = await decodePngBytes(Uint8Array.from(bytes));
			const marker = Array.from(view.data.slice(markerOffset, markerOffset + 4));
			const index = sent.findIndex((input) =>
				input.data.every(
					(value, offset) =>
						(offset >= markerOffset && offset < markerOffset + 4) || value === view.data[offset]
				)
			);
			expect(marker).toEqual(markerOf(index));
			return index;
		})
	);
	expect([...matched].sort((a, b) => a - b)).toEqual(
		Array.from({ length: batches }, (_, index) => index)
	);
	expect(posts).toEqual(flashPosts());
	expect(pageErrors).toEqual([]);
});

test('a stopped move blocks deleting only its own character and opens from the block', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (route) => route.abort());
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts',
			dbPath = '/src/lib/store/db.ts',
			createPath = '/src/studio/create.ts';
		const studio = await import(statePath),
			db = await import(dbPath),
			create = await import(createPath);
		const pendingProject = await studio.copyDemo();
		await studio.renameProject('Pending hero');
		// A second character, named after it. A saved copy's ID comes from its body, which this one shares with the demo's
		// copy, so it gets a body hash of its own.
		const { manifest, images } = studio.store.project;
		const other = structuredClone(manifest);
		other.rig.baseHash = 'sha256:' + 'c'.repeat(64);
		const otherId = await create.saveCopy({ manifest: other, images }, 'Pending hero copy');
		await studio.refreshProjects();
		await studio.openProject(otherId);
		await db.put('projects', 'studio-move', {
			id: 'studio-move',
			projectId: pendingProject,
			spec: { id: 'walk', frames: 8, items: [], seed: 1 },
			status: 'failed',
			error: 'Offline fixture: walk did not finish.'
		});
	});
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Pending hero copy');
	const deletion = page.getByRole('alertdialog');
	const remove = async () => {
		await page.locator('.project-btn').click();
		await currentCharacterAction(page, 'Move to Trash…');
	};
	// Another character's stopped move waits for its own review and does not lock this one.
	await remove();
	await deletion.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(deletion).toBeHidden();
	await expect(page.locator('.project-btn')).not.toContainText('Pending hero copy');
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const studio = await import(statePath);
		await studio.openProject(
			studio.store.projects.find((project: { name: string }) => project.name === 'Pending hero').id
		);
	});
	await expect(page.locator('.project-btn')).toContainText('Pending hero');
	await remove();
	await expect(deletion.getByRole('button', { name: 'Move to Trash', exact: true })).toBeDisabled();
	await deletion.getByRole('button', { name: 'View pending work' }).click();
	const move = page.getByRole('dialog', { name: 'New move' });
	await expect(move.getByText('Offline fixture: walk did not finish.')).toBeVisible();
	// Discarding the stopped move is what unlocks deleting its character.
	await move.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(move).toBeHidden();
	await remove();
	await deletion.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(deletion).toBeHidden();
	await expect(page.locator('.project-btn')).not.toContainText('Pending hero');
});

test('deleting a disposable character preserves another character’s pending review', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	const devURL = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await openStudio(page, devURL);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const result = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		await s.copyDemo();
		s.gens.push({
			draft: {
				rigId: 'another-character',
				spec: {
					id: 'keep-review',
					name: 'Keep',
					slot: 'head',
					prompt: 'hat',
					key: 'green',
					anims: [],
					dirs: []
				},
				calls: [],
				keySwitched: false,
				log: []
			},
			input: { name: 'Keep', slot: 'head', prompt: 'hat' },
			phase: 'review',
			status: 'Review'
		});
		s.store.results['keep-review'] = { cells: [], qa: null, g1: new Map(), preview: null };
		await s.removeProject();
		return {
			resultKept: !!s.store.results['keep-review'],
			draftKept: s.gens.some(
				(g: { draft: { spec: { id: string } } }) => g.draft.spec.id === 'keep-review'
			)
		};
	});
	expect(result).toEqual({ resultKept: true, draftKept: true });
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
});

test('equipping an accepted item while opening its project survives reload', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const name = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		await s.copyDemo();
		const hat = s.store.project.manifest.items.find((i: { slot: string }) => i.slot === 'head');
		if (s.doc.items.head === hat.id) s.wear(hat.id);
		await s.flushSave();
		// Keep it calls this path after saving an accepted item's frames.
		await s.openProject(s.doc.id, { wear: hat.id });
		return hat.name as string;
	});
	await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await reloadStudio(page);
	await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
});

test('startup decodes the character it opens once: its thumbnail waits for the open', async ({
	page,
	context
}, info) => {
	await context.route('https://*.pixellab.ai/**', (r) => r.abort());
	// Every cell a load decodes is hashed, so hashing counts decoding work.
	await context.addInitScript(() => {
		const digest = crypto.subtle.digest.bind(crypto.subtle),
			w = window as unknown as { digests: number };
		w.digests = 0;
		crypto.subtle.digest = (...args: Parameters<SubtleCrypto['digest']>) => {
			w.digests++;
			return digest(...args);
		};
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	// Read the count only once startup work has settled, so a thumbnail decoding late cannot escape it.
	const settled = () =>
		page.evaluate(async () => {
			const w = window as unknown as { digests: number },
				before = w.digests;
			await new Promise((resolve) => setTimeout(resolve, 1000));
			return w.digests === before;
		});
	await expect.poll(settled, { timeout: 30_000 }).toBe(true);
	const { startup, reopen, build } = await page.evaluate(async () => {
		const w = window as unknown as { digests: number },
			paths = ['/src/lib/dress/project.ts', '/src/lib/compose/fixture.ts', '/src/lib/assets.ts'],
			[{ openSource }, { loadFixture }, { assetUrl }] = await Promise.all(
				paths.map((path) => import(path))
			);
		const startup = w.digests;
		await openSource('fixture:s2'); // the demo is built once, so opening it again decodes nothing
		const reopen = w.digests - startup,
			before = w.digests;
		await loadFixture(
			async (p: string) =>
				new Uint8Array(await (await fetch(assetUrl(`fixtures/s2/${p}`))).arrayBuffer())
		);
		return { startup, reopen, build: w.digests - before };
	});
	expect(build).toBeGreaterThan(0);
	expect(startup).toBeLessThan(2 * build);
	expect(reopen).toBe(0);
});

test('a delayed earlier character load cannot replace the last selected character', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const id = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		return (await s.copyDemo()) as string;
	});
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route('**/fixtures/s2/fixture.json', async (route) => {
		await held;
		await route.continue();
	});
	const requested = page.waitForRequest('**/fixtures/s2/fixture.json', { timeout: 10_000 });
	// The demo's files are downloaded once per page: a fresh page has not, so its demo open waits on the held file.
	await reloadStudio(page);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		(window as unknown as { auditOpen: Promise<void> }).auditOpen = s.openProject('fixture:s2');
	});
	await requested;
	try {
		await page.evaluate(async (id) => {
			const path = '/src/studio/state.svelte.ts',
				s = await import(path);
			await s.openProject(id);
		}, id);
	} finally {
		release();
	}
	await page.evaluate(
		async () => await (window as unknown as { auditOpen: Promise<void> }).auditOpen
	);
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.studio.project'))).toBe(id);
});

test('rename display names and export IDs without changing saved keys or calling PixelLab', async ({
	page,
	context
}, info) => {
	let requests = 0;
	await context.route('https://api.pixellab.ai/**', (route) => {
		requests++;
		return route.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((project) => project.name === 'browser-selftests')!.use.baseURL!
	);
	const target = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			studio = await import(path);
		await studio.copyDemo();
		const item = studio.store.project.manifest.items.find(
			(entry: { slot: string }) => entry.slot === 'head'
		);
		return { projectId: studio.doc.id, id: item.id, name: item.name, prompt: item.prompt };
	});
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Rename…');
	const rename = async (title: string, name: string, alias: string) => {
		const dialog = page.getByRole('dialog', { name: title, exact: true });
		await dialog.getByRole('textbox', { name: 'Display name' }).fill(name);
		const summary = dialog.locator('summary');
		const chevron = summary.locator('svg');
		await expect(chevron).toHaveCSS('transform', 'none');
		await summary.click();
		await expect(chevron).toHaveCSS('transform', 'matrix(0, 1, -1, 0, 0, 0)');
		await summary.press('Space');
		await expect(chevron).toHaveCSS('transform', 'none');
		await summary.press('Space');
		const id = dialog.getByRole('textbox', { name: 'Export ID' });
		await id.fill('aux');
		await expect(id).toHaveAttribute('aria-invalid', 'true');
		await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
		await id.fill(alias);
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	};
	await rename('Rename character', '旅人', 'travel_hero');
	await expect(page.locator('.project-btn')).toContainText('旅人');
	await equipmentGroup(page, 'Head');
	await page.getByRole('button', { name: `More options for ${target.name}`, exact: true }).click();
	await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
	await rename('Rename item', 'Travel cap', 'travel_cap');
	await equipmentMode(page, 'Outfits');
	await page.getByRole('button', { name: 'More actions for Adventurer', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
	await rename('Rename outfit', 'Knight', 'knight_set');
	await expect(page.locator('.outfits')).toContainText('Knight');
	await equipmentMode(page, 'States');
	await page.getByRole('button', { name: 'More actions for Standing', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
	const standing = page.getByRole('dialog', { name: 'Rename move', exact: true });
	await standing.locator('summary').click();
	// Games start from the standing move, so its export ID stays fixed.
	await expect(standing.getByRole('textbox', { name: 'Export ID' })).toHaveAttribute('readonly');
	await standing.getByRole('button', { name: 'Close', exact: true }).click();
	await equipmentMode(page, 'Moves');
	await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
	await rename('Rename move', 'Stroll', 'stroll');
	await expect(page.locator('.move-list')).toContainText('Stroll');
	// A rename is one history step.
	await expect(page.locator('.header-undo')).toHaveAccessibleName('Undo Rename move');
	await page.locator('.header-undo').click();
	await expect(page.locator('.move-list')).not.toContainText('Stroll');
	await expect(page.locator('.header-redo')).toHaveAccessibleName('Redo Rename move');
	await page.locator('.header-redo').click();
	await expect(page.locator('.move-list')).toContainText('Stroll');
	// Paid item requests confirm against the saved rig's JSON: a rename must leave both identical.
	expect(
		await page.evaluate(async (projectId) => {
			const dbPath = '/src/lib/store/db.ts',
				statePath = '/src/studio/state.svelte.ts',
				db = await import(dbPath),
				studio = await import(statePath);
			const { manifest } = await db.get('projects', projectId);
			return JSON.stringify(studio.store.project.manifest.rig) === JSON.stringify(manifest.rig);
		}, target.projectId)
	).toBe(true);
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('旅人');
	await equipmentMode(page, 'Moves');
	await expect(page.locator('.move-list')).toContainText('Stroll');
	const saved = await page.evaluate(async ({ projectId, id }) => {
		const path = '/src/lib/store/db.ts',
			db = await import(path),
			statePath = '/src/studio/state.svelte.ts',
			studio = await import(statePath);
		const { manifest } = await db.get('projects', projectId);
		return {
			alias: manifest.exportId,
			item: manifest.items.find((entry: { id: string }) => entry.id === id),
			move: manifest.rig.animations.find((entry: { id: string }) => entry.id === 'walk'),
			outfits: studio.store.project.manifest.presets.map((outfit: { id: string; name: string }) => [
				outfit.id,
				outfit.name
			])
		};
	}, target);
	expect(saved).toMatchObject({
		alias: 'travel_hero',
		item: { id: target.id, name: 'Travel cap', exportId: 'travel_cap', prompt: target.prompt },
		move: { id: 'walk', name: 'Stroll', exportId: 'stroll' }
	});
	expect(saved.outfits).toContainEqual(['knight_set', 'Knight']);
	expect(requests).toBe(0);
});

test('rename storage failures leave the name visible and retryable', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		await s.copyDemo();
	});
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Rename…');
	const dialog = page.getByRole('dialog', { name: 'Rename character', exact: true });
	// The saved record goes away while Rename is open (another tab deleted it).
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const dbPath = '/src/lib/store/db.ts',
			db = await import(dbPath);
		await db.del('projects', s.doc.id);
	});
	await dialog.getByRole('textbox', { name: 'Display name', exact: true }).fill('Keep this name');
	const arrival = await watchArrival(page, 'Report');
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(dialog.getByRole('alert')).toContainText(
		'This saved character is no longer available.'
	);
	// Report sets its own pointer events, and still ignores a press meant for what the notice covers.
	expect(await arrival.evaluate(({ answers }) => answers)).toBe(false);
	const report = dialog.getByRole('button', { name: /^Report/ });
	await expect.poll(async () => controlAt(page, await pointOf(report))).toMatch(/^Report/);
	await expect(dialog.getByRole('textbox', { name: 'Display name', exact: true })).toHaveValue(
		'Keep this name'
	);
	await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
	// The edited name asks before it is dropped.
	await dialog.getByRole('button', { name: 'Close', exact: true }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard changes?', exact: true })
		.getByRole('button', { name: 'Discard', exact: true })
		.click();
});

test('item deletion finishing during navigation cannot reopen the old character', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		await s.copyDemo();
	});
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route('**/fixtures/s2/fixture.json', async (route) => {
		await held;
		await route.continue();
	});
	const requested = page.waitForRequest('**/fixtures/s2/fixture.json', { timeout: 10_000 });
	// The demo's files are downloaded once per page: a fresh page has not, so its demo open waits on the held file.
	await reloadStudio(page);
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const testWindow = window as unknown as { deleting: Promise<void>; navigating: Promise<void> };
		const item = s.store.project.manifest.items.find((i: { slot: string }) => i.slot !== 'body');
		testWindow.deleting = s.removeItem(item.id);
		testWindow.navigating = s.openProject('fixture:s2');
	});
	await requested;
	try {
		await page.evaluate(
			async () => await (window as unknown as { deleting: Promise<void> }).deleting
		);
	} finally {
		release();
	}
	await page.evaluate(
		async () => await (window as unknown as { navigating: Promise<void> }).navigating
	);
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
	expect(await page.evaluate(() => localStorage.getItem('pixeldoll.studio.project'))).toBe(
		'fixture:s2'
	);
});

test('storage failures before paid work surface errors and release the move runner', async ({
	page,
	context
}, info) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', (r) => {
		requests.push(r.request().method());
		return r.abort();
	});
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const result = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const i18nPath = '/src/lib/i18n.ts';
		const { displayError } = await import(i18nPath);
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (String(key).startsWith('studio-create:') || key === 'studio-move')
				throw new DOMException('Test storage quota exceeded', 'QuotaExceededError');
			return put.call(this, value, key);
		};
		try {
			const firstCreate = s.startCreate({
				description: 'test body',
				name: 'Storage fixture',
				seed: 1,
				size: 48,
				directions: [{ id: 'south' }]
			});
			await s.startCreate({
				description: 'duplicate body',
				name: 'Duplicate request',
				seed: 2,
				size: 48,
				directions: [{ id: 'south' }]
			});
			await firstCreate;
			await s.startMove(s.doc.id, { id: 'first', action: 'cast', frames: 8, items: [], seed: 1 });
			const firstError = displayError(s.moving.error);
			await s.startMove(s.doc.id, { id: 'second', action: 'cast', frames: 8, items: [], seed: 2 });
			return {
				creates: s.creates.map((run: (typeof s.creates)[number]) => ({
					name: run.spec.name,
					error: displayError(run.error)
				})),
				firstError,
				secondError: displayError(s.moving.error),
				secondId: s.moving.spec.id
			};
		} finally {
			IDBObjectStore.prototype.put = put;
		}
	});
	expect(result.creates).toEqual([
		{ name: 'Storage fixture', error: expect.stringContaining('Test storage quota exceeded') },
		{ name: 'Duplicate request', error: expect.stringContaining('Test storage quota exceeded') }
	]);
	expect(result.firstError).toContain('Test storage quota exceeded');
	expect(result.secondError).toContain('Test storage quota exceeded');
	expect(result.secondId).toBe('second');
	expect(requests).toEqual([]);
});

test('accepted appearance warnings remain visible with clean or removed frame QA and dollar source costs', async ({
	page,
	context
}, info) => {
	await context.route('https://api.pixellab.ai/**', (r) => r.abort());
	await openStudio(
		page,
		info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!
	);
	await expect(page.locator('.world-actors').first()).toBeVisible();
	const id = await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		await s.copyDemo();
		const it = s.store.project.manifest.items.find((x: { slot: string }) => x.slot !== 'body');
		it.designWarnings = [
			'D1 keyframe rest/south/0: gray smudges',
			'G2 keyframe rest/south/0: changed pixels'
		];
		it.qa = {
			minKeyKept: 1,
			maxKeyOutside: 0,
			minAreaRatio: 1,
			maxAreaCV: 0,
			maxPaletteDist: 0,
			clipPx: 0,
			status: 'pass',
			rerolls: 0,
			cells: {},
			clips: {}
		};
		it.provenance = [
			{
				endpoint: '/test',
				params: {},
				seed: 1,
				requestHash: 'sha256:test',
				createdAt: new Date().toISOString(),
				produced: [],
				usage: { generations: 10, usd: 0.08 }
			}
		];
		s.store.project = {
			...s.store.project,
			manifest: {
				...s.store.project.manifest,
				items: s.store.project.manifest.items.map((x: { id: string }) =>
					x.id === it.id ? { ...it } : x
				)
			}
		};
		s.ui.selected = it.id;
		s.doc.rev++;
		return it.id;
	});
	const pane = await selectedItemDetails(page);
	await expect(pane.locator('.window-status')).toContainText('Accepted');
	await openItemSection(pane, 'Quality');
	await expect(pane.getByText('Accepted design warnings', { exact: true })).toBeVisible();
	await expect(pane.getByText('The design has gray smudges', { exact: true })).toBeVisible();
	await expect(
		pane.getByText('Some body pixels were changed by the model', { exact: true })
	).toBeVisible();
	await openItemSection(pane, 'About');
	await expect(pane.getByText('10 gens · $0.080 · 1 call', { exact: true })).toBeVisible();
	await page.evaluate(async (id) => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const it = { ...s.store.project.manifest.items.find((x: { id: string }) => x.id === id) };
		delete it.qa;
		s.store.project = {
			...s.store.project,
			manifest: {
				...s.store.project.manifest,
				items: s.store.project.manifest.items.map((x: { id: string }) => (x.id === id ? it : x))
			}
		};
		s.doc.rev++;
	}, id);
	await expect(pane.locator('.window-status')).toContainText('Accepted');
	await expect(pane.getByText('The design has gray smudges', { exact: true })).toBeVisible();
	await pane.getByRole('button', { name: 'Close', exact: true }).click();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts';
		const { doc, ui } = await import(path);
		ui.details = doc.id;
		ui.sheet = 'details';
	});
	const character = page.locator('dialog.character-window[open]');
	await openItemSection(character, 'Cost');
	await expect(
		character.locator('.kv').getByText('$0.14 · 10 gens', { exact: true })
	).toBeVisible();
	await expect(
		character.getByText(/Generation value estimated at Tier 1 list rates/)
	).toBeVisible();
	await character.getByRole('button', { name: /^Cost estimate/ }).click();
	const estimate = page.getByRole('dialog', { name: 'Cost estimate', exact: true });
	await estimate.locator('details.details > summary').click();
	const recorded = estimate.locator('.line').filter({ hasText: 'Recorded usage' });
	await expect(recorded).toContainText('$0.14');
	await expect(recorded).toContainText('10 gens');
	await expect(recorded).toContainText('Generation value estimated at Tier 1 list rates');
});

// Character loading across several saved characters. Each copy of the demo is tinted, so every character has its own pixels
// and frame hashes and cannot borrow another's decoded frames. Runs on the dev server, which serves the app's modules.
test('every character loads its frames once across switching, menus and updates, and thumbnails never blank', async ({
	page,
	context
}, info) => {
	test.setTimeout(180_000);
	await context.route('https://*.pixellab.ai/**', (r) => r.abort());
	await context.addInitScript(() => {
		const w = window as unknown as {
			frameReads: Record<string, number>;
			recordReads: number;
			digests: number;
			blank: string[];
			sampling: boolean;
		};
		w.frameReads = {};
		w.recordReads = 0;
		w.digests = 0;
		const decoding = window as unknown as { decodes: number };
		decoding.decodes = 0;
		window.DecompressionStream = new Proxy(DecompressionStream, {
			construct(target, args, newTarget) {
				decoding.decodes++;
				return Reflect.construct(target, args, newTarget);
			}
		});
		window.createImageBitmap = new Proxy(createImageBitmap, {
			apply(target, receiver, args) {
				decoding.decodes++;
				return Reflect.apply(target, receiver, args);
			}
		});
		w.blank = [];
		w.sampling = false;
		const get = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey) {
			if (this.name === 'blobs') w.frameReads[String(key)] = (w.frameReads[String(key)] ?? 0) + 1;
			else if (this.name === 'projects' && String(key).startsWith('rig-')) w.recordReads++;
			return get.call(this, key);
		};
		const digest = crypto.subtle.digest.bind(crypto.subtle);
		crypto.subtle.digest = (...args: Parameters<SubtleCrypto['digest']>) => {
			if (new Error().stack?.includes('cellHash')) w.digests++;
			return digest(...args);
		};
		// Every animation frame, while sampling: any shown thumbnail with no visible pixel is a blink.
		const sample = () => {
			if (w.sampling)
				for (const c of document.querySelectorAll<HTMLCanvasElement>(
					'.character-thumbnail canvas'
				)) {
					if (!c.checkVisibility()) continue;
					const g = c.getContext('2d')!;
					const pixels = g.getImageData(0, 0, c.width, c.height).data;
					let visible = false;
					for (let alpha = 3; alpha < pixels.length; alpha += 4)
						if (pixels[alpha]) {
							visible = true;
							break;
						}
					if (!visible)
						w.blank.push(
							c.closest('button')?.getAttribute('aria-label') ??
								c.closest('button')?.querySelector('strong')?.textContent ??
								c.outerHTML
						);
				}
			requestAnimationFrame(sample);
		};
		requestAnimationFrame(sample);
	});
	const devURL = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	const stats = () =>
		page.evaluate(() => {
			const w = window as unknown as {
				frameReads: Record<string, number>;
				recordReads: number;
				digests: number;
				blank: string[];
			};
			const counts = Object.values(w.frameReads);
			return {
				frames: counts.length,
				reads: counts.reduce((a, b) => a + b, 0),
				maxPerFrame: Math.max(0, ...counts),
				decodes: (window as unknown as { decodes: number }).decodes,
				records: w.recordReads,
				digests: w.digests,
				blank: [...w.blank]
			};
		});
	const settled = async () => {
		await expect(page.locator('.customize-action')).toBeEnabled({ timeout: 30_000 });
		await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
		await expect
			.poll(
				() =>
					page.evaluate(async () => {
						const w = window as unknown as { digests: number; recordReads: number },
							before = w.digests + w.recordReads;
						await new Promise((resolve) => setTimeout(resolve, 600));
						return w.digests + w.recordReads === before;
					}),
				{ timeout: 30_000 }
			)
			.toBe(true);
	};
	const seed = (names: string[], tint: number) =>
		page.evaluate(
			async ({ names, tint }) => {
				const load = (path: string) => import(/* @vite-ignore */ path);
				const [{ openSource }, { saveImportedCharacter }, { cellHash }] = await Promise.all([
					load('/src/lib/dress/project.ts'),
					load('/src/lib/store/import.ts'),
					load('/src/lib/rig/rig.ts')
				]);
				const { project } = await openSource('fixture:s2');
				for (const [k, name] of names.entries()) {
					const shift = (tint + k) * 37,
						images = new Map(),
						renamed = new Map<string, string>();
					for (const [hash, im] of project.images as Map<
						string,
						{ w: number; h: number; data: Uint8ClampedArray }
					>) {
						const data = im.data.slice();
						for (let i = 0; i < data.length; i += 4)
							if (data[i + 3]) data[i + 2] = (data[i + 2] + shift) % 256;
						const tinted = { w: im.w, h: im.h, data },
							h = await cellHash(tinted);
						renamed.set(hash, h);
						images.set(h, tinted);
					}
					let json = JSON.stringify(project.manifest);
					for (const [from, to] of renamed) json = json.split(from).join(to);
					await saveImportedCharacter(
						{ project: { manifest: JSON.parse(json), images }, extra: {}, warnings: [] },
						name
					);
				}
			},
			{ names, tint }
		);
	const rows = page.locator('.character-row');
	const thumbOf = (name: string) =>
		page
			.locator('.character-row', { hasText: name })
			.locator('canvas')
			.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
	const idOf = (name: string) =>
		page.evaluate(async (name) => {
			const { all } = await import(/* @vite-ignore */ String('/src/lib/store/db.ts'));
			return ((await all('projects')) as { id: string; manifest?: { name: string } }[]).find(
				(r) => r.manifest?.name === name
			)!.id;
		}, name);
	const selectedName = () => page.locator('.selected-name-text').textContent();

	await page.goto(devURL);
	await settled();
	await seed(['Hero 1', 'Hero 2', 'Hero 3', 'Hero 4'], 1);
	// A fresh page: nothing decoded yet, as after a reload.
	await page.reload();
	await settled();
	const characters = 4 + DEMO_COUNT;
	await expect(rows).toHaveCount(characters);
	// First visits, with the name menu open once: each frame may be read once here. A character's first open also splits
	// its body into shirt and shorts and saves that once; its next open checks the saved split once more. So go round twice.
	for (let i = 0; i < 2 * characters; i++) {
		await page.getByRole('button', { name: 'Next character', exact: true }).click();
		await settled();
	}
	await page.locator('.selected-name').click();
	await expect(page.locator('#project-menu .character-thumbnail canvas')).toHaveCount(characters);
	await expect(page.locator('#project-menu .character-thumbnail canvas').first()).toHaveCSS(
		'object-fit',
		'contain'
	);
	await page.keyboard.press('Escape');
	await settled();
	const warm = await stats();
	expect(warm.decodes).toBeGreaterThan(0);
	expect(warm.maxPerFrame).toBe(1); // no frame was read twice, even while thumbnails and opens overlapped
	expect(warm.blank).toEqual([]);

	// Every way of switching, back and forth, with the menu opened between: nothing is read or decoded again, and no
	// thumbnail blinks.
	await page.evaluate(() => ((window as unknown as { sampling: boolean }).sampling = true));
	const opens: string[] = [];
	const step = async (how: () => Promise<void>) => {
		await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
		const before = await selectedName();
		await how();
		await expect.poll(selectedName).not.toBe(before);
		await expect(page.locator('.customize-action')).toBeEnabled();
		await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
		opens.push((await selectedName())!);
	};
	for (let i = 0; i < 6; i++)
		await step(() => page.getByRole('button', { name: 'Next character', exact: true }).click());
	for (let i = 0; i < 3; i++)
		await step(() => page.getByRole('button', { name: 'Previous character', exact: true }).click());
	const navigations: [number, { metaKey?: boolean; ctrlKey?: boolean }][] = [
		[200, { metaKey: true }],
		[-200, { ctrlKey: true }],
		[200, { metaKey: true }]
	];
	for (const [delta, init] of navigations) {
		// The middle step really holds Control, so its Ctrl wheel is not mistaken for a trackpad pinch.
		if (init.ctrlKey) await page.keyboard.down('Control');
		await step(() =>
			page.evaluate(
				({ deltaY, init }) => {
					window.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true, ...init }));
				},
				{ deltaY: delta, init }
			)
		);
		if (init.ctrlKey) await page.keyboard.up('Control');
	}
	for (const name of ['Hero 2', 'Adventurer', 'Hero 4', 'Hero 1'])
		if ((await selectedName()) !== name) await step(() => rows.filter({ hasText: name }).click());
	for (const name of ['Hero 3', 'Hero 2']) {
		await page.locator('.selected-name').click();
		await step(() =>
			page.locator('#project-menu').getByRole('menuitemradio', { name, exact: true }).click()
		);
		await page.keyboard.press('Escape');
	}
	await settled();
	const switched = await stats();
	expect(switched.blank).toEqual([]);
	expect(switched.reads).toBe(warm.reads); // no frame read again
	expect(switched.digests).toBe(warm.digests);
	expect(switched.decodes).toBe(warm.decodes);
	expect(switched.records - warm.records).toBeLessThanOrEqual(opens.length); // only each open's small record

	// Another tab saves a different outfit for a character not selected: the next listing redraws its thumbnail, from
	// frames already decoded.
	const target = (await selectedName()) === 'Hero 4' ? 'Hero 1' : 'Hero 4';
	const before = await thumbOf(target);
	await page.evaluate(
		async (id) => {
			const { openSource, saveDress } = await import(
				/* @vite-ignore */ String('/src/lib/dress/project.ts')
			);
			const { project } = await openSource(id);
			await saveDress(id, project.manifest, { items: {}, variants: {} });
		},
		await idOf(target)
	);
	await page.locator('.selected-name').click();
	await page.keyboard.press('Escape');
	await expect.poll(() => thumbOf(target)).not.toBe(before);
	await settled();
	const updated = await stats();
	expect(updated.reads).toBe(warm.reads);
	expect(updated.decodes).toBe(warm.decodes);
	expect(updated.blank).toEqual([]);
	const previousArtwork = await thumbOf(target);
	const replacement = `Updated ${target}`;
	await seed([replacement], 12);
	await page.evaluate(
		async ({ id, replacement, name }) => {
			const { all, updateCharacter, deleteCharacter } = await import(
				/* @vite-ignore */ String('/src/lib/store/db.ts')
			);
			const source = (await all('projects')).find(
				(record: { manifest?: { name: string } }) => record.manifest?.name === replacement
			);
			if (!source) throw new Error('Replacement artwork was not saved');
			await updateCharacter(id, new Map(), (record: typeof source) => {
				if (!record) throw new Error('Character to update was not saved');
				return {
					...record,
					manifest: { ...source.manifest, name },
					savedAt: new Date().toISOString()
				};
			});
			await deleteCharacter(source.id);
		},
		{ id: await idOf(target), replacement, name: target }
	);
	await page.locator('.selected-name').click();
	await page.keyboard.press('Escape');
	await expect.poll(() => thumbOf(target)).not.toBe(previousArtwork);
	await settled();
	const replaced = await stats();
	expect(replaced.reads).toBeGreaterThan(updated.reads);
	expect(replaced.decodes).toBeGreaterThan(updated.decodes);
	expect(replaced.maxPerFrame).toBe(1);
	expect(replaced.blank).toEqual([]);
	await step(() => rows.filter({ hasText: target }).click());
	await settled();
	const reopened = await stats();
	expect(reopened.reads).toBe(replaced.reads);
	expect(reopened.decodes).toBe(replaced.decodes);

	// A deleted character leaves the list; a newly imported one loads each of its frames once.
	await page.evaluate(
		async (id) => {
			const { deleteCharacter } = await import(/* @vite-ignore */ String('/src/lib/store/db.ts'));
			await deleteCharacter(id);
		},
		await idOf('Hero 3')
	);
	await seed(['Hero 5'], 9);
	await page.locator('.selected-name').click();
	await page.keyboard.press('Escape');
	await expect(rows).toHaveCount(characters);
	await expect(rows.filter({ hasText: 'Hero 3' })).toHaveCount(0);
	await step(() => rows.filter({ hasText: 'Hero 5' }).click());
	await expect(page.locator('.selected-name-text')).toHaveText('Hero 5');
	await settled();
	const imported = await stats();
	expect(imported.frames).toBeGreaterThan(updated.frames);
	expect(imported.maxPerFrame).toBe(1);
	// Only the new character, with nothing to show before its first load, may have been blank.
	expect(imported.blank.filter((label) => !label.includes('Hero 5'))).toEqual([]);
	// Once loaded, it stays drawn like the others.
	await page.evaluate(() => ((window as unknown as { blank: string[] }).blank = []));
	for (let i = 0; i < characters; i++)
		await step(() => page.getByRole('button', { name: 'Next character', exact: true }).click());
	await page.locator('.selected-name').click();
	await expect(page.locator('#project-menu .character-thumbnail canvas')).toHaveCount(characters);
	await page.keyboard.press('Escape');
	await settled();
	const final = await stats();
	expect(final.blank).toEqual([]);
	expect(final.maxPerFrame).toBe(1);
	expect(final.reads).toBe(imported.reads);
	expect(final.decodes).toBe(imported.decodes);
});

async function importArchive(page: Page, art: Img): Promise<void> {
	const enc = new TextEncoder();
	const dirs = ['south', 'east', 'west'];
	const archive = await zip([
		{
			name: 'metadata.json',
			data: enc.encode(
				JSON.stringify({
					character: {
						id: 'compression-check',
						name: 'Compression check',
						size: { width: art.w, height: art.h }
					},
					frames: {
						rotations: Object.fromEntries(dirs.map((dir) => [dir, `rotations/${dir}.png`])),
						animations: {}
					}
				})
			)
		},
		...(await Promise.all(
			dirs.map(async (dir) => ({ name: `rotations/${dir}.png`, data: await encodePngBytes(art) }))
		))
	]);
	await openStudio(page, '/');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	await page.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'character.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	// The preview is ready once the name field exists; the warning list renders with it.
	await expect(page.getByLabel('Character name', { exact: true })).toBeVisible();
}

test('import warns when the standing artwork looks compressed or resampled', async ({ page }) => {
	// Every pixel a slightly different color, the signature of JPEG damage or a smooth rescale.
	const noisy = makeImg(32, 32);
	for (let y = 0; y < 32; y++)
		for (let x = 0; x < 32; x++)
			noisy.data.set(
				[(x * 7 + y * 3) & 255, (x * 5 + y * 11) & 255, (x * 13 + y) & 255, 255],
				(y * 32 + x) * 4
			);
	await importArchive(page, noisy);
	await expect(page.getByText('looks compressed or resampled', { exact: false })).toBeVisible();
});
