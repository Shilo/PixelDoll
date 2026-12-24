import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
	checkPickerHover,
	currentCharacterAction,
	equipmentGroup,
	equipmentMode,
	openInspect,
	openPlaybackPicker,
	playbackPicker,
	previewLayout,
	selectPlaybackClip,
	DEMO_COUNT,
	skipTips,
	editDemoFixture
} from './immersive-helpers.ts';
import { layout } from '../../src/studio/experience/geometry.ts';
import { focalSlot, pickFacings } from '../../src/studio/experience/lineup.ts';
import { DIRECTIONS, type DirectionName } from '../../src/lib/rig/rig.ts';
import { zip } from '../../src/lib/store/zip.ts';
import { makeImg } from '../../src/lib/image/png.ts';
import { decodePngBytes, encodePngBytes } from '../../src/lib/image/pngraw.ts';

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		try {
			localStorage.setItem('pixeldoll.agentKey', 'off');
		} catch {
			/* Opaque initial pages have no storage. */
		}
	});
	// Not about onboarding: tips sit over the controls these checks press.
	await skipTips(context);
	await context.route('https://*.pixellab.ai/**', async (route) => {
		await route.abort();
		expect(route.request().method(), 'Parity checks must never submit a paid request').toBe('GET');
	});
});

test('anchored popovers point at their triggers on all four sides', async ({ page }) => {
	await landing(page);
	const initialViewport = page.viewportSize()!;
	const options = page.getByRole('button', { name: 'More options', exact: true });
	const optionMenu = page.locator('#experience-options');
	const check = async (id: string, triggerSelector: string, side: string) => {
		const menu = page.locator(`#${id}`);
		await expect(menu).toHaveAttribute('data-side', side);
		await expect(menu).toHaveAttribute('data-positioned', '');
		await expect
			.poll(() => menu.evaluate((node) => node.contains(document.activeElement)))
			.toBe(true);
		const geometry = await menu.evaluate((node, selector) => {
			const panel = node.querySelector('.bu-popover-surface')!.getBoundingClientRect();
			const pointer = node.querySelector('.bu-popover-arrow')!.getBoundingClientRect();
			const trigger = document.querySelector(selector)!.getBoundingClientRect();
			const axis =
				node.getAttribute('data-side') === 'top' || node.getAttribute('data-side') === 'bottom'
					? 'x'
					: 'y';
			const pointerCenter =
				axis === 'x' ? pointer.x + pointer.width / 2 : pointer.y + pointer.height / 2;
			const triggerCenter =
				axis === 'x' ? trigger.x + trigger.width / 2 : trigger.y + trigger.height / 2;
			const path = node.querySelector<SVGPathElement>('.bu-popover-arrow path:last-child')!;
			const transform = path.getScreenCTM()!;
			const ends = [new DOMPoint(0, 8), new DOMPoint(12, 8)].map((point) =>
				point.matrixTransform(transform)
			);
			const side = node.getAttribute('data-side');
			const fill = node
				.querySelector<SVGPathElement>('.bu-popover-arrow path:first-child')!
				.getBBox();
			const base = new DOMPoint(fill.x + fill.width / 2, fill.y + fill.height).matrixTransform(
				transform
			);
			const overlap =
				side === 'bottom'
					? base.y - panel.top
					: side === 'top'
						? panel.bottom - base.y
						: side === 'right'
							? base.x - panel.left
							: panel.right - base.x;
			const border =
				side === 'bottom'
					? panel.top + 0.5
					: side === 'top'
						? panel.bottom - 0.5
						: side === 'right'
							? panel.left + 0.5
							: panel.right - 0.5;
			const seam = Math.max(
				...ends.map((point) => Math.abs((axis === 'x' ? point.y : point.x) - border))
			);
			return {
				panel: panel.toJSON(),
				pointer: pointer.toJSON(),
				delta: Math.abs(pointerCenter - triggerCenter),
				seam,
				overlap,
				hidden: node.hasAttribute('data-arrow-hidden')
			};
		}, triggerSelector);
		expect(geometry.hidden).toBe(false);
		expect(geometry.delta).toBeLessThanOrEqual(12);
		expect(geometry.seam).toBeLessThanOrEqual(1);
		expect(geometry.overlap, 'The arrow fill stays within the panel rim').toBeLessThanOrEqual(1.05);
		if (side === 'bottom')
			expect(geometry.pointer.bottom).toBeLessThanOrEqual(geometry.panel.top + 4);
		if (side === 'top')
			expect(geometry.pointer.top).toBeGreaterThanOrEqual(geometry.panel.bottom - 4);
		if (side === 'left')
			expect(geometry.pointer.left).toBeGreaterThanOrEqual(geometry.panel.right - 4);
		if (side === 'right')
			expect(geometry.pointer.right).toBeLessThanOrEqual(geometry.panel.left + 4);
		if (side === 'left') {
			await page.setViewportSize({ width: 900, height: initialViewport.height });
			await expect(menu).toHaveAttribute('data-side', 'left');
			await expect
				.poll(() =>
					menu.evaluate((node, selector) => {
						const pointer = node.querySelector('.bu-popover-arrow')!.getBoundingClientRect();
						const trigger = document.querySelector(selector)!.getBoundingClientRect();
						return Math.abs(pointer.y + pointer.height / 2 - trigger.y - trigger.height / 2);
					}, triggerSelector)
				)
				.toBeLessThanOrEqual(12);
		}
		await page.keyboard.press('Escape');
		await expect(menu).not.toBeVisible();
	};

	await options.click();
	await check('experience-options', '[popovertarget="experience-options"]', 'bottom');
	// A preferred placement above the header has no room; collision handling flips it below.
	await optionMenu.evaluate((node) => node.setAttribute('data-placement', 'top-end'));
	await options.click();
	await check('experience-options', '[popovertarget="experience-options"]', 'bottom');
	await optionMenu.evaluate((node) => node.setAttribute('data-placement', 'left-start'));
	await options.click();
	await check('experience-options', '[popovertarget="experience-options"]', 'left');
	await page.setViewportSize(initialViewport);

	const project = page.locator('.selected-name');
	await page
		.locator('#project-menu')
		.evaluate((node) => node.setAttribute('data-placement', 'right-start'));
	await project.click();
	await check('project-menu', '.selected-name', 'right');

	await page.setViewportSize({ width: 390, height: 844 });
	await page.locator('.customize-action').click();
	// On a phone the character menu opens from the name in the top bar, below it.
	await page
		.locator('#project-menu')
		.evaluate((node) => node.setAttribute('data-placement', 'bottom-start'));
	await page.locator('.name-menu').click();
	await check('project-menu', '.name-menu', 'bottom');
});

test('closing a popover with a clipped trigger restores focus to a visible control', async ({
	page
}) => {
	await landing(page);
	const opener = page.locator('.selected-name');
	const menu = page.locator('#project-menu');
	await opener.click();
	await expect(menu).toBeVisible();
	await opener.evaluate((element) => {
		const parent = element.parentElement!;
		parent.style.maxHeight = '0px';
		parent.style.overflow = 'hidden';
		window.dispatchEvent(new Event('scroll'));
	});
	await expect(menu).not.toBeVisible();
	await expect(opener).not.toBeFocused();
	await expect(page.locator('.experience-header button').first()).toBeFocused();
});

test('a control shows its hint on hover and on keyboard focus, and gets its title back', async ({
	page
}) => {
	await landing(page);
	const audio = page.getByRole('button', { name: 'Audio settings', exact: true }),
		hint = page.locator('.tooltip');
	await audio.hover();
	await expect(hint).toHaveText('Audio settings');
	// Without a title the browser does not show its own hint as well.
	await expect(audio).toHaveAttribute('title', '');
	await expect(hint, 'It has its place').toBeVisible();
	const box = (await hint.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
	await expect(hint, 'The hint stays while it is pointed at').toHaveCount(1);
	await page.mouse.move(box.x, box.y + 200);
	await expect(hint).toHaveCount(0);
	await expect(audio).toHaveAttribute('title', 'Audio settings');

	await audio.focus();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(audio).toBeFocused();
	await expect(hint).toHaveText('Audio settings');
	await page.keyboard.press('Escape');
	await expect(hint).toHaveCount(0);
});

const world = (page: Page) => page.locator('.world-stage');
/** The Play choices saved with a demo (Manifest.play), once a save has finished. */
const savedPlay = (page: Page, demo = 'fixture:s2') =>
	page.evaluate(async (demo) => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('pixeldoll');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		try {
			return await new Promise<unknown>((resolve, reject) => {
				const request = db.transaction('projects').objectStore('projects').get(`dress-${demo}`);
				request.onsuccess = () => resolve(request.result?.play ?? null);
				request.onerror = () => reject(request.error);
			});
		} finally {
			db.close();
		}
	}, demo);
const paintedStage = (page: Page) =>
	page.locator('.world-actors').evaluate(async (canvas: HTMLCanvasElement) => {
		// The stage resizes its canvas in its own animation frame, which runs before this one. Without the wait, a
		// one-facing rig (nothing else waits for a paint) could read the previous viewport's frame under load.
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const c = canvas.getContext('2d')!,
			data = c.getImageData(0, 0, canvas.width, canvas.height).data,
			scale = canvas.width / innerWidth;
		let left = Infinity,
			right = -Infinity,
			top = Infinity,
			bottom = -Infinity;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++)
				if (data[(y * canvas.width + x) * 4 + 3]) {
					top = Math.min(top, y / scale);
					left = Math.min(left, x / scale);
					right = Math.max(right, (x + 1) / scale);
					// The faint reflection aside, the lowest solid pixel: the ring, or the feet without one.
					if (data[(y * canvas.width + x) * 4 + 3] > 128)
						bottom = Math.max(bottom, (y + 1) / scale);
				}
		return { left, right, top, bottom };
	});
const selection = (page: Page) => page.getByRole('application', { name: /^Character selection\./ });
const modes = (page: Page) => page.getByRole('group', { name: 'Character view', exact: true });

async function landing(page: Page, url = '/') {
	// These checks start on Characters. A new visit would otherwise reopen Customize.
	if (page.url().startsWith('http'))
		await page.evaluate(() => localStorage.removeItem('pixeldoll.studio.destination'));
	await page.goto(url);
	// Loading the current address again is a refresh, which reopens a tab's Customize.
	const customizeAction = page.locator('.customize-action');
	await expect(customizeAction.or(world(page))).toBeVisible();
	if (await world(page).isVisible())
		await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect(customizeAction).toBeEnabled();
}

test('browser Back returns from Customize to Characters before leaving PixelDoll', async ({
	page
}) => {
	await page.route('**/before-pixeldoll', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<title>Previous page</title>' })
	);
	await page.goto('/before-pixeldoll');
	await landing(page);
	await page.locator('.customize-action').click();
	await expect(modes(page)).toBeVisible();
	await page.reload();
	await expect(modes(page)).toBeVisible();

	await page.goBack();
	await expect(selection(page)).toBeVisible();
	await page.reload();
	await expect(selection(page)).toBeVisible();
	await page.goForward();
	await expect(modes(page)).toBeVisible();
	await page.goBack();
	await expect(selection(page)).toBeVisible();
	await page.goBack();
	await expect(page).toHaveTitle('Previous page');
});

async function openEditableCopy(page: Page) {
	await landing(page);
	await page.locator('.customize-action').click();
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText('Adventurer copy');
}

/** Change the open character's saved record as another app on this origin could: rename, delete or break it. */
async function editOpenCharacterInStorage(
	page: Page,
	change: { name: string } | 'delete' | 'unreadable'
) {
	await page.evaluate(async (change) => {
		const id = history.state.projectId as string;
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open('pixeldoll');
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		try {
			await new Promise<void>((resolve, reject) => {
				const tx = db.transaction('projects', 'readwrite');
				const projects = tx.objectStore('projects');
				if (change === 'delete') projects.delete(id);
				else {
					const request = projects.get(id);
					request.onsuccess = () => {
						const character = request.result;
						if (change === 'unreadable') character.manifest.rig = null;
						else character.manifest.name = change.name;
						projects.put(character, id);
					};
				}
				tx.oncomplete = () => resolve();
				tx.onabort = () => reject(tx.error);
			});
		} finally {
			db.close();
		}
	}, change);
}

test('refresh restores Customize by character ID without mounting Characters', async ({ page }) => {
	await page.route('**/before-pixeldoll', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<title>Previous page</title>' })
	);
	await page.goto('/before-pixeldoll');
	await openEditableCopy(page);
	await editOpenCharacterInStorage(page, { name: 'Renamed in storage' });
	// A sheet open at the refresh is not restored; its history entry is consumed.
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const exportSheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await expect(exportSheet).toBeVisible();
	await page.addInitScript(() => {
		new MutationObserver((records) => {
			for (const { addedNodes } of records)
				for (const node of addedNodes)
					if (
						node instanceof Element &&
						(node.matches('.selection-world') || node.querySelector('.selection-world'))
					)
						document.documentElement.dataset.mountedCharacters = 'true';
		}).observe(document, { childList: true, subtree: true });
	});
	await page.setViewportSize({ width: 900, height: 900 });
	await page.reload();
	await expect(modes(page)).toBeVisible();
	await expect(page.locator('.name-text')).toHaveText('Renamed in storage');
	// The view switch is placed before the name loads and must move clear of it once it does.
	await expect
		.poll(async () => {
			const name = (await page.locator('.project-btn').boundingBox())!,
				views = (await modes(page).boundingBox())!;
			return views.x - (name.x + name.width);
		})
		.toBeGreaterThanOrEqual(12);
	await expect(page.locator('html')).not.toHaveAttribute('data-mounted-characters', 'true');
	await expect(modes(page).getByRole('button', { name: 'Preview', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(exportSheet).toHaveCount(0);
	// A character chosen after a sheet closed is the one a refresh reopens.
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await exportSheet.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(exportSheet).toHaveCount(0);
	await page.locator('.project-btn').click();
	await page.getByRole('menuitemradio', { name: 'Adventurer (demo)', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText('Adventurer Demo');
	await page.reload();
	await expect(page.locator('.name-text')).toHaveText('Adventurer Demo');
	await page.goBack();
	await expect(selection(page)).toBeVisible();
	await page.goForward();
	await expect(page.locator('.name-text')).toHaveText('Adventurer Demo');
	await page.goBack();
	await page.goBack();
	await expect(page).toHaveTitle('Previous page');
});

test('refresh falls back to Characters when the open character was deleted', async ({ page }) => {
	await openEditableCopy(page);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeVisible();
	await editOpenCharacterInStorage(page, 'delete');
	await page.reload();
	await expect(selection(page)).toBeVisible();
	await expect(page.locator('.customize-action')).toBeEnabled();
	await expect(page.locator('.character-row')).toHaveCount(DEMO_COUNT);
	await expect(page.getByText(/could not open that character/i)).toHaveCount(0);
	await page.goBack();
	await expect(selection(page)).toBeVisible();
	await page.goForward();
	await expect(selection(page)).toBeVisible();
	await page.reload();
	await expect(selection(page)).toBeVisible();
});

test('refresh falls back to Characters and says why when the open character is unreadable', async ({
	page
}) => {
	await openEditableCopy(page);
	await editOpenCharacterInStorage(page, 'unreadable');
	await page.reload();
	await expect(selection(page)).toBeVisible();
	await expect(page.locator('.customize-action')).toBeEnabled();
	await expect(page.getByText(/could not open that character/i)).toBeVisible();
	await page.reload();
	await expect(selection(page)).toBeVisible();
});

/** The character search shows once the list overflows or holds six or more characters; short fixtures make it scroll. */
async function revealCharacterSearch(page: Page) {
	const search = page.getByRole('searchbox', { name: 'Search characters', exact: true });
	if (!(await search.count()))
		await page.locator('.character-rows').evaluate((list) => {
			(list as HTMLElement).style.maxHeight = '40px';
		});
	await expect(search).toBeVisible();
	return search;
}

test('rapid clicks operate controls without selecting their labels', async ({ page }) => {
	await landing(page);
	await page.locator('.customize-action').click();
	const selected = () => page.evaluate(() => window.getSelection()?.toString());
	const wardrobe = page.getByRole('tab', { name: 'Wardrobe', exact: true });
	await expect(wardrobe).toHaveCSS('user-select', 'none');
	await wardrobe.getByText('Wardrobe', { exact: true }).dblclick();
	await expect(wardrobe).toHaveAttribute('aria-selected', 'true');
	expect(await selected()).toBe('');

	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Connect PixelLab…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	const remember = dialog.getByRole('switch', { name: 'Remember on this device' });
	const label = dialog.getByText('Remember on this device', { exact: true });
	const initial = await remember.isChecked();
	await remember.evaluate((control: HTMLInputElement) => {
		let changes = 0;
		control.addEventListener('change', () => (control.dataset.testChanges = String(++changes)));
	});
	await label.dblclick();
	expect(await selected()).toBe('');
	await expect(remember).toHaveAttribute('data-test-changes', '2');
	await expect(remember).toBeChecked({ checked: initial });
	await label.click();
	await expect(remember).toBeChecked({ checked: !initial });
	await remember.press('Space');
	await expect(remember).toBeChecked({ checked: initial });

	await dialog
		.getByText('Paste your Secret API key', { exact: true })
		.dblclick({ position: { x: 12, y: 8 } });
	expect(await selected()).toMatch(/^Paste\s*$/);
	const key = dialog.getByLabel('Paste your Secret API key', { exact: true });
	await key.fill('synthetic-key');
	await key.press('ControlOrMeta+a');
	expect(
		await key.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])
	).toEqual([0, 'synthetic-key'.length]);
	const notice = dialog.getByRole('link', { name: /Powered by PixelLab/ });
	await expect(notice).toBeVisible();
	await expect(notice).not.toHaveCSS('user-select', 'none');
	await page.keyboard.press('Escape');

	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const exportDialog = page.getByRole('dialog', { name: 'Export', exact: true });
	await expect(exportDialog.getByRole('radio', { name: 'PNG + JSON', exact: true })).toBeChecked();
	const godotLabel = exportDialog
		.getByRole('group', { name: 'Export format', exact: true })
		.getByText('Godot', { exact: true });
	await godotLabel.dblclick();
	await expect(exportDialog.getByRole('radio', { name: 'Godot', exact: true })).toBeChecked();
	expect(await selected()).toBe('');
	const files = exportDialog.locator('details', { hasText: 'Files included' });
	const summary = files.locator('summary');
	await expect(summary).toHaveCSS('user-select', 'none');
	await summary.dblclick({ position: { x: 30, y: 12 } });
	await expect(files).not.toHaveAttribute('open');
	expect(await selected()).toBe('');
	await summary.press('Enter');
	await expect(files).toHaveAttribute('open', '');
	const names = files.locator('pre');
	await expect(names).toBeVisible();
	await names.dblclick({ position: { x: 12, y: 8 } });
	expect((await selected())?.trim()).toBeTruthy();
});

test('the Characters panel keeps its Customize button on the edge margin and the saved side', async ({
	page
}) => {
	for (const [width, height] of [
		[1440, 900],
		[1920, 1080]
	]) {
		await page.setViewportSize({ width, height });
		await landing(page);
		const g = layout(width, height, 'characters');
		const action = (await page.locator('.customize-action').boundingBox())!;
		expect(action.y + action.height).toBeCloseTo(height - g.edge, 0);
		const library = (await page.locator('.cast-library').boundingBox())!;
		const nameplate = (await page.locator('.selected-name').boundingBox())!;
		expect(nameplate.x + nameplate.width).toBeLessThan(library.x);
	}
	// Characters and New character dock their panel on the saved side; a portrait sheet ignores it.
	await page.evaluate(() =>
		localStorage.setItem('pixeldoll.studioPanel', JSON.stringify({ side: 'left', autoHide: true }))
	);
	for (const [width, height] of [
		[1440, 900],
		[1024, 768],
		[844, 390],
		[390, 844]
	]) {
		await page.setViewportSize({ width, height });
		await landing(page);
		const g = layout(width, height, 'characters', 0, true, 'left');
		const library = (await page.locator('.cast-library').boundingBox())!;
		expect(library.x, `${width}×${height}`).toBeCloseTo(g.edge, 0);
		if (g.sheet) {
			expect(library.x + library.width).toBeCloseTo(width - g.edge, 0);
			continue;
		}
		expect(library.width).toBeCloseTo(g.rail, 0);
		const nameplate = (await page.locator('.selected-name').boundingBox())!;
		expect(nameplate.x).toBeGreaterThan(library.x + library.width);
		expect(Math.abs(nameplate.x + nameplate.width / 2 - g.feet.x)).toBeLessThanOrEqual(1);
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		const panel = page.getByRole('region', { name: 'New character', exact: true });
		await expect(panel).toBeVisible();
		const creation = (await panel.boundingBox())!;
		expect(creation.x).toBeCloseTo(library.x, 0);
		expect(creation.width).toBeCloseTo(library.width, 0);
		await page.getByRole('button', { name: 'Back to Characters', exact: true }).click();
		await expect(panel).toHaveCount(0);
	}
});

test('character list thumbnails stay left-aligned and sizes fit', async ({ page }) => {
	for (const [width, height] of [
		[1440, 900],
		[960, 800],
		[390, 844]
	]) {
		await page.setViewportSize({ width, height });
		await landing(page);
		for (const theme of ['dark', 'light']) {
			await page.evaluate(
				(value) => document.documentElement.setAttribute('data-theme', value),
				theme
			);
			const rows = page.locator('.character-rows .character-row');
			await expect(rows).toHaveCount(DEMO_COUNT);
			await expect(rows.first().locator('.character-thumbnail canvas')).toHaveCSS(
				'object-fit',
				'contain'
			);
			const sizes = rows.first().locator('.character-sizes');
			await expect(sizes.locator('span')).toHaveText([/^\d+×\d+ px body$/, '· 64×64 px frame']);
			const overflow = await sizes.evaluate((node) => {
				const bounds = node.getBoundingClientRect();
				const column = node.parentElement!.getBoundingClientRect();
				return [...node.children].map((label) => {
					const rect = label.getBoundingClientRect();
					return {
						right: Math.max(0, rect.right - bounds.right),
						bottom: Math.max(0, rect.bottom - Math.min(bounds.bottom, column.bottom))
					};
				});
			});
			expect(overflow, `${width}×${height} ${theme}`).toEqual([
				{ right: 0, bottom: 0 },
				{ right: 0, bottom: 0 }
			]);
			for (const row of await rows.all()) {
				const geometry = await row.evaluate((node) => {
					const style = getComputedStyle(node);
					const bounds = node.getBoundingClientRect();
					const thumbnail = node.firstElementChild!.getBoundingClientRect();
					return {
						inset: thumbnail.left - bounds.left,
						expected: parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
					};
				});
				expect(geometry.inset).toBeCloseTo(geometry.expected, 0);
			}
			const name = rows.first().locator('strong');
			// The New character action lives in the header now, so the name column is checked against its own facts.
			const alignedLeft = (await rows.first().locator('.character-sizes').boundingBox())!.x;
			expect((await name.boundingBox())!.x).toBeCloseTo(alignedLeft, 0);
			const longNameLeft = await name.evaluate((node) => {
				const longName = document.createElement('span');
				longName.textContent =
					'A long character name that should truncate instead of shifting columns';
				node.append(longName);
				const left = node.getBoundingClientRect().left;
				longName.remove();
				return left;
			});
			expect(longNameLeft).toBeCloseTo(alignedLeft, 0);
		}
	}
});

test('the PixelDoll mark shares the Customize back icon inset and center', async ({ page }) => {
	for (const [width, height] of [
		[1440, 900],
		[320, 568],
		[844, 390]
	]) {
		await page.setViewportSize({ width, height });
		await landing(page);
		const mark = page.locator('.identity img');
		for (const theme of ['dark', 'light']) {
			await page.evaluate((value) => localStorage.setItem('pixeldoll.theme', value), theme);
			await landing(page);
			await expect(mark).toHaveAttribute('alt', 'PixelDoll');
			await expect(mark).toHaveAttribute(
				'src',
				theme === 'dark' ? /brand\/inline\.svg/ : /brand\/inline-light\.svg/
			);
			await expect(mark).toHaveJSProperty('naturalWidth', 620);
			const box = (await mark.boundingBox())!;
			expect(box.width).toBeGreaterThanOrEqual(110);
			expect(box.width / box.height).toBeCloseTo(620 / 176, 1);
			// The version stays out of the bar and lives in the button's native tooltip with the About destination.
			const identityTitle = await page.locator('.identity').getAttribute('title');
			expect(identityTitle).toMatch(/^v\d+\.\d+\.\d+/);
			expect(identityTitle).toContain('\n');
			expect(identityTitle).toContain('About');
			const { scrollWidth, clientWidth } = await page
				.locator('.experience-header')
				.evaluate((header) => ({
					scrollWidth: header.scrollWidth,
					clientWidth: header.clientWidth
				}));
			expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
		}
		const markBox = (await mark.boundingBox())!;
		await page.locator('.customize-action').click();
		const back = page.locator('.header-back svg');
		await expect(back).toBeVisible();
		const backBox = (await back.boundingBox())!;
		expect(markBox.x).toBeCloseTo(backBox.x, 0);
		expect(markBox.y + markBox.height / 2).toBeCloseTo(backBox.y + backBox.height / 2, 0);
	}
});

test('view tabs keep equal widths and never move when switching views', async ({ page }) => {
	for (const [width, height] of [
		[1440, 900],
		[960, 800],
		[390, 844]
	]) {
		await page.setViewportSize({ width, height });
		await landing(page);
		await page.locator('.customize-action').click();
		const tabs = modes(page).getByRole('button');
		const boxes = () =>
			tabs.evaluateAll((all) =>
				all.map((tab) => {
					const r = tab.getBoundingClientRect(),
						label = tab.querySelector('.bu-tab-label')!.getBoundingClientRect();
					return [r.x, r.width, label.x, label.width].map((n) => Math.round(n * 10) / 10);
				})
			);
		const first = await boxes();
		const widths = first.map((b) => b[1]);
		expect(Math.max(...widths) - Math.min(...widths), `equal view tabs at ${width}px`).toBeLessThan(
			1
		);
		for (const name of ['Top-down', 'Side-scroller', 'Preview']) {
			await modes(page).getByRole('button', { name, exact: true }).click();
			await expect(modes(page).getByRole('button', { name, exact: true })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			expect(await boxes(), `${name} keeps every tab in place at ${width}px`).toEqual(first);
		}
	}
});

test('full screen includes the whole app and survives screen changes, dialogs and external exit', async ({
	page
}) => {
	await landing(page);
	const enter = page.getByRole('button', { name: 'Enter full screen', exact: true });
	const exit = page.getByRole('button', { name: 'Exit full screen', exact: true });
	const rootIsFullscreen = () =>
		page.evaluate(() => document.fullscreenElement === document.documentElement);
	await expect(enter).toBeVisible();
	expect(await rootIsFullscreen()).toBe(false);
	expect(await enter.evaluate((node) => node.nextElementSibling?.getAttribute('aria-label'))).toBe(
		'More options'
	);
	await enter.focus();
	await page.keyboard.press('Enter');
	await expect.poll(rootIsFullscreen).toBe(true);
	await expect(exit).toBeEnabled();
	await page.locator('.customize-action').click();
	for (const mode of ['Preview', 'Top-down', 'Side-scroller']) {
		await modes(page).getByRole('button', { name: mode, exact: true }).click();
		await expect(exit).toBeVisible();
		expect(await rootIsFullscreen()).toBe(true);
	}
	// Some browsers consume Escape before dispatching keydown; if delivered, it must not navigate.
	await world(page).dispatchEvent('keydown', { key: 'Escape', bubbles: true });
	await expect(modes(page)).toBeVisible();
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await expect(page.locator('#experience-options')).toBeVisible();
	await page.getByRole('button', { name: 'Activity…', exact: true }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	expect(await rootIsFullscreen()).toBe(true);
	await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
	// Browser-owned exits (Escape, tab switching) update state without a click on our control.
	await page.evaluate(() => document.exitFullscreen());
	await expect(enter).toBeVisible();
	await enter.click();
	await expect(exit).toBeEnabled();
	await exit.click();
	await expect.poll(rootIsFullscreen).toBe(false);
	await expect(enter).toBeEnabled();
});

test('full screen stays reachable from the header or More on narrow and landscape screens', async ({
	page
}) => {
	await landing(page);
	for (const viewport of [
		{ width: 320, height: 568 },
		{ width: 360, height: 800 },
		{ width: 390, height: 844 },
		{ width: 568, height: 320 },
		{ width: 667, height: 375 },
		{ width: 844, height: 390 },
		{ width: 768, height: 1024 },
		{ width: 1024, height: 768 },
		{ width: 920, height: 600 },
		{ width: 1101, height: 600 },
		{ width: 1280, height: 720 },
		{ width: 1920, height: 1080 },
		{ width: 2560, height: 1080 }
	]) {
		await page.setViewportSize(viewport);
		for (const studio of [false, true]) {
			if (studio) await page.locator('.customize-action').click();
			const toggle = page.getByRole('button', { name: 'Enter full screen', exact: true });
			const more = page.getByRole('button', { name: 'More options', exact: true });
			const headerAction = page.locator('[data-trail="toolbar.fullscreen"]');
			if (!(await headerAction.isVisible())) await more.click();
			await expect(toggle).toBeInViewport();
			const box = (await toggle.boundingBox())!;
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
			// A real pointer activation also detects overlapping header controls or navigation tabs.
			await toggle.click();
			await expect
				.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement))
				.toBe(true);
			const exit = page.getByRole('button', { name: 'Exit full screen', exact: true });
			// Fullscreen enters before the button label updates. Choose its placement independently.
			if (!(await headerAction.isVisible())) await more.click();
			await exit.click();
			await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
			if (studio) await page.locator('.header-back').click();
		}
	}
	// New character moves only Full screen and Audio into More, so a phone's divider must not stand alone there.
	for (const width of [320, 390]) {
		await page.setViewportSize({ width, height: 844 });
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const surface = page.locator('#experience-options > .menu-surface');
		await expect(surface).toBeVisible();
		await expect
			.poll(() =>
				surface.evaluate((menu) => {
					const shown = [...menu.children].filter((child) => child.checkVisibility());
					return shown.some((child, i) => child.tagName === 'HR' && shown[i + 1]?.tagName === 'HR');
				})
			)
			.toBe(false);
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Back to Characters', exact: true }).click();
	}
});

test('full screen failures surface without changing the action and allow retry', async ({
	page
}) => {
	await landing(page);
	const enter = page.getByRole('button', { name: 'Enter full screen', exact: true });
	await page.evaluate(() => {
		document.documentElement.requestFullscreen = () => Promise.reject(new TypeError('Denied'));
	});
	await enter.click();
	await expect(page.getByRole('alert')).toContainText('Could not enter full screen.');
	await expect(enter).toBeEnabled();
	await page.evaluate(() => {
		delete (document.documentElement as Partial<HTMLElement>).requestFullscreen;
	});
	await enter.click();
	const exit = page.getByRole('button', { name: 'Exit full screen', exact: true });
	await expect(exit).toBeEnabled();
	await page.evaluate(() => {
		document.exitFullscreen = () => Promise.reject(new TypeError('Denied'));
	});
	await exit.click();
	await expect(page.getByRole('alert')).toContainText('Could not exit full screen.');
	await expect(exit).toBeEnabled();
	await page.evaluate(() => {
		delete (document as Partial<Document>).exitFullscreen;
	});
	await exit.click();
	await expect(enter).toBeEnabled();
});

test('full screen and view navigation stay separate while Activity is in the header', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.locator('.customize-action').click();
	// A presentation-only running draft on another rig shows Activity without scheduling any work.
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.gens.push({
			phase: 'running',
			draft: { rigId: 'fullscreen-layout', spec: { id: 'fullscreen-layout' } },
			input: { slot: 'head' }
		});
	});
	// Running work marks More with a dot instead of adding a bar control.
	const more = page.getByRole('button', { name: 'More options', exact: true });
	const menu = page.locator('#experience-options');
	const activity = menu.getByRole('button', { name: /^Activity/ });
	const activityDot = activity.locator('.attention-dot');
	await expect(more).toHaveAccessibleDescription('Work is running in Activity');
	await more.click();
	await expect(activity).toHaveAccessibleDescription('Work is running in Activity');
	await expect(activityDot).toBeVisible();
	const runningColor = await more.evaluate(
		(button) => getComputedStyle(button, '::after').backgroundColor
	);
	await expect(activityDot).toHaveCSS('background-color', runningColor);
	await page.keyboard.press('Escape');
	for (const width of [320, 360, 390, 760, 920, 1024, 1101, 1279, 1280, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		// The switch re-centers on the character one frame after a resize (ResizeObserver), so let it settle.
		const overlap = () =>
			modes(page).evaluate((nav) => {
				const bounds = nav.getBoundingClientRect();
				// The view tabs now live in the header; only the other header controls must stay clear of them.
				return [...document.querySelectorAll('.experience-header button')].some((button) => {
					if (nav.contains(button)) return false;
					const rect = button.getBoundingClientRect();
					return (
						rect.width > 0 &&
						rect.height > 0 &&
						rect.left < bounds.right &&
						rect.right > bounds.left &&
						rect.top < bounds.bottom &&
						rect.bottom > bounds.top
					);
				});
			});
		await expect
			.poll(overlap, { message: `View navigation overlaps header at ${width}px` })
			.toBe(false);
		// Narrow bars keep Export and move Full screen into More, where it still works.
		if (await page.locator('.experience-header .header-fullscreen').isVisible()) {
			await page.getByRole('button', { name: 'Enter full screen', exact: true }).click();
			await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
		} else {
			await page.locator('.experience-header [popovertarget="experience-options"]').click();
			await expect(
				page.locator('#experience-options').getByRole('button', { name: 'Enter full screen' })
			).toBeVisible();
			await page.keyboard.press('Escape');
		}
	}
	await page.evaluate(async () => {
		const statePath = '/src/studio/state.svelte.ts';
		const syncPath = '/src/lib/sync/connection.ts';
		const { gens } = await import(statePath);
		const { studioHooks } = await import(syncPath);
		gens.find(
			(job: { draft: { rigId: string } }) => job.draft.rigId === 'fullscreen-layout'
		).phase = 'failed';
		studioHooks.attention(true);
	});
	await expect(more).toHaveAccessibleDescription(
		'Work in Activity needs attention Cloud Sync needs your attention'
	);
	await more.click();
	const cloudDot = menu
		.getByRole('button', { name: /Settings.*Cloud Sync needs your attention/ })
		.locator('.attention-dot');
	await expect(activity).toHaveAccessibleDescription('Work in Activity needs attention');
	await expect(activityDot).toBeVisible();
	await expect(cloudDot).toBeVisible();
	await expect(activityDot).not.toHaveCSS('background-color', runningColor);
	await expect(activityDot).toHaveCSS(
		'background-color',
		await more.evaluate((button) => getComputedStyle(button, '::after').backgroundColor)
	);
	await expect(cloudDot).toHaveCSS('background-color', runningColor);
});

test('full screen hides when unsupported or prohibited', async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(document, 'fullscreenEnabled', { value: false });
	});
	await landing(page);
	await expect(page.locator('.header-fullscreen')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'More options', exact: true })).toBeVisible();
});

test('PWA fullscreen launch hides an unusable toggle while standalone permits it', async ({
	page
}) => {
	await page.addInitScript(() => {
		const match = window.matchMedia.bind(window);
		const display = match('(display-mode: fullscreen)');
		Object.defineProperty(display, 'matches', { value: true, configurable: true });
		const standalone = match('(display-mode: standalone)');
		Object.defineProperty(standalone, 'matches', { get: () => !display.matches });
		window.matchMedia = (query) =>
			query === '(display-mode: fullscreen)'
				? display
				: query === '(display-mode: standalone)'
					? standalone
					: match(query);
	});
	await landing(page);
	await expect(page.locator('.header-fullscreen')).toHaveCount(0);
	await page.evaluate(() => {
		const display = matchMedia('(display-mode: fullscreen)');
		Object.defineProperty(display, 'matches', { value: false });
		display.dispatchEvent(new Event('change'));
	});
	await page.getByRole('button', { name: 'Enter full screen', exact: true }).click();
	await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Enter full screen', exact: true })).toBeEnabled();
});

test('live coverage stays in the world notes while movement diagnostics respect error priority', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.locator('.customize-action').click();
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		const manifest = s.store.project.manifest;
		const head = manifest.items.find((item: { slot: string }) => item.slot === 'head');
		head.coverage = [];
		s.doc.items[head.slot] = head.id;
		s.doc.rev++;
	});
	const notice = page.locator('.toast');
	// Walking shows the Walk note; the hat has no Standing frames either, so the still pose has its own.
	const coverageNote = page
		.locator('.stage-toast')
		.filter({ hasText: /1 item hidden: missing Walk frames/ });
	const desktop = page.viewportSize()!;
	for (const mode of ['Side-scroller', 'Top-down']) {
		await page.setViewportSize(mode === 'Side-scroller' ? { width: 568, height: 320 } : desktop);
		await modes(page).getByRole('button', { name: mode, exact: true }).click();
		await world(page).focus();
		await page.keyboard.down('ArrowRight');
		try {
			await expect
				.poll(() => world(page).evaluate((el) => Number(el.dataset.position!.split(',')[0])))
				.toBeGreaterThan(0);
			await expect(coverageNote).toBeVisible();
			await expect(notice).toHaveCount(0);
		} finally {
			await page.keyboard.up('ArrowRight');
		}
	}
	await page.evaluate(async () => {
		const path = '/src/studio/state.svelte.ts',
			s = await import(path);
		s.store.project.manifest.rig.directions.push({ id: 'notification-fixture' });
		s.doc.rev++;
		s.toast('Could not save your work.', { tone: 'danger' });
	});
	await expect(notice.getByRole('alert')).toContainText('Could not save your work.');
	// The demo has no Idle, so stopping plays its Standing state, a one-frame clip.
	await expect(world(page)).toHaveAttribute('data-presentation', 'animation');
	await expect(world(page)).toHaveAttribute('data-clip', 'default');
	await notice.getByRole('button', { name: 'Dismiss notification' }).click();
	await expect(notice.locator('[data-tone]')).toHaveAttribute('data-tone', 'warning');
	await expect(notice).toContainText('Unknown direction: notification-fixture');
	await expect(
		notice.getByRole('button', { name: 'Report this problem', exact: true })
	).toBeVisible();
	await expect(notice).not.toContainText('item hidden');
	await notice.getByRole('button', { name: 'Dismiss notification' }).click();
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	await expect(notice).toHaveCount(0);
});

test('live views show a character error in the app toast, not the stage toasts', async ({
	page
}, info) => {
	const dev = info.config.projects.find((p) => p.name === 'browser-selftests')!.use.baseURL!;
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.locator('.customize-action').click();
	const panel = page.locator('.sheet-layout .equipment-rail');
	const text = 'Could not open this character.';
	const error = page.locator('.toast').filter({ hasText: text });
	const setError = (value: string) =>
		page.evaluate(async (value) => {
			const path = '/src/studio/state.svelte.ts';
			const { doc } = await import(path);
			doc.error = value;
		}, value);
	for (const mode of ['Top-down', 'Side-scroller']) {
		await modes(page).getByRole('button', { name: mode, exact: true }).click();
		const before = await panel.boundingBox();
		expect(before).not.toBeNull();
		await setError(text);
		await expect(error).toBeVisible();
		await expect(page.locator('.stage-toast').filter({ hasText: text })).toHaveCount(0);
		expect(await panel.boundingBox()).toEqual(before);
		await error.getByRole('button', { name: 'Dismiss notification' }).click();
		await expect(error).toHaveCount(0);
		await setError('');
	}
});

test('screen transitions preserve world keyboard focus while creator fields remain native', async ({
	page
}) => {
	await landing(page);
	await expect(selection(page)).toBeFocused();
	expect(await selection(page).evaluate((el) => getComputedStyle(el, '::after').content)).toBe(
		'none'
	);
	await page.keyboard.press('Enter');
	await expect(world(page)).toBeFocused();
	expect(await world(page).evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none');
	await page.keyboard.press('ArrowLeft');
	await expect(world(page)).toHaveAttribute('data-facing', 'west');
	for (const mode of ['Preview', 'Top-down', 'Side-scroller']) {
		await page.getByRole('button', { name: mode, exact: true }).click();
		// A dress step to undo, made with Equipped's Random look; the bar's history keeps the world's focus.
		await page.locator('.overview-head').hover();
		await page.getByRole('button', { name: 'More actions for Equipped', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Random look', exact: true }).click();
		await world(page).focus();
		await page.keyboard.down('a');
		await expect(world(page)).toHaveAttribute('data-facing', 'west');
		await page.keyboard.up('a');
		await page.locator('.header-undo').click();
		await expect(world(page)).toBeFocused();
		await page.locator('.header-redo').click();
		await expect(world(page)).toBeFocused();
	}
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	// The prompt moved into the name menu, which Escape closes before the world leaves for Characters.
	await page.locator('.name-menu').click();
	const menu = page.locator('#project-menu');
	await expect(menu.locator('.menu-prompt-text')).toBeVisible();
	const copy = menu.getByRole('menuitem', { name: 'Copy prompt', exact: true });
	await expect(copy).toBeVisible();
	const current = menu.locator('[role=menuitemradio][aria-checked="true"]');
	const connect = menu.getByRole('menuitem', { name: /^Connect PixelLab/ });
	const last = menu.getByRole('menuitem', { name: 'Character selection', exact: true });
	await expect(current).toBeFocused();
	// The open character's Rename, copy and Trash are in its own ⋮ (where the demo's locked Trash keeps its reason), so
	// the next command after the other demos is Connect.
	for (let step = 0; step < DEMO_COUNT; step++) await page.keyboard.press('ArrowDown');
	await expect(connect).toBeFocused();
	for (let step = 0; step < DEMO_COUNT; step++) await page.keyboard.press('ArrowUp');
	await expect(current).toBeFocused();
	// That menu is a key away, like any row's: the demo's locked Trash keeps its reason there.
	await page.keyboard.press('Shift+F10');
	const own = page.getByRole('menu', { name: /^Actions for / });
	const locked = own.getByRole('menuitem', { name: 'Move to Trash…', exact: true });
	await expect(locked).toHaveAccessibleDescription(
		'The demo character can’t be moved to the Trash'
	);
	// Escape closes only that menu and, like any row's, returns to its ⋮.
	await expect(own.locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(own).toBeHidden();
	await expect(menu.getByRole('button', { name: /^More actions for Adventurer/ })).toBeFocused();
	await page.keyboard.press('Home');
	await expect(copy).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(current).toBeFocused();
	await page.keyboard.press('End');
	await expect(last).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(copy).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(last).toBeFocused();
	// A character's nested Actions menu keeps its arrows instead of handing them to the project menu.
	const currentName = (await current.getAttribute('aria-label'))!;
	const more = menu.getByRole('button', {
		name: `More actions for ${currentName}`,
		exact: true
	});
	await more.click();
	const actions = page.getByRole('menu', { name: `Actions for ${currentName}`, exact: true });
	const details = actions.getByRole('menuitem', { name: 'View and edit…', exact: true });
	await expect(details).toBeFocused();
	await page.keyboard.press('ArrowUp');
	// Like every menu, its locked Move to Trash row stays in the sequence, so its reason is reachable.
	await expect(
		actions.getByRole('menuitem', { name: 'Move to Trash…', exact: true })
	).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(details).toBeFocused();
	await more.click();
	await expect(actions).not.toBeVisible();
	await expect(menu).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).not.toBeVisible();
	await expect(page.locator('.name-menu')).toBeFocused();
	await world(page).focus();
	await expect(world(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(selection(page)).toBeFocused();
	const create = page.getByRole('button', { name: 'New character', exact: true }).first();
	await create.focus();
	await page.keyboard.press('Enter');
	const panel = page.getByRole('region', { name: 'New character', exact: true });
	const name = panel.getByRole('textbox', { name: 'Character name (optional)', exact: true });
	await name.fill('Keyboard draft');
	await page.keyboard.press('ArrowLeft');
	await expect(name).toBeFocused();
	// Leaving keeps the typed draft for the next visit, without asking.
	await page.getByRole('button', { name: 'Back to Characters', exact: true }).click();
	await expect(panel).toHaveCount(0);
	await expect(create).toBeFocused();
	await expect(selection(page)).toBeVisible();
	await page.locator('.customize-action').click();
	await expect(world(page)).toBeFocused();
});

test('dismissing a top-bar sheet on the world returns keyboard control to the world', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	await expect(world(page)).toBeFocused();
	await page.getByRole('button', { name: 'Mount settings', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await expect(settings).toBeVisible();
	await page.mouse.click(5, 5);
	await expect(settings).toHaveCount(0);
	await expect(world(page)).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(world(page)).toHaveAttribute('data-facing', 'west');
});

test('Preview resolves partial chord releases, preserves pause and clip selection, and rejects stale repeats', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	// The demo opens on its one-frame Standing; Walk plays, so it can be paused.
	await page
		.getByRole('tablist', { name: 'Customization panels' })
		.getByRole('tab', { name: 'Moves', exact: true })
		.click();
	await page.locator('.move-row').filter({ hasText: 'Walk' }).click();
	const clip = playbackPicker(page);
	const original = (await clip.getAttribute('value'))!;
	const pause = page.getByRole('button', { name: 'Pause', exact: true });
	await pause.click();
	await world(page).focus();
	await page.keyboard.down('w');
	await page.keyboard.down('d');
	await expect(world(page)).toHaveAttribute('data-facing', 'north');
	await page.keyboard.up('w');
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await page.keyboard.up('d');
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await page.keyboard.down('d');
	await page.keyboard.down('a');
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await page.keyboard.up('d');
	await expect(world(page)).toHaveAttribute('data-facing', 'west');
	await page.keyboard.up('a');
	await expect(clip).toHaveAttribute('value', original);
	await expect(page.getByRole('button', { name: 'Mount settings', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	await expect(world(page)).toHaveAttribute('data-position', '0.00,0.00');
	await page.getByRole('button', { name: 'More options', exact: true }).focus();
	await world(page).focus();
	await world(page).dispatchEvent('keydown', { key: 'd', repeat: true });
	await expect(world(page)).toHaveAttribute('data-facing', 'west');
	await page.keyboard.up('d');
});

test('Moves preserves paused Preview and Side-scroller enters using an authored horizontal facing', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	const pause = page.getByRole('button', { name: 'Pause', exact: true });
	await page
		.getByRole('tablist', { name: 'Customization panels' })
		.getByRole('tab', { name: 'Moves', exact: true })
		.click();
	// The demo opens on its one-frame Standing; pause Walk, which plays.
	await page.locator('.move-row').filter({ hasText: 'Walk' }).click();
	await pause.click();
	await page.locator('.move-row').filter({ hasText: 'Cross punch' }).click();
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Face north', exact: true }).click();
	await expect(world(page)).toHaveAttribute('data-presentation', 'still');
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await expect(playbackPicker(page)).toHaveAttribute('value', 'cross-punch');
	await modes(page).getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await expect(world(page)).toHaveAttribute('data-position', '0.00,0.00');
	await modes(page).getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Face north', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'Face south', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

const canvasPixels = (target: Locator, sample: 'color' | 'silhouette' = 'color') =>
	target.evaluate(async (canvas: HTMLCanvasElement, sample) => {
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
		);
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
		const pixels =
			sample === 'color' ? data : data.map((value, i) => Number(i % 4 === 3 && value > 0));
		return new Uint8Array(await crypto.subtle.digest('SHA-256', pixels.buffer)).join(',');
	}, sample);

// Observe before acting so a slow worker can't miss the brief mark between assertions.
async function showsGearMark(page: Page, mark: string, act: () => Promise<void>) {
	await world(page).evaluate((stage, expected) => {
		delete stage.dataset.sawGear;
		const observer = new MutationObserver(() => {
			if (stage.dataset.gearMark !== expected) return;
			stage.dataset.sawGear = expected;
			observer.disconnect();
		});
		observer.observe(stage, { attributes: true, attributeFilter: ['data-gear-mark'] });
	}, mark);
	await act();
	await expect(world(page)).toHaveAttribute('data-saw-gear', mark);
}

test('clicking an item drawn on the Preview hero selects its Wardrobe tile without wearing or turning', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	// The demo opens on its one-frame Standing, which holds still with nothing to pause.
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	await expect(world(page)).toHaveAttribute('data-facing', 'south');
	const pixels = () => canvasPixels(page.locator('.world-actors'));
	const plain = await pixels();
	// Opening an Equipped slot identifies what is worn, including on the keyboard.
	const head = page.locator('[data-equipped-slot="head"]');
	await page.getByRole('button', { name: 'More actions for Equipped', exact: true }).focus();
	await page.keyboard.press('Tab');
	await expect(head).toBeFocused();
	await expect(world(page)).toHaveAttribute('data-gear-mark', 'helmet_steel');
	await page.locator('[data-equipped-slot="back"]').hover();
	await expect(world(page)).toHaveAttribute('data-gear-mark', 'cape_red');
	await page.mouse.move(1, 1);
	await expect(world(page)).toHaveAttribute('data-gear-mark', 'helmet_steel');
	// Scrolling does not blur an offscreen control. Its marker still has to leave.
	const list = page.locator('#wardrobe-list');
	await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
	await expect(head).toBeFocused();
	await expect(world(page)).not.toHaveAttribute('data-gear-mark');
	await list.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
	await page.keyboard.press('Enter');
	const picker = page.locator('#equipped-picker');
	await expect(picker).toBeVisible();
	await expect(world(page)).toHaveAttribute('data-gear-mark', 'helmet_steel');

	const helmet = await pixels();
	expect(helmet).not.toBe(plain);
	// Find a pixel only the cape shows: the hover mark names the item under a mouse.
	const point = await world(page).evaluate(async (stage) => {
		const box = stage.getBoundingClientRect();
		for (let y = box.top; y < box.bottom; y += 4)
			for (let x = box.left; x < box.right; x += 4) {
				stage.dispatchEvent(
					new PointerEvent('pointermove', {
						clientX: x,
						clientY: y,
						pointerType: 'mouse',
						bubbles: true
					})
				);
				if (stage.dataset.hoverItem === 'cape_red') return { x, y };
			}
		return null;
	});
	expect(point, 'the south hero draws the cape').not.toBeNull();

	// A competing cape hover must not draw another set of corners behind the open picker.
	await page.mouse.move(point!.x, point!.y);
	await expect(world(page)).toHaveAttribute('data-hover-item', 'cape_red');
	expect(await pixels()).toBe(helmet);
	await page.mouse.move(1, 1);
	await page.keyboard.press('Escape');
	await expect(picker).toBeHidden();
	await expect(world(page)).not.toHaveAttribute('data-gear-mark');
	expect(await pixels()).toBe(plain);
	await checkPickerHover(head, picker, 'helmet_steel');
	await head.click();
	await showsGearMark(page, 'hat_wizard', () => picker.locator('[data-tile="hat_wizard"]').click());
	await expect(picker).toBeVisible();
	await expect(picker.locator('[data-tile="hat_wizard"]')).toHaveAttribute('aria-pressed', 'true');
	await page.mouse.click(1, 1);
	await expect(picker).toBeHidden();
	await expect(world(page)).not.toHaveAttribute('data-gear-mark');
	// A parked mouse must not take back the marker after a keyboard swap.
	await head.click();
	await expect(picker.locator('[data-tile="hat_wizard"]')).toBeFocused();
	await picker.locator('[data-tile="helmet_steel"]').focus();
	await page.mouse.move(point!.x, point!.y);
	await expect(world(page)).toHaveAttribute('data-hover-item', 'cape_red');
	await showsGearMark(page, 'helmet_steel', () => page.keyboard.press('Enter'));
	await expect(picker).toBeVisible();
	await expect(world(page)).toHaveAttribute('data-gear-mark', 'helmet_steel');
	await page.keyboard.press('Escape');
	await expect(picker).toBeHidden();
	await expect(world(page)).not.toHaveAttribute('data-hover-item');
	await expect(world(page)).not.toHaveAttribute('data-gear-mark');
	// A search that hides the cape's tile gives way, so the click still lands on it.
	const search = page.getByRole('searchbox', { name: 'Search wardrobe' });
	await search.fill('helmet');
	const tile = page.locator('[data-tile="cape_red"]');
	await expect(tile).toHaveCount(0);
	await page.mouse.click(point!.x, point!.y);
	await expect(search).toHaveValue('');
	await expect(tile).toBeFocused();
	await expect(tile).toBeInViewport();
	await expect(tile).toHaveAttribute('aria-pressed', 'true');
	await expect(world(page)).toHaveAttribute('data-facing', 'south');

	// A drag from the same item turns the character and selects nothing; Escape puts the facing back.
	await search.fill('helmet');
	const dragRight = async () => {
		await page.mouse.move(point!.x, point!.y);
		await page.mouse.down();
		await page.mouse.move(point!.x + 90, point!.y, { steps: 6 });
		await expect(world(page)).toHaveAttribute('data-facing', 'east');
	};
	await dragRight();
	await page.keyboard.press('Escape');
	await expect(world(page)).toHaveAttribute('data-facing', 'south');
	await page.mouse.up();
	await dragRight();
	await page.mouse.up();
	await page.mouse.move(point!.x, point!.y);
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await expect(search).toHaveValue('helmet');
	// A press that left the stage before it turned is over: a later drag from beside the stage turns nothing.
	const edge = await world(page).evaluate((stage) => {
		const box = stage.getBoundingClientRect();
		const y = box.top + box.height / 2;
		// The stage takes input past its box, up to the Wardrobe.
		let x = box.right;
		while (stage.contains(document.elementFromPoint(x + 1, y))) x++;
		return { x, y, above: box.top + box.height / 8 };
	});
	// Beside the character, the angle around it turns it: from its right to above its head.
	const dragAbove = async (x: number) => {
		await page.mouse.move(x, edge.y);
		await page.mouse.down();
		await page.mouse.move(point!.x, edge.above, { steps: 6 });
	};
	await page.mouse.move(edge.x, edge.y);
	await page.mouse.down();
	await page.mouse.move(edge.x + 5, edge.y);
	await page.mouse.up();
	await dragAbove(edge.x + 5);
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await page.mouse.up();
	await dragAbove(edge.x);
	await expect(world(page)).toHaveAttribute('data-facing', 'north');
	await page.mouse.up();
});

test('one Mount toggle follows facing and movement across Preview, Top-down and Side-scroller', async ({
	page
}) => {
	await page.setViewportSize({ width: 1920, height: 900 });
	// The Adventurer rides the default Griffin.
	await editDemoFixture(page, (fixture) => {
		const animation = fixture.rig.animations.find((entry: { id: string }) => entry.id === 'walk');
		const points = ['LEFT', 'RIGHT'].flatMap((side, index) =>
			['HIP', 'KNEE', 'LEG'].map((joint, row) => ({
				label: `${side} ${joint}`,
				x: 0.4 + index * 0.2,
				y: 0.55 + row * 0.15
			}))
		);
		points.push(
			...['LEFT', 'RIGHT'].flatMap((side, index) =>
				['ELBOW', 'ARM'].map((joint, row) => ({
					label: side + ' ' + joint,
					x: 0.2 + index * 0.6,
					y: 0.35 + row * 0.15
				}))
			)
		);
		animation.sources = {
			east: { measured: Array.from({ length: animation.cells }, () => points) }
		};
		// A one-cell State drawn from Walk's first column stands in for a saved riding stance.
		fixture.rig.animations.push({
			id: 'riding',
			name: 'Sidesaddle',
			kind: 'state',
			cells: 1,
			loop: false,
			frames: [{ cell: 0, ms: 100 }]
		});
		const base = fixture.items.find((item: { id: string }) => item.id === fixture.rig.baseItem);
		base.layers[0].sheets.riding = base.layers[0].sheets.walk;
	});
	await landing(page);
	// Character selection has no mount button; F shows and hides the mount its cast rides.
	const toggle = page.locator('.mount-toggle');
	const hero = page.locator('.cast-character.chosen');
	await expect(toggle).toHaveCount(0);
	await expect(hero).not.toHaveAttribute('data-mounted');
	await selection(page).focus();
	const standingFit = await selection(page).getAttribute('data-scene-fit');
	await page.keyboard.press('f');
	await expect(hero).toHaveAttribute('data-mounted', 'true');
	await expect(selection(page)).toHaveAttribute('data-scene-fit', standingFit!);
	await page.keyboard.press('f');
	await expect(hero).not.toHaveAttribute('data-mounted');
	await page.keyboard.press('Enter');
	await pause(page);
	const inactiveMountColor = await toggle.evaluate((element) => getComputedStyle(element).color);
	const move = playbackPicker(page);
	await selectPlaybackClip(page, 'cross-punch');
	const picker = await openPlaybackPicker(page);
	const moves = await picker.getByRole('menuitemradio').count();
	// Every row shows its clip's body art; the trigger itself stays text only.
	await expect(picker.locator('.clip-art canvas')).toHaveCount(moves);
	await expect(move.locator('canvas')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(toggle).toHaveAccessibleName('Mount settings');
	await expect(toggle).toHaveAttribute('aria-haspopup', 'dialog');
	// Mount settings sits right of Inspect. While music plays, Audio sits immediately before Share.
	await expect(page.locator('.playback-bar .playback-inspect + .mount-toggle')).toHaveCount(1);
	await expect(
		page.locator('.header-actions > .header-undo + .header-redo + .header-audio + .header-share')
	).toHaveCount(1);
	// F shows and hides the mount in Preview too.
	await world(page).focus();
	await page.keyboard.press('f');
	await expect(toggle).toHaveAttribute('data-active', 'true');
	await page.keyboard.press('f');
	await expect(toggle).not.toHaveAttribute('data-active');
	// The mount icon opens the Mount page of Settings directly.
	const mountMenu = page.getByRole('dialog', { name: 'Settings' });
	const shown = mountMenu.getByRole('switch', { name: 'Show character mounted', exact: true });
	const closeMount = async () => {
		await page.keyboard.press('Escape');
		await expect(mountMenu).toBeHidden();
	};
	await toggle.click();
	await expect(mountMenu.getByRole('heading', { name: 'Mount', exact: true })).toBeVisible();
	await expect(shown).not.toBeChecked();
	await expect(world(page)).not.toHaveAttribute('data-mount');
	// The page previews the mount on its own, turning; with Show mount on, the open character rides it.
	const preview = mountMenu.locator('.mount-preview canvas');
	const painted = () =>
		preview.evaluate((canvas: HTMLCanvasElement) =>
			canvas
				.getContext('2d')!
				.getImageData(0, 0, canvas.width, canvas.height)
				.data.some((value, index) => index % 4 === 3 && value > 0)
		);
	await expect.poll(painted).toBe(true);
	await expect(preview).toHaveAttribute('data-rider', '');
	const firstFacing = await preview.getAttribute('data-facing');
	await expect(preview).not.toHaveAttribute('data-facing', firstFacing!, { timeout: 5000 });
	await shown.check();
	await expect(preview).toHaveAttribute('data-rider', 'fixture:s2');
	const playButton = mountMenu.getByRole('button', { name: 'Pause mount preview', exact: true });
	await playButton.click();
	await expect(
		mountMenu.getByRole('button', { name: 'Play mount preview', exact: true })
	).toBeVisible();
	const pausedFacing = await preview.getAttribute('data-facing');
	await page.waitForTimeout(1800);
	await expect(preview).toHaveAttribute('data-facing', pausedFacing!);
	await mountMenu.getByRole('button', { name: 'Play mount preview', exact: true }).click();
	await shown.uncheck();
	await shown.check();
	await expect
		.poll(() => toggle.evaluate((element) => getComputedStyle(element).color))
		.not.toBe(inactiveMountColor);
	await expect(toggle).toHaveAttribute('data-active', 'true');
	await shown.focus();
	const playing = await page
		.getByRole('button', { name: /^(Play|Pause)$/ })
		.getAttribute('aria-label');
	await page.keyboard.press('Space');
	await expect(shown).not.toBeChecked();
	await expect(shown).toBeFocused();
	await page.keyboard.press('Space');
	await expect(shown).toBeChecked();
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveAttribute(
		'aria-label',
		playing!
	);
	await closeMount();
	await expect(toggle).toBeFocused();
	// Closing Settings removes the preview with its drawing loop.
	await expect(page.locator('.mount-preview')).toHaveCount(0);
	for (const direction of ['south', 'east', 'north', 'west']) {
		await page.getByRole('button', { name: 'Face ' + direction, exact: true }).click();
		await expect(world(page)).toHaveAttribute(
			'data-mount',
			new RegExp('^character ' + direction + ' \\d+$')
		);
	}
	await expect(move).toHaveAttribute('value', 'cross-punch');
	await expect((await openPlaybackPicker(page)).getByRole('menuitemradio')).toHaveCount(moves);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Face east', exact: true }).click();
	await selectPlaybackClip(page, 'walk');
	await toggle.click();
	const legs = mountMenu.getByRole('radiogroup', { name: 'Hide leg', exact: true });
	const legMode = (name: string) => legs.getByRole('radio', { name, exact: true });
	await expect(legMode('Far leg')).toBeChecked();
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'far');
	await expect(world(page)).toHaveAttribute('data-mount-leg-source', 'measured');
	// The centered rider keeps its size. At 1920 the mounts cannot flank it without
	// clipping, so give the same mounted row room on both sides.
	await expect(world(page)).toHaveAttribute('data-lineup', 'east');
	await page.setViewportSize({ width: 2560, height: 900 });
	await expect
		.poll(
			async () =>
				((await world(page).getAttribute('data-lineup')) ?? '').split(' ').filter(Boolean).length
		)
		.toBeGreaterThan(1);
	await expect
		.poll(
			async () =>
				(await world(page).getAttribute('data-mounted-lineup')) ===
				(await world(page).getAttribute('data-lineup'))
		)
		.toBe(true);
	// Arrow keys move between leg modes inside Settings without turning the character.
	await page.setViewportSize({ width: 1920, height: 900 });
	await legMode('Far leg').focus();
	await page.keyboard.press('ArrowRight');
	await expect(legMode('Both legs')).toBeChecked();
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'both');
	await closeMount();
	await page.getByRole('button', { name: 'Face west', exact: true }).click();
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'both');
	await expect(world(page)).toHaveAttribute('data-mount-leg-source', 'measured');
	await toggle.click();
	await legMode('Far leg').check();
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'far');
	await expect(world(page)).toHaveAttribute('data-mount-leg-source', 'measured');
	await legMode('Both legs').check();
	await closeMount();
	await page.getByRole('button', { name: 'Face north', exact: true }).click();
	// A stage toast like any other, without buttons.
	const legToast = page.locator('.stage-toast', { hasText: 'Leg hiding unavailable' });
	await expect(legToast).toBeVisible();
	await expect(legToast.getByRole('button')).toHaveCount(0);
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await legMode('None').check();
	await closeMount();
	await selectPlaybackClip(page, 'cross-punch');
	await expect(page.locator('.world-notes').filter({ hasText: 'Test only' })).toHaveCount(0);
	await expect(page.getByRole('combobox', { name: 'Mount preview', exact: true })).toHaveCount(0);
	await expect(
		page.getByRole('button', { name: 'Reveal covered parts (diagnostic)', exact: true })
	).toHaveCount(0);
	// The live views toggle the same mount with their Mount action.
	const liveMount = page
		.getByRole('group', { name: 'Game actions', exact: true })
		.getByRole('button', { name: 'Mount', exact: true });
	for (const mode of ['Top-down', 'Side-scroller']) {
		await page.getByRole('button', { name: mode, exact: true }).click();
		await expect(liveMount).toHaveAttribute('aria-pressed', 'true');
		await world(page).focus();
		await page.keyboard.down('ArrowLeft');
		await expect(world(page)).toHaveAttribute('data-mount', /^character west \d+$/);
		const position = await world(page).getAttribute('data-position');
		await expect(world(page)).not.toHaveAttribute('data-position', position!);
		await page.keyboard.up('ArrowLeft');
		await page.keyboard.press('f');
		await expect(liveMount).toHaveAttribute('aria-pressed', 'false');
		await expect(world(page)).not.toHaveAttribute('data-mount');
		await page.keyboard.press('f');
		await expect(world(page)).toHaveAttribute('data-mount', /^character west \d+$/);
	}
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(move).toHaveAttribute('value', 'cross-punch');
	await expect(toggle).toHaveAttribute('data-active', 'true');
	for (const viewport of [
		{ width: 320, height: 400 },
		{ width: 844, height: 390 }
	]) {
		await page.setViewportSize(viewport);
		// A compact playback bar moves Mount settings into More, like Inspect.
		const compact = page.locator('.experience.compact-playback');
		await expect
			.poll(async () => (await toggle.isVisible()) !== (await compact.count()) > 0)
			.toBe(true);
		if (await compact.count()) {
			await page.getByRole('button', { name: 'More options', exact: true }).click();
			await page.locator('.mobile-mount').click();
		} else await toggle.click();
		await expect(shown).toBeVisible();
		const menuBounds = await mountMenu.boundingBox();
		expect(menuBounds).not.toBeNull();
		expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
		expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(viewport.width);
		expect(menuBounds!.y).toBeGreaterThanOrEqual(0);
		expect(menuBounds!.y + menuBounds!.height).toBeLessThanOrEqual(viewport.height);
		await closeMount();
		await expect
			.poll(() =>
				page.evaluate(() => {
					const canvas = document.querySelector<HTMLCanvasElement>('.world-actors')!;
					if (
						canvas.width !== Math.round(innerWidth * devicePixelRatio) ||
						canvas.height !== Math.round(innerHeight * devicePixelRatio)
					)
						return false;
					const pixels = canvas
						.getContext('2d')!
						.getImageData(0, 0, canvas.width, canvas.height).data;
					let left = canvas.width,
						right = -1,
						top = canvas.height,
						bottom = -1;
					for (let y = 0; y < canvas.height; y++)
						for (let x = 0; x < canvas.width; x++)
							if (pixels[(y * canvas.width + x) * 4 + 3]) {
								left = Math.min(left, x);
								right = Math.max(right, x);
								top = Math.min(top, y);
								bottom = Math.max(bottom, y);
							}
					const controls = document.querySelector('.header-actions')!.getBoundingClientRect();
					const tabs = document.querySelector('.view-modes')!.getBoundingClientRect();
					const playback = document.querySelector('.playback-bar')!.getBoundingClientRect();
					return {
						painted: right > left && bottom > top,
						fitsWidth: left > 0 && right < canvas.width - 1,
						belowControls: top / devicePixelRatio > Math.max(controls.bottom, tabs.bottom),
						abovePlayback: bottom / devicePixelRatio < playback.top,
						toggleFits: controls.left >= 0 && controls.right <= innerWidth,
						bounds: {
							left,
							right,
							top,
							bottom,
							controlsBottom: Math.max(controls.bottom, tabs.bottom),
							playbackTop: playback.top,
							width: innerWidth,
							height: innerHeight
						}
					};
				})
			)
			.toEqual(
				expect.objectContaining({
					painted: true,
					fitsWidth: true,
					belowControls: true,
					abovePlayback: true,
					toggleFits: true
				})
			);
	}
	// A Riding pose holds a saved State or Move on the mount in every view; dismounting gives Preview its selection back.
	await page.setViewportSize({ width: 1920, height: 900 });
	await toggle.click();
	const riderPose = mountMenu.getByRole('button', { name: /^Riding pose:/ });
	await expect(riderPose).toHaveAccessibleName('Riding pose: Automatic: Sidesaddle');
	await riderPose.click();
	const poseMenu = page.getByRole('menu', { name: 'Riding pose', exact: true });
	await expect(poseMenu).toBeVisible();
	// Like Play mode's pickers, the Automatic row names the clip it plays.
	const automaticPose = poseMenu.getByRole('menuitemradio', {
		name: 'Automatic: Sidesaddle',
		exact: true
	});
	await expect(automaticPose).toBeChecked();
	// Moves sit left of States in the shared picker, and both are available as the pose.
	const poseMoves = poseMenu.getByRole('group', { name: 'Moves', exact: true });
	const poseStates = poseMenu.getByRole('group', { name: 'States', exact: true });
	expect((await poseMoves.boundingBox())!.x).toBeLessThan((await poseStates.boundingBox())!.x);
	await poseMenu.locator('[value="riding"]').click();
	await expect(riderPose).toHaveAttribute('value', 'riding');
	await expect(move).toHaveAttribute('value', 'riding');
	await expect(world(page)).toHaveAttribute('data-clip', 'riding');
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'none');
	await expect(legMode('Far leg')).toBeDisabled();
	// A chosen pose still shows what Automatic would play instead.
	await riderPose.click();
	await expect(automaticPose).not.toBeChecked();
	await page.keyboard.press('Escape');
	// A Move is a Riding pose too: it plays while mounted and keeps the Hide leg setting.
	await riderPose.click();
	await poseMenu.locator('[value="walk"]').click();
	await expect(riderPose).toHaveAttribute('value', 'walk');
	await expect(world(page)).toHaveAttribute('data-clip', 'walk');
	await expect(legMode('Far leg')).toBeEnabled();
	// A paused draft seat lets us compare the same pose and gait with and without hiding.
	const seatEditor = mountMenu.getByRole('button', { name: 'Seat position', exact: true });
	const seatDirection = mountMenu.getByRole('combobox', { name: 'Seat direction', exact: true });
	const mountCanvas = mountMenu.locator('.mount-preview canvas');
	const mountPixels = () => canvasPixels(mountCanvas);
	await seatEditor.click();
	await seatDirection.selectOption('east');
	await expect(mountCanvas).toHaveAttribute('data-facing', 'east');
	await expect(mountCanvas).toHaveAttribute('data-rider', /.+/);
	await legMode('None').check();
	const uncutSeated = await mountPixels();
	await legMode('Both legs').check();
	expect(await mountPixels()).not.toBe(uncutSeated);
	await mountMenu.getByRole('button', { name: 'Move seat up', exact: true }).focus();
	for (let step = 0; step < 32; step++) await page.keyboard.press('ArrowUp');
	// Move the raised rider between the neck and the tail so exposed leg pixels must stay visible.
	for (let step = 0; step < 24; step++) await page.keyboard.press('ArrowLeft');
	await expect(mountMenu.locator('[data-setting="rider-seat"] output')).toHaveText('x -24, y -32');
	// Some gait frames still overlap the rider. Hiding changes which sprite is on top, so colors can
	// differ there, but it must never erase pixels outside the mount's silhouette.
	const raisedWithHiding = await canvasPixels(mountCanvas, 'silhouette');
	await legMode('None').check();
	expect(await canvasPixels(mountCanvas, 'silhouette')).toBe(raisedWithHiding);
	await seatEditor.click();
	await legMode('Far leg').check();
	// The live views follow the Move pose too, not just Preview's selection.
	await closeMount();
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await world(page).focus();
	await page.keyboard.down('ArrowRight');
	await expect(world(page)).toHaveAttribute('data-clip', 'walk');
	await expect(world(page)).toHaveAttribute('data-mount-legs', 'far');
	await page.keyboard.up('ArrowRight');
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await legMode('None').check();
	await riderPose.click();
	await poseMenu.locator('[value="riding"]').click();
	await closeMount();
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await world(page).focus();
	await page.keyboard.down('ArrowRight');
	await expect(world(page)).toHaveAttribute('data-facing', 'east');
	await expect(world(page)).toHaveAttribute('data-clip', 'riding');
	await expect(world(page)).toHaveAttribute('data-mount', /^character east \d+$/);
	await page.keyboard.up('ArrowRight');
	await page.getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await world(page).focus();
	await page.keyboard.down('ArrowLeft');
	await expect(world(page)).toHaveAttribute('data-facing', 'west');
	await expect(world(page)).toHaveAttribute('data-clip', 'riding');
	await expect(world(page)).toHaveAttribute('data-mount', /^character west \d+$/);
	await page.keyboard.up('ArrowLeft');
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await shown.uncheck();
	await closeMount();
	await expect(toggle).not.toHaveAttribute('data-active');
	await expect(world(page)).not.toHaveAttribute('data-mount');
	await expect(move).toHaveAttribute('value', 'cross-punch');
	// Mount settings, including this character's Riding pose, survive a reload; Reset restores the defaults.
	await page.reload();
	await expect(world(page)).toBeVisible();
	// The fixture State above is injected per response, so check the saved choice itself after the reload.
	expect(await savedPlay(page)).toEqual({ ridingPose: 'riding' });
	await toggle.click();
	await expect(shown).not.toBeChecked();
	await expect(legMode('None')).toBeChecked();
	await shown.check();
	await page.reload();
	await expect(world(page)).toBeVisible();
	// Like the injected State, the unlinked response is gone after a reload: the stock demo rides its linked Griffin.
	await expect(world(page)).toHaveAttribute('data-mount', /^character /);
	await toggle.click();
	await mountMenu.getByRole('button', { name: 'Reset this page' }).first().click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Reset this page' }).click();
	await expect(shown).not.toBeChecked();
	await expect(legMode('Far leg')).toBeChecked();
	// After reload the bundled demo falls back to its Standing without the injected State.
	await expect(riderPose).toHaveAccessibleName('Riding pose: Automatic: Standing');
	await expect.poll(() => savedPlay(page)).toBeNull();
	expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pixeldoll.mount')!))).toEqual({
		show: false,
		legs: 'far',
		stowed: false,
		flying: false
	});
	// The bundled demo keeps its own seat edit even though its source artwork is read-only.
	const facing = mountMenu.getByRole('combobox', { name: 'Seat direction', exact: true });
	const adjust = mountMenu.getByRole('button', { name: 'Seat position', exact: true });
	const seat = mountMenu.locator('[data-setting="rider-seat"] output');
	await adjust.click();
	await facing.selectOption('east');
	await mountMenu.getByRole('button', { name: 'Move seat right', exact: true }).click();
	await mountMenu.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(adjust).toHaveAttribute('aria-expanded', 'false');
	await closeMount();
	await expect(world(page)).not.toHaveAttribute('data-mount');
	await page.reload();
	await expect(world(page)).toBeVisible();
	await toggle.click();
	await adjust.click();
	await facing.selectOption('east');
	await expect(seat).toHaveText('x 1, y 0');
});

const touchTest = test.extend({ hasTouch: true });
touchTest(
	'a touch on a moving sword and a steady mouse keep their target as the blade moves away',
	async ({ page, context }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		// A narrow blade moves farther than a finger's reach halfway through Walk.
		// The cape touches both blade positions and shows through when the blade moves.
		await page.route('**/fixtures/s2/layers/back/cape_red/main/walk.png*', async (route) => {
			const response = await route.fetch();
			const sheet = await decodePngBytes(await response.body());
			for (let i = 0; i < 8; i++)
				for (const x of [9, 54])
					for (let y = 33; y < 44; y++)
						for (let dx = -1; dx <= 1; dx++)
							sheet.data.set([174, 52, 44, 255], (y * sheet.w + i * 64 + x + dx) * 4);
			await route.fulfill({ response, body: Buffer.from(await encodePngBytes(sheet)) });
		});
		await page.route(
			'**/fixtures/s2/layers/main_hand/sword_steel/main/walk.png*',
			async (route) => {
				const response = await route.fetch();
				const sheet = await decodePngBytes(await response.body());
				sheet.data.fill(0, 0, sheet.w * 64 * 4);
				for (let i = 0; i < 8; i++)
					for (let y = 33; y < 44; y++) {
						sheet.data.set([255, 0, 255, 255], (y * sheet.w + i * 64 + (i < 4 ? 9 : 54)) * 4);
					}
				await route.fulfill({ response, body: Buffer.from(await encodePngBytes(sheet)) });
			}
		);
		await landing(page);
		await page.keyboard.press('Enter');
		await expect(world(page)).toHaveAttribute('data-facing', 'south');
		// Stop at a known position before contacting a single-pixel blade. Start
		// playback while pressed, so a slow CI worker cannot miss the initial target. The demo opens on Standing, so
		// pick Walk, whose blade moves.
		await selectPlaybackClip(page, 'walk');
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		const blade = async () =>
			page.locator('.world-actors').evaluate((c: HTMLCanvasElement) => {
				const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
				for (let i = 0; i < data.length; i += 4)
					if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 255 && data[i + 3] === 255) {
						return {
							x: ((((i / 4) % c.width) + 1) * innerWidth) / c.width,
							y: ((Math.floor(i / 4 / c.width) + 3) * innerHeight) / c.height
						};
					}
				return null;
			});
		await expect.poll(blade).not.toBeNull();
		const cdp = await context.newCDPSession(page);
		try {
			const point = (await blade())!;
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
			await page.keyboard.press('Space');
			await expect.poll(async () => Math.abs((await blade())!.x - point.x)).toBeGreaterThan(24);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			const sword = page.locator('[data-tile="sword_steel"]');
			await expect(sword).toBeFocused();
			await expect(sword).toBeInViewport();
			await expect(sword).toHaveAttribute('aria-pressed', 'true');
			await expect(world(page)).toHaveAttribute('data-facing', 'south');
			// On a hybrid device a tap in the panel supersedes a parked mouse on the hero.
			await page.getByRole('button', { name: 'Pause', exact: true }).click();
			const parked = (await blade())!;
			await page.mouse.move(parked.x, parked.y);
			await expect(world(page)).toHaveAttribute('data-hover-item', 'sword_steel');
			await showsGearMark(page, 'slot:main_hand', () => sword.tap());
			await expect(world(page)).not.toHaveAttribute('data-hover-item');
			await expect(sword).toHaveAttribute('aria-pressed', 'false');
			await showsGearMark(page, 'sword_steel', () => sword.tap());
			await expect(world(page)).not.toHaveAttribute('data-gear-mark');
		} finally {
			await cdp.detach();
		}
		// A mouse stays on the highlighted target even with a one-pixel wobble.
		await page.setViewportSize({ width: 950, height: 690 });
		await world(page).focus();
		const start = (await blade())!;
		// Walk across the painted seam in single screen pixels, in both directions.
		await page.mouse.move(start.x - 2, start.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'cape_red');
		await page.mouse.move(start.x - 1, start.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'sword_steel');
		await page.mouse.move(start.x - 2, start.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'cape_red');
		await page.mouse.move(start.x, start.y);
		await expect(world(page)).toHaveAttribute('data-hover-item', 'sword_steel');
		async function moveBlade() {
			const before = (await blade())!;
			for (let i = 0; i < 4; i++) await page.keyboard.press('.');
			await expect.poll(async () => Math.abs((await blade())!.x - before.x)).toBeGreaterThan(24);
		}
		await moveBlade();
		await page.mouse.move(start.x + 1, start.y);
		await expect(world(page)).toHaveAttribute('data-hover-item', 'sword_steel');
		await page.mouse.move(start.x + 2, start.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'sword_steel');
		await page.mouse.down();
		await page.mouse.up();
		await expect(page.locator('[data-tile="sword_steel"]')).toBeFocused();

		// The blade returns to its original pixel, but both ends of the last
		// one-pixel move are still on the cape. Only deliberate travel releases it.
		await world(page).focus();
		const other = (await blade())!;
		await page.mouse.move(other.x, other.y);
		await expect(world(page)).toHaveAttribute('data-hover-item', 'sword_steel');
		await moveBlade();
		await page.mouse.move(other.x - 2, other.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'sword_steel');
		await moveBlade();
		await page.mouse.move(other.x - 3, other.y);
		await expect(world(page)).toHaveAttribute('data-hover-item', 'sword_steel');
		await page.mouse.down();
		await page.mouse.up();
		await expect(page.locator('[data-tile="sword_steel"]')).toBeFocused();
		await page.mouse.move(other.x - 5, other.y);
		await expect(world(page)).toHaveAttribute('data-gear-mark', 'cape_red');
	}
);
touchTest(
	'a saved seat point survives reload and resets to automatic in the compact Mount sheet',
	async ({ page }, info) => {
		const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
			.baseURL!;
		await page.setViewportSize({ width: 390, height: 844 });
		await landing(page, dev);
		await page.evaluate(async () => {
			const { openSource } = await import(String('/src/lib/dress/project.ts'));
			const { saveImportedCharacter } = await import(String('/src/lib/store/import.ts'));
			const { rehash } = await import(String('/src/lib/rig/directions.ts'));
			const { refreshProjects, openProject } = await import(String('/src/studio/state.svelte.ts'));
			const { project } = (await openSource('fixture:s2')) as {
				project: import('../../src/lib/store/manifest.ts').Project;
			};
			const m = project.manifest;
			m.rig.animations.push({
				id: 'riding',
				kind: 'state',
				cells: 1,
				loop: false,
				frames: [{ cell: 0, ms: 100 }]
			});
			const body = m.items.find(({ id }) => id === m.rig.baseItem)!.layers[0];
			m.rig.animations.push({
				...m.rig.animations.find(({ id }) => id === 'walk')!,
				id: 'ride',
				name: 'Saddle trot'
			});
			body.cells!.ride = { north: body.cells!.walk.north };
			body.cells!.riding = Object.fromEntries(
				Object.entries(body.cells!.walk).map(([dir, row]) => [dir, row!.slice(0, 1)])
			);
			await rehash(m);
			const id = await saveImportedCharacter(
				{ project, warnings: [], extra: {} },
				'Seat test rider'
			);
			await refreshProjects();
			await openProject(id);
		});
		const customize = page
			.getByRole('button', { name: 'Customize Seat test rider', exact: true })
			.last();
		await customize.click();
		const mountMenu = page.getByRole('dialog', { name: 'Settings' });
		const riderPose = mountMenu.getByRole('button', { name: /^Riding pose:/ });
		const openCompactMount = async () => {
			await page.getByRole('button', { name: 'More options', exact: true }).click();
			await page.locator('.mobile-mount').click();
		};
		await openCompactMount();
		const seatRow = mountMenu.locator('[data-setting="rider-seat"]');
		const facing = mountMenu.getByRole('combobox', { name: 'Seat direction', exact: true });
		const adjustSeat = mountMenu.getByRole('button', { name: 'Seat position', exact: true });
		const shown = mountMenu.getByRole('switch', { name: 'Show character mounted', exact: true });
		await expect(shown).not.toBeChecked();
		// The seat follows the visibility controls: Show mounted, the row with the mount picker, its menu and Open, the Fly
		// clip, then Flying.
		await expect(
			mountMenu.locator(
				'[data-setting="show-mount"] + .mount-choice:has(> [data-setting="mount-character"] + .mount-menu) + [data-setting="mount-fly"] + [data-setting="mount-flying"] + [data-setting="rider-seat"]'
			)
		).toBeVisible();
		await expect(riderPose).toContainText('Automatic');
		const left = mountMenu.getByRole('button', { name: 'Move seat left', exact: true });
		const right = mountMenu.getByRole('button', { name: 'Move seat right', exact: true });
		const seat = seatRow.locator('output');
		const marker = mountMenu.locator('.seat-marker');
		const auto = mountMenu.getByRole('button', { name: 'Use automatic', exact: true });
		const saveSeat = mountMenu.getByRole('button', { name: 'Save', exact: true });
		const canvas = mountMenu.locator('.mount-preview canvas');
		const play = mountMenu.getByRole('button', { name: 'Play mount preview', exact: true });
		const pausePreview = mountMenu.getByRole('button', {
			name: 'Pause mount preview',
			exact: true
		});
		await expect(seat).toHaveText('x 0, y 0');
		await expect(facing).toBeHidden();
		const initialFacing = await canvas.getAttribute('data-facing');
		await expect(canvas).not.toHaveAttribute('data-facing', initialFacing!);
		await adjustSeat.click();
		await expect(left).toBeFocused();
		await expect(marker).toBeVisible();
		await expect(facing.locator('option')).toHaveText(['South', 'East', 'North', 'West']);
		await facing.selectOption('north');
		await expect(riderPose).toHaveAccessibleName('Riding pose: Automatic: Saddle trot');
		const wide = (await facing.boundingBox())!.width;
		await facing.selectOption('east');
		await expect(riderPose).toHaveAccessibleName('Riding pose: Automatic: Riding');
		await expect.poll(async () => (await facing.boundingBox())!.width).toBe(wide);
		await expect(canvas).toHaveAttribute('data-facing', 'east');
		await expect(play).toBeEnabled();
		await expect(auto).toHaveAttribute('aria-pressed', 'true');
		await right.tap();
		await expect(seat).toHaveText('x 1, y 0');
		const pausedMarker = await marker.getAttribute('style');
		// An open editor freezes the facing and gait for longer than a full turn interval.
		await page.waitForTimeout(1500);
		await expect(canvas).toHaveAttribute('data-facing', 'east');
		await expect(seat).toHaveText('x 1, y 0');
		await expect(marker).toHaveAttribute('style', pausedMarker!);
		await play.click();
		await expect(marker).not.toHaveAttribute('style', pausedMarker!);
		await expect(canvas).toHaveAttribute('data-facing', 'east');
		await pausePreview.click();
		await expect(play).toBeEnabled();
		await adjustSeat.click();
		await expect(left).toBeHidden();
		await expect(seat).toHaveText('x 0, y 0');
		await expect(pausePreview).toBeEnabled();
		await expect(canvas).not.toHaveAttribute('data-facing', 'east');
		await pausePreview.click();
		await adjustSeat.click();
		await facing.selectOption('east');
		const pad = await mountMenu.locator('.seat-nudges button').evaluateAll((buttons) =>
			buttons.map((button) => {
				const { x, y, width, height } = button.getBoundingClientRect();
				return { x, y, width, height };
			})
		);
		expect(new Set(pad.map(({ x, y }) => `${x},${y}`)).size).toBe(5);
		expect(pad.every(({ width, height }) => width === 44 && height === 44)).toBe(true);
		await expect(canvas).toHaveAttribute('data-rider', '');
		const markBefore = (await marker.boundingBox())!;
		const scale = Number(await canvas.getAttribute('data-scale'));
		await right.tap();
		await expect(seat).toHaveText('x 1, y 0');
		await expect(auto).toHaveAttribute('aria-pressed', 'false');
		await expect
			.poll(async () => (await marker.boundingBox())!.x - markBefore.x)
			.toBeCloseTo(scale / (await page.evaluate(() => devicePixelRatio)), 1);
		await expect(saveSeat).toBeEnabled();
		await page.evaluate(async () => {
			const { doc, openProject } = await import(String('/src/studio/state.svelte.ts'));
			await openProject(doc.id, { quiet: true });
		});
		await expect(adjustSeat).toHaveAttribute('aria-expanded', 'true');
		await expect(seat).toHaveText('x 1, y 0');
		await shown.check();
		await expect(canvas).not.toHaveAttribute('data-rider', '');
		await riderPose.click();
		await page.getByRole('menuitemradio', { name: 'Riding', exact: true }).click();
		await expect(seat).toHaveText('x 1, y 0');
		await riderPose.click();
		await page.getByRole('menuitemradio', { name: 'Walk', exact: true }).click();
		await expect(seat).toHaveText('x 1, y 0');
		await play.click();
		await expect(pausePreview).toBeEnabled();
		await mountMenu.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(play).toBeEnabled();
		await expect(adjustSeat).toBeFocused();
		await expect(seat).toHaveText('x 0, y 0');
		await adjustSeat.press('Enter');
		await facing.selectOption('east');
		await left.press('ArrowLeft');
		await expect(seat).toHaveText('x -1, y 0');
		await facing.selectOption('west');
		await expect(seat).toHaveText('x 0, y 0');
		await right.press('ArrowDown');
		await expect(seat).toHaveText('x 0, y 1');
		await page.evaluate(() => {
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (record, key) {
				if (record?.manifest?.rig?.mountSeatOffsets) {
					IDBObjectStore.prototype.put = put;
					throw new DOMException('Seat storage refused', 'QuotaExceededError');
				}
				return put.call(this, record, key);
			};
		});
		await saveSeat.click();
		await expect(mountMenu.getByRole('alert')).toContainText('Seat storage refused');
		await saveSeat.click();
		await expect(adjustSeat).toHaveAttribute('aria-expanded', 'false');
		await mountMenu.getByRole('button', { name: 'Close', exact: true }).click();

		await page.reload();
		await expect(world(page)).toBeVisible();
		await page.setViewportSize({ width: 320, height: 568 });
		await openCompactMount();
		await adjustSeat.click();
		await facing.selectOption('west');
		await expect(seat).toHaveText('x 0, y 1');
		await expect(mountMenu.getByText('X and Y is offset for West.', { exact: true })).toBeVisible();
		await facing.selectOption('east');
		await expect(seat).toHaveText('x -1, y 0');
		expect(await mountMenu.evaluate((sheet) => sheet.scrollWidth)).toBeLessThanOrEqual(320);
		await auto.click();
		const directionBounds = (await facing.boundingBox())!;
		const padBounds = (await mountMenu.locator('.seat-nudges').boundingBox())!;
		const labelBounds = (await seatRow.getByText('Seat position', { exact: true }).boundingBox())!;
		const valueBounds = (await seat.boundingBox())!;
		expect(directionBounds.x + directionBounds.width).toBeLessThan(padBounds.x);
		expect(directionBounds.y).toBeCloseTo(padBounds.y, 0);
		expect(valueBounds.x).toBeGreaterThan(labelBounds.x + labelBounds.width);
		expect(valueBounds.y).toBeLessThan(labelBounds.y + labelBounds.height);
		const helpBounds = (await mountMenu.locator('.seat-footer .seat-help').boundingBox())!;
		const saveBounds = (await saveSeat.boundingBox())!;
		expect(helpBounds.x + helpBounds.width).toBeLessThan(saveBounds.x);
		expect(helpBounds.y).toBeLessThan(saveBounds.y + saveBounds.height);
		expect(saveBounds.y).toBeLessThan(helpBounds.y + helpBounds.height);
		await expect(marker).toBeInViewport();
		await expect(seat).toBeInViewport();
		await expect(auto).toHaveAttribute('aria-pressed', 'true');
		await expect(seat).toHaveText('x 0, y 0');
		await saveSeat.click();
		await expect(adjustSeat).toHaveAttribute('aria-expanded', 'false');
		await expect(seat).toHaveText('x 0, y 0');

		// Holding an arrow keeps nudging on pointer and touch input.
		await adjustSeat.click();
		await facing.selectOption('east');
		await right.scrollIntoViewIfNeeded();
		const held = (await right.boundingBox())!;
		await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
		await page.mouse.down();
		await expect
			.poll(async () => Number(/x (-?\d+)/.exec((await seat.textContent()) ?? '')?.[1] ?? 0), {
				timeout: 5000
			})
			.toBeGreaterThan(1);
		await page.mouse.up();
		await mountMenu.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(adjustSeat).toHaveAttribute('aria-expanded', 'false');
		await expect(seat).toHaveText('x 0, y 0');
	}
);

// Every stage state the scene shows, recorded as it changes: a jump or an attack is over in well under a second.
const record = (page: Page) =>
	world(page).evaluate((host) => {
		const shown: { clip: string; facing: string; jump: number; mount: string }[] = [];
		(window as unknown as { shown: typeof shown }).shown = shown;
		new MutationObserver(() =>
			shown.push({
				clip: host.dataset.clip ?? '',
				facing: host.dataset.facing ?? '',
				jump: Number(host.dataset.jump || 0),
				mount: host.dataset.mount ?? ''
			})
		).observe(host, { attributes: true });
	});
const shown = (page: Page) =>
	page.evaluate(
		() =>
			(
				window as unknown as {
					shown: { clip: string; facing: string; jump: number; mount: string }[];
				}
			).shown
	);
const jumped = async (page: Page, jump: () => Promise<void>) => {
	await record(page);
	await jump();
	await expect
		.poll(async () => Math.max(...(await shown(page)).map((s) => s.jump)))
		.toBeGreaterThan(0.2);
	await expect(world(page)).toHaveAttribute('data-jump', '0.000');
};

test('every character rides the Griffin by default, V flies it while Space still jumps, and a mount can attack', async ({
	page
}) => {
	await page.setViewportSize({ width: 1920, height: 900 });
	await landing(page);
	await page.keyboard.press('Enter');
	await pause(page);
	const toggle = page.locator('.mount-toggle');
	const mountMenu = page.getByRole('dialog', { name: 'Settings' });
	await toggle.click();
	const shown = mountMenu.getByRole('switch', { name: 'Show character mounted', exact: true });
	// Choosing the default while hidden still shows it.
	await expect(shown).not.toBeChecked();
	const picker = mountMenu.getByRole('button', { name: 'Mount: Griffin (demo)', exact: true });
	await picker.click();
	const menu = page.getByRole('menu', { name: 'Mount', exact: true });
	// No mount leads the menu; the Griffin leads under Your characters, then a divider, then the open character riding
	// itself.
	await expect(menu.locator('.menu-sec')).toHaveText('Your characters');
	await expect(menu.getByRole('menuitemradio')).toHaveText([
		'No mount',
		'Griffin (demo)',
		'Adventurer (demo) (itself)'
	]);
	await expect(menu.locator('.menu-sec + .mount-row + hr + .mount-row')).toHaveCount(1);
	await expect(menu.getByRole('menuitemradio', { name: 'Griffin (demo)' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await menu.getByRole('menuitemradio', { name: 'Griffin (demo)' }).click();
	await expect(shown).toBeChecked();
	const flying = mountMenu.getByRole('switch', { name: 'Fly in Preview', exact: true });
	await expect(flying).not.toBeChecked();
	// The Griffin has no Attack, so there is no attacker to choose.
	const attackWith = mountMenu.getByRole('radiogroup', { name: 'Attack with', exact: true });
	await expect(attackWith).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(world(page)).toHaveAttribute('data-mount', /^character south \d+$/);
	const actions = page.getByRole('group', { name: 'Game actions', exact: true });
	const fly = actions.getByRole('button', { name: 'Fly', exact: true });
	const jump = actions.getByRole('button', { name: 'Jump', exact: true });
	const altitude = async () => Number(await world(page).getAttribute('data-altitude'));
	for (const mode of ['Top-down', 'Side-scroller']) {
		await page.getByRole('button', { name: mode, exact: true }).click();
		// Changing view ends the flight left on in the last one.
		await expect(fly).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(altitude).toBe(0);
		await expect(world(page)).toHaveAccessibleName(/V flies/);
		const landedFit = await world(page).getAttribute('data-scene-fit');
		await world(page).focus();
		await page.keyboard.press('v');
		await expect(fly).toHaveAttribute('aria-pressed', 'true');
		await expect(world(page)).toHaveAttribute('data-mount-clip', 'fly');
		await expect(world(page)).toHaveAttribute('data-scene-fit', landedFit!);
		// Jump hops above the flight and never lands it.
		await jumped(page, () => page.keyboard.press(mode === 'Side-scroller' ? 'ArrowUp' : 'Space'));
		await expect(fly).toHaveAttribute('aria-pressed', 'true');
		expect(await altitude()).toBeGreaterThan(0);
		await fly.click();
		await expect(fly).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(altitude).toBe(0);
		await fly.click();
		await expect(fly).toHaveAttribute('aria-pressed', 'true');
		// Stepping off stays in the air, on foot.
		await page.keyboard.press('f');
		await expect(world(page)).toHaveAttribute('data-mount-facing', '');
		await expect(fly).toHaveAttribute('aria-pressed', 'true');
		expect(await altitude()).toBeGreaterThan(0);
		await page.keyboard.press('f');
		await expect(world(page)).toHaveAttribute('data-mount-clip', 'fly');
	}
	// Riding itself, the Adventurer has no flight art, so there is no Fly; it has an Attack, so it can attack.
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await picker.focus();
	await page.keyboard.press('ArrowDown');
	await expect(menu.getByRole('menuitemradio', { name: 'Griffin (demo)' })).toBeFocused();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	// The row keeps the keyboard where it was once the choice has saved.
	const itself = mountMenu.getByRole('button', {
		name: 'Mount: Adventurer (demo)',
		exact: true
	});
	await expect(itself).toBeFocused();
	await expect(flying).toHaveCount(0);
	await expect(attackWith.getByRole('radio', { name: 'Rider', exact: true })).toBeChecked();
	await attackWith.getByRole('radio', { name: 'Mount', exact: true }).check();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await expect(jump).toBeVisible();
	await expect(fly).toHaveCount(0);
	const grounded = page.locator('.stage-toast', { hasText: "Adventurer (demo) can't fly" });
	await expect(grounded).toHaveCount(0);
	await page.keyboard.press('v');
	await expect(grounded).toBeVisible();
	await jumped(page, () => page.keyboard.press('Space'));
	expect(await altitude()).toBe(0);
	const attack = actions.getByRole('button', { name: 'Attack', exact: true });
	const mountAttack = actions.getByRole('button', { name: 'Mount attack', exact: true });
	await expect(mountAttack).toHaveAttribute('title', /^Mount attack /);
	await expect(attack).toHaveCount(0);
	await world(page).focus();
	await page.keyboard.down('e');
	await expect(world(page)).toHaveAttribute('data-attacker', 'mount');
	await expect(world(page)).toHaveAttribute('data-mount-clip', 'cross-punch');
	await page.keyboard.up('e');
	await expect(world(page)).toHaveAttribute('data-attacker', '');
	// On foot it attacks itself again, and flies without any flight art.
	await page.keyboard.press('f');
	await expect(attack).toBeVisible();
	await expect(mountAttack).toHaveCount(0);
	await page.keyboard.press('v');
	await expect(fly).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.down('e');
	await expect(world(page)).toHaveAttribute('data-attacker', 'rider');
	await page.keyboard.up('e');
	// Mounting on the ground says nothing about flight; mounting in the air says why it descends.
	await page.getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await world(page).focus();
	await page.keyboard.press('f');
	await expect(mountAttack).toBeVisible();
	await expect(grounded).toHaveCount(0);
	await page.keyboard.press('f');
	await page.keyboard.press('v');
	await expect(fly).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('f');
	await expect(grounded).toBeVisible();
	await expect.poll(altitude).toBe(0);
	// Choosing the Griffin again clears the link and survives a reload.
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await itself.click();
	await menu.getByRole('menuitemradio', { name: 'Griffin (demo)' }).click();
	await expect(picker).toBeFocused();
	await page.reload();
	await pause(page);
	await toggle.click();
	await expect(picker).toBeVisible();
});

test('the mount’s Fly choice decides whether it flies, set from Mount settings or its own Play mode', async ({
	page
}) => {
	await page.setViewportSize({ width: 1920, height: 900 });
	await landing(page);
	await page.keyboard.press('Enter');
	await pause(page);
	const toggle = page.locator('.mount-toggle');
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const flying = settings.getByRole('switch', { name: 'Fly in Preview', exact: true });
	const flyRow = (value: string) =>
		settings.getByRole('button', { name: `Fly animation: ${value}`, exact: true });
	const flyMenu = page.getByRole('menu', { name: 'Fly animation', exact: true });
	const actions = page.getByRole('group', { name: 'Game actions', exact: true });
	const topDown = async () => {
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	};
	const mountSettings = async () => {
		await page.getByRole('button', { name: 'Preview', exact: true }).click();
		await toggle.click();
	};
	const griffinPlay = () => savedPlay(page, 'fixture:griffin');

	await toggle.click();
	// Shown, so the stage's Fly button answers to the mount.
	await settings.getByRole('switch', { name: 'Show character mounted', exact: true }).check();
	await expect(world(page)).toHaveAttribute('data-mount', /^character /);
	// It has flight art, so the row needs no help on how to let it fly.
	await expect(settings.getByText('Choose an animation to let')).toHaveCount(0);
	// Automatic names the clip it found; the menu offers Don't fly, then every Move and State, Standing included.
	await flyRow('Automatic: Fly').click();
	await expect(flyMenu.getByRole('menuitemradio')).toHaveText([
		'Automatic: Fly',
		'Don’t fly',
		'Walk',
		'Fly',
		'Standing',
		'Flying'
	]);
	await flyMenu.getByRole('menuitemradio', { name: 'Don’t fly', exact: true }).click();
	await expect(flyRow('Don’t fly')).toBeVisible();
	await expect(flying).toHaveCount(0);
	await expect.poll(griffinPlay).toEqual({ roles: { fly: '-' } });
	await topDown();
	const fly = actions.getByRole('button', { name: 'Fly', exact: true });
	await expect(actions.getByRole('button', { name: 'Jump', exact: true })).toBeVisible();
	await expect(fly).toHaveCount(0);

	// Any clip can be the flight, Standing too or one named for the ground.
	for (const [from, to] of [
		['Don’t fly', 'Standing'],
		['Standing', 'Walk']
	]) {
		await mountSettings();
		await flyRow(from).click();
		await flyMenu.getByRole('menuitemradio', { name: to, exact: true }).click();
		await expect(flyRow(to)).toBeVisible();
		await expect(flying).toBeVisible();
		await topDown();
		await fly.click();
		await expect(fly).toHaveAttribute('aria-pressed', 'true');
		await expect(world(page)).toHaveAttribute(
			'data-mount-clip',
			to === 'Walk' ? 'walk' : 'default'
		);
	}

	// The rider's own Play mode keeps its own Fly animation apart: on foot it flies without one.
	await page.reload();
	await pause(page);
	await toggle.click();
	await expect(flyRow('Walk')).toBeVisible();
	await settings.getByRole('button', { name: 'Play mode', exact: true }).click();
	await expect(
		settings.getByRole('button', { name: 'Fly animation: Automatic: Standing', exact: true })
	).toBeVisible();
	await expect(
		settings.getByText('As a mount, it flies only with a flight animation or one you choose.')
	).toBeVisible();
	await settings.getByRole('button', { name: 'Mount', exact: true }).click();
	await flyRow('Walk').click();
	await flyMenu.getByRole('menuitemradio', { name: 'Automatic: Fly', exact: true }).click();
	await expect(flyRow('Automatic: Fly')).toBeVisible();
	await expect.poll(griffinPlay).toBeNull();
});

test('the Griffin demo rides no mount by default, and No mount or the Griffin can be chosen and kept', async ({
	page
}) => {
	await page.setViewportSize({ width: 1920, height: 900 });
	await landing(page);
	const cast = (id: string) => page.locator(`.cast-character[data-character-id="${id}"]`);
	// With mounts shown, the Adventurer rides the Griffin and the Griffin stands on its own, never on a Griffin.
	await selection(page).focus();
	await page.keyboard.press('f');
	await expect(cast('fixture:s2')).toHaveAttribute('data-mounted', 'true');
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('.cast-character.chosen')).toHaveAttribute(
		'data-character-id',
		'fixture:griffin'
	);
	await expect(cast('fixture:griffin')).not.toHaveAttribute('data-mounted');
	await page.keyboard.press('Enter');
	await pause(page);
	const toggle = page.locator('.mount-toggle');
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const mountRow = (value: string) =>
		settings.getByRole('button', { name: `Mount: ${value}`, exact: true });
	const mountMenu = page.getByRole('menu', { name: 'Mount', exact: true });
	const seatRows = [
		settings.getByRole('button', { name: 'Seat position', exact: true }),
		settings.locator('[data-setting="riding-pose"]'),
		settings.locator('[data-setting="hide-legs"]'),
		settings.locator('[data-setting="mount-fly"]')
	];
	const actions = page.getByRole('group', { name: 'Game actions', exact: true });
	const choose = async (from: string, to: string) => {
		await mountRow(from).click();
		await mountMenu.getByRole('menuitemradio', { name: to, exact: true }).click();
	};
	// Mounts show but nothing carries it: the toolbar's Mount button reads unmounted, and Mount settings say why.
	await expect(toggle).not.toHaveAttribute('data-active');
	await toggle.click();
	await expect(mountRow('No mount')).toBeVisible();
	await expect(settings.getByText('Stays on foot even when mounts show.')).toBeVisible();
	for (const row of seatRows) await expect(row).toHaveCount(0);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await expect(world(page)).toHaveAttribute('data-mount-facing', '');
	await expect(actions.getByRole('button', { name: 'Jump', exact: true })).toBeVisible();
	await expect(actions.getByRole('button', { name: 'Mount', exact: true })).toHaveCount(0);

	// No mount leads the menu. The Griffin is a real choice for itself, kept across a reload.
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await mountRow('No mount').click();
	await expect(mountMenu.getByRole('menuitemradio').first()).toHaveText('No mount');
	await mountMenu
		.getByRole('menuitemradio', { name: 'Griffin (demo) (itself)', exact: true })
		.click();
	await expect(mountRow('Griffin (demo)')).toBeVisible();
	await expect(world(page)).toHaveAttribute('data-mount', /^character /);
	for (const row of seatRows.slice(0, 2)) await expect(row).toBeVisible();
	await page.reload();
	await pause(page);
	await toggle.click();
	await expect(mountRow('Griffin (demo)')).toBeVisible();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await expect(actions.getByRole('button', { name: 'Mount', exact: true })).toBeVisible();

	// Back to No mount, its default, which stays after a reload too.
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await toggle.click();
	await choose('Griffin (demo)', 'No mount');
	await expect(mountRow('No mount')).toBeVisible();
	await expect(world(page)).not.toHaveAttribute('data-mount', /^character /);
	await page.reload();
	await pause(page);
	await toggle.click();
	await expect(mountRow('No mount')).toBeVisible();
});

test('an early Griffin press wins over the character startup is opening', async ({ page }) => {
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/fixtures/s2/fixture.json*', async (route) => {
		await held;
		await route.continue();
	});
	try {
		await page.goto('/');
		await page.locator('.character-row').filter({ hasText: 'Griffin' }).click();
		const customize = page.locator('.customize-action');
		await expect(customize).toHaveText('Customize Griffin');
		const opened = page.waitForResponse('**/fixtures/s2/fixture.json*');
		release();
		await opened;
		// Startup's own choice must not come back once its character arrives.
		await expect(page.locator('.character-row[aria-pressed=true]')).toContainText('Griffin');
		await page.waitForLoadState('networkidle');
		await expect(customize).toHaveText('Customize Griffin');
	} finally {
		release();
	}
});

test('the Griffin stays open after a reload and rides no mount by default', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await landing(page);
	await page.keyboard.press('Enter');
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const openMountSettings = async () => {
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.locator('.mobile-mount').click();
	};
	await openMountSettings();
	const shown = settings.getByRole('switch', { name: 'Show character mounted', exact: true });
	await shown.check();
	const openMount = settings.getByRole('button', { name: 'Open Griffin (demo)', exact: true });
	await openMount.click();
	const confirmation = page.getByRole('alertdialog', { name: 'Switch to Griffin (demo)?' });
	await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(openMount).toBeFocused();
	await expect(page.locator('.project-btn')).toContainText('Adventurer');
	await openMount.click();
	await confirmation.getByRole('button', { name: 'Open character', exact: true }).click();
	await expect(page.locator('.project-btn')).toContainText('Griffin');
	await expect(settings).toBeHidden();
	await page.reload();
	await expect(page.locator('.project-btn')).toContainText('Griffin');
	await openMountSettings();
	await expect(openMount).toHaveCount(0);
	await expect(shown).toBeChecked();
	// Bundled with No mount, so it never rides a Griffin; it can still choose itself.
	await settings.getByRole('button', { name: 'Mount: No mount', exact: true }).click();
	const menu = page.getByRole('menu', { name: 'Mount', exact: true });
	await expect(menu.getByRole('menuitemradio')).toHaveText([
		'No mount',
		'Griffin (demo) (itself)',
		'Adventurer (demo)'
	]);
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(world(page)).toHaveAttribute('data-mount-facing', '');
});

test('recoloring a mount updates the character riding it', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await landing(page);
	await page.keyboard.press('f');
	const row = page.locator('.character-row').filter({ hasText: 'Griffin' });
	await row.click();
	// Neither demo's art has blue, so blue on the rider is the recolored mount under it.
	const blue = () =>
		page
			.locator('.cast-character:not(.chosen) canvas.sprite')
			.evaluate((canvas: HTMLCanvasElement) => {
				const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
				let count = 0;
				for (let i = 0; i < data.length; i += 4)
					if (data[i + 3] && data[i + 2] > 120 && data[i + 2] > data[i] + 60) count++;
				return count;
			});
	await expect.poll(blue).toBe(0);
	await page.locator('.customize-action').click();
	await page.getByRole('tab', { name: 'Colors', exact: true }).click();
	await page.getByRole('button', { name: 'Character: Skin', exact: true }).click();
	await page.getByRole('radio', { name: 'azure', exact: true }).click();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await expect.poll(blue, { timeout: 15_000 }).toBeGreaterThan(50);
});

test('imported move names remain readable, distinct and contained in Preview and Inspect at every screen size', async ({
	page
}) => {
	const directions = [
		'south',
		'south-east',
		'east',
		'north-east',
		'north',
		'north-west',
		'west',
		'south-west'
	];
	const longId =
		'the_character_reacts_to_sudden_impact_by_bracing_their_entire_body_against_an_incoming_heavy_attack';
	const longLabel =
		'The character reacts to sudden impact by bracing their entire body against an incoming heavy attack';
	const image = makeImg(64, 64);
	image.data.set([180, 100, 60, 255], (48 * 64 + 32) * 4);
	const png = await encodePngBytes(image);
	const bytes = await zip([
		{
			name: 'metadata.json',
			data: new TextEncoder().encode(JSON.stringify({ name: 'Imported move labels' }))
		},
		...directions.map((dir) => ({ name: `rotations/${dir}.png`, data: png })),
		...['right_punch', 'right-punch', longId].flatMap((id) =>
			directions.map((dir) => ({ name: `animations/${id}/${dir}/frame_0.png`, data: png }))
		)
	]);
	await landing(page);
	await page.keyboard.press('Enter');
	await page.locator('.project-btn').click();
	await page
		.locator('#project-menu')
		.getByRole('button', { name: 'New character', exact: true })
		.first()
		.click();
	await page.getByRole('button', { name: 'Import character', exact: true }).click();
	await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
	const importing = page.getByRole('dialog', { name: 'Import from file', exact: true });
	await importing.getByLabel('Character ZIP', { exact: true }).setInputFiles({
		name: 'move-labels.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(bytes)
	});
	await expect(
		importing.getByRole('img', { name: 'Character import preview', exact: true })
	).toBeVisible();
	await importing.getByRole('button', { name: 'Import character', exact: true }).click();
	await expect(importing).toBeHidden();
	const move = playbackPicker(page);
	await move.press('ArrowDown');
	const picker = page.getByRole('menu', { name: 'Move', exact: true });
	await expect(picker).toBeVisible();
	await expect(picker.getByRole('menuitemradio')).toHaveText([
		'Right punch (right_punch)',
		'Right punch (right-punch)',
		longLabel,
		'Standing'
	]);
	const states = picker.getByRole('group', { name: 'States', exact: true });
	const moves = picker.getByRole('group', { name: 'Moves', exact: true });
	await expect(states.getByRole('menuitemradio')).toHaveText(['Standing']);
	await expect(moves.getByRole('menuitemradio')).toHaveCount(3);
	const desktopStates = (await states.boundingBox())!;
	const desktopMoves = (await moves.boundingBox())!;
	expect(desktopMoves.x).toBeLessThan(desktopStates.x);
	expect(desktopMoves.y).toBeCloseTo(desktopStates.y, 0);
	await expect(states).toHaveCSS('border-inline-start-width', '1px');
	const active = picker.getByRole('menuitemradio', { checked: true });
	await expect(active).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(
		picker.getByRole('menuitemradio', { name: 'Right punch (right_punch)', exact: true })
	).toBeFocused();
	await expect(active).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(move).toBeFocused();
	await expect(move).toHaveAttribute('value', 'default');
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	const inspectAction = page
		.getByRole('toolbar', { name: 'Preview controls', exact: true })
		.getByRole('button', { name: 'View frames', exact: true });
	await expect(inspectAction).toHaveText('');
	await expect(inspectAction).toHaveAttribute('title', 'View frames');
	await expect(inspectAction.locator('svg')).toHaveCount(1);
	await selectPlaybackClip(page, 'right_punch');
	await expect(move).toHaveAttribute('value', 'right_punch');
	await selectPlaybackClip(page, 'right-punch');
	await expect(move).toHaveAttribute('value', 'right-punch');
	await selectPlaybackClip(page, longId);
	await expect(move).toHaveAttribute('title', longLabel);
	await expect(page.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(0);
	const sizes = [
		{ width: 1440, height: 900 },
		// The narrowest stage that keeps every action in the bar, then one just too narrow for them.
		{ width: 903, height: 820 },
		{ width: 900, height: 820 },
		{ width: 390, height: 844 },
		{ width: 360, height: 640 },
		{ width: 844, height: 390 }
	];
	const layouts = sizes.map(({ width, height }) => previewLayout(width, height));
	expect(new Set(layouts.map((g) => g.compactPlayback)), 'both toolbars are covered').toEqual(
		new Set([false, true])
	);
	for (const [index, size] of sizes.entries()) {
		const { compactPlayback, cycleFacing } = layouts[index];
		await page.setViewportSize(size);
		const bar = page.getByRole('toolbar', { name: 'Preview controls', exact: true });
		await expect(move).toBeInViewport();
		// A narrow stage moves Inspect into More rather than shrinking the bar's targets below 44 px.
		if (compactPlayback) {
			await expect(bar.getByRole('button', { name: 'View frames', exact: true })).toBeHidden();
			await page.getByRole('button', { name: 'More options', exact: true }).click();
			await expect(
				page
					.locator('#experience-options')
					.getByRole('button', { name: 'View frames', exact: true })
			).toBeVisible();
			await page.keyboard.press('Escape');
		} else
			await expect(bar.getByRole('button', { name: 'View frames', exact: true })).toBeInViewport();
		const targets = await bar.evaluate((node) =>
			[...node.querySelectorAll('button, select')]
				.map((element) => element.getBoundingClientRect())
				.filter((r) => r.width > 0)
				.map((r) => Math.min(r.width, r.height))
		);
		expect(Math.min(...targets), `${size.width}×${size.height} targets`).toBeGreaterThanOrEqual(44);
		const geometry = await bar.evaluate((node) => {
			const children = [...node.children].filter(
				(element) => element.getBoundingClientRect().width > 0
			);
			const rects = children.map((element) => element.getBoundingClientRect());
			const overlaps = rects.some((a, i) =>
				rects
					.slice(i + 1)
					.some(
						(b) =>
							Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
							Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
					)
			);
			const value = node.querySelector('.clip-value')!,
				style = getComputedStyle(value),
				bounds = node.getBoundingClientRect();
			return {
				overlaps,
				clipped: style.overflowX === 'hidden',
				left: bounds.left,
				right: bounds.right
			};
		});
		expect(geometry.overlaps, `${size.width}×${size.height}`).toBe(false);
		expect(geometry.clipped).toBe(true);
		expect(geometry.left).toBeGreaterThanOrEqual(0);
		expect(geometry.right).toBeLessThanOrEqual(size.width);
		if (size.width === 390) {
			await openPlaybackPicker(page);
			const compactStates = (await states.boundingBox())!;
			const compactMoves = (await moves.boundingBox())!;
			expect(compactMoves.x).toBeCloseTo(compactStates.x, 0);
			expect(compactMoves.y).toBeLessThan(compactStates.y);
			await expect(states).toHaveCSS('border-inline-start-width', '0px');
			const option = moves.getByRole('menuitemradio').last();
			await expect(option).toBeVisible();
			const bounds = await option.boundingBox();
			expect(bounds!.x).toBeGreaterThanOrEqual(0);
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(size.width);
			await page.keyboard.press('Escape');
		}
		if (cycleFacing) {
			// A sheet too narrow for eight buttons turns the character with one: a full circle passes every facing.
			const cycle = bar.getByRole('button', { name: /^Facing: / });
			const faced = new Set<string | null>();
			for (let step = 0; step < directions.length; step++) {
				const from = (await world(page).getAttribute('data-facing'))!;
				await cycle.click();
				await expect(world(page)).not.toHaveAttribute('data-facing', from);
				faced.add(await world(page).getAttribute('data-facing'));
			}
			expect(faced.size).toBe(directions.length);
		} else await bar.getByRole('button', { name: 'Face north', exact: true }).click();
		await expect(world(page)).toHaveAttribute('data-facing', 'north');
	}
	await openInspect(page);
	const inspect = page.getByRole('dialog', { name: 'View frames', exact: true });
	const inspectMove = inspect.getByRole('combobox', { name: 'Move', exact: true });
	await expect(inspectMove).toHaveValue(longId);
	await expect(inspectMove.locator('option')).toHaveText([
		'Standing',
		'Right punch (right_punch)',
		'Right punch (right-punch)',
		longLabel
	]);
	await expect(inspectMove).toHaveAttribute('title', longLabel);
	for (const size of sizes) {
		await page.setViewportSize(size);
		await expect(inspectMove).toBeInViewport();
		await expect(inspect.getByRole('button', { name: 'Next frame', exact: true })).toBeInViewport();
		expect(await inspectMove.evaluate((node) => getComputedStyle(node).overflowX)).toBe('hidden');
		if (size.width === 390) {
			await inspectMove.click();
			const option = inspectMove.locator('option').last();
			await expect(option).toBeVisible();
			const bounds = await option.boundingBox();
			expect(bounds!.x).toBeGreaterThanOrEqual(0);
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(size.width);
			await page.keyboard.press('Escape');
		}
	}
});

test('resizing stops held live input without teleporting, while a view change resets position', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
	const position = () => world(page).getAttribute('data-position');
	await page.keyboard.down('d');
	await expect.poll(async () => Number((await position())!.split(',')[0])).toBeGreaterThan(10);
	await page.setViewportSize({ width: 1280, height: 820 });
	const stopped = await position();
	expect(Number(stopped!.split(',')[0])).toBeGreaterThan(10);
	await page.evaluate(
		() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	); // the movement loop ran
	expect(await position()).toBe(stopped);
	await page.keyboard.up('d');
	await modes(page).getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await expect(world(page)).toHaveAttribute('data-position', '0.00,0.00');
});

test('movement keys steer through clicks on controls, from focused controls and under a menu or sheet', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
	const x = async () => Number((await world(page).getAttribute('data-position'))!.split(',')[0]);
	const stopped = () =>
		expect
			.poll(async () => {
				const before = await x();
				await page.evaluate(
					() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
				);
				return (await x()) - before;
			})
			.toBe(0);
	// A held key repeats, as a real keyboard does: a repeat that reached the clicked tab would move its selection on.
	const session = await page.context().newCDPSession(page);
	const repeat = () =>
		session.send('Input.dispatchKeyEvent', {
			type: 'rawKeyDown',
			key: 'ArrowRight',
			code: 'ArrowRight',
			windowsVirtualKeyCode: 39,
			autoRepeat: true
		});
	await page.keyboard.down('ArrowRight');
	await expect.poll(x).toBeGreaterThan(10);
	const colors = page
		.getByRole('tablist', { name: 'Customization panels' })
		.getByRole('tab', { name: 'Colors', exact: true });
	const tab = (await colors.boundingBox())!;
	await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
	await page.mouse.down();
	await repeat();
	await page.mouse.up();
	for (let i = 0; i < 3; i++) await repeat();
	// The click did its work and nothing else did, the stage has the keyboard again, and the walk goes on.
	await expect(world(page)).toBeFocused();
	await expect(colors).toHaveAttribute('aria-selected', 'true');
	const walked = await x();
	await expect.poll(x).toBeGreaterThan(walked + 10);
	// Studio's own context menu keeps the already-held key walking.
	await page.keyboard.down('Shift');
	await page.locator('[data-trail="toolbar.characterMenu"]').click({ button: 'right' });
	const characterMenu = page.getByRole('menu', { name: 'Actions for Adventurer (demo)' });
	await expect(characterMenu).toBeVisible();
	await expect(world(page)).toHaveAttribute('data-sprint', 'true');
	const underContextMenu = await x();
	await expect.poll(x).toBeGreaterThan(underContextMenu + 10);
	await page.keyboard.press('Escape');
	await expect(characterMenu).toBeHidden();
	await page.keyboard.up('Shift');
	// The native menu can keep the key release from the page, so it ends the walk.
	await colors.click({ button: 'right' });
	await stopped();
	await page.keyboard.up('ArrowRight');
	// A menu takes focus, but held and new movement keys still steer the world under it; its arrows stay its own.
	await world(page).focus();
	await page.keyboard.down('d');
	const again = await x();
	await expect.poll(x).toBeGreaterThan(again + 10);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	const menu = page.locator('#experience-options');
	await expect(menu).toBeVisible();
	await expect(world(page)).not.toBeFocused();
	const underMenu = await x();
	await expect.poll(x).toBeGreaterThan(underMenu + 10);
	await page.keyboard.up('d');
	await stopped();
	await page.keyboard.down('a');
	const left = await x();
	await expect.poll(x).toBeLessThan(left - 10);
	await page.keyboard.up('a');
	await stopped();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	// A sheet opened during a walk keeps the world running for the keyboard too. The walk heads left, away from the
	// world's right edge that the walks above reached.
	await world(page).focus();
	await page.keyboard.down('a');
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeVisible();
	const underSheet = await x();
	await expect.poll(x).toBeLessThan(underSheet - 10);
	await page.keyboard.up('a');
	await stopped();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeHidden();
	// Standing still, a clicked control keeps focus, and movement keys on it steer, even a tab list's arrows.
	const wardrobe = page
		.getByRole('tablist', { name: 'Customization panels' })
		.getByRole('tab', { name: 'Wardrobe', exact: true });
	await wardrobe.click();
	await expect(wardrobe).toHaveAttribute('aria-selected', 'true');
	await expect(wardrobe).toBeFocused();
	await page.keyboard.down('ArrowRight');
	const clicked = await x();
	await expect.poll(x).toBeGreaterThan(clicked + 10);
	await page.keyboard.up('ArrowRight');
	await stopped();
	await expect(wardrobe).toBeFocused();
	await expect(wardrobe).toHaveAttribute('aria-selected', 'true');
	// A control the keyboard focused keeps focus, and movement keys still steer.
	const exportButton = page.getByRole('button', { name: 'Export', exact: true });
	await exportButton.focus();
	await page.keyboard.down('a');
	const focused = await x();
	await expect.poll(x).toBeLessThan(focused - 10);
	await page.keyboard.up('a');
	await stopped();
	await expect(exportButton).toBeFocused();
	// The game's keys come first: Space jumps and Shift sprints instead of acting on the focused button.
	await page.keyboard.down('Space');
	await expect
		.poll(async () => Number(await world(page).getAttribute('data-jump')))
		.toBeGreaterThan(0);
	await page.keyboard.up('Space');
	await page.keyboard.down('Shift');
	await expect(world(page)).toHaveAttribute('data-sprint', 'true');
	await page.keyboard.up('Shift');
	await expect(world(page)).toHaveAttribute('data-sprint', '');
	await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeHidden();
	await expect(exportButton).toBeFocused();
	// Firefox opens its native menu for Shift+right-click without sending contextmenu.
	await page.keyboard.down('Shift');
	await page.keyboard.down('a');
	const sprinting = await x();
	await expect.poll(x).toBeLessThan(sprinting - 10);
	await colors.evaluate((tab) => {
		Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Firefox/140.0' });
		try {
			const buttons = { bubbles: true, button: 2, buttons: 2, shiftKey: true };
			tab.dispatchEvent(new PointerEvent('pointerdown', { ...buttons, pointerType: 'mouse' }));
			tab.dispatchEvent(new MouseEvent('mousedown', buttons));
		} finally {
			Reflect.deleteProperty(navigator, 'userAgent');
		}
	});
	await stopped();
	await expect(world(page)).toHaveAttribute('data-sprint', '');
	await page.keyboard.up('a');
	await page.keyboard.up('Shift');
	// Wardrobe tiles reached with the keyboard keep their arrows, at the collection's edge too, and never walk.
	const tiles = page
		.getByRole('group', { name: 'Head items', exact: true })
		.locator('button.item-tile');
	await tiles.first().focus();
	const still = await x();
	await page.keyboard.press('ArrowRight');
	await expect(tiles.nth(1)).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(tiles.first()).toBeFocused();
	await page.keyboard.down('ArrowLeft');
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
	await page.keyboard.up('ArrowLeft');
	expect(await x()).toBe(still);
	await expect(tiles.first()).toBeFocused();
	// Other movement keys still steer from a tile, and a clicked tile passes its arrows to the character.
	await page.keyboard.down('a');
	await expect.poll(x).toBeLessThan(still - 10);
	await page.keyboard.up('a');
	await stopped();
	await tiles.nth(1).click();
	// The stage notes the clicked control one frame after the click.
	await page.evaluate(
		() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
	);
	const fromTile = await x();
	await page.keyboard.down('ArrowRight');
	await expect.poll(x).toBeGreaterThan(fromTile + 10);
	await page.keyboard.up('ArrowRight');
	await stopped();
	await expect(tiles.nth(1)).toBeFocused();
	// Home and End use the keyboard on the interface, so coming back to the clicked tile browses again.
	await page.keyboard.press('Home');
	await page.keyboard.press('ArrowRight');
	await expect(tiles.nth(1)).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await expect(tiles.first()).toBeFocused();
	// A tile's More button does not browse, so its arrows still steer.
	const more = page.getByRole('button', { name: 'More options for Steel helmet', exact: true });
	await more.focus();
	const fromMore = await x();
	await page.keyboard.down('ArrowLeft');
	await expect.poll(x).toBeLessThan(fromMore - 10);
	await page.keyboard.up('ArrowLeft');
	await expect(more).toBeFocused();
});

test('a lone character ignores wheel navigation and keyboard steps without reopening', async ({
	page
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	await expect(page.locator('.character-row')).toHaveCount(DEMO_COUNT);
	// Every demo is always listed, so a search narrows the list to one character.
	await (await revealCharacterSearch(page)).fill('Adventurer');
	await expect(page.locator('.character-row')).toHaveCount(1);
	const result = await page.evaluate(async () => {
		const { doc, store } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
		const revision = doc.rev,
			project = store.project;
		const selection = document.querySelector<HTMLElement>('[role="application"]')!;
		const zoom = () => Number(selection.dataset.sceneZoom);
		const fit = zoom();
		const zoomed = [];
		for (const deltaY of [120, -120, 1, -1, 480]) {
			zoomed.push(
				!selection.dispatchEvent(
					new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })
				)
			);
			await new Promise(requestAnimationFrame);
		}
		const zoomedOut = Math.abs(zoom() - fit) > 0.01;
		// A Cmd wheel is a navigation wheel that the scene passes on; a Ctrl wheel with no Control key held is a
		// trackpad pinch, so the scene zooms it. Neither may step a lone character.
		const modified = [
			!selection.dispatchEvent(
				new WheelEvent('wheel', { deltaY: 200, metaKey: true, bubbles: true, cancelable: true })
			),
			!selection.dispatchEvent(
				new WheelEvent('wheel', { deltaY: 200, ctrlKey: true, bubbles: true, cancelable: true })
			)
		];
		for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd']) {
			selection.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
			await new Promise(requestAnimationFrame);
		}
		return {
			zoomed,
			zoomedOut,
			modified,
			sameProject: store.project === project,
			revisionDelta: doc.rev - revision
		};
	});
	expect(result.zoomed).toEqual([true, true, true, true, true]);
	expect(result.zoomedOut).toBe(true);
	expect(result.modified).toEqual([false, true]);
	expect(result.sameProject).toBe(true);
	expect(result.revisionDelta).toBe(0);
	await expect(page.locator('.customize-action')).toBeEnabled();
});

test('character carousel retargets real animations, keeps canvases, and settles reduced motion and small lists', async ({
	page
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
	const all = await page.evaluate(async () => {
		const { openSource } = await import(/* @vite-ignore */ String('/src/lib/dress/project.ts'));
		const { saveImportedCharacter } = await import(
			/* @vite-ignore */ String('/src/lib/store/import.ts')
		);
		const { refreshProjects, openProject, store } = await import(
			/* @vite-ignore */ String('/src/studio/state.svelte.ts')
		);
		const { project } = await openSource('fixture:s2');
		for (let copy = 1; copy <= 6; copy++)
			await saveImportedCharacter(
				{
					project: { manifest: structuredClone(project.manifest), images: project.images },
					extra: {},
					warnings: []
				},
				`Carousel ${copy <= 3 ? 'trio ' : ''}${copy <= 2 ? 'pair ' : ''}${copy}`
			);
		await refreshProjects();
		await openProject(store.projects[0].id);
		return store.projects.map((project: { id: string }) => project.id) as string[];
	});
	// From the last demo on, so ids[1] onward are the saved copies whose loads the test holds.
	const ids = all.slice(DEMO_COUNT - 1);
	const chosen = page.locator('.cast-character.chosen');
	await page.evaluate(async (id) => {
		const { openProject } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
		await openProject(id);
	}, ids[1]);
	await page.addInitScript((id) => {
		const state = window as unknown as {
			releaseSavedCharacter?: () => void;
			startupCarouselAnimations: number;
		};
		state.startupCarouselAnimations = 0;
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
			if (this.matches('.carousel-character')) state.startupCarouselAnimations++;
			return animate.apply(this, args);
		};
		const get = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (key: IDBValidKey) {
			if (this.name === 'projects' && key === id) {
				const transaction = this.transaction;
				transaction.addEventListener(
					'complete',
					(event) => {
						event.stopImmediatePropagation();
						state.releaseSavedCharacter = () => {
							IDBObjectStore.prototype.get = get;
							transaction.dispatchEvent(new Event('complete'));
						};
					},
					{ once: true }
				);
			}
			return get.call(this, key);
		};
	}, ids[1]);
	await page.reload();
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					typeof (window as unknown as { releaseSavedCharacter?: () => void }).releaseSavedCharacter
			)
		)
		.toBe('function');
	await expect(chosen).toHaveCount(0);
	await page.evaluate(() => {
		(window as unknown as { releaseSavedCharacter: () => void }).releaseSavedCharacter();
	});
	await expect(chosen).toHaveAttribute('data-character-id', ids[1]);
	await expect(page.locator('.customize-action')).toHaveAttribute('aria-busy', 'false');
	expect(
		await page.evaluate(
			() => (window as unknown as { startupCarouselAnimations: number }).startupCarouselAnimations
		)
	).toBe(0);
	await page.evaluate(async (id) => {
		const { openProject } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
		await openProject(id);
	}, ids[0]);
	const settled = () =>
		expect
			.poll(() =>
				page.locator('.cast').evaluate((cast) => cast.getAnimations({ subtree: true }).length)
			)
			.toBe(0);
	await settled();
	await expect(chosen).toHaveAttribute('data-character-id', ids[0]);
	await page.locator('.cast').evaluate((cast) => {
		const state = window as unknown as {
			carouselCanvas: HTMLCanvasElement;
			carouselNode: Element;
			carouselDimensions: number[];
			carouselButton: Element;
			carouselRect: string;
			carouselAnimate: typeof Element.prototype.animate;
		};
		state.carouselNode = cast.querySelector('.chosen')!;
		state.carouselCanvas = state.carouselNode.querySelector('canvas')!;
		state.carouselDimensions = [state.carouselCanvas.width, state.carouselCanvas.height];
		state.carouselButton = document.querySelector('.customize-action')!;
		state.carouselRect = JSON.stringify(state.carouselButton.getBoundingClientRect().toJSON());
		const animate = Element.prototype.animate;
		state.carouselAnimate = animate;
		Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
			const animation = animate.apply(this, args);
			if (this.matches('.carousel-character, .cast-reflection-actor')) {
				animation.pause();
				animation.currentTime = 0;
			}
			return animation;
		};
	});
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[1]);
	await expect
		.poll(() =>
			page.locator('.cast').evaluate((cast) => cast.getAnimations({ subtree: true }).length)
		)
		.toBeGreaterThan(0);
	const halfway = await page.locator('.cast').evaluate((cast) => {
		const state = window as unknown as {
			carouselCanvas: HTMLCanvasElement;
			carouselNode: HTMLElement;
			carouselDimensions: number[];
			carouselButton: Element;
			carouselRect: string;
			carouselSample: string;
		};
		for (const animation of cast.getAnimations({ subtree: true })) {
			if (animation.effect!.getTiming().duration !== 220)
				throw new Error('Unbounded carousel duration');
			animation.currentTime = 80;
		}
		state.carouselSample = getComputedStyle(state.carouselNode).transform;
		return {
			retained:
				state.carouselCanvas === state.carouselNode.querySelector('canvas') &&
				state.carouselCanvas.isConnected,
			dimensions: [state.carouselCanvas.width, state.carouselCanvas.height],
			previousDimensions: state.carouselDimensions,
			buttonStable:
				document.querySelector('.customize-action') === state.carouselButton &&
				JSON.stringify(state.carouselButton.getBoundingClientRect().toJSON()) ===
					state.carouselRect,
			moving: state.carouselSample !== state.carouselNode.style.transform,
			pixels: state.carouselCanvas
				.getContext('2d')!
				.getImageData(0, 0, state.carouselCanvas.width, state.carouselCanvas.height)
				.data.some((value, index) => index % 4 === 3 && value !== 0)
		};
	});
	expect(halfway.retained).toBe(true);
	expect(halfway.dimensions).toEqual(halfway.previousDimensions);
	expect(halfway.buttonStable).toBe(true);
	expect(halfway.moving).toBe(true);
	expect(halfway.pixels).toBe(true);
	const boundedMotion = async () => {
		const routes = await page.locator('.cast-character').evaluateAll((nodes) =>
			nodes.flatMap((node) => {
				const animation = node.getAnimations()[0];
				if (!animation) return [];
				const frames = (animation.effect as KeyframeEffect).getKeyframes();
				const reflection = node.previousElementSibling!.getAnimations()[0];
				return [
					{
						frames,
						reflection: (reflection.effect as KeyframeEffect).getKeyframes(),
						timing: animation.effect!.getTiming(),
						reflectionTiming: reflection.effect!.getTiming(),
						positions: frames.map((frame) => new DOMMatrix(String(frame.transform)).m41)
					}
				];
			})
		);
		for (const route of routes) {
			expect(route.reflection).toEqual(route.frames);
			expect(route.reflectionTiming).toEqual(route.timing);
			if (route.frames.length !== 4) continue;
			expect(route.timing.easing).toBe('linear');
			expect(route.frames[1]).toMatchObject({ opacity: '0', offset: 0.5 });
			expect(route.frames[2]).toMatchObject({ opacity: '0', offset: 0.5 });
			expect(route.positions[0] * route.positions[1]).toBeGreaterThanOrEqual(0);
			expect(route.positions[2] * route.positions[3]).toBeGreaterThanOrEqual(0);
		}
	};
	await boundedMotion();
	await page.getByRole('button', { name: 'Previous character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[0]);
	expect(
		await page.evaluate(() => {
			const state = window as unknown as { carouselNode: HTMLElement; carouselSample: string };
			return getComputedStyle(state.carouselNode).transform === state.carouselSample;
		})
	).toBe(true);
	const finish = async () => {
		await page.locator('.cast').evaluate((cast) => {
			for (const animation of cast.getAnimations({ subtree: true })) animation.finish();
		});
		await settled();
		await expect(page.locator('.cast-character')).toHaveCount(3);
	};
	await finish();
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[1]);
	// The character before ids[0] leaves first.
	const firstExit = page.locator(`.cast-character[data-character-id="${all.at(DEMO_COUNT - 2)}"]`);
	await firstExit.evaluate((node) => {
		for (const animation of node.getAnimations()) animation.currentTime = 80;
	});
	const exitOpacity = await firstExit.evaluate((node) => getComputedStyle(node).opacity);
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[2]);
	await expect(firstExit).toHaveCount(1);
	expect(await firstExit.evaluate((node) => getComputedStyle(node).opacity)).toBe(exitOpacity);
	expect(
		await firstExit.evaluate((node) => node.getAnimations()[0].effect!.getTiming().duration)
	).toBe(140);
	await page.getByRole('button', { name: 'Previous character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[1]);
	expect(
		await firstExit.evaluate((node) => {
			const frames = (node.getAnimations()[0].effect as KeyframeEffect).getKeyframes();
			return new DOMMatrix(String(frames.at(-1)!.transform)).m41;
		})
	).toBeLessThan(0);
	await finish();
	const open = async (id: string) => {
		await page.locator('.character-row').nth(all.indexOf(id)).click();
		await expect(chosen).toHaveAttribute('data-character-id', id);
	};
	await open(ids[0]);
	await finish();
	await page.locator('.selection-world').dispatchEvent('wheel', {
		deltaY: 400,
		metaKey: true,
		bubbles: true,
		cancelable: true
	});
	await expect(chosen).toHaveAttribute('data-character-id', ids[2]);
	expect(
		await page
			.locator(`.cast-character[data-character-id="${ids[1]}"]`)
			.evaluate((node) => (node.getAnimations()[0].effect as KeyframeEffect).getKeyframes().length)
	).toBe(2);
	await finish();
	await open(ids[1]);
	await finish();
	await page.evaluate(
		(blockedIds) => {
			const state = window as unknown as {
				carouselReleases: Record<string, () => void>;
				carouselGet: typeof IDBObjectStore.prototype.get;
			};
			state.carouselReleases = {};
			const blocks = new Set(blockedIds);
			state.carouselGet = IDBObjectStore.prototype.get;
			IDBObjectStore.prototype.get = function (key: IDBValidKey) {
				if (this.name === 'projects' && blocks.delete(String(key))) {
					const transaction = this.transaction;
					transaction.addEventListener(
						'complete',
						(event) => {
							event.stopImmediatePropagation();
							state.carouselReleases[String(key)] = () =>
								transaction.dispatchEvent(new Event('complete'));
						},
						{ once: true }
					);
				}
				return state.carouselGet.call(this, key);
			};
			window.dispatchEvent(
				new WheelEvent('wheel', { deltaY: 200, metaKey: true, cancelable: true })
			);
		},
		[ids[2], ids[1]]
	);
	const blocked = (id: string) =>
		expect
			.poll(() =>
				page.evaluate(
					(target) =>
						typeof (window as unknown as { carouselReleases: Record<string, () => void> })
							.carouselReleases[target],
					id
				)
			)
			.toBe('function');
	const release = (id: string) =>
		page.evaluate(
			(target) =>
				(window as unknown as { carouselReleases: Record<string, () => void> }).carouselReleases[
					target
				](),
			id
		);
	await blocked(ids[2]);
	await page.locator('.selection-world').dispatchEvent('wheel', {
		deltaY: -200,
		metaKey: true,
		bubbles: true,
		cancelable: true
	});
	await release(ids[2]);
	await blocked(ids[1]);
	await expect(chosen).toHaveAttribute('data-character-id', ids[2]);
	const arrival = await page
		.locator(`.cast-character[data-character-id="${ids[3]}"]`)
		.evaluate(
			(node) =>
				new DOMMatrix(
					String((node.getAnimations()[0].effect as KeyframeEffect).getKeyframes()[0].transform)
				).m41
		);
	expect(arrival).toBeGreaterThan(0);
	await release(ids[1]);
	await expect(chosen).toHaveAttribute('data-character-id', ids[1]);
	await finish();
	await page.evaluate(() => {
		IDBObjectStore.prototype.get = (
			window as unknown as { carouselGet: typeof IDBObjectStore.prototype.get }
		).carouselGet;
	});
	await open(ids[0]);
	await finish();
	await page.evaluate(async (id) => {
		const { openProject } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
		await openProject(id);
	}, ids[3]);
	await expect(chosen).toHaveAttribute('data-character-id', ids[3]);
	await expect(page.locator('.cast-character[inert]')).toHaveCount(3);
	await finish();
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[4]);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await settled();
	await expect(page.locator('.cast-character')).toHaveCount(3);
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect(chosen).toHaveAttribute('data-character-id', ids[5]);
	await settled();
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	// Six characters fit on this screen, so the count alone, not overflow, must show the field.
	const characterRows = page.locator('.character-rows');
	expect(
		await characterRows.evaluate((list) => list.scrollHeight > list.clientHeight + 1),
		'the six-character list fits without scrolling'
	).toBe(false);
	await expect(
		page.getByRole('searchbox', { name: 'Search characters', exact: true })
	).toBeVisible();
	const search = await revealCharacterSearch(page);
	await search.fill('Carousel trio');
	await expect(page.locator('.character-row')).toHaveCount(3);
	await settled();
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect
		.poll(() =>
			page
				.locator('.cast')
				.evaluate((cast) =>
					cast
						.getAnimations({ subtree: true })
						.some((animation) => (animation.effect as KeyframeEffect).getKeyframes().length === 4)
				)
		)
		.toBe(true);
	await boundedMotion();
	await finish();
	await search.fill('Carousel trio pair');
	await expect(page.locator('.cast-character')).toHaveCount(2);
	await settled();
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await expect
		.poll(() =>
			page.locator('.cast').evaluate((cast) => cast.getAnimations({ subtree: true }).length)
		)
		.toBe(4);
	expect(
		await chosen.evaluate(
			(node) => (node.getAnimations()[0].effect as KeyframeEffect).getKeyframes().length
		)
	).toBe(4);
	await boundedMotion();
	// With two characters the left card is the only side card, so clicking it must rotate the same way as the
	// Previous arrow rather than wrapping around the other way.
	const sideCard = page.locator('.cast-character:not(.chosen):not([inert])');
	await expect(sideCard).toHaveCount(1);
	const sideId = await sideCard.getAttribute('data-character-id');
	await sideCard.click();
	await expect(chosen).toHaveAttribute('data-character-id', sideId!);
	await expect
		.poll(() =>
			chosen.evaluate(
				(node) =>
					(node.getAnimations()[0]?.effect as KeyframeEffect | undefined)?.getKeyframes().length ??
					0
			)
		)
		.toBe(2);
	await page.setViewportSize({ width: 390, height: 844 });
	await settled();
	await expect(page.locator('.cast-character')).toHaveCount(2);
	await search.fill('Carousel trio pair 1');
	await expect(page.locator('.cast-character')).toHaveCount(1);
	await settled();
	// A Cmd wheel steps anywhere on this screen, but a search with one match has nowhere to step and the scene keeps
	// its zoom.
	const fit = await page.locator('.selection-world').getAttribute('data-scene-zoom');
	await page.locator('.selection-world').dispatchEvent('wheel', {
		deltaY: 1000,
		metaKey: true,
		bubbles: true,
		cancelable: true
	});
	await settled();
	await expect(page.locator('.cast-character')).toHaveCount(1);
	await expect(page.locator('.selection-world')).toHaveAttribute('data-scene-zoom', fit!);
	await search.fill('No carousel matches');
	await expect(page.locator('.cast-character')).toHaveCount(0);
	await expect(page.locator('.selection-ring')).toHaveCount(0);
	await settled();
	await page.evaluate(() => {
		Element.prototype.animate = (
			window as unknown as { carouselAnimate: typeof Element.prototype.animate }
		).carouselAnimate;
	});
	await search.fill('');
	await expect(page.locator('.cast-character')).toHaveCount(3);
	await page.getByRole('button', { name: 'Next character', exact: true }).click();
	await settled();
	await expect(page.locator('.cast-character')).toHaveCount(3);
	await expect(page.getByRole('button', { name: 'Next character', exact: true })).toBeFocused();
});

test('fast wheel input skips intermediate loads and keeps the latest selection while loading', async ({
	page
}, info) => {
	const dev = info.config.projects.find((project) => project.name === 'browser-selftests')!.use
		.baseURL!;
	await page.goto(dev);
	await expect(page.locator('.customize-action')).toBeEnabled();
	const all = await page.evaluate(async (demos) => {
		const { openSource } = await import(/* @vite-ignore */ String('/src/lib/dress/project.ts'));
		const { saveImportedCharacter } = await import(
			/* @vite-ignore */ String('/src/lib/store/import.ts')
		);
		const { refreshProjects, openProject, store } = await import(
			/* @vite-ignore */ String('/src/studio/state.svelte.ts')
		);
		const { project } = await openSource('fixture:s2');
		const { splitBase } = await import(/* @vite-ignore */ String('/src/lib/dress/regions.ts'));
		await splitBase(project);
		for (let copy = 1; copy <= 6; copy++)
			await saveImportedCharacter(
				{
					project: { manifest: structuredClone(project.manifest), images: project.images },
					extra: {},
					warnings: []
				},
				`Wheel test ${copy}${copy === 1 ? ' with an exceptionally long character name' : ''}`
			);
		await refreshProjects();
		await openProject(store.projects[demos - 1].id);
		return store.projects.map((project: { id: string }) => project.id) as string[];
	}, DEMO_COUNT);
	// From the last demo on, so ids[1] onward are the saved copies whose loads the test holds.
	const ids = all.slice(DEMO_COUNT - 1);
	const rows = page.locator('.character-row');
	const row = (index: number) => rows.nth(all.indexOf(ids[index]));
	await expect(rows).toHaveCount(all.length);
	await expect(row(0)).toHaveAttribute('aria-pressed', 'true');
	await expect(rows.locator('canvas')).toHaveCount(all.length);
	const customizeButton = page.locator('.customize-action');
	await customizeButton.evaluate((button) => {
		(window as unknown as { customizeButton: Element }).customizeButton = button;
	});
	const customizeAppearance = () =>
		customizeButton.evaluate((button) => ({
			sameNode: button === (window as unknown as { customizeButton: Element }).customizeButton,
			rect: button.getBoundingClientRect().toJSON(),
			opacity: getComputedStyle(button).opacity
		}));
	await expect(customizeButton).toHaveText(
		`Customize ${await page.locator('.selected-caption h2').textContent()}`
	);
	const readyAppearance = await customizeAppearance();
	// The first steps turn the wheel while Control is really held; the rest hold Cmd, which needs no key tracking.
	await page.keyboard.down('Control');
	await page.evaluate(async (first) => {
		const state = window as unknown as {
			wheelReads: string[];
			wheelBlocks: string[];
			wheelReleases: Record<string, () => void>;
			releaseWheelRead?: () => void;
			wheelFailures?: string[];
		};
		state.wheelReads = [];
		state.wheelBlocks = [first];
		state.wheelReleases = {};
		performance.now = () => 0;
		const original = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (key: IDBValidKey) {
			if (this.name === 'projects' && String(key).startsWith('rig-'))
				state.wheelReads.push(String(key));
			const blocked = state.wheelBlocks.indexOf(String(key));
			if (this.name === 'projects' && blocked !== -1) {
				state.wheelBlocks.splice(blocked, 1);
				const transaction = this.transaction;
				transaction.addEventListener(
					'complete',
					(event) => {
						event.stopImmediatePropagation();
						state.releaseWheelRead = () => transaction.dispatchEvent(new Event('complete'));
						state.wheelReleases[String(key)] = state.releaseWheelRead;
					},
					{ once: true }
				);
			}
			const request = original.call(this, key);
			if (this.name === 'projects' && state.wheelFailures?.includes(String(key)))
				Object.defineProperty(request, 'result', { get: () => undefined });
			return request;
		};
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, ctrlKey: true, cancelable: true }));
	}, ids[1]);
	await expect(customizeButton).toHaveAttribute('aria-busy', 'true');
	expect(await customizeAppearance()).toEqual(readyAppearance);
	await expect
		.poll(() =>
			page.evaluate(
				() => typeof (window as unknown as { releaseWheelRead?: () => void }).releaseWheelRead
			)
		)
		.toBe('function');
	await page.evaluate(async () => {
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, ctrlKey: true, cancelable: true }));
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, ctrlKey: true, cancelable: true }));
		await new Promise<void>((resolve) =>
			requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
		);
	});
	expect(
		await page.evaluate(() => (window as unknown as { wheelReads: string[] }).wheelReads)
	).toEqual([ids[1]]);
	await expect(customizeButton).toHaveAttribute('aria-busy', 'true');
	await expect(row(0)).toHaveAttribute('aria-pressed', 'true');
	await page.evaluate(() =>
		(window as unknown as { releaseWheelRead: () => void }).releaseWheelRead()
	);
	await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	expect(await customizeAppearance()).toEqual(readyAppearance);
	const reads = await page.evaluate(
		() => (window as unknown as { wheelReads: string[] }).wheelReads
	);
	expect(reads).toEqual([ids[1], ids[3]]);
	await page.evaluate(() => {
		performance.now = () => 300;
		window.dispatchEvent(
			new WheelEvent('wheel', { deltaY: -1000, ctrlKey: true, cancelable: true })
		);
	});
	// Five steps back from ids[3] wrap around the whole list.
	await expect(rows.nth((all.indexOf(ids[3]) - 5 + all.length) % all.length)).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.keyboard.up('Control');
	const send = (deltas: number[], time: number) =>
		page.evaluate(
			async ({ deltas, time }) => {
				performance.now = () => time;
				for (const deltaY of deltas)
					window.dispatchEvent(
						new WheelEvent('wheel', { deltaY, metaKey: true, cancelable: true })
					);
				await new Promise<void>((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
				);
			},
			{ deltas, time }
		);
	const readIds = () =>
		page.evaluate(() => (window as unknown as { wheelReads: string[] }).wheelReads);
	await page.evaluate(() => {
		(window as unknown as { wheelReads: string[] }).wheelReads = [];
	});
	await send([200, 200, 200], 600);
	await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	expect(await readIds()).toEqual([ids[1]]);
	await send([500], 900);
	await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	await send([100], 910);
	await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	// Wheels that never step clear the pending distance: Shift and Alt belong to the page and browser, a Ctrl pinch or
	// a horizontal swipe zooms the scene.
	for (const [turn, init] of [
		{ shiftKey: true },
		{ ctrlKey: true },
		{ altKey: true },
		{ deltaX: 600 }
	].entries()) {
		const before = await readIds();
		await send([140], 1200 + turn * 600);
		await page.evaluate(
			(init) =>
				window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true, ...init })),
			init
		);
		await send([60], 1210 + turn * 600);
		expect(await readIds()).toEqual(before);
		await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
	}
	// A Cmd wheel is a navigation wheel, so it keeps the pending distance instead of clearing it: 140 + 60 px still
	// crosses one step, and the reverse wheel brings the same character straight back.
	await send([140], 4200);
	await page.evaluate(() =>
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, metaKey: true, cancelable: true }))
	);
	await send([60], 4210);
	await expect(row(5)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.evaluate(() =>
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, metaKey: true, cancelable: true }))
	);
	await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.evaluate(async (ids) => {
		// A trackpad pinch: the scene zooms it and any pending step is dropped.
		window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1, ctrlKey: true, cancelable: true }));
		const { openProject } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
		await openProject(ids[5]);
		const state = window as unknown as {
			wheelBlocks: string[];
			wheelReads: string[];
			wheelReleases: Record<string, () => void>;
		};
		state.wheelReads = [];
		state.wheelBlocks = [ids[6], ids[4]];
		state.wheelReleases = {};
	}, ids);
	const held = (id: string) =>
		expect
			.poll(() =>
				page.evaluate(
					(id) =>
						typeof (window as unknown as { wheelReleases: Record<string, () => void> })
							.wheelReleases[id],
					id
				)
			)
			.toBe('function');
	const release = (id: string) =>
		page.evaluate(
			(id) =>
				(window as unknown as { wheelReleases: Record<string, () => void> }).wheelReleases[id](),
			id
		);
	await send([200], 1500);
	await held(ids[6]);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.evaluate((id) => {
		void import(/* @vite-ignore */ String('/src/studio/state.svelte.ts')).then(({ openProject }) =>
			openProject(id)
		);
	}, ids[4]);
	await held(ids[4]);
	await page.keyboard.press('Escape');
	await expect(page.locator(':popover-open')).toHaveCount(0);
	await send([200], 1800);
	await release(ids[6]);
	await send([], 1800);
	await release(ids[4]);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const { doc } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
				return {
					id: doc.id,
					loading: doc.loading,
					reads: (window as unknown as { wheelReads: string[] }).wheelReads
				};
			})
		)
		.toEqual({ id: ids[6], loading: false, reads: [ids[6], ids[4], ids[6]] });
	await expect(row(6)).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('.customize-action')).toBeEnabled();
	expect(await readIds()).toEqual([ids[6], ids[4], ids[6]]);
	for (const cancel of ['popover', 'filter', 'row', 'modifier']) {
		await page.evaluate(async (ids) => {
			// A pinch drops any pending step so the explicit open below is the one that matters.
			window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1, ctrlKey: true, cancelable: true }));
			const { openProject } = await import(
				/* @vite-ignore */ String('/src/studio/state.svelte.ts')
			);
			await openProject(ids[0]);
			const state = window as unknown as {
				wheelReads: string[];
				wheelBlocks: string[];
				wheelReleases: Record<string, () => void>;
			};
			state.wheelReads = [];
			state.wheelBlocks = [ids[1]];
			state.wheelReleases = {};
		}, ids);
		await send([200], 2100);
		await held(ids[1]);
		await send([200], 2110);
		await customizeButton.click();
		await expect(page.locator('.experience')).toHaveClass(/selection/);
		const search = await revealCharacterSearch(page);
		if (cancel === 'popover')
			await page.getByRole('button', { name: 'More options', exact: true }).click();
		if (cancel === 'filter') await search.fill('Wheel test 3');
		if (cancel === 'row') await row(4).click();
		if (cancel === 'modifier')
			// A pinch in the middle of a step cancels it.
			await page.evaluate(() =>
				window.dispatchEvent(
					new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true })
				)
			);
		await release(ids[1]);
		await expect(page.locator('.customize-action')).toBeEnabled();
		await send([], 2110);
		await expect(page.locator('.experience')).toHaveClass(/selection/);
		if (cancel === 'filter') {
			await expect(rows).toHaveCount(1);
			await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
			expect(await readIds()).toEqual([ids[1], ids[4]]);
			await search.fill('');
		} else {
			await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
			expect(await readIds()).toEqual([ids[1]]);
		}
		if (cancel === 'popover') await page.keyboard.press('Escape');
	}
	for (const [scenario, viewport] of [
		{ width: 1280, height: 720 },
		{ width: 1280, height: 720 },
		{ width: 390, height: 844 },
		{ width: 390, height: 844 }
	].entries()) {
		await page.setViewportSize(viewport);
		await page.evaluate(
			async ({ ids, light }) => {
				const { characters } = await import(
					/* @vite-ignore */ String('/src/studio/experience/state.svelte.ts')
				);
				const { openProject, ui, applyTheme } = await import(
					/* @vite-ignore */ String('/src/studio/state.svelte.ts')
				);
				characters();
				ui.theme = light ? 'light' : 'dark';
				applyTheme();
				await openProject(ids[0]);
				const state = window as unknown as {
					wheelReads: string[];
					wheelBlocks: string[];
					wheelReleases: Record<string, () => void>;
				};
				state.wheelReads = [];
				state.wheelBlocks = [ids[1]];
				state.wheelReleases = {};
			},
			{ ids, light: scenario % 2 === 1 }
		);
		await expect(customizeButton).toHaveAttribute('aria-busy', 'false');
		await customizeButton.evaluate((button) => {
			(window as unknown as { customizeButton: Element }).customizeButton = button;
		});
		const appearance = await customizeAppearance();
		await expect(customizeButton).toHaveText(
			`Customize ${await page.locator('.selected-caption h2').textContent()}`
		);
		await send([200], 3000);
		await held(ids[1]);
		await send([1000], 3010);
		expect(await customizeAppearance()).toEqual(appearance);
		await expect(customizeButton).toHaveAttribute('aria-busy', 'true');
		if (scenario === 3) {
			await customizeButton.click();
			await send([], 3010);
			await expect(page.locator('.experience')).toHaveClass(/selection/);
			expect(await readIds()).toEqual([ids[1]]);
		}
		await release(ids[1]);
		if (scenario !== 3) {
			await expect(row(6)).toHaveAttribute('aria-pressed', 'true');
			await expect(customizeButton).toHaveAttribute('aria-busy', 'false');
			expect(await customizeAppearance()).toEqual(appearance);
			await expect(customizeButton).toHaveAccessibleName(/Customize Wheel test 1 with/);
			await expect(customizeButton).toHaveText(
				'Customize Wheel test 1 with an exceptionally long character name'
			);
			await customizeButton.click();
		}
		await expect(page.locator('.experience')).not.toHaveClass(/selection/);
		expect(await readIds()).toEqual([ids[1], ids[6]]);
		expect(
			await page.evaluate(async () => {
				const { doc } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
				return doc.id;
			})
		).toBe(ids[6]);
	}
	for (const [source, fails] of [
		['wheel', true],
		['row', false],
		['row', true]
	] as const) {
		await page.evaluate(
			async ({ ids, fails }) => {
				const { characters } = await import(
					/* @vite-ignore */ String('/src/studio/experience/state.svelte.ts')
				);
				const { openProject } = await import(
					/* @vite-ignore */ String('/src/studio/state.svelte.ts')
				);
				characters();
				await openProject(ids[0]);
				const state = window as unknown as {
					wheelReads: string[];
					wheelBlocks: string[];
					wheelFailures: string[];
					wheelReleases: Record<string, () => void>;
				};
				state.wheelReads = [];
				state.wheelBlocks = [ids[1]];
				state.wheelFailures = fails ? [ids[1]] : [];
				state.wheelReleases = {};
			},
			{ ids, fails }
		);
		if (source === 'wheel') await send([200], 4000);
		else await row(1).click();
		await held(ids[1]);
		await customizeButton.click();
		await release(ids[1]);
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const { doc } = await import(/* @vite-ignore */ String('/src/studio/state.svelte.ts'));
					return doc.loading;
				})
			)
			.toBe(false);
		await send([], 4000);
		if (fails) {
			await expect(page.locator('.experience')).toHaveClass(/selection/);
			await expect(customizeButton).toHaveAttribute('aria-busy', 'false');
		} else await expect(page.locator('.experience')).not.toHaveClass(/selection/);
		expect(await readIds()).toEqual([ids[1]]);
	}
});

test('selection wheel preserves fast input, normalizes deltas, and respects native scrolling', async ({
	page
}) => {
	await landing(page);
	await page.keyboard.press('Enter');
	// Three genuine local projects exercise wrapping without fixture-only navigation state.
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const exportDialog = page.getByRole('dialog', { name: 'Export', exact: true });
	await exportDialog.getByRole('radio', { name: 'PNG + JSON', exact: true }).click();
	await exportDialog.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	const download = exportDialog.getByRole('button', { name: /^Download ZIP/ });
	await expect(download).toBeEnabled({ timeout: 30_000 });
	const downloaded = page.waitForEvent('download');
	await download.click();
	const bytes = await readFile((await (await downloaded).path())!);
	for (let copy = 0; copy < 2; copy++) {
		await page.locator('.project-btn').click();
		await page
			.locator('#project-menu')
			.getByRole('button', { name: 'New character', exact: true })
			.first()
			.click();
		await page.getByRole('button', { name: 'Import character', exact: true }).click();
		await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import from file', exact: true });
		await dialog
			.getByLabel('Character ZIP', { exact: true })
			.setInputFiles({ name: 'wheel-character.zip', mimeType: 'application/zip', buffer: bytes });
		await expect(
			dialog.getByRole('img', { name: 'Character import preview', exact: true })
		).toBeVisible();
		await dialog.getByLabel('Character name', { exact: true }).fill(`Wheel character ${copy + 1}`);
		await dialog.getByRole('button', { name: 'Import character', exact: true }).click();
		await expect(page.locator('.name-menu .name-text')).toHaveText(`Wheel character ${copy + 1}`, {
			timeout: 30_000
		}); // a full import saves and reopens the character
	}
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	const rows = page.locator('.character-row');
	const count = 2 + DEMO_COUNT;
	await expect(rows).toHaveCount(count);
	const selected = () =>
		rows.evaluateAll((elements) =>
			elements.findIndex((element) => element.getAttribute('aria-pressed') === 'true')
		);
	let index = await selected();
	// A plain wheel over the scene zooms it instead of stepping; one notch out and back leaves it at its fit.
	const scene = page.locator('.selection-world');
	const zoom = async () => Number(await scene.getAttribute('data-scene-zoom'));
	const fit = await zoom();
	await scene.dispatchEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
	await expect.poll(zoom).toBeLessThan(fit);
	expect(await selected()).toBe(index);
	await scene.dispatchEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
	await expect.poll(async () => Math.abs((await zoom()) - fit)).toBeLessThan(1e-3);
	expect(await selected()).toBe(index);
	const wheel = (
		deltaY: number,
		init: {
			deltaMode?: number;
			deltaX?: number;
			shiftKey?: boolean;
			ctrlKey?: boolean;
			metaKey?: boolean;
		} = {}
	) =>
		page.evaluate(
			({ deltaY, init }) =>
				!window.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true, ...init })),
			{ deltaY, init }
		);
	// A plain wheel, Shift, a Ctrl pinch and a horizontal swipe all leave the cast alone.
	for (const init of [{}, { shiftKey: true }, { ctrlKey: true }, { deltaX: 120 }])
		expect(await wheel(60, init)).toBe(false);
	expect(await selected()).toBe(index);
	await page.evaluate(() => {
		const w = window as unknown as { t: number },
			t0 = performance.now();
		w.t = 0;
		performance.now = () => t0 + w.t;
	});
	const at = (t: number, deltaY: number, deltaMode = 0) =>
		page.evaluate(
			async ({ t, deltaY, deltaMode }) => {
				(window as unknown as { t: number }).t = t;
				window.dispatchEvent(
					new WheelEvent('wheel', { deltaY, deltaMode, metaKey: true, cancelable: true })
				);
				await new Promise<void>((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
				);
			},
			{ t, deltaY, deltaMode }
		);
	const step = async (delta: number) => {
		index = (index + delta + count) % count;
		await expect.poll(selected).toBe(index);
		await expect(page.locator('.customize-action')).toBeEnabled();
	};
	await at(0, 100);
	expect(await selected()).toBe(index);
	await at(250, 60);
	expect(await selected()).toBe(index);
	await at(500, 40);
	await step(1);
	// A trackpad pinch clears the pending distance and never steps, so the next turn starts over.
	expect(await wheel(1, { ctrlKey: true })).toBe(false);
	await at(0, 400);
	await step(2);
	await at(300, 13, 1);
	await step(1); // lines × 16 px
	await at(600, -200);
	await step(-1);
	await at(900, 120);
	expect(await selected()).toBe(index);
	await at(1500, 120);
	expect(await selected()).toBe(index);
	await at(1510, 80);
	await step(1);
	await at(2100, 140);
	expect(await selected()).toBe(index);
	await at(2110, -140);
	expect(await selected()).toBe(index);
	await at(2120, -60);
	await step(-1);
	await at(2700, -140);
	expect(await selected()).toBe(index);
	await at(3300, 200);
	await step(1);
	await at(3310, 200);
	await step(1);
	await at(3320, 200);
	await step(1);
	await at(3900, 1, 2);
	// One page is several steps, held to one short of a full lap.
	await step(count - 1);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	// Even a Cmd wheel drops its pending step while a popover is open.
	expect(await wheel(120, { metaKey: true })).toBe(false);
	expect(await selected()).toBe(index);
	await page.keyboard.press('Escape');
	await expect(page.locator(':popover-open')).toHaveCount(0);
	// A plain wheel over the list scrolls it natively and never steps; a Cmd wheel steps from anywhere, including over
	// a list that can still scroll.
	const wheelOnRow = (deltaY: number, t: number, init: { metaKey?: boolean } = {}) =>
		page.evaluate(
			({ deltaY, t, init }) => {
				(window as unknown as { t: number }).t = t;
				return !document
					.querySelector('.character-row')!
					.dispatchEvent(
						new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...init })
					);
			},
			{ deltaY, t, init }
		);
	await page.locator('.character-rows').evaluate((el) => {
		el.style.maxHeight = '40px';
		el.scrollTop = 0;
	});
	await page.locator('.character-rows').hover();
	await page.mouse.wheel(0, 120);
	await expect
		.poll(() => page.locator('.character-rows').evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0);
	expect(await selected()).toBe(index);
	await page.locator('.character-rows').evaluate((el) => (el.scrollTop = 0));
	expect(await wheelOnRow(-120, 3000)).toBe(false); // at the top
	expect(await wheelOnRow(120, 3300)).toBe(false);
	await page.locator('.character-rows').evaluate((el) => (el.scrollTop = el.scrollHeight));
	expect(await wheelOnRow(120, 3600)).toBe(false); // at the bottom
	expect(await selected()).toBe(index);
	expect(await wheelOnRow(200, 3700, { metaKey: true })).toBe(true);
	await step(1); // the list still scrolls, and the modified wheel steps anyway
	await page.locator('.character-rows').evaluate((el) => (el.style.maxHeight = ''));
	expect(await wheelOnRow(200, 3900, { metaKey: true })).toBe(true);
	await step(1);
	// Thumbnails are read once and shared: stepping and opening the name menu read only the record of the character being
	// opened, and its frames, already decoded for its thumbnail, are not read or decoded again.
	await page.evaluate(() => {
		const w = window as unknown as { characterReads: number; frameReads: number };
		w.characterReads = w.frameReads = 0;
		const get = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey) {
			if (this.name === 'projects' && String(key).startsWith('rig-')) w.characterReads++;
			if (this.name === 'blobs') w.frameReads++;
			return get.call(this, key);
		};
	});
	const reads = () =>
		page.evaluate(() => (window as unknown as { characterReads: number }).characterReads);
	const frameReads = () =>
		page.evaluate(() => (window as unknown as { frameReads: number }).frameReads);
	for (const delta of [1, 1, -1]) {
		await page
			.getByRole('button', { name: delta > 0 ? 'Next character' : 'Previous character' })
			.click();
		await step(delta);
	}
	await page.locator('.selected-name').click();
	const menuThumbs = page.locator('#project-menu .character-thumbnail canvas');
	await expect(menuThumbs).toHaveCount(count);
	// Each menu thumbnail is drawn from the shared still at once, not blank while it loads.
	expect(
		await menuThumbs.evaluateAll((canvases) =>
			(canvases as HTMLCanvasElement[]).map((c) =>
				c
					.getContext('2d')!
					.getImageData(0, 0, c.width, c.height)
					.data.some((v, i) => i % 4 === 3 && v > 0)
			)
		)
	).toEqual(Array.from({ length: count }, () => true));
	await page.keyboard.press('Escape');
	expect(await reads()).toBeLessThanOrEqual(3);
	expect(await frameReads()).toBe(0);
	const currentName = await page.locator('.selected-caption h2').textContent();
	await revealCharacterSearch(page);
	await page.getByRole('searchbox', { name: 'Search characters', exact: true }).fill(currentName!);
	await expect(rows).toHaveCount(1);
	const beforeSingleResult = await reads();
	// One match leaves nowhere to step, even for a Cmd wheel.
	expect(await wheelOnRow(120, 5000, { metaKey: true })).toBe(false);
	expect(await wheelOnRow(-120, 5300, { metaKey: true })).toBe(false);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
			)
	);
	await expect(page.locator('.customize-action')).toBeEnabled();
	expect(await reads()).toBe(beforeSingleResult);
});

// Moved from experience.spec.ts (screenshot config) so these behavioral checks gate deploys.
async function customize(page: Page) {
	await landing(page);
	await page.locator('.customize-action').click();
	await expect(page.locator('.world-stage')).toHaveAttribute('data-position', '0.00,0.00');
	await expect(page.getByRole('tablist', { name: 'Customization panels' })).toBeVisible();
}
async function pause(page: Page) {
	const pauseButton = page.getByRole('button', { name: 'Pause', exact: true });
	if (await pauseButton.isVisible()) await pauseButton.click();
}

test('Stow: R and the buttons share one saved flag; Take out turns it off and attacking keeps it', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	// A left panel puts the stage toasts and the offline banner in the same corner beside it.
	await page.addInitScript(() =>
		localStorage.setItem('pixeldoll.studioPanel', JSON.stringify({ side: 'left', autoHide: true }))
	);
	await customize(page);
	// The demo wears a sword without a stowed look: stowed, it hides and a stage toast names it, without buttons.
	const stow = page.locator('.playback-stow');
	await expect(stow).toHaveAccessibleName('Stow');
	await expect(stow).toHaveAttribute('aria-pressed', 'false');
	await world(page).focus();
	await page.keyboard.press('r');
	await expect(stow).toHaveAttribute('aria-pressed', 'true');
	const note = page.locator('.stage-toast', { hasText: 'Hidden while put away: Steel longsword' });
	await expect(note).toBeVisible();
	await expect(note.getByRole('button')).toHaveCount(0);
	// Offline, the banner keeps its corner and the toasts rise above it.
	await page.context().setOffline(true);
	const banner = page.locator('.offline-banner');
	await expect(banner).toBeVisible();
	await expect
		.poll(async () => {
			const [a, b] = [(await banner.boundingBox())!, (await note.boundingBox())!];
			return b.y + b.height <= a.y;
		})
		.toBe(true);
	await page.context().setOffline(false);
	await expect(banner).toHaveCount(0);
	await stow.click();
	await expect(stow).toHaveAttribute('aria-pressed', 'false');
	await stow.click();
	await expect(stow).toHaveAttribute('aria-pressed', 'true');
	// Play shares the flag; attacking never changes it: the attack plays with the weapon still put away.
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	const liveStow = page
		.getByRole('group', { name: 'Game actions', exact: true })
		.getByRole('button', { name: 'Stow', exact: true });
	await expect(liveStow).toHaveAttribute('aria-pressed', 'true');
	await world(page).focus();
	await page.keyboard.press('e');
	await expect(world(page)).toHaveAttribute('data-attack', /^cross-punch /);
	await expect(liveStow).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('r');
	await expect(liveStow).toHaveAttribute('aria-pressed', 'false');
	await liveStow.click();
	await expect(liveStow).toHaveAttribute('aria-pressed', 'true');
	// Stow is saved like the mount: it stays on through a reload, Preview and another character.
	await page.reload();
	await page.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(page.locator('.playback-stow')).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText('Adventurer copy');
	await expect(page.locator('.playback-stow')).toHaveAttribute('aria-pressed', 'true');
	// Character selection's cast shows it, and R there toggles the same flag, as F does the mount.
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	const hero = page.locator('.cast-character.chosen');
	await expect(hero).toHaveAttribute('data-stowed', 'true');
	await selection(page).focus();
	await page.keyboard.press('r');
	await expect(hero).not.toHaveAttribute('data-stowed');
	await page.keyboard.press('r');
	await expect(hero).toHaveAttribute('data-stowed', 'true');
	// The next character is stowed too, on selection and in the Side-scroller.
	const copy = await hero.getAttribute('data-character-id');
	await page.keyboard.press('d');
	await expect(hero).not.toHaveAttribute('data-character-id', copy!);
	await expect(hero).toHaveAttribute('data-stowed', 'true');
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await expect(liveStow).toHaveAttribute('aria-pressed', 'true');
});

test('phone More preserves Redo and closes after restoring a taken-off item state', async ({
	page
}) => {
	// Not about onboarding: the first-visit tips are already done.
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.setViewportSize({ width: 360, height: 844 });
	await customize(page);
	await pause(page);
	const options = page.getByRole('button', { name: 'More options', exact: true });
	const popup = page.locator('#experience-options');
	await options.click();
	await expect(popup.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
	await page.keyboard.press('Escape');
	await page
		.getByRole('navigation', { name: 'Equipment slots', exact: true })
		.getByRole('button', { name: /^Head/ })
		.click();
	const helmet = page.getByRole('button', { name: 'Steel helmet', exact: true });
	const none = page.getByRole('button', { name: 'Empty head', exact: true });
	await expect(helmet).toHaveAttribute('aria-pressed', 'true');
	// One fixed name; aria-pressed carries whether the slot is empty.
	await expect(none).toHaveAttribute('aria-pressed', 'false');
	await none.click();
	await expect(none).toHaveAttribute('aria-pressed', 'true');
	await expect(none).toHaveAccessibleName('Empty head');
	await expect(helmet).toHaveAttribute('aria-pressed', 'false');
	// On a 360 px phone Undo and Redo both live in More.
	await options.click();
	await popup.getByRole('button', { name: /^Undo/ }).click();
	await expect(popup).not.toBeVisible();
	await expect(helmet).toHaveAttribute('aria-pressed', 'true');
	await options.click();
	const redo = popup.getByRole('button', { name: 'Redo Take off', exact: true });
	await expect(redo).toBeVisible();
	await expect(redo).toBeEnabled();
	await redo.click();
	await expect(popup).not.toBeVisible();
	await expect(options).toBeFocused();
	await expect(none).toHaveAttribute('aria-pressed', 'true');
	await expect(helmet).toHaveAttribute('aria-pressed', 'false');
	await options.click();
	await expect(popup.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
});

test('selection search shows an honest zero-result state and preserves native editing', async ({
	page
}) => {
	await landing(page);
	const search = await revealCharacterSearch(page);
	await expect(page.locator('.identity img')).toHaveAttribute('alt', 'PixelDoll');
	const identityTitle = await page.locator('.identity').getAttribute('title');
	expect(identityTitle).toMatch(/^v\d+\.\d+\.\d+\nAbout$/);
	await expect(search).toHaveAttribute('placeholder', `Search (${DEMO_COUNT})`);
	await search.fill('There is no such saved character');
	await expect(page.locator('.character-row')).toHaveCount(0);
	await expect(page.locator('.cast-character')).toHaveCount(0);
	await expect(page.locator('.selected-caption')).toContainText('No matching characters');
	await expect(page.locator('.cast-library')).not.toContainText('No matching characters');
	await expect(search).toHaveAttribute('placeholder', `Search (${DEMO_COUNT})`);
	await expect(page.locator('.customize-action')).toBeDisabled();
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Enter');
	await expect(search).toBeFocused();
	await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible();
	await search.fill('Adventurer');
	await expect(page.locator('.character-row')).toHaveCount(1);
	await expect(page.locator('.customize-action')).toBeEnabled();
});

test('selection search follows the whole library, not the filtered rows', async ({ page }) => {
	await landing(page);
	const search = page.getByRole('searchbox', { name: 'Search characters', exact: true });
	await expect(search).toHaveCount(0);
	const rows = page.locator('.character-rows');
	await rows.evaluate((list) => {
		(list as HTMLElement).style.maxHeight = '40px';
	});
	await expect(search).toBeVisible();
	await search.fill('There is no such saved character');
	await expect(page.locator('.selected-caption')).toContainText('No matching characters');
	// Losing focus or narrowing to nothing never takes the field away from a query.
	await search.blur();
	await expect(search).toBeVisible();
	await expect(search).toHaveValue('There is no such saved character');
	await search.fill('');
	// Back to the whole library: the list still scrolls, so the field stays.
	await expect(search).toBeVisible();
	await rows.evaluate((list) => {
		(list as HTMLElement).style.maxHeight = '';
	});
	await expect(search).toHaveCount(0);
});

test.describe('selected cast centering', () => {
	test.use({ baseURL: `http://127.0.0.1:${process.env.DEV_PORT ?? '5298'}` });
	// Cast centering uses the same layout on both plates. Cover each layout once.
	for (const [theme, width, height] of [
		['dark', 1920, 1080],
		['light', 390, 844],
		['light', 844, 390]
	] as const)
		test(`${theme} ${width}x${height}: one, two and three characters keep every selection centered`, async ({
			page
		}) => {
			await page.setViewportSize({ width, height });
			await landing(page);
			await page.evaluate(async (theme) => {
				const statePath = '/src/studio/state.svelte.ts',
					dbPath = '/src/lib/store/db.ts';
				const state = (await import(
					statePath
				)) as typeof import('../../src/studio/state.svelte.ts');
				const db = (await import(dbPath)) as typeof import('../../src/lib/store/db.ts');
				for (const [name, width, height] of [
					['Wide', 96, 64],
					['Tall', 48, 96]
				] as const) {
					const manifest = JSON.parse(JSON.stringify(state.store.project!.manifest)) as NonNullable<
						typeof state.store.project
					>['manifest'];
					const canvas = document.createElement('canvas');
					canvas.width = width;
					canvas.height = height;
					const context = canvas.getContext('2d')!;
					context.fillStyle = '#d08050';
					context.fillRect(width / 4, 4, width / 2, height - 12);
					const blob = await new Promise<Blob>((resolve) =>
						canvas.toBlob((blob) => resolve(blob!))
					);
					const hash = `sha256:cast-${name}` as const,
						id = `rig-cast-${name}`;
					const body = manifest.items.find((item) => item.id === manifest.rig.baseItem)!;
					body.regions = undefined;
					body.materials = [];
					body.baseHash = hash;
					body.layers = [{ id: 'main', role: 'fg', z: 0, cells: { walk: { south: [hash] } } }];
					manifest.name = `Center pair ${name}`;
					manifest.items = [body];
					manifest.materials = [];
					manifest.presets = [];
					manifest.rig.cell = { w: width, h: height };
					manifest.rig.pivot = { x: width / 2, y: height - 8 };
					manifest.rig.baseHash = hash;
					manifest.rig.rest = undefined;
					manifest.rig.directions = [{ id: 'south' }];
					manifest.rig.animations = [
						{
							...manifest.rig.animations[0],
							id: 'walk',
							cells: 1,
							frames: [{ cell: 0, ms: 400 }]
						}
					];
					await db.putCharacter(
						id,
						{ id, manifest, origin: 'studio', savedAt: new Date().toISOString() },
						new Map([[hash.slice(7), blob]])
					);
				}
				state.ui.theme = theme;
				await state.refreshProjects();
			}, theme);
			const search = await revealCharacterSearch(page);
			for (const [query, count] of [
				['Adventurer', 1],
				['Center pair', 2],
				['', 2 + DEMO_COUNT]
			] as const) {
				await search.fill(query);
				await expect(page.locator('.character-row')).toHaveCount(count);
				await expect(page.locator('.character-row[aria-pressed="true"]')).toHaveCount(1);
				await expect(page.locator('.customize-action')).toBeEnabled();
				for (let index = 0; index < count; index++) {
					const row = page.locator('.character-row').nth(index);
					if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
					await expect(row).toHaveAttribute('aria-pressed', 'true');
					await expect(page.locator('.customize-action')).toBeEnabled();
					// The cast shows the selection and at most one neighbor on each side.
					await expect(page.locator('.cast-character')).toHaveCount(Math.min(count, 3));
					await expect
						.poll(
							() =>
								page.locator('.cast').evaluate(async (cast) => {
									const { stills } = await import(
										/* @vite-ignore */ String('/src/studio/experience/thumbnails.svelte.ts')
									);
									const stage = cast.getBoundingClientRect();
									const node = cast.querySelector<HTMLElement>('.chosen')!;
									const still = stills.get(node.dataset.characterId!)!;
									const selected = node.querySelector('canvas')!.getBoundingClientRect();
									const bodyCenter =
										selected.left +
										((still.frame.x + still.body.w / 2 - still.body.x) * selected.width) /
											still.image!.w;
									const caption = document
										.querySelector('.selected-caption')!
										.getBoundingClientRect();
									const center = stage.left + stage.width / 2;
									return Math.max(
										Math.abs(bodyCenter - center),
										Math.abs(caption.left + caption.width / 2 - center)
									);
								}),
							{
								message: `${count} characters, selection ${index}: selected cast aligns with its caption`
							}
						)
						.toBeLessThanOrEqual(1);
					const ring = page.locator('.selection-ring');
					await expect(ring).toHaveCount(1);
					await expect(ring).toHaveAttribute(
						'data-selected-id',
						(await page.locator('.cast-character.chosen').getAttribute('data-character-id'))!
					);
					await expect
						.poll(() =>
							ring.evaluate((node) => {
								const bounds = node.getBoundingClientRect();
								const chosen = document
									.querySelector('.cast-character.chosen')!
									.getBoundingClientRect();
								const caption = document
									.querySelector('.selected-caption')!
									.getBoundingClientRect();
								const cast = document.querySelector('.cast')!.getBoundingClientRect();
								const library = document.querySelector('.cast-library')!.getBoundingClientRect();
								return (
									Math.abs(bounds.left + bounds.width / 2 - cast.left - cast.width / 2) <= 1 &&
									bounds.top <= chosen.bottom &&
									bounds.bottom >= chosen.bottom &&
									caption.top - bounds.bottom >= 12 &&
									(!document.querySelector('.sheet-layout') || library.top - caption.bottom >= 11.9)
								);
							})
						)
						.toBe(true);
					await selection(page).focus();
					await page.keyboard.press('ArrowRight');
					await expect(page.locator('.character-row').nth((index + 1) % count)).toHaveAttribute(
						'aria-pressed',
						'true'
					);
					await expect(page.locator('.customize-action')).toBeEnabled();
				}
			}
		});
	test('neighboring hit areas meet at the painted gap midpoint and select the nearest character', async ({
		page
	}) => {
		await landing(page);
		await page.evaluate(async () => {
			const { openSource } = await import(/* @vite-ignore */ String('/src/lib/dress/project.ts'));
			const { saveImportedCharacter } = await import(
				/* @vite-ignore */ String('/src/lib/store/import.ts')
			);
			const { refreshProjects, openProject, store } = await import(
				/* @vite-ignore */ String('/src/studio/state.svelte.ts')
			);
			const { project } = await openSource('fixture:s2');
			for (let copy = 1; copy <= 2; copy++)
				await saveImportedCharacter(
					{
						project: { manifest: structuredClone(project.manifest), images: project.images },
						extra: {},
						warnings: []
					},
					`Hit area ${copy}`
				);
			await refreshProjects();
			await openProject(store.projects[0].id);
		});
		await expect(page.locator('.character-row')).toHaveCount(2 + DEMO_COUNT);
		await expect(page.locator('.cast-character')).toHaveCount(3);
		const settled = () =>
			expect
				.poll(() =>
					page.locator('.cast').evaluate((cast) => cast.getAnimations({ subtree: true }).length)
				)
				.toBe(0);
		const reachable = () =>
			expect
				.poll(() =>
					page
						.locator('.cast-character')
						.evaluateAll((nodes) =>
							nodes.every((node) =>
								(node as HTMLElement).style.getPropertyValue('--cast-reach-left')
							)
						)
				)
				.toBe(true);
		await settled();
		await reachable();

		for (const [width, height] of [
			[1280, 800],
			[390, 844]
		] as const) {
			await page.setViewportSize({ width, height });
			await settled();
			await reachable();
			const gaps = await page.locator('.cast').evaluate((cast) => {
				const rows = [...cast.querySelectorAll<HTMLElement>('.cast-character:not([inert])')]
					.map((node) => {
						const rect = node.getBoundingClientRect();
						return {
							id: node.dataset.characterId!,
							chosen: node.classList.contains('chosen'),
							left: rect.left,
							right: rect.right,
							top: rect.top,
							bottom: rect.bottom
						};
					})
					.sort((left, right) => left.left - right.left);
				return rows.slice(0, -1).map((left, index) => {
					const right = rows[index + 1];
					const middle = (left.right + right.left) / 2;
					const y = (Math.max(left.top, right.top) + Math.min(left.bottom, right.bottom)) / 2;
					const owner = (x: number) =>
						document.elementFromPoint(x, y)?.closest<HTMLElement>('.cast-character')?.dataset
							.characterId ?? null;
					return {
						left: left.id,
						right: right.id,
						chosenIsLeft: left.chosen,
						chosenIsRight: right.chosen,
						middle,
						y,
						leftOwner: owner(middle - 2),
						rightOwner: owner(middle + 2)
					};
				});
			});
			expect(gaps.length).toBeGreaterThan(0);
			for (const gap of gaps) {
				expect(gap.leftOwner, `${width}x${height}: ${gap.left} reaches the midpoint`).toBe(
					gap.left
				);
				expect(gap.rightOwner, `${width}x${height}: ${gap.right} reaches the midpoint`).toBe(
					gap.right
				);
			}
			const gap = gaps.find((entry) => entry.chosenIsLeft || entry.chosenIsRight)!;
			const fromLeft = gap.chosenIsRight;
			const target = fromLeft ? gap.left : gap.right;
			await page.mouse.click(gap.middle + (fromLeft ? -4 : 4), gap.y);
			await expect(page.locator('.cast-character.chosen')).toHaveAttribute(
				'data-character-id',
				target
			);
			await settled();
		}
	});
});

test('saved light appearance applies before the application module initializes', async ({
	page,
	context
}) => {
	await context.addInitScript(() => localStorage.setItem('pixeldoll.theme', 'light'));
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let blocked = 0;
	await context.route('**/*', async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		// Let synchronous head helpers finish parsing the page; hold the application modules.
		if (
			request.resourceType() === 'script' &&
			!path.endsWith('/appearance.js') &&
			!path.endsWith('/install.js')
		) {
			blocked++;
			await held;
		}
		await route.fallback().catch(() => {});
	});
	try {
		await page.goto('/', { waitUntil: 'commit' });
		await expect.poll(() => blocked).toBeGreaterThan(0);
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('light');
		await expect(page.locator('#startup-message')).toBeHidden();
		await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toHaveCount(0);
	} finally {
		release();
	}
	await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible();
	await expect(page.locator('#startup-message')).toHaveCount(0);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test.describe('two-finger equipment input', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	test('a second finger equips an item while the first continues moving', async ({
		page,
		context
	}) => {
		// Not about onboarding: the first-visit tips are already done.
		await page.addInitScript(() => {
			localStorage.setItem(
				'pixeldoll.tips',
				'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
			);
			localStorage.setItem('pixeldoll.visited', '1');
		});
		await landing(page);
		await page.locator('.customize-action').click();
		await equipmentGroup(page, 'Head');
		await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
		const box = (await world(page).boundingBox())!;
		const start = { x: box.x + 12, y: box.y + box.height / 2, id: 1 };
		const moving = { ...start, x: start.x + 42 };
		const hat = page.getByRole('button', { name: /^Wizard hat(,|$)/ });
		// The phone panel shows one full row, so the second row is scrolled to, as a finger would.
		await hat.scrollIntoViewIfNeeded();
		const target = (await hat.boundingBox())!;
		const second = { x: target.x + target.width / 2, y: target.y + target.height / 2, id: 2 };
		const cdp = await context.newCDPSession(page);
		const position = () =>
			world(page).evaluate((element) => Number(element.dataset.position!.split(',')[0]));
		try {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moving] });
			await expect.poll(position).toBeGreaterThan(5);
			const before = await position();
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [moving, second]
			});
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [moving, { ...second, x: second.x + 20 }]
			});
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchEnd',
				touchPoints: [{ ...second, x: second.x + 20 }]
			});
			await expect(hat).toHaveAttribute('aria-pressed', 'false'); // A dragged second finger is not an equipment tap.
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [moving, second]
			});
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] });
			await expect(hat).toHaveAttribute('aria-pressed', 'true');
			await expect.poll(position).toBeGreaterThan(before + 5);
			await expect(page.locator('.world-stick')).toBeVisible();
		} finally {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
			await cdp.detach();
		}
	});
});

// Real touch through CDP; a mouse walks to a clicked point instead (live views mouse test). Sizes mirror MOTION.joystick.
for (const screen of [
	{ name: 'phone portrait', width: 390, height: 844, touch: true, theme: 'dark' },
	{ name: 'phone landscape', width: 844, height: 390, touch: true, theme: 'light' }
] as const)
	test.describe(`world joystick on ${screen.name}`, () => {
		test.use({
			viewport: { width: screen.width, height: screen.height },
			isMobile: screen.touch,
			hasTouch: screen.touch
		});
		test('the thumb center stays on a circle, follows the finger and moves the character in both live views', async ({
			page,
			context
		}) => {
			const compact = screen.width <= 360 || screen.height <= 400;
			const base = compact ? 128 : 144,
				thumb = compact ? 44 : 48,
				travel = (base - thumb) / 2 - 2;
			await context.addInitScript((theme) => {
				try {
					localStorage.setItem('pixeldoll.theme', theme);
				} catch {
					/* Opaque initial pages have no storage. */
				}
			}, screen.theme);
			await landing(page);
			await page.locator('.customize-action').click();
			const near = (actual: number, expected: number) =>
				expect(Math.abs(actual - expected)).toBeLessThan(1);
			const position = () =>
				world(page).evaluate((element) => element.dataset.position!.split(',').map(Number));
			// A blank world point with room for the whole base on the left half (clear of the game controls), nearest the stage center.
			const blank = () =>
				page.evaluate(
					(inset) => {
						const r = document.querySelector('.world-stage')!.getBoundingClientRect();
						const points: { x: number; y: number }[] = [];
						for (let y = r.top + inset; y <= r.bottom - inset; y += 8)
							for (let x = r.left + inset; x < innerWidth / 2; x += 8) points.push({ x, y });
						const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
						points.sort(
							(a, b) =>
								Math.hypot(a.x - center.x, a.y - center.y) -
								Math.hypot(b.x - center.x, b.y - center.y)
						);
						const found = points.find((p) =>
							document.elementFromPoint(p.x, p.y)?.classList.contains('world-input')
						);
						return found && { x: Math.round(found.x), y: Math.round(found.y) };
					},
					base / 2 + 4
				);
			const measure = () =>
				page.evaluate(() => {
					const stick = document.querySelector('.world-stick');
					if (!stick) return null;
					const knob = stick.querySelector('.joystick-thumb')!,
						b = stick.getBoundingClientRect(),
						t = knob.getBoundingClientRect();
					const probe = document.body.appendChild(document.createElement('i'));
					probe.style.background = 'var(--bu-accent)';
					const accent = getComputedStyle(probe).backgroundColor;
					probe.remove();
					return {
						base: { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width, height: b.height },
						thumb: { x: t.x + t.width / 2, y: t.y + t.height / 2, width: t.width },
						inside:
							t.left >= b.left - 0.5 &&
							t.right <= b.right + 0.5 &&
							t.top >= b.top - 0.5 &&
							t.bottom <= b.bottom + 0.5,
						thumbEdge: getComputedStyle(knob).borderTopColor,
						trackShadow: getComputedStyle(stick).boxShadow,
						trackOutline: getComputedStyle(stick).outlineStyle,
						thumbShadow: getComputedStyle(knob).boxShadow,
						thumbOutline: getComputedStyle(knob).outlineStyle,
						accent
					};
				});
			const cdp = await context.newCDPSession(page);
			const press = (type: 'down' | 'move' | 'up', x = 0, y = 0) =>
				cdp.send('Input.dispatchTouchEvent', {
					type: type === 'down' ? 'touchStart' : type === 'move' ? 'touchMove' : 'touchEnd',
					touchPoints: type === 'up' ? [] : [{ x, y, id: 1 }]
				});
			let pressed = false;
			try {
				for (const view of ['Top-down', 'Side-scroller'] as const) {
					const side = view === 'Side-scroller';
					await modes(page).getByRole('button', { name: view, exact: true }).click();
					await expect(world(page)).toHaveAttribute('data-position', '0.00,0.00');
					// Keep the full joystick gesture clear of notices.
					for (const dismiss of await page
						.getByRole('button', { name: 'Dismiss notification' })
						.all())
						if (await dismiss.isVisible()) await dismiss.click();
					const start = (await blank())!;
					expect(start, 'a blank world point fits the whole stick').toBeTruthy();
					await press('down', start.x, start.y);
					pressed = true;
					await expect(page.locator('.world-stick')).toBeVisible();
					// Measure after the entrance scale settles.
					await page.waitForFunction(
						() => document.querySelector('.world-stick')!.getAnimations().length === 0
					);
					let m = (await measure())!;
					near(m.base.width, base);
					near(m.base.height, side ? thumb + 4 : base);
					near(m.thumb.width, thumb);
					near(m.thumb.x, start.x);
					near(m.thumb.y, start.y);
					// Past full throw on a diagonal: the thumb stops inside the ring and the ring follows.
					const finger = side
						? { x: start.x - 100, y: start.y + 50 }
						: { x: start.x + 80, y: start.y - 80 };
					await press('move', (start.x + finger.x) / 2, (start.y + finger.y) / 2);
					await press('move', finger.x, finger.y);
					await expect.poll(async () => Math.round((await measure())!.thumb.x)).toBe(finger.x);
					m = (await measure())!;
					expect(m.inside).toBe(true);
					near(Math.hypot(m.thumb.x - m.base.x, m.thumb.y - m.base.y), travel);
					expect(m.thumbEdge, 'the thumb is outlined in the theme accent').toBe(m.accent);
					for (const treatment of [m.trackShadow, m.trackOutline, m.thumbShadow, m.thumbOutline])
						expect(treatment, 'the joystick has one edge without a halo, keyline or shadow').toBe(
							'none'
						);
					// The side rail steers only along x; a finger below it re-baselines its lift lane, so the rail
					// follows it down with the thumb on it (joystick.ts JoystickLift).
					if (side) {
						near(m.thumb.y, finger.y);
						near(m.base.y, finger.y);
					} else near(m.thumb.y, finger.y);
					if (side) {
						await expect.poll(async () => (await position())[0]).toBeLessThan(-2);
						expect((await position())[1]).toBe(0);
						// Sliding up out of the rail lifts the thumb into its lane: the character jumps, the Jump
						// button lights, and the rail keeps steering west (joystick.ts JoystickLift).
						const lane = Math.ceil(travel * 0.6);
						// Every takeoff while the thumb is up: a height that rises again after falling.
						await world(page).evaluate((host) => {
							const heights: number[] = [];
							(window as unknown as { takeoffs: () => number }).takeoffs = () =>
								heights.filter(
									(h, i) => i > 1 && h > heights[i - 1]! && heights[i - 1]! < heights[i - 2]!
								).length;
							new MutationObserver(() => heights.push(Number(host.dataset.jump || 0))).observe(
								host,
								{
									attributeFilter: ['data-jump']
								}
							);
						});
						const takeoffs = () =>
							page.evaluate(() => (window as unknown as { takeoffs: () => number }).takeoffs());
						for (let rise = 4; rise <= lane + 12; rise += 4)
							await press('move', finger.x, finger.y - rise);
						await expect(page.locator('.world-stick')).toContainClass('lifted');
						const roof = await page.evaluate(() => {
							const stick = document.querySelector('.world-stick')!.getBoundingClientRect(),
								thumb = document
									.querySelector('.world-stick .joystick-thumb')!
									.getBoundingClientRect(),
								roof = document
									.querySelector('.world-stick .joystick-roof')!
									.getBoundingClientRect();
							return {
								stick: stick.top,
								climb: stick.top + stick.height / 2 - (thumb.top + thumb.height / 2),
								thumb: thumb.top,
								top: roof.top,
								bottom: roof.bottom
							};
						});
						// The lane stands on the rail's top edge, and a finger past it holds the thumb a full lane up.
						near(roof.bottom, roof.stick);
						near(roof.climb, Math.round(travel * 0.6));
						expect(roof.thumb, 'the lifted thumb sits inside the lane').toBeGreaterThanOrEqual(
							roof.top
						);
						await expect(page.getByRole('button', { name: 'Jump', exact: true })).toHaveAttribute(
							'data-active',
							''
						);
						await expect
							.poll(async () => Number(await world(page).getAttribute('data-jump')))
							.toBeGreaterThan(0.1);
						const steering = (await position())[0];
						await expect.poll(async () => (await position())[0]).toBeLessThan(steering - 2);
						// Held up in the lane, it jumps again on every landing like a held Jump button.
						await expect.poll(takeoffs).toBeGreaterThanOrEqual(1);
						await press('move', finger.x, finger.y);
						await expect(page.locator('.world-stick')).not.toContainClass('lifted');
						await expect(world(page)).toHaveAttribute('data-jump', '0.000');
						await expect(
							page.getByRole('button', { name: 'Jump', exact: true })
						).not.toHaveAttribute('data-active');
					} else
						await expect
							.poll(async () => {
								const [x, y] = await position();
								return x > 2 && y > 2;
							})
							.toBe(true);
					await press('up');
					pressed = false;
					await expect(page.locator('.world-stick')).toHaveCount(0);
					const stopped = await position();
					await page.waitForTimeout(120);
					expect(await position()).toEqual(stopped);
				}
			} finally {
				if (pressed) await press('up');
				await cdp.detach();
			}
		});
	});

test('category menu Random is one named undo step and Equipped keeps Random look reachable on a 320 px phone', async ({
	page
}) => {
	// Not about onboarding: the first-visit tips are already done.
	await page.addInitScript(() => {
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await page.setViewportSize({ width: 1440, height: 900 });
	await customize(page);
	await pause(page);
	const undo = page.locator('.header-undo'),
		redo = page.locator('.header-redo');
	await expect(undo).toBeDisabled();
	const slotMenu = page.locator('#slot-menu');
	await page.locator('[data-slot-button="head"]').hover();
	await page.getByRole('button', { name: 'More actions for Head', exact: true }).click();
	await slotMenu.getByRole('menuitem', { name: 'Random head item', exact: true }).click();
	await expect(slotMenu).toBeVisible();
	await expect(undo).toHaveAccessibleName('Undo Random head item');
	await page.keyboard.press('Escape');
	await undo.click();
	await expect(undo).toBeDisabled();
	await expect(redo).toHaveAccessibleName('Redo Random head item');
	// The demo wears its only body item, so only the color roll is available.
	await page.locator('[data-slot-button="torso_inner"]').hover();
	await page.getByRole('button', { name: 'More actions for Body', exact: true }).click();
	await expect(
		slotMenu.getByRole('menuitem', { name: 'Random body item', exact: true })
	).toBeDisabled();
	const bodyRandom = slotMenu.getByRole('menuitem', {
		name: 'Random body item and color',
		exact: true
	});
	await expect(bodyRandom).toBeEnabled();
	await bodyRandom.click();
	await expect(undo).toHaveAccessibleName('Undo Random body item and color');
	await expect(bodyRandom).toBeFocused();
	await bodyRandom.press('Enter');
	await expect(bodyRandom).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(
		page
			.locator('.equipment-scroll')
			.getByRole('button', { name: /^Leather vest/ })
			.first()
	).toHaveAttribute('aria-pressed', 'true');
	// Outfits: Cancel and Save hand focus back to the button that opened the name field.
	await equipmentMode(page, 'Outfits');
	const saveLook = page.getByRole('button', { name: 'Save current look', exact: true });
	await saveLook.click();
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(saveLook).toBeFocused();
	await saveLook.click();
	await page.getByRole('textbox', { name: 'Outfit name', exact: true }).fill('Focus look');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(saveLook).toBeFocused();
	await equipmentMode(page, 'Wardrobe');

	const equippedCount = page.locator('.overview-head .bu-section-count > [aria-hidden="true"]');
	await expect(equippedCount).toBeVisible();
	await expect(equippedCount).toHaveText('5');
	// Phones move lower-frequency actions into More, so the character name stays whole.
	for (const width of [390, 320]) {
		await page.setViewportSize({ width, height: 568 });
		await page.mouse.move(0, 0);
		// The Try on tabs give up the visible count before their labels, so phone panels keep the spoken count only.
		await expect(equippedCount).toBeHidden();
		await expect(equippedCount).toHaveText('5');
		await expect(page.locator('.overview-head .bu-section-count .sr')).toHaveText('5 items worn');
		await expect(
			page.getByRole('button', { name: 'More actions for Head', exact: true })
		).toHaveCSS('pointer-events', 'auto');
		await expect(page.getByRole('button', { name: 'New head item', exact: true })).toHaveCSS(
			'pointer-events',
			'auto'
		);
		await expect
			.poll(() =>
				page.locator('.name-line .name-text').evaluate((h) => h.scrollWidth <= h.clientWidth)
			)
			.toBe(true);
	}
	await page
		.locator('#wardrobe-list')
		.evaluate((list) => list.scrollTo({ top: 0, behavior: 'instant' }));
	const equippedMore = page.getByRole('button', { name: 'More actions for Equipped', exact: true });
	await page.mouse.move(0, 0);
	await expect(equippedMore).toHaveCSS('pointer-events', 'auto');
	const moreOptions = page.getByRole('button', { name: 'More options', exact: true });
	const menu = page.locator('#experience-options');
	await equippedMore.click();
	await page.getByRole('menuitem', { name: 'Take off all', exact: true }).click();
	await expect(equippedCount).toHaveCount(0);
	await moreOptions.click();
	await menu.getByRole('button', { name: /^Undo Take off/ }).click();
	await expect(equippedCount).toHaveText('5');
	await expect(page.locator('.overview-head .bu-section-count .sr')).toHaveText('5 items worn');
	await equippedMore.click();
	await page.getByRole('menuitem', { name: 'Random look', exact: true }).click();
	const randomColors = page.getByRole('menuitem', { name: 'Random look and colors', exact: true });
	await expect(randomColors).toBeVisible();
	await randomColors.click();
	await expect(randomColors).toBeFocused();
	await page.keyboard.press('Escape');
	await moreOptions.click();
	await expect(
		menu.getByRole('button', { name: 'Undo Random look and colors', exact: true })
	).toBeEnabled();
	await page.keyboard.press('Escape');
});

const worldPlacement = (page: Page) =>
	page.locator('.scene-backdrop').evaluate((el) => {
		const { backgroundSize, backgroundPosition } = getComputedStyle(el);
		return { backgroundSize, backgroundPosition };
	});

/** Issues with the world image: element short of the screen, a gap or a stretched image. */
const worldIssues = (page: Page) =>
	page.locator('.scene-backdrop').evaluate((el) => {
		const style = getComputedStyle(el),
			box = el.getBoundingClientRect(),
			[w, h] = style.backgroundSize.split(' ').map(parseFloat),
			[x, y] = style.backgroundPosition.split(' ').map(parseFloat),
			issues: string[] = [];
		if (box.top > 0 || box.width < innerWidth) issues.push('element short of the screen');
		if (x > 0.5 || y > 0.5 || x + w < innerWidth - 0.5 || y + h < box.height - 0.5)
			issues.push('image gap');
		if (Math.abs(w / h - 1672 / 941) > 0.002) issues.push('stretched');
		return issues;
	});

// The geometry checks that experience.spec.ts only runs in its screenshot config, so main CI gates on them too.
for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 768, height: 1024 },
	{ width: 390, height: 844 },
	{ width: 320, height: 400 },
	{ width: 844, height: 390 }
])
	test(`${viewport.width}×${viewport.height} world covers the screen, the sheet and header follow the shared geometry`, async ({
		page
	}) => {
		await page.setViewportSize(viewport);
		await landing(page);
		const characters = await worldPlacement(page);
		// Characters: the world image covers the whole screen, uniformly scaled.
		expect(await worldIssues(page)).toEqual([]);
		expect(
			(await page.locator('.scene-backdrop').boundingBox())!.height,
			'Characters has no sheet to hide a gap'
		).toBeCloseTo(viewport.height, 0);
		await page.locator('.customize-action').click();
		await expect(page.getByRole('tablist', { name: 'Customization panels' })).toBeVisible();
		await pause(page);
		const g = previewLayout(viewport.width, viewport.height);
		// Customize: the same still world, behind a sheet too.
		expect(await worldIssues(page)).toEqual([]);
		expect(await worldPlacement(page)).toEqual(characters);
		const rail = (await page.locator('.equipment-rail').boundingBox())!;
		if (g.sheet) expect(rail.height).toBeCloseTo(g.sheetHeight, 0);
		// Beside the stage, the panel and its slot rail run to the window's bottom edge (the lists pad their own margin).
		else {
			expect(rail.y + rail.height).toBeCloseTo(viewport.height, 0);
			const slots = await page.locator('.slot-rail-column').boundingBox();
			if (slots) expect(slots.y + slots.height).toBeCloseTo(viewport.height, 0);
		}
		const header = (await page.locator('.experience-header').boundingBox())!;
		expect(header.y).toBeCloseTo(g.top, 0);
		expect(header.height).toBeCloseTo(g.row, 0);
		if (!g.phone && !g.short) {
			// The view switch prefers the character's center (the stage's middle); with too little room beside the name
			// and actions it stops at the nearest clear spot, never farther from the character than the window center.
			const views = (await page
				.getByRole('group', { name: 'Character view', exact: true })
				.boundingBox())!;
			const center = views.x + views.width / 2,
				stageCenter = (g.stage.l + g.stage.r) / 2;
			// Either on the character's center, or held 12 px from the name or the actions (font widths vary by platform).
			const edges = await page.evaluate(() => {
				const right = (sel: string) =>
					Math.max(
						...[...document.querySelector(sel)!.children].map(
							(e) => e.getBoundingClientRect().right
						)
					);
				const left = (sel: string) =>
					Math.min(
						...[...document.querySelector(sel)!.children]
							.map((e) => e.getBoundingClientRect())
							.filter((r) => r.width > 0)
							.map((r) => r.left)
					);
				return { start: right('.header-start'), end: left('.header-actions') };
			});
			const centered = Math.abs(center - stageCenter) < 1,
				againstStart = Math.abs(views.x - (edges.start + 12)) < 1.5,
				againstEnd = Math.abs(views.x + views.width - (edges.end - 12)) < 1.5;
			expect(centered || againstStart || againstEnd).toBe(true);
			expect(Math.abs(center - stageCenter)).toBeLessThanOrEqual(
				Math.abs(viewport.width / 2 - stageCenter) + 1
			);
		}
		// The playback bar sits between the stage and the panel.
		const playback = (await page.getByRole('toolbar', { name: 'Preview controls' }).boundingBox())!;
		expect(playback.y + playback.height).toBeLessThanOrEqual(g.sheet ? rail.y : viewport.height);
		expect(playback.x).toBeGreaterThanOrEqual(0);
		expect(playback.x + playback.width).toBeLessThanOrEqual(viewport.width);
	});

test('leaving a live view clears its sky so Preview never shows a stale one', async ({ page }) => {
	await customize(page);
	const painted = () =>
		page.locator('.world-sky').evaluate((canvas) => {
			const c = canvas as HTMLCanvasElement;
			if (!c.width || !c.height) return false;
			const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
			for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
			return false;
		});
	const views = page.getByRole('group', { name: 'Character view', exact: true });
	await views.getByRole('button', { name: 'Top-down', exact: true }).click();
	await expect.poll(painted, { timeout: 10_000 }).toBe(true);
	await views.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect.poll(painted).toBe(false);
	await views.getByRole('button', { name: 'Side-scroller', exact: true }).click();
	await expect.poll(painted, { timeout: 10_000 }).toBe(true);
	await views.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect.poll(painted).toBe(false);
});

for (const locale of ['pt-BR', 'tr'])
	test(`translated customization tabs fit one row on a 320px phone (${locale})`, async ({
		page
	}) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await page.addInitScript(
			(language) => localStorage.setItem('pixeldoll.locale', language),
			locale
		);
		await page.goto('/');
		await page.locator('.customize-action').click();
		const labels = page.locator('.equipment-modes [role="tab"] .bu-tab-label');
		await expect(labels).toHaveCount(5);
		const boxes = await labels.evaluateAll((elements) =>
			elements.map((element) => {
				const range = document.createRange();
				range.selectNodeContents(element);
				return range.getBoundingClientRect().toJSON();
			})
		);
		for (const [index, box] of boxes.entries()) {
			expect(box.left).toBeGreaterThanOrEqual(16);
			expect(box.right).toBeLessThanOrEqual(304);
			for (const next of boxes.slice(index + 1)) {
				expect(box.right).toBeLessThanOrEqual(next.left);
				expect(box.top).toBe(next.top);
			}
		}
	});

test('a 320px bar keeps Export and the panel toggle reachable for a long name', async ({
	page
}) => {
	// Keep the audio shortcut visible until the header needs its room.
	await page.addInitScript(() =>
		localStorage.setItem(
			'pixeldoll.audio',
			JSON.stringify({
				muted: false,
				musicMuted: false,
				effectsMuted: false,
				music: 20,
				effects: 20
			})
		)
	);
	await page.setViewportSize({ width: 320, height: 568 });
	await customize(page);
	const toggle = page.getByRole('button', { name: 'Customization', exact: true });
	const more = page.getByRole('button', { name: 'More options', exact: true });
	const bar = page.locator('.experience-header');
	const fits = () => bar.evaluate((header) => header.scrollWidth <= header.clientWidth + 1);
	// Equal insets on both sides of the floating bar.
	const barBox = (await bar.boundingBox())!;
	expect(barBox.x).toBe(8);
	expect(page.viewportSize()!.width - barBox.x - barBox.width).toBe(8);
	await expect(bar.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
	expect(await fits()).toBe(true);
	await more.click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('.name-text .badge')).toHaveCount(0);
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Rename…');
	const rename = page.getByRole('dialog', { name: 'Rename character', exact: true });
	const longName = 'A very long character name that cannot fit';
	await rename.getByRole('textbox', { name: 'Display name', exact: true }).fill(longName);
	await rename.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText(longName);
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(toggle).toHaveAttribute('aria-controls', 'customization-rail');
	await expect(toggle.locator('svg')).toHaveClass(/lucide-panel-bottom-close/);
	await expect(bar.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
	await expect(bar.getByRole('button', { name: 'Enter full screen', exact: true })).toHaveCount(0);
	expect(await fits()).toBe(true);
	const placed = (await toggle.boundingBox())!;
	const end = (await more.boundingBox())!;
	expect(placed.width).toBeGreaterThanOrEqual(44);
	expect(placed.height).toBeGreaterThanOrEqual(44);
	expect(placed.x + placed.width).toBeLessThanOrEqual(end.x);
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(toggle.locator('svg')).toHaveClass(/lucide-panel-bottom-open/);
	await expect(page.locator('#customization-rail')).toBeHidden();
	expect(await toggle.boundingBox()).toEqual(placed);
	await more.click();
	await expect(page.getByRole('button', { name: 'Enter full screen', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Audio settings', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await bar.getByRole('button', { name: 'Export', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeVisible();
});

test('Moves stays in place, disabled with its reason, in the live views', async ({ page }) => {
	await customize(page);
	const tabs = page.getByRole('tablist', { name: 'Customization panels' });
	const equipped = page.locator('.equipped-section');
	const equippedTab = equipped.getByRole('tab', { name: 'Equipped', exact: true });
	const equippedMore = equipped.getByRole('button', { name: 'More actions for Equipped' });
	const slotGrid = equipped.getByRole('grid', { name: 'Equipped', exact: true });
	const moves = tabs.getByRole('tab', { name: 'Moves', exact: true });
	const states = tabs.getByRole('tab', { name: 'States', exact: true });
	const tryOn = page.getByRole('tab', { name: 'Try on', exact: true });
	await expect(tryOn).toBeVisible();
	const before = (await moves.boundingBox())!;
	const views = page.getByRole('group', { name: 'Character view', exact: true });
	for (const view of ['Top-down', 'Side-scroller']) {
		await views.getByRole('button', { name: view, exact: true }).click();
		await expect(moves).toHaveAttribute('aria-disabled', 'true');
		await expect(states).toHaveAttribute('aria-disabled', 'true');
		await expect(moves).toHaveAccessibleDescription(/Moves are picked in Preview/);
		const box = (await moves.boundingBox())!;
		expect(Math.abs(box.x - before.x) + Math.abs(box.width - before.width)).toBeLessThan(1);
		// Playwright treats aria-disabled as not actionable; a person can still tap it and gets the reason.
		await moves.click({ force: true });
		await expect(moves).toHaveAttribute('aria-selected', 'false');
		await expect(page.locator('.toast')).toContainText('Moves are picked in Preview');
		// Arrow keys (which select) skip it. The tab list keeps its arrows when the keyboard focused it; after a click in a
		// live view they steer the character.
		const outfits = tabs.getByRole('tab', { name: 'Outfits', exact: true });
		await outfits.focus();
		await page.keyboard.press('ArrowRight');
		await expect(tabs.getByRole('tab', { name: 'Wardrobe', exact: true })).toBeFocused();
		// Wardrobe keeps the same Equipped and Try on header in every view.
		await expect(tryOn).toBeVisible();
		// Revealing the Equipped actions leaves the tabs and first row in place.
		await page.mouse.move(0, 0);
		await expect(equippedMore).toHaveCSS('pointer-events', 'none');
		const resting = [await equippedTab.boundingBox(), await slotGrid.boundingBox()];
		await equippedTab.hover();
		await expect(equippedMore).toHaveCSS('pointer-events', 'auto');
		expect([await equippedTab.boundingBox(), await slotGrid.boundingBox()]).toEqual(resting);

		// Tab still reaches it, so keyboard and screen reader users get its reason, and arrows step on from it without
		// selecting it.
		await outfits.click();
		await page.keyboard.press('Tab');
		await expect(moves).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(states).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await expect(outfits).toBeFocused();
		await expect(outfits).toHaveAttribute('aria-selected', 'true');
		// The reason sits outside the tab list, which may own only tabs.
		await expect(tabs.locator('#moves-tab-note')).toHaveCount(0);
	}
	// The live views explain a missing move in plain words, without diagnostics.
	await expect(page.locator('.world-notes')).not.toContainText('missing —');
	await views.getByRole('button', { name: 'Preview', exact: true }).click();
	await expect(moves).not.toHaveAttribute('aria-disabled', 'true');
	await tabs.getByRole('tab', { name: 'Wardrobe', exact: true }).click();
	await expect(tryOn).toBeVisible();
});

test('customization panel docks on either side, gives the stage its width back and resets on reload', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await customize(page);
	const toggle = page.locator('#customization-toggle');
	const rail = page.locator('#customization-rail');
	const stage = page.locator('.experience-stage');
	const originalToggle = await toggle.boundingBox();
	const originalStage = (await stage.boundingBox())!;
	const originalPanel = (await rail.boundingBox())!;
	const originalSlots = (await page.locator('.slot-rail-column').boundingBox())!;
	const originalList = (await rail.locator('.section-list').boundingBox())!;
	const headerEdge = (await page.locator('.experience-header').boundingBox())!.x;
	// The panel's outer edge keeps the top bar's inset, and its list meets the panel's inner edge.
	expect(page.viewportSize()!.width - (originalPanel.x + originalPanel.width)).toBeCloseTo(
		headerEdge,
		0
	);
	expect(originalList.x).toBeCloseTo(originalPanel.x, 0);
	const slotGap = originalSlots.x - (originalList.x + originalList.width);
	expect(slotGap).toBeCloseTo(12, 0);
	// The slot rail sits on the panel's outer edge, so its icons stay against the window edge.
	expect(originalSlots.x + originalSlots.width).toBeCloseTo(
		originalPanel.x + originalPanel.width,
		0
	);
	const list = rail.locator('.equipment-scroll').first();
	const scroll = await list.evaluate((el) => {
		el.scrollTop = 150;
		return el.scrollTop;
	});
	expect(scroll).toBeGreaterThan(0);
	await expect(toggle).toHaveAccessibleName('Customization');
	await expect(toggle).toHaveAttribute('title', 'Hide customization panel');
	await expect(toggle.locator('svg')).toHaveClass(/lucide-panel-right-close/);
	// Right dock: Full screen, the toggle, then More, which stays last.
	const more = (await page
		.getByRole('button', { name: 'More options', exact: true })
		.boundingBox())!;
	expect(originalToggle!.x + originalToggle!.width).toBeLessThanOrEqual(more.x);
	await toggle.press('Space');
	await expect(toggle).toHaveAccessibleName('Customization');
	await expect(toggle).toHaveAttribute('title', 'Show customization panel');
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect(toggle).toBeFocused();
	await expect(rail).toBeHidden();
	expect((await stage.boundingBox())!.width).toBe(1440);
	expect(await toggle.boundingBox()).toEqual(originalToggle);
	await toggle.press('Enter');
	await expect(rail).toBeVisible();
	await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(scroll);
	await expect.poll(() => stage.boundingBox()).toEqual(originalStage);
	// A closing panel stays inert and the stage and playback bar move while it is still sliding.
	const closing = await toggle.evaluate(async (button) => {
		const panel = document.getElementById('customization-rail')!;
		await new Promise(requestAnimationFrame);
		await Promise.all(panel.getAnimations().map((animation) => animation.finished));
		await new Promise(requestAnimationFrame);
		const world = document.querySelector<HTMLElement>('.world-stage')!;
		const fittedLineup = () => [world.dataset.lineup, world.dataset.sceneFit];
		const originalLineup = fittedLineup();
		// Capture the animation at creation. Chromium can still report zero active effects on the first
		// frame of a reversed Web Animation, especially when the full suite keeps the browser busy.
		const animate = panel.animate;
		let slide: Animation | undefined;
		let originalDuration = 0;
		panel.animate = function (...args) {
			slide = animate.apply(this, args);
			originalDuration = Number(slide.effect?.getTiming().duration);
			// A loaded browser can miss both sampling frames before the real fallback expires.
			slide.effect?.updateTiming({ duration: 5_000 });
			return slide;
		};
		(button as HTMLButtonElement).click();
		await Promise.resolve();
		panel.animate = animate;
		const duration = Number(slide?.effect?.getTiming().duration);
		if (slide) {
			slide.pause();
		}
		const lineups = [];
		for (const progress of [0.65, 0.35, 0.5]) {
			if (slide) slide.currentTime = duration * progress;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
			lineups.push(fittedLineup());
		}
		const stage = document.querySelector('.experience-stage')!.getBoundingClientRect();
		const playback = document.querySelector('.experience-playback')!.getBoundingClientRect();
		const sample = {
			shown: !panel.hidden,
			inert: panel.inert,
			sliding: originalDuration >= 100,
			state: slide?.playState,
			stage: stage.width,
			playback: playback.width,
			lineups,
			originalLineup
		};
		slide?.finish();
		return sample;
	});
	expect(closing).toMatchObject({ shown: true, inert: true, sliding: true, state: 'paused' });
	expect(closing.stage).toBeGreaterThan(originalStage.width);
	expect(closing.stage).toBeLessThan(1440);
	expect(closing.playback).toBeCloseTo(closing.stage, 0);
	expect(closing.originalLineup[0]).toBeTruthy();
	expect(closing.lineups).toEqual(Array(3).fill(closing.originalLineup));
	await expect(rail).toBeHidden();
	expect((await stage.boundingBox())!.width).toBe(1440);
	await toggle.click();
	await expect(rail).toBeVisible();
	await expect(rail).toHaveJSProperty('inert', false);
	// Let the opening slide finish, so this close starts a full one that the test can hold.
	await page.evaluate(() =>
		Promise.all(
			document
				.getElementById('customization-rail')!
				.getAnimations()
				.map((a) => a.finished)
		)
	);
	// A slide paused by a background tab never delivers its finish event: it still settles, and the next press starts
	// its own slide instead of reversing a dead one.
	const stalled = await page.evaluate(async () => {
		const toggle = document.getElementById('customization-toggle') as HTMLButtonElement;
		const panel = document.getElementById('customization-rail')!;
		// Capture the animation at creation: Chromium can report no relevant animations on its first frame.
		const animate = panel.animate;
		let slide: Animation | undefined;
		panel.animate = function (...args: Parameters<Element['animate']>) {
			return (slide = animate.apply(this, args));
		};
		toggle.click();
		await Promise.resolve();
		panel.animate = animate;
		slide?.pause();
		return slide?.playState ?? 'none';
	});
	expect(stalled).toBe('paused');
	await expect(rail).toBeHidden();
	expect((await stage.boundingBox())!.width).toBe(1440);
	await toggle.click();
	await expect(rail).toBeVisible();
	await expect(rail).toHaveJSProperty('inert', false);
	await page.keyboard.press('Control+,');
	const search = page.getByRole('searchbox', { name: 'Search settings' });
	await search.fill('Panel side');
	await page.getByRole('button', { name: /Panel side/ }).click();
	const sides = page.getByRole('radiogroup', { name: 'Panel side' });
	await expect(sides.getByRole('radio', { name: 'Right' })).toBeChecked();
	await sides.getByRole('radio', { name: 'Left' }).check();
	await page.keyboard.press('Escape');
	const leftStage = (await stage.boundingBox())!;
	const leftRail = (await rail.boundingBox())!;
	const leftSlots = (await page.locator('.slot-rail-column').boundingBox())!;
	const leftList = (await rail.locator('.section-list').boundingBox())!;
	expect(leftRail.x).toBeCloseTo(headerEdge, 0);
	expect(leftSlots.x).toBeCloseTo(leftRail.x, 0);
	expect(leftSlots.width).toBeCloseTo(originalSlots.width, 0);
	expect(leftList.x + leftList.width).toBeCloseTo(leftRail.x + leftRail.width, 0);
	expect(leftList.x - (leftSlots.x + leftSlots.width)).toBeCloseTo(slotGap, 0);
	expect(leftRail.x + leftRail.width).toBeLessThan(leftStage.x);
	expect(leftStage.width).toBeCloseTo(originalStage.width, 0);
	// Left dock: Back, the toggle, then the character name.
	await expect(toggle.locator('svg')).toHaveClass(/lucide-panel-left-close/);
	const back = (await page.locator('.header-back').boundingBox())!;
	const leftToggle = (await toggle.boundingBox())!;
	const name = (await page.locator('.name-menu').boundingBox())!;
	expect(back.x + back.width).toBeLessThanOrEqual(leftToggle.x);
	expect(leftToggle.x + leftToggle.width).toBeLessThanOrEqual(name.x);
	await page.getByRole('button', { name: 'Top-down', exact: true }).click();
	await rail.getByRole('tab', { name: 'Moves', exact: true }).click({ force: true });
	const toast = page.locator('.toast');
	await expect
		.poll(() =>
			toast.evaluate((el) => Number.parseFloat(el.style.getPropertyValue('--bu-toast-center')))
		)
		.toBeCloseTo(leftStage.x + leftStage.width / 2, 1);
	await toggle.click();
	await expect(rail).toBeHidden();
	await expect(toast).toHaveCSS('--bu-toast-center', '720px');
	await customize(page);
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	expect((await stage.boundingBox())!.x).toBeGreaterThan(0);
});

test('the top bar keeps one gap and equal edge insets on both screens and panel docks', async ({
	page
}) => {
	const measure = () =>
		page.evaluate(() => {
			const boxes = (items: Element[]) =>
				items
					.filter((el) => el.getBoundingClientRect().width > 0 && !el.classList.contains('sr'))
					.map((el) => {
						const box = el.getBoundingClientRect();
						return { left: box.left, right: box.right };
					});
			const gaps = (items: { left: number; right: number }[]) =>
				items.slice(1).map((item, i) => Math.round((item.left - items[i].right) * 100) / 100);
			const header = document.querySelector<HTMLElement>('.experience-header')!;
			const frame = header.getBoundingClientRect();
			const startItems = [...document.querySelectorAll<HTMLElement>('.header-start > *')];
			const firstItem = startItems.find(
				(el) => el.getBoundingClientRect().width > 0 && !el.classList.contains('sr')
			);
			const firstIcon = firstItem?.querySelector('svg, img');
			const firstGlyph =
				firstIcon && firstIcon.getBoundingClientRect().width > 0
					? firstIcon.getBoundingClientRect()
					: firstItem?.getBoundingClientRect();
			const lastButton = [...document.querySelectorAll<HTMLElement>('.header-actions button')]
				.filter((button) => button.getBoundingClientRect().width > 0)
				.at(-1)!;
			const lastGlyph = (lastButton.querySelector('svg') ?? lastButton).getBoundingClientRect();
			const logo = header.querySelector('.identity img')?.getBoundingClientRect();
			const name = header.querySelector('.name-line .name-text')?.getBoundingClientRect();
			// The i stem starts at x=165 in the 620-unit inline artwork.
			const textLeft = logo ? logo.left + (logo.width * 165) / 620 : name?.left;
			return {
				innerWidth,
				header: { left: frame.left, right: frame.right },
				firstGlyph: firstGlyph ? firstGlyph.left : null,
				lastGlyph: lastGlyph.right,
				textLeft,
				startGaps: gaps(boxes(startItems)),
				actionGaps: gaps(boxes([...document.querySelectorAll<HTMLElement>('.header-actions > *')])),
				globalGap: getComputedStyle(header.querySelector('.global-actions')!).gap
			};
		});
	const check = async (gapStart: number, gapActions: number) => {
		const metrics = await measure();
		// The first control on the left and the last control on the right sit the same distance from their window edges.
		expect(metrics.header.left).toBeCloseTo(metrics.innerWidth - metrics.header.right, 1);
		expect(metrics.firstGlyph).toBeCloseTo(metrics.innerWidth - metrics.lastGlyph, 1);
		expect(metrics.startGaps.every((value) => value === gapStart)).toBe(true);
		expect(metrics.actionGaps.every((value) => value === gapActions)).toBe(true);
		expect(metrics.globalGap).toBe(`${gapActions}px`);
		return metrics.textLeft;
	};
	const sameTextInset = (brand: number | undefined, name: number | undefined) => {
		expect(brand).toBeDefined();
		expect(name).toBeCloseTo(brand!, 1);
	};
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/');
	await expect(page.locator('.customize-action')).toBeEnabled();
	// The complete wordmark replaces the old separate glyph and live text.
	const charactersText = await check(4, 4);
	const identity = page.locator('.identity');
	const identityBoxes = () =>
		identity.evaluate((el) => {
			const button = el.getBoundingClientRect();
			const logo = el.querySelector('img')!.getBoundingClientRect();
			return { button: button.toJSON(), logo: logo.toJSON() };
		});
	const identityColors = () =>
		identity.evaluate((el) => {
			const img = el.querySelector('img')!;
			const style = getComputedStyle(img);
			return [img.currentSrc, style.filter, style.opacity];
		});
	const identityBackground = () => identity.evaluate((el) => getComputedStyle(el).backgroundColor);
	const identityPress = () => identity.evaluate((el) => getComputedStyle(el).backgroundImage);
	const hoverFill = await page.evaluate(() => {
		const probe = document.createElement('div');
		probe.style.background = 'var(--bu-action-hover)';
		document.body.append(probe);
		const fill = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return fill;
	});
	const restingBoxes = await identityBoxes();
	expect(restingBoxes.logo.y + restingBoxes.logo.height / 2).toBeCloseTo(
		restingBoxes.button.y + restingBoxes.button.height / 2,
		1
	);
	const restingColors = await identityColors();
	expect(await identityBackground()).toBe('rgba(0, 0, 0, 0)');
	await identity.hover();
	expect(await identityBackground()).toBe(hoverFill);
	expect(await identityColors()).toEqual(restingColors);
	await identity.evaluate((el) => (el as HTMLElement).focus());
	expect(await identityBoxes()).toEqual(restingBoxes);
	const identityBox = (await identity.boundingBox())!;
	await page.mouse.move(
		identityBox.x + identityBox.width / 2,
		identityBox.y + identityBox.height / 2
	);
	await page.mouse.down();
	expect(await identityPress()).not.toBe('none');
	// Release away from the button so the press does not navigate yet.
	await page.mouse.move(
		identityBox.x + identityBox.width + 80,
		identityBox.y + identityBox.height + 80
	);
	await page.mouse.up();
	expect(await identityPress()).toBe('none');
	await identity.click();
	await expect(
		page.locator('.about-details').getByRole('img', { name: 'PixelDoll' })
	).toHaveJSProperty('naturalWidth', 620);
	await page.keyboard.press('Escape');
	await expect(page.locator('.about-details')).toBeHidden();
	await customize(page);
	await expect(page.locator('.name-line .name-text')).toBeVisible();
	// The name menu is a quiet button too: the same surface states, with its chevron and text unchanged.
	const nameMenu = page.locator('.name-menu');
	const nameMenuBoxes = () =>
		nameMenu.evaluate((el) => {
			const box = (node: Element) => {
				const r = node.getBoundingClientRect();
				return [r.x, r.y, r.width, r.height];
			};
			return {
				button: box(el),
				name: box(el.querySelector('.name-text')!),
				facts: box(el.querySelector('.name-facts')!)
			};
		});
	const nameMenuColors = () =>
		nameMenu.evaluate((el) => [
			getComputedStyle(el.querySelector('.name-text')!).color,
			getComputedStyle(el.querySelector('.name-line svg')!).color
		]);
	const nameMenuBackground = () => nameMenu.evaluate((el) => getComputedStyle(el).backgroundColor);
	const nameMenuPress = () => nameMenu.evaluate((el) => getComputedStyle(el).backgroundImage);
	const restingNameMenu = await nameMenuBoxes();
	const restingNameColors = await nameMenuColors();
	await nameMenu.hover();
	expect(await nameMenuBackground()).toBe(hoverFill);
	expect(await nameMenuColors()).toEqual(restingNameColors);
	expect(await nameMenuBoxes()).toEqual(restingNameMenu);
	const nameMenuBox = (await nameMenu.boundingBox())!;
	await page.mouse.move(
		nameMenuBox.x + nameMenuBox.width / 2,
		nameMenuBox.y + nameMenuBox.height / 2
	);
	await page.mouse.down();
	expect(await nameMenuPress()).not.toBe('none');
	await page.mouse.move(
		nameMenuBox.x + nameMenuBox.width + 80,
		nameMenuBox.y + nameMenuBox.height + 80
	);
	await page.mouse.up();
	expect(await nameMenuPress()).toBe('none');
	sameTextInset(charactersText, await check(4, 4));
	await page.evaluate(() =>
		localStorage.setItem('pixeldoll.studioPanel', JSON.stringify({ side: 'left', autoHide: true }))
	);
	await page.reload();
	await expect(world(page)).toBeVisible();
	await check(4, 4);
	await page.setViewportSize({ width: 390, height: 844 });
	await landing(page);
	// The phone layout tightens the action row and scales the whole logo together.
	const phoneText = await check(4, 0);
	// The demo's badge takes its own line on a phone; an editable copy keeps both names one line.
	await page.getByRole('button', { name: 'More actions for Adventurer (demo)' }).click();
	await page.getByRole('menuitem', { name: 'Make editable copy' }).click();
	await expect(page.locator('.customize-action')).toBeEnabled();
	await page.locator('.customize-action').click();
	await expect(page.locator('.name-menu .name-text')).toContainText('Adventurer copy');
	sameTextInset(phoneText, await check(0, 0));
	await page.setViewportSize({ width: 360, height: 800 });
	// On narrow phones the name menu loses its padding and the logo scales down to match.
	const narrowName = await check(0, 0);
	await page.locator('.header-back').click();
	await expect(page.locator('.customize-action')).toBeEnabled();
	sameTextInset(await check(0, 0), narrowName);
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.locator('.customize-action').click();
	await expect(page.locator('#customization-toggle svg')).toHaveClass(/lucide-panel-left-close/);
	await page.locator('.project-btn').click();
	await currentCharacterAction(page, 'Rename…');
	const rename = page.getByRole('dialog', { name: 'Rename character', exact: true });
	const longName = 'A very long character name that cannot fit';
	await rename.getByRole('textbox', { name: 'Display name', exact: true }).fill(longName);
	await rename.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.locator('.name-text')).toHaveText(longName);
	await expect
		.poll(() =>
			page.locator('.view-modes').evaluate((views) => {
				const box = views.getBoundingClientRect();
				const name = document.querySelector('.name-menu')!.getBoundingClientRect();
				const actions = [...document.querySelectorAll('.header-actions > *')]
					.map((action) => action.getBoundingClientRect())
					.filter((rect) => rect.width > 0);
				return Math.min(box.left - name.right, ...actions.map((rect) => rect.left - box.right));
			})
		)
		.toBeGreaterThanOrEqual(0);
});

test.describe('customization panel on compact touch screens', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('Fly has its own touch slot beside Jump, on foot and mounted, and a tap toggles it like Mount', async ({
		page
	}) => {
		await customize(page);
		const views = page.getByRole('group', { name: 'Character view', exact: true });
		const cluster = page.locator('.game-touch');
		const fly = cluster.getByRole('button', { name: 'Fly', exact: true });
		const jump = cluster.getByRole('button', { name: 'Jump', exact: true });
		const mount = cluster.getByRole('button', { name: 'Mount', exact: true });
		for (const mode of ['Top-down', 'Side-scroller']) {
			await views.getByRole('button', { name: mode }).tap();
			for (const riding of ['false', 'true']) {
				if ((await mount.getAttribute('aria-pressed')) !== riding) await mount.tap();
				await expect(fly).toHaveAttribute('aria-pressed', 'false');
				// Pressed stays after the finger lifts, and through a jump, until the next tap lands.
				await fly.tap();
				await expect(fly).toHaveAttribute('aria-pressed', 'true');
				await expect(fly).not.toHaveAttribute('data-pressed');
				await jumped(page, () => jump.tap());
				await expect(fly).toHaveAttribute('aria-pressed', 'true');
				await fly.tap();
				await expect(fly).toHaveAttribute('aria-pressed', 'false');
			}
		}
	});

	test('Stow sits in the touch action cluster and toggles by tap', async ({ page }) => {
		await customize(page);
		await page
			.getByRole('group', { name: 'Character view', exact: true })
			.getByRole('button', { name: 'Top-down' })
			.tap();
		const stow = page.locator('.game-touch').getByRole('button', { name: 'Stow', exact: true });
		await expect(stow).toBeVisible();
		await expect(stow).toHaveAttribute('aria-pressed', 'false');
		// The last slot on the arc around the Attack stick: Mount's size and distance, under Mount at the stick's lower left,
		// its bottom on the stick's bottom, as Jump's right edge is on the stick's right.
		const cluster = page.locator('.game-touch');
		const [attackBox, jumpBox, mountBox, stowBox] = await Promise.all(
			['Attack', 'Jump', 'Mount', 'Stow'].map(
				async (name) => (await cluster.getByRole('button', { name, exact: true }).boundingBox())!
			)
		);
		const center = (b: typeof attackBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
		const [attack, mount, stowAt] = [attackBox, mountBox, stowBox].map(center);
		const distance = (b: { x: number; y: number }) => Math.hypot(b.x - attack.x, b.y - attack.y);
		expect(stowBox.width).toBeCloseTo(mountBox.width, 0);
		expect(distance(stowAt)).toBeCloseTo(distance(mount), 0);
		expect(stowBox.x + stowBox.width).toBeLessThan(attackBox.x);
		expect(stowBox.y).toBeGreaterThan(mountBox.y + mountBox.height);
		expect(Math.abs(stowBox.y + stowBox.height - (attackBox.y + attackBox.height))).toBeLessThan(
			0.5
		);
		expect(Math.abs(jumpBox.x + jumpBox.width - (attackBox.x + attackBox.width))).toBeLessThan(0.5);
		await stow.tap();
		await expect(stow).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('.stage-toast').filter({ hasText: 'Steel longsword' })).toBeVisible();
		// The smallest stage keeps Stow in the cluster, inside the screen, and More offers none in a live view.
		await page.setViewportSize({ width: 320, height: 240 });
		if ((await page.locator('.experience').getAttribute('class'))?.includes('panel-only'))
			await page.locator('#customization-toggle').tap();
		await expect(stow).toBeVisible();
		const small = (await stow.boundingBox())!;
		expect(small.x).toBeGreaterThanOrEqual(0);
		expect(small.y + small.height).toBeLessThanOrEqual(240);
		await page.getByRole('button', { name: 'More options', exact: true }).tap();
		await expect(page.locator('[data-trail="more.stow"]')).toBeHidden();
		await page.keyboard.press('Escape');
		await stow.tap();
		await expect(stow).toHaveAttribute('aria-pressed', 'false');
	});

	test('auto-hide is scoped to each visit and restores the Preview tab', async ({
		page,
		context
	}) => {
		await customize(page);
		const toggle = page.locator('#customization-toggle');
		const modes = page.getByRole('group', { name: 'Character view', exact: true });
		const preview = modes.getByRole('button', { name: 'Preview' });
		const topDown = modes.getByRole('button', { name: 'Top-down' });
		const side = modes.getByRole('button', { name: 'Side-scroller' });
		const rail = page.locator('#customization-rail');
		const moves = rail.getByRole('tab', { name: 'Moves' });
		const stage = page.locator('.experience-stage');
		const editing = (await stage.boundingBox())!;
		for (const live of [topDown, side]) {
			await live.tap();
			await expect(rail).toBeHidden();
			await rail.evaluate((node) => {
				const animate = node.animate;
				node.animate = (...args) => {
					node.animate = animate;
					const slide = animate.apply(node, args);
					slide.effect?.updateTiming({ duration: 5000 });
					slide.pause();
					slide.currentTime = 2500;
					return slide;
				};
			});
			await preview.tap();
			await expect(rail).toBeVisible();
			await expect
				.poll(async () => {
					const height = (await stage.boundingBox())!.height;
					return (
						height > editing.height && height < editing.height + (await rail.boundingBox())!.height
					);
				})
				.toBe(true);
			await rail.evaluate((node) => node.getAnimations().forEach((slide) => slide.finish()));
			await expect.poll(async () => (await stage.boundingBox())!.height).toBe(editing.height);
		}
		const list = rail.locator('#wardrobe-list');
		const browsePosition = await list.evaluate((el) => {
			el.scrollTop = 495;
			return el.scrollTop;
		});
		expect(browsePosition).toBeGreaterThan(0);
		await rail.evaluate((node) => {
			const animate = node.animate;
			node.animate = (...args) => {
				const motion = animate.apply(node, args);
				node.dataset.autoHideSlide = String(motion.effect?.getTiming().duration);
				return motion;
			};
		});
		await topDown.tap();
		await expect(rail).toHaveAttribute('data-auto-hide-slide', /^[1-9]/);
		await expect(rail).toBeHidden();
		await toggle.tap();
		await rail.getByRole('tab', { name: 'Colors' }).tap();
		await preview.tap();
		await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(browsePosition);
		await moves.tap();
		await topDown.tap();
		await expect(rail).toBeHidden();
		await expect(page.locator('.game-touch')).toBeVisible();
		expect((await stage.boundingBox())!.height).toBeGreaterThan(editing.height);
		const touch = await context.newCDPSession(page);
		try {
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [{ id: 1, x: 90, y: 300 }]
			});
			await expect(page.locator('.world-stick')).toBeVisible();
			await toggle.evaluate((button) => (button as HTMLButtonElement).click());
			await expect(page.locator('.world-stick')).toBeHidden();
		} finally {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await touch.detach();
		}
		await expect(rail.getByRole('tab', { name: 'Wardrobe' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await page.setViewportSize({ width: 568, height: 320 });
		await side.tap();
		await expect(rail).toBeVisible();
		const split = (await stage.boundingBox())!;
		const dock = (await rail.boundingBox())!;
		const disclosure = (await toggle.boundingBox())!;
		expect(disclosure.y + disclosure.height).toBeLessThanOrEqual(dock.y);
		const attack = (await page
			.locator('.game-touch')
			.getByRole('button', { name: 'Attack' })
			.boundingBox())!;
		expect(attack.x + attack.width).toBeLessThanOrEqual(split.x + split.width);
		await preview.tap();
		await expect(moves).toHaveAttribute('aria-selected', 'true');
		await toggle.tap();
		await topDown.tap();
		await toggle.tap();
		await preview.tap();
		await expect(rail).toBeHidden();
		await toggle.tap();
		await page.keyboard.press('Control+,');
		const search = page.getByRole('searchbox', { name: 'Search settings' });
		await search.fill('Hide panel in Top-down and Side-scroller');
		await page.getByRole('button', { name: /Hide panel in Top-down and Side-scroller/ }).click();
		const autoHide = page.getByRole('switch', { name: 'Hide panel in Top-down and Side-scroller' });
		await expect(autoHide).toBeChecked();
		await autoHide.uncheck();
		await page.keyboard.press('Escape');
		await topDown.tap();
		await expect(rail).toBeVisible();
		await customize(page);
		await side.tap();
		await expect(rail).toBeVisible();
	});

	test('a pull toward the dock closes the panel from the tab row or the grabber and never from the stage', async ({
		page,
		context
	}) => {
		await customize(page);
		const rail = page.locator('#customization-rail');
		const toggle = page.locator('#customization-toggle');
		const stage = page.locator('.experience-stage');
		const tabs = page.getByRole('tablist', { name: 'Customization panels' });
		const modes = page.getByRole('group', { name: 'Character view', exact: true });
		const before = (await stage.boundingBox())!;
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		const touch = await context.newCDPSession(page);
		const settle = () =>
			page.evaluate(() =>
				Promise.all(
					document
						.getElementById('customization-rail')!
						.getAnimations()
						.map((animation) => animation.finished)
				)
			);
		const point = (x: number, y: number, id = 1) => ({ x, y, id, radiusX: 1, radiusY: 1 });
		const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [point(from.x, from.y)]
			});
			for (let step = 1; step <= 3; step++)
				await touch.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [
						point(from.x + ((to.x - from.x) * step) / 3, from.y + ((to.y - from.y) * step) / 3)
					]
				});
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		};
		try {
			const row = (await tabs.boundingBox())!;
			const x = row.x + 24,
				y = row.y + row.height / 2;
			// Upward, sideways and short pulls leave the panel where it is.
			await drag({ x, y }, { x, y: y - 90 });
			await expect(rail).toBeVisible();
			await drag({ x, y }, { x: x + 90, y });
			await expect(rail).toBeVisible();
			await drag({ x, y }, { x, y: y + 24 });
			await expect(rail).toBeVisible();
			// A second finger is a pinch, not a pull.
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [point(x, y)]
			});
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [point(x, y + 20)]
			});
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [point(x, y + 20), point(x + 40, y + 20, 2)]
			});
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [point(x, y + 90), point(x + 40, y + 90, 2)]
			});
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await expect(rail).toBeVisible();
			// A cancelled touch lets go without closing.
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [point(x, y)]
			});
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [point(x, y + 40)]
			});
			await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
			await expect(rail).toBeVisible();
			// A downward pull past a third of the sheet closes it and gives its height back to the stage. Pulls in these
			// tests go past a third, as a slow release would, so they never rely on the harness delivering a fling.
			const past = (await rail.boundingBox())!.height / 3 + 24;
			await drag({ x, y }, { x, y: y + past });
			await expect(rail).toBeHidden();
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			expect((await stage.boundingBox())!.height).toBeGreaterThan(before.height);
			// The grabber is the sheet's other drag surface. A CDP touch tap after a CDP drag does not synthesize a
			// click in this harness, so reopen through the button's own handler; the toolbar's touch tap is covered by
			// the auto-hide test above.
			const reopen = () => toggle.evaluate((button) => (button as HTMLButtonElement).click());
			await reopen();
			await expect(rail).toBeVisible();
			await settle();
			const grip = (await rail.locator('.sheet-handle').boundingBox())!;
			await drag(
				{ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
				{ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 + past }
			);
			await expect(rail).toBeHidden();
			// A finger on the live stage belongs to the joystick: dragging it never closes the panel.
			await modes
				.getByRole('button', { name: 'Top-down' })
				.evaluate((button) => (button as HTMLButtonElement).click());
			await expect(rail).toBeHidden();
			await reopen();
			await expect(rail).toBeVisible();
			await settle();
			await expect.poll(() => stage.boundingBox()).toEqual(before);
			const play = before;
			const cluster = (await page.locator('.game-touch').boundingBox())!;
			expect(cluster.y).toBeGreaterThan(play.y);
			expect(cluster.y + cluster.height).toBeLessThan(play.y + play.height);
			// The actor and its gear must fit beside the buttons before the joystick starts moving.
			const actor = await paintedStage(page);
			expect(actor.right).toBeGreaterThan(actor.left);
			expect(actor.right).toBeLessThan(cluster.x);
			expect(actor.top).toBeGreaterThan(play.y);
			expect(actor.bottom).toBeLessThan(play.y + play.height);
			const start = { x: play.x + play.width / 3, y: play.y + play.height / 2 };
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [{ ...start, id: 1, radiusX: 1, radiusY: 1 }]
			});
			await expect(page.locator('.world-stick')).toBeVisible();
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ ...start, x: start.x + 90, id: 1, radiusX: 1, radiusY: 1 }]
			});
			await expect(rail).toBeVisible();
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		} finally {
			await touch.detach();
		}
	});
});

test('a mouse drag follows the Side panel position on either dock', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await customize(page);
	const toggle = page.locator('#customization-toggle');
	const rail = page.locator('#customization-rail');
	const tabs = page.getByRole('tablist', { name: 'Customization panels' });
	const row = (await tabs.boundingBox())!;
	const y = row.y + row.height / 2;
	const pull = async (fromX: number, dx: number, dy = 0) => {
		await page.mouse.move(fromX, y);
		await page.mouse.down();
		await page.mouse.move(fromX + dx, y + dy, { steps: 4 });
		await page.mouse.up();
	};
	// Right dock: away from it, or straight down, leaves the panel open.
	await pull(row.x + 30, -90);
	await expect(rail).toBeVisible();
	await pull(row.x + 30, 0, 90);
	await expect(rail).toBeVisible();
	// The panel follows a held pull, and a slow release short of half its width springs back without a tab click.
	const colors = rail.getByRole('tab', { name: 'Colors' });
	const colorsBox = (await colors.boundingBox())!;
	const railX = (await rail.boundingBox())!.x;
	await page.mouse.move(colorsBox.x + 8, y);
	await page.mouse.down();
	// It tracks the pointer from the 8px slop on, without a jump.
	await page.mouse.move(colorsBox.x + 96, y, { steps: 8 });
	await expect.poll(async () => (await rail.boundingBox())!.x).toBeCloseTo(railX + 80, 0);
	await page.waitForTimeout(200);
	await page.mouse.up();
	await expect.poll(async () => (await rail.boundingBox())!.x).toBeCloseTo(railX, 0);
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	await expect(colors).toHaveAttribute('aria-selected', 'false');
	// A pull right past a third of the panel closes it, and its own click never selects the tab under the release.
	const past = (await rail.boundingBox())!.width / 3 + 24;
	await page.mouse.move(colorsBox.x + 8, y);
	await page.mouse.down();
	await page.mouse.move(colorsBox.x + 8 + past, y, { steps: 4 });
	await page.mouse.up();
	await expect(rail).toBeHidden();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await toggle.click();
	await expect(rail).toBeVisible();
	await expect(rail.getByRole('tab', { name: 'Wardrobe' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	// Left dock: the same pull right leaves it open, and a pull left closes it.
	await page.evaluate(() =>
		localStorage.setItem('pixeldoll.studioPanel', JSON.stringify({ side: 'left', autoHide: true }))
	);
	await page.reload();
	await expect(world(page)).toBeVisible();
	const left = (await tabs.boundingBox())!;
	expect((await rail.boundingBox())!.x).toBeCloseTo(left.x, 0);
	expect(left.x).toBeLessThan(200);
	await pull(left.x + left.width - 30, 90);
	await expect(rail).toBeVisible();
	const states = rail.getByRole('tab', { name: 'States' });
	const statesBox = (await states.boundingBox())!;
	await page.mouse.move(statesBox.x + statesBox.width - 10, y);
	await page.mouse.down();
	await page.mouse.move(statesBox.x + statesBox.width - 10 - past, y, { steps: 4 });
	await page.mouse.up();
	await expect(rail).toBeHidden();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await toggle.click();
	await expect(rail).toBeVisible();
	await expect(rail.getByRole('tab', { name: 'Wardrobe' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
});

test.describe('customization panel pull follows the dock on a phone', () => {
	test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

	test('a pull toward the dock follows Side panel position, and the portrait sheet still pulls down', async ({
		page,
		context
	}) => {
		await customize(page);
		const rail = page.locator('#customization-rail');
		const toggle = page.locator('#customization-toggle');
		const tabs = page.getByRole('tablist', { name: 'Customization panels' });
		expect((await rail.boundingBox())!.x).toBeGreaterThan(400);
		const touch = await context.newCDPSession(page);
		const point = (x: number, y: number) => ({ x, y, id: 1, radiusX: 1, radiusY: 1 });
		const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
			await touch.send('Input.dispatchTouchEvent', {
				type: 'touchStart',
				touchPoints: [point(from.x, from.y)]
			});
			for (let step = 1; step <= 3; step++)
				await touch.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [
						point(from.x + ((to.x - from.x) * step) / 3, from.y + ((to.y - from.y) * step) / 3)
					]
				});
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		};
		try {
			let row = (await tabs.boundingBox())!;
			let y = row.y + row.height / 2;
			// Right dock: a leftward pull leaves it open, a rightward pull closes it.
			await drag({ x: row.x + 30, y }, { x: row.x - 60, y });
			await expect(rail).toBeVisible();
			// Closing pulls go past a third of the panel, so they never rely on the harness delivering a fling.
			const past = (await rail.boundingBox())!.width / 3 + 24;
			await drag({ x: row.x + 30, y }, { x: row.x + 30 + past, y });
			await expect(rail).toBeHidden();
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			// Left dock: the mirror image.
			await page.evaluate(() =>
				localStorage.setItem(
					'pixeldoll.studioPanel',
					JSON.stringify({ side: 'left', autoHide: true })
				)
			);
			await page.reload();
			await expect(world(page)).toBeVisible();
			expect((await rail.boundingBox())!.x).toBeLessThan(200);
			row = (await tabs.boundingBox())!;
			y = row.y + row.height / 2;
			await drag({ x: row.x + row.width - 30, y }, { x: row.x + row.width + 60, y });
			await expect(rail).toBeVisible();
			await drag({ x: row.x + row.width - 10, y }, { x: row.x + row.width - 10 - past, y });
			await expect(rail).toBeHidden();
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			// Portrait keeps the sheet, whatever the dock setting, and still pulls down.
			await page.setViewportSize({ width: 390, height: 844 });
			await page.reload();
			await expect(world(page)).toBeVisible();
			const grip = (await rail.locator('.sheet-handle').boundingBox())!;
			await drag(
				{ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
				{
					x: grip.x + grip.width / 2,
					y: grip.y + grip.height / 2 + (await rail.boundingBox())!.height / 3 + 24
				}
			);
			await expect(rail).toBeHidden();
		} finally {
			await touch.detach();
		}
	});
});

test('short tab labels, the character name and sheet Done buttons keep 44 px targets', async ({
	page
}) => {
	await landing(page);
	expect((await page.locator('.selected-name').boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await page.locator('.customize-action').click();
	const tabs = page.getByRole('tablist', { name: 'Customization panels' });
	await expect(tabs).toBeVisible();
	for (const box of await tabs
		.getByRole('tab')
		.evaluateAll((all) => all.map((tab) => tab.getBoundingClientRect().toJSON()))) {
		expect(box.width).toBeGreaterThanOrEqual(44);
		expect(box.height).toBeGreaterThanOrEqual(44);
	}
	// Equal-width tabs fill the row, and the slot rail ends flush with the tab bar's right edge.
	const row = await tabs.evaluate((el) => ({
		bar: el.getBoundingClientRect().toJSON(),
		widths: [...el.querySelectorAll('[role=tab]')].map((t) => t.getBoundingClientRect().width),
		rail: document.querySelector('.slot-rail')?.getBoundingClientRect().toJSON()
	}));
	expect(Math.max(...row.widths) - Math.min(...row.widths)).toBeLessThanOrEqual(1);
	expect(row.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(row.bar.width, 0);
	if (row.rail) expect(row.rail.right).toBeCloseTo(row.bar.right, 0);
	await page.getByRole('button', { name: 'View frames', exact: true }).click();
	const done = page
		.getByRole('dialog', { name: 'View frames', exact: true })
		.getByRole('button', { name: 'Close', exact: true });
	// The label stays compact; an invisible box answers presses 22 px around its center.
	expect(
		await done.evaluate((el) => {
			const r = el.getBoundingClientRect(),
				x = r.left + r.width / 2,
				y = r.top + r.height / 2;
			return [
				[x, y - 21],
				[x, y + 21],
				[x - 21, y],
				[x + 21, y]
			].every(([px, py]) => el.contains(document.elementFromPoint(px, py)));
		})
	).toBe(true);
});

test.describe('Preview facing lineup', () => {
	// The dev server serves the app's modules, so a check can give the demo character any set of directions.
	test.use({ baseURL: `http://127.0.0.1:${process.env.DEV_PORT ?? '5298'}` });

	test('standing-foot reflections point toward the camera for selection and every world actor', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await landing(page);
		await page.evaluate(async () => {
			const state = (await import(
				String('/src/studio/state.svelte.ts')
			)) as typeof import('../../src/studio/state.svelte.ts');
			const { makeImg } = (await import(
				String('/src/lib/image/png.ts')
			)) as typeof import('../../src/lib/image/png.ts');
			const project = state.store.project!;
			const manifest = structuredClone(project.manifest);
			const body = manifest.items.find((item) => item.id === manifest.rig.baseItem)!;
			const image = makeImg(64, 64);
			for (let row = 8; row < 52; row++)
				for (let column = 20; column < 44; column++)
					image.data.set([200, 90, 50, 255], (row * 64 + column) * 4);
			const hash = 'sha256:reflection-body';
			const clip = manifest.rig.animations[0];
			manifest.rig.animations = [{ ...clip, cells: 1, frames: [{ cell: 0, ms: 100 }] }];
			body.layers = [
				{
					id: 'main',
					role: 'fg',
					z: 0,
					cells: {
						[clip.id]: Object.fromEntries(manifest.rig.directions.map(({ id }) => [id, [hash]]))
					}
				}
			];
			manifest.items = [body];
			manifest.rig.rest = Object.fromEntries(
				manifest.rig.directions.map(({ id }) => [id, { image: hash, keypoints: [] }])
			);
			state.store.project = {
				...project,
				manifest,
				images: new Map([...project.images, [hash, image]])
			};
			state.doc.items = {};
			state.ui.playing = false;
			state.doc.rev++;
		});
		await expect
			.poll(() =>
				page
					.locator('.cast-reflection')
					.first()
					.evaluate((canvas: HTMLCanvasElement) => {
						const sprite = document.querySelector<HTMLCanvasElement>(
							'button.cast-character canvas'
						)!;
						const bounds = sprite.getBoundingClientRect();
						const pixels = sprite
							.getContext('2d')!
							.getImageData(0, 0, sprite.width, sprite.height).data;
						let bottom = 0;
						for (let row = 0; row < sprite.height; row++)
							for (let column = 0; column < sprite.width; column++)
								if (pixels[(row * sprite.width + column) * 4 + 3]) bottom = row + 1;
						const floor = bounds.top + (bottom * bounds.height) / sprite.height;
						const reflection = canvas.getBoundingClientRect();
						const alpha = canvas
							.getContext('2d')!
							.getImageData(0, 0, canvas.width, canvas.height).data;
						return (
							Math.abs(reflection.top - floor) < 1 &&
							alpha.some((value, index) => index % 4 === 3 && value > 0)
						);
					})
			)
			.toBe(true);
		await page.locator('.customize-action').click();
		await expect(world(page)).toHaveAttribute('data-presentation', 'animation');
		for (const mode of ['Preview', 'Top-down', 'Side-scroller']) {
			await modes(page).getByRole('button', { name: mode, exact: true }).click();
			const measured = await page.evaluate(async () => {
				const { REFLECTION } = (await import(
					String('/src/studio/experience/reflection.ts')
				)) as typeof import('../../src/studio/experience/reflection.ts');
				const frame = () =>
					new Promise<void>((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
					);
				await frame();
				const canvas = document.querySelector<HTMLCanvasElement>('.world-actors')!;
				const context = canvas.getContext('2d')!;
				const on = context.getImageData(0, 0, canvas.width, canvas.height).data;
				REFLECTION.enabled = false;
				await frame();
				const off = context.getImageData(0, 0, canvas.width, canvas.height).data;
				let changed = 0,
					above = 0,
					alteredBody = 0,
					bottom = 0,
					maxAlpha = 0;
				const bottoms = new Map<number, number>(),
					firstReflections = new Map<number, number>();
				const columns = new Set<number>(),
					reflected = new Set<number>();
				for (let row = 0; row < canvas.height; row++)
					for (let column = 0; column < canvas.width; column++) {
						const offset = (row * canvas.width + column) * 4;
						if (off[offset + 3] === 255) {
							bottom = Math.max(bottom, row + 1);
							columns.add(column);
							bottoms.set(column, row + 1);
						}
					}
				for (let row = 0; row < canvas.height; row++)
					for (let column = 0; column < canvas.width; column++) {
						const offset = (row * canvas.width + column) * 4;
						if (
							on
								.subarray(offset, offset + 4)
								.every((value, channel) => value === off[offset + channel])
						)
							continue;
						changed++;
						if (row < bottom) above++;
						if (off[offset + 3] === 255) alteredBody++;
						if (off[offset + 3] === 0) maxAlpha = Math.max(maxAlpha, on[offset + 3]);
						if (!firstReflections.has(column)) firstReflections.set(column, row);
						reflected.add(column);
					}
				const starts = [...columns].filter((column) => !columns.has(column - 1));
				const covered = starts.every((start) => {
					let end = start;
					while (columns.has(end)) end++;
					return [...reflected].some((column) => column >= start && column < end);
				});
				const contacts = starts.map((start) => {
					let end = start;
					while (columns.has(end)) end++;
					const actorColumns = [...columns].filter((column) => column >= start && column < end);
					const floor = Math.max(...actorColumns.map((column) => bottoms.get(column)!));
					const first = Math.min(
						...actorColumns.map((column) => firstReflections.get(column) ?? Infinity)
					);
					return first - floor;
				});
				REFLECTION.enabled = true;
				await frame();
				return {
					changed,
					above,
					alteredBody,
					maxAlpha,
					alphaLimit: Math.ceil(REFLECTION.opacity * 255),
					covered,
					contacts,
					actors: starts.length
				};
			});
			expect(measured.changed, mode).toBeGreaterThan(0);
			expect(measured.above, mode).toBe(0);
			expect(measured.alteredBody, mode).toBe(0);
			expect(measured.maxAlpha, mode).toBeLessThanOrEqual(measured.alphaLimit);
			expect(measured.covered, mode).toBe(true);
			for (const gap of measured.contacts) {
				expect(gap, mode).toBeGreaterThanOrEqual(0);
				expect(gap, mode).toBeLessThanOrEqual(1);
			}
			expect(measured.actors, mode).toBeGreaterThanOrEqual(mode === 'Preview' ? 2 : 1);
		}
	});

	test('wrapped Preview controls reserve their actual height above the panel', async ({ page }) => {
		// Not about onboarding: the first-visit tips are already done.
		await page.addInitScript(() => {
			localStorage.setItem(
				'pixeldoll.tips',
				'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
			);
			localStorage.setItem('pixeldoll.visited', '1');
		});
		await customize(page);
		await pause(page);
		await page.setViewportSize({ width: 320, height: 568 });
		await expect(page.locator('.world-actors')).toHaveJSProperty('width', 320);
		const camera = () =>
			world(page).evaluate(({ dataset }) => [
				dataset.sceneFit,
				dataset.sceneAnchor,
				dataset.sceneOffset
			]);
		const beforeWrap = await camera();
		await page.evaluate(async (directions) => {
			const path = '/src/studio/state.svelte.ts';
			const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			const m = s.store.project!.manifest;
			const body = m.items.find((item) => item.id === m.rig.baseItem)!;
			m.items = [body];
			m.rig.directions = directions.map((id) => ({ id }));
			for (const layer of body.layers)
				for (const cells of Object.values(layer.cells ?? {}))
					for (const direction of directions) cells[direction] = cells.south;
			s.doc.items = {};
			s.store.project = { ...s.store.project!, manifest: { ...m } };
			s.doc.rev++;
		}, DIRECTIONS);
		await expect(page.locator('.playback-bar .facing-cycle')).toBeVisible();
		await expect.poll(camera).toEqual(beforeWrap);
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(page.locator('.playback-bar .facing-buttons button')).toHaveCount(8);
		await page.setViewportSize({ width: 320, height: 568 });
		await expect.poll(camera).toEqual(beforeWrap);
		const heights = new Set<number>();
		// The open sheet cycles directions here. Closing it gives eight buttons three rows.
		const panelToggle = page.locator('#customization-toggle');
		await panelToggle.click();
		await expect(page.locator('.playback-bar .facing-buttons button')).toHaveCount(8);
		heights.add(
			await page.locator('.playback-bar').evaluate((bar) => bar.getBoundingClientRect().height)
		);
		await panelToggle.click();
		await expect(page.locator('.playback-bar .facing-cycle')).toBeVisible();
		for (const theme of ['dark', 'light'] as const) {
			await page.evaluate(async (theme) => {
				const path = '/src/studio/state.svelte.ts';
				(await import(path)).ui.theme = theme;
			}, theme);
			for (const [width, height] of [
				[500, 700],
				[444, 700],
				[477, 830],
				[551, 830],
				[1000, 700],
				[500, 400],
				[320, 400],
				[390, 844],
				[844, 390],
				[1920, 1080],
				[500, 700]
			]) {
				await page.setViewportSize({ width, height });
				await expect(page.locator('.world-actors')).toHaveJSProperty('width', width);
				const controls = page.locator('.playback-bar');
				await expect
					.poll(
						async () => {
							const bar = (await controls.boundingBox())!;
							const top = await page
								.locator('.experience')
								.evaluate((element) =>
									Number.parseFloat(getComputedStyle(element).getPropertyValue('--playback-top'))
								);
							return Math.abs(top - bar.y);
						},
						{ message: `${theme} ${width}×${height}: geometry tracks the wrapped toolbar` }
					)
					.toBeLessThanOrEqual(1);
				const stage = page.locator('.experience-stage');
				const singlePane = await stage.evaluate((element) => (element as HTMLElement).inert);
				const toggle = page.locator('#customization-toggle');
				if (singlePane) {
					await toggle.click();
					await expect(stage).toHaveJSProperty('inert', false);
					await expect(page.locator('.equipment-rail')).toBeHidden();
				}
				const bar = (await controls.boundingBox())!;
				heights.add(Math.round(bar.height));
				const bottom = await page.locator('.world-actors').evaluate((canvas: HTMLCanvasElement) => {
					const data = canvas
						.getContext('2d')!
						.getImageData(0, 0, canvas.width, canvas.height).data;
					let bottom = 0;
					for (let offset = 3; offset < data.length; offset += 4)
						if (data[offset] > 128)
							bottom = Math.max(bottom, Math.floor(offset / 4 / canvas.width) + 1);
					return bottom / (canvas.width / innerWidth);
				});
				expect(
					bottom,
					`${theme} ${width}×${height}: characters and rings clear controls`
				).toBeLessThanOrEqual(bar.y - 8);
				const panel = await page.locator('.equipment-rail').boundingBox();
				if (panel && panel.width > width / 2)
					expect(
						bar.y + bar.height,
						`${theme} ${width}×${height}: controls clear the sheet`
					).toBeLessThanOrEqual(panel.y - 8);
				for (const box of await controls
					.getByRole('button')
					.evaluateAll((buttons) =>
						buttons
							.filter((button) => button.getClientRects().length)
							.map((button) => button.getBoundingClientRect().toJSON())
					)) {
					expect(box.width).toBeGreaterThanOrEqual(44);
					expect(box.height).toBeGreaterThanOrEqual(44);
				}
				if (singlePane) await toggle.click();
			}
		}
		expect([...heights].some((height) => height >= 100)).toBe(true);
		expect([...heights].some((height) => height >= 146)).toBe(true);
		expect(heights.has(54)).toBe(true);
		const views = page.getByRole('group', { name: 'Character view', exact: true });
		for (const mode of ['Top-down', 'Side-scroller', 'Preview']) {
			await views.getByRole('button', { name: mode, exact: true }).click();
			const expected =
				mode === 'Preview'
					? (await page.getByRole('toolbar', { name: 'Preview controls' }).boundingBox())!.height
					: 54;
			await expect
				.poll(() =>
					page
						.locator('.experience')
						.evaluate((element) =>
							Number.parseFloat(getComputedStyle(element).getPropertyValue('--playback-height'))
						)
				)
				.toBe(expected);
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(page.locator('.world-actors')).toHaveJSProperty('width', 1280);
		const toolbar = page.getByRole('toolbar', { name: 'Preview controls' });
		const baseline = (await toolbar.boundingBox())!;
		const notice = page.locator('.stage-toast', { hasText: 'Missing mirror source' });
		for (const mirrorOf of ['missing-facing-' + 'layout-fixture-'.repeat(16), undefined]) {
			await page.evaluate(async (mirrorOf) => {
				const path = '/src/studio/state.svelte.ts';
				const { doc, store } = await import(path);
				store.project.manifest.rig.directions[0].mirrorOf = mirrorOf;
				doc.rev++;
			}, mirrorOf);
			if (mirrorOf) {
				await expect(notice).toContainText('Missing mirror source');
				// Once it has slid into place.
				await expect
					.poll(async () => {
						const box = (await notice.boundingBox())!;
						return box.y + box.height;
					})
					.toBeLessThan(baseline.y);
			} else await expect(notice).toHaveCount(0, { timeout: 10_000 }); // it fades on its own time
			expect(await toolbar.boundingBox()).toEqual(baseline);
		}
	});

	test.describe('floor rings at DPR 2', () => {
		const density = 2;
		test.use({ deviceScaleFactor: density });
		test('grounds offset body art on the selected ring in every direction', async ({ page }) => {
			await page.setViewportSize({ width: 1920, height: 1080 });
			await customize(page);
			await pause(page);
			const directions = [
				'south',
				'south-east',
				'east',
				'north-east',
				'north',
				'north-west',
				'west',
				'south-west'
			] as const;
			await page.evaluate(async (directions) => {
				const path = '/src/studio/state.svelte.ts';
				const s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
				const project = s.store.project!,
					m = project.manifest;
				const body = m.items.find((item) => item.id === m.rig.baseItem)!;
				m.items = [body];
				m.rig.cell = { w: 64, h: 64 };
				m.rig.pivot = { x: 32, y: 56 };
				m.rig.rest = undefined;
				m.rig.directions = directions.map((id) => ({ id }));
				m.rig.animations = [
					{ ...m.rig.animations[0], id: 'walk', cells: 1, frames: [{ cell: 0, ms: 400 }] }
				];
				body.regions = undefined;
				body.materials = [];
				body.layers = [{ id: 'main', role: 'fg', z: 0, cells: { walk: {} } }];
				for (const [index, direction] of directions.entries()) {
					const hash = `sha256:offset-${direction}` as const;
					const data = new Uint8ClampedArray(64 * 64 * 4);
					const left = 5 + index * 5,
						bottom = 44 + index * 2;
					for (let row = bottom - (24 + index * 3); row < bottom; row++)
						for (let column = left; column < left + 12; column++)
							data.set([31 + index * 20, 47, 233, 255], (row * 64 + column) * 4);
					project.images.set(hash, { w: 64, h: 64, data });
					body.layers[0].cells!.walk[direction] = [hash];
				}
				s.doc.items = {};
				s.ui.anim = 'walk';
				s.ui.dir = 'south';
				s.ui.frame = 0;
				s.doc.rev++;
				const ellipse = CanvasRenderingContext2D.prototype.ellipse;
				CanvasRenderingContext2D.prototype.ellipse = function (...args) {
					if (
						this.canvas.classList.contains('world-actors') &&
						(Math.abs(this.globalAlpha - 0.85) < 0.01 || Math.abs(this.globalAlpha - 0.3) < 0.01)
					)
						this.canvas.dataset[this.globalAlpha > 0.5 ? 'groundRing' : 'hoverRing'] =
							JSON.stringify({
								x: args[0],
								y: args[1],
								ry: args[3],
								direction: s.ui.dir
							});
					return ellipse.apply(this, args);
				};
			}, directions);
			for (const [index, direction] of directions.entries()) {
				await page.evaluate(async (direction) => {
					const path = '/src/studio/state.svelte.ts';
					(await import(path)).ui.dir = direction;
				}, direction);
				await expect(world(page)).toHaveAttribute('data-facing', direction);
				await expect
					.poll(
						() =>
							page.locator('.world-actors').evaluate((canvas: HTMLCanvasElement, index) => {
								const ring = JSON.parse(canvas.dataset.groundRing ?? 'null');
								const pixels = canvas
									.getContext('2d')!
									.getImageData(0, 0, canvas.width, canvas.height).data;
								let left = Infinity,
									right = -Infinity,
									top = Infinity,
									bottom = -Infinity;
								for (let offset = 0; offset < pixels.length; offset += 4) {
									if (
										pixels[offset] !== 31 + index * 20 ||
										pixels[offset + 1] !== 47 ||
										pixels[offset + 2] !== 233 ||
										pixels[offset + 3] !== 255
									)
										continue;
									const column = (offset / 4) % canvas.width,
										row = Math.floor(offset / 4 / canvas.width);
									left = Math.min(left, column);
									right = Math.max(right, column + 1);
									top = Math.min(top, row);
									bottom = Math.max(bottom, row + 1);
								}
								const density = canvas.width / innerWidth;
								const rise =
									ring &&
									Math.floor(Math.min((bottom - top) / density / 32, ring.ry / 2) * density) /
										density;
								return (
									ring &&
									ring.direction ===
										document.querySelector('.world-stage')?.getAttribute('data-facing') &&
									Math.abs((left + right) / 2 / density - ring.x) <= 1 &&
									rise > 0 &&
									Math.abs(bottom / density - ring.y - rise) <= 1 / density &&
									ring.y + ring.ry > bottom / density
								);
							}, index),
						{ message: `${direction}: centered ring rises conservatively into the feet` }
					)
					.toBe(true);
				const companion = await page
					.locator('.world-actors')
					.evaluate((canvas: HTMLCanvasElement, selectedIndex) => {
						const pixels = canvas
							.getContext('2d')!
							.getImageData(0, 0, canvas.width, canvas.height).data;
						let target = -1,
							left = Infinity,
							right = -Infinity,
							top = Infinity,
							bottom = -Infinity;
						for (let offset = 0; offset < pixels.length; offset += 4) {
							const index = (pixels[offset] - 31) / 20;
							if (
								!Number.isInteger(index) ||
								index < 0 ||
								index > 7 ||
								index === selectedIndex ||
								pixels[offset + 1] !== 47 ||
								pixels[offset + 2] !== 233 ||
								pixels[offset + 3] !== 255
							)
								continue;
							if (target < 0) target = index;
							if (target !== index) continue;
							const column = (offset / 4) % canvas.width,
								row = Math.floor(offset / 4 / canvas.width);
							left = Math.min(left, column);
							right = Math.max(right, column + 1);
							top = Math.min(top, row);
							bottom = Math.max(bottom, row + 1);
						}
						const density = canvas.width / innerWidth;
						return {
							target,
							x: (left + right) / 2 / density,
							y: (top + bottom) / 2 / density,
							bottom: bottom / density,
							height: (bottom - top) / density,
							density
						};
					}, index);
				expect(companion.target).toBeGreaterThanOrEqual(0);
				await page.mouse.move(companion.x, companion.y);
				await expect(world(page)).toHaveClass(/\bpick\b/);
				await expect
					.poll(
						() =>
							page.locator('.world-actors').evaluate((canvas, companion) => {
								const ring = JSON.parse((canvas as HTMLCanvasElement).dataset.hoverRing ?? 'null');
								const rise =
									ring &&
									Math.floor(Math.min(companion.height / 32, ring.ry / 2) * companion.density) /
										companion.density;
								return (
									ring &&
									Math.abs(ring.x - companion.x) <= 1 &&
									rise > 0 &&
									Math.abs(companion.bottom - ring.y - rise) <= 1 / companion.density
								);
							}, companion),
						{ message: `${direction}: companion hover uses its own standing height` }
					)
					.toBe(true);
				await page.mouse.move(0, 0);
			}
		});
	});

	test('renders synchronized companions, selects them, and reports incomplete gear', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1920, height: 1080 });
		await customize(page);
		await pause(page);
		await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts',
				s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			const project = s.store.project!,
				m = project.manifest,
				base = m.items.find((item) => item.id === m.rig.baseItem)!,
				layer = base.layers[0];
			m.rig.directions = [{ id: 'south' }, { id: 'north' }, { id: 'east' }];
			m.rig.animations = [
				{
					...m.rig.animations[0],
					id: 'walk',
					cells: 2,
					frames: [
						{ cell: 0, ms: 400 },
						{ cell: 1, ms: 400 }
					]
				}
			];
			base.regions = undefined;
			base.materials = [];
			base.layers = [layer];
			layer.cells = { walk: {} };
			for (const [index, direction] of (['south', 'north', 'east'] as const).entries()) {
				layer.cells.walk[direction] = [];
				for (let cell = 0; cell < 2; cell++) {
					const hash = `sha256:lineup-${direction}-${cell}` as const,
						{ w, h } = m.rig.cell,
						data = new Uint8ClampedArray(w * h * 4);
					for (let row = m.rig.pivot.y - 40; row < m.rig.pivot.y; row++)
						for (let column = m.rig.pivot.x - 10; column < m.rig.pivot.x + 10; column++)
							data.set([31 + index * 60, 47 + cell * 100, 233, 255], (row * w + column) * 4);
					project.images.set(hash, { w, h, data });
					layer.cells.walk[direction]!.push(hash);
				}
			}
			m.items = [base];
			s.doc.items = {};
			s.ui.anim = 'walk';
			s.ui.dir = 'south';
			s.ui.frame = 0;
			s.doc.rev++;
		});
		const painted = () =>
			page.locator('.world-actors').evaluate((canvas: HTMLCanvasElement) => {
				const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data,
					boxes = [0, 1, 2].map(() => ({
						left: Infinity,
						right: -Infinity,
						top: Infinity,
						bottom: -Infinity,
						cells: [] as number[]
					}));
				for (let offset = 0; offset < data.length; offset += 4) {
					const index = (data[offset] - 31) / 60,
						cell = (data[offset + 1] - 47) / 100;
					if (
						!Number.isInteger(index) ||
						index < 0 ||
						index > 2 ||
						![0, 1].includes(cell) ||
						data[offset + 2] !== 233 ||
						data[offset + 3] !== 255
					)
						continue;
					const box = boxes[index],
						column = (offset / 4) % canvas.width,
						row = Math.floor(offset / 4 / canvas.width);
					box.left = Math.min(box.left, column);
					box.right = Math.max(box.right, column);
					box.top = Math.min(box.top, row);
					box.bottom = Math.max(box.bottom, row);
					if (!box.cells.includes(cell)) box.cells.push(cell);
				}
				return boxes;
			});
		await expect
			.poll(async () => (await painted()).map((box) => box.cells))
			.toEqual([[0], [0], [0]]);
		const boxes = await painted();
		for (const box of boxes) expect(box.right - box.left).toBeGreaterThan(20);
		const ordered = [...boxes].sort((before, after) => before.left - after.left);
		for (let index = 1; index < ordered.length; index++)
			expect(ordered[index].left).toBeGreaterThan(ordered[index - 1].right);
		await world(page).focus();
		await page.keyboard.press('.');
		await expect
			.poll(async () => (await painted()).map((box) => box.cells))
			.toEqual([[1], [1], [1]]);
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect
			.poll(async () => (await painted()).map((box) => box.cells))
			.toEqual([[0], [0], [0]]);
		await pause(page);
		const north = boxes[1],
			pointer = { x: (north.left + north.right) / 2, y: (north.top + north.bottom) / 2 };
		await page.mouse.move(pointer.x, pointer.y);
		await expect(world(page)).toHaveClass(/\bpick\b/);
		await page.mouse.click(pointer.x, pointer.y);
		await expect(world(page)).toHaveAttribute('data-facing', 'north');
		await page.getByRole('button', { name: 'Characters', exact: true }).hover();
		await expect(world(page)).not.toHaveClass(/\bpick\b/);
		await page.mouse.move(pointer.x, pointer.y);
		await world(page).focus();
		await page.keyboard.press('2');
		await expect(world(page)).not.toHaveClass(/\bpick\b/);
		await page.keyboard.press('1');
		await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts',
				s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			const m = s.store.project!.manifest,
				base = m.items[0];
			m.items.push({
				...base,
				id: 'lineup-hat',
				name: 'Lineup hat',
				slot: 'head',
				coverage: ['walk/south/0', 'walk/south/1'],
				layers: [{ ...base.layers[0], cells: { walk: { south: [null, null] } } }]
			});
			s.doc.items = { head: 'lineup-hat' };
			s.ui.dir = 'south';
			s.doc.rev++;
		});
		await expect(world(page)).toHaveAttribute('data-facing', 'south');
		const note = page.locator('.world-notes');
		await expect(note).toContainText('missing Walk / North frames');
		await expect(note).toContainText('missing Walk / East frames');
		await expect
			.poll(async () => {
				const notice = await note.boundingBox();
				const playback = await page
					.getByRole('toolbar', { name: 'Preview controls' })
					.boundingBox();
				return notice !== null && playback !== null && notice.y + notice.height <= playback.y;
			})
			.toBe(true);
		await page.evaluate(async () => {
			const path = '/src/studio/state.svelte.ts',
				s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
			s.store.project!.manifest.items[1].pending = ['walk/north/0', 'walk/east/0'];
			s.doc.rev++;
		});
		await expect(note).toContainText('Lineup hat loading: North, East');
	});

	type Rig = [DirectionName, DirectionName?][];
	// Which facings a rig shows is a pure rule, checked for every preset and custom set in test/unit/facing-lineup.test.ts.
	// Draw one mirrored pair, a real two-facing row and a full row with mirrors.
	const sets: [string, Rig][] = [
		['side-scroller', [['east'], ['west', 'east']]],
		['front and back', [['south'], ['north']]],
		[
			'top-down 8',
			[
				['south'],
				['south-east'],
				['east'],
				['north-east'],
				['north'],
				['north-west', 'north-east'],
				['west', 'east'],
				['south-west', 'south-east']
			]
		]
	];
	// Keep the desktop widths in descending order to check that the lineup never grows.
	const sizes = [
		[3440, 1440],
		[1920, 1080],
		[1440, 900],
		[390, 844]
	] as const;

	for (const [name, rig] of sets)
		test(`${name}: every selection shows the preferred facings that fit, inside the stage`, async ({
			page
		}) => {
			test.slow();
			await customize(page);
			await pause(page);
			const available = rig.map(([id]) => id);
			// Directions the demo lacks reuse a drawn facing's cells, so each one plays a real move.
			await page.evaluate(async (rig) => {
				const path = '/src/studio/state.svelte.ts',
					s = (await import(path)) as typeof import('../../src/studio/state.svelte.ts');
				const m = s.store.project!.manifest,
					drawn: Record<string, string> = {
						'south-east': 'south',
						'south-west': 'south',
						'north-east': 'north',
						'north-west': 'north',
						west: 'east'
					};
				for (const item of m.items)
					for (const layer of item.layers)
						for (const directions of Object.values(layer.cells ?? {}) as Record<string, unknown>[])
							for (const [direction, from] of Object.entries(drawn))
								directions[direction] ??= directions[from];
				m.rig.directions = rig.map(([id, mirrorOf]) => (mirrorOf ? { id, mirrorOf } : { id }));
				s.store.project = { ...s.store.project!, manifest: { ...m } };
				s.ui.dir = rig[0][0];
				s.doc.rev++;
			}, rig);
			await expect(
				page.getByRole('group', { name: 'Direction', exact: true }).getByRole('button')
			).toHaveCount(available.length);
			const capacity = pickFacings(available, available[0], 5).length;
			let previousCount = Infinity;
			await page.evaluate(() => {
				const ellipse = CanvasRenderingContext2D.prototype.ellipse;
				CanvasRenderingContext2D.prototype.ellipse = function (...args) {
					if (
						this.canvas.classList.contains('world-actors') &&
						Math.abs(this.globalAlpha - 0.85) < 0.01
					) {
						this.canvas.dataset.targetX = String(args[0]);
						this.canvas.dataset.targetDirection =
							document.querySelector('.world-stage')?.getAttribute('data-facing') ?? '';
					}
					return ellipse.apply(this, args);
				};
			});
			for (const [width, height] of sizes) {
				await page.setViewportSize({ width, height });
				const targets = new Map<number, number>();
				let count = 0;
				for (const selected of available) {
					await page.evaluate(async (dir) => {
						const path = '/src/studio/state.svelte.ts';
						(await import(path)).ui.dir = dir;
					}, selected);
					await expect(world(page)).toHaveAttribute('data-facing', selected);
					await expect
						.poll(async () =>
							((await world(page).getAttribute('data-lineup')) ?? '').split(' ').includes(selected)
						)
						.toBe(true);
					const shown = ((await world(page).getAttribute('data-lineup')) ?? '').split(' ');
					const label = `${name} at ${width}×${height}, ${selected} selected`;
					expect(shown, label).toEqual(pickFacings(available, selected, shown.length));
					expect(shown.indexOf(selected), label).toBe(focalSlot(shown.length));
					if (shown.length > 1) {
						const canvas = page.locator('.world-actors');
						await expect(canvas).toHaveAttribute('data-target-direction', selected);
						const target = Number(await canvas.getAttribute('data-target-x'));
						const controls = await page
							.getByRole('toolbar', { name: 'Preview controls' })
							.boundingBox();
						expect(Math.abs(target - controls!.x - controls!.width / 2), label).toBeLessThanOrEqual(
							1
						);
						if (targets.has(shown.length)) expect(target, label).toBe(targets.get(shown.length));
						else targets.set(shown.length, target);
					}
					count = Math.max(count, shown.length);
				}
				if (width >= 1920 && capacity > 1) expect(count).toBeGreaterThan(1);
				if (width >= 1440) {
					expect(count).toBeLessThanOrEqual(previousCount);
					previousCount = count;
				}
				// Nothing is drawn past the stage: the row never reaches under the panel or off screen.
				const g = previewLayout(width, height);
				const painted = await paintedStage(page);
				expect(painted.top, `${name} at ${width}×${height}`).toBeGreaterThanOrEqual(g.stage.t);
				expect(painted.left, `${name} at ${width}×${height}`).toBeGreaterThanOrEqual(g.stage.l);
				expect(painted.right, `${name} at ${width}×${height}`).toBeLessThanOrEqual(g.stage.r);
				// The floor ring keeps clear space above the playback bar.
				const bar = (await page.getByRole('toolbar', { name: 'Preview controls' }).boundingBox())!;
				const gap =
					((await world(page).getAttribute('data-lineup')) ?? '').split(' ').length > 1 ? 12 : 8;
				expect(painted.bottom, `${name} at ${width}×${height}`).toBeLessThanOrEqual(bar.y - gap);
			}
		});
});

test('mouse travel starts outside the feet dead zone in both live views', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await customize(page);
	const host = world(page);
	for (const mode of ['Top-down', 'Side-scroller']) {
		await modes(page).getByRole('button', { name: mode, exact: true }).click();
		await expect(host).toHaveAttribute('data-feet-y', /\d/);
		await expect(host).toHaveAttribute('data-position', '0.00,0.00');
		const x = Number((await host.getAttribute('data-scene-anchor'))!.split(',')[0]);
		const y = Number(await host.getAttribute('data-feet-y'));
		const reach = y - Number(await host.getAttribute('data-reach-top'));
		const mouseX = x + reach / 10;
		// The same small horizontal offset is neutral at the feet, but can steer at sprite-center height.
		await page.mouse.click(mouseX, y);
		await expect(host).toHaveAttribute('data-destination', '');
		await expect(host).toHaveAttribute('data-position', '0.00,0.00');
		await page.mouse.move(mouseX, y - reach * 0.4);
		await page.mouse.down();
		try {
			await expect(host, mode).not.toHaveAttribute('data-position', '0.00,0.00');
		} finally {
			await page.mouse.up();
		}
	}
});

test.describe('live views actions', () => {
	const attacked = async (page: Page, facing: string, attack: () => Promise<void>) => {
		await record(page);
		await attack();
		await expect(world(page)).toHaveAttribute('data-attack', `cross-punch ${facing}`);
		await expect
			.poll(async () =>
				(await shown(page)).some((s) => s.clip === 'cross-punch' && s.facing === facing)
			)
			.toBe(true);
	};

	test('keys and a mouse jump, mount, attack and walk to a clicked point, and game buttons never take focus', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await customize(page);
		await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
		const host = world(page);
		await expect(host).toBeFocused();
		await expect(
			page.locator('.stage-toast').getByText('WASD or hold click to move', { exact: true })
		).toBeVisible();
		const bar = page.getByRole('group', { name: 'Game actions', exact: true });
		const jump = bar.getByRole('button', { name: 'Jump', exact: true });
		const mount = bar.getByRole('button', { name: 'Mount', exact: true });
		const sprint = bar.getByRole('button', { name: 'Sprint', exact: true });
		// Attack first, then Jump, Fly, Sprint and Mount, docked at the stage's lower right beside the side panel; the demo
		// holds a sword, so Stow follows.
		expect(
			await bar
				.getByRole('button')
				.evaluateAll((buttons) => buttons.map((b) => b.getAttribute('title')))
		).toEqual([
			'Attack (Q, E, or right-click)',
			'Jump (Space)',
			'Fly (V)',
			'Sprint (Shift)',
			'Mount (F)',
			'Stow (R)'
		]);
		const docked = await page.evaluate(() => {
			const bar = document.querySelector('.game-bar')!.getBoundingClientRect();
			const panel = document.querySelector('.equipment-rail')!.getBoundingClientRect();
			return { gap: panel.left - bar.right, bottom: innerHeight - bar.bottom };
		});
		expect(docked.gap).toBeGreaterThan(0);
		expect(docked.gap).toBeLessThan(40);
		expect(docked.bottom).toBeLessThan(40);
		await expect(jump).toHaveAttribute('aria-keyshortcuts', 'Space');
		await expect(jump).toHaveAttribute('tabindex', '-1');
		await jumped(page, () => page.keyboard.press('Space'));
		await jumped(page, () => jump.click());
		await expect(host).toBeFocused();
		// Held Space jumps again on every landing until it is let go, and shows the Jump button pressed meanwhile.
		await record(page);
		await page.keyboard.down('Space');
		await expect(jump).toHaveAttribute('data-active', '');
		await expect
			.poll(async () => {
				const heights = (await shown(page)).map((s) => s.jump);
				return heights.filter((h, i) => i > 0 && h > 0 && heights[i - 1] === 0).length;
			})
			.toBeGreaterThanOrEqual(2);
		await page.keyboard.up('Space');
		await expect(jump).not.toHaveAttribute('data-active');
		await expect(host).toHaveAttribute('data-jump', '0.000');
		// Side-scroller has no up to walk, so W and Up jump there too, without moving.
		await modes(page).getByRole('button', { name: 'Side-scroller', exact: true }).click();
		await expect(host).toBeFocused();
		await expect(jump).toHaveAttribute('aria-keyshortcuts', 'Space W ArrowUp');
		await expect(jump).toHaveAttribute('title', 'Jump (Space, W or ↑)');
		await jumped(page, () => page.keyboard.press('w'));
		await jumped(page, () => page.keyboard.press('ArrowUp'));
		await expect(host).toHaveAttribute('data-position', '0.00,0.00');
		// Each jump key holds on its own: letting go of W keeps a held Space jumping on every landing.
		await page.keyboard.down('Space');
		await page.keyboard.down('w');
		await page.keyboard.up('w');
		await record(page);
		await expect
			.poll(async () => {
				const heights = (await shown(page)).map((s) => s.jump);
				return heights.filter((h, i) => i > 0 && h > 0 && heights[i - 1] === 0).length;
			})
			.toBeGreaterThanOrEqual(2);
		await page.keyboard.up('Space');
		await expect(host).toHaveAttribute('data-jump', '0.000');
		await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
		await expect(host).toBeFocused();
		await expect(jump).toHaveAttribute('aria-keyshortcuts', 'Space');
		// Shift sprints while held; the Sprint button toggles it.
		await page.keyboard.down('Shift');
		await expect(host).toHaveAttribute('data-sprint', 'true');
		await expect(sprint).toHaveAttribute('data-active', '');
		await page.keyboard.up('Shift');
		await expect(host).toHaveAttribute('data-sprint', '');
		await expect(sprint).not.toHaveAttribute('data-active');
		await sprint.click();
		await expect(sprint).toHaveAttribute('aria-pressed', 'true');
		await expect(host).toHaveAttribute('data-sprint', 'true');
		await sprint.click();
		await expect(host).toHaveAttribute('data-sprint', '');
		await expect(host).toBeFocused();
		// M and the Mount button toggle the same mount; the stage keeps the keyboard.
		await expect(mount).toHaveAttribute('aria-pressed', 'false');
		await page.keyboard.press('f');
		await expect(mount).toHaveAttribute('aria-pressed', 'true');
		await expect(host).toHaveAttribute('data-mount', /\S/);
		await mount.click();
		await expect(mount).toHaveAttribute('aria-pressed', 'false');
		await expect(host).not.toHaveAttribute('data-mount');
		await expect(host).toBeFocused();
		// E attacks once along the facing; Automatic plays the demo's Cross punch. Held, it shows Attack pressed.
		const attack = bar.getByRole('button', { name: 'Attack', exact: true });
		await page.keyboard.down('e');
		await expect(attack).toHaveAttribute('data-active', '');
		await page.keyboard.down('q');
		await page.keyboard.up('e');
		await expect(attack).toHaveAttribute('data-active', '');
		await page.keyboard.up('q');
		await expect(attack).not.toHaveAttribute('data-active');
		await expect(host).not.toHaveAttribute('data-clip', 'cross-punch');
		await attacked(page, 'south', () => page.keyboard.press('e'));
		await expect(host).not.toHaveAttribute('data-clip', 'cross-punch');
		// The Attack button attacks along the facing, like E.
		await attacked(page, 'south', () => attack.click());
		// A left click walks to the floor point and stops there.
		const [ax, ay] = (await host.getAttribute('data-scene-anchor'))!.split(',').map(Number);
		await page.mouse.click(ax + 240, ay - 20);
		await expect(host).toHaveAttribute('data-destination', /\S/);
		await expect
			.poll(async () => Number((await host.getAttribute('data-position'))!.split(',')[0]))
			.toBeGreaterThan(20);
		await expect(host).toHaveAttribute('data-destination', '', { timeout: 10_000 });
		// A held left button keeps walking toward the floor under a still cursor.
		const along = async () => Number((await host.getAttribute('data-position'))!.split(',')[0]);
		await page.mouse.move(ax + 300, ay - 20);
		await page.mouse.down();
		const start = await along();
		await expect.poll(along).toBeGreaterThan(start + 150);
		const later = await along();
		await expect.poll(along).toBeGreaterThan(later + 150);
		await page.mouse.up();
		// The demo rides its linked Griffin, a character mount.
		await mount.click();
		await page.keyboard.down('d');
		await expect(host).toHaveAttribute('data-mount', /^character east \d+$/);
		await expect(host).toHaveAttribute('data-mount-facing', 'east');
		await page.keyboard.press('q');
		await expect(host).toHaveAttribute('data-attack-cell', /^\d+$/);
		await expect(host).toHaveAttribute('data-attack-cell', '');
		const [mx, my] = (await host.getAttribute('data-scene-anchor'))!.split(',').map(Number);
		await attacked(page, 'south', () => page.mouse.click(mx, my + 56, { button: 'right' }));
		await page.keyboard.up('d');
		await expect(host).not.toHaveAttribute('data-clip', 'cross-punch');
		const mountedAttack = (await shown(page)).filter((frame) => frame.clip === 'cross-punch');
		expect(mountedAttack.length).toBeGreaterThan(0);
		for (const frame of mountedAttack) {
			expect(frame.facing).toBe('south');
			expect(frame.mount).toMatch(/^character east \d+$/);
		}
		await mount.click();
		// A right click attacks toward the cursor, not the facing, and opens no menu. The walk faced east.
		await page.evaluate(() =>
			addEventListener('contextmenu', (e) =>
				document.body.setAttribute('data-menu', String(e.defaultPrevented))
			)
		);
		// The open stage well west of the body (side panels cover the window's edges).
		const west = await page.evaluate(
			([x, y]) => {
				for (let at = x - 400; at < x - 150; at += 10)
					if (document.elementFromPoint(at, y)?.classList.contains('world-input')) return at;
				return null;
			},
			[ax, ay - 300]
		);
		expect(west, 'open stage west of the character').not.toBeNull();
		await page.mouse.move(west!, ay - 300);
		await page.mouse.down({ button: 'right' });
		await expect(host.locator('.world-input')).toHaveCSS(
			'cursor',
			/^url\("data:image\/svg\+xml.*\b16 16, crosshair$/
		);
		await expect(attack, 'a held right press shows Attack pressed').toHaveAttribute(
			'data-active',
			''
		);
		await page.mouse.up({ button: 'right' });
		await expect(attack).not.toHaveAttribute('data-active');
		await expect(page.locator('body'), 'the stage right press opens no menu').toHaveAttribute(
			'data-menu',
			'true'
		);
		// Above and west of the body: Cross punch has no art within 90°, so the attack is made from the walk's own frames
		// (derivedClips.ts) facing the aim, never the walk's east facing, and nothing is refused.
		await expect(host).toHaveAttribute('data-attack', /^walk (west|north)$/);
		await expect(page.locator('.world-notes')).not.toContainText(/frames for Cross punch/i);
		await expect(page.locator('.toast')).toHaveCount(0);
		// Chorded buttons: walking to a left-press point continues while the right button aims and attacks.
		await page.mouse.move(ax + 300, ay - 20);
		await page.mouse.down();
		await expect(host).toHaveAttribute('data-destination', /\S/);
		// A held left button steers every frame; once right is held too, the destination stays where it was.
		await page.mouse.down({ button: 'right' });
		const target = (await host.getAttribute('data-destination'))!;
		await page.mouse.move(ax - 200, ay - 150, { steps: 3 });
		// The right-held cursor only aims: the walk keeps its point, or has already reached it.
		const [now, at] = await host.evaluate((element) => [
			element.dataset.destination!,
			Number(element.dataset.position!.split(',')[0])
		]);
		if (now) expect(now).toBe(target);
		else expect(Math.abs((at as number) - Number(target.split(',')[0]))).toBeLessThan(0.5);
		await page.mouse.up({ button: 'right' });
		await page.mouse.up();
		// A keyboard-opened menu (button 0) stays native.
		expect(
			await page.evaluate(() => {
				const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
				document.querySelector('.world-input')!.dispatchEvent(event);
				return event.defaultPrevented;
			}),
			'a keyboard menu stays native'
		).toBe(false);
	});

	test('Walk while attacking layers tracked frames and keeps the on-foot speed factor in full mode', async ({
		page
	}) => {
		const bench = new URL('../fixtures/bench/', import.meta.url);
		const body = JSON.parse(await readFile(new URL('bodyA.json', bench), 'utf8'));
		const atlas = await decodePngBytes(await readFile(new URL('bodyA.png', bench)));
		const clips = { walk: 'walk', 'cross-punch': 'slash' } as const;
		for (const [clip, sourceClip] of Object.entries(clips)) {
			await page.route(`**/fixtures/s2/layers/body/base/main/${clip}.png*`, async (route) => {
				const response = await route.fetch();
				const original = await decodePngBytes(await response.body());
				const move = body.rig.animations.find(({ id }: { id: string }) => id === sourceClip);
				const sheet = makeImg(move.cells * 64, original.h);
				for (let row = 64; row < original.h; row++) {
					const start = row * original.w * 4;
					sheet.data.set(original.data.subarray(start, start + original.w * 4), row * sheet.w * 4);
				}
				for (let cell = 0; cell < sheet.w / 64; cell++) {
					const start = body.cols.indexOf(`${sourceClip}/${cell}`) * 64;
					for (let row = 0; row < 64; row++) {
						const offset = (row * atlas.w + start) * 4;
						sheet.data.set(
							atlas.data.subarray(offset, offset + 64 * 4),
							(row * sheet.w + cell * 64) * 4
						);
					}
				}
				await route.fulfill({ response, body: Buffer.from(await encodePngBytes(sheet)) });
			});
		}
		await page.route('**/fixtures/s2/fixture.json*', async (route) => {
			const response = await route.fetch();
			const fixture = await response.json();
			fixture.presets = [fixture.presets[1]];
			for (const [clip, sourceClip] of Object.entries(clips)) {
				const move = fixture.rig.animations.find(({ id }: { id: string }) => id === clip);
				const source = body.rig.animations.find(({ id }: { id: string }) => id === sourceClip);
				move.cells = source.cells;
				move.frames = source.frames.map((frame: { cell: number; ms: number }) =>
					sourceClip === 'slash' && frame.cell === 5 ? { ...frame, cell: 4 } : frame
				);
				move.sources = {
					south: {
						keypoints: Array.from(
							{ length: move.cells },
							(_, cell) => source.sources.south.keypoints[cell]
						)
					}
				};
			}
			await route.fulfill({ response, json: fixture });
		});
		await customize(page);
		await equipmentGroup(page, 'Head');
		await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
		const host = world(page);
		const attackFrame = async (layered: string, reason: string) => {
			await host.evaluate((element) => {
				const host = element as HTMLElement & {
					recordedRates?: {
						clip?: string;
						scale?: string;
						walk?: string;
						attackLayered?: string;
					}[];
					stopRateObserver?: () => void;
				};
				const frames: NonNullable<typeof host.recordedRates> = (host.recordedRates = []);
				const observer = new MutationObserver(() => {
					const { clip, attackTravelScale: scale, walkCell: walk, attackLayered } = element.dataset;
					const last = frames.at(-1);
					if (
						last?.clip !== clip ||
						last?.scale !== scale ||
						last?.walk !== walk ||
						last?.attackLayered !== attackLayered
					)
						frames.push({ clip, scale, walk, attackLayered });
				});
				observer.observe(element, { attributes: true });
				host.stopRateObserver = () => observer.disconnect();
			});
			await page.keyboard.down('s');
			try {
				await expect(host).toHaveAttribute('data-clip', 'walk');
				await page.keyboard.down('e');
				try {
					await expect
						.poll(() =>
							host.evaluate((element) => [
								element.dataset.clip,
								element.dataset.attackLayered,
								element.dataset.attackFallback,
								element.dataset.attackTravelScale
							])
						)
						.toEqual(['cross-punch', layered, reason, '0.8']);
				} finally {
					await page.keyboard.up('e');
				}
				await expect
					.poll(() =>
						host.evaluate((element) => [element.dataset.clip, element.dataset.attackTravelScale])
					)
					.toEqual(['walk', '1']);
				const samples = await host.evaluate((element) => {
					const host = element as HTMLElement & {
						recordedRates?: {
							clip?: string;
							scale?: string;
							walk?: string;
							attackLayered?: string;
						}[];
						stopRateObserver?: () => void;
					};
					host.stopRateObserver?.();
					return host.recordedRates ?? [];
				});
				const firstAttack = samples.findIndex((frame) => frame.clip === 'cross-punch');
				expect(firstAttack).toBeGreaterThan(0);
				expect(samples[firstAttack].scale).toBe('0.8');
				expect(
					new Set(
						samples
							.filter((frame) => frame.clip === 'cross-punch')
							.map((frame) => frame.attackLayered)
					)
				).toEqual(new Set([layered]));
				expect(samples.slice(firstAttack).find((frame) => frame.clip === 'walk')?.scale).toBe('1');
				expect(
					new Set(
						samples.filter((frame) => frame.clip === 'cross-punch').map((frame) => frame.walk)
					).size
				).toBeGreaterThan(1);
			} finally {
				await page.keyboard.up('s');
			}
		};
		await attackFrame('true', '');
		// Walking north while the cursor aims south, the swing faces south over the south walk played backward.
		const [ax, ay] = (await host.getAttribute('data-scene-anchor'))!.split(',').map(Number);
		await page.keyboard.down('w');
		try {
			await expect(host).toHaveAttribute('data-facing', 'north');
			await host.evaluate((element) => {
				const legs: string[] = [];
				(window as unknown as { legs: string[] }).legs = legs;
				new MutationObserver(() => {
					if (element.dataset.attackLegs && element.dataset.attackLegs !== legs.at(-1))
						legs.push(element.dataset.attackLegs);
				}).observe(element, { attributeFilter: ['data-attack-legs'] });
			});
			const north = Number((await host.getAttribute('data-position'))!.split(',')[1]);
			// Aim straight down, between the feet and the stage's bottom edge. A right press outside the stage opens the
			// browser's own menu, which ends the walk.
			const stage = (await host.boundingBox())!;
			await page.mouse.move(ax, (ay + stage.y + stage.height) / 2);
			await page.mouse.down({ button: 'right' });
			try {
				await expect(host).toHaveAttribute('data-attack', 'cross-punch south');
				await expect(host).toHaveAttribute('data-attack-layered', 'true');
				await expect(host).toHaveAttribute('data-attack-legs', /^south backward \d+$/);
				await expect
					.poll(() => page.evaluate(() => (window as unknown as { legs: string[] }).legs.length))
					.toBeGreaterThan(2);
			} finally {
				await page.mouse.up({ button: 'right' });
			}
			expect(Number((await host.getAttribute('data-position'))!.split(',')[1])).toBeGreaterThan(
				north
			);
		} finally {
			await page.keyboard.up('w');
		}
		const hat = page.getByRole('button', { name: /^Wizard hat(,|$)/ });
		await expect(hat).toHaveAttribute('aria-pressed', 'false');
		await hat.evaluate((button) => {
			if (!(button instanceof HTMLButtonElement)) throw new Error('Expected Wizard hat button');
			const stage = document.querySelector<HTMLElement>('.world-stage')!;
			let state = 0;
			const observer = new MutationObserver(() => {
				if (stage.dataset.clip !== 'cross-punch') {
					if (state) observer.disconnect();
					return;
				}
				const { attackLayered, attackFallback } = stage.dataset;
				if (state === 0 && attackLayered === 'true') {
					state = 1;
					button.click();
				} else if (
					state === 1 &&
					button.getAttribute('aria-pressed') === 'true' &&
					attackLayered === 'true'
				) {
					state = 2;
					button.click();
				} else if (state >= 2 && button.getAttribute('aria-pressed') === 'false') {
					state = 3;
				}
				if (state)
					stage.dataset.outfitActionSample = [state, attackLayered, attackFallback].join('/');
			});
			observer.observe(stage, {
				attributes: true,
				attributeFilter: [
					'data-clip',
					'data-attack-layered',
					'data-attack-fallback',
					'data-walk-cell'
				]
			});
			observer.observe(button, { attributes: true, attributeFilter: ['aria-pressed'] });
		});
		await page.keyboard.down('s');
		try {
			await expect(host).toHaveAttribute('data-clip', 'walk');
			await page.keyboard.press('e');
			await expect(host).toHaveAttribute('data-outfit-action-sample', '3/true/');
			await expect(hat).toHaveAttribute('aria-pressed', 'false');
			await expect(host).toHaveAttribute('data-clip', 'walk');
			await expect(host).toHaveAttribute('data-outfit-action-sample', '3/true/');
		} finally {
			await page.keyboard.up('s');
		}
		await page.keyboard.press('Control+,');
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await settings.getByRole('button', { name: 'Play mode', exact: true }).click();
		expect(
			await settings
				.locator('[data-setting^="live-"]')
				.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-setting')))
		).toEqual([
			'live-idle',
			'live-walk',
			'live-run',
			'live-jump',
			'live-fly',
			'live-attack',
			'live-waist',
			'live-attackUp',
			'live-attackDown'
		]);
		const toggle = settings.getByRole('switch', { name: 'Walk while attacking' });
		await expect(toggle).toBeChecked();
		const waist = settings.locator('[data-setting="live-waist"]');
		const waistInput = waist.getByRole('spinbutton', { name: /Waist/ });
		const auto = waist.getByRole('button', { name: 'Auto', exact: true });
		const stepper = waist.locator('.stepper');
		const controls = waist.locator('.layering-controls');
		const label = waist.getByText('Waist', { exact: true });
		await expect(waistInput).toHaveValue('0');
		await expect(auto).toHaveAttribute('aria-pressed', 'true');
		const initialLabel = (await label.boundingBox())!;
		const initialControls = (await controls.boundingBox())!;
		const initialAuto = (await auto.boundingBox())!;
		const initialStepper = (await stepper.boundingBox())!;
		expect(initialControls.y).toBeGreaterThanOrEqual(initialLabel.y + initialLabel.height);
		expect(Math.abs(initialAuto.height - initialStepper.height)).toBeLessThan(1);
		await waist.getByRole('button', { name: 'Lower waist', exact: true }).click();
		await expect(waistInput).toHaveValue('1');
		await expect(auto).toHaveAttribute('aria-pressed', 'false');
		await waist.getByRole('button', { name: 'Raise waist', exact: true }).click();
		await expect(waistInput).toHaveValue('0');
		await expect(auto).toHaveAttribute('aria-pressed', 'true');
		const start = (await waistInput.boundingBox())!;
		await waistInput.fill('2');
		await expect(auto).toHaveAttribute('aria-pressed', 'false');
		await expect(waistInput).toHaveValue('2');
		const moved = (await waistInput.boundingBox())!;
		const movedLabel = (await label.boundingBox())!;
		const movedAuto = (await auto.boundingBox())!;
		expect(moved.x).toBe(start.x);
		expect(moved.width).toBe(start.width);
		expect(movedLabel.x).toBe(initialLabel.x);
		expect(movedAuto.x).toBe(initialAuto.x);
		expect(Math.abs(movedAuto.height - initialStepper.height)).toBeLessThan(1);
		await expect.poll(() => savedPlay(page)).toEqual({ layering: { on: true, waist: 2 } });
		await auto.click();
		await expect(waistInput).toHaveValue('0');
		await expect(auto).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => savedPlay(page)).toBeNull();
		await toggle.uncheck();
		await expect(settings.getByRole('spinbutton', { name: /Waist/ })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(settings).toHaveCount(0);
		await host.focus();
		await attackFrame('false', 'disabled');
	});

	test('Play mode settings save the clip each action plays per character', async ({ page }) => {
		await customize(page);
		await page.keyboard.press('Control+,');
		const settings = page.getByRole('dialog', { name: 'Settings' });
		const open = () => settings.getByRole('button', { name: 'Play mode', exact: true }).click();
		await open();
		await expect(
			settings.getByText(
				'Animations Adventurer uses in Top-down, Side-scroller and exported games. Saved with the character.'
			)
		).toBeVisible();
		const attack = settings.getByRole('button', { name: /^Attack: / });
		await expect(attack).toHaveAccessibleName('Attack: Automatic: Cross punch');
		// The demo has no Jump: Automatic names the Walk it makes one from, as Play mode plays it.
		await expect(settings.getByRole('button', { name: /^Jump: / })).toHaveAccessibleName(
			'Jump: Automatic: Walk, as a jump'
		);
		await attack.click();
		await page.getByRole('menuitemradio', { name: 'Walk', exact: true }).click();
		await expect(attack).toHaveAccessibleName('Attack: Walk');
		await expect.poll(() => savedPlay(page)).toEqual({ roles: { attack: 'walk' } });
		await page.reload();
		await expect(world(page)).toBeVisible();
		await page.keyboard.press('Control+,');
		await open();
		await expect(attack).toHaveAccessibleName('Attack: Walk');
	});

	test.describe('on touch', () => {
		test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
		test('one stick moves from anywhere, and the Attack stick attacks at once and turns while held', async ({
			page,
			context
		}) => {
			await page.addInitScript(() => {
				const start = AudioBufferSourceNode.prototype.start;
				const createGain = AudioContext.prototype.createGain;
				const cues = { count: 0, context: null as AudioContext | null };
				Object.defineProperty(window, 'liveCueStarts', { value: cues });
				AudioContext.prototype.createGain = function () {
					const gain = createGain.call(this);
					cues.context = this;
					return gain;
				};
				AudioBufferSourceNode.prototype.start = function (...args) {
					start.apply(this, args);
					if (!this.loop) cues.count++;
				};
			});
			const cueCount = () =>
				page.evaluate(async () => {
					// Include any generic click cue scheduled after pointer release.
					await new Promise<void>((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
					);
					return Reflect.get(window, 'liveCueStarts').count as number;
				});
			await customize(page);
			await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
			const host = world(page);
			const actions = page.getByRole('group', { name: 'Game actions', exact: true });
			const jump = actions.getByRole('button', { name: 'Jump', exact: true });
			const stick = actions.getByRole('button', { name: 'Attack', exact: true });
			// The lazy player creates the gains when it loads. Earlier clicks can be silent.
			await page.waitForFunction(
				() => Reflect.get(window, 'liveCueStarts').context?.state === 'running'
			);
			const beforeJump = await cueCount();
			await jumped(page, () => jump.tap());
			expect(await cueCount(), 'a single tap cues once, even if it also produces a click').toBe(
				beforeJump + 1
			);
			// The cluster: the Attack stick at the lower right, Jump above it, Fly, Sprint and Mount to its upper left.
			const boxes = await page.evaluate(() =>
				Object.fromEntries(
					[...document.querySelectorAll('.game-touch button')].map((b) => {
						const r = b.getBoundingClientRect();
						return [
							b.getAttribute('aria-label'),
							{ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }
						];
					})
				)
			);
			expect(boxes.Attack.w).toBeGreaterThan(boxes.Jump.w);
			expect(boxes.Jump.y).toBeLessThan(boxes.Attack.y);
			expect(boxes.Sprint.x).toBeLessThan(boxes.Attack.x);
			expect(boxes.Mount.x).toBeLessThan(boxes.Sprint.x);
			// A keyboard held beside the touch controls shows its action pressed on them too.
			await host.focus();
			for (const [key, name] of [
				['e', 'Attack'],
				['Space', 'Jump'],
				['Shift', 'Sprint']
			] as const) {
				const button = actions.getByRole('button', { name, exact: true });
				await page.keyboard.down(key);
				await expect(button).toHaveAttribute('data-active', '');
				await page.keyboard.up(key);
				await expect(button).not.toHaveAttribute('data-active');
			}
			await expect(host).not.toHaveAttribute('data-clip', 'cross-punch');
			await expect(host).toHaveAttribute('data-jump', '0.000');
			// An open world point on the stage's right half: movement starts on either side now.
			const point = await page.evaluate(() => {
				for (let y = innerHeight * 0.35; y > 40; y -= 8)
					for (let x = innerWidth * 0.4; x < innerWidth * 0.6; x += 8)
						if (document.elementFromPoint(x, y)?.classList.contains('world-input'))
							return { x: Math.round(x), y: Math.round(y) };
				return null;
			});
			expect(point, 'an open point on the right half').toBeTruthy();
			const cdp = await context.newCDPSession(page);
			const move = { ...point!, id: 1 };
			const thumb = { x: Math.round(boxes.Attack.x), y: Math.round(boxes.Attack.y), id: 2 };
			const touch = (
				type: 'touchStart' | 'touchMove' | 'touchEnd',
				points: { x: number; y: number; id: number }[]
			) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
			const x = async () => Number((await host.getAttribute('data-position'))!.split(',')[0]);
			try {
				for (const name of ['Sprint', 'Mount']) {
					const toggle = actions.getByRole('button', { name, exact: true });
					const { x, y } = boxes[name];
					const fill = () => toggle.evaluate((button) => getComputedStyle(button).backgroundColor);
					await expect(toggle).toHaveAttribute('aria-pressed', 'false');
					const offFill = await fill();
					const beforeToggle = await cueCount();
					await touch('touchStart', [{ x: Math.round(x), y: Math.round(y), id: 3 }]);
					await expect(toggle).toHaveAttribute('aria-pressed', 'true');
					await expect(toggle).toHaveCSS('scale', '0.92');
					const heldFill = await fill();
					expect(heldFill).not.toBe(offFill);
					expect(await cueCount(), `${name} plays its cue on touchdown`).toBe(beforeToggle + 1);
					await touch('touchEnd', []);
					await expect(toggle).not.toHaveAttribute('data-pressed', '');
					const onFill = await fill();
					expect(onFill).not.toBe(heldFill);
					expect(onFill).not.toBe(offFill);
					expect(await cueCount()).toBe(beforeToggle + 1);
					await toggle.tap();
					await expect(toggle).toHaveAttribute('aria-pressed', 'false');
					await expect(toggle).toHaveCSS('background-color', offFill);
				}

				const beforeAttack = await cueCount();
				await touch('touchStart', [move]);
				await touch('touchMove', [{ ...move, x: move.x + 42 }]);
				await expect.poll(x).toBeGreaterThan(2);
				expect(await cueCount(), 'movement alone stays quiet').toBe(beforeAttack);
				// A second finger on the Attack stick attacks at once along the facing, while the walk goes on.
				const walked = await x();
				await expect(stick).not.toHaveClass(/held/);
				await touch('touchStart', [{ ...move, x: move.x + 42 }, thumb]);
				await expect(stick).toHaveClass(/held/);
				expect(await cueCount(), 'attack cues while both thumbs are still down').toBe(
					beforeAttack + 1
				);
				await expect(page.locator('.stick-control-held')).toBeVisible();
				await expect(host).toHaveAttribute('data-attack', /^(cross-punch|walk) /);
				// Dragged down, it aims south: the demo's south punch.
				await attacked(page, 'south', async () => {
					await touch('touchMove', [
						{ ...move, x: move.x + 42 },
						{ ...thumb, y: thumb.y + 30 }
					]);
				});
				await expect.poll(x).toBeGreaterThan(walked + 2);
				// touchEnd names the finger that lifts; the stick snaps back to rest.
				await touch('touchEnd', [{ ...thumb, y: thumb.y + 30 }]);
				await expect(stick).not.toHaveClass(/held/);
				await expect(page.locator('.stick-control-held')).toHaveCount(0);
				await touch('touchEnd', [{ ...move, x: move.x + 42 }]);
				expect(await cueCount(), 'aiming and releasing add no cues').toBe(beforeAttack + 1);

				const side = modes(page).getByRole('button', { name: 'Side-scroller', exact: true });
				await side.tap();
				await expect(side).toHaveAttribute('aria-pressed', 'true');
				const beforeSideJump = await cueCount();
				const moving = { ...move, x: move.x + 42 };
				await touch('touchStart', [move]);
				await touch('touchMove', [moving]);
				await expect(page.locator('.world-stick')).toBeVisible();
				const box = (await jump.boundingBox())!;
				const jumpThumb = {
					id: 2,
					x: Math.round(box.x + box.width / 2),
					y: Math.round(box.y + box.height / 2)
				};
				await touch('touchStart', [moving, jumpThumb]);
				await expect(jump).toHaveAttribute('data-pressed', '');
				expect(await cueCount(), 'side-scroller jump cues with the movement thumb down').toBe(
					beforeSideJump + 1
				);
				await touch('touchEnd', [jumpThumb]);
				await touch('touchEnd', [moving]);
				expect(await cueCount()).toBe(beforeSideJump + 1);
			} finally {
				await cdp.detach();
			}
		});
	});
	test('a held attack turns with the cursor mid-swing and carries on from the same frame', async ({
		page
	}) => {
		// Cross punch borrows Walk's art, which has every facing, so the swing can turn.
		await page.route('**/layers/body/base/main/cross-punch.png*', (route) =>
			route.fulfill({ path: 'public/fixtures/s2/layers/body/base/main/walk.png' })
		);
		await page.setViewportSize({ width: 1280, height: 800 });
		await customize(page);
		await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
		const host = world(page);
		const [ax, ay] = (await host.getAttribute('data-scene-anchor'))!.split(',').map(Number);
		type Shown = { attack: string; cell: number; at: number };
		await host.evaluate((element) => {
			const shown: Shown[] = [];
			(window as unknown as { shown: Shown[] }).shown = shown;
			new MutationObserver(() =>
				shown.push({
					attack: element.dataset.attack ?? '',
					cell: Number(element.dataset.cell),
					at: performance.now()
				})
			).observe(element, { attributeFilter: ['data-attack', 'data-cell'] });
		});
		await page.mouse.move(ax + 160, ay - 60);
		await page.mouse.down({ button: 'right' });
		await expect(host).toHaveAttribute('data-attack', 'cross-punch east');
		// Two frames into the swing (100 ms each), the cursor crosses to the west.
		await page.waitForTimeout(250);
		await page.mouse.move(ax - 160, ay - 60, { steps: 2 });
		await expect(host).toHaveAttribute('data-attack', 'cross-punch west');
		await page.mouse.up({ button: 'right' });
		const shown = await page.evaluate(() => (window as unknown as { shown: Shown[] }).shown);
		const east = shown.find((s) => s.attack === 'cross-punch east')!;
		const west = shown.find((s) => s.attack === 'cross-punch west')!;
		// The same swing turned before it ended (600 ms), and the west art did not restart at its first frame.
		expect(west.at - east.at).toBeLessThan(550);
		expect(west.cell).toBeGreaterThanOrEqual(2);
	});
});

test.describe('live view framing', () => {
	// The topmost opaque actor pixel, so an underestimated reach shows up as cropped art, not just a wrong number.
	const paintedTop = (page: Page) =>
		page.evaluate(() => {
			const canvas = document.querySelector<HTMLCanvasElement>('.world-actors')!;
			const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
			for (let y = 0; y < canvas.height; y++)
				for (let x = 0; x < canvas.width; x++)
					if (pixels[(y * canvas.width + x) * 4 + 3] >= 200)
						return (y * canvas.getBoundingClientRect().height) / canvas.height;
			return Infinity;
		});
	for (const screen of [
		{ name: 'desktop', width: 1280, height: 800 },
		{ name: 'phone portrait', width: 390, height: 844 }
	])
		test(`${screen.name}: the body stands mid-stage with its reach in view, walking south and in a mounted jump`, async ({
			page
		}) => {
			await page.setViewportSize({ width: screen.width, height: screen.height });
			// A mount that walks and jumps in place: the default Griffin has no Jump art to check the reach of.
			await editDemoFixture(page, (fixture) => {
				fixture.rig.mount = { character: 'fixture:s2' };
			});
			await customize(page);
			const host = world(page);
			const frame = () =>
				host.evaluate((element) => {
					const stage = element.getBoundingClientRect();
					return { top: stage.top, bottom: stage.bottom, feet: Number(element.dataset.feetY) };
				});
			for (const view of ['Top-down', 'Side-scroller'] as const) {
				await modes(page).getByRole('button', { name: view, exact: true }).click();
				await expect(host).toHaveAttribute('data-feet-y', /\d/);
				const rest = await frame();
				// Raised off the bottom, and every painted pixel inside the stage.
				expect(rest.feet).toBeLessThan(rest.top + (rest.bottom - rest.top) * 0.8);
				expect(await paintedTop(page)).toBeGreaterThanOrEqual(rest.top);
				await host.focus();
				const key = view === 'Top-down' ? 's' : 'd';
				const start = await host.getAttribute('data-position');
				await page.keyboard.down(key);
				await expect(host).not.toHaveAttribute('data-position', start!);
				await page.waitForTimeout(800);
				const walking = await frame();
				await page.keyboard.up(key);
				// The leading camera keeps a steady walk close to where it started.
				expect(Math.abs(walking.feet - rest.feet)).toBeLessThan(12);
			}
			// Zoomed well in, a steady walk south still drifts no further on screen and the feet stay in the stage.
			await modes(page).getByRole('button', { name: 'Top-down', exact: true }).click();
			await host.focus();
			const fitZoom = Number(await host.getAttribute('data-scene-zoom'));
			// The shared ladder includes exact fits from other views, so the number of steps varies.
			for (
				let step = 0;
				step < 12 && Number(await host.getAttribute('data-scene-zoom')) <= fitZoom * 1.8;
				step++
			) {
				await page.keyboard.press('+');
				await page.evaluate(
					() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
				);
			}
			await expect
				.poll(async () => Number(await host.getAttribute('data-scene-zoom')))
				.toBeGreaterThan(fitZoom * 1.8);
			const zoomed = await frame();
			await page.keyboard.down('s');
			await page.waitForTimeout(1200);
			const south = await frame();
			await page.keyboard.up('s');
			expect(Math.abs(south.feet - zoomed.feet)).toBeLessThan(16);
			expect(south.feet).toBeLessThanOrEqual(south.bottom);
			await page.keyboard.press('0');
			// Mounted, at the top of a jump, nothing painted leaves the top of the stage.
			await page.keyboard.press('f');
			await expect(host).toHaveAttribute('data-mount', /\S/);
			await page.keyboard.down('d');
			await expect(host).toHaveAttribute('data-mount-clip', 'walk');
			await page.keyboard.down('q');
			await expect(host).toHaveAttribute('data-attack-cell', /\d/);
			await expect(host).toHaveAttribute('data-mount-clip', 'walk');
			await page.keyboard.up('q');
			await page.keyboard.up('d');
			const top = (await frame()).top;
			await host.focus();
			const jumping = page.keyboard.press('Space');
			// A jump lasts under half a second: sample the height and the painted top together on every frame.
			const apex = await page.evaluate(
				() =>
					new Promise<{ height: number; top: number; mountClip: string }>((resolve) => {
						const stage = document.querySelector<HTMLElement>('.world-stage')!,
							canvas = document.querySelector<HTMLCanvasElement>('.world-actors')!;
						let best = { height: 0, top: Infinity, mountClip: '' };
						const started = performance.now();
						const frame = () => {
							const height = Number(stage.dataset.jump);
							if (height > best.height) {
								const pixels = canvas
									.getContext('2d')!
									.getImageData(0, 0, canvas.width, canvas.height).data;
								let top = Infinity;
								for (let y = 0; y < canvas.height && top === Infinity; y++)
									for (let x = 0; x < canvas.width; x++)
										if (pixels[(y * canvas.width + x) * 4 + 3] >= 200) {
											top = (y * canvas.getBoundingClientRect().height) / canvas.height;
											break;
										}
								best = { height, top, mountClip: stage.dataset.mountClip ?? '' };
							}
							if (performance.now() - started < 1200) requestAnimationFrame(frame);
							else resolve(best);
						};
						requestAnimationFrame(frame);
					})
			);
			await jumping;
			expect(apex.height).toBeGreaterThan(0.3);
			expect(apex.mountClip).toBe('walk~jump');
			expect(Number.isFinite(apex.top)).toBe(true);
			expect(apex.top).toBeGreaterThanOrEqual(top);
			await page.keyboard.press('f');
		});
});
