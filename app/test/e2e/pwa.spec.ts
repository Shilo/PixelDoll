import { test, expect, type Page, type Locator } from '@playwright/test';
import { pixifulVersion, pixifulVersionDetails } from 'pixiful/version';
import { controlAt, enterStudio, equipmentMode, pointOf } from './immersive-helpers.ts';
import { pwaServer, testRelease, type TestRelease } from './pwa-test-server.ts';

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		localStorage.setItem('pixeldoll.agentKey', 'off');
		localStorage.setItem(
			'pixeldoll.tips',
			'["add-item","add-move","add-state","customize","export","gear","generate-items","new-character","pixellab"]'
		);
		localStorage.setItem('pixeldoll.visited', '1');
	});
	await context.route('https://*.pixellab.ai/**', (route) => route.abort());
});

/** Messages the controlling worker, which wakes it. While an update activates, that worker is the outgoing one: Chromium
 * stops it as soon as it is idle, but a message that restarts it clears that request, and with DevTools attached (as
 * Playwright is) it never reports idle again, so activation waits minutes. After an update, await the reloaded document
 * (expectLoadedBuild) before asking. */
async function controllerBuild(page: Page) {
	return page.evaluate(async () => {
		const worker = navigator.serviceWorker.controller;
		if (!worker) return null;
		return new Promise<string | null>((resolve) => {
			const channel = new MessageChannel();
			const timer = setTimeout(() => {
				channel.port1.close();
				resolve(null);
			}, 3_000);
			channel.port1.onmessage = (event) => {
				clearTimeout(timer);
				channel.port1.close();
				resolve(event.data.build);
			};
			worker.postMessage({ type: 'GET_RELEASE' }, [channel.port2]);
		});
	});
}

async function openInstalled(page: Page, url: string, release: TestRelease) {
	await page.goto(url);
	await expect(page.locator('.customize-action')).toBeVisible({ timeout: 20_000 });
	await expect
		.poll(() =>
			page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)
		)
		.toBe('activated');
	await page.reload();
	await expect(page.locator('.customize-action')).toBeVisible();
	await expect.poll(() => controllerBuild(page)).toBe(release.release.build);
	await expectLoadedBuild(page, release);
}

async function expectLoadedBuild(page: Page, release: TestRelease) {
	await expect(page.locator('script[type="module"]').first()).toHaveAttribute(
		'src',
		new RegExp(release.release.build)
	);
}

async function openUpdatedApp(page: Page, button: Locator) {
	const context = page.context();
	const existing = context.pages();
	const newTab = () => context.pages().find((tab) => !existing.includes(tab));
	const link = page.getByRole('link', { name: 'Open updated app', exact: true });
	await button.click();
	await expect
		.poll(async () => !!newTab() || (await link.isVisible()), { timeout: 30_000 })
		.toBe(true);
	if (await link.isVisible()) {
		const opened = context.waitForEvent('page');
		await link.click();
		return opened;
	}
	return newTab()!;
}

async function discover(page: Page, release: TestRelease) {
	// These cases exercise updates after the user starts using the app. Fresh-load automation has its own suite.
	await page.keyboard.press('Shift');
	// Wake the production automatic checker rather than importing a test-only API or sleeping for its interval.
	await page.bringToFront();
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	const action = page
		.getByRole('button', {
			name: new RegExp(`^Update to v${release.release.version.replaceAll('.', '\\.')}`)
		})
		.first();
	await expect(action).toBeVisible({ timeout: 20_000 });
	await expect(action).toBeEnabled({ timeout: 20_000 });
	await expect
		.poll(
			() =>
				page.evaluate(async () => {
					const registration = await navigator.serviceWorker.getRegistration();
					const worker = registration?.waiting ?? registration?.active;
					if (!worker) return null;
					return new Promise<string | null>((resolve) => {
						const channel = new MessageChannel();
						const timer = setTimeout(() => {
							channel.port1.close();
							resolve(null);
						}, 3_000);
						channel.port1.onmessage = (event) => {
							clearTimeout(timer);
							channel.port1.close();
							resolve(event.data.build);
						};
						worker.postMessage({ type: 'GET_RELEASE' }, [channel.port2]);
					});
				}),
			{ timeout: 20_000 }
		)
		.toBe(release.release.build);
	return action;
}

test('startup renders Characters, Customize and New character during a stalled ledger read', async ({
	page,
	context
}) => {
	const release = await testRelease('startup-ledger', '9.8.1'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() => {
			const original = IDBObjectStore.prototype.getAll;
			IDBObjectStore.prototype.getAll = function (query, count) {
				const result = original.call(this, query, count);
				if (this.name === 'jobs') {
					IDBObjectStore.prototype.getAll = original;
					const transaction = this.transaction;
					Object.defineProperty(transaction, 'oncomplete', {
						set: (complete: (event: Event) => void) => {
							transaction.addEventListener('complete', (event) => {
								document.documentElement.dataset.ledgerRead = 'paused';
								addEventListener('resume-ledger-read', () => complete.call(transaction, event), {
									once: true
								});
							});
						}
					});
				}
				return result;
			};
		});
		const startup = page.locator('#startup-message');
		const heading = (name: string) => page.getByRole('heading', { name, exact: true });
		const paused = async () => {
			await expect(page.locator('html')).toHaveAttribute('data-ledger-read', 'paused');
			await expect(startup).toBeHidden();
		};
		const resume = () => page.evaluate(() => dispatchEvent(new Event('resume-ledger-read')));
		const customize = page.locator('.customize-action');
		const loading = page.locator('.world-loading').filter({ hasText: 'Loading…' });

		await page.goto(server.url);
		await paused();
		await expect(heading('Characters')).toBeVisible();
		await expect(loading).toBeVisible();
		await expect(customize).toHaveCount(0);
		await resume();
		await customize.click();
		await expect(heading('Adventurer')).toBeAttached();
		await expect(startup).toHaveCount(0);

		// A refresh keeps this tab in Customize although another tab last used Characters.
		await page.evaluate(() =>
			localStorage.setItem('pixeldoll.studio.destination', JSON.stringify({ project: '' }))
		);
		await page.reload();
		await paused();
		await expect(heading('Characters')).toHaveCount(0);
		await expect(loading).toBeVisible();
		await resume();
		await expect(heading('Adventurer')).toBeAttached();
		await expect(page.getByRole('toolbar', { name: 'Preview controls' })).toBeVisible();
		await page.locator('.header-back').click();
		await expect(heading('Characters')).toBeVisible();
		await page.getByRole('button', { name: 'New character', exact: true }).click();
		const creator = page.getByRole('region', { name: 'New character', exact: true });
		const characterName = creator.getByRole('textbox', {
			name: 'Character name (optional)',
			exact: true
		});
		const leaveCreator = page.getByRole('button', { name: /^Back to / });
		await characterName.fill('Unfinished hero');

		await page.reload();
		await paused();
		await expect(creator).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		await resume();
		// Text typed before the page went away comes back, until the person clears or discards it.
		await expect(characterName).toHaveValue('Unfinished hero');
		await characterName.clear();
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem('pixeldoll.studio.creatorDraft')))
			.toBeNull();
		await leaveCreator.click();
		await expect(creator).toHaveCount(0);
		await expect(heading('Characters')).toBeVisible();

		// New character closed over a Customize that is still loading stays closed.
		await page.evaluate(() => {
			history.replaceState(null, '');
			localStorage.setItem(
				'pixeldoll.studio.destination',
				JSON.stringify({ project: 'fixture:s2', creator: '' })
			);
		});
		await page.reload();
		await paused();
		await leaveCreator.click();
		await expect(creator).toHaveCount(0);
		await page.reload();
		await paused();
		await expect(creator).toHaveCount(0);
		await resume();
		await expect(heading('Adventurer')).toBeAttached();
		await page.locator('.header-back').click();

		// A new tab opens where PixelDoll was last used, with Characters behind it.
		await customize.click();
		await expect(heading('Adventurer')).toBeAttached();
		const launched = await context.newPage();
		await launched.goto(server.url);
		await expect(launched.getByRole('toolbar', { name: 'Preview controls' })).toBeVisible();
		await launched.locator('.header-back').click();
		await expect(launched.locator('.customize-action')).toBeEnabled();
		await launched.close();

		// Back while saved work opens stays on Characters once it has opened.
		await page.reload();
		await paused();
		await page.locator('.header-back').click();
		await expect(heading('Characters')).toBeVisible();
		// It counts at once: a refresh before saved work opens does not return to Customize.
		await expect.poll(() => page.evaluate(() => history.state?.projectId)).toBe('');
		await page.reload();
		await paused();
		await expect(heading('Characters')).toBeVisible();
		await resume();
		await expect(customize).toBeEnabled();
		await expect(heading('Characters')).toBeVisible();

		// A character that no longer exists gives way to Characters, for later launches too. A long wait offers Reload.
		await page.evaluate(() => {
			history.replaceState(null, '');
			localStorage.setItem(
				'pixeldoll.studio.destination',
				JSON.stringify({ project: 'rig-removed' })
			);
		});
		await page.reload();
		await paused();
		// A window with room for only the panel must not cover it.
		await page.setViewportSize({ width: 320, height: 300 });
		await page.getByRole('button', { name: 'Reload', exact: true }).click({ timeout: 15_000 });
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(page.locator('.world-loading.slow')).toHaveCount(0);
		await paused();
		await resume();
		await expect(heading('Characters')).toBeVisible();
		await expect(customize).toBeEnabled();
		expect(
			await page.evaluate(() => localStorage.getItem('pixeldoll.studio.destination'))
		).not.toContain('rig-removed');
	} finally {
		await server.close();
	}
});

test('a startup module that fails to load reports it and offers Reload, and no JavaScript describes PixelDoll', async ({
	browser,
	page
}) => {
	const release = await testRelease('startup-module', '9.8.2'),
		server = await pwaServer(release);
	try {
		// Routes see these requests because a failed first visit never registers the offline worker.
		const startupModule = /\/assets\/[^/]*startup-update-[^/]*\.js$/;
		await page.route(startupModule, (route) => route.abort('aborted'));
		let documents = 0;
		page.on('request', (request) => {
			if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
		});
		await page.goto(server.url);
		const startup = page.locator('#startup-message');
		await expect(startup.getByRole('alert')).toHaveText(
			'PixelDoll could not finish loading. Check your connection, then reload.',
			{ timeout: 20_000 }
		);
		await page.unroute(startupModule);
		await startup.getByRole('button', { name: 'Reload', exact: true }).click();
		await expect(page.locator('.customize-action')).toBeVisible({ timeout: 20_000 });
		expect(documents).toBe(2);

		const context = await browser.newContext({ javaScriptEnabled: false });
		try {
			const plain = await context.newPage();
			await plain.goto(server.url);
			// Well before the 10 seconds an ordinary start waits.
			await expect(plain.locator('noscript p')).toBeVisible({ timeout: 3_000 });
			await expect(plain.getByRole('link', { name: 'Privacy policy' })).toBeVisible();
			await expect(plain.getByText('Still opening PixelDoll.')).toBeHidden();
		} finally {
			await context.close();
		}
	} finally {
		await server.close();
	}
});

test('a revisioned retired update page cannot load from a retained release cache', async ({
	page
}) => {
	const release = await testRelease('retired-update', '9.8.2'),
		server = await pwaServer(release);
	try {
		await openInstalled(page, server.url, release);
		const retired = new URL('update.html?pd-build=old-recovery-release', server.url).href;
		await page.evaluate(
			async ({ scope, retired }) => {
				const cache = await caches.open(`pixeldoll-static:${scope}:old-recovery-release`);
				await cache.put(
					retired,
					new Response('Retired recovery screen', { headers: { 'content-type': 'text/html' } })
				);
			},
			{ scope: server.url, retired }
		);
		const status = await page.evaluate(async (url) => (await fetch(url)).status, retired);
		expect(status).toBe(404);
		const response = await page.goto(retired);
		expect(response?.status()).toBe(404);
		await expect(page.getByText('Retired recovery screen')).toHaveCount(0);
	} finally {
		await server.close();
	}
});

test('installed shell includes valid icons and works offline after a cold navigation, including lazy export', async ({
	page,
	context
}) => {
	const release = await testRelease('offline', '8.0.1'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() =>
			addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), {
				capture: true
			})
		);
		await openInstalled(page, server.url, release);
		const manifest = await page.evaluate(async () => {
			const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
			return (await (await fetch(link.href)).json()) as {
				name: string;
				display: string;
				icons: { src: string; sizes: string; purpose?: string }[];
			};
		});
		expect(manifest.name).toBe('PixelDoll');
		expect(manifest.display).toBe('standalone');
		expect(manifest.icons.some((icon) => icon.sizes === '192x192')).toBe(true);
		expect(manifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);
		expect(manifest.icons.some((icon) => icon.purpose?.includes('maskable'))).toBe(true);
		const cdp = await context.newCDPSession(page);
		try {
			await cdp.send('Page.enable');
			const parsed = await cdp.send('Page.getAppManifest');
			expect(parsed.errors).toEqual([]);
			expect(parsed.manifest.id).toBe(server.url);
			expect(parsed.manifest.startUrl).toBe(server.url);
			expect(parsed.manifest.scope).toBe(server.url);
		} finally {
			await cdp.detach();
		}
		for (const icon of manifest.icons) {
			const response = await page.request.get(new URL(icon.src, server.url).href);
			expect(response.ok()).toBe(true);
			if (icon.sizes === 'any') expect(await response.text()).toContain('<svg');
			else
				expect((await response.body()).subarray(0, 8)).toEqual(
					Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
				);
		}
		await page.getByRole('button', { name: 'Enter full screen', exact: true }).click();
		await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
		await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
		await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
		await page.addInitScript(() => localStorage.setItem('pixeldoll.theme', 'light'));
		await context.setOffline(true);
		await page.evaluate(() => {
			location.hash = '/selftest';
		});
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('light');
		await enterStudio(page);
		await page.getByRole('button', { name: 'Export', exact: true }).click();
		await expect(page.getByRole('dialog')).toContainText('Export');
		await expect(
			page.getByRole('dialog').getByRole('radio', { name: 'Unity', exact: true })
		).toBeVisible();
		await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Help…', exact: true }).click();
		await page
			.locator('#help-options')
			.getByRole('button', { name: 'Web app installation help…', exact: true })
			.click();
		await expect(
			page.getByRole('dialog', { name: 'Web app installation help', exact: true })
		).toContainText('The app is ready to open offline in English.');
		const cached = await page.evaluate(async () =>
			(
				await Promise.all(
					(await caches.keys()).map(async (key) =>
						(await (await caches.open(key)).keys()).map((request) => request.url)
					)
				)
			).flat()
		);
		expect(cached.length).toBeGreaterThan(20);
		expect(cached.every((url) => url.startsWith(locationOrigin(server.url)))).toBe(true);
		expect(cached.some((url) => /release\.json|pixellab\.ai|__dev/.test(url))).toBe(false);
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

test('an offline launch needs no optional languages and retains a language used online', async ({
	page,
	context
}) => {
	const release = await testRelease('offline-language', '8.0.2');
	const server = await pwaServer(release);
	try {
		await openInstalled(page, server.url, release);
		const optional = release.inventory.filter(({ locale }) => locale);
		expect(optional.map(({ locale }) => locale).sort()).toEqual([
			'de',
			'es',
			'fr',
			'id',
			'ja',
			'ko',
			'pt-BR',
			'tr',
			'zh-Hans'
		]);
		const deferred = release.inventory.filter((file) => file.optional);
		expect(deferred.filter((file) => !file.locale).map((file) => file.path)).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/audioPlayback-.*\.js$/),
				expect.stringMatching(/studio-ambient-.*\.flac$/)
			])
		);
		for (const file of deferred) expect(server.requests).not.toContain(server.scope + file.path);
		const customize = page.locator('.customize-action');
		// The label names the character once it loads.
		const english = 'Customize Adventurer';
		await expect(customize).toHaveText(english);
		await context.setOffline(true);
		await page.evaluate(() => localStorage.setItem('pixeldoll.locale', 'de'));
		await page.reload();
		await expect(customize).toHaveText(english);
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		expect(await page.evaluate(() => localStorage.getItem('pixeldoll.locale'))).toBe('de');
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Language', exact: true }).click();
		const languageMenu = page.getByRole('group', { name: 'Language', exact: true });
		await languageMenu.getByRole('button', { name: 'Français French', exact: true }).click();
		await expect(languageMenu.getByRole('status')).toHaveText(
			'Could not load that language. Reconnect and reload, then try again.'
		);
		expect(await page.evaluate(() => localStorage.getItem('pixeldoll.locale'))).toBe('de');
		await context.setOffline(false);
		const germanPath = optional.find((file) => file.locale === 'de')!.path;
		await expect
			.poll(() =>
				page.evaluate(
					async (path) => !!(await caches.match(new URL(path, location.href))),
					germanPath
				)
			)
			.toBe(true);
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		const german = 'Adventurer anpassen';
		await expect(customize).toHaveText(german);
		await page.getByRole('button', { name: 'Neue Figur', exact: true }).click();
		const creator = page.getByRole('region', { name: 'Neue Figur', exact: true });
		await page.getByRole('button', { name: /^Zurück zu / }).click();
		await expect(creator).toBeHidden();
		await context.setOffline(true);
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await expect(customize).toHaveText(german);
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

test('an uncontrolled first visit saves the detected language for this release and the next', async ({
	page,
	context
}) => {
	const first = await testRelease('locale-first', '8.0.1');
	const next = await testRelease('locale-next', '8.0.2');
	const server = await pwaServer(first);
	const held = server.hold('icons/pwa/icon-512.png');
	await context.addInitScript(() =>
		Object.defineProperty(navigator, 'languages', { value: ['de-DE'] })
	);
	const cached = (release: TestRelease) =>
		page.evaluate(
			async ({ build, path }) => {
				const cache = await caches.open(`pixeldoll-static:${location.href}:${build}`);
				return !!(await cache.match(new URL(path, location.href)));
			},
			{
				build: release.release.build,
				path: release.inventory.find((file) => file.locale === 'de')!.path
			}
		);
	try {
		await page.goto(server.url);
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
		await held.requested;
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const cache = await caches.open(`pixeldoll-meta:${location.href}`);
					const preference = await cache.match(new URL('.pwa-meta/language', location.href));
					return (await preference?.json())?.locale;
				})
			)
			.toBe('de');
		held.release();
		await expect.poll(() => cached(first)).toBe(true);
		await page.keyboard.press('Shift');
		server.deploy(next);
		await page.evaluate(() => dispatchEvent(new Event('online')));
		await expect.poll(() => cached(next)).toBe(true);
	} finally {
		await server.close();
	}
});

test('the offline status stays compact and leaves the character and controls visible', async ({
	page,
	context
}) => {
	const release = await testRelease('offline-banner', '8.0.2'),
		server = await pwaServer(release);
	const banner = page.getByRole('status').filter({ hasText: 'You’re offline.' });
	const checkLayout = async (obstacles: string) => {
		const layout = await banner.evaluate((status, obstacles) => {
			const box = status.getBoundingClientRect();
			const overlaps = [...document.querySelectorAll(obstacles)].filter((element) => {
				const other = element.getBoundingClientRect();
				return (
					other.width > 0 &&
					other.height > 0 &&
					box.left < other.right &&
					box.right > other.left &&
					box.top < other.bottom &&
					box.bottom > other.top
				);
			});
			return {
				height: box.height,
				inside:
					box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
				pointerEvents: getComputedStyle(status).pointerEvents,
				overlaps: overlaps.map((element) => element.className)
			};
		}, obstacles);
		expect(layout.height).toBeLessThan(64);
		expect(layout, JSON.stringify(page.viewportSize())).toMatchObject({
			inside: true,
			pointerEvents: 'none',
			overlaps: []
		});
	};
	try {
		await openInstalled(page, server.url, release);
		await expect(page.locator('.cast-character.chosen .sprite').first()).toBeVisible();
		await expect(banner).toHaveCount(0);
		await context.setOffline(true);
		await expect(banner).toHaveText('You’re offline. Edit and export locally.');
		for (const [width, height] of [
			[1440, 900],
			[1280, 600],
			[844, 390],
			[390, 844],
			[320, 568],
			[320, 541]
		]) {
			await page.setViewportSize({ width, height });
			await page.evaluate(
				() =>
					new Promise<void>((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
					)
			);
			await checkLayout(
				'.cast-character.chosen,.selected-caption button,.selected-caption span,.customize-action,.cast-library input,.toast'
			);
		}
		await page.setViewportSize({ width: 390, height: 844 });
		await enterStudio(page);
		await checkLayout('.equipment-rail,.experience-playback,.toast');
		await context.setOffline(false);
		await expect(banner).toHaveCount(0);
		// Back online, Export works again: from the header when it fits there, else from More options (the header's width
		// depends on the platform's font, so both happen at 390 px).
		const exportButton = page.getByRole('button', { name: 'Export', exact: true });
		if (await exportButton.isVisible()) await exportButton.click();
		else {
			await page.getByRole('button', { name: 'More options', exact: true }).click();
			await page.locator('#experience-options .mobile-export').click();
		}
		await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeVisible();
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

function locationOrigin(url: string) {
	return new URL(url).origin;
}

test('updates in an already-used tab require an explicit click, preserve its release files, and discover a subsequent release', async ({
	page,
	context
}) => {
	const a = await testRelease('a', '8.1.1'),
		b = await testRelease('b', '8.1.2'),
		c = await testRelease('c', '8.1.3');
	const server = await pwaServer(a);
	let other: Page | undefined;
	try {
		await openInstalled(page, server.url, a);
		other = await context.newPage();
		await other.goto(server.url);
		await expect(other.locator('.customize-action')).toBeVisible();
		await other.getByRole('button', { name: 'New character', exact: true }).first().click();
		const prompt = other
			.getByRole('region', { name: 'New character', exact: true })
			.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		await prompt.fill('Do not discard this unfinished form');
		await page.evaluate(() => {
			document.documentElement.dataset.pwaDocument = 'A';
		});
		server.deploy(b);
		const update = await discover(page, b);
		const blockedUpdate = await discover(other, b);
		await blockedUpdate.click();
		const paused = other.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(paused).toContainText('Finish and close the open panel before updating.');
		await paused.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(prompt).toHaveValue('Do not discard this unfinished form');
		expect(await page.evaluate(() => document.documentElement.dataset.pwaDocument)).toBe('A');
		expect(await controllerBuild(page)).toBe(a.release.build);
		await expect(other.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		await page.bringToFront();
		await update.click();
		await expectLoadedBuild(page, b);
		await expect.poll(() => controllerBuild(page)).toBe(b.release.build);
		await expect(page.locator('.customize-action')).toBeVisible();
		await expect(prompt).toHaveValue('Do not discard this unfinished form');
		// The other tab now has B's worker but must retain A's exact public and lazy code bytes.
		await expect.poll(() => controllerBuild(other!)).toBe(b.release.build);
		const cdp = await context.newCDPSession(page);
		const versions = new Map<
			string,
			{ scriptURL: string; status: string; runningStatus: string }
		>();
		const lifecycle: string[] = [];
		cdp.on('ServiceWorker.workerVersionUpdated', (event) => {
			for (const version of event.versions) {
				versions.set(version.versionId, version);
				if (version.scriptURL === server.url + 'sw.js' && version.status === 'activated')
					lifecycle.push(version.runningStatus);
			}
		});
		await cdp.send('ServiceWorker.enable');
		const activeVersion = () =>
			[...versions].find(
				([, version]) =>
					version.scriptURL === server.url + 'sw.js' && version.status === 'activated'
			)?.[0];
		await expect.poll(activeVersion).toBeTruthy();
		// Go offline before stopping the worker. setOffline waits for every worker Playwright tracks, and one that is still
		// stopping never answers: stopping first hung CI to the test timeout, and a scratch loop hung in 6 of 6 runs.
		await context.setOffline(true);
		lifecycle.length = 0;
		await cdp.send('ServiceWorker.stopWorker', { versionId: activeVersion()! });
		// Existing pages can immediately wake the worker again. Observe the transition rather than requiring it to stay idle.
		await expect.poll(() => lifecycle.includes('stopped')).toBe(true);
		const oldPaths = ['assets/', 'fixtures/', 'worlds/'].flatMap((prefix) =>
			a.inventory.filter((file) => file.path.startsWith(prefix)).slice(0, 2)
		);
		expect(oldPaths).toHaveLength(6);
		for (const file of oldPaths) {
			const hash = await other.evaluate(async (url) => {
				const response = await fetch(url);
				if (!response.ok) return `HTTP ${response.status}`;
				return [
					...new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()))
				]
					.map((byte) => byte.toString(16).padStart(2, '0'))
					.join('');
			}, new URL(file.path, server.url).href);
			expect(hash).toBe(file.hash);
		}
		await expect
			.poll(() => lifecycle.slice(lifecycle.indexOf('stopped') + 1).includes('running'))
			.toBe(true);
		await cdp.detach();
		await context.setOffline(false);
		// Leaving keeps the typed form for the next visit, without asking.
		await other.getByRole('button', { name: 'Back to Characters', exact: true }).click();
		await expect(other.getByRole('region', { name: 'New character', exact: true })).toHaveCount(0);
		server.deploy(c);
		const next = await discover(page, c);
		expect(await controllerBuild(page)).toBe(b.release.build);
		await next.click();
		await expectLoadedBuild(page, c);
		await expect.poll(() => controllerBuild(page)).toBe(c.release.build);
		await other.close();
		other = undefined;
		const d = await testRelease('d', '8.1.4');
		server.deploy(d);
		await (await discover(page, d)).click();
		await expectLoadedBuild(page, d);
		const retained = await page.evaluate(
			async (scope) =>
				(await caches.keys()).filter((name) => name.startsWith(`pixeldoll-static:${scope}:`)),
			server.url
		);
		expect(retained.some((name) => name.endsWith(a.release.build))).toBe(false);
		expect(retained.some((name) => name.endsWith(b.release.build))).toBe(false);
		expect(retained.some((name) => name.endsWith(c.release.build))).toBe(true);
		expect(retained.some((name) => name.endsWith(d.release.build))).toBe(true);
	} finally {
		await context.setOffline(false);
		await other?.close();
		await server.close();
	}
});

/** Checks that a notice stays through half of the time given and leaves by its end. An update check that answers during the jump
 *  makes the notice set its last timer again, which a stopped clock never reaches, so the clock keeps moving a little. */
async function expectExpired(page: Page, notice: Locator, ms: number) {
	await page.clock.fastForward(ms / 2);
	await expect(notice).toBeVisible();
	await page.clock.fastForward(ms / 2);
	await expect
		.poll(async () => {
			await page.clock.runFor(10);
			return notice.count();
		})
		.toBe(0);
}

async function openAbout(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Settings…', exact: true }).click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	const about = settings.getByRole('button', { name: 'About', exact: true });
	const heading = settings.getByRole('heading', { name: 'About', exact: true });
	await expect(about.or(heading).first()).toBeVisible();
	if (!(await heading.isVisible())) await about.click();
	await expect(heading).toBeVisible();
	return settings;
}

const cachedPixifulVersion = `${pixifulVersion}-cached`;
const cachedPixifulVersionDetails = pixifulVersionDetails.replace(
	`Pixiful ${pixifulVersion}`,
	`Pixiful ${cachedPixifulVersion}`
);
const appBuildLine = ({ release: { version, commit } }: TestRelease) =>
	`PixelDoll ${version}${/^[a-f0-9]{7,40}$/i.test(commit) ? ` (https://github.com/Shilo/PixelDoll/commit/${commit})` : ''}`;
const releaseWithCachedPixiful = (label: string, version: string) =>
	testRelease(label, version, (files) => {
		if (!/^\d+\.\d+\.\d+$/.test(pixifulVersion))
			throw new Error('Cached Pixiful fixtures require a numeric editor build version.');
		// Minification can inline the exact string in both the Help menu and the exported version.
		const literal = new RegExp('(["\'`])' + pixifulVersion.replaceAll('.', '\\.') + '\\1', 'g');
		let replacements = 0;
		for (const [path, bytes] of files) {
			if (!path.startsWith('assets/') || !path.endsWith('.js')) continue;
			const code = bytes.toString();
			const cached = code
				.replace(literal, (_match, quote: string) => {
					replacements++;
					return quote + cachedPixifulVersion + quote;
				})
				.replaceAll(pixifulVersionDetails, cachedPixifulVersionDetails);
			if (cached !== code) files.set(path, Buffer.from(cached));
		}
		if (!replacements) throw new Error('The bundled Pixiful version literal was not found.');
	});

test('one About button checks, retries, tracks a staged update and reloads the verified build', async ({
	page
}) => {
	const a = await releaseWithCachedPixiful('about-a', '8.8.1'),
		b = await testRelease('about-b', '8.8.2');
	const server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		const settings = await openAbout(page);
		const panel = settings.locator('[data-setting="about"]');
		const summary = settings.locator('.about-header');
		const pixiful = summary.getByText(/^Pixiful /);
		const editorVersion = `Pixiful ${cachedPixifulVersion}`;
		await expect(pixiful).toHaveText(editorVersion);
		const copy = summary.getByRole('button', { name: 'Copy details', exact: true });
		await expect(copy.locator('svg.lucide-copy')).toBeVisible();
		await expect(copy).toHaveText('');
		await expect(settings.getByRole('button', { name: 'Copy details', exact: true })).toHaveCount(
			1
		);
		await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
			origin: new URL(server.url).origin
		});
		await copy.click();
		await expect
			.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).split(/\r?\n/)))
			.toEqual([appBuildLine(a), cachedPixifulVersionDetails]);
		const action = panel.getByRole('button').first();
		const leadingIcon = (name: string) => action.locator(`:scope > svg.lucide-${name}:first-child`);
		const notice = page.locator('.bu-toast').filter({ hasText: 'Update to v8.8.2' });
		await expect(action).toHaveAccessibleName('Check for updates');
		await expect(leadingIcon('refresh-cw')).toBeVisible();
		await expect(action).toHaveAccessibleDescription("You're up to date.");
		const search = settings.getByRole('searchbox', { name: 'Search settings', exact: true });
		await search.fill('check for updates');
		await settings.getByRole('button', { name: 'About About', exact: true }).click();
		await expect(action).toBeFocused();
		await expect(panel.getByRole('button')).toHaveCount(6);
		await expect(panel.getByRole('button').nth(1)).toHaveAccessibleName(/^What's new/);
		await expect(panel.getByRole('button').nth(2)).toHaveAccessibleName(/^Open source/);

		const discovery = server.hold('release.json');
		server.failures.add('release.json');
		await action.press('Enter');
		await discovery.requested;
		await expect(action).toHaveAccessibleName('Checking for updates…');
		await expect(action).toBeDisabled();
		await expect(action).toBeFocused();
		discovery.release();
		await expect(action).toHaveAccessibleDescription("Couldn't check for updates.");
		await expect(action).toHaveAccessibleName('Check for updates');
		await expect(action).toBeEnabled();
		server.failures.delete('release.json');

		const asset = [...b.files.keys()].find(
			(path) => path.startsWith('assets/') && path.endsWith('.js')
		)!;
		const download = server.hold(asset);
		server.deploy(b);
		await action.press('Enter');
		await download.requested;
		await expect(action).toHaveAccessibleDescription('Getting version 8.8.2 ready…');
		await expect(notice).toHaveCount(0);
		await expectLoadedBuild(page, a);
		await expect(pixiful).toHaveText(editorVersion);
		download.release();
		await expect(action).toHaveAccessibleName('Update to v8.8.2');
		await expect(leadingIcon('download')).toBeVisible();
		await expect(action).toBeEnabled();
		await expect(notice).toHaveCount(0);

		await settings.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(notice).toBeVisible();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(
			page
				.locator('#experience-options')
				.getByRole('button', { name: 'Update to v8.8.2', exact: true })
		).toBeEnabled();
		await page.keyboard.press('Escape');
		await enterStudio(page);
		await page.getByRole('button', { name: 'Export', exact: true }).click();
		const exporting = page.getByRole('dialog', { name: 'Export', exact: true });
		await exporting.getByRole('button', { name: 'Settings', exact: true }).click();
		await settings.getByRole('button', { name: 'About', exact: true }).click();
		await action.click();
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(paused.getByRole('alert')).toHaveText(
			'Finish and close the open panel before updating.'
		);
		await page.goBack();
		await expect(paused).toBeHidden();
		await expect(action).toBeFocused();
		await expectLoadedBuild(page, a);
		await settings.getByRole('button', { name: 'Back to Export', exact: true }).click();
		await exporting.getByRole('button', { name: 'Close', exact: true }).click();
		await openAbout(page);
		await expect(notice).toHaveCount(0);
		await action.press('Enter');
		await expectLoadedBuild(page, b);
		await expect.poll(() => controllerBuild(page)).toBe(b.release.build);
		await openAbout(page);
		await expect(action).toHaveAccessibleDescription("You're up to date.");
		await expect(summary.getByText('Version 8.8.2', { exact: true })).toBeVisible();
		await expect(pixiful).toHaveText(`Pixiful ${pixifulVersion}`);
		await expect(notice).toHaveCount(0);
		await page.evaluate(() => localStorage.setItem('pixeldoll.theme', 'light'));
		await page.setViewportSize({ width: 390, height: 844 });
		await page.reload();
		await openAbout(page);
		await expect(action).toHaveAccessibleDescription("You're up to date.");
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await expect(copy).toBeInViewport();
		await expect(pixiful).toHaveText(`Pixiful ${pixifulVersion}`);
		await expect(action).toBeInViewport();
		await expect(leadingIcon('refresh-cw')).toBeVisible();
	} finally {
		await server.close();
	}
});

async function launchWalkEditor(page: Page) {
	const details = page.locator('dialog[open]').filter({
		has: page.getByRole('heading', { name: 'Walk', exact: true })
	});
	if (!(await details.isVisible())) {
		await enterStudio(page);
		await equipmentMode(page, 'Moves');
		await page.getByRole('button', { name: 'More actions for Walk', exact: true }).click();
		await page.getByRole('menuitem', { name: 'View and edit…', exact: true }).click();
	}
	const edit = details.getByRole('button', { name: 'Open in image editor…', exact: true });
	if (!(await edit.isVisible()))
		await details.getByRole('heading', { name: 'Frames & quality', exact: true }).click();
	await edit.click();
	return page.getByRole('dialog', { name: /^Image editor/ }).locator('pixiful-editor');
}

async function makeEditableDemo(page: Page) {
	await enterStudio(page);
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page.getByRole('button', { name: 'Make editable copy', exact: true }).click();
	await expect(page.locator('h1')).toHaveText('Adventurer copy');
}

async function expectOfflineEditor(page: Page, release: TestRelease, url: string) {
	const paths = release.inventory.filter((file) => file.imageEditor).map(({ path }) => path);
	expect(paths).not.toHaveLength(0);
	await expect
		.poll(() =>
			page.evaluate(
				async ({ paths, name, url }) => {
					const cache = await caches.open(name);
					return (await Promise.all(paths.map((path) => cache.match(new URL(path, url))))).filter(
						Boolean
					).length;
				},
				{ paths, name: `pixeldoll-static:${url}:${release.release.build}`, url }
			)
		)
		.toBe(paths.length);
}

test('a first online edit in an uncontrolled tab enables offline editing', async ({
	page,
	context
}) => {
	const release = await testRelease('editor-first-use', '9.9.3');
	const server = await pwaServer(release);
	const held = server.hold('icons/pwa/icon-512.png');
	try {
		await page.goto(server.url);
		await held.requested;
		expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
		const files = release.inventory.filter((file) => file.imageEditor);
		expect(files.map(({ path }) => path)).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/UnifiedImageEditor-.*\.js$/),
				expect.stringMatching(/UnifiedImageEditor-.*\.css$/),
				expect.stringMatching(/mount-.*\.js$/),
				expect.stringMatching(/controller-.*\.js$/),
				expect.stringMatching(/gif-encode-.*\.js$/)
			])
		);
		expect(files.every(({ optional }) => optional)).toBe(true);
		const settings = await openAbout(page);
		await expect(settings.getByText(`Pixiful ${pixifulVersion}`, { exact: true })).toBeVisible();
		await settings.getByRole('button', { name: 'Close', exact: true }).click();
		await makeEditableDemo(page);
		for (const file of files) expect(server.requests).not.toContain(server.scope + file.path);
		const editor = await launchWalkEditor(page);
		await expect(editor.getByRole('application')).toBeVisible();
		expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
		held.release();
		await expectOfflineEditor(page, release, server.url);
		await context.setOffline(true);
		await page.reload();
		await expect((await launchWalkEditor(page)).getByRole('application')).toBeVisible();
	} finally {
		held.release();
		await context.setOffline(false);
		await server.close();
	}
});

test('recovery under a previous worker verifies the optional editor before importing it', async ({
	page
}) => {
	const a = await testRelease('editor-recovery-a', '9.9.4');
	const b = await testRelease('editor-recovery-b', '9.9.5');
	const server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await makeEditableDemo(page);
		server.deploy(b);
		await discover(page, b);
		const oldShell = a.inventory.find(({ path }) => path.startsWith('index.html?'))!.path;
		expect(
			await page.evaluate(
				async ({ build, path }) => {
					const cache = await caches.open(`pixeldoll-static:${location.href}:${build}`);
					return cache.delete(new URL(path, location.href));
				},
				{ build: a.release.build, path: oldShell }
			)
		).toBe(true);
		await page.reload();
		await expectLoadedBuild(page, b);
		expect(await controllerBuild(page)).toBe(a.release.build);

		const root = b.inventory.find(
			({ imageEditor, path }) => imageEditor && /UnifiedImageEditor-.*\.js$/.test(path)
		)!.path;
		server.failures.add(root);
		await launchWalkEditor(page);
		await expect(
			page.getByText('Part of PixelDoll could not load. Reload to try again.')
		).toBeVisible();
		await expect(page.locator('pixiful-editor')).toHaveCount(0);
		server.failures.delete(root);
		await expect((await launchWalkEditor(page)).getByRole('application')).toBeVisible();
		await expectOfflineEditor(page, b, server.url);
		expect(await controllerBuild(page)).toBe(a.release.build);
	} finally {
		await server.close();
	}
});

test('a PixelDoll update keeps another tab’s cached Pixiful editor and artwork open', async ({
	page,
	context
}) => {
	const installed = await releaseWithCachedPixiful('editor-cached', '9.9.1');
	const updated = await testRelease('editor-updated', '9.9.2');
	const server = await pwaServer(installed);
	const openEditorHelp = async (editor: Locator) => {
		await editor.locator('.doc-btn').click();
		await editor.getByRole('menuitem', { name: 'Help', exact: true }).click();
		return editor.getByRole('menu', { name: 'Help', exact: true }).getByRole('menuitem', {
			name: /^Pixiful /
		});
	};
	const expectCopiedBuild = async (item: Locator, editorDetails: string, build: TestRelease) => {
		const lines = [editorDetails, appBuildLine(build)];
		await expect(item).toHaveAccessibleDescription('Copy version details');
		await item.click();
		await expect
			.poll(() =>
				page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'))
			)
			.toBe(lines.join('\n'));
	};
	const other = await context.newPage();
	const oldPeer = await context.newPage();
	try {
		await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
			origin: new URL(server.url).origin
		});
		await openInstalled(page, server.url, installed);
		await makeEditableDemo(page);
		await context.setOffline(true);
		await page.reload();
		await launchWalkEditor(page);
		await expect(
			page.getByText('Part of PixelDoll could not load. Reload to try again.')
		).toBeVisible();
		await expect(page.locator('pixiful-editor')).toHaveCount(0);

		await context.setOffline(false);
		await page.reload();
		await expect((await launchWalkEditor(page)).getByRole('application')).toBeVisible();
		await expectOfflineEditor(page, installed, server.url);
		await context.setOffline(true);
		await page.reload();
		const editor = await launchWalkEditor(page);
		await expect(editor.getByRole('application')).toBeVisible();
		const edit = await editor.evaluate(async (node) => {
			const controller = await (node as import('pixiful').PixelEditorElement).getController();
			const { target, sessionId } = controller.getState();
			const cel = controller.readCel(target);
			const byte = cel?.data.findIndex((value, index) => index % 4 === 3 && value !== 0) ?? -1;
			if (!cel || byte < 0) throw new Error('Expected a painted pixel in the editable body cel.');
			const pixel = byte >> 2;
			const result = controller.execute({
				type: 'write',
				cels: [
					{
						...target,
						x: cel.x + (pixel % cel.width),
						y: cel.y + Math.floor(pixel / cel.width),
						width: 1,
						height: 1,
						data: new Uint8Array(4)
					}
				]
			});
			return { sessionId, byte, result };
		});
		expect(edit.result).toMatchObject({ ok: true, changed: true });
		const help = await openEditorHelp(editor);
		await expect(help).toHaveText(`Pixiful ${cachedPixifulVersion}`);
		await context.setOffline(false);

		await oldPeer.goto(server.url);
		await expectLoadedBuild(oldPeer, installed);
		await other.goto(server.url);
		await expectLoadedBuild(other, installed);
		const settings = await openAbout(other);
		server.deploy(updated);
		await settings.getByRole('button', { name: 'Check for updates', exact: true }).press('Enter');
		await settings.getByRole('button', { name: 'Update to v9.9.2', exact: true }).click();
		await expectLoadedBuild(other, updated);
		await expectLoadedBuild(page, installed);
		await expect(help).toHaveText(`Pixiful ${cachedPixifulVersion}`);
		const afterUpdate = await editor.evaluate(async (node, byte) => {
			const controller = await (node as import('pixiful').PixelEditorElement).getController();
			const { sessionId, dirty, target } = controller.getState();
			return {
				sessionId,
				dirty,
				alpha: controller.readCel(target)?.data[byte],
				undo: controller.undo()
			};
		}, edit.byte);
		expect(afterUpdate).toMatchObject({
			sessionId: edit.sessionId,
			dirty: true,
			alpha: 0,
			undo: { ok: true, changed: true }
		});
		await page.bringToFront();
		await expectCopiedBuild(help, cachedPixifulVersionDetails, installed);

		await expectOfflineEditor(other, updated, server.url);
		await context.setOffline(true);
		await expect.poll(() => controllerBuild(oldPeer)).toBe(updated.release.build);
		await oldPeer.bringToFront();
		await expect((await launchWalkEditor(oldPeer)).getByRole('application')).toBeVisible();
		await page.reload();
		await expectLoadedBuild(page, updated);
		const reopened = await launchWalkEditor(page);
		await expect(reopened.getByRole('application')).toBeVisible();
		await expectCopiedBuild(await openEditorHelp(reopened), pixifulVersionDetails, updated);
	} finally {
		await context.setOffline(false);
		await other.close();
		await server.close();
	}
});

test('update notices expire without hiding the menu action, survive interaction, and do not return on polls or sheet changes', async ({
	page
}) => {
	const a = await testRelease('notice-a', '8.9.1'),
		b = await testRelease('notice-b', '8.9.2'),
		c = await testRelease('notice-c', '8.9.3');
	const d = await testRelease('notice-d', '8.9.4');
	const server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		const start = Date.now();
		await page.clock.install({ time: start });
		// The browser clock runs between commands. Pause at a future time to avoid racing it.
		await page.clock.pauseAt(start + 10_000);
		server.deploy(b);
		await discover(page, b);
		const notice = page.locator('.bu-toast').filter({ hasText: 'Update to v8.9.2' });
		await page.clock.fastForward(6000);
		const aboutSettings = await openAbout(page);
		await expect(aboutSettings.getByRole('button', { name: 'Update to v8.9.2' })).toBeEnabled();
		await expect(notice).toHaveCount(0);
		await page.clock.fastForward(20000);
		await aboutSettings.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(notice).toBeVisible();
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		// A hovered Help tooltip would receive Escape before New character. The first Escape steps out of the
		// autofocused description, the second leaves.
		await page.mouse.move(0, 0);
		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toHaveCount(0);
		await page.clock.fastForward(8000);
		await expect(notice).toBeVisible();
		// A metadata refresh must not extend the reading window.
		await page.evaluate(() => dispatchEvent(new Event('online')));
		await expect
			.poll(() => server.requests.filter((path) => path.includes('release.json')).length)
			.toBeGreaterThan(1);
		await expectExpired(page, notice, 1000);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const menu = page.locator('#experience-options');
		const update = menu.getByRole('button', { name: 'Update to v8.9.2', exact: true });
		await expect(update).toBeEnabled();
		await page.keyboard.press('Escape');
		const reopenedAbout = await openAbout(page);
		await expect(reopenedAbout.getByRole('button', { name: 'Update to v8.9.2' })).toBeEnabled();
		await reopenedAbout.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(notice).toHaveCount(0);
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toBeVisible();
		await expect(notice).toHaveCount(0);
		await page.mouse.move(0, 0);
		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('region', { name: 'New character', exact: true })).toHaveCount(0);
		await expect(notice).toHaveCount(0);
		server.deploy(c);
		await discover(page, c);
		const newer = page.getByRole('status').filter({ hasText: 'Update to v8.9.3' });
		await newer.hover();
		await page.clock.fastForward(20000);
		await expect(newer).toBeVisible();
		await page.mouse.move(0, 0);
		const dismiss = newer.getByRole('button', { name: 'Dismiss notification', exact: true });
		await dismiss.focus();
		await page.clock.fastForward(20000);
		await expect(dismiss).toBeFocused();
		await newer.hover();
		await page.keyboard.press('Enter');
		await expect(newer).toHaveCount(0);
		await page.mouse.move(0, 0);
		await page.evaluate(() => dispatchEvent(new Event('online')));
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(menu.getByRole('button', { name: 'Update to v8.9.3', exact: true })).toBeEnabled();
		await expect(newer).toHaveCount(0);
		await page.keyboard.press('Escape');
		const held = server.hold(
			[...d.files.keys()].find((path) => path.startsWith('assets/') && path.endsWith('.js'))!
		);
		server.deploy(d);
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await held.requested;
		const downloading = page.getByRole('status').filter({ hasText: 'Downloading update…' });
		await expect(downloading.locator('strong')).toHaveText('Update to v8.9.4');
		await expect(downloading.locator('.bu-small')).toHaveText('Downloading update…');
		const indicator = downloading.locator(
			'.bu-notice-indicator .bu-ring[data-spin] > .bu-ring-arc'
		);
		await expect(indicator).toBeVisible();
		await expect(downloading.locator(':scope > svg')).toHaveCount(0);
		expect(
			await indicator.evaluate((element) => {
				const style = getComputedStyle(element),
					box = element.closest('.bu-ring')!.getBoundingClientRect();
				return {
					width: box.width,
					height: box.height,
					duration: style.animationDuration,
					stroke: style.strokeWidth
				};
			})
		).toMatchObject({
			width: 20,
			height: 20,
			duration: '1.2s',
			stroke: '2px'
		});
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await expect(indicator).toHaveCSS('animation-duration', '0s');
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await expectExpired(page, downloading, 20000);
		held.release();
		await discover(page, d);
		const latest = page.getByRole('status').filter({ hasText: 'Update to v8.9.4' });
		await expect(latest.locator('strong')).toHaveText('Update to v8.9.4');
		await expect(latest.locator('.bu-small')).toHaveText('Ready to update.');
		await expect(latest.locator('[data-surface-chevron]')).toHaveCount(0);
		await expect(latest.locator('.bu-notice-indicator')).toHaveCount(0);
		await expectExpired(page, latest, 15000);
		await page.evaluate(() => {
			addEventListener(
				'beforeunload',
				() => {
					const notice = [...document.querySelectorAll('.bu-notice[role="status"]')].find(
						(element) =>
							element.querySelector('.bu-small')?.textContent?.trim() ===
							'Ready to update. Reloading…'
					);
					sessionStorage.setItem(
						'pwa-reload-notice',
						JSON.stringify({
							text: notice?.querySelector('.bu-small')?.textContent?.trim(),
							actions: notice?.querySelectorAll('button').length,
							dialog: document
								.querySelector('.pwa-dialog[open] [role="status"]')
								?.textContent?.trim()
						})
					);
				},
				{ once: true }
			);
		});
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		// B and C were staged but never accepted. Only D may replace the running A.
		const apply = menu.getByRole('button', { name: 'Update to v8.9.4', exact: true });
		await expect(apply).toBeVisible();
		await expectLoadedBuild(page, a);
		expect(await controllerBuild(page)).toBe(a.release.build);
		await expect(menu.getByRole('button', { name: /^Update to v8\.9\.[23]$/ })).toHaveCount(0);
		await apply.click();
		await expectLoadedBuild(page, d);
		expect(
			await page.evaluate(() => JSON.parse(sessionStorage.getItem('pwa-reload-notice')!))
		).toEqual({
			text: 'Ready to update. Reloading…',
			actions: 0,
			dialog: 'Ready to update. Reloading…'
		});
		await expect.poll(() => controllerBuild(page)).toBe(d.release.build);
	} finally {
		await server.close();
	}
});

test('an incomplete release is reported without replacing the working offline app, and automatic discovery retries', async ({
	page,
	context
}) => {
	const a = await testRelease('complete', '8.2.1'),
		b = await testRelease('partial', '8.2.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		const broken = [...b.files.keys()].find(
			(path) => path.startsWith('assets/') && path.endsWith('.js')
		)!;
		server.failures.add(broken);
		server.deploy(b);
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await expect(page.getByRole('status').filter({ hasText: 'Update to v8.2.2' })).toBeVisible({
			timeout: 20_000
		});
		await expect
			.poll(() => server.requests.some((path) => path.split('?')[0]!.endsWith('/' + broken)))
			.toBe(true);
		await expect
			.poll(() =>
				page.evaluate(
					async () => (await navigator.serviceWorker.getRegistration())?.installing?.state ?? 'none'
				)
			)
			.toBe('none');
		expect(await controllerBuild(page)).toBe(a.release.build);
		await context.setOffline(true);
		await page.reload();
		await expect(page.locator('.customize-action')).toBeVisible();
		expect(await controllerBuild(page)).toBe(a.release.build);
		await context.setOffline(false);
		server.failures.delete(broken);
		const update = await discover(page, b);
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(async () => {
			if (
				(await page.locator('script[type="module"]').first().getAttribute('src'))?.includes(
					b.release.build
				)
			)
				return;
			// A cold launch can discover an update before saved work finishes loading. Retry only that documented guard.
			if (await paused.isVisible()) {
				await expect(paused.getByRole('alert')).toHaveText(
					'Wait for your character and saved work to finish loading.'
				);
				await paused.getByRole('button', { name: 'Close', exact: true }).click();
			}
			await update.click();
			await expect
				.poll(
					async () =>
						(await paused.isVisible()) ||
						(await page.locator('script[type="module"]').first().getAttribute('src'))?.includes(
							b.release.build
						),
					{ timeout: 20_000 }
				)
				.toBeTruthy();
			if (await paused.isVisible()) {
				await expect(paused.getByRole('alert')).toHaveText(
					'Wait for your character and saved work to finish loading.'
				);
				await paused.getByRole('button', { name: 'Close', exact: true }).click();
				throw new Error('Startup is still guarded; explicitly retry after it settles.');
			}
			await expectLoadedBuild(page, b);
		}).toPass({ timeout: 30_000, intervals: [100, 250, 500] });
		await expect.poll(() => controllerBuild(page)).toBe(b.release.build);
		await expectLoadedBuild(page, b);
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

test('an unfinished outfit name and failed storage block reload; a saved outfit survives the eventual update', async ({
	page
}) => {
	const a = await testRelease('save-a', '8.5.1'),
		b = await testRelease('save-b', '8.5.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await page.getByRole('button', { name: 'Save current look', exact: true }).click();
		const name = page.getByRole('textbox', { name: 'Outfit name', exact: true });
		await name.fill('Survives an app update');
		server.deploy(b);
		const update = await discover(page, b);
		await update.click();
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(paused).toContainText('Save or cancel your outfit name before updating.');
		await paused.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(name).toHaveValue('Survives an app update');
		// Simulate a real IndexedDB write exception, not a successful mocked save.
		await page.evaluate(() => {
			const original = IDBObjectStore.prototype.put;
			Object.assign(window, {
				restorePwaPut: () => {
					IDBObjectStore.prototype.put = original;
				}
			});
			IDBObjectStore.prototype.put = function (value, key) {
				if (this.name === 'projects')
					throw new DOMException('PWA test storage is full', 'QuotaExceededError');
				return key === undefined ? original.call(this, value) : original.call(this, value, key);
			};
		});
		await page.locator('.inline-form').getByRole('button', { name: 'Save', exact: true }).click();
		const settings = await openAbout(page);
		const aboutUpdate = settings.getByRole('button', { name: 'Update to v8.5.2', exact: true });
		await aboutUpdate.click();
		await expect(paused).toContainText('Your outfit could not be saved.');
		await expectLoadedBuild(page, a);
		await paused.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(aboutUpdate).toBeFocused();
		await page.evaluate(() => {
			(window as unknown as { restorePwaPut: () => void }).restorePwaPut();
		});
		await aboutUpdate.click();
		await expectLoadedBuild(page, b);
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await expect(page.getByRole('button', { name: /^Survives an app update/ })).toBeVisible();
	} finally {
		await server.close();
	}
});

test('a stalled outfit save releases the update dialog and leaves the old Studio open', async ({
	page
}) => {
	const a = await testRelease('save-stall-a', '9.6.1'),
		b = await testRelease('save-stall-b', '9.6.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await page.getByRole('button', { name: 'Save current look', exact: true }).click();
		await page
			.getByRole('textbox', { name: 'Outfit name', exact: true })
			.fill('Keep this outfit open');
		// The database still commits, but Studio never receives the transaction-completion notification.
		await page.evaluate(() => {
			const original = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (value, key) {
				if (
					this.name === 'projects' &&
					typeof key === 'string' &&
					key.startsWith('dress-fixture:')
				) {
					this.transaction.addEventListener('complete', () => {
						document.documentElement.dataset.stalledSave = 'yes';
					});
					this.transaction.oncomplete = null;
					Object.defineProperty(this.transaction, 'oncomplete', { set: () => {} });
				}
				return key === undefined ? original.call(this, value) : original.call(this, value, key);
			};
		});
		await page.locator('.inline-form').getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.locator('html')).toHaveAttribute('data-stalled-save', 'yes');
		server.deploy(b);
		const update = await discover(page, b);
		await page.clock.install();
		await update.click();
		await expect(
			page.getByRole('dialog', { name: 'Updating PixelDoll', exact: true })
		).toBeVisible();
		await page.clock.fastForward(16_000);
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(paused.getByRole('alert')).toContainText('Saving your work took too long.');
		await expect(paused.getByRole('button', { name: 'Close', exact: true })).toBeEnabled();
		const updated = await openUpdatedApp(
			page,
			paused.getByRole('button', { name: 'Update now', exact: true })
		);
		await expectLoadedBuild(updated, b);
		await expectLoadedBuild(page, a);
		await expect(page.getByRole('button', { name: /^Keep this outfit open/ })).toBeVisible();
		await expect(paused).toBeHidden();
	} finally {
		await server.close();
	}
});

for (const loading of ['stalled', 'failed'] as const) {
	test(`both update controls recover from ${loading} saved-work loading and preserve the saved outfit`, async ({
		page
	}) => {
		const a = await testRelease('recovery-stalled-a', '9.3.1'),
			b = await testRelease('recovery-stalled-b', '9.3.2'),
			server = await pwaServer(a);
		try {
			await openInstalled(page, server.url, a);
			await enterStudio(page);
			await equipmentMode(page, 'Outfits');
			await page.getByRole('button', { name: 'Save current look', exact: true }).click();
			await page
				.getByRole('textbox', { name: 'Outfit name', exact: true })
				.fill('Saved before the loading stall');
			await page.locator('.inline-form').getByRole('button', { name: 'Save', exact: true }).click();
			await expect(
				page.getByRole('button', { name: /^Saved before the loading stall/ })
			).toBeVisible();
			await page.addInitScript((loading) => {
				const original = IDBObjectStore.prototype.getAll;
				IDBObjectStore.prototype.getAll = function (query, count) {
					if (this.name === 'projects' && loading === 'failed') {
						throw new DOMException('Saved work read failed', 'UnknownError');
					}
					const result = original.call(this, query, count);
					if (this.name === 'projects' && loading === 'stalled')
						Object.defineProperty(this.transaction, 'oncomplete', {
							set: () => {
								document.documentElement.dataset.stalledRead = 'yes';
							}
						});
					return result;
				};
			}, loading);
			await page.reload();
			const reason =
				loading === 'stalled'
					? 'Wait for your character and saved work to finish loading.'
					: 'PixelDoll could not finish loading your saved work.';
			if (loading === 'stalled')
				await expect(page.locator('html')).toHaveAttribute('data-stalled-read', 'yes');
			// The failed read says so once; the generic startup notice is not added on top of it.
			else {
				await expect(page.locator('.bu-toast')).toContainText(
					'Could not read your saved characters: Saved work read failed'
				);
				await expect(page.getByText(reason, { exact: false })).toHaveCount(0);
			}
			server.deploy(b);
			await (await discover(page, b)).click();
			const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
			await expect(paused.getByRole('alert')).toHaveText(reason);
			await paused.getByRole('button', { name: 'Close', exact: true }).click();
			const more = page.getByRole('button', { name: 'More options', exact: true });
			const options = page.locator('#experience-options');
			const update = options.getByRole('button', { name: 'Update to v9.3.2', exact: true });
			await more.click();
			// Opening the popover assigns initial focus on the next animation frame.
			await expect(options.getByRole('button').first()).toBeFocused();
			await expect(update).toBeEnabled();
			await update.focus();
			await expect(update).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(paused.getByRole('alert')).toHaveText(reason);
			await page.keyboard.press('Escape');
			await expect(more).toBeFocused();
			await more.click();
			await update.click();
			await expect(paused.getByRole('alert')).toHaveText(reason);
			const recovery = await openUpdatedApp(
				page,
				paused.getByRole('button', { name: 'Update now', exact: true })
			);
			await expect(recovery).toHaveURL(server.url, { timeout: 30_000 });
			await expectLoadedBuild(recovery, b);
			await enterStudio(recovery);
			await equipmentMode(recovery, 'Outfits');
			await expect(
				recovery.getByRole('button', { name: /^Saved before the loading stall/ })
			).toBeVisible();
			await expectLoadedBuild(page, a);
			await expect(paused).toBeHidden();
		} finally {
			await server.close();
		}
	});
}

test('Update now preserves the draft when verification fails and opens the verified app after retry', async ({
	page,
	context
}) => {
	const a = await testRelease('modal-retry-a', '9.4.1'),
		b = await testRelease('modal-retry-b', '9.4.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		const draft = page
			.getByRole('region', { name: 'New character', exact: true })
			.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		await draft.fill('Keep this draft in the old tab');
		server.deploy(b);
		await (await discover(page, b)).click();
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		const button = paused.getByRole('button', { name: 'Update now', exact: true });
		const asset = b.inventory.find((file) => file.path.startsWith('appearance.js?'))!.path;
		server.failures.add('appearance.js');
		await page.evaluate(
			async ({ build, url }) => {
				const cache = await caches.open((await caches.keys()).find((key) => key.endsWith(build))!);
				if (!(await cache.delete(url)))
					throw new Error('Expected the staged asset before corrupting it');
			},
			{ build: b.release.build, url: new URL(asset, server.url).href }
		);
		await button.click();
		await expect(paused.getByRole('alert')).toContainText(/changed|incomplete|still downloading/, {
			timeout: 20_000
		});
		await expect.poll(() => context.pages().length).toBe(1);
		await expectLoadedBuild(page, a);
		await expect(draft).toHaveValue('Keep this draft in the old tab');

		server.failures.delete('appearance.js');
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await expect(button).toBeEnabled({ timeout: 20_000 });
		const updated = await openUpdatedApp(page, button);
		await expect(updated).toHaveURL(server.url, { timeout: 30_000 });
		await expectLoadedBuild(updated, b);
		await expectLoadedBuild(page, a);
		await expect(draft).toHaveValue('Keep this draft in the old tab');
		await context.setOffline(true);
		await updated.reload();
		await expectLoadedBuild(updated, b);
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

test('slow or blocked updates stay in Studio and offer a direct link to the verified app', async ({
	page,
	context
}) => {
	const a = await testRelease('modal-destination-a', '9.7.1'),
		b = await testRelease('modal-destination-b', '9.7.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await page.getByRole('button', { name: 'New character', exact: true }).first().click();
		const draft = page
			.getByRole('region', { name: 'New character', exact: true })
			.getByRole('textbox', { name: 'Character name (optional)', exact: true });
		await draft.fill('Keep editing here');
		server.deploy(b);
		await (await discover(page, b)).click();
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		const button = paused.getByRole('button', { name: 'Update now', exact: true });
		await page.evaluate(() => {
			window.open = (url) => {
				document.documentElement.dataset.openedUrl = String(url);
				return null;
			};
		});
		const held = server.hold('release.json');
		await button.click();
		try {
			await held.requested;
			await expect(
				page.getByRole('dialog', { name: 'Updating PixelDoll', exact: true })
			).toContainText('Preparing the update');
			await expect(page.locator('html')).not.toHaveAttribute('data-opened-url', /./);
			expect(context.pages()).toEqual([page]);
		} finally {
			held.release();
		}
		const ready = page.getByRole('dialog', { name: 'Update ready', exact: true });
		const link = ready.getByRole('link', { name: 'Open updated app', exact: true });
		await expect(link).toBeFocused();
		await expect(link).toHaveAttribute('href', server.url);
		const popup = context.waitForEvent('page');
		await link.click();
		const updated = await popup;
		await expectLoadedBuild(updated, b);
		expect(await updated.evaluate(() => window.opener)).toBeNull();
		await expectLoadedBuild(page, a);
		await expect(draft).toHaveValue('Keep editing here');
		await expect(ready).toBeHidden();
	} finally {
		await server.close();
	}
});

test('a cached app can adopt a waiting update by closing all app tabs without clearing saved data', async ({
	page,
	context
}) => {
	const a = await testRelease('legacy-reopen-a', '9.5.1'),
		b = await testRelease('legacy-reopen-b', '9.5.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await page.getByRole('button', { name: 'Save current look', exact: true }).click();
		await page
			.getByRole('textbox', { name: 'Outfit name', exact: true })
			.fill('Saved on the older build');
		await page.locator('.inline-form').getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('button', { name: /^Saved on the older build/ })).toBeVisible();
		server.deploy(b);
		await discover(page, b);
		await expectLoadedBuild(page, a);
		const reopened = await context.newPage();
		// Reopen only after the waiting release has taken over, as a person does. Navigating within milliseconds of closing
		// the last tab raced Chromium's own controllee removal: the waiting worker was never activated and that navigation
		// stalled to the test timeout (12 of 240 CI stress runs).
		const cdp = await context.newCDPSession(reopened);
		let waitingVersion: string | undefined,
			adopted = false;
		cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
			for (const version of versions) {
				if (version.scriptURL !== server.url + 'sw.js') continue;
				if (version.status === 'installed') waitingVersion = version.versionId;
				if (version.status === 'activated' && version.versionId === waitingVersion) adopted = true;
			}
		});
		await cdp.send('ServiceWorker.enable');
		await expect.poll(() => waitingVersion).toBeTruthy();
		await page.close();
		await expect
			// Activation retires old releases under a Web Lock; allow discover's 20 s, as load slowed it past 5 s.
			.poll(() => adopted, {
				message: 'closing the last tab activates the waiting release',
				timeout: 20_000
			})
			.toBe(true);
		await cdp.detach();
		await reopened.goto(server.url);
		await expectLoadedBuild(reopened, b);
		await expect.poll(() => controllerBuild(reopened)).toBe(b.release.build);
		await enterStudio(reopened);
		await equipmentMode(reopened, 'Outfits');
		await expect(reopened.getByRole('button', { name: /^Saved on the older build/ })).toBeVisible();
	} finally {
		await server.close();
	}
});

test('install help traps studio shortcuts and leaves the current view unchanged', async ({
	page
}) => {
	const release = await testRelease('keyboard', '8.6.1'),
		server = await pwaServer(release);
	try {
		// Browsers without a native install event still need the ordinary manual instructions.
		await page.addInitScript(() =>
			addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), {
				capture: true
			})
		);
		await openInstalled(page, server.url, release);
		await enterStudio(page);
		const more = page.getByRole('button', { name: 'More options', exact: true });
		await more.click();
		const helpMenu = page.getByRole('button', { name: 'Help…', exact: true });
		await helpMenu.click();
		const submenu = page.locator('#help-options');
		await expect(submenu).toBeVisible();
		await page.keyboard.press('Backspace');
		await expect(submenu).not.toBeVisible();
		await expect(helpMenu).toBeFocused();
		await helpMenu.click();
		await page
			.locator('#help-options')
			.getByRole('button', { name: 'Web app installation help…', exact: true })
			.click();
		const dialog = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Backspace');
		await expect(dialog).toBeVisible();
		await expect(page.locator('.experience-stage')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).not.toBeVisible();
		await expect(more).toBeFocused();
		await expect(page.locator('.experience-stage')).toBeVisible();
		await expectLoadedBuild(page, release);
	} finally {
		await server.close();
	}
});

test('phone installation help stays available before and after a standalone launch', async ({
	page
}) => {
	const release = await testRelease('install-phone', '8.6.2'),
		server = await pwaServer(release);
	try {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.addInitScript(() => {
			Object.defineProperties(navigator, {
				platform: { value: 'MacIntel' },
				maxTouchPoints: { value: 5 },
				standalone: { value: sessionStorage.getItem('pwa-test-standalone') === 'yes' }
			});
			addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), {
				capture: true
			});
		});
		await openInstalled(page, server.url, release);
		const more = page.getByRole('button', { name: 'More options', exact: true });
		const install = page.getByRole('button', { name: 'Install web app', exact: true });
		const help = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		for (const standalone of [false, true]) {
			if (standalone) {
				await page.evaluate(() => sessionStorage.setItem('pwa-test-standalone', 'yes'));
				await page.reload();
			}
			await more.click();
			await expect(install).toHaveCount(0);
			// Phones and tablets have no PixelDoll Desktop.
			await expect(
				page.getByRole('button', { name: 'Get PixelDoll Desktop…', exact: true })
			).toHaveCount(0);
			await page.getByRole('button', { name: 'Help…', exact: true }).click();
			await page.getByRole('button', { name: 'Web app installation help…', exact: true }).click();
			await expect(help).toContainText('The app is ready to open offline in English.');
			if (standalone) await expect(help).not.toContainText('Add to Home Screen');
			else await expect(help).toContainText('tap Share, then Add to Home Screen');
			await help.getByRole('button', { name: 'Close', exact: true }).click();
		}
	} finally {
		await server.close();
	}
});

test('a production workspace copy offers the user guide without install actions', async ({
	page
}) => {
	const release = await testRelease('install-copy', '8.6.3'),
		server = await pwaServer(release);
	try {
		await page.goto(server.url);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Settings…', exact: true }).click();
		await page
			.getByRole('dialog', { name: 'Settings' })
			.getByRole('button', { name: 'Library', exact: true })
			.click();
		const [archive] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Back up library', exact: true }).click()
		]);
		await page.evaluate(() => localStorage.setItem('pixeldoll.developerMode', '1'));
		await page.goto(new URL('?workspace-copy', server.url).href);
		await page.getByLabel('Choose backup ZIP').setInputFiles(await archive.path());
		await expect(page.getByText('Workspace copy · PixelLab off', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: 'Get PixelDoll Desktop…', exact: true })
		).toHaveCount(0);
		await page.getByRole('button', { name: 'Help…', exact: true }).click();
		const help = page.getByRole('group', { name: 'Help', exact: true });
		await expect(
			help
				.getByRole('link', { name: 'User guide', exact: true })
				.locator('svg.lucide-external-link')
		).toBeVisible();
		await expect(
			help.getByRole('button', { name: 'Web app installation help…', exact: true })
		).toHaveCount(0);
	} finally {
		await server.close();
	}
});

test('a missing current static cache is repaired online without clearing saved browser data', async ({
	page,
	context
}) => {
	const release = await testRelease('repair', '8.7.1'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() =>
			addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), {
				capture: true
			})
		);
		await openInstalled(page, server.url, release);
		await context.setOffline(true);
		await page.evaluate(async (build) => {
			localStorage.setItem('pwa-test-retained-data', 'keep');
			const key = (await caches.keys()).find((name) => name.endsWith(build))!;
			await caches.delete(key);
			window.dispatchEvent(new Event('online'));
		}, release.release.build);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Help…', exact: true }).click();
		await page
			.locator('#help-options')
			.getByRole('button', { name: 'Web app installation help…', exact: true })
			.click();
		const help = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		await expect(help).toContainText('Offline files are not ready yet.');
		await context.setOffline(false);
		await page.evaluate(() => dispatchEvent(new Event('online')));
		await expect(help).toContainText('The app is ready to open offline in English.', {
			timeout: 30_000
		});
		await help.getByRole('button', { name: 'Close', exact: true }).click();
		await expect
			.poll(
				() =>
					page.evaluate(
						async (urls) =>
							(await Promise.all(urls.map((url) => caches.match(url)))).every(Boolean),
						release.inventory
							.filter((file) => !file.optional)
							.map((file) => new URL(file.path, server.url).href)
					),
				{ timeout: 30_000 }
			)
			.toBe(true);
		await context.setOffline(true);
		await page.reload();
		await expect(page.locator('.customize-action')).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem('pwa-test-retained-data'))).toBe('keep');
		await expectLoadedBuild(page, release);
	} finally {
		await context.setOffline(false);
		await server.close();
	}
});

test('a worker registration failure allows a safe manual update and recovers on reconnect', async ({
	page
}) => {
	const a = await testRelease('register', '8.8.1'),
		b = await testRelease('register-reload', '8.8.2'),
		server = await pwaServer(a);
	try {
		await page.addInitScript(() =>
			addEventListener('beforeinstallprompt', (event) => event.stopImmediatePropagation(), {
				capture: true
			})
		);
		server.failures.add('sw.js');
		await page.goto(server.url);
		await expect(page.locator('.customize-action')).toBeVisible({ timeout: 20_000 });
		await expect
			.poll(() => server.requests.some((path) => path.split('?')[0]!.endsWith('/sw.js')))
			.toBe(true);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await page.getByRole('button', { name: 'Help…', exact: true }).click();
		await page
			.locator('#help-options')
			.getByRole('button', { name: 'Web app installation help…', exact: true })
			.click();
		const help = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		await expect(help).toContainText('This browser needs a connection to open PixelDoll.');
		await help.getByRole('button', { name: 'Close', exact: true }).click();
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await page.getByRole('button', { name: 'Save current look', exact: true }).click();
		const name = page.getByRole('textbox', { name: 'Outfit name', exact: true });
		await name.fill('Keep this outfit');
		server.deploy(b);
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		const notice = page.locator('.bu-toast').filter({ hasText: 'Update to v8.8.2' });
		await expect(notice).toContainText('Reload PixelDoll to update.');
		await expect(notice).not.toContainText('Offline setup failed');
		await notice.getByRole('button', { name: /^Update to v8\.8\.2/ }).click();
		const paused = page.getByRole('dialog', { name: 'Update paused', exact: true });
		await expect(paused).toContainText('Save or cancel your outfit name before updating.');
		await expect(paused.getByRole('button', { name: 'Update now', exact: true })).toHaveCount(0);
		await expectLoadedBuild(page, a);
		await paused.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(name).toHaveValue('Keep this outfit');
		await page.locator('.inline-form').getByRole('button', { name: 'Save', exact: true }).click();
		const about = await openAbout(page);
		await about.getByRole('button', { name: 'Update to v8.8.2', exact: true }).click();
		await expectLoadedBuild(page, b);
		expect(await controllerBuild(page)).toBeNull();
		await page.evaluate(() => {
			document.documentElement.dataset.pwaDocument = 'unreloaded';
		});
		server.failures.delete('sw.js');
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await expect
			.poll(
				() =>
					page.evaluate(
						async () => (await navigator.serviceWorker.getRegistration())?.active?.state
					),
				{ timeout: 20_000 }
			)
			.toBe('activated');
		expect(await page.evaluate(() => document.documentElement.dataset.pwaDocument)).toBe(
			'unreloaded'
		);
		await page.reload();
		await expectLoadedBuild(page, b);
		await expect.poll(() => controllerBuild(page)).toBe(b.release.build);
		await enterStudio(page);
		await equipmentMode(page, 'Outfits');
		await expect(page.getByRole('button', { name: /^Keep this outfit/ })).toBeVisible();
	} finally {
		await server.close();
	}
});

test('accepting an install prompt does not report installation until the browser confirms it', async ({
	page
}) => {
	const release = await testRelease('install', '8.9.1'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() =>
			addEventListener(
				'beforeinstallprompt',
				(event) => {
					if (event.isTrusted) event.stopImmediatePropagation();
				},
				{ capture: true }
			)
		);
		await openInstalled(page, server.url, release);
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {
					document.documentElement.dataset.pwaPrompted = 'yes';
				},
				userChoice: Promise.resolve({ outcome: 'accepted' })
			});
			dispatchEvent(event);
		});
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const options = page.locator('#experience-options');
		const install = options.getByRole('button', { name: 'Install web app', exact: true });
		await expect(install).toHaveAccessibleDescription('AI apps need PixelDoll Desktop.');
		// On a computer, PixelDoll Desktop is its own row first: it leads to AI apps and keeps the browser's offer.
		await options.getByRole('button', { name: 'Get PixelDoll Desktop…', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
		await expect(page.locator('html')).not.toHaveAttribute('data-pwa-prompted', 'yes');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await install.click();
		await expect(page.locator('html')).toHaveAttribute('data-pwa-prompted', 'yes');
		// The native event is single-use; its disappearance does not establish that installation completed.
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(install).toHaveCount(0);
		const helpMenu = page.getByRole('button', { name: 'Help…', exact: true });
		await helpMenu.click();
		await page.getByRole('button', { name: 'Web app installation help…', exact: true }).click();
		const help = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		const noPrompt = 'A browser install prompt isn’t available in this window.';
		await expect(help).toContainText(noPrompt);
		await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
		await expect(install).toHaveCount(0);
		await expect(help).not.toContainText(noPrompt);
		await expect(help).toContainText('The app is ready to open offline in English.');
		await help.getByRole('button', { name: 'Close', exact: true }).click();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(helpMenu).toBeVisible();
		await expect(install).toHaveCount(0);
		// A new native offer is evidence that reinstalling is available, including after uninstall in this open window.
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {
					document.documentElement.dataset.pwaReinstall = 'shown';
				},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			dispatchEvent(event);
		});
		await expect(install).toBeVisible();
		await install.click();
		await expect(page.locator('html')).toHaveAttribute('data-pwa-reinstall', 'shown');
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(install).toHaveCount(0);
		await expect(helpMenu).toBeVisible();
		await expectLoadedBuild(page, release);
	} finally {
		await server.close();
	}
});

test('a computer browser with WebMCP offers the web app without sending AI apps to Desktop', async ({
	page
}) => {
	const release = await testRelease('install-webmcp', '9.1.1'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'modelContext', {
				value: { registerTool() {}, unregisterTool() {} }
			});
			addEventListener(
				'beforeinstallprompt',
				(event) => {
					if (event.isTrusted) event.stopImmediatePropagation();
				},
				{ capture: true }
			);
		});
		await page.goto(server.url);
		await expect(page.locator('.customize-action')).toBeVisible({ timeout: 20_000 });
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			dispatchEvent(event);
		});
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const options = page.locator('#experience-options');
		const install = options.getByRole('button', { name: 'Install web app', exact: true });
		await expect(install).toBeVisible();
		await expect(install).toHaveAccessibleDescription('');
		await expect(options.getByRole('button', { name: 'AI apps', exact: true })).toBeVisible();
		await expect(
			options.getByRole('button', { name: 'Get PixelDoll Desktop…', exact: true })
		).toHaveCount(0);
	} finally {
		await server.close();
	}
});

test('an install offer captured before the module app starts remains available for a native prompt', async ({
	page
}) => {
	const release = await testRelease('install-early', '9.2.1'),
		server = await pwaServer(release);
	let releaseModules!: () => void, sawModule!: () => void;
	const modulesHeld = new Promise<void>((resolve) => {
		releaseModules = resolve;
	});
	const moduleRequested = new Promise<void>((resolve) => {
		sawModule = resolve;
	});
	try {
		await page.addInitScript(() =>
			addEventListener(
				'beforeinstallprompt',
				(event) => {
					if (event.isTrusted) event.stopImmediatePropagation();
				},
				{ capture: true }
			)
		);
		await page.route('**/assets/**', async (route) => {
			if (route.request().resourceType() === 'script') {
				sawModule();
				await modulesHeld;
			}
			await route.continue();
		});
		const navigation = page.goto(server.url, { waitUntil: 'domcontentloaded' });
		await moduleRequested;
		await expect.poll(() => page.evaluate(() => !!window.__pixeldollInstall)).toBe(true);
		await expect(page.locator('#startup-message')).toBeHidden();
		await expect(page.locator('.customize-action')).toHaveCount(0);
		const captured = await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {
					document.documentElement.dataset.pwaEarlyPrompt = 'shown';
				},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			dispatchEvent(event);
			return event.defaultPrevented && window.__pixeldollInstall?.prompt === event;
		});
		expect(captured).toBe(true);
		releaseModules();
		await navigation;
		await expect(page.locator('.customize-action')).toBeVisible({ timeout: 20_000 });
		await expect(page.locator('#startup-message')).toHaveCount(0);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const menu = page.locator('#experience-options');
		await expect(
			menu.getByRole('button', { name: 'Web app installation help…', exact: true })
		).toHaveCount(0);
		await menu.getByRole('button', { name: 'Install web app', exact: true }).click();
		await expect(page.locator('html')).toHaveAttribute('data-pwa-early-prompt', 'shown');
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(menu.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		await expect(menu.getByRole('button', { name: 'Help…', exact: true })).toBeVisible();
		await expectLoadedBuild(page, release);
	} finally {
		releaseModules();
		await server.close();
	}
});

test('installation help upgrades on a late native offer and preserves explicit prompt failure recovery', async ({
	page
}) => {
	const release = await testRelease('install-late', '9.2.2'),
		server = await pwaServer(release);
	try {
		await page.addInitScript(() =>
			addEventListener(
				'beforeinstallprompt',
				(event) => {
					if (event.isTrusted) event.stopImmediatePropagation();
				},
				{ capture: true }
			)
		);
		await openInstalled(page, server.url, release);
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		const menu = page.locator('#experience-options');
		await expect(menu.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		await expect(
			menu.getByRole('button', { name: 'Web app installation help…', exact: true })
		).toHaveCount(0);
		await menu.getByRole('button', { name: 'Help…', exact: true }).click();
		const helpMenu = page.locator('#help-options');
		await expect(helpMenu.getByRole('link', { name: 'User guide', exact: true })).toHaveAttribute(
			'href',
			'https://github.com/Shilo/PixelDoll/blob/main/docs/user-guide.md'
		);
		const reportProblem = helpMenu.getByRole('link', { name: 'Report a problem', exact: true });
		await expect(reportProblem).toHaveAttribute(
			'href',
			'https://github.com/Shilo/PixelDoll/issues/new?template=problem-report.yml'
		);
		await expect(reportProblem).toHaveAttribute('target', '_blank');
		await expect(reportProblem).toHaveAttribute('rel', 'noreferrer');
		await expect(reportProblem).toHaveAccessibleDescription('Public bug form on GitHub.');
		await helpMenu.getByRole('button', { name: 'Web app installation help…', exact: true }).click();
		const help = page.getByRole('dialog', { name: 'Web app installation help', exact: true });
		await expect(help).toContainText('A browser install prompt isn’t available in this window.');
		await expect(help.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		const atClose = await pointOf(help.getByRole('button', { name: 'Close', exact: true }));
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {
					throw new Error('Native prompt rejected for this test');
				},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			dispatchEvent(event);
		});
		await help.getByRole('button', { name: 'Install web app', exact: true }).click();
		await expect(help.getByRole('alert')).toContainText('Native prompt rejected for this test');
		await expect(help).toBeVisible();
		// The pressed button is gone: the explanation takes its focus, so the keyboard stays in the window.
		await expect(help.getByRole('alert')).toBeFocused();
		expect(await controlAt(page, atClose)).toBe('Close');
		await expect(help.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		await page.evaluate(() => {
			const event = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(event, {
				prompt: async () => {
					document.documentElement.dataset.pwaLatePrompt = 'shown';
				},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			dispatchEvent(event);
		});
		await expect(help.getByRole('alert')).toHaveCount(0);
		await help.getByRole('button', { name: 'Install web app', exact: true }).click();
		await expect(page.locator('html')).toHaveAttribute('data-pwa-late-prompt', 'shown');
		await expect(help).not.toBeVisible();
		await page.getByRole('button', { name: 'More options', exact: true }).click();
		await expect(menu.getByRole('button', { name: 'Install web app', exact: true })).toHaveCount(0);
		await expect(menu.getByRole('button', { name: 'Help…', exact: true })).toBeVisible();
		await expectLoadedBuild(page, release);
	} finally {
		await server.close();
	}
});

test('a persisted accepted generation blocks update without repeating or losing its paid request', async ({
	page
}) => {
	const a = await testRelease('job-a', '9.0.1'),
		b = await testRelease('job-b', '9.0.2'),
		server = await pwaServer(a);
	const paid: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'POST' && new URL(request.url()).hostname.endsWith('pixellab.ai'))
			paid.push(new URL(request.url()).pathname);
	});
	try {
		await openInstalled(page, server.url, a);
		const id = 'pwa-accepted-generation';
		await page.evaluate(async (id) => {
			const database = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open('pixeldoll');
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			try {
				await new Promise<void>((resolve, reject) => {
					const transaction = database.transaction('jobs', 'readwrite');
					transaction.objectStore('jobs').put(
						{
							id,
							label: 'Accepted PWA guard fixture',
							method: 'POST',
							endpoint: '/create-character-v3',
							params: {},
							inputs: [],
							requestHash: 'a'.repeat(64),
							state: 'running',
							attempts: 1,
							nextAt: 0,
							createdAt: Date.now(),
							submittedAt: Date.now(),
							jobs: [
								{ id: 'already-accepted-job', status: 'processing', done: false, results: [] }
							],
							gens: 0,
							usd: 0
						},
						id
					);
					transaction.oncomplete = () => resolve();
					transaction.onerror = () => reject(transaction.error);
				});
			} finally {
				database.close();
			}
			const channel = new BroadcastChannel('pixeldoll-queue');
			channel.postMessage({ rec: id });
			channel.close();
		}, id);
		await expect(
			page.locator('.experience-header [popovertarget="experience-options"][data-activity="busy"]')
		).toBeVisible();
		server.deploy(b);
		await (await discover(page, b)).click();
		await expect(page.getByRole('dialog', { name: 'Update paused', exact: true })).toContainText(
			'Finish or dismiss pending generation work in Activity before updating.'
		);
		await expectLoadedBuild(page, a);
		const retained = await page.evaluate(async (id) => {
			const database = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open('pixeldoll');
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			try {
				return await new Promise<{ state: string; jobs: { id: string }[] }>((resolve, reject) => {
					const read = database.transaction('jobs').objectStore('jobs').get(id);
					read.onsuccess = () => resolve(read.result);
					read.onerror = () => reject(read.error);
				});
			} finally {
				database.close();
			}
		}, id);
		expect(retained.state).toBe('running');
		expect(retained.jobs.map((job) => job.id)).toEqual(['already-accepted-job']);
		expect(paid).toEqual([]);
	} finally {
		await server.close();
	}
});

test('a busy update shields studio shortcuts after Tab leaves its disabled Close button', async ({
	page
}) => {
	const a = await testRelease('busy-a', '9.1.1'),
		b = await testRelease('busy-b', '9.1.2'),
		server = await pwaServer(a);
	try {
		await openInstalled(page, server.url, a);
		await enterStudio(page);
		// The first slot's first tile (Equipped's cells above it open a picker instead).
		const item = page.locator('.equipment-scroll section[data-group] .item-tile').first();
		const before = await item.getAttribute('aria-pressed');
		await item.click();
		const worn = before === 'true' ? 'false' : 'true';
		await expect(item).toHaveAttribute('aria-pressed', worn);
		server.deploy(b);
		const update = await discover(page, b);
		// Hold actual worker metadata I/O so the native busy dialog stays open across keyboard input.
		await page.evaluate(async (name) => {
			await new Promise<void>((resolve, reject) => {
				void navigator.locks
					.request(
						name,
						() =>
							new Promise<void>((release) => {
								Object.assign(window, { releasePwaBusyLock: release });
								resolve();
							})
					)
					.catch(reject);
			});
		}, `pixeldoll-cache-metadata:${server.url}`);
		await update.click();
		const busy = page.getByRole('dialog', { name: 'Updating PixelDoll', exact: true });
		await expect(busy).toBeVisible();
		await expect(busy.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
		await page.keyboard.press('Tab');
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
		await page.keyboard.press('Control+z');
		await expect(item).toHaveAttribute('aria-pressed', worn);
		await page.keyboard.press('Control+Alt+i');
		await expect(page.getByRole('dialog', { name: 'View frames', exact: true })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(busy).toBeVisible();
		await expect(page.locator('.experience-stage')).toBeVisible();
		await page.evaluate(() => {
			(window as unknown as { releasePwaBusyLock: () => void }).releasePwaBusyLock();
		});
		await expectLoadedBuild(page, b);
		await expect.poll(() => controllerBuild(page)).toBe(b.release.build);
	} finally {
		if (!page.isClosed())
			await page.evaluate(() => {
				(window as unknown as { releasePwaBusyLock?: () => void }).releasePwaBusyLock?.();
			});
		await server.close();
	}
});
