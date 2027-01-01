// Cloud Sync in the real app: two browser contexts are two devices sharing one fake Dropbox app folder (the unit tests'
// fake, served through route interception), on the dev server so the fake provider settings apply (lib/sync/config.ts).
// Merge rules and failure cases are unit-tested (test/unit/sync); this covers the wiring and the Settings controls.
import {
	expect,
	firefox,
	test,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
	type Route
} from '@playwright/test';
import { gunzipSync } from 'node:zlib';
import { zip } from '../../src/lib/store/zip.ts';
import { GitHubFake } from '../unit/sync/fakes/github-fake.ts';
import { DriveFake } from '../unit/sync/fakes/drive-fake.ts';
import { DropboxFake } from '../unit/sync/fakes/dropbox-fake.ts';
import { CharacterApi } from '../fixtures/character-api.ts';
import {
	controlAt,
	creationPanel,
	newItem,
	openAccount,
	openStudio,
	pointOf
} from './immersive-helpers.ts';

const baseURL = `http://127.0.0.1:${process.env.DEV_PORT ?? '5298'}`;

const PLAIN_FILE = '/favicon.svg';

/** A balance as PixelLab sends it. Without one the toolbar fails, and its error notice holds back others for 10 s. */
const BALANCE = {
	credits: { type: 'usd', usd: 0 },
	subscription: { type: 'generations', status: 'active', generations: 100, total: 100 }
};

function isolatedContext(browser: Browser) {
	const options = { baseURL, viewport: { width: 1440, height: 900 } };
	// Ephemeral WebKit on Windows can refuse IndexedDB Blob writes. Each persistent launch gets a separate temp profile.
	return browser.browserType().name() === 'webkit'
		? browser.browserType().launchPersistentContext('', options)
		: browser.newContext(options);
}

function oauthReturn(route: Route, callback: URL) {
	// Playwright's WebKit routing cannot fulfill a navigation with a redirect response.
	const url = JSON.stringify(callback.href).replaceAll('<', '\\u003c');
	return route.fulfill({
		contentType: 'text/html',
		body: `<!doctype html><script>location.replace(${url})</script>`
	});
}

async function device(
	browser: Browser,
	cloud: DropboxFake,
	{
		github,
		drive,
		realDelays
	}: { github?: GitHubFake; drive?: DriveFake; realDelays?: boolean } = {}
) {
	const context = await isolatedContext(browser);
	await context.route('https://*.pixellab.ai/**', (route) => route.abort());
	if (drive && browser.browserType().name() === 'webkit') {
		// WebKit's Playwright interceptor omits file-backed Blob bodies. Give it the same bytes in memory.
		await context.addInitScript(() => {
			const fetchRequest = globalThis.fetch.bind(globalThis);
			globalThis.fetch = async (input, init) =>
				typeof input === 'string' &&
				input.startsWith('https://www.googleapis.com/upload/drive/v3/files') &&
				init?.body instanceof Blob
					? fetchRequest(input, { ...init, body: await init.body.arrayBuffer() })
					: fetchRequest(input, init);
		});
	}
	await context.addInitScript(
		({ withGitHub, withDrive, realDelays }) => {
			localStorage.setItem('pixeldoll.agentKey', 'off');
			localStorage.setItem('pixeldoll.welcomed', '1');
			localStorage.setItem(
				'pixeldoll.devSyncConfig',
				JSON.stringify({
					dropboxAppKey: 'test-app',
					// Unit tests prove the real delays (sync/schedule.test.ts, sync/github-api.test.ts).
					...(realDelays ? {} : { timing: { saveDelayMs: 250, githubWriteGapMs: 0 } }),
					...(withDrive ? { googleClientId: 'fake-google' } : {}),
					...(withDrive || withGitHub
						? { tokenEndpoint: location.origin + '/_fake-sync-token' }
						: {}),
					...(withGitHub ? { githubClientId: 'fake-github' } : {})
				})
			);
		},
		{ withGitHub: !!github, withDrive: !!drive, realDelays }
	);
	await context.route(/^https:\/\/(api|content)\.dropboxapi\.com\//, async (route) => {
		const request = route.request();
		if (new URL(request.url()).pathname === '/oauth2/token')
			return route.fulfill({
				json: {
					access_token: 'fake-access',
					token_type: 'bearer',
					expires_in: 14400,
					refresh_token: 'fake-refresh'
				}
			});
		const response = await cloud.fetch(request.url(), {
			method: request.method(),
			headers: await request.allHeaders(),
			body: request.postDataBuffer() ? new Uint8Array(request.postDataBuffer()!) : undefined
		});
		await route.fulfill({
			status: response.status,
			headers: Object.fromEntries(response.headers),
			body: Buffer.from(await response.arrayBuffer())
		});
	});
	if (drive) {
		await context.route('https://accounts.google.com/o/oauth2/v2/auth**', (route) => {
			const asked = new URL(route.request().url());
			expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
			const back = new URL(asked.searchParams.get('redirect_uri')!);
			back.searchParams.set('code', 'fake-drive-code');
			back.searchParams.set('state', asked.searchParams.get('state')!);
			return oauthReturn(route, back);
		});
		await context.route('**/_fake-sync-token/*', (route) => {
			const claims = Buffer.from(
				JSON.stringify({ sub: 'fake-google-id', email: 'drive@example.com' })
			).toString('base64url');
			return route.fulfill({
				json: {
					access_token: 'fake-access',
					refresh_token: 'fake-refresh',
					expires_in: 3600,
					scope: 'https://www.googleapis.com/auth/drive.file',
					id_token: `test.${claims}.test`
				}
			});
		});
		await context.route('https://www.googleapis.com/**', async (route) => {
			const request = route.request();
			const response = await drive.fetch(request.url(), {
				method: request.method(),
				headers: await request.allHeaders(),
				body: request.postDataBuffer() ? new Uint8Array(request.postDataBuffer()!) : undefined
			});
			await route.fulfill({
				status: response.status,
				headers: Object.fromEntries(response.headers),
				body: Buffer.from(await response.arrayBuffer())
			});
		});
	}
	if (github) {
		await context.route('https://github.com/login/oauth/authorize**', (route) => {
			const asked = new URL(route.request().url());
			const back = new URL(asked.searchParams.get('redirect_uri')!);
			back.searchParams.set('code', 'fake-github-code');
			back.searchParams.set('state', asked.searchParams.get('state')!);
			return oauthReturn(route, back);
		});
		await context.route('**/_fake-sync-token/github/**', (route) =>
			route.fulfill({
				json: {
					access_token: 'fake-github-access',
					refresh_token: 'fake-github-refresh',
					expires_in: 28800
				}
			})
		);
		await context.route('https://api.github.com/**', async (route) => {
			const request = route.request();
			if (new URL(request.url()).pathname === '/user')
				return route.fulfill({ json: { login: 'test-collaborator', id: 287 } });
			const response = await github.fetch(request.url(), {
				method: request.method(),
				headers: await request.allHeaders(),
				body: request.postData() ?? undefined
			});
			await route.fulfill({
				status: response.status,
				headers: Object.fromEntries(response.headers),
				body: Buffer.from(await response.arrayBuffer())
			});
		});
	}
	return context;
}

/** Connect without a sign-in page: a sign-in saved before encryption, which the app upgrades when it reads it. */
async function connected(context: BrowserContext) {
	const page = await context.newPage();
	await page.goto(PLAIN_FILE); // storage of this origin without starting the app twice
	await connectStoredDropbox(page);
	return page;
}

async function connectStoredDropbox(page: Page) {
	await page.evaluate(async () => {
		const storePath = '/src/lib/sync/core/store.ts';
		const { IndexedSyncStore } = await import(storePath);
		await new IndexedSyncStore().put('kv', 'credentials', {
			provider: 'dropbox',
			refreshToken: 'fake-refresh',
			accountId: 'dbid:test-account',
			email: 'player@example.com'
		});
		localStorage.setItem('pixeldoll.cloudSync', '1');
	});
	await openStudio(page, '/');
}

async function showCharacters(page: Page) {
	const button = page.getByRole('button', { name: 'Characters', exact: true });
	if (await button.isVisible()) await button.click();
}

const characterActions = (page: Page, name: string) =>
	page.getByRole('button', { name: `More actions for ${name}`, exact: true });

async function copyDemo(page: Page) {
	await showCharacters(page);
	await characterActions(page, 'Adventurer (demo)').click();
	await page.getByRole('menuitem', { name: 'Make editable copy', exact: true }).click();
	await expect(characterActions(page, 'Adventurer copy')).toBeVisible();
}

async function renameCharacter(page: Page, previous: string, next: string) {
	await showCharacters(page);
	await characterActions(page, previous).click();
	await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Rename character', exact: true });
	await dialog.getByRole('textbox', { name: 'Display name' }).fill(next);
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(characterActions(page, next)).toBeVisible();
}

/** Use real demo artwork but model an independently generated character with a different record ID. */
async function seedIndependentCharacter(page: Page, name: string) {
	await copyDemo(page);
	await renameCharacter(page, 'Adventurer copy', name);
	await page.evaluate(async (name) => {
		const dbPath = '/src/lib/store/db.ts';
		const standingPath = '/src/lib/store/standing-archive.ts';
		const db = await import(dbPath);
		const { rebindCopiedCharacter } = await import(standingPath);
		const record = (await db.all('projects')).find(
			(value: { manifest?: { name?: string } }) => value?.manifest?.name === name
		);
		if (!record) throw new Error('Missing independent character fixture');
		const original = record.id;
		record.id = `rig-${crypto.randomUUID()}`;
		rebindCopiedCharacter(record, original, record.id);
		await db.put('projects', record.id, record);
		await db.del('projects', original);
	}, name);
	await openStudio(page, '/');
}

const uploaded = (cloud: DropboxFake) =>
	[...cloud.files.keys()].some((path) => path.startsWith('/devices/'));

async function openCloudSync(page: Page) {
	await page.getByRole('button', { name: 'More options', exact: true }).click();
	await page
		.getByRole('button', { name: /^Settings…(?: Cloud Sync needs your attention)?$/ })
		.click();
	const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
	await settings.getByRole('button', { name: 'Cloud Sync' }).click();
	return settings;
}

test('a character saved on one device appears on another, and an edit there comes back', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	const desktop = await connected(await device(browser, cloud));
	await copyDemo(desktop);
	await renameCharacter(desktop, 'Adventurer copy', 'Synced hero');
	await expect
		.poll(() => cloudText(cloud, { publishedOnly: true }).includes('Synced hero'), {
			timeout: 30_000
		})
		.toBe(true);

	const phone = await (await device(browser, cloud)).newPage();
	await phone.setViewportSize({ width: 390, height: 844 });
	await openStudio(phone, '/');
	await seedIndependentCharacter(phone, 'Existing phone character');
	// The list shows a downloaded character while the rest of the pass, here its uploads, is still running.
	let releaseUploads!: () => void;
	const uploadsHeld = new Promise<void>((resolve) => (releaseUploads = resolve));
	const holdUploads = async (route: Route) => {
		await uploadsHeld;
		await route.fallback();
	};
	await phone.route('https://content.dropboxapi.com/2/files/upload**', holdUploads);
	await connectStoredDropbox(phone);
	await showCharacters(phone);
	await expect(characterActions(phone, 'Existing phone character')).toBeVisible();
	await expect(characterActions(phone, 'Synced hero')).toBeVisible({ timeout: 30_000 });
	releaseUploads();
	await phone.context().setOffline(true);
	try {
		await renameCharacter(phone, 'Synced hero', 'Renamed on the phone');
		expect(cloudText(cloud)).not.toContain('Renamed on the phone');
	} finally {
		await phone.context().setOffline(false);
	}
	await expect
		.poll(() => cloudText(cloud, { publishedOnly: true }).includes('Renamed on the phone'), {
			timeout: 30_000
		})
		.toBe(true);
	await openStudio(desktop, '/');
	await showCharacters(desktop);
	await expect(characterActions(desktop, 'Renamed on the phone')).toBeVisible({ timeout: 30_000 });
	await expect(characterActions(desktop, 'Existing phone character')).toBeVisible({
		timeout: 30_000
	});
	await phone.context().close();

	const archive = await zip(
		[...cloud.files].map(([path, file]) => ({
			name: `team-repo-main/pixeldoll-sync${path}`,
			data: file.bytes
		}))
	);
	await desktop.context().close();
	const restored = await connected(await device(browser, cloud));
	const history = await openCloudSync(restored);
	await history
		.getByLabel('Character', { exact: true })
		.selectOption({ label: 'Renamed on the phone' });
	// Settings can cover or unmount the character list. Verify the restored data in IndexedDB.
	expect(
		await restored.evaluate(async () => {
			const dbPath = '/src/lib/store/db.ts';
			const { all } = await import(dbPath);
			return (await all('projects')).some(
				(record: { manifest?: { name?: string; items?: unknown[] } }) =>
					record.manifest?.name === 'Renamed on the phone' &&
					(record.manifest.items?.length ?? 0) > 0
			);
		})
	).toBe(true);
	await history.getByRole('button', { name: 'Restore…', exact: true }).first().click();
	await restored
		.getByRole('alertdialog', { name: /Restore the version from/ })
		.getByRole('button', { name: 'Restore', exact: true })
		.click();
	await expect(history.getByText('Version restored.', { exact: true })).toBeVisible();
	await history.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(restored);
	await expect(characterActions(restored, 'Synced hero')).toBeVisible();
	await characterActions(restored, 'Synced hero').click();
	await restored.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	await restored
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await expect
		.poll(() => cloudText(cloud, { publishedOnly: true }).includes('"deleted":true'), {
			timeout: 30_000
		})
		.toBe(true);
	await restored.context().close();

	const clean = await connected(await device(browser, cloud));
	await clean.setViewportSize({ width: 390, height: 844 });
	const cleanSettings = await openCloudSync(clean);
	await expect(
		cleanSettings.getByRole('option', { name: 'Existing phone character', exact: true })
	).toBeAttached({ timeout: 30_000 });
	await cleanSettings.getByRole('button', { name: 'Recover from cloud', exact: true }).click();
	const cloudRecovery = cleanSettings.getByRole('region', { name: 'Cloud Sync' });
	await cloudRecovery.getByRole('button', { name: 'Recover from cloud', exact: true }).click();
	const deleted = cloudRecovery.getByRole('option', { name: /Synced hero|Renamed on the phone/ });
	await expect(deleted).toBeAttached({ timeout: 30_000 });
	await cloudRecovery
		.getByRole('combobox', { name: 'Character', exact: true })
		.selectOption((await deleted.getAttribute('value'))!);
	const savedVersion = cloudRecovery.getByRole('combobox', { name: 'Saved version', exact: true });
	const hero = savedVersion.getByRole('option', { name: /Synced hero/ }).first();
	await expect(hero).toBeAttached();
	await savedVersion.selectOption((await hero.getAttribute('value'))!);
	await cloudRecovery.getByRole('button', { name: 'Restore Synced hero', exact: true }).click();
	await expect(cloudRecovery.getByText('Version restored.', { exact: true })).toBeVisible({
		timeout: 30_000
	});
	await cleanSettings.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(clean);
	await expect(characterActions(clean, 'Synced hero')).toBeVisible();
	await clean.context().close();

	const recovered = await (await device(browser, cloud)).newPage();
	await openStudio(recovered, '/');
	const recovery = await openCloudSync(recovered);
	const selecting = recovered.waitForEvent('filechooser');
	await recovery.getByRole('button', { name: 'Import a downloaded copy' }).click();
	await (
		await selecting
	).setFiles({
		name: 'team-repo-main.zip',
		mimeType: 'application/zip',
		buffer: Buffer.from(archive)
	});
	await expect(recovery.getByText('Added 2 characters.', { exact: true })).toBeVisible();
	await recovery.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(recovered);
	await expect(characterActions(recovered, 'Renamed on the phone')).toBeVisible();
	await expect(characterActions(recovered, 'Existing phone character')).toBeVisible();
	await recovered.context().close();
});

test('joining with an independently edited copy of the same character can keep both versions', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	const desktop = await connected(await device(browser, cloud));
	await copyDemo(desktop);
	await renameCharacter(desktop, 'Adventurer copy', 'Desktop original');
	await expect
		.poll(() => cloudText(cloud).includes('Desktop original'), { timeout: 30_000 })
		.toBe(true);

	const phone = await (await device(browser, cloud)).newPage();
	await phone.setViewportSize({ width: 390, height: 844 });
	await openStudio(phone, '/');
	// The built-in demo copy gets the same record ID in each browser.
	await copyDemo(phone);
	await renameCharacter(phone, 'Adventurer copy', 'Phone original');
	await connectStoredDropbox(phone);
	const attention = phone
		.getByRole('banner')
		.getByText('Cloud Sync needs your attention', { exact: true });
	await expect(attention).toBeAttached({
		timeout: 30_000
	});
	const settings = await openCloudSync(phone);
	await expect(settings.getByText('The whole character', { exact: true })).toBeVisible({
		timeout: 30_000
	});
	await settings.getByRole('button', { name: 'Keep both', exact: true }).click();
	await expect(settings.getByText('The whole character', { exact: true })).toHaveCount(0);
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(phone);
	await expect(characterActions(phone, 'Desktop original')).toBeVisible();
	await expect(characterActions(phone, 'Phone original')).toBeVisible();
	await openStudio(desktop, '/');
	await showCharacters(desktop);
	await expect(characterActions(desktop, 'Desktop original')).toBeVisible({ timeout: 30_000 });
	await expect(characterActions(desktop, 'Phone original')).toBeVisible({ timeout: 30_000 });
	await phone.context().close();
	await desktop.context().close();
});

test('phone generation reaches an already-open desktop without losing the desktop edit', async ({
	browser
}, testInfo) => {
	test.setTimeout(120_000);
	const cloud = new DropboxFake();
	const desktopContext = await device(browser, cloud);
	const separateBrowser =
		testInfo.project.name === 'chromium-to-firefox' ? await firefox.launch() : undefined;
	const phoneContext = await device(separateBrowser ?? browser, cloud);
	await desktopContext.addInitScript(fakeVisibility);
	let release!: () => void;
	let started!: () => void;
	const drawing = new Promise<void>((resolve) => (release = resolve));
	const requestStarted = new Promise<void>((resolve) => (started = resolve));
	const api = new CharacterApi();
	await phoneContext.route('https://*.pixellab.ai/**', async (route) => {
		const request = route.request();
		if (new URL(request.url()).pathname === '/v2/create-character-v3') {
			started();
			await drawing;
		}
		const response = await api.handle(request.method(), request.url(), request.postDataJSON());
		await route.fulfill({
			status: response.status,
			headers: Object.fromEntries(response.headers),
			body: Buffer.from(await response.arrayBuffer())
		});
	});
	try {
		const desktop = await connected(desktopContext);
		await copyDemo(desktop);
		await expect
			.poll(() => cloudText(cloud).includes('Adventurer copy'), { timeout: 30_000 })
			.toBe(true);
		const phone = await phoneContext.newPage();
		await phone.setViewportSize({ width: 390, height: 844 });
		await openStudio(phone, '/');
		await connectStoredDropbox(phone);
		await showCharacters(phone);
		await expect(characterActions(phone, 'Adventurer copy')).toBeVisible({ timeout: 30_000 });
		await openAccount(phone);
		const connect = phone.getByRole('dialog', { name: 'Connect PixelLab' });
		await connect.getByLabel('Paste your Secret API key', { exact: true }).fill('test-fixture');
		await connect.getByRole('button', { name: 'Connect', exact: true }).click();
		await expect(connect).toBeHidden();
		await phone.getByRole('button', { name: 'New character', exact: true }).click();
		const sheet = phone.getByRole('region', { name: 'New character', exact: true });
		await sheet
			.getByRole('textbox', { name: 'Character name (optional)', exact: true })
			.fill('Generated on the phone');
		await sheet
			.getByRole('textbox', { name: 'Describe the character', exact: true })
			.fill('A plain human');
		await sheet.getByRole('radio', { name: 'Side-scroller 2', exact: true }).click();
		await sheet.getByRole('button', { name: 'Create character', exact: true }).click();
		await requestStarted;
		await renameCharacter(desktop, 'Adventurer copy', 'Edited during generation');
		await expect
			.poll(() => cloudText(cloud).includes('Edited during generation'), { timeout: 30_000 })
			.toBe(true);
		release();
		await sheet
			.getByRole('button', { name: 'Open character', exact: true })
			.click({ timeout: 60_000 });
		await expect
			.poll(() => cloudText(cloud).includes('Generated on the phone'), { timeout: 30_000 })
			.toBe(true);
		// Returning to the still-open desktop is a pull trigger, independent of the idle poll interval.
		await setVisibility(desktop, 'hidden');
		await setVisibility(desktop, 'visible');
		await expect(characterActions(desktop, 'Generated on the phone')).toBeVisible({
			timeout: 30_000
		});
		await expect(characterActions(desktop, 'Edited during generation')).toBeVisible();
		await showCharacters(phone);
		await expect(characterActions(phone, 'Edited during generation')).toBeVisible({
			timeout: 30_000
		});
		expect(api.calls.filter(({ path }) => path === '/v2/create-character-v3')).toHaveLength(1);
	} finally {
		release();
		await Promise.all([desktopContext.close(), phoneContext.close()]);
		await separateBrowser?.close();
	}
});

test('Cloud Sync settings on a phone: sign-in round trip, status and disconnect', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	const context = await device(browser, cloud);
	let allowDropbox = false;
	// Return a refusal first, then an authorization code on the user's retry.
	await context.route('https://www.dropbox.com/oauth2/authorize**', (route) => {
		const asked = new URL(route.request().url());
		expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
		expect(asked.searchParams.get('token_access_type')).toBe('offline');
		const back = new URL(asked.searchParams.get('redirect_uri')!);
		if (allowDropbox) back.searchParams.set('code', 'fake-code');
		else back.searchParams.set('error', 'temporarily_unavailable');
		back.searchParams.set('state', asked.searchParams.get('state')!);
		return oauthReturn(route, back);
	});
	const page = await context.newPage();
	await page.setViewportSize({ width: 390, height: 844 });
	await openStudio(page, '/');
	// Two IndexedDB connections trying to consume the same persisted sign-in can only read it once.
	const takes = await page.evaluate(async () => {
		const storePath = '/src/lib/sync/core/store.ts';
		const { IndexedSyncStore } = await import(storePath);
		const first = new IndexedSyncStore();
		const second = new IndexedSyncStore();
		const key = 'auth:pending:race-test';
		await first.put('kv', key, { provider: 'dropbox' });
		return Promise.all([first.take('kv', key), second.take('kv', key)]);
	});
	expect(takes.filter(Boolean)).toEqual([{ provider: 'dropbox' }]);
	// Character import offers Cloud Sync setup only while this device is not connected.
	await page.getByRole('button', { name: 'Characters', exact: true }).click();
	await page.getByRole('button', { name: 'New character', exact: true }).click();
	const fromCloudSync = page.locator('[data-trail="newCharacter.cloudSync"]');
	const importCharacter = page.getByRole('button', { name: 'Import character', exact: true });
	await importCharacter.click();
	await expect(fromCloudSync).toBeVisible();
	await page.keyboard.press('Escape');
	let settings = await openCloudSync(page);
	await settings.getByRole('button', { name: 'Connect Dropbox' }).click();
	await expect(settings.getByRole('alert')).toContainText(
		'Dropbox sign-in didn’t finish. Try again later.'
	);
	await expect(settings.getByText('Saved on this device')).toBeVisible();
	await page.waitForURL((url) => !url.searchParams.has('error') && !url.searchParams.has('state'));
	allowDropbox = true;
	await Promise.all([
		page.waitForResponse('https://api.dropboxapi.com/oauth2/token'),
		settings.getByRole('button', { name: 'Connect Dropbox' }).click()
	]);
	await page.waitForURL((url) => !url.searchParams.has('code'));
	settings = await openCloudSync(page);
	await expect(settings.getByText('someone@example.com')).toBeVisible();
	await expect(settings.getByText('Saved to the cloud')).toBeVisible();
	expect(page.url()).not.toContain('state=');
	await expect(page.locator('.experience-header [data-trail="creation.import"]')).toBeAttached();
	await expect(fromCloudSync).toHaveCount(0);

	await settings.getByRole('button', { name: 'Delete cloud copy…', exact: true }).click();
	const deletion = page.getByRole('alertdialog', { name: 'Delete the cloud copy?' });
	await expect(deletion.getByText('someone@example.com')).toBeVisible();
	cloud.email = 'replacement@example.com';
	// Simulate another tab replacing the connection while this device is confirming deletion.
	await page.evaluate(async () => {
		const storePath = '/src/lib/sync/core/store.ts';
		const { IndexedSyncStore } = await import(storePath);
		await new IndexedSyncStore().put('kv', 'credentials', {
			provider: 'dropbox',
			accountId: 'dbid:replacement',
			refreshToken: 'replacement-refresh'
		});
		const channel = new BroadcastChannel('pixeldoll:sync');
		channel.postMessage({ connected: true });
		channel.close();
	});
	await expect(settings.getByText('replacement@example.com')).toBeVisible();
	await deletion.getByRole('button', { name: 'Delete cloud copy', exact: true }).click();
	await deletion.getByRole('button', { name: 'Confirm', exact: true }).press('Enter');
	await expect(
		deletion.getByText('The connection changed while checking. Try again.')
	).toBeVisible();
	await deletion.getByRole('button', { name: 'Cancel', exact: true }).click();

	await Promise.all([
		page.waitForRequest('https://api.dropboxapi.com/2/auth/token/revoke'),
		settings.getByRole('button', { name: 'Disconnect this device' }).click()
	]);
	await expect(settings.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
	expect(uploaded(cloud)).toBe(true); // the cloud copy stays
	await expect(fromCloudSync.first()).toBeAttached();
	await context.close();
});

test('a phone sign-in that returns to another storage context offers a safe retry', async ({
	browser
}) => {
	const context = await device(browser, new DropboxFake());
	try {
		let exchanges = 0;
		context.on('request', (request) => {
			if (
				request.url() === 'https://api.dropboxapi.com/oauth2/token' &&
				new URLSearchParams(request.postData() ?? '').get('grant_type') === 'authorization_code'
			)
				exchanges++;
		});
		const page = await context.newPage();
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/?code=fake-code&state=from-another-profile');
		await page.waitForURL((url) => !url.searchParams.has('state') && !url.searchParams.has('code'));
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		const recovery = settings.getByText(
			'Sign-in couldn’t finish here. Start again in the browser tab or Home Screen app where you want to connect.'
		);
		await expect(recovery).toBeVisible();
		await expect(settings.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
		expect(exchanges).toBe(0);
		await settings.getByRole('button', { name: 'Close', exact: true }).click();

		await connectStoredDropbox(page);
		await page.goto('/?code=fake-code&state=already-connected');
		await expect(recovery).toBeVisible();
		// Dropbox's address is read again instead of the saved one, and nothing readable stays in storage.
		await expect(settings.getByText('someone@example.com', { exact: true })).toBeVisible();
		const saved = await page.evaluate(async () => {
			const storePath = '/src/lib/sync/core/store.ts';
			const { IndexedSyncStore } = await import(storePath);
			return JSON.stringify(await new IndexedSyncStore().get('kv', 'credentials'));
		});
		expect(saved).toContain('dbid:test-account');
		expect(saved).not.toMatch(/fake-refresh|@example/);
		await expect(settings.getByText('Saved to the cloud', { exact: false })).toBeVisible();
		expect(exchanges).toBe(0);

		// Returning to a restored Customize leaves the code in no history entry behind it.
		await page.evaluate(() => {
			localStorage.setItem(
				'pixeldoll.studio.destination',
				JSON.stringify({ project: 'fixture:s2' })
			);
		});
		const returned = await context.newPage();
		await returned.goto('/?code=fake-code&state=used-in-customize');
		const returnedSettings = returned.getByRole('dialog', { name: 'Settings', exact: true });
		await returnedSettings.getByRole('button', { name: 'Close', exact: true }).click();
		expect(returned.url()).not.toContain('code=');
		await returned.locator('.header-back').click();
		await expect(returned.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible();
		await expect.poll(() => returned.evaluate(() => history.state?.projectId)).toBe('');
		expect(returned.url()).not.toContain('code=');
	} finally {
		await context.close();
	}
});

test('a sign-in interrupted by a reload asks to start again', async ({ browser }) => {
	const context = await device(browser, new DropboxFake());
	try {
		const page = await context.newPage();
		// The reload comes before Cloud Sync has loaded, so nothing used the code.
		const client = /\/src\/lib\/sync\/client\.ts/;
		await page.route(client, (route) => route.abort());
		const blocked = page.waitForEvent('requestfailed', (request) => client.test(request.url()));
		await page.goto('/?code=fake-code&state=slow-start');
		await blocked;
		expect(page.url()).not.toContain('code=');
		expect(
			await page.evaluate(() => JSON.stringify([history.state, { ...sessionStorage }]))
		).not.toMatch(/fake-code|slow-start/);
		await page.unroute(client);
		await page.reload();
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		await expect(settings.getByRole('alert')).toHaveText(
			'Sign-in was interrupted. If the account you chose isn’t connected, start again.'
		);
		await expect(settings.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
		await page.reload();
		await expect(page.locator('.customize-action').or(page.locator('.world-stage'))).toBeVisible();
		await expect(settings).toHaveCount(0);
	} finally {
		await context.close();
	}
});

test('Google Drive syncs a character and recovers it from Trash on a clean device', async ({
	browser
}) => {
	// Three isolated profiles navigate through sign-in and sync in sequence.
	test.setTimeout(210_000);
	const drive = new DriveFake();
	async function signIn(page: Page) {
		await openStudio(page, '/');
		const settings = await openCloudSync(page);
		await Promise.all([
			page.waitForResponse((r) => new URL(r.url()).pathname === '/_fake-sync-token/exchange'),
			settings.getByRole('button', { name: 'Connect Google Drive' }).click()
		]);
	}
	const first = await (await device(browser, new DropboxFake(), { drive })).newPage();
	await signIn(first);
	let settings = await openCloudSync(first);
	await expect(settings.getByText('drive@example.com')).toBeVisible();
	await expect(settings.getByText('Saved to the cloud')).toBeVisible({ timeout: 30_000 });
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	let uploads = 0;
	let release!: () => void;
	const hold = new Promise<void>((resolve) => (release = resolve));
	await first
		.context()
		.route('https://www.googleapis.com/upload/drive/v3/files**', async (route) => {
			if (route.request().method() === 'POST' && ++uploads === 2) await hold;
			await route.fallback();
		});
	await copyDemo(first);
	try {
		settings = await openCloudSync(first);
		await expect(settings.getByRole('progressbar')).toBeVisible();
		await expect(settings.getByText('Files uploaded this sync: 1', { exact: true })).toBeVisible();
	} finally {
		release();
	}
	await expect(settings.getByRole('progressbar')).toBeHidden({ timeout: 30_000 });
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await expect
		.poll(
			() =>
				[...drive.nodes.values()].some(
					({ name, bytes }) =>
						/^[0-9a-f]{32}\.json$/.test(name) &&
						bytes &&
						new TextDecoder().decode(bytes).includes('"rig-')
				),
			{ timeout: 30_000 }
		)
		.toBe(true);

	const secondContext = await device(browser, new DropboxFake(), { drive });
	let downloads = 0;
	let releaseDownloads!: () => void;
	const holdDownloads = new Promise<void>((resolve) => (releaseDownloads = resolve));
	await secondContext.route('https://www.googleapis.com/drive/v3/files/**', async (route) => {
		const url = new URL(route.request().url());
		const file = drive.nodes.get(url.pathname.split('/').at(-1) ?? '');
		if (
			url.searchParams.get('alt') === 'media' &&
			file?.parents.some((parent) => drive.nodes.get(parent)?.name === 'objects') &&
			++downloads > 1
		)
			await holdDownloads;
		await route.fallback();
	});
	const second = await secondContext.newPage();
	try {
		await openStudio(second, '/');
		await seedIndependentCharacter(second, 'Existing Drive device character');
		await signIn(second);
		settings = await openCloudSync(second);
		await expect(settings.getByText('drive@example.com')).toBeVisible();
		await expect(settings.getByRole('progressbar')).toBeVisible();
		await expect(
			settings.getByText('Items downloaded this sync: 1', { exact: true })
		).toBeVisible();
	} finally {
		releaseDownloads();
	}
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(second);
	await expect(characterActions(second, 'Adventurer copy')).toBeVisible({ timeout: 30_000 });
	await expect(characterActions(second, 'Existing Drive device character')).toBeVisible();
	await openStudio(first, '/');
	await showCharacters(first);
	await expect(characterActions(first, 'Existing Drive device character')).toBeVisible({
		timeout: 30_000
	});

	await characterActions(first, 'Adventurer copy').click();
	await first.getByRole('menuitem', { name: 'Move to Trash…', exact: true }).click();
	await first
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Move to Trash', exact: true })
		.click();
	await openStudio(second, '/');
	await showCharacters(second);
	await expect(characterActions(second, 'Existing Drive device character')).toBeVisible();
	await expect(characterActions(second, 'Adventurer copy')).toBeHidden({ timeout: 30_000 });

	const clean = await (await device(browser, new DropboxFake(), { drive })).newPage();
	await signIn(clean);
	const cleanSettings = await openCloudSync(clean);
	await expect(
		cleanSettings.getByRole('option', { name: 'Existing Drive device character', exact: true })
	).toBeAttached({ timeout: 30_000 });
	await cleanSettings.getByRole('button', { name: 'Recover from cloud', exact: true }).click();
	const recovery = cleanSettings.getByRole('region', { name: 'Cloud Sync' });
	await recovery.getByRole('button', { name: 'Recover from cloud', exact: true }).click();
	const deleted = recovery.getByRole('option', { name: /Adventurer copy/ });
	await expect(deleted).toBeAttached({ timeout: 30_000 });
	await recovery
		.getByRole('combobox', { name: 'Character', exact: true })
		.selectOption((await deleted.getAttribute('value'))!);
	const versions = recovery.getByRole('combobox', { name: 'Saved version', exact: true });
	const saved = versions.getByRole('option', { name: /Adventurer copy/ }).first();
	await expect(saved).toBeAttached();
	await versions.selectOption((await saved.getAttribute('value'))!);
	await recovery.getByRole('button', { name: 'Restore Adventurer copy', exact: true }).click();
	await expect(recovery.getByText('Version restored.', { exact: true })).toBeVisible();
	// The device started with an empty library (as after a browser erased it): its list shows what arrived, without a reload.
	await cleanSettings.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(clean);
	await expect(characterActions(clean, 'Existing Drive device character')).toBeVisible({
		timeout: 30_000
	});
	await expect(characterActions(clean, 'Adventurer copy')).toBeVisible({ timeout: 30_000 });
	await openStudio(second, '/');
	await showCharacters(second);
	await expect(characterActions(second, 'Adventurer copy')).toBeVisible({ timeout: 30_000 });
	await expect(characterActions(second, 'Existing Drive device character')).toBeVisible();
	await clean.context().close();
	await first.context().close();
	await second.context().close();
});

test('one Cloud Sync setup toast follows a saved character into restored Customize', async ({
	browser
}) => {
	const context = await device(browser, new DropboxFake());
	try {
		const page = await context.newPage();
		await page.setViewportSize({ width: 320, height: 568 });
		await openStudio(page, '/');
		const notice = page.locator('.cloud-reminder');
		const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
		await expect(notice).toHaveCount(0);

		await showCharacters(page);
		const library = page.getByRole('complementary', { name: 'Your characters' });
		await expect(library.getByRole('button', { name: 'Cloud Sync…', exact: true })).toHaveCount(0);
		await openCloudSync(page);
		await expect(settings.getByRole('button', { name: 'Import a downloaded copy' })).toBeVisible();
		await settings.getByRole('button', { name: 'Close', exact: true }).click();

		await copyDemo(page);
		const copyFeedback = page
			.locator('.studio-toast')
			.filter({ hasText: 'Opened your editable copy' });
		await expect(copyFeedback).toBeVisible();
		await expect(notice).toHaveCount(0);
		await copyFeedback.getByRole('button', { name: 'Dismiss notification' }).click();
		await expect(notice).toBeVisible();
		await expect(page.locator('[data-tip="cloud-sync"]')).toHaveCount(0);
		await page.locator('.customize-action').click();
		const exportButton = page.getByRole('button', { name: 'Export', exact: true });
		await expect(exportButton).toBeEnabled();
		const reloadCustomize = async () => {
			await page.reload();
			await expect(page.getByRole('button', { name: 'Characters', exact: true })).toBeVisible();
			// A cold restore decodes the saved character before the reminder can appear.
			await expect(exportButton).toBeEnabled({ timeout: 30_000 });
		};
		await reloadCustomize();
		await expect(notice).toBeVisible({ timeout: 15_000 });
		const reminderMessage = notice.getByRole('status');
		await expect(reminderMessage).toHaveText(
			'Save online backups and use your characters across devices.'
		);
		const messageBox = await reminderMessage.boundingBox();
		if (!messageBox) throw new Error('The Cloud Sync reminder message has no visible bounds.');
		await page.mouse.click(
			messageBox.x + messageBox.width / 2,
			messageBox.y + messageBox.height / 2
		);
		await expect(notice).toBeVisible();
		await expect(settings).toHaveCount(0);
		await page.clock.install();
		await page.clock.fastForward(30_000);
		await expect(notice).toBeVisible();

		for (const viewport of [
			{ width: 320, height: 568 },
			{ width: 568, height: 320 }
		]) {
			await page.setViewportSize(viewport);
			for (const name of ['Cloud Sync', 'Download backup', 'Don’t remind', 'Remind me later']) {
				const action = notice.getByRole('button', { name, exact: true });
				await expect(action).toBeInViewport({ ratio: 1 });
				await action.click({ trial: true });
			}
			const alignment = await notice.locator('.backup-notice-actions').evaluate((row) => {
				const [setup, download, stop] = Array.from(row.querySelectorAll('button'));
				const rects = [setup, download, stop].map((button) => button.getBoundingClientRect());
				return {
					topSpread:
						Math.max(...rects.map((rect) => rect.top)) - Math.min(...rects.map((rect) => rect.top)),
					setupVariant: setup.getAttribute('data-variant'),
					iconOnly: download.textContent?.trim() === '',
					targetSize: Math.min(...rects.flatMap((rect) => [rect.width, rect.height]))
				};
			});
			expect(alignment.topSpread).toBeLessThan(1);
			expect(alignment.setupVariant).toBe('primary');
			expect(alignment.iconOnly).toBe(true);
			expect(alignment.targetSize).toBeGreaterThanOrEqual(44);
			const closeBox = await notice.getByRole('button', { name: 'Remind me later' }).boundingBox();
			expect(closeBox?.width).toBeGreaterThanOrEqual(44);
			expect(closeBox?.height).toBeGreaterThanOrEqual(44);
			const playback = page.getByRole('toolbar', { name: 'Preview controls', exact: true });
			await playback.getByRole('button', { name: /^Move:/ }).click({ trial: true });
		}

		// A longer translation can exceed the stage's toast height on a small screen.
		await page.setViewportSize({ width: 320, height: 500 });
		const selectLocale = (locale: string) =>
			page.evaluate(async (id) => {
				const path = '/src/lib/i18n.ts';
				await (await import(path)).selectLanguage(id);
			}, locale);
		await selectLocale('es');
		const region = page.locator('.bu-toast-region').filter({ has: notice });
		await expect
			.poll(() => region.evaluate((el) => el.scrollHeight - el.clientHeight))
			.toBeGreaterThan(0);
		await region.hover({ position: { x: 24, y: 24 } });
		await page.mouse.wheel(0, 200);
		await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		for (const name of [
			'Sincronización en la nube',
			'Descargar copia',
			'No recordar',
			'Recordármelo más tarde'
		])
			await notice.getByRole('button', { name, exact: true }).click({ trial: true });
		await selectLocale('en');
		await page.setViewportSize({ width: 320, height: 568 });

		const [backup] = await Promise.all([
			page.waitForEvent('download'),
			notice.getByRole('button', { name: 'Download backup', exact: true }).click()
		]);
		expect(backup.suggestedFilename()).toMatch(/\.backup\.zip$/);
		await expect(notice).toBeVisible();
		await notice.getByRole('button', { name: 'Cloud Sync', exact: true }).click();
		await expect(settings.getByRole('button', { name: 'Connect Dropbox' })).toBeVisible();
		await expect(notice).toHaveCount(0);
		await settings.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(notice).toHaveCount(0);
		await reloadCustomize();
		await expect(notice).toBeVisible({ timeout: 15_000 });

		await notice.getByRole('button', { name: 'Remind me later', exact: true }).click();
		await reloadCustomize();
		await expect(notice).toHaveCount(0);
		await page.clock.setFixedTime(Date.now() + 25 * 60 * 60 * 1000);
		await reloadCustomize();
		await expect(notice).toBeVisible({ timeout: 15_000 });
		await notice.getByRole('button', { name: 'Don’t remind', exact: true }).click();
		await reloadCustomize();
		await expect(notice).toHaveCount(0);
		// Wide enough for Settings to list its sections beside the open one.
		await page.setViewportSize({ width: 1024, height: 768 });
		await openCloudSync(page);
		// The reminder's backup download counts as this device's latest recovery point.
		await settings.getByRole('button', { name: 'Library', exact: true }).click();
		await expect(settings.getByText(/^Last backup on this device: /)).toBeVisible();
		await settings.getByRole('button', { name: 'Close', exact: true }).click();

		// Claude's desktop browser keeps site data in memory: its warning overrides Don't remind, offers no way to silence it for
		// good, and comes back on every visit.
		// PixelLab answers every request at once, so work that the dialog lets through finishes without spending anything.
		const png =
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
		await context.route('https://api.pixellab.ai/**', (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith('/balance')) return route.fulfill({ json: BALANCE });
			if (route.request().method() === 'POST')
				return route.fulfill({ status: 202, json: { background_job_id: 'storage-risk' } });
			return route.fulfill({
				json: {
					id: path.split('/').pop(),
					status: 'completed',
					last_response: { images: [{ type: 'base64', base64: png }] },
					usage: { type: 'generations', generations: 1 }
				}
			});
		});
		// The live release list decides whether the warning offers PixelDoll Desktop; this part covers the browser-only text.
		await page.route('https://pixeldoll.app/releases/desktop.json', (route) =>
			route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } })
		);
		await page.addInitScript(() => {
			localStorage.setItem('pixellabApiKey', 'test-only-storage-risk-key');
			const agent = `${navigator.userAgent} Claude/19.28495.1`;
			Object.defineProperty(navigator, 'userAgent', { get: () => agent });
			if (navigator.storage) navigator.storage.persist = async () => false;
		});
		await reloadCustomize();
		await expect(reminderMessage).toHaveText(
			'Claude’s built-in browser may erase your characters when Claude restarts. Turn on Cloud Sync, back up your library, or open PixelDoll in your regular browser.',
			{ timeout: 15_000 }
		);
		await expect(notice.getByRole('button', { name: 'Don’t remind', exact: true })).toHaveCount(0);
		await expect(
			notice.getByRole('button', { name: 'Back up library', exact: true })
		).toBeVisible();
		await notice.getByRole('button', { name: 'Remind me later', exact: true }).click();
		await expect(notice).toHaveCount(0);
		// The first new PixelLab request of the visit waits for an answer: Cancel sends nothing, Continue lets it through once.
		const enqueue = () =>
			page.evaluate(async () => {
				const path = '/src/lib/pixellab/queue.ts';
				const { queue } = await import(path);
				try {
					await queue.enqueue({ method: 'POST', path: '/create-character-v3', body: { seed: 7 } });
					return 'admitted';
				} catch (error) {
					return (error as Error).message;
				}
			});
		const risk = page.getByRole('alertdialog', { name: 'Claude’s browser may erase this' });
		const refused = enqueue();
		await expect(risk.getByRole('button', { name: 'Back up library', exact: true })).toBeVisible();
		await risk.getByRole('button', { name: 'Cancel', exact: true }).click();
		expect(await refused).toMatch(/^Not sent/);
		const admitted = enqueue();
		// Cancel holds focus, so Enter never sends by accident.
		await expect(risk.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
		// The held request's progress sheet opens after the warning, and must not cover it.
		await page.evaluate(() => {
			const sheet = document.body.appendChild(document.createElement('dialog'));
			sheet.id = 'later-sheet';
			sheet.style.inset = '0';
			sheet.style.width = sheet.style.height = '100vw';
			sheet.showModal();
		});
		await risk.getByRole('button', { name: 'Continue anyway', exact: true }).click();
		await page.evaluate(() => document.getElementById('later-sheet')?.remove());
		expect(await admitted).toBe('admitted');
		expect(await enqueue()).toBe('admitted');
		await expect(risk).toHaveCount(0);

		// Once that work finishes the closed warning comes back, and it follows results that still wait to be kept: they are in
		// no backup and no Cloud Sync.
		await expect(reminderMessage).toHaveText(
			'Your new results aren’t in a backup yet. Claude’s built-in browser may erase them when Claude restarts. Back up your library or turn on Cloud Sync.',
			{ timeout: 30_000 }
		);
		// An item draft waiting for Keep.
		const waitingReview = (waiting: boolean) =>
			page.evaluate(async (waiting) => {
				const path = '/src/lib/store/db.ts';
				const db = await import(path);
				await db.put('projects', 'studio-drafts', {
					id: 'studio-drafts',
					gens: waiting ? [{ phase: 'review' }] : []
				});
			}, waiting);
		await waitingReview(true);
		await expect(reminderMessage).toHaveText(
			'You have new results in Activity you haven’t kept yet. Until you keep them, they aren’t in a backup or Cloud Sync, and Claude’s built-in browser may erase them when Claude restarts. Keep the ones you want, then back up your library.'
		);
		await waitingReview(false);
		await expect(reminderMessage).toHaveText(/^Your new results aren’t in a backup yet\./);

		await reloadCustomize();
		await expect(notice).toBeVisible({ timeout: 15_000 });

		// Once PixelDoll Desktop is released for this computer, the warning offers it: it keeps the library on disk.
		await page.unroute('https://pixeldoll.app/releases/desktop.json');
		const release = 'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.2.0/';
		const entry = (file: string) => ({
			version: '1.2.0',
			tag: 'desktop-v1.2.0',
			url: release + file,
			download: release + file,
			signature: 'sig'
		});
		await context.route('https://pixeldoll.app/releases/desktop.json', (route) =>
			route.fulfill({
				headers: { 'Access-Control-Allow-Origin': '*' },
				json: {
					schema: 1,
					platforms: {
						'windows-x86_64': entry('PixelDoll_1.2.0_x64-setup.exe'),
						'macos-aarch64': entry('PixelDoll_1.2.0_universal.dmg'),
						'macos-x86_64': entry('PixelDoll_1.2.0_universal.dmg'),
						'linux-x86_64': entry('PixelDoll_1.2.0_amd64.deb')
					}
				}
			})
		);
		await reloadCustomize();
		const desktop = notice.getByRole('button', { name: 'Get PixelDoll Desktop', exact: true });
		await expect(desktop).toBeVisible({ timeout: 15_000 });
		await desktop.click();
		await expect(settings.getByText('Version 1.2.0', { exact: true })).toBeVisible();
	} finally {
		await context.close();
	}
});

test('the storage warning over New item answers browser Back and keeps the input unsent', async ({
	browser
}) => {
	const context = await device(browser, new DropboxFake());
	try {
		const sent: string[] = [];
		await context.route('https://api.pixellab.ai/**', (route) => {
			if (route.request().method() === 'POST') sent.push(route.request().url());
			return new URL(route.request().url()).pathname.endsWith('/balance')
				? route.fulfill({ json: BALANCE })
				: route.abort();
		});
		// The list of PixelDoll Desktop releases arrives while the warning is open.
		let sendReleases!: () => void;
		const releases = new Promise<void>((resolve) => (sendReleases = resolve));
		await context.route('https://pixeldoll.app/releases/desktop.json', async (route) => {
			await releases;
			const release = 'https://github.com/Shilo/PixelDoll/releases/download/desktop-v1.2.0/';
			const entry = (file: string) => ({
				version: '1.2.0',
				tag: 'desktop-v1.2.0',
				url: release + file,
				download: release + file,
				signature: 'sig'
			});
			await route.fulfill({
				headers: { 'Access-Control-Allow-Origin': '*' },
				json: {
					schema: 1,
					platforms: {
						'windows-x86_64': entry('PixelDoll_1.2.0_x64-setup.exe'),
						'macos-aarch64': entry('PixelDoll_1.2.0_universal.dmg'),
						'macos-x86_64': entry('PixelDoll_1.2.0_universal.dmg'),
						'linux-x86_64': entry('PixelDoll_1.2.0_amd64.deb')
					}
				}
			});
		});
		await context.addInitScript(() => {
			localStorage.setItem('pixellabApiKey', 'test-only-storage-risk-key');
			const agent = `${navigator.userAgent} Claude/19.28495.1`;
			Object.defineProperty(navigator, 'userAgent', { get: () => agent });
			if (navigator.storage) navigator.storage.persist = async () => false;
		});
		const page = await context.newPage();
		await openStudio(page, '/');
		await copyDemo(page);
		await page.locator('.customize-action').click();
		await newItem(page, 'Head');
		const item = creationPanel(page, 'New item');
		const prompt = item.getByRole('textbox', { name: 'Describe the item', exact: true });
		await prompt.fill('iron helmet');
		await item.getByRole('button', { name: /^Make item/ }).click();
		const risk = page.getByRole('alertdialog', { name: 'Claude’s browser may erase this' });
		await expect(risk).toBeVisible();
		// Neither the late release list nor a refused backup moves a button from under the pointer.
		const names = ['Set up Cloud Sync', 'Back up library', 'Cancel'];
		const points: { x: number; y: number }[] = [];
		for (const name of names) points.push(await pointOf(risk.getByRole('button', { name })));
		sendReleases();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const path = '/src/studio/desktopOffer.svelte.ts';
					return (await import(path)).desktopOffer()?.version;
				})
			)
			.toBe('1.2.0');
		await page.evaluate(() => {
			URL.createObjectURL = () => {
				throw new Error('The browser refused the file');
			};
		});
		await page.mouse.click(points[1].x, points[1].y);
		await expect(risk.getByText('The browser refused the file')).toBeInViewport({ ratio: 1 });
		for (const [i, point] of points.entries()) expect(await controlAt(page, point)).toBe(names[i]);
		// Another tab cannot take the jobs meanwhile: Continue starts the item from this one.
		const canYield = () =>
			page.evaluate(async () => {
				const path = '/src/lib/pixellab/queue.ts';
				return (await import(path)).queue.canYieldToConnected();
			});
		expect(await canYield()).toBe(false);
		// Signing in reloads the tab, so Cloud Sync says the open form will not survive it.
		await risk.getByRole('button', { name: 'Set up Cloud Sync', exact: true }).click();
		const cloud = page.getByRole('dialog', { name: 'Settings', exact: true });
		await expect(cloud.getByText(/clears any unfinished creation form/)).toBeVisible();
		await cloud.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(prompt).toHaveValue('iron helmet');
		expect(await canYield()).toBe(true);
		await item.getByRole('button', { name: /^Make item/ }).click();
		await expect(risk).toBeVisible();
		// Back takes the warning's safe choice; the screen under it stays, and only the next Back leaves it.
		await page.goBack();
		await expect(risk).toHaveCount(0);
		await expect(prompt).toHaveValue('iron helmet');
		await page.goBack();
		await expect(item).toHaveCount(0);
		expect(sent).toEqual([]);
	} finally {
		await context.close();
	}
});

test('tabs without Web Locks keep local work and pause automatic publication', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	const context = await device(browser, cloud);
	await context.addInitScript(() =>
		Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
	);
	try {
		const first = await connected(context);
		await copyDemo(first);
		await renameCharacter(first, 'Adventurer copy', 'Local work without Web Locks');
		const second = await context.newPage();
		await openStudio(second, '/');
		await showCharacters(second);
		await expect(characterActions(second, 'Local work without Web Locks')).toBeVisible();
		await Promise.all(
			[first, second].map((tab) =>
				tab.evaluate(async () => {
					const path = '/src/lib/sync/client.ts';
					await (await import(path)).retrySync();
				})
			)
		);
		for (const tab of [first, second]) {
			await showCharacters(tab);
			const settings = await openCloudSync(tab);
			await expect(
				settings.getByText(
					'Cloud Sync needs a browser that supports Web Locks. Your work stays on this device.'
				)
			).toBeVisible();
			await expect(settings.getByRole('button', { name: 'Delete cloud copy…' })).toHaveCount(0);
			await expect(settings.getByRole('button', { name: 'Disconnect this device' })).toBeVisible();
			await expect(
				settings.getByRole('button', { name: 'Import a downloaded copy' })
			).toBeVisible();
		}
		const settings = second.getByRole('dialog', { name: 'Settings', exact: true });
		await settings.getByRole('button', { name: 'Disconnect this device' }).click();
		const connect = settings.getByRole('button', { name: 'Connect Dropbox' });
		await connect.click();
		await expect(settings.getByRole('alert')).toContainText(
			'Cloud Sync needs a browser that supports Web Locks.'
		);
		expect(cloud.files.size).toBe(0);
	} finally {
		await context.close();
	}
});

async function githubSignIn(page: Page, button: Locator) {
	await Promise.all([
		page.waitForResponse(
			(response) => new URL(response.url()).pathname === '/_fake-sync-token/github/exchange'
		),
		button.click()
	]);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const path = '/src/lib/sync/github-connection.ts';
				return (await (await import(path)).githubSession())?.login;
			})
		)
		.toBe('test-collaborator');
}

test('GitHub team library shares a character between two teammates', async ({ browser }) => {
	const github = new GitHubFake();
	const repo = github.addRepo({
		owner: 'game-team',
		name: 'library',
		id: 1,
		private: true,
		files: { 'README.md': 'keep' }
	});
	const page = await (await device(browser, new DropboxFake(), { github })).newPage();
	await openStudio(page, '/');
	await copyDemo(page);
	let settings = await openCloudSync(page);
	await githubSignIn(page, settings.getByRole('button', { name: 'Connect GitHub', exact: true }));
	settings = await openCloudSync(page);
	await expect(settings.getByText('Signed in as test-collaborator')).toBeVisible();
	const setUp = async (target: Page, settings: Locator, action: string) => {
		await settings.getByRole('button', { name: 'Set up team library…' }).click();
		const dialog = target.getByRole('dialog', { name: 'Set up team library', exact: true });
		await dialog
			.getByLabel('Private repository', { exact: true })
			.selectOption({ label: 'game-team/library' });
		const folder = dialog.getByLabel('Folder', { exact: true });
		await expect(folder).toHaveValue('pixeldoll-sync/');
		await folder.fill('art/team/');
		await dialog.getByRole('button', { name: 'Review destination' }).click();
		await expect(dialog.getByText('game-team/library')).toBeVisible();
		await expect(dialog.getByText('art/team/', { exact: true })).toBeVisible();
		await dialog.getByRole('button', { name: action, exact: true }).click();
		await expect(dialog).toHaveCount(0);
	};
	// The folder holds other files: no library is created there.
	github.commitFiles(repo, 'main', { 'art/team/notes.txt': 'keep' });
	await settings.getByRole('button', { name: 'Set up team library…' }).click();
	const occupied = page.getByRole('dialog', { name: 'Set up team library', exact: true });
	await occupied
		.getByLabel('Private repository', { exact: true })
		.selectOption({ label: 'game-team/library' });
	await occupied.getByLabel('Folder', { exact: true }).fill('art/team');
	await occupied.getByRole('button', { name: 'Review destination' }).click();
	await expect(occupied.getByText('This folder already has other files.')).toBeVisible();
	await occupied.getByRole('button', { name: 'Close', exact: true }).click();
	github.commitFiles(repo, 'main', { 'art/team/notes.txt': null });
	const emptyHead = repo.branches.get('main')!.sha;
	await setUp(page, settings, 'Create team library');
	await expect(settings.getByText('art/team/', { exact: true })).toBeVisible();
	await expect.poll(() => repo.branches.get('main')?.sha, { timeout: 60000 }).not.toBe(emptyHead);
	// The fake branch can advance before the app finishes its current sync.
	const finishCurrentSync = (target: Page) =>
		target.evaluate(async () => {
			const path = '/src/lib/sync/client.ts';
			await (await import(path)).syncNow();
		});
	await finishCurrentSync(page);
	const removed = github.commitFiles(repo, 'main', { 'art/team': null });
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect(
		settings.getByText('The team library is missing from this repository.')
	).toBeVisible();
	await settings.getByRole('button', { name: 'Rebuild cloud copy…' }).click();
	const rebuild = page.getByRole('alertdialog', { name: 'Rebuild cloud copy', exact: true });
	await expect(
		rebuild.getByText(/Upload the characters on this device to game-team\/library/)
	).toBeVisible();
	await rebuild.getByRole('button', { name: 'Rebuild cloud copy', exact: true }).click();
	await expect.poll(() => repo.branches.get('main')?.sha, { timeout: 60000 }).not.toBe(removed);
	await page.context().close();

	const published = repo.branches.get('main')!.sha;
	repo.canPush = false;
	const teammate = await (await device(browser, new DropboxFake(), { github })).newPage();
	await openStudio(teammate, '/');
	await seedIndependentCharacter(teammate, 'Reader local character');
	settings = await openCloudSync(teammate);
	await githubSignIn(
		teammate,
		settings.getByRole('button', { name: 'Connect GitHub', exact: true })
	);
	settings = await openCloudSync(teammate);
	await setUp(teammate, settings, 'Join team library');
	await expect(settings.getByText('Read-only on GitHub', { exact: true })).toBeVisible();
	await expect(settings.getByText('Team library checked', { exact: true })).toBeVisible({
		timeout: 30_000
	});
	await expect(settings.getByRole('heading', { name: 'Restore an earlier version' })).toHaveCount(
		0
	);
	await settings.getByRole('button', { name: 'Close', exact: true }).click();
	await showCharacters(teammate);
	await expect(characterActions(teammate, 'Adventurer copy')).toBeVisible({ timeout: 30_000 });
	await expect(characterActions(teammate, 'Reader local character')).toBeVisible();
	expect(repo.branches.get('main')?.sha).toBe(published);
	await finishCurrentSync(teammate);
	const missing = github.commitFiles(repo, 'main', { 'art/team': null });
	settings = await openCloudSync(teammate);
	await teammate.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect(
		settings.getByText('The team library is missing from this repository.')
	).toBeVisible();
	await expect(settings.getByRole('button', { name: 'Rebuild cloud copy…' })).toHaveCount(0);
	await expect(settings.getByRole('button', { name: 'Disconnect this device' })).toBeVisible();
	expect(repo.branches.get('main')?.sha).toBe(missing);
	await teammate.context().close();
});

test('Export commits a prepared format to a GitHub destination', async ({ browser }) => {
	const github = new GitHubFake();
	const repo = github.addRepo({
		owner: 'game-team',
		name: 'game',
		id: 1,
		private: true,
		files: { 'README.md': 'keep' }
	});
	const page = await (await device(browser, new DropboxFake(), { github })).newPage();
	await openStudio(page, '/');
	if (await page.locator('.customize-action').isVisible())
		await page.locator('.customize-action').click();
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Export', exact: true });
	await sheet.getByRole('radio', { name: 'RPG Maker', exact: true }).check();
	await sheet.getByRole('checkbox', { name: 'Include PixelDoll project' }).check();
	await sheet.getByRole('button', { name: 'Commit to GitHub', exact: true }).click();
	const publish = page.getByRole('dialog', { name: 'Commit to GitHub', exact: true });
	// Signing in from Export comes back to Export with its choices, and commits nothing until confirmed.
	const otherTab = await page.context().newPage();
	await openStudio(otherTab, '/');
	await page.route('https://github.com/login/oauth/authorize**', async (route) => {
		await otherTab.bringToFront();
		await otherTab.evaluate(async () => {
			const path = '/src/lib/store/export-settings.ts';
			await (await import(path)).saveExportSetting({ engine: 'generic' });
		});
		await page.bringToFront();
		await route.fallback();
	});
	await page.bringToFront();
	await githubSignIn(page, publish.getByRole('button', { name: 'Connect GitHub', exact: true }));
	await otherTab.close();
	await expect(sheet.getByRole('checkbox', { name: 'Include PixelDoll project' })).toBeChecked();
	await expect(sheet.getByRole('radio', { name: 'RPG Maker', exact: true })).toBeChecked();
	await publish.getByLabel('Repository', { exact: true }).selectOption({ label: 'game-team/game' });
	expect(repo.commits.size).toBe(1);
	const folder = await publish.getByLabel('Folder', { exact: true }).inputValue();
	await publish.getByRole('button', { name: 'Review destination' }).click();
	await expect(publish.getByText('game-team/game', { exact: true })).toBeVisible();
	await expect(publish.getByText(/files added$/)).toBeVisible();
	await expect(publish.getByLabel('Commit message')).toHaveValue(/^Export .+ for RPG Maker$/);
	// The folder changes after the review: nothing commits until the fresh review is confirmed again.
	github.commitFiles(repo, 'main', { [`${folder}/late.txt`]: 'late' });
	const commit = publish.getByRole('button', { name: 'Commit to main', exact: true });
	await commit.click();
	await expect(
		publish.getByText('main changed since your review.', { exact: false })
	).toBeVisible();
	// A file the export did not write stays.
	await publish.getByText('Show the 1 file this leaves as is').click();
	await expect(publish.getByText('late.txt', { exact: true })).toBeVisible();
	expect(repo.commits.size).toBe(2);
	await commit.click();
	await expect(publish.getByRole('link', { name: 'View commit' })).toBeVisible({ timeout: 45000 });
	await expect(publish.getByRole('link', { name: 'View folder' })).toBeVisible();
	await expect.poll(() => repo.commits.size).toBe(3);
	await publish.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(publish).toBeHidden();
	const uploaded = github.requests.flatMap(({ method, path, body }) =>
		method === 'POST' && path.endsWith('/git/trees')
			? (body as { tree: ({ path: string } & ({ sha: string } | { content: string }))[] }).tree
			: []
	);
	expect(uploaded.some(({ path }) => path.endsWith('.png'))).toBe(true);
	expect(uploaded.some(({ path }) => path === '.pixeldoll' || path.startsWith('.pixeldoll/'))).toBe(
		false
	);
	const readme = uploaded.find(({ path }) => path === 'README.txt');
	const guide =
		readme && ('content' in readme ? readme.content : repo.blobs.get(readme.sha)?.toString());
	expect(guide).toContain('Package contents');
	expect(guide).not.toContain('.pixeldoll/project.json');

	await sheet.getByRole('radio', { name: 'PNG + JSON', exact: true }).check();
	await sheet.getByRole('button', { name: 'Commit to GitHub', exact: true }).click();
	await publish.getByLabel('Repository', { exact: true }).selectOption({ label: 'game-team/game' });
	await expect(publish.getByLabel('Folder', { exact: true })).toHaveValue(
		'pixeldoll/adventurer/generic'
	);
	// Another character's export holds the folder: the review offers this character's own folder instead.
	github.commitFiles(repo, 'main', {
		'pixeldoll/adventurer/generic/.pixeldoll-export.json': JSON.stringify({
			schema: 'pixeldoll-export/1',
			character: 'another-character',
			format: 'generic',
			files: {}
		}),
		'pixeldoll/adventurer/generic/README.txt': 'theirs'
	});
	await publish.getByRole('button', { name: 'Review destination' }).click();
	await expect(publish.getByText('This folder holds another character’s export.')).toBeVisible();
	const commitLayered = publish.getByRole('button', { name: 'Commit to main', exact: true });
	await expect(commitLayered).toBeDisabled();
	await publish
		.getByRole('button', { name: /^Use pixeldoll\/adventurer_[0-9a-f]{4}\/generic$/ })
		.click();
	await expect(publish.getByText(/^pixeldoll\/adventurer_[0-9a-f]{4}\/generic\/$/)).toBeVisible();
	// A file the user put where the export writes is replaced only after they agree.
	const ownFolder = (await publish.getByText(/^pixeldoll\/adventurer_/).textContent())!.slice(
		0,
		-1
	);
	github.commitFiles(repo, 'main', { [`${ownFolder}/README.txt`]: 'mine' });
	await publish.getByRole('button', { name: 'Back to Destination', exact: true }).click();
	await publish.getByRole('button', { name: 'Review destination' }).click();
	const replace = publish.getByRole('checkbox', { name: /^Replace 1 file that PixelDoll/ });
	await expect(commitLayered).toBeDisabled();
	await replace.check();
	await expect(commitLayered).toBeEnabled();
	const requestStart = github.requests.length;
	await commitLayered.click();
	await expect(publish.getByRole('link', { name: 'View commit' })).toBeVisible({ timeout: 45_000 });
	const layered = github.requests
		.slice(requestStart)
		.flatMap(({ method, path, body }) =>
			method === 'POST' && path.endsWith('/git/trees')
				? (body as { tree: ({ path: string } & ({ sha: string } | { content: string }))[] }).tree
				: []
		);
	const paths = layered.map(({ path }) => path);
	expect(paths).toEqual(expect.arrayContaining(['README.txt', 'AGENTS.md', 'CLAUDE.md']));
	expect(paths.some((path) => path.startsWith('layers/'))).toBe(true);
	expect(paths.some((path) => /^(sprites|\.pixeldoll)(\/|$)/.test(path))).toBe(false);
	const manifest = layered.find(({ path }) => path === 'manifest.json')!;
	const json = 'content' in manifest ? manifest.content : repo.blobs.get(manifest.sha)!.toString();
	expect(JSON.parse(json).export.layout).toBe('pixeldoll-sheets/4');
	await page.context().close();
});

/** Lets this test report a page as visible or hidden, as a tab switch would. */
function fakeVisibility() {
	let state: 'visible' | 'hidden' = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
	Object.defineProperty(window, '__setVisibility', {
		configurable: true,
		value(next: 'visible' | 'hidden') {
			state = next;
			document.dispatchEvent(new Event('visibilitychange'));
		}
	});
}

const setVisibility = (page: Page, state: 'visible' | 'hidden') =>
	page.evaluate(
		(next) =>
			(
				window as unknown as { __setVisibility: (state: 'visible' | 'hidden') => void }
			).__setVisibility(next),
		state
	);

/** The sync lock this origin holds or asks for, as the page sees it. */
const syncLock = (page: Page) =>
	page.evaluate(async () => {
		const snapshot = await navigator.locks.query();
		const named = (locks: LockInfo[] = []) =>
			locks.filter((lock) => lock.name === 'pixeldoll-sync').length;
		return { held: named(snapshot.held), pending: named(snapshot.pending) };
	});

/** Cloud API requests a page makes, so a test can see which tab synced. */
function countRequests(page: Page) {
	const counter = { count: 0 };
	page.on('request', (request) => {
		if (new URL(request.url()).hostname.endsWith('dropboxapi.com')) counter.count++;
	});
	return counter;
}

/** Read the fake cloud's revisions. Other devices can only pull a new revision after its head is published. */
function cloudText(cloud: DropboxFake, { publishedOnly = false } = {}) {
	const files = [...cloud.files];
	const heads = new Set<string>();
	if (publishedOnly) {
		for (const [path, file] of files) {
			if (!path.startsWith('/devices/') || !path.endsWith('.json')) continue;
			const data = JSON.parse(Buffer.from(file.bytes).toString('utf8')) as {
				heads: Record<string, string>;
			};
			for (const head of Object.values(data.heads)) heads.add(head);
		}
	}
	return files
		.filter(([path]) => {
			if (!path.startsWith('/revs/') || !path.endsWith('.json.gz')) return false;
			const rev = path.split('/').at(-1)!.split('.')[1];
			return !publishedOnly || heads.has(rev);
		})
		.map(([, file]) => gunzipSync(file.bytes).toString('utf8'))
		.join('\n');
}

test('a follower tab save reaches the cloud after the sync tab goes to the background', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	// The upload must still be waiting when its tab goes to the background.
	const context = await device(browser, cloud, { realDelays: true });
	await context.addInitScript(fakeVisibility);
	// A tab already open without a connection should join when another tab connects.
	const follower = await context.newPage();
	await openStudio(follower, '/');
	await setVisibility(follower, 'hidden');
	const leader = await connected(context);
	await expect.poll(async () => (await syncLock(leader)).held, { timeout: 30_000 }).toBe(1);
	await follower.bringToFront();
	await setVisibility(follower, 'visible');
	await expect.poll(() => syncLock(follower)).toEqual({ held: 1, pending: 1 });

	// The follower saves a character; the tab holding the sync lock is told to sync it, then goes to the background.
	await copyDemo(follower);
	await renameCharacter(follower, 'Adventurer copy', 'Handoff keeps this');
	const followerRequests = countRequests(follower);
	await setVisibility(leader, 'hidden');

	await expect.poll(async () => (await syncLock(follower)).held, { timeout: 20_000 }).toBe(1);
	// The follower's sync starts only after the hidden tab's flush finished: both run engine work under the state lock.
	await expect.poll(() => followerRequests.count, { timeout: 30_000 }).toBeGreaterThan(0);
	const hiddenRequests = countRequests(leader);
	await expect
		.poll(() => cloudText(cloud).includes('Handoff keeps this'), { timeout: 30_000 })
		.toBe(true);

	// The visible tab keeps syncing on its own, while the hidden tab sends nothing.
	await renameCharacter(follower, 'Handoff keeps this', 'Handoff still visible');
	await expect
		.poll(() => cloudText(cloud).includes('Handoff still visible'), { timeout: 30_000 })
		.toBe(true);
	expect(hiddenRequests.count, 'the hidden tab stopped syncing').toBe(0);
	await context.close();
});

test('remote deletion waits for a follower character view and preserves its pending outfit', async ({
	browser
}) => {
	const cloud = new DropboxFake();
	const remoteContext = await device(browser, cloud);
	await remoteContext.addInitScript(fakeVisibility);
	const remote = await connected(remoteContext);
	const context = await device(browser, cloud);
	await context.addInitScript(fakeVisibility);
	try {
		const studioPath = '/src/studio/state.svelte.ts';
		const syncPath = '/src/lib/sync/client.ts';
		const outfit = 'Saved in the follower';
		const sync = (page: Page) =>
			page.evaluate(async (path) => {
				const { syncNow } = await import(path);
				await syncNow();
			}, syncPath);
		await expect.poll(async () => (await syncLock(remote)).held).toBe(1);
		await copyDemo(remote);
		const id = await remote.evaluate(async () => {
			const path = '/src/lib/store/project.ts';
			const { listProjects } = (await import(
				path
			)) as typeof import('../../src/lib/store/project.ts');
			const character = (await listProjects()).find(
				({ manifest }) => manifest.name === 'Adventurer copy'
			);
			if (!character) throw new Error('The editable copy was not saved.');
			return character.id;
		});
		await sync(remote);
		await expect
			.poll(() => cloudText(cloud).includes('Adventurer copy'), { timeout: 30_000 })
			.toBe(true);
		const read = (page: Page) =>
			page.evaluate(
				async ({ id, outfit }) => {
					const path = '/src/lib/store/db.ts';
					const db = await import(path);
					const record = (await db.get('projects', id)) as
						{ manifest: { presets: { name: string }[] } } | undefined;
					if (!record) return 'deleted';
					return record.manifest.presets.some((p) => p.name === outfit) ? 'edited' : 'saved';
				},
				{ id, outfit }
			);
		const leader = await connected(context);
		await expect.poll(() => read(leader), { timeout: 30_000 }).toBe('saved');
		const follower = await context.newPage();
		await follower.bringToFront();
		await openStudio(follower, '/');
		await expect.poll(() => syncLock(follower)).toEqual({ held: 1, pending: 1 });
		const obsoleteSnapshot = await follower.evaluate(
			async ({ path, id }) => {
				const key = 'pixeldoll.unsaved.' + id;
				localStorage.setItem(key, '{"format":"old"}');
				await (await import(path)).openProject(id);
				return localStorage.getItem(key);
			},
			{ path: studioPath, id }
		);
		expect(obsoleteSnapshot).toBeNull();
		await follower.clock.install();
		await follower.clock.pauseAt(new Date(Date.now() + 1_000));
		await follower.evaluate(async ({ path, outfit }) => (await import(path)).savePreset(outfit), {
			path: studioPath,
			outfit
		});
		expect(await read(leader)).toBe('saved'); // the follower still has a pending save

		const tombstones = () => [...cloudText(cloud).matchAll(/"deleted":true/g)].length;
		const removeRemotely = async (count: number) => {
			await expect
				.poll(() =>
					remote.evaluate(async ({ path, id }) => !!(await import(path)).deletionBlocked(id), {
						path: studioPath,
						id
					})
				)
				.toBe(false);
			await remote.evaluate(async ({ path, id }) => (await import(path)).removeProject(id), {
				path: studioPath,
				id
			});
			await expect
				.poll(async () => {
					await sync(remote);
					return tombstones();
				})
				.toBe(count);
		};
		await removeRemotely(1);
		await sync(leader);
		expect(await read(leader)).toBe('saved');

		// Going to the background flushes the follower's real autosave. Its edit and the first tombstone are concurrent.
		await setVisibility(follower, 'hidden');
		await expect.poll(() => read(leader)).toBe('edited');
		await sync(leader);
		await expect
			.poll(
				async () => {
					await sync(remote);
					return read(remote);
				},
				{ timeout: 30_000 }
			)
			.toBe('edited');

		// This time the delete follows the saved edit. A hidden view still defers it, and closing that view lets it apply.
		await removeRemotely(2);
		await sync(leader);
		expect(await read(leader)).toBe('edited');
		await follower.close();
		await expect
			.poll(async () => {
				await sync(leader);
				return read(leader);
			})
			.toBe('deleted');
	} finally {
		await context.close();
		await remoteContext.close();
	}
});
