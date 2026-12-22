import { expect, test, type Locator, type Page } from '@playwright/test';
import { inspectStage, openAccount, openStudio } from './immersive-helpers.ts';

test('native dialogs keep their controls reachable as content grows and shrinks', async ({
	page,
	context
}, info) => {
	await context.route('https://*.pixellab.ai/**', (route) => route.abort());
	await page.addInitScript(() => localStorage.setItem('pixeldoll.agentKey', 'off'));
	const dev = info.config.projects.find(({ name }) => name === 'browser-selftests')!.use.baseURL!;
	await openStudio(page, dev);
	const geometry = async (dialog: Locator, body: string, targets: string[]) => {
		await expect(dialog).toBeVisible();
		const positions = await dialog.evaluate(
			(element, { body, targets }) => {
				const tops = () =>
					targets.map((selector) => element.querySelector(selector)!.getBoundingClientRect().top);
				const before = tops();
				const block = document.createElement('div');
				block.style.cssText = 'height: 144px; flex: none';
				block.setAttribute('aria-hidden', 'true');
				element.querySelector(body)!.prepend(block);
				const expanded = tops();
				block.remove();
				return { before, expanded, restored: tops() };
			},
			{ body, targets }
		);
		expect(positions.expanded).toEqual(positions.before);
		expect(positions.restored).toEqual(positions.before);
	};

	await page.evaluate(async () => {
		const path = '/src/studio/report.svelte.ts';
		const { reportProblem } = await import(path);
		reportProblem({ area: 'Layout fixture', error: new Error('Test report') });
	});
	const report = page.locator('dialog.report-dialog[open]');
	await geometry(report, '.sheet-body', ['.sheet-title', '.sheet-foot']);
	const desktop = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 568 });
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: {
				writeText: () => Promise.reject(new DOMException('Clipboard denied', 'NotAllowedError'))
			}
		});
	});
	const copy = report.getByRole('button', { name: 'Copy report', exact: true });
	const beforeCopy = await copy.boundingBox();
	await copy.click();
	const warning = report.getByRole('alert');
	await expect(warning).toBeInViewport();
	expect(await warning.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
		true
	);
	expect(await copy.boundingBox()).toEqual(beforeCopy);
	await report.getByRole('button', { name: 'Close', exact: true }).click();
	await page.setViewportSize(desktop);

	await page.evaluate(async () => {
		const path = '/src/lib/pwa.ts';
		const { requestInstallHelp } = await import(path);
		requestInstallHelp();
	});
	const install = page.locator('dialog.pwa-dialog[open]');
	await geometry(install, '.sheet-body', ['.sheet-title']);
	await install.getByRole('button', { name: 'Close', exact: true }).click();

	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	await page.getByRole('button', { name: 'Library', exact: true }).click();
	await page.getByRole('button', { name: 'Delete local work…', exact: true }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Delete all local work?' });
	const cancel = confirm.getByRole('button', { name: 'Cancel', exact: true });
	await expect(cancel).toBeFocused();
	await geometry(confirm, '.confirm-body', ['.confirm-actions']);
	await page.setViewportSize({ width: 390, height: 844 });
	await geometry(confirm, '.confirm-body', ['.confirm-actions']);
	await page.setViewportSize({ width: 844, height: 390 });
	await cancel.scrollIntoViewIfNeeded();
	await expect(cancel).toBeInViewport();
	await page.keyboard.press('Escape');
	await expect(confirm).toHaveCount(0);
});

async function backdrop(dialog: Locator) {
	return dialog.evaluate((element) => {
		const { left, top, width, height } = element.getBoundingClientRect();
		if (top > 0) return { x: left + width / 2, y: top / 2 };
		if (left > 0) return { x: left / 2, y: top + height / 2 };
		return null; // A full-screen window has no backdrop to activate.
	});
}

async function center(element: Locator) {
	const bounds = await element.boundingBox();
	expect(bounds).not.toBeNull();
	return { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 };
}

async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y, { steps: 4 });
	await page.mouse.up();
}

/** Opens Export from the bar, or from More when a narrow phone has moved it there. */
async function openExport(page: Page) {
	const direct = page.getByRole('button', { name: 'Export', exact: true });
	if (await direct.isVisible()) {
		await direct.click();
		return;
	}
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.locator('#experience-options')
		.getByRole('button', { name: /^Export/ })
		.click();
}

// Exercise a mouse and both touch layouts (bottom sheet and landscape drawer).
for (const [width, height, touch] of [
	[1440, 900, false],
	[390, 844, true],
	[844, 390, true]
] as const) {
	test.describe(`intentional dialog dismissal ${width}x${height}`, () => {
		test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

		test('content drags preserve multiple windows and intentional backdrop activation closes them', async ({
			page,
			context
		}) => {
			const requests: string[] = [];
			await context.route('https://*.pixellab.ai/**', async (route) => {
				requests.push(route.request().method());
				await route.abort();
			});
			await context.addInitScript(() => {
				localStorage.setItem('pixeldoll.agentKey', 'off');
				localStorage.setItem(
					'pixeldoll.tips',
					'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
				);
				localStorage.setItem('pixeldoll.visited', '1');
			});
			const session = touch ? await context.newCDPSession(page) : null;
			async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
				if (session) {
					await session.send('Input.dispatchTouchEvent', {
						type: 'touchStart',
						touchPoints: [from]
					});
					await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
					await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
				} else {
					await mouseDrag(page, from, to);
				}
			}
			const cases: {
				name: string;
				open: () => Promise<unknown>;
				field?: string;
				surface?: string;
				close: string;
				afterClose?: () => Promise<unknown>;
			}[] = [
				{
					name: 'Connect PixelLab',
					open: () => openAccount(page),
					field: 'Paste your Secret API key',
					close: 'Close'
				},
				{
					name: 'Import from file',
					open: async () => {
						const importButton = page.getByRole('button', {
							name: 'Import character',
							exact: true
						});
						// Closing Import returns to the creation screen. Reopen directly from there.
						if (!(await importButton.isVisible())) {
							await page.locator('.project-btn').click();
							await page
								.locator('#project-menu')
								.getByRole('button', { name: 'New character', exact: true })
								.click();
						}
						await importButton.click();
						await page.getByRole('menuitem', { name: 'From file…', exact: true }).click();
					},
					close: 'Close',
					afterClose: () =>
						page
							.locator('.experience-header')
							.getByRole('button', { name: /^Back to / })
							.click()
				},
				{
					name: 'Export',
					open: () => openExport(page),
					close: 'Close'
				},
				{
					name: 'View frames',
					open: () => inspectStage(page),
					surface: '.inspection-stage canvas',
					close: 'Close'
				}
			];
			for (const entry of cases) {
				await test.step(entry.name, async () => {
					// Navigation resets native touch-scroll momentum before exercising the next window's tap.
					await openStudio(page, '/');
					await entry.open();
					const dialog = page.getByRole('dialog', { name: entry.name, exact: true });
					await expect(dialog).toBeVisible();
					const outside = await backdrop(dialog);
					if (outside) {
						if (touch) await page.touchscreen.tap(outside.x, outside.y);
						else await page.mouse.click(outside.x, outside.y);
						await expect(dialog).toHaveCount(0);
						await entry.open();
						await expect(dialog).toBeVisible();
					}
					const field = entry.field
						? dialog.getByRole('textbox', { name: entry.field, exact: true })
						: null;
					if (field) await field.fill('unsaved dialog drag regression');
					const inside = await center(
						field ?? dialog.locator(entry.surface ?? '.sheet-title').first()
					);
					// Full-screen forms have only content; exercise selection across their content surface.
					const release = (await backdrop(dialog)) ?? { x: 5, y: 5 };
					await drag(inside, release);
					await expect(
						dialog,
						'releasing a content drag on the backdrop must preserve the window'
					).toBeVisible();
					if (field) await expect(field).toHaveValue('unsaved dialog drag regression');
					await drag(release, inside);
					await expect(
						dialog,
						'a backdrop press released inside must preserve the window'
					).toBeVisible();
					if (!touch && outside) {
						await drag(outside, { x: outside.x + 30, y: outside.y });
						await expect(dialog, 'dragging across the backdrop is not a click').toBeVisible();
					}
					await page
						.getByRole('dialog', { name: entry.name, exact: true })
						.getByRole('button', { name: entry.close, exact: true })
						.click();
					await expect(dialog).toHaveCount(0);
					await entry.afterClose?.();
				});
			}
			await openAccount(page);
			await expect(
				page.getByRole('dialog', { name: 'Connect PixelLab', exact: true })
			).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(page.locator('dialog[open]')).toHaveCount(0);
			await session?.detach();
			expect(requests, 'dialog interactions must never submit PixelLab requests').toEqual([]);
		});
	});
}

test('intentional dialog dismissal respects nested API popovers and bare dialog space', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem('pixeldoll.developerMode', '1');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/');
	await openAccount(page);
	const dialog = page.getByRole('dialog', { name: 'Connect PixelLab', exact: true });
	const input = dialog.getByRole('textbox', { name: 'Paste your Secret API key', exact: true });
	await input.fill('unsaved nested dialog regression');
	const outside = await dialog.evaluate((element) => ({
		x: 1,
		y: element.getBoundingClientRect().top + element.clientHeight / 2
	}));
	await dialog.getByRole('button', { name: 'Inspect API calls', exact: true }).click();
	const peek = dialog.locator('[popover]:popover-open');
	await expect(peek).toHaveAttribute('data-positioned', '');
	expect(
		await dialog.evaluate(
			(element, { x, y }) => document.elementFromPoint(x, y) === element,
			outside
		)
	).toBe(true);
	await mouseDrag(page, await center(peek.locator('.peek-head')), outside);
	await expect(dialog).toBeVisible();
	await expect(input).toHaveValue('unsaved nested dialog regression');
	await expect(peek).toBeVisible();
	await page.mouse.click(outside.x, outside.y);
	await expect(peek).toHaveCount(0);
	await expect(dialog).toBeVisible();

	// A dialog's own margin/padding can be the event target without being the backdrop.
	const bare = await dialog.evaluate((element) => {
		const gap = document.createElement('div');
		gap.style.cssText = 'height:20px;flex:none;pointer-events:none';
		element.append(gap);
		const { x, y, width, height } = gap.getBoundingClientRect();
		return { x: x + width / 2, y: y + height / 2 };
	});
	await page.mouse.click(bare.x, bare.y);
	await expect(dialog).toBeVisible();
	await mouseDrag(page, bare, outside);
	await expect(dialog).toBeVisible();
	await page.mouse.click(outside.x, outside.y);
	await expect(dialog).toHaveCount(0);
});

test('intentional dialog dismissal preserves native Share popovers during content drags', async ({
	page,
	context
}) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await openStudio(page, '/');
	const trigger = page.getByRole('button', { name: 'Share character', exact: true });
	await trigger.click();
	const share = page.getByRole('dialog', { name: 'Share character preview', exact: true });
	await expect(share).toHaveAttribute('data-positioned', '');
	await share.getByRole('combobox', { name: 'Size', exact: true }).selectOption('4');
	const outside = { x: 5, y: 450 };
	await mouseDrag(
		page,
		await center(share.getByRole('img', { name: 'Selected artwork preview', exact: true })),
		outside
	);
	await expect(share).toBeVisible();
	await expect(share.getByRole('combobox', { name: 'Size', exact: true })).toHaveValue('4');
	await page.mouse.click(outside.x, outside.y);
	await expect(share).toBeHidden();
	await trigger.click();
	await expect(share).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(share).toBeHidden();
});
