import { expect, type APIResponse, type Locator, type Page } from '@playwright/test';
import {
	layout,
	PREVIEW_EXTRA,
	previewPlaybackHeight
} from '../../src/studio/experience/geometry.ts';
import { TIP_IDS } from '../../src/studio/tips/ids.ts';

/** Bundled demos listed before the user's characters: the Adventurer, then the Griffin it rides. */
export const DEMO_COUNT = 2;

/** Serve the Adventurer demo changed by `edit`. */
export async function editDemoFixture(
	target: Pick<Page, 'route'>,
	edit: (fixture: Awaited<ReturnType<APIResponse['json']>>) => void
) {
	await target.route('**/fixtures/s2/fixture.json*', async (route) => {
		const response = await route.fetch();
		const fixture = await response.json();
		edit(fixture);
		await route.fulfill({ response, json: fixture });
	});
}

export const playbackPicker = (page: Page) =>
	page
		.getByRole('toolbar', { name: 'Preview controls', exact: true })
		.getByRole('button', { name: /^Move:/ });

export async function openPlaybackPicker(page: Page) {
	await playbackPicker(page).click();
	const menu = page.getByRole('menu', { name: 'Move', exact: true });
	await expect(menu).toBeVisible();
	return menu;
}

export async function selectPlaybackClip(page: Page, key: string) {
	const menu = await openPlaybackPicker(page);
	await menu
		.getByRole('menuitemradio')
		.and(menu.locator(`[value="${key}"]`))
		.click();
}

/** A disabled control looks the same hovered as at rest and shows the not-allowed cursor. */
export async function noDisabledHover(page: Page, locator: Locator) {
	const surface = () =>
		locator.evaluate((element) => {
			const style = getComputedStyle(element);
			return {
				background: style.backgroundColor,
				border: style.borderColor,
				color: style.color,
				cursor: style.cursor
			};
		});
	await page.mouse.move(0, 0);
	const resting = await surface();
	await locator.hover();
	expect(await surface()).toEqual(resting);
	expect(resting.cursor).toBe('not-allowed');
}

/** Enter through Characters and bring Head to the top of the Wardrobe list. */
export async function enterStudio(page: Page) {
	// First load opens IndexedDB and fixtures; under a busy full suite this can exceed the default 5s.
	await expect(page.locator('.customize-action, .experience-stage')).toBeVisible({
		timeout: 20_000
	});
	const customize = page.locator('.customize-action');
	if (await customize.count()) await customize.click();
	await expect(page.locator('.experience-stage')).toBeVisible();
	await equipmentGroup(page, 'Head');
}

/** Marks every tip done unless the test set tips itself: tips sit over controls that unrelated tests press. */
export async function skipTips(target: Pick<Page, 'addInitScript'>) {
	await target.addInitScript(
		(done) => {
			try {
				if (localStorage.getItem('pixeldoll.tips') === null)
					localStorage.setItem('pixeldoll.tips', done);
			} catch {
				/* Opaque initial pages have no storage. */
			}
		},
		JSON.stringify([...TIP_IDS].sort())
	);
}

export async function openStudio(page: Page, url: string, options?: Parameters<Page['goto']>[1]) {
	await skipTips(page);
	const response = await page.goto(url, options);
	await enterStudio(page);
	return response;
}

/** The middle of a control, to compare or press later: a locator click would follow a control that moved. */
export async function pointOf(locator: Locator) {
	// A window's opening animation still scales it.
	await locator.evaluate((element) =>
		Promise.all(
			(element.closest('dialog')?.getAnimations() ?? []).map((animation) => animation.finished)
		)
	);
	const box = (await locator.boundingBox())!;
	return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

/** The text of the control that a press at `point` reaches now, or null where nothing answers it. */
export const controlAt = (page: Page, point: { x: number; y: number }) =>
	page.evaluate(({ x, y }) => {
		const control = document.elementFromPoint(x, y)?.closest('button, a, summary, label');
		return control && (control.getAttribute('aria-label') ?? control.textContent!.trim());
	}, point);

/** Whether a press on a button would reach it in the frame it first appears, read inside the page. Await this before
 *  the change that brings the button, then read `answers`. */
export const watchArrival = (page: Page, name: string) =>
	page.evaluateHandle((name) => {
		const answers = new Promise<boolean>((resolve) => {
			const watch = new MutationObserver(() => {
				const button = [...document.querySelectorAll('dialog[open] button')].find((button) =>
					(button.getAttribute('aria-label') ?? button.textContent!).includes(name)
				);
				if (!button) return;
				watch.disconnect();
				requestAnimationFrame(() => {
					const { x, y, width, height } = button.getBoundingClientRect();
					const reached = document.elementFromPoint(x + width / 2, y + height / 2);
					resolve(button.contains(reached));
				});
			});
			watch.observe(document.body, { childList: true, subtree: true });
		});
		return { answers };
	}, name);

export async function reloadStudio(page: Page, options?: Parameters<Page['reload']>[0]) {
	const response = await page.reload(options);
	await enterStudio(page);
	return response;
}

export async function equipmentMode(
	page: Page,
	name: 'Wardrobe' | 'Colors' | 'Outfits' | 'States' | 'Moves'
) {
	const inspect = page.getByRole('dialog', { name: 'View frames', exact: true });
	if (await inspect.count())
		await inspect.getByRole('button', { name: 'Close', exact: true }).click();
	await page
		.getByRole('tablist', { name: 'Customization panels', exact: true })
		.getByRole('tab', { name, exact: true })
		.click();
}

/** A transient disappearance during a toggle would be invisible to a final-state assertion. */
export async function checkPickerHover(trigger: Locator, panel: Locator, mark: string) {
	const page = trigger.page();
	const stage = page.locator('#world-stage');
	await trigger.hover();
	await expect(stage).toHaveAttribute('data-gear-mark', mark);
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');
	const observe = await stage.evaluateHandle((node) => {
		let changed = false;
		const observer = new MutationObserver(() => (changed = true));
		observer.observe(node, { attributeFilter: ['data-gear-mark'] });
		return () => {
			observer.disconnect();
			return changed;
		};
	});
	await trigger.click();
	await expect(panel).toBeVisible();
	await trigger.click();
	await expect(panel).toBeHidden();
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');
	await expect(stage).toHaveAttribute('data-gear-mark', mark);
	expect(await observe.evaluate((stop) => stop())).toBe(false);
	await observe.dispose();
	// Escape over the very same trigger hands the marker back to the mouse, too.
	await trigger.click();
	await expect(panel).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');
	await expect(stage).toHaveAttribute('data-gear-mark', mark);
	await page.mouse.move(1, 1);
	await expect(stage).not.toHaveAttribute('data-gear-mark');
}

/** Wardrobe is one list of every category; the slot rail brings a category's section to the top. */
export async function equipmentGroup(page: Page, name: string) {
	await equipmentMode(page, 'Wardrobe');
	await page
		.getByRole('navigation', { name: 'Equipment slots', exact: true })
		.getByRole('button', { name: new RegExp(`^${name}\\b`) })
		.click();
	await expect(section(page, name)).toBeInViewport();
	// The rail scrolls smoothly (Equipped sits above the first slot, so even Head moves): wait until the list rests.
	let last = Number.NaN;
	await expect
		.poll(
			async () => {
				const top = await section(page, name).evaluate(
					(element) => element.closest('.section-list')!.scrollTop
				);
				const rests = top === last;
				last = top;
				return rests;
			},
			{ intervals: [100, 150] }
		) // Keep sampling through the transition instead of backing off to a second.
		.toBe(true);
}

/** A category's section in the Wardrobe list. */
export const section = (page: Page, name: string) =>
	page.getByRole('region', { name, exact: true });

export async function newItem(page: Page, group = 'Head') {
	await equipmentGroup(page, group);
	const category = section(page, group);
	await category.getByRole('button', { name: group, exact: true }).hover();
	await category
		.getByRole('button', { name: `New ${group.toLowerCase()} item`, exact: true })
		.first()
		.click();
}

export async function selectedItemDetails(page: Page) {
	const existing = page.locator('dialog.item-detail[open]');
	if (await existing.count()) return existing;
	await equipmentMode(page, 'Wardrobe');
	// The list shows every category, so the selected item's tile is already in it; its ⋮ menu opens the details.
	const more = page.locator(
		'.equipment-scroll .tile-wrap:has(.item-tile[data-selected]) .tile-more'
	);
	await more.scrollIntoViewIfNeeded();
	await more.click();
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const dialog = page.locator('dialog.item-detail[open]');
	await expect(dialog).toBeVisible();
	return dialog;
}

/** Open one of the Item sheet's disclosure sections, such as Quality or Outfit. */
export async function openItemSection(dialog: Locator, name: string) {
	const summary = dialog.locator('summary').filter({ hasText: name }).first();
	// `xpath=..` takes the summary's own details: a has: filter would look for the named summary inside each candidate,
	// where a chained dialog locator never matches.
	const section = summary.locator('xpath=..');
	if (!(await section.evaluate((element) => (element as HTMLDetailsElement).open)))
		await summary.click();
	await expect(section).toHaveAttribute('open', '');
	return section;
}

/** From an open move or State ⋮ menu, its View and edit window's tool: frame tools (Fix frames, Redraw, Create State
 *  from) under Frames & quality, Generate items under Items. */
export async function openClipTool(page: Page, tool: RegExp) {
	await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	const window = page.locator('dialog.clip-window[open]');
	await expect(window).toBeVisible();
	await openItemSection(window, /Generate items/.test(tool.source) ? 'Items' : 'Frames & quality');
	await window.getByRole('button', { name: tool }).click();
	return window;
}

/** From the open header character picker, one of the open character's own ⋮ actions (Rename, Make copy with new
 *  look...): the picker lists each character with the same menu as the character list. */
export async function currentCharacterAction(page: Page, action: string | RegExp) {
	const menu = page.locator('#project-menu');
	const name = (await menu
		.getByRole('menuitemradio', { checked: true })
		.getAttribute('aria-label'))!;
	await menu.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
	await page
		.getByRole('menu', { name: `Actions for ${name}`, exact: true })
		.getByRole('menuitem', { name: action })
		.click();
}

export async function pickItem(page: Page, name: string) {
	await equipmentMode(page, 'Wardrobe');
	const item = page.locator('.equipment-scroll .item-tile').getByText(name, { exact: true });
	await item.scrollIntoViewIfNeeded();
	// Tapping a worn tile takes the item off, so tap it again to leave it worn and selected
	const worn = await page
		.locator('.equipment-scroll .item-tile[aria-pressed="true"]')
		.filter({ has: page.getByText(name, { exact: true }) })
		.count();
	await item.click();
	if (worn) await item.click();
}

/** Preview with its panel open, as the app lays it out (state.svelte.ts experienceLayout). */
export function previewLayout(width: number, height: number) {
	const place = (playbackHeight: number) =>
		layout(width, height, 'studio', playbackHeight, true, 'right', true, PREVIEW_EXTRA);
	return place(previewPlaybackHeight(place(0)));
}

/** Open Inspect from the playback bar, or from More where a narrow stage moves it (geometry.ts compactPlayback). */
export async function openInspect(page: Page) {
	const bar = page
		.getByRole('toolbar', { name: 'Preview controls', exact: true })
		.getByRole('button', { name: 'View frames', exact: true });
	if (await bar.isVisible()) return bar.click();
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', { name: 'View frames', exact: true })
		.click();
}

export async function inspectStage(page: Page) {
	if (await page.getByRole('dialog', { name: 'View frames', exact: true }).count()) return;
	await openInspect(page);
	await expect(page.locator('.inspection-stage .stage')).toBeVisible();
}

export async function openAccount(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', {
			name: /^(Connect PixelLab…$|Reconnect PixelLab…$|PixelLab usage\b)/
		})
		.click();
}

/** A creation screen's panel (New state): a region named by the flow's title in the top bar. */
export const creationPanel = (page: Page, title = 'New state') =>
	page.getByRole('region', { name: title, exact: true });
