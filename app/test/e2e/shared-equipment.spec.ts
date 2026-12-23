import {
	currentCharacterAction,
	openStudio,
	reloadStudio,
	equipmentGroup,
	newItem,
	selectedItemDetails,
	openItemSection,
	section,
	playbackPicker,
	selectPlaybackClip,
	creationPanel
} from './immersive-helpers.ts';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzip } from '../../src/lib/store/zip.ts';
import type { Manifest, Preset } from '../../src/lib/store/manifest.ts';
import { fakeProjectFolder, folderText } from './project-folder-helpers.ts';

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://*.pixellab.ai/**', (route) => route.abort()); // stay offline by default; a test's own route overrides this
});

/** An editable copy of the demo, plus three more saved characters made from it: "Twin" (the same body) with a traveling
 *  wizard hat, "Stout" (a different body on the same canvas: its pivot moved) with a stout helmet, and "Giant" (no move in
 *  common: every move renamed, so its helmet can only show its standing pose) with a giant helmet. Then reopens the copy and
 *  returns its Head grid, where the other characters' items are the `.shared-tile`s after its own (each has a ⋮ beside it). */
async function threeCharacters(page: Page, leaveDemoHelmet = false) {
	await openStudio(page, '/');
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	// The copy opens, and New item starts again for it; Escape leaves to the Studio.
	await expect(page.locator('.creation-caption')).toHaveText('for Adventurer copy');
	await page.keyboard.press('Escape');
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.evaluate(async (leaveDemoHelmet) => {
		const request = indexedDB.open('pixeldoll', 1);
		const database = await new Promise<IDBDatabase>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const store = database.transaction('projects', 'readwrite').objectStore('projects');
		const all = await new Promise<
			{
				id: string;
				manifest?: {
					name: string;
					rig: { pivot: { x: number }; view?: string };
					items: any[];
					presets: Preset[];
				};
				dress?: { current?: Pick<Preset, 'items' | 'variants'> };
			}[]
		>((resolve, reject) => {
			const read = store.getAll();
			read.onsuccess = () => resolve(read.result);
			read.onerror = () => reject(read.error);
		});
		const copy = all.find((r) => r.manifest?.name === 'Adventurer copy')!;
		const clone = (id: string, name: string, itemId: string, label: string, prompt: string) => {
			const rec = structuredClone(copy);
			rec.id = id;
			rec.manifest!.name = name;
			Object.assign(
				rec.manifest!.items.find((it) => it.id === itemId),
				{ name: label, prompt }
			);
			return rec;
		};
		const giant = clone('rig-giant', 'Giant', 'helmet_steel', 'Giant helmet', 'a giant helmet');
		giant.manifest!.rig.pivot.x += 1;
		const renamed = (key: string) => `giant-${key}`;
		for (const move of (giant.manifest as any).rig.animations) move.id = renamed(move.id);
		for (const item of giant.manifest!.items) {
			for (const layer of item.layers)
				layer.cells = Object.fromEntries(
					Object.entries(layer.cells ?? {}).map(([move, cells]) => [renamed(move), cells])
				);
			item.coverage = item.coverage?.map((key: string) => renamed(key));
			delete item.baseCut;
		}
		const stout = clone('rig-stout', 'Stout', 'helmet_steel', 'Stout helmet', 'a stout helmet');
		stout.manifest!.rig.pivot.x += 1;
		const twin = clone(
			'rig-twin',
			'Twin',
			'hat_wizard',
			'Traveling wizard hat',
			'a traveling wizard hat'
		);
		if (leaveDemoHelmet) {
			const fallback = giant.manifest!.items.find((item) => item.id === 'helmet_steel');
			fallback.prompt = copy.manifest!.items.find((item) => item.id === 'helmet_steel').prompt;
			fallback.unfitted = [];
			for (const record of [copy, twin]) {
				const manifest = record.manifest!;
				manifest.items = manifest.items.filter((item) => item.id !== 'helmet_steel');
				for (const outfit of [...manifest.presets, record.dress?.current]) {
					if (outfit?.items.head === 'helmet_steel') outfit.items.head = null;
				}
			}
			store.put(copy, copy.id);
		}
		for (const rec of [twin, stout, giant]) store.put(rec, rec.id);
		await new Promise<void>((resolve, reject) => {
			store.transaction.oncomplete = () => resolve();
			store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
		});
		database.close();
	}, leaveDemoHelmet);
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await equipmentGroup(page, 'Head');
	return page.locator('.equipment-scroll [role=group][aria-label="Head items"]');
}
/** A character's own tiles: its grid also lists other characters' items, which can share a name with them. */
const ownTile = (page: Page) => page.locator('.bu-tile:not(.shared-tile)');
/** Another character's item in a grid, by its name. */
const sharedTile = (grid: Locator, name: string) => grid.locator('.shared-tile', { hasText: name });

const addSharedToWardrobe = (page: Page) =>
	page
		.locator('#item-menu')
		.getByRole('menuitem', { name: 'Add to Wardrobe', exact: true })
		.click();

async function openGlobalVisibility(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await expect(settings).toBeVisible();
	// Settings reopens on the page last shown this session: go back to its index first.
	const home = settings.getByRole('button', { name: 'Back to Settings', exact: true });
	if (await home.isVisible()) await home.click();
	await settings.getByRole('button', { name: 'Wardrobe', exact: true }).click();
}

test('demo offers are opt-in and both visibility choices survive reload', async ({ page }) => {
	const head = await threeCharacters(page, true);
	const demoHelmet = sharedTile(head, 'Steel helmet');
	const savedHelmet = sharedTile(head, 'Giant helmet');
	const savedHat = sharedTile(head, 'Traveling wizard hat');
	const ownHat = head.getByRole('button', { name: /^Wizard hat(,|$)/ }).and(ownTile(page));
	const hideDemo = page.getByRole('switch', {
		name: /^Hide shared items from demo character/
	});
	const hideAll = page.getByRole('switch', { name: 'Hide shared items in all wardrobes' });
	const hideCurrent = page.getByRole('switch', { name: /^Hide shared items in .+'s wardrobe/ });
	const hideInDemo = page.getByRole('switch', {
		name: /^Hide shared items in Adventurer's wardrobe/
	});
	const library = page.getByRole('complementary', { name: 'Your characters' });
	const settings = page.getByRole('button', { name: /^Wardrobe visibility/ });
	const openCharacterVisibility = async () => {
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		if ((await settings.getAttribute('aria-expanded')) === 'false') await settings.click();
	};
	const openSettings = () => openGlobalVisibility(page);
	const closeSettings = () =>
		page
			.getByRole('dialog', { name: 'Settings' })
			.getByRole('button', { name: 'Close', exact: true })
			.click();
	await expect(savedHat).toBeVisible();
	await expect(savedHelmet).toBeVisible();
	await expect(ownHat).toBeVisible();
	await expect(demoHelmet).toHaveCount(0);
	await openSettings();
	await expect(hideDemo).toBeChecked();
	await hideDemo.uncheck();
	await expect(demoHelmet).toBeVisible();
	await expect(demoHelmet).toHaveAccessibleName(/free from Adventurer/i);
	await expect(savedHelmet).toHaveCount(0);
	await hideAll.check();
	await expect(demoHelmet).toHaveCount(0);
	await expect(savedHat).toHaveCount(0);
	await expect(ownHat).toBeVisible();
	await expect(hideDemo).toBeChecked();
	await expect(hideDemo).toBeDisabled();
	await hideAll.uncheck();
	await expect(hideDemo).toBeEnabled();
	await expect(hideDemo).not.toBeChecked();
	await expect(demoHelmet).toBeVisible();

	await page.evaluate(() => sessionStorage.setItem('pause-demo-fixture', '1'));
	await page.addInitScript(() => {
		if (!sessionStorage.getItem('pause-demo-fixture')) return;
		sessionStorage.removeItem('pause-demo-fixture');
		const release = new Promise<void>((resolve) => {
			window.addEventListener('release-demo-fixture', () => resolve(), { once: true });
		});
		const fetchNormally = window.fetch;
		window.fetch = async (...args) => {
			if (new URL(String(args[0]), location.href).pathname.endsWith('/fixtures/s2/fixture.json')) {
				document.documentElement.setAttribute('data-demo-fixture-paused', '');
				await release;
			}
			return fetchNormally(...args);
		};
	});
	await reloadStudio(page);
	await expect(page.locator('html[data-demo-fixture-paused]')).toHaveCount(1);
	await expect(savedHelmet).toBeVisible();
	await expect(demoHelmet).toHaveCount(0);
	await page.evaluate(() => window.dispatchEvent(new Event('release-demo-fixture')));
	await expect(demoHelmet).toBeVisible();
	await openSettings();
	await expect(hideDemo).not.toBeChecked();
	await hideDemo.check();
	await expect(demoHelmet).toHaveCount(0);
	await expect(savedHelmet).toBeVisible();
	await expect(savedHat).toBeVisible();
	await expect(ownHat).toBeVisible();

	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	await expect(savedHat).toBeVisible();
	await expect(savedHelmet).toBeVisible();
	await expect(demoHelmet).toHaveCount(0);
	await openSettings();
	await expect(hideDemo).toBeChecked();
	await hideDemo.uncheck();
	await page.keyboard.press('Escape');
	await demoHelmet.click();
	await addSharedToWardrobe(page);
	const ownedHelmet = head.getByRole('button', { name: /^Steel helmet(,|$)/ }).and(ownTile(page));
	await expect(ownedHelmet).toHaveAttribute('aria-pressed', 'true');
	await openSettings();
	await hideDemo.check();
	await expect(ownedHelmet).toHaveAttribute('aria-pressed', 'true');
	await expect(savedHat).toBeVisible();
	await closeSettings();
	await openCharacterVisibility();
	await hideCurrent.check();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await openCharacterVisibility();
	await expect(hideCurrent).toHaveAccessibleName("Hide shared items in Adventurer copy's wardrobe");
	await expect(hideCurrent).toBeChecked();
	await page.keyboard.press('Escape');
	await openSettings();
	await expect(hideDemo).toBeChecked();
	await hideDemo.uncheck();
	await hideAll.check();
	await expect(hideDemo).toBeChecked();
	await expect(hideDemo).toBeDisabled();
	await page.keyboard.press('Escape');
	await page.evaluate(() => localStorage.setItem('pixeldoll.studio.project', 'fixture:s2'));
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	const originalHelmet = ownTile(page).and(
		page.getByRole('button', { name: /^Steel helmet(,|$)/ })
	);
	await expect(originalHelmet).toBeVisible();
	await expect(savedHat).toHaveCount(0);
	await openSettings();
	const visibility = page.getByRole('group', { name: 'Hide shared items', exact: true });
	const demoVisibilityLabels = [
		'In all wardrobes',
		"In Adventurer's wardrobe",
		'From demo character'
	];
	await expect(visibility.locator('label')).toHaveText(demoVisibilityLabels);
	await expect(hideAll).toBeChecked();
	await expect(hideDemo).toBeDisabled();
	await expect(hideInDemo).toBeDisabled();
	await closeSettings();
	await openCharacterVisibility();
	await expect(visibility.locator('label')).toHaveText(demoVisibilityLabels);
	await expect(hideInDemo).toBeChecked();
	await expect(hideInDemo).toBeDisabled();
	await hideAll.uncheck();
	await expect(hideDemo).not.toBeChecked();
	await expect(savedHat).toBeVisible();
	await hideDemo.check();
	await expect(savedHat).toBeVisible();
	await expect(hideInDemo).toBeEnabled();
	await expect(hideInDemo).not.toBeChecked();
	await hideInDemo.check();
	await expect(savedHat).toHaveCount(0);
	await expect(originalHelmet).toBeVisible();
	await page.keyboard.press('Escape');
	await openSettings();
	await expect(hideInDemo).toBeChecked();
	await expect(hideDemo).toBeChecked();
	await hideAll.check();
	await expect(hideDemo).toBeDisabled();
	await hideAll.uncheck();
	await expect(savedHat).toHaveCount(0);
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	await expect(savedHat).toHaveCount(0);
	await openCharacterVisibility();
	await expect(hideInDemo).toBeChecked();
	await hideInDemo.uncheck();
	await expect(savedHat).toBeVisible();
	await page.keyboard.press('Escape');

	await page.setViewportSize({ width: 320, height: 568 });
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await page
		.locator('.experience-header')
		.getByRole('button', { name: 'New character', exact: true })
		.click();
	const creator = page.getByRole('region', { name: 'New character', exact: true });
	// New character reaches Wardrobe visibility through the header's More menu.
	const creatorMore = page
		.locator('.experience-header')
		.getByRole('button', { name: 'More options', exact: true });
	const creatorMenu = page.locator('#experience-options');
	await creator
		.getByRole('textbox', { name: 'Character name (optional)', exact: true })
		.fill('Unfinished character');
	await creatorMore.click();
	const creatorSettings = creatorMenu.getByRole('button', { name: /^Wardrobe visibility/ });
	if ((await creatorSettings.getAttribute('aria-expanded')) === 'false')
		await creatorSettings.click();
	const creatorVisibility = creatorMenu.getByRole('group', {
		name: 'Hide shared items',
		exact: true
	});
	await creatorVisibility.scrollIntoViewIfNeeded();
	await expect(creatorVisibility).toBeInViewport({ ratio: 1 });
	await expect(hideInDemo).toBeVisible();
	await expect(hideDemo).toBeChecked();
	await hideDemo.uncheck();
	await hideAll.check();
	await expect(hideDemo).toBeDisabled();
	await page.keyboard.press('Escape');
	await expect(creatorMore).toBeFocused();
	await expect(
		creator.getByRole('textbox', { name: 'Character name (optional)', exact: true })
	).toHaveValue('Unfinished character');
	// Leaving keeps the typed draft for the next visit, without asking.
	await page.getByRole('button', { name: 'Back to Characters', exact: true }).click();
	await expect(creator).toBeHidden();

	await library.getByRole('button', { name: /^Adventurer copy\b/ }).click();
	await library.getByRole('button', { name: 'Customize Adventurer copy', exact: true }).click();
	await reloadStudio(page);
	await openSettings();
	await expect(hideAll).toBeChecked();
	await expect(hideDemo).toBeDisabled();
	await hideAll.uncheck();
	await expect(hideDemo).not.toBeChecked();
	await closeSettings();
	await openCharacterVisibility();
	await expect(hideCurrent).toBeEnabled();
	await expect(hideCurrent).toBeChecked();
	await hideCurrent.uncheck();
	await expect(savedHat).toBeVisible();
});

test('a shared custom category appears before adoption and stays after wearing and reload', async ({
	page
}) => {
	await threeCharacters(page);
	await page.evaluate(async () => {
		const request = indexedDB.open('pixeldoll', 1);
		const database = await new Promise<IDBDatabase>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const transaction = database.transaction('projects', 'readwrite');
		const store = transaction.objectStore('projects');
		const read = store.get('rig-twin');
		read.onsuccess = () => {
			const rec = read.result;
			const head = rec.manifest.slots.find((slot: { id: string }) => slot.id === 'head');
			rec.manifest.slots.push({
				...head,
				id: 'hair_clip',
				label: 'Hair clip',
				origin: 'head',
				profile: 'head'
			});
			rec.manifest.items.find((item: { id: string }) => item.id === 'hat_wizard').slot =
				'hair_clip';
			store.put(rec, rec.id);
		};
		await new Promise<void>((resolve, reject) => {
			transaction.oncomplete = () => resolve();
			transaction.onerror = transaction.onabort = () => reject(transaction.error);
		});
		database.close();
	});
	await reloadStudio(page);
	const grid = page.getByRole('group', { name: 'Hair clip items', exact: true });
	await expect(grid).toContainText('Traveling wizard hat');
	await expect(page.locator('[data-group="hair_clip"]')).toContainText('From Twin');
	await expect(grid.getByRole('button', { name: /^Empty/ })).toBeVisible();
	const more = page.getByRole('button', { name: 'More options', exact: true });
	const settings = page.getByRole('button', { name: /^Wardrobe visibility/ });
	const visibility = page.getByRole('group', {
		name: 'Hide shared items',
		exact: true
	});
	const thisCharacter = visibility.getByRole('switch', {
		name: /^Hide shared items in .+'s wardrobe/
	});
	const menuHideAll = visibility.getByRole('switch', {
		name: 'Hide shared items in all wardrobes'
	});
	const menuHideDemo = visibility.getByRole('switch', {
		name: 'Hide shared items from demo character'
	});
	const globalSettings = page.getByRole('dialog', { name: 'Settings' });
	const allCharacters = globalSettings.getByRole('switch', {
		name: 'Hide shared items in all wardrobes'
	});
	const openSettings = async () => {
		await more.click();
		if ((await settings.getAttribute('aria-expanded')) === 'false') await settings.click();
		await expect(settings).toHaveAttribute('aria-expanded', 'true');
	};
	const pickCharacter = async (name: string) => {
		await page.locator('.project-btn').click();
		await page.getByRole('menuitemradio', { name, exact: true }).click();
		await expect(page.locator('.project-btn')).toContainText(name);
	};
	const sharedTiles = page.locator('#wardrobe-list .shared-tile');
	const rail = page.getByRole('navigation', { name: 'Equipment slots' });
	await equipmentGroup(page, 'Hair clip');
	await more.click();
	await expect(page.getByRole('button', { name: 'Connect PixelLab…', exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Settings…', exact: true })).toBeFocused();
	await expect(page.getByRole('button', { name: 'AI apps', exact: true })).toHaveCount(0);
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Language', exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(settings).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(settings).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Tab');
	await expect(menuHideAll).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(thisCharacter).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(menuHideDemo).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(
		page
			.locator('#experience-options')
			.getByRole('button', { name: 'Back up library', exact: true })
	).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Activity…', exact: true })).toBeFocused();
	for (let step = 0; step < 3; step++) await page.keyboard.press('Shift+Tab');
	await expect(thisCharacter).toBeFocused();
	await expect(thisCharacter).not.toBeChecked();
	await page.keyboard.press('Space');
	await expect(sharedTiles).toHaveCount(0);
	await expect(grid).toHaveCount(0);
	await expect(rail.getByRole('button', { name: /^Hair clip\b/ })).toHaveCount(0);
	await expect(rail.locator('button[tabindex="0"]')).toHaveCount(1);
	await expect(rail.locator('button[aria-current="true"]')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(more).toBeFocused();
	await more.click();
	await expect(settings).toHaveAttribute('aria-expanded', 'true');
	await expect(visibility).toBeVisible();
	await settings.click();
	await more.click();
	await expect(settings).toBeHidden();
	await more.click();
	await expect(settings).toHaveAttribute('aria-expanded', 'false');
	await expect(visibility).toBeHidden();
	await settings.click();
	await page.keyboard.press('Escape');
	await pickCharacter('Giant');
	await expect(sharedTiles.first()).toBeVisible();
	await more.click();
	await expect(settings).toHaveAttribute('aria-expanded', 'true');
	await expect(thisCharacter).toHaveAccessibleName("Hide shared items in Giant's wardrobe");
	await expect(thisCharacter).not.toBeChecked();
	await page.keyboard.press('Escape');
	await openGlobalVisibility(page);
	await expect(allCharacters).not.toBeChecked();
	await allCharacters.check();
	await globalSettings.getByRole('button', { name: 'Close', exact: true }).click();
	await openSettings();
	await expect(thisCharacter).toBeDisabled();
	await expect(thisCharacter).toBeChecked();
	await expect(thisCharacter).toHaveAccessibleDescription(
		'Shared items are hidden in all wardrobes.'
	);
	await expect(sharedTiles).toHaveCount(0);
	await expect(menuHideAll).toBeChecked();
	await page.keyboard.press('Escape');
	await pickCharacter('Stout');
	await expect(sharedTiles).toHaveCount(0);
	await pickCharacter('Adventurer copy');
	await expect(sharedTiles).toHaveCount(0);
	await openGlobalVisibility(page);
	await allCharacters.uncheck();
	await globalSettings.getByRole('button', { name: 'Close', exact: true }).click();
	await openSettings();
	await expect(thisCharacter).toBeChecked();
	await expect(grid).toHaveCount(0);
	await thisCharacter.uncheck();
	await expect(grid).toContainText('Traveling wizard hat');
	await page.keyboard.press('Escape');
	await sharedTile(grid, 'Traveling wizard hat').click();
	await addSharedToWardrobe(page);
	const adopted = grid
		.getByRole('button', { name: /^Traveling wizard hat(,|$)/ })
		.and(ownTile(page));
	await expect(adopted).toHaveAttribute('aria-pressed', 'true');
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 390, height: 844 });
	await openSettings();
	await expect(visibility.getByText('Adventurer copy', { exact: true })).toBeVisible();
	await expect(visibility.locator('svg.lucide-user-round')).toBeInViewport({ ratio: 1 });
	await thisCharacter.check();
	await page.keyboard.press('Escape');
	await openGlobalVisibility(page);
	await expect(globalSettings.locator('svg.lucide-users-round')).toBeInViewport({ ratio: 1 });
	await expect(allCharacters).toBeInViewport({ ratio: 1 });
	await allCharacters.check();
	await expect(sharedTiles).toHaveCount(0);
	await expect(adopted).toHaveAttribute('aria-pressed', 'true');
	await page.setViewportSize(desktop);
	await reloadStudio(page);
	await expect(sharedTiles).toHaveCount(0);
	await pickCharacter('Giant');
	await more.click();
	await expect(settings).toHaveAttribute('aria-expanded', 'false');
	await expect(visibility).toBeHidden();
	await settings.click();
	await expect(thisCharacter).toBeChecked();
	await expect(thisCharacter).toBeDisabled();
	await expect(menuHideAll).toBeChecked();
	await menuHideAll.uncheck();
	await expect(thisCharacter).toBeEnabled();
	await expect(thisCharacter).not.toBeChecked();
	await expect(sharedTiles.first()).toBeVisible();
	await page.keyboard.press('Escape');
	await pickCharacter('Adventurer copy');
	await expect(sharedTiles).toHaveCount(0);
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Rename…');
	const rename = page.getByRole('dialog', { name: 'Rename character', exact: true });
	const longName = 'Traveling Adventurer with an unusually long character name';
	await rename.getByRole('textbox', { name: 'Display name', exact: true }).fill(longName);
	await rename.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(rename).toBeHidden();
	await page.setViewportSize({ width: 390, height: 844 });
	await openSettings();
	await expect(thisCharacter).toBeChecked();
	await expect(thisCharacter).toHaveAccessibleName(`Hide shared items in ${longName}'s wardrobe`);
	const currentLabel = visibility.getByText(`In ${longName}'s wardrobe`, { exact: true });
	await expect(currentLabel).toBeInViewport({ ratio: 1 });
	expect(
		await currentLabel.evaluate((label) => {
			const style = getComputedStyle(label);
			return (
				label.scrollWidth > label.clientWidth &&
				style.overflow === 'hidden' &&
				style.textOverflow === 'ellipsis' &&
				style.display !== 'flex'
			);
		})
	).toBe(true);
	await thisCharacter.uncheck();
	await page.keyboard.press('Escape');
	await page.setViewportSize(desktop);
	await equipmentGroup(page, 'Hair clip');
	await expect(adopted).toHaveAttribute('aria-pressed', 'true');
	await expect(sharedTiles.first()).toBeVisible();
	await reloadStudio(page);
	await expect(sharedTiles.first()).toBeVisible();
	await page.setViewportSize({ width: 745, height: 600 });
	await openGlobalVisibility(page);
	await expect(allCharacters).not.toBeChecked();
	const wardrobeSwitch = globalSettings.getByRole('switch', {
		name: `Hide shared items in ${longName}'s wardrobe`,
		exact: true
	});
	const wardrobeLabel = globalSettings.getByText(`In ${longName}'s wardrobe`, { exact: true });
	for (const viewport of [
		{ width: 745, height: 600 },
		{ width: 390, height: 844 }
	]) {
		await page.setViewportSize(viewport);
		await expect(wardrobeSwitch).toBeInViewport({ ratio: 1 });
		await expect(wardrobeLabel).toHaveCSS('text-overflow', 'ellipsis');
		await expect
			.poll(() => wardrobeLabel.evaluate((label) => label.scrollWidth > label.clientWidth))
			.toBe(true);
		await expect
			.poll(() =>
				globalSettings
					.locator('.sheet-body')
					.evaluate((body) => body.scrollWidth - body.clientWidth)
			)
			.toBe(0);
	}
	await globalSettings.getByRole('button', { name: 'Close', exact: true }).click();
	await page.setViewportSize(desktop);
	await openSettings();
	await expect(thisCharacter).toBeEnabled();
	await expect(thisCharacter).not.toBeChecked();
});

test('another character’s item on the same body is worn for free, survives reload and outlives its source', async ({
	page,
	context
}) => {
	const requests: string[] = [],
		errors: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		await route.abort();
	});
	page.on('pageerror', (e) => errors.push(e.message));
	const others = await threeCharacters(page);
	// One grid: no separate row, and the other characters' items follow this character's own.
	await expect(page.locator('.equipment-scroll')).not.toContainText('From your other characters');
	const count = section(page, 'Head').locator('.bu-section-count');
	await expect(count.locator('[aria-hidden="true"]')).toHaveText('2');
	await expect(count.locator('.sr')).toHaveText('2 items');
	// Only items this character does not already have: its own helmet and hat stay off the list. Exact copies come first;
	// every other item is free too, worn as drawn. A tile shows its name only, and its icons say the rest.
	const tiles = others.locator('.shared-tile');
	await expect(tiles).toHaveText([
		/^\s*Traveling wizard hat\s*$/,
		/^\s*(Stout|Giant) helmet\s*$/,
		/^\s*(Stout|Giant) helmet\s*$/
	]);
	const all = others.locator('.bu-tile');
	expect(await all.evaluateAll((el) => el.map((e) => e.classList.contains('shared-tile')))).toEqual(
		[false, false, false, true, true, true]
	);
	// Every tile keeps the same height, whatever it says.
	expect(
		new Set(await all.evaluateAll((el) => el.map((e) => e.getBoundingClientRect().height))).size
	).toBe(1);
	// The demo's wizard hat has no frames for some moves: an exact copy, but it hides there.
	const hat = sharedTile(others, 'Traveling wizard hat');
	await expect(hat).toHaveAccessibleName(
		/^Traveling wizard hat, free from Twin, missing frames in \d+ moves?$/
	);
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	const artSize = (tile: Locator) =>
		tile.locator('.tile-art canvas').evaluate((canvas: HTMLCanvasElement) => {
			const { width, height } = canvas.getBoundingClientRect();
			return [canvas.width, canvas.height, width, height];
		});
	const offeredArtSize = await artSize(hat);
	await hat.click();
	await addSharedToWardrobe(page);
	await expect(page.locator('.bu-toast')).toContainText(
		'Copied Traveling wizard hat from Twin. No generations used.'
	);
	// The toast names the moves it will vanish in, before the player first sees it vanish.
	await expect(page.locator('.bu-toast')).toContainText(/It won’t show on some frames in .+\./);
	const own = page
		.locator('.equipment-scroll [role=group][aria-label="Head items"]')
		.getByRole('button', { name: /^Traveling wizard hat(,|$)/ })
		.and(ownTile(page));
	await expect(own).toHaveAttribute('aria-pressed', 'true');
	await expect(own).toHaveAttribute('data-selected');
	await expect(own).toBeFocused();
	expect(await artSize(own)).toEqual(offeredArtSize);
	await expect(tiles).toHaveCount(2);
	await expect(tiles.filter({ hasText: 'Traveling wizard hat' })).toHaveCount(0);
	// The copy's details credit the character it was made for.
	const copyDetails = await selectedItemDetails(page);
	await expect(copyDetails).toContainText('paid once for Twin; copied here for free');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+z');
	await expect(own).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.press('Control+Shift+z');
	await expect(own).toHaveAttribute('aria-pressed', 'true');

	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await equipmentGroup(page, 'Head');
	await expect(own).toHaveAttribute('aria-pressed', 'true');

	// Deleting the source leaves the copy as it is.
	await page.locator('.project-btn').click();
	await page.getByRole('menuitemradio', { name: 'Twin', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Twin');
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Move to Trash…');
	const confirm = page.getByRole('alertdialog');
	await expect(confirm).toContainText('copied to other characters stay.');
	await confirm.getByRole('button', { name: 'Move to Trash', exact: true }).click();
	await expect(confirm).toHaveCount(0);
	await page.locator('.project-btn').click();
	await expect(page.getByRole('menuitemradio', { name: 'Twin', exact: true })).toHaveCount(0);
	await page.getByRole('menuitemradio', { name: 'Adventurer copy', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	await expect(own).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.experience-stage canvas').first()).toBeVisible();
	expect(requests).toEqual([]);
	expect(errors).toEqual([]);
});

test('a shared two-handed preview shows its grip and yields to an owned item in the other hand', async ({
	page
}) => {
	await threeCharacters(page);
	// Twin's sword becomes its own two-handed greatsword, so it is offered here.
	await page.evaluate(async () => {
		const request = indexedDB.open('pixeldoll', 1);
		const database = await new Promise<IDBDatabase>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const store = database.transaction('projects', 'readwrite').objectStore('projects');
		const get = (key: string) =>
			new Promise<any>((resolve, reject) => {
				const read = store.get(key);
				read.onsuccess = () => resolve(read.result);
				read.onerror = () => reject(read.error);
			});
		const twin = await get('rig-twin');
		const local = await new Promise<any>((resolve, reject) => {
			const read = store.getAll();
			read.onsuccess = () =>
				resolve(
					read.result.find(
						(r: { manifest?: { name: string } }) => r.manifest?.name === 'Adventurer copy'
					)
				);
			read.onerror = () => reject(read.error);
		});
		const sword = local.manifest.items.find((it: { slot: string }) => it.slot === 'main_hand');
		if (!local.manifest.slots.some((slot: { id: string }) => slot.id === 'off_hand')) {
			const hand = local.manifest.slots.find((slot: { id: string }) => slot.id === 'main_hand');
			local.manifest.slots.push({
				...hand,
				id: 'off_hand',
				origin: 'off_hand',
				profile: 'off_hand',
				anchor: 'hand_l'
			});
		}
		local.manifest.items.push({
			...sword,
			id: 'local-shield',
			exportId: undefined,
			slot: 'off_hand',
			name: 'Local shield',
			prompt: 'a shield',
			materials: []
		});
		store.put(local, local.id);
		Object.assign(
			twin.manifest.items.find((it: { slot: string }) => it.slot === 'main_hand'),
			{ name: 'Twin greatsword', prompt: 'a greatsword', hides: ['off_hand'] }
		);
		store.put(twin, twin.id);
		await new Promise<void>((resolve, reject) => {
			store.transaction.oncomplete = () => resolve();
			store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
		});
	});
	await reloadStudio(page);
	await equipmentGroup(page, 'Main hand');
	const tile = page.locator('.shared-tile').filter({ hasText: 'Twin greatsword' });
	await expect(tile).toHaveAccessibleName(/two-handed/);
	await expect(tile.locator('.tile-status[data-kind="twoHanded"]')).toHaveAttribute(
		'title',
		'Uses both hands.'
	);

	await equipmentGroup(page, 'Off hand');
	const shield = page.getByRole('button', { name: /^Local shield(,|$)/ });
	await shield.click();
	await expect(shield).toHaveAttribute('aria-pressed', 'true');
	await equipmentGroup(page, 'Main hand');
	await tile.click();
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await expect(shield).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.press('Escape');
	await equipmentGroup(page, 'Off hand');
	await shield.click();
	await expect(shield).toHaveAttribute('aria-pressed', 'true');
	await expect(tile).toHaveAttribute('aria-pressed', 'false');
});

test('a shared item’s ⋮ explains how it fits and makes one for this character, and nothing is submitted', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixellabApiKey', 'test-only-not-a-real-key');
	});
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		if (new URL(route.request().url()).pathname.endsWith('/balance'))
			return route.fulfill({
				json: {
					credits: { type: 'usd', usd: 0 },
					subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
				}
			});
		return route.abort();
	});
	const others = await threeCharacters(page);
	const giant = sharedTile(others, 'Giant helmet');
	// It has no Cross punch frame at all, so the tile says it was not made for that move rather than "missing some" frames.
	await expect(giant).toHaveAccessibleName(
		'Giant helmet, free from Giant, not fitted to this body, not made for Cross punch yet'
	);
	// Each icon explains itself on hover, where it came from first; the ⋮ menu says the same, in the same order, for touch too.
	const titles = [
		'From Giant.',
		// Its standing move shows the helmet's standing frame and its walk uses Giant's walk; the punch has no art, so it hides.
		'Drawn for Giant’s body, so it may float, clip or leave gaps. Default uses the first Giant default frame; Walk uses Giant walk.',
		'Not made for Cross punch yet; it hides there.'
	];
	expect(
		await giant.locator('.tile-status').evaluateAll((el) => el.map((e) => e.getAttribute('title')))
	).toEqual(titles);
	const menu = page.locator('#item-menu');
	const add = menu.getByRole('menuitem', { name: 'Add to Wardrobe', exact: true });
	const empty = others.getByRole('button', { name: 'Empty head', exact: true });
	const scroll = page.locator('.equipment-scroll');
	await giant.scrollIntoViewIfNeeded();
	const box = await others.boundingBox();
	const emptyBox = await empty.boundingBox();
	const scrollTop = await scroll.evaluate((node) => node.scrollTop);
	await giant.click();
	await expect(add).toBeVisible();
	await expect(giant).toHaveAttribute('aria-pressed', 'true');
	expect(await others.boundingBox()).toEqual(box);
	expect(await empty.boundingBox()).toEqual(emptyBox);
	expect(await scroll.evaluate((node) => node.scrollTop)).toBe(scrollTop);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(others.getByRole('button', { name: 'More options for Giant helmet' })).toBeFocused();
	await giant.click({ button: 'right' });
	await expect(add).toBeVisible();
	await expect(giant).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await giant.focus();
	await page.keyboard.press('Shift+F10');
	await expect(add).toBeVisible();
	await expect(giant).toHaveAttribute('aria-pressed', 'true');
	// Activate both in the same task so the alternate preview cannot finish before reselecting Giant.
	await others.evaluate((grid) => {
		const tiles = [...grid.querySelectorAll<HTMLButtonElement>('.shared-tile')];
		tiles.find((tile) => tile.textContent?.includes('Traveling wizard hat'))!.click();
		tiles.find((tile) => tile.textContent?.includes('Giant helmet'))!.click();
	});
	const wizard = sharedTile(others, 'Traveling wizard hat');
	await expect(wizard).toHaveAttribute('aria-busy', 'false');
	await expect(wizard).toHaveAttribute('aria-pressed', 'false');
	await expect(giant).toHaveAttribute('aria-pressed', 'true');
	await wizard.click();
	await expect(menu.getByRole('menu', { name: 'Traveling wizard hat' })).toBeVisible();
	await expect(wizard).toHaveAttribute('aria-pressed', 'true');
	await giant.click({ button: 'right' });
	await expect(menu.getByRole('menu', { name: 'Giant helmet' })).toBeVisible();
	await expect(giant).toHaveAttribute('aria-pressed', 'true');
	await empty.click();
	await expect(menu).toBeHidden();
	await expect(giant).toHaveAttribute('aria-pressed', 'false');
	await giant.click();
	await expect(menu.getByRole('menu', { name: 'Giant helmet' })).toBeVisible();
	await expect(menu.locator('.item-menu-marks li')).toHaveText(titles);
	// A tap previews it; the menu has a separate Add to Wardrobe action.
	await expect(menu.getByRole('menuitem', { name: /^Wear/ })).toHaveCount(0);
	await expect(menu.getByRole('menuitem', { name: 'Add to Wardrobe', exact: true })).toBeFocused();
	await menu.getByRole('menuitem', { name: /^Make copy for self…/ }).click();
	const sheet = creationPanel(page, 'New item');
	await expect(
		sheet
			.getByRole('radiogroup', { name: 'Slot', exact: true })
			.getByRole('radio', { name: 'Head', exact: true })
	).toBeChecked();
	await expect(sheet.getByRole('textbox', { name: 'Describe the item', exact: true })).toHaveValue(
		'a giant helmet'
	);
	await expect(
		sheet.getByRole('textbox', { name: 'Item name (optional)', exact: true })
	).toHaveValue('Giant helmet');
	const make = sheet.getByRole('button', { name: 'Make item', exact: true });
	await expect(make).toContainText(/~\d+ gens$/);
	await expect(make).toBeEnabled();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(requests.filter((r) => !r.startsWith('GET '))).toEqual([]);
});

test('an item drawn for another body on the same canvas is worn as drawn for free, with a warning and an offer to fit it', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		await route.abort();
	});
	const others = await threeCharacters(page);
	// Exact copies list before the ones worn as drawn.
	await expect(others.locator('.shared-tile').first()).toHaveText(/^\s*Traveling wizard hat/);
	await expect(others.locator('.shared-tile')).toHaveCount(3);
	const helmet = sharedTile(others, 'Stout helmet');
	await expect(helmet.locator('.tile-art canvas')).toBeVisible();
	// Observe the intermediate DOM too: polling the final state can miss a briefly reordered or blank tile.
	const layouts = await others.evaluateHandle((grid) => {
		const read = () => Array.from(grid.querySelectorAll('.tile-name'), (tile) => tile.textContent);
		const snapshots = [read()];
		let blankCopy = false;
		let dimmedOffers = false;
		const observer = new MutationObserver(() => {
			const next = read();
			const copy = [...grid.querySelectorAll('.item-tile[aria-pressed]')].find(
				(tile) => tile.querySelector('.tile-name')?.textContent === 'Stout helmet'
			);
			blankCopy ||= !!copy && !copy.querySelector('canvas');
			dimmedOffers ||= !!grid.querySelector(
				'.shared-tile[aria-disabled=true], .shared-tile[aria-busy=true][data-dim]'
			);
			if (JSON.stringify(next) !== JSON.stringify(snapshots.at(-1))) snapshots.push(next);
		});
		observer.observe(grid, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ['aria-disabled', 'data-dim', 'aria-busy']
		});
		return {
			snapshots,
			observer,
			get blankCopy() {
				return blankCopy;
			},
			get dimmedOffers() {
				return dimmedOffers;
			}
		};
	});
	// Click as soon as the action renders, while the preview is still reading the source artwork.
	const keptWhilePreparing = await helmet.evaluate(
		(tile) =>
			new Promise<boolean>((resolve) => {
				if (!(tile instanceof HTMLButtonElement)) throw new Error('Expected a shared tile');
				const menu = document.getElementById('item-menu')!;
				const observer = new MutationObserver(() => {
					const add = menu.querySelector<HTMLButtonElement>('[data-trail="itemMenu.keepShared"]');
					if (!add) return;
					const pending = tile.getAttribute('aria-busy') === 'true';
					observer.disconnect();
					add.click();
					resolve(pending);
				});
				observer.observe(menu, { childList: true, subtree: true });
				tile.click();
			})
	);
	expect(keptWhilePreparing).toBe(true);
	await expect(page.locator('.bu-toast')).toContainText(
		'Wearing Stout helmet, drawn for Stout. It may not line up on this body.'
	);
	const own = page.locator('.equipment-scroll [role=group][aria-label="Head items"]');
	const worn = own.getByRole('button', {
		name: 'Stout helmet, copied from Stout, not fitted to this body',
		exact: true
	});
	await expect(worn).toHaveAttribute('aria-pressed', 'true');
	// Worn, copied and not fitted: the check, where it came from and the fit glyph, each explained on hover.
	await expect(worn.locator('.bu-tile-check')).toHaveAttribute('title', 'Wearing.');
	expect(
		await worn.locator('.tile-status').evaluateAll((el) => el.map((e) => e.getAttribute('title')))
	).toEqual([
		'Copied from Stout for free.',
		'Drawn for Stout’s body, so it may float, clip or leave gaps.'
	]);
	// A copy is its own kind: it keeps its own icon, apart from an item still offered from another character.
	await expect(worn.locator('.tile-status').first()).toHaveAttribute('data-kind', 'copied');
	await expect(worn.locator('.tile-status').first().locator('svg')).toHaveClass(/lucide-copy/);
	const hat = sharedTile(others, 'Traveling wizard hat');
	const offered = hat.locator('.tile-status').first();
	await expect(offered).toHaveAttribute('data-kind', 'shared');
	await expect(offered.locator('svg')).toHaveClass(/lucide-users-round/);
	await expect(others.locator('.shared-tile', { hasText: 'Stout helmet' })).toHaveCount(0);
	const result = await layouts.evaluate((layout) => {
		layout.observer.disconnect();
		return {
			snapshots: layout.snapshots,
			blankCopy: layout.blankCopy,
			dimmedOffers: layout.dimmedOffers
		};
	});
	await layouts.dispose();
	expect(result.snapshots).toHaveLength(1);
	expect(result.blankCopy).toBe(false);
	expect(result.dimmedOffers).toBe(false);
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	await own
		.getByRole('button', { name: /^Stout helmet(,|$)/ })
		.and(ownTile(page))
		.click();
	const details = await selectedItemDetails(page);
	await expect(details).toContainText(
		'Drawn for Stout’s body, so it may float, clip or leave gaps.'
	);
	await expect(details).toContainText('Not fitted');
	await expect(
		details.getByRole('button', { name: 'Make copy for self…', exact: true })
	).toBeVisible();
	expect(requests).toEqual([]);
});

test('the demo previews shared items in place and Add to Wardrobe opens an editable copy', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		await route.abort();
	});
	await threeCharacters(page);
	await page.evaluate(() => localStorage.setItem('pixeldoll.studio.project', 'fixture:s2'));
	// A refresh in Customize reopens this tab's character; from Characters it opens the last one used.
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).not.toContainText('Adventurer copy');
	await equipmentGroup(page, 'Head');
	const others = page.locator('.equipment-scroll [role=group][aria-label="Head items"]');
	await expect(others.locator('.shared-tile')).toHaveCount(3);
	await sharedTile(others, 'Traveling wizard hat').click();
	await expect(sharedTile(others, 'Traveling wizard hat')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.project-btn')).not.toContainText('Adventurer copy');
	await addSharedToWardrobe(page);
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await expect(page.locator('.bu-toast').last()).toContainText(
		'Opened your editable copy of the demo. Copied Traveling wizard hat from Twin. No generations used.'
	);
	await expect(
		page
			.locator('.equipment-scroll [role=group][aria-label="Head items"]')
			.getByRole('button', { name: /^Traveling wizard hat(,|$)/ })
			.and(ownTile(page))
	).toHaveAttribute('aria-pressed', 'true');
	expect(requests).toEqual([]);
});

test('items from other characters fit a phone without horizontal overflow and its ⋮ menu stays on screen', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const others = await threeCharacters(page);
	await expect(others.locator('.shared-tile')).toHaveCount(3);
	const tile = sharedTile(others, 'Giant helmet');
	const menu = page.locator('#item-menu');
	const add = menu.getByRole('menuitem', { name: 'Add to Wardrobe', exact: true });
	await tile.scrollIntoViewIfNeeded();
	const point = (await tile.boundingBox())!;
	const touch = await page.context().newCDPSession(page);
	for (const longPress of [false, true]) {
		await touch.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: point.x + point.width / 2, y: point.y + point.height / 2 }]
		});
		if (longPress) await expect(add).toBeVisible();
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect(add).toBeInViewport();
		await expect(menu.getByRole('menuitem', { name: /^Make copy for self…/ })).toBeInViewport();
		await expect(tile).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('Escape');
		await expect(menu).toBeHidden();
	}
	const viewport = page.viewportSize()!;
	for (const tile of await others.getByRole('button').all()) {
		const box = (await tile.boundingBox())!;
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	const cell = page.locator('[data-equipped-slot="head"]');
	await cell.click();
	const picker = page.locator('#equipped-picker');
	const pickerTile = sharedTile(picker, 'Giant helmet');
	const alternate = sharedTile(picker, 'Traveling wizard hat');
	await alternate.click();
	await expect(alternate).toHaveAttribute('aria-pressed', 'true');
	await expect(menu).toBeHidden();
	await expect(picker).toBeVisible();
	await pickerTile.click();
	await expect(pickerTile).toHaveAttribute('aria-pressed', 'true');
	await expect(picker).toBeVisible();
	await pickerTile.scrollIntoViewIfNeeded();
	const nestedPoint = (await pickerTile.boundingBox())!;
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [
			{ x: nestedPoint.x + nestedPoint.width / 2, y: nestedPoint.y + nestedPoint.height / 2 }
		]
	});
	await expect(add).toBeVisible();
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect(add).toBeVisible();
	await expect(picker).toBeVisible();
	await add.click();
	await expect(picker).toBeHidden();
	await expect(cell).toBeFocused();
	await expect(
		others.locator('.item-tile:not(.shared-tile)', { hasText: 'Giant helmet' })
	).toHaveAttribute('aria-pressed', 'true');
	await expect(cell).toBeFocused();
	await page.setViewportSize({ width: 844, height: 390 });
	await sharedTile(others, 'Traveling wizard hat').click();
	await expect(add).toBeInViewport();
	await expect(menu.getByRole('menuitem', { name: /^Make copy for self…/ })).toBeInViewport();
});

test('an item that can’t be worn here shows a red icon over dimmed art, and its tile opens its menu', async ({
	page
}) => {
	const others = await threeCharacters(page);
	// Giant's helmet drawn wider than any export allows: nothing to wear here, only a new one to make.
	await page.evaluate(async () => {
		const request = indexedDB.open('pixeldoll', 1);
		const database = await new Promise<IDBDatabase>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const store = database.transaction('projects', 'readwrite').objectStore('projects');
		const giant = await new Promise<{ manifest: { items: any[] } }>((resolve, reject) => {
			const read = store.get('rig-giant');
			read.onsuccess = () => resolve(read.result);
			read.onerror = () => reject(read.error);
		});
		Object.assign(giant.manifest.items.find((it) => it.id === 'helmet_steel').layers[0], {
			cell: { w: 300, h: 64 },
			pivot: { x: 150, y: 64 }
		});
		store.put(giant, 'rig-giant');
		await new Promise<void>((resolve, reject) => {
			store.transaction.oncomplete = () => resolve();
			store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
		});
		database.close();
	});
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	const giant = sharedTile(others, 'Giant helmet');
	await expect(giant).toHaveAccessibleName('Giant helmet, from Giant, can’t be worn');
	await expect(giant).toHaveAttribute('data-dim');
	await expect(giant.locator('.tile-status[data-tone="danger"]')).toHaveAttribute(
		'title',
		/^It can’t be worn on Adventurer copy: /
	);
	await giant.click();
	const menu = page.locator('#item-menu');
	await expect(menu.getByRole('menuitem', { name: /^Make copy for self…/ })).toBeFocused();
	await expect(menu.getByRole('menuitem', { name: /^Wear/ })).toHaveCount(0);
	await expect(menu.locator('.item-menu-marks li')).toHaveText([
		'From Giant.',
		/^It can’t be worn on Adventurer copy: /
	]);
});

test('a copy missing frames its source item has copies them for free into the same item', async ({
	page,
	context
}) => {
	const requests: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		await route.abort();
	});
	const others = await threeCharacters(page);
	await sharedTile(others, 'Traveling wizard hat').click();
	await addSharedToWardrobe(page);
	await expect(page.locator('.bu-toast')).toContainText('No generations used.');
	// As if the copy was made before Twin's hat had its walk: drop the copy's walk frames.
	const dropped = await page.evaluate(async () => {
		const request = indexedDB.open('pixeldoll', 1);
		const database = await new Promise<IDBDatabase>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		const store = database.transaction('projects', 'readwrite').objectStore('projects');
		const all = await new Promise<{ id: string; manifest: { name: string; items: any[] } }[]>(
			(resolve, reject) => {
				const read = store.getAll();
				read.onsuccess = () => resolve(read.result);
				read.onerror = () => reject(read.error);
			}
		);
		const rec = all.find((r) => r.manifest.name === 'Adventurer copy')!,
			copy = rec.manifest.items.find((it) => it.copiedFrom?.name === 'Twin')!;
		const before = copy.coverage.length;
		copy.coverage = copy.coverage.filter((k: string) => !k.startsWith('walk/'));
		for (const layer of copy.layers) delete layer.cells.walk;
		// It stays hidden in Walk only while its standing drawing does not follow the body there.
		copy.follow = 'off';
		store.put(rec, rec.id);
		await new Promise<void>((resolve, reject) => {
			store.transaction.oncomplete = () => resolve();
			store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
		});
		database.close();
		return before - copy.coverage.length;
	});
	expect(dropped).toBeGreaterThan(0);
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	// The Studio opens on the standing move, where the worn hat shows. Walk has no frame of it now: its tile stays
	// pressed and says the stage is not showing it.
	const worn = page
		.locator('.equipment-scroll [role=group][aria-label="Head items"]')
		.getByRole('button', { name: /^Traveling wizard hat(,|$)/ })
		.and(ownTile(page));
	await expect(playbackPicker(page)).toHaveAttribute('value', 'default');
	await expect(worn).toHaveAttribute('aria-pressed', 'true');
	await expect(worn).not.toHaveAccessibleName(/not shown in this move/);
	await selectPlaybackClip(page, 'walk');
	await expect(worn).toHaveAccessibleName(/not shown in this move/);
	await expect(worn).toHaveAttribute('data-dim');
	const eye = worn.locator('.tile-status[title^="Wearing it, but it is missing frames"]');
	await expect(eye).toHaveCount(1);
	// Taken off, it still dims and says so in Walk, so a move's usable items can be scanned, but only a worn item gets
	// the eye icon.
	await worn.click();
	await expect(worn).toHaveAttribute('aria-pressed', 'false');
	await expect(playbackPicker(page)).toHaveAttribute('value', 'walk');
	await expect(worn).toHaveAccessibleName(/not shown in this move/);
	await expect(worn).toHaveAttribute('data-dim');
	await expect(eye).toHaveCount(0);
	await selectPlaybackClip(page, 'default');
	await expect(worn).not.toHaveAttribute('data-dim');
	await expect(worn).not.toHaveAccessibleName(/not shown in this move/);
	const details = await selectedItemDetails(page);
	await openItemSection(details, 'Moves & states');
	const copy = details.getByRole('button', { name: 'Copy from Twin', exact: true });
	await expect(copy).toBeVisible();
	await expect(details).toContainText(
		`Adds ${dropped} missing frames to Adventurer copy from Twin. No generation needed.`
	);
	await expect(details.getByRole('button', { name: /^Generate \d+ moves?/ })).toHaveCount(0);
	await copy.click();
	await expect(page.locator('.bu-toast').last()).toContainText(
		`Copied ${dropped} frames of Traveling wizard hat from Twin. No generations used.`
	);
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	const hats = page
		.locator('.equipment-scroll [role=group][aria-label="Head items"]')
		.getByRole('button', { name: /^Traveling wizard hat(,|$)/ })
		.and(ownTile(page));
	await expect(hats).toHaveCount(1);
	await hats.click();
	await expect(
		(await selectedItemDetails(page)).getByRole('button', { name: 'Copy from Twin', exact: true })
	).toHaveCount(0);
	expect(requests).toEqual([]);
});

test('another character’s sword re-fits a body standing 1 px aside for free and asks for a look', async ({
	page,
	context
}, info) => {
	const requests: string[] = [],
		errors: string[] = [];
	await context.route('https://api.pixellab.ai/**', async (route) => {
		requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
		await route.abort();
	});
	page.on('pageerror', (e) => errors.push(e.message));
	// The dev server serves the app's modules, so the fixture moves real demo frames with the app's own image code.
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await openStudio(page, dev);
	await newItem(page, 'Head');
	await page.getByRole('button', { name: 'Copy the demo body', exact: true }).click();
	// The copy opens, and New item starts again for it; Escape leaves to the Studio.
	await expect(page.locator('.creation-caption')).toHaveText('for Adventurer copy');
	await page.keyboard.press('Escape');
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.evaluate(async () => {
		const paths = {
				state: '/src/studio/state.svelte.ts',
				db: '/src/lib/store/db.ts',
				poses: '/src/lib/rig/poses.ts',
				items: '/src/lib/items/items.ts',
				png: '/src/lib/image/png.ts',
				raw: '/src/lib/image/pngraw.ts',
				rig: '/src/lib/rig/rig.ts'
			},
			s = await import(paths.state),
			db = await import(paths.db),
			poses = await import(paths.poses),
			items = await import(paths.items),
			png = await import(paths.png),
			raw = await import(paths.raw),
			rigs = await import(paths.rig);
		const copy = await db.get('projects', s.doc.id),
			m = copy.manifest,
			body = m.items.find((it: { id: string }) => it.id === m.rig.baseItem);
		// A standing skeleton (the right hand on the viewer's left facing south), moved by dx px.
		const at: Record<string, [number, number]> = {
			NOSE: [32, 20],
			NECK: [32, 26],
			'RIGHT SHOULDER': [28, 28],
			'RIGHT ELBOW': [27, 34],
			'RIGHT ARM': [27, 40],
			'LEFT SHOULDER': [36, 28],
			'LEFT ELBOW': [37, 34],
			'LEFT ARM': [37, 40],
			'RIGHT HIP': [30, 44],
			'RIGHT KNEE': [30, 52],
			'RIGHT LEG': [30, 60],
			'LEFT HIP': [34, 44],
			'LEFT KNEE': [34, 52],
			'LEFT LEG': [34, 60],
			'RIGHT EYE': [30, 19],
			'LEFT EYE': [34, 19],
			'RIGHT EAR': [28, 20],
			'LEFT EAR': [36, 20]
		};
		// `turned`: the right forearm points sideways instead of down (the wrist stays put).
		const skeleton = (dx: number, turned = false) =>
			poses.LABELS.map((label: string) => {
				const [x, y] = turned && label === 'RIGHT ELBOW' ? [21, 40] : at[label];
				return { label, x: (x + dx) / 64, y: y / 64 };
			});
		// `turn`: one walk frame facing south where the arm turns, so that frame fails the forearm check.
		const rig = (record: typeof copy, dx: number, turn = false) => {
			const r = record.manifest.rig,
				b = record.manifest.items.find((it: { id: string }) => it.id === r.baseItem);
			r.rest = {};
			for (const { id: dir } of r.directions.filter((d: { mirrorOf?: string }) => !d.mirrorOf)) {
				r.rest[dir] = { image: b.layers[0].cells.walk[dir][0], keypoints: skeleton(dx) };
				for (const a of r.animations)
					(a.sources ??= {})[dir] = {
						route: 'skeleton-v3',
						reference: r.rest[dir].image,
						keypoints: Array.from({ length: a.cells }, (_, i) =>
							skeleton(dx, turn && a.id === 'walk' && dir === 'south' && i === 1)
						),
						provenance: []
					};
			}
		};
		// "Lefty": the same character standing 1 px to the right, holding its own sword.
		const lefty = structuredClone(copy);
		lefty.id = 'rig-lefty';
		lefty.manifest.name = 'Lefty';
		const moved = new Map<string, string>();
		const shift = async (hash: string | null) => {
			if (!hash) return hash;
			if (!moved.has(hash)) {
				const im = items.translate(await png.decodePng(await db.getBlob(hash.slice(7))), 1, 0),
					h = await rigs.cellHash(im);
				await db.put(
					'blobs',
					h.slice(7),
					new Blob([await raw.encodePngBytes(im)], { type: 'image/png' })
				);
				moved.set(hash, h);
			}
			return moved.get(hash)!;
		};
		const baseHash = 'sha256:' + 'c'.repeat(64);
		lefty.manifest.rig.baseHash = baseHash;
		for (const it of lefty.manifest.items) {
			it.baseHash = baseHash;
			if (it.id !== body.id && it.id !== 'sword_steel') continue;
			for (const layer of it.layers)
				for (const dirs of Object.values(layer.cells) as Record<string, (string | null)[]>[])
					for (const dir of Object.keys(dirs)) dirs[dir] = await Promise.all(dirs[dir].map(shift));
		}
		Object.assign(
			lefty.manifest.items.find((it: { id: string }) => it.id === 'sword_steel'),
			{
				name: 'Lefty sword',
				prompt: 'a lefty sword',
				qa: {
					status: 'pass',
					rerolls: 0,
					cells: {},
					clips: {},
					minKeyKept: 1,
					maxKeyOutside: 0,
					minAreaRatio: 1,
					maxAreaCV: 0,
					maxPaletteDist: 0,
					clipPx: 0
				}
			}
		);
		rig(lefty, 1);
		rig(copy, 0, true);
		await db.put('projects', lefty.id, lefty);
		await db.put('projects', copy.id, copy);
	});
	await reloadStudio(page);
	await expect(page.locator('.project-btn')).toContainText('Adventurer copy');
	await equipmentGroup(page, 'Main hand');
	const others = page.locator('.equipment-scroll [role=group][aria-label="Main hand items"]');
	await expect(sharedTile(others, 'Lefty sword')).toHaveAccessibleName(
		'Lefty sword, free from Lefty, check fit'
	);
	await sharedTile(others, 'Lefty sword').click();
	await addSharedToWardrobe(page);
	await expect(page.locator('.bu-toast')).toContainText(
		'Fitted Lefty sword from Lefty for free. Check it in each move.'
	);
	const fitted = page
		.locator('.equipment-scroll')
		.getByRole('button', { name: /^Lefty sword, copied from Lefty, needs a look/ });
	await expect(fitted).toHaveAttribute('data-selected');
	// Worn after the free fit: the check mark, and beside it the warning, explained on hover.
	await expect(fitted.locator('.bu-tile-check')).toBeVisible();
	await expect(fitted.locator('.tile-status[data-tone="warning"]')).toHaveAttribute(
		'title',
		/^Needs a look/
	);
	let details = await selectedItemDetails(page);
	await expect(details).toContainText('Fitted for free from Lefty’s item. Review these frames:');
	// A re-fit's issues are its fit: nothing to accept as is; a new item for this body is offered instead.
	await expect(details.getByRole('button', { name: 'Accept as is', exact: true })).toHaveCount(0);
	await expect(
		details.getByRole('button', { name: 'Make copy for self…', exact: true })
	).toBeVisible();
	// It opens New item with the item's first frame attached as the reference, so the copy keeps its look.
	await details.getByRole('button', { name: 'Make copy for self…', exact: true }).click();
	const copySheet = creationPanel(page, 'New item');
	await expect(copySheet.getByText('reference.png', { exact: true })).toBeVisible();
	// Any item of this character can be the picture instead, without exporting it first.
	await copySheet.getByRole('button', { name: 'Your items', exact: true }).click();
	await copySheet
		.getByRole('menu', { name: 'Match one of your items', exact: true })
		.getByRole('menuitem', { name: /^Lefty sword/ })
		.click();
	await expect(copySheet.getByText('Lefty sword.png', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: /^Back to / }).click();
	await expect(copySheet).toHaveCount(0);
	details = await selectedItemDetails(page);
	// Each note shows its frame on the stage, paused.
	await openItemSection(details, 'Quality');
	const note = details.getByRole('button', { name: /^Walk facing south, frame 2: / });
	await expect(note).toHaveText(/the forearm points another way than on Lefty/);
	await note.click();
	// The details sheet closes so the stage shows that frame.
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(
		await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts',
				s = await import(path);
			const clip = s.store.project.manifest.rig.animations.find(
				(a: { id: string }) => a.id === s.ui.anim
			);
			return [s.ui.anim, s.ui.dir, clip.frames[s.ui.frame].cell, s.ui.playing];
		})
	).toEqual(['walk', 'south', 1, false]);
	expect(requests).toEqual([]);
	expect(errors).toEqual([]);
});

test('shared preview stays out of Wardrobe while the current look and saved outfit export its artwork', async ({
	page
}) => {
	await fakeProjectFolder(page);
	const head = await threeCharacters(page);
	const hat = sharedTile(head, 'Traveling wizard hat');
	const unused = sharedTile(head, 'Stout helmet');
	const savedCount = section(page, 'Head').locator('.bu-section-count .sr');
	await expect(hat).toBeVisible();
	await expect(unused).toBeVisible();
	await expect(savedCount).toHaveText('2 items');
	const retainedHat = (manifest: Manifest) =>
		manifest.items.find(({ name }) => name === 'Traveling wizard hat');
	const assertEquipment = (manifest: Manifest) => {
		expect(retainedHat(manifest)).toBeDefined();
		expect(manifest.items.some(({ name }) => name === 'Stout helmet')).toBe(false);
		expect(manifest.items.some(({ name }) => name === 'Steel helmet')).toBe(true);
	};
	const download = async (editable: boolean) => {
		await page.getByRole('button', { name: 'Export', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
		await expect(sheet).toContainText('Includes shared artwork for Traveling wizard hat.');
		const source = sheet.getByRole('checkbox', { name: 'Include PixelDoll project' });
		await expect(source).not.toBeChecked();
		if (editable) await source.check();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			sheet.getByRole('button', { name: /^Download ZIP/ }).click()
		]);
		const zip = await unzip(new Uint8Array(await readFile((await download.path())!)));
		await expect(sheet).toBeHidden();
		const manifest = JSON.parse(new TextDecoder().decode(zip.get('manifest.json')!)) as Manifest;
		assertEquipment(manifest);
		const sheets = retainedHat(manifest)!.layers.flatMap(({ sheets }) =>
			Object.values(sheets ?? {})
		);
		expect(sheets.length).toBeGreaterThan(0);
		for (const path of sheets) {
			expect(path.startsWith(`layers/${retainedHat(manifest)!.id}/`)).toBe(true);
			expect(zip.has(path)).toBe(true);
		}
		expect(zip.has('.pixeldoll/project.json')).toBe(editable);
		if (editable) {
			const source = JSON.parse(new TextDecoder().decode(zip.get('.pixeldoll/project.json')!))
				.manifest as Manifest;
			assertEquipment(source);
			const hat = retainedHat(source)!;
			expect(source.presets.find(({ name }) => name === 'Traveling outfit')?.items.head).toBe(
				hat.id
			);
		}
		return manifest;
	};

	await hat.click();
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await expect(hat).toContainText('Preview only');
	await expect(savedCount).toHaveText('2 items');
	const current = await download(false);
	expect(current.presets[0].items.head).toBe(retainedHat(current)?.id);

	// Automatic project publishing takes the saved character and skips temporary previews.
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog');
	await sheet.getByRole('button', { name: 'Project folder', exact: true }).click();
	const folder = sheet.locator('[data-setting="project-folder"]');
	await folder.getByRole('button', { name: 'Choose folder…' }).click();
	await expect(folder.getByRole('status')).toHaveText('Up to date');
	const subfolder = (await folder.innerText()).match(/game\/([^/\s]+)\//)?.[1];
	expect(subfolder).toBeTruthy();
	const linked = async () =>
		JSON.parse((await folderText(page, `game/${subfolder}/manifest.json`))!) as Manifest;
	expect(retainedHat(await linked())).toBeUndefined();
	await folder.getByRole('checkbox', { name: 'Update automatically' }).uncheck();
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();
	await reloadStudio(page);
	await equipmentGroup(page, 'Head');
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	await hat.click();
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('tab', { name: 'Outfits', exact: true }).click();
	await page.getByRole('button', { name: 'Save current look', exact: true }).click();
	await expect(
		page
			.locator('.bu-notice[data-size="compact"]')
			.getByText('This outfit will include Traveling wizard hat from Twin.', { exact: true })
	).toBeVisible();
	await page.getByRole('textbox', { name: 'Outfit name' }).fill('Traveling outfit');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	const outfit = page.getByRole('button', { name: /^Traveling outfit/ });
	await expect(outfit).toContainText('Traveling wizard hat');
	await page.getByRole('tab', { name: 'Wardrobe', exact: true }).click();
	await expect(hat).toHaveAttribute('aria-pressed', 'true');
	await head.getByRole('button', { name: 'Empty head', exact: true }).click();
	await expect(hat).toHaveAttribute('aria-pressed', 'false');
	await expect(savedCount).toHaveText('2 items');
	const saved = await download(true);
	const savedHat = retainedHat(saved);
	expect(saved.presets[0].items.head).not.toBe(savedHat?.id);
	expect(saved.presets.find(({ name }) => name === 'Traveling outfit')?.items.head).toBe(
		savedHat?.id
	);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await sheet.getByRole('button', { name: 'Project folder', exact: true }).click();
	await folder.getByRole('button', { name: 'Update now' }).click();
	await expect(folder.getByRole('status')).toHaveText('Up to date');
	const published = await linked();
	assertEquipment(published);
	expect(published.presets.find(({ name }) => name === 'Traveling outfit')?.items.head).toBe(
		retainedHat(published)?.id
	);
	await sheet.getByRole('button', { name: 'Close', exact: true }).click();

	// Delete the source and reload. The saved look can still equip its own retained artwork.
	await page.locator('.project-btn').click();
	await page.getByRole('menuitemradio', { name: 'Twin', exact: true }).click();
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Move to Trash…');
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await page.locator('.project-btn').click();
	await page.getByRole('menuitemradio', { name: 'Adventurer copy', exact: true }).click();
	await reloadStudio(page);
	await page.getByRole('tab', { name: 'Outfits', exact: true }).click();
	await outfit.click();
	await expect(outfit).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('tab', { name: 'Wardrobe', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Head: Traveling wizard hat' })).toBeVisible();
	await expect(savedCount).toHaveText('2 items');
	await expect(hat).toHaveCount(0);
});
